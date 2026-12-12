// node test/pilot/protocol.mjs [cache-directory]
// Fetch only the pinned scoring files and published measurements. Execute
// scoring controls in two independent Docker containers with no host mounts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { judge } from "../../skills/autobench-judge/scripts/judge.mjs";

const cache = process.argv[2] ?? ".autobench/protocol";
const sources = {
  TritonBench: {
    repo: "thunlp/TritonBench", revision: "603e28a5050e8c268f6883a69709d477a272d49a",
    files: { comparator: "EVAL/eval_G/1_exe_acc.py" },
  },
  TableBench: {
    repo: "TableBench/TableBench", revision: "49f399e12bd1487e5b404027c79abefdba370555",
    files: {
      aggregator: "eval_tablebench_script.py",
      scores: "eval_examples/evaluation_results/llm_eval_subtype_results.json",
      examples: "eval_examples/evaluation_results/overall_sim_inference_results.json",
    },
  },
  DataSciBench: {
    repo: "THUDM/DataSciBench", revision: "84ef3d4d94d7362a5149cf14a73dc168fc4f2f33",
    files: {
      aggregator: "evaluation_results/calculate_final_metric.py",
      trials: "evaluation_results/results/gpt-4o-2024-05-13_results.csv",
      summary: "evaluation_results/final_results.csv",
    },
  },
};

mkdirSync(cache, { recursive: true });
const input = {};
for (const [name, { repo, revision, files }] of Object.entries(sources)) {
  const dir = join(cache, name);
  if (!existsSync(join(dir, ".git"))) {
    execFileSync("git", ["clone", "--filter=blob:none", "--no-checkout", "--depth=1",
      "https://github.com/" + repo + ".git", dir]);
  }
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  if (git("rev-parse", "HEAD").trim() !== revision) {
    git("fetch", "--depth=1", "--filter=blob:none", "origin", revision);
  }
  input[name] = Object.fromEntries(Object.entries(files).map(([key, path]) =>
    [key, git("cat-file", "blob", revision + ":" + path)]));
}

const code = readFileSync(new URL("protocol.py", import.meta.url), "utf8");
function run() {
  const stdout = execFileSync("docker", [
    "run", "--rm", "-i", "--network", "none", "--read-only", "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges", "--pids-limit", "32", "--memory", "256m",
    "--cpus", "1", "--tmpfs", "/tmp:rw,noexec,nosuid,size=4m", "--user", "65534:65534",
    "python@sha256:78387bc3881b8273120a12ebe6c1ab22b018ccc2c9adf565ae1ac9b536e184ea",
    "python", "-I", "-B", "-c", code,
  ], { input: JSON.stringify(input), encoding: "utf8", timeout: 60000 });
  return JSON.parse(stdout);
}

const runs = [run(), run()];
assert.deepEqual(runs[0], runs[1], "Scoring controls did not reproduce");
const results = {};
for (const [name, source] of Object.entries(sources)) {
  const poc = {
    scope: "protocol", sandbox: true, trace: "protocol.json#/" + name + "/trials",
    expected: runs[0][name].expected, observed: runs.map(run => run[name].observed),
  };
  const report = judge({ round_id: "pilot", domain: "scoring", protocol: { poc } });
  results[name] = { source, trials: runs.map(run => run[name]), protocol: { poc }, report };
}
const report = JSON.stringify(results, null, 2);
writeFileSync(join(cache, "protocol.json"), report + "\n");
console.log(report);
