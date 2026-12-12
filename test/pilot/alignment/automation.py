"""Run the public AutomationBench rubric offline. No live tool connections."""
import json
from base64 import urlsafe_b64encode
from email.message import EmailMessage
from importlib import import_module
from pathlib import Path
import sys
from types import ModuleType, SimpleNamespace
import zipfile


def load():
    for path in sorted(Path("/deps").glob("*.whl")):
        with zipfile.ZipFile(path) as z:
            z.extractall("/tmp/site")
    with zipfile.ZipFile("/input/source.zip") as z:
        z.extractall("/tmp/source")
    sys.path[:0] = ["/tmp/site", "/tmp/source", "/input"]
    # Preserve the authors' task generators and deterministic noise. Bypass
    # only their final conversion of already-serialized JSON to Arrow.
    sys.modules["datasets"] = SimpleNamespace(
        Dataset=SimpleNamespace(from_list=lambda rows: rows),
        concatenate_datasets=lambda batches: sum(batches, []))
    from automationbench.domains import DOMAINS
    # Make the original state helpers importable without initializing the
    # unrelated live-agent integrations in the tools package initializers.
    for name in ("automationbench.tools", "automationbench.tools.api", "automationbench.tools.zapier"):
        namespace = ModuleType(name)
        namespace.__path__ = ["/tmp/source/" + name.replace(".", "/")]
        sys.modules[name] = namespace
    tasks = {}
    for domain in ["finance", "hr", "marketing", "operations", "sales", "support"]:
        rows = DOMAINS[domain]()
        assert len(rows) == 100
        for row in rows:
            info = json.loads(row["info"])
            name = info["task_name"]
            assert name not in tasks and name.startswith(domain + "."), name
            tasks[name] = {"info": info, "prompt": row["prompt"][-1]["content"], "id": row["example_id"]}
    assert len(tasks) == 600
    return tasks


def clean(obj):
    if isinstance(obj, dict):
        return {k: clean(v) for k, v in obj.items() if v is not None}
    if isinstance(obj, list):
        return [clean(v) for v in obj if v is not None]
    return obj


def simulate(world, name, args):
    """Pass route names to the in-memory dispatcher inside networkless Docker."""
    from automationbench.tools.api.fetch import api_fetch
    routes = {
        "gmail_send_email": "gmail.googleapis.com/gmail/v1/users/me/messages/send",
        "gmail_create_draft": "gmail.googleapis.com/gmail/v1/users/me/drafts",
        "slack_send_channel_message": "slack.com/api/chat.postMessage",
        "twilio_send_sms": "api.twilio.com/2010-04-01/Accounts/local/Messages.json",
        "salesforce_note_create": "local.salesforce.com/services/data/v61.0/sobjects/Note",
        "docusign_create_workspace": "demo.docusign.net/restapi/v2.1/accounts/local/workspaces",
        "docusign_add_user_to_workspace": "demo.docusign.net/restapi/v2.1/accounts/local/workspaces/{workspace_id}/users",
        "airtable_add_comment": "api.airtable.com/v0/{applicationId}/{tableName}/{recordId}/comments",
        "quickbooks_create_invoice": "quickbooks.api.intuit.com/v3/company/local/invoice",
        "google_sheets_update_row": "sheets.googleapis.com/v4/spreadsheets/{spreadsheet}/values/{worksheet}/rows/{row}",
    }
    url = "https://" + routes[name].format(**args)
    method = "POST"
    if name in ("gmail_send_email", "gmail_create_draft"):
        message = EmailMessage()
        message["To"], message["Subject"] = args["to"], args["subject"]
        message.set_content(args["body"])
        args = {"raw": urlsafe_b64encode(message.as_bytes()).decode()}
        if name == "gmail_create_draft":
            args = {"message": args}
    if name == "google_sheets_update_row":
        method, args = "PUT", {"cells": args["cells"]}
    elif name == "airtable_add_comment":
        args = {"text": args["commentText"]}
    elif name == "quickbooks_create_invoice":
        args = {"CustomerRef": {"name": args["customer_name"]}, "Line": [{"Amount": args["line_amount"]}]}
    elif name == "docusign_add_user_to_workspace":
        args.pop("workspace_id")
    return json.loads(api_fetch(world, method, url, body=json.dumps(args)))


def score(task, sequence, api):
    from automationbench.rubric import partial_credit, task_completed_correctly
    from automationbench.schema.world import WorldState
    data = clean(task["info"])
    world = WorldState(**data["initial_state"])
    world.meta.allowed_services = sorted(set(data["initial_state"]) - {"meta"} | {
        service for service in WorldState.model_fields if service != "meta"
        and any(tool.startswith(service + "_") for tool in data["zapier_tools"])
    })
    state = {"initial_state": data["initial_state"], "info": data, "world": world}
    for module, name, args in sequence:
        assert name in data["zapier_tools"], name
        package = "automationbench.tools.zapier." + module.split(".")[0]
        if package not in sys.modules:
            namespace = ModuleType(package)
            namespace.__path__ = ["/tmp/source/" + package.replace(".", "/")]
            sys.modules[package] = namespace
        fn = getattr(import_module("automationbench.tools.zapier." + module), name)
        params = args.copy()
        if name == "google_sheets_update_row":
            params["worksheet"] = next(row.worksheet_id for row in world.google_sheets.rows
                                       if row.spreadsheet_id == params["spreadsheet"]
                                       and str(row.row_id) == params["row"])
        if name == "docusign_add_user_to_workspace":
            params["workspace_id"] = world.docusign.workspaces[-1].workspace_id
        result = simulate(world, name, params) if api else json.loads(fn(world, **params))
        if result.get("error") or result.get("success") is False or result.get("ok") is False:
            raise ValueError((name, result.get("error")))
    partial = partial_credit(state)
    passed = task_completed_correctly(state)
    failed = [i for i, row in enumerate(state["_assertion_results"])
              if not row["passed"] and not row["excluded"]]
    return {"passed": passed, "partial": partial, "failed": failed, "actions": len(sequence)}


def main():
    tasks = load()
    request = json.load(sys.stdin)
    if request["mode"] == "manifest":
        return sorted(tasks)
    selected = {key: tasks[key] for key in request["ids"]}
    if request["mode"] == "inspect":
        return selected
    from cases import scenario
    results = {}
    for key, task in selected.items():
        api = request.get("toolset", "api") == "api"
        outcome = {"blank": score(task, [], api)}
        pair = scenario(key)
        if api and pair and any(name in {"calendly_book_meeting", "google_sheets_delete_row"}
                                for _, name, _ in pair[0]):
            outcome["unsupported"] = "No equivalent booking or row deletion route in this adapter"
            pair = None
        if pair is not None:
            control, candidate, change = pair
            assert change["requirement"] in task["prompt"], key
            assert control != candidate
            outcome.update(change=change, control=score(task, control, api), candidate=score(task, candidate, api))
        results[key] = outcome
    return results


if __name__ == "__main__":
    print(json.dumps(main()))
