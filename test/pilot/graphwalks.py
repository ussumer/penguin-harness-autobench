"""Solve the two pinned GraphWalks files from prompts, before looking at gold."""
from collections import defaultdict
from hashlib import file_digest
import json
from pathlib import Path
import re
import sys

import pyarrow.parquet as pq


ROOT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(".autobench/graphwalks")
REVISION = "be6cc6ecf9b4d495b07d1ff53d2a16598e90fed7"
FILES = {
    "128k_and_shorter": "54036036c91d8e04bb2a5fcd9e36f8e2a852cacece5dfc2b1ee40e3a6182b516",
    "256k_to_1mil": "537879431c72a42e3b500f80efc3047e7facb90390b6063d33679b4320985911",
}


def solve(prompt):
    # Ignore demonstrations. Distinct shortest-path depth excludes revisits.
    final = prompt.rsplit("The graph has the following edges:", 1)[1]
    edges, query = final.split("Operation:", 1)
    parents = re.match(r"\s*Find the parents of node (\w+)\.", query)
    lines = edges.strip().splitlines()
    if parents:
        root = parents[1]
        return {line.split(" -> ")[0] for line in lines if line.endswith(" -> " + root)} - {root}
    bfs = re.match(r"\s*Perform a BFS from node (\w+) and return only the nodes at exactly depth (\d+)", query)
    if not bfs:
        raise ValueError("Unrecognized operation: " + query[:140])
    root = bfs[1]
    graph = defaultdict(list)
    for line in lines:
        source, dest = line.split(" -> ")
        graph[source].append(dest)
    seen = {root}
    frontier = {root}
    for _ in range(int(bfs[2])):
        frontier = {v for u in frontier for v in graph[u] if v not in seen}
        seen.update(frontier)
    return frontier - {root}


def grade(response, gold):
    # Follow the release's last-line parser and set F1, including empty sets.
    line = response.split("\n")[-1]
    match = re.search(r"\[.*\]", line)
    if "Final Answer:" not in line or not match:
        return 0
    answer = {node.strip() for node in match[0].strip("[]").split(",") if node.strip()}
    if not answer and not gold:
        return 1
    return 2 * len(answer & gold) / (len(answer) + len(gold))


def render(answer):
    return "Final Answer: [" + ", ".join(sorted(answer)) + "]"


def main():
    selected = set(json.load(sys.stdin)) if "--sample" in sys.argv else None
    reviews = {}
    pool = []
    for part, digest in FILES.items():
        path = ROOT / f"graphwalks_{part}.parquet"
        with path.open("rb") as stream:
            if file_digest(stream, "sha256").hexdigest() != digest:
                raise ValueError("Wrong GraphWalks revision: " + part)
        i = 0
        for batch in pq.ParquetFile(path).iter_batches(batch_size=4):
            for row in batch.to_pylist():
                task = f"{part}/{i}"
                pool.append(task)
                i += 1
                if selected is not None and task not in selected:
                    continue
                predictions = [solve(row["prompt"]) for _ in range(3)]
                gold = set(row["answer_nodes"])
                reviews[task] = {
                    "trace": task, "operation": row["problem_type"], "blank": grade("", gold),
                    "basis": "independent_solver",
                    "reference": [grade(render(prediction), gold) for prediction in predictions],
                    "semantic": "clear" if all(prediction == gold for prediction in predictions) else "doubtful",
                    "gold_size": len(gold), "symmetric_difference": len(predictions[0] ^ gold),
                }
        print(f"{part}: {i} tasks", flush=True, file=sys.stderr)
    if len(pool) != 1150 or (selected is not None and set(reviews) != selected):
        raise ValueError("Unexpected GraphWalks population")
    controls = [grade(render(value), {"a", "b"}) for value in [set(), {"a"}, {"a", "b"}]]
    journal = {
        "round_id": "pilot", "domain": "graphwalks", "seed": 20261212, "revision": REVISION,
        "task_ids": pool, "reviews": reviews,
        "protocol": {
            "trace": "release-set-f1", "monotone": controls == sorted(controls),
            "units": all(0 <= score <= 1 for score in controls),
            "blank": all(review["blank"] == 0 for review in reviews.values()),
        },
    }
    if selected is not None:
        print(json.dumps(journal))
        return
    (ROOT / "journal.json").write_text(json.dumps(journal, indent=2), encoding="utf8")
    print("Gold mismatches:", sum(bool(row["symmetric_difference"]) for row in reviews.values()))


if __name__ == "__main__":
    main()
