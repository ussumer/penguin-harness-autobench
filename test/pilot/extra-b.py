"""Container entry point used only by extra-b.mjs."""
import gzip
import json
import os
import subprocess
import sys
from zipfile import ZipFile


def grade(task, program):
    # Each candidate gets a fresh interpreter, the original tests, and a
    # three-second limit. A missing runner or an OOM is an infrastructure error.
    checker = task["test"] + "\ncheck(" + task["entry_point"] + ")\n"
    code = program + "\n" + checker + "\nraise SystemExit(73)\n"
    try:
        trial = subprocess.run([sys.executable, "-I", "-B", "-"], input=code.encode(),
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
    except subprocess.TimeoutExpired:
        return "timeout"
    if trial.returncode < 0:
        raise RuntimeError(f"Interpreter terminated by signal {-trial.returncode}")
    return "pass" if trial.returncode == 73 else "fail"


def main():
    request = json.load(sys.stdin)
    plan = request["plan"]
    with gzip.open("/input/base.gz", "rt", encoding="utf-8") as stream:
        tasks = {row["task_id"]: row for row in map(json.loads, stream)}
    assert tasks.keys() == set(request["pool"])
    for task in tasks.values():
        assert grade(task, task["prompt"] + task["canonical_solution"]) == "pass", task["task_id"]

    models = []
    for model, family, digest in request["ladder"]:
        scores, reruns, timeouts = {}, {}, []
        with ZipFile("/input/" + model + ".zip") as archive:
            files = {path.split("/")[-2].replace("_", "/"): path
                     for path in archive.namelist() if path.endswith("/0.py")}
            assert files.keys() == tasks.keys()
            for key, task in tasks.items():
                # Some chat outputs omit the prompt docstring. Verify the ID
                # and entry point without rewriting any generated solution.
                assert "def " + task["entry_point"] + "(" in archive.read(files[key]).decode()
            for key in plan["task_ids"]:
                count = 1 + plan["repeats"] if key in plan["rerun_ids"] else 1
                trials = []
                for index in range(count):
                    filename = files[key].removesuffix("0.py") + str(index) + ".py"
                    result = grade(tasks[key], archive.read(filename).decode())
                    if result == "timeout":
                        timeouts.append([key, index])
                    trials.append(int(result == "pass"))
                scores[key] = trials[0]
                if count > 1:
                    reruns[key] = trials[1:]
        models.append(dict(id=model, family=family, scores=scores, reruns=reruns,
                           timeouts=timeouts, sha256=digest))
    print(json.dumps(dict(reference_passes=len(tasks), models=models)))


if __name__ == "__main__" and os.path.isfile("/.dockerenv"):
    main()
