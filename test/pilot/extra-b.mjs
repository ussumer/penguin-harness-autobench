// HumanEval, historical four-family pilot. Re-score archived T=0.8 generations
// with the original 164-task test suite; these are not current frontier models.
// Run node test/pilot/extra-b.mjs after checking out openai/human-eval as in run.mjs.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { pairedPlan, probeB } from "../../skills/autobench-judge/scripts/paired.mjs";
import { shuffled } from "../../skills/autobench-judge/scripts/statistics.mjs";

const output = resolve(".autobench/extra-b");
mkdirSync(output, { recursive: true });
const seed = 20261212;
const source = "https://github.com/evalplus/evalplus/releases/download/v0.1.0/";
const reference = "https://github.com/openai/human-eval/blob/b9453e8f1865df0a0057a1383767caa400acfbcf/data/HumanEval.jsonl.gz";
// Freeze order and trial IDs before inspecting scores.
const ladder = [
  ["codegen-2b", "CodeGen", "04fd09656a95a6d7acf3e708c42174f4f3b96a197a47807d99fa6ac36deb3171"],
  ["starcoder", "StarCoder", "ceecd2550884320b7523f992004e615bb2dc00ad378aae1555e8988ad88f7a47"],
  ["code-llama-34b", "Code Llama", "a4968f333f9005df404bb53cb9c44f6f219a32207438234c4bab949913e314f2"],
  ["chatgpt", "GPT", "d30c99aae23e4a8ed9e7ca23c4f25735237c8de7f37a5c02272a8f45da7b68f7"],
];
function mount(file, name, digest) {
  assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), digest, name);
  return ["--mount", "type=bind,source=" + resolve(file) + ",target=/input/" + name + ",readonly"];
}
const mounts = mount(".autobench/pilot/human-eval/data/HumanEval.jsonl.gz", "base.gz",
  "b796127e635a67f93fb35c04f4cb03cf06f38c8072ee7cee8833d7bee06979ef");
for (const [id, , digest] of ladder) {
  const file = join(output, id + ".zip");
  if (!existsSync(file)) {
    const data = execFileSync("curl", ["-fsSL", "--retry", "2", source + id + "_temp_0.8.zip"],
      { maxBuffer: 24 * 1024 * 1024 });
    assert.equal(createHash("sha256").update(data).digest("hex"), digest);
    writeFileSync(file, data);
  }
  mounts.push(...mount(file, id + ".zip", digest));
}

const pool = Array.from({ length: 164 }, (_, i) => "HumanEval/" + i);
const task_ids = shuffled(pool, [seed, "audit"]).slice(0, 60);
const plan = pairedPlan(task_ids, seed);
const runner = readFileSync(new URL("extra-b.py", import.meta.url), "utf8");
const raw = execFileSync("docker", [
  "run", "--rm", "-i", "--network", "none", "--read-only", "--user", "65534:65534",
  "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "32",
  "--cpus", "1", "--memory", "512m", ...mounts,
  "python@sha256:78387bc3881b8273120a12ebe6c1ab22b018ccc2c9adf565ae1ac9b536e184ea",
  "python", "-I", "-B", "-c", runner,
], { input: JSON.stringify({ plan, ladder, pool }), encoding: "utf8", timeout: 1500000 });
const { models, reference_passes } = JSON.parse(raw);
const probe_b = probeB(models, task_ids, pool.length, seed);
const report = { source, reference, seed, ...plan, reference_passes, models, probe_b };
writeFileSync(join(output, "report.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(probe_b, null, 2));
