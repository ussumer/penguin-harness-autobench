// Replay published Terminus 2 rewards only. No task code or trajectories are run.
// From the project root, prepare an empty partial clone at .autobench/pilot/tb2:
//   git clone --depth 1 --filter=blob:none --no-checkout https://huggingface.co/datasets/harborframework/terminal-bench-2-leaderboard .autobench/pilot/tb2
//   git -C .autobench/pilot/tb2 fetch --depth 1 --filter=blob:none origin 572b2614be2c0cb2527e14f5b1e4026f1072e6c1
//   node test/pilot/terminal-bench.mjs [.autobench/pilot/tb2]
// A cold clone will fetch only the selected result.json blobs on demand.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pairedPlan, probeB } from "../../skills/autobench-judge/scripts/paired.mjs";
import { shuffled } from "../../skills/autobench-judge/scripts/statistics.mjs";

const repo = process.argv[2] ?? ".autobench/pilot/tb2";
const revision = "572b2614be2c0cb2527e14f5b1e4026f1072e6c1";
const seed = 20261212;
// Frozen prior order, independent of the sampled scores. GLM-5 lacked sufficient
// matched verifier results, so use the complete Kimi submission for this pilot.
const submissions = [
  { id: "DeepSeek-V3.2", family: "DeepSeek", model: "deepseek-chat" },
  { id: "Kimi-k2.5", family: "Kimi", model: "kimi-k2.5:cloud" },
  { id: "Claude-Opus-4.6", family: "Claude", model: "claude-opus-4-6" },
  { id: "GPT-5.3-Codex", family: "GPT", model: "gpt-5.3-codex" },
];
const run = promisify(execFile);
async function git(...args) {
  const { stdout } = await run("git", ["-C", repo, ...args], { maxBuffer: 8 * 1024 * 1024 });
  return stdout;
}

async function indexTrials({ id }) {
  const tree = revision + ":submissions/terminal-bench/2.0/Terminus2__" + id;
  const files = await git("ls-tree", "-r", tree);
  const trials = new Map();
  for (const line of files.split("\n")) {
    const match = line.match(/^100644 blob (\w+)\t[^/]+\/([^/]+)__[^/]+\/result\.json$/);
    if (!match) continue;
    const [, sha, task] = match;
    if (!trials.has(task)) trials.set(task, []);
    trials.get(task).push(sha);
  }
  assert.equal(trials.size, 89, "Unexpected Terminal-Bench 2.0 population");
  return trials;
}

const indices = await Promise.all(submissions.map(indexTrials));
const population = [...indices[0].keys()].sort();
for (const index of indices) assert.deepEqual([...index.keys()].sort(), population);
const ids = shuffled(population, [seed, "audit"]).slice(0, 30);
const { rerun_ids, repeats } = pairedPlan(ids, seed);

async function collect({ id, family, model }, i) {
  const scores = {};
  const reruns = {};
  const sources = {};
  const excluded = [];
  let timeouts = 0;
  for (const task of ids) {
    const count = rerun_ids.includes(task) ? 1 + repeats : 1;
    const valid = [];
    sources[task] = [];
    // Take the first eligible trials in Git tree order. This preserves the same
    // sampled tasks across models even when an infrastructure attempt failed.
    for (const sha of indices[i].get(task)) {
      const row = JSON.parse(await git("cat-file", "blob", sha));
      assert.equal(row.task_name, task);
      assert.equal(row.agent_info.name, "terminus-2");
      assert.equal(row.agent_info.version, "2.0.0");
      assert.equal(row.agent_info.model_info.name, model);
      const error = row.exception_info?.exception_type;
      const reward = row.verifier_result?.rewards?.reward;
      if ((error && error !== "AgentTimeoutError") || reward == null) {
        excluded.push({ task, sha, reason: error ?? "missing reward" });
        continue;
      }
      if (error === "AgentTimeoutError") timeouts++;
      sources[task].push(sha);
      valid.push(reward);
      if (valid.length === count) break;
    }
    assert.equal(valid.length, count, "Insufficient scored trials: " + id + " / " + task);
    scores[task] = valid[0];
    if (count > 1) reruns[task] = valid.slice(1);
  }
  return { id, family, scores, reruns, sources, excluded, timeouts };
}

const models = await Promise.all(submissions.map(collect));
const probe_b = probeB(models, ids, population.length, seed);
console.log(JSON.stringify({ revision, seed, probe_b, task_ids: ids, rerun_ids, models }, null, 2));
