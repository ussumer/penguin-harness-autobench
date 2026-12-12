// MathArena (CC BY-NC-SA 4.0), AIME 2025. Run with Node, curl and Python + pyarrow:
//   node test/pilot/aime.mjs [cache-dir]
// Replay the published scores. No model credentials or new inference are needed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pairedPlan, probeB } from "../../skills/autobench-judge/scripts/paired.mjs";
import { shuffled } from "../../skills/autobench-judge/scripts/statistics.mjs";

const seed = 20261212;
const source = "https://huggingface.co/datasets/MathArena/aime_2025_outputs";
const revision = "16e93d3bb9b0a25ea9422893464d46b3c5ff0ae9";
const sha256 = "c7980ee5518384624cb690d08b03bfff5892d19141b7ca1de666a2e863b0e589";
const cache = process.argv[2] ?? ".autobench/aime";
const parquet = join(cache, "outputs.parquet");
mkdirSync(cache, { recursive: true });
if (!existsSync(parquet)) {
  const url = source + "/resolve/" + revision + "/data/train-00000-of-00001.parquet";
  execFileSync("curl", ["-fsSL", "--retry", "2", "--retry-all-errors", "--remove-on-error", "-o", parquet, url]);
}
assert.equal(createHash("sha256").update(readFileSync(parquet)).digest("hex"), sha256, "MathArena snapshot mismatch");

// Frozen before reading correctness. GLM-4.7 had only 117 out of 120 records.
const ladder = [
  { family: "Qwen", model_config: "qwen/qwen3_30b_a3b" },
  { family: "DeepSeek", model_config: "deepseek/deepseek_v32_dec" },
  { family: "Gemini", model_config: "gemini/gemini-3-flash" },
  { family: "GPT", model_config: "openai/gpt-52-high" },
];
const reader = fileURLToPath(new URL("aime-read.py", import.meta.url));
const data = JSON.parse(execFileSync("python", [reader, parquet, ...ladder.map(model => model.model_config)]));
const task_ids = shuffled(Array.from({ length: 30 }, (_, i) => String(i + 1)), [seed, "audit"]);
const { rerun_ids } = pairedPlan(task_ids, seed);
const models = ladder.map(model => {
  const { id, trials } = data.models[model.model_config];
  const scores = Object.fromEntries(task_ids.map(task => [task, trials[task][0]]));
  const reruns = Object.fromEntries(rerun_ids.map(task => [task, [1, 2, 3].map(i => trials[task][i])]));
  return { ...model, id, scores, reruns };
});
const probe_b = probeB(models, task_ids, task_ids.length, seed);
const report = {
  source, revision, sha256, seed, distinct_prompts: data.distinct_prompts,
  task_ids, rerun_ids, models, probe_b, u2: probe_b.decision,
};
writeFileSync(join(cache, "report.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(probe_b, null, 2));
