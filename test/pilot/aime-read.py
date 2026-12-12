"""Extract only trial metadata and official Boolean scores from MathArena."""
import json
import sys

import pyarrow.parquet as pq


path, *configs = sys.argv[1:]
table = pq.read_table(path, filters=[("model_config", "in", configs)], columns=[
    "problem_idx", "problem", "gold_answer", "model_config", "model_name",
    "idx_answer", "input_tokens", "output_tokens", "answer", "user_message", "correct",
])
problems = {}
prompts = {}
models = {}
for row in table.to_pylist():
    task = row["problem_idx"]
    config = row["model_config"]
    attempt = row["idx_answer"]
    if (not row["answer"].strip() or row["input_tokens"] <= 0 or row["output_tokens"] <= 0
            or not isinstance(row["correct"], bool)):
        raise ValueError(f"Unusable MathArena measurement: {config}, {task}, {attempt}")
    reference = (row["problem"], row["gold_answer"])
    if problems.setdefault(task, reference) != reference:
        raise ValueError(f"Inconsistent problem or key for {task}")
    if prompts.setdefault((config, task), row["user_message"]) != row["user_message"]:
        raise ValueError(f"Rerun prompt changed for {config}, {task}")
    model = models.setdefault(config, {"id": row["model_name"], "trials": {}})
    trial = model["trials"].setdefault(task, {})
    if attempt in trial or attempt not in range(4) or model["id"] != row["model_name"]:
        raise ValueError(f"Unexpected trial: {config}, {task}, {attempt}")
    trial[attempt] = int(row["correct"])

for config in configs:
    tasks = models[config]["trials"]
    if set(tasks) != {str(i) for i in range(1, 31)} or any(len(row) != 4 for row in tasks.values()):
        raise ValueError(f"Expected four observations on the same 30 problems for {config}")
print(json.dumps({"models": models, "distinct_prompts": len(set(prompts.values()))}))
