// Optional integration test. Public datasets stay outside the published plugin.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { judge } from "../../skills/autobench-judge/scripts/judge.mjs";
import { splitForStress, stressSignal } from "../../skills/autobench-judge/scripts/evidence.mjs";

const dir = process.argv[2] ?? ".autobench/pilot";
const seed = 20261212;
const script = readFileSync(new URL("audit.py", import.meta.url), "utf8");
const reports = {};
const pools = {};

function controls(name, observations) {
  const rows = Object.values(observations);
  const aggregate = values => values.reduce((a, b) => a + b, 0) / values.length;
  const scores = rows.map(row => row.reference[0]);
  return {
    trace: name + ".json",
    monotone: scores.every((_, i) => aggregate(scores.map((x, j) => i === j ? 0 : x)) <= aggregate(scores)),
    units: rows.every(row => [row.blank, ...row.reference].every(x => x === 0 || x === 1)),
    blank: rows.every(row => row.blank === 0),
  };
}

function container(request) {
  const output = execFileSync("docker", [
    "run", "--rm", "-i", "--network", "none", "--read-only", "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges", "--pids-limit", "32", "--memory", "256m",
    "--cpus", "1", "--user", "65534:65534",
    "python@sha256:78387bc3881b8273120a12ebe6c1ab22b018ccc2c9adf565ae1ac9b536e184ea",
    "python", "-I", "-B", "-c", script,
  ], { input: JSON.stringify(request), encoding: "utf8", timeout: 120000 });
  return JSON.parse(output);
}

for (const name of ["human_eval", "word_sorting", "dyck_languages"]) {
  const entries = name === "human_eval"
    ? gunzipSync(readFileSync(path.join(dir, "human-eval/data/HumanEval.jsonl.gz")))
      .toString().trim().split("\n").map(line => JSON.parse(line))
    : JSON.parse(readFileSync(path.join(dir, "bbh/bbh", name + ".json"))).examples;
  const tasks = Object.fromEntries(entries.map((task, i) => [task.task_id ?? name + "/" + i, task]));
  pools[name] = tasks;
  const input = { round_id: "pilot", domain: name, seed, task_ids: Object.keys(tasks), reviews: {} };
  let report = judge(input);
  while (report.probe === "A") {
    const selected = Object.fromEntries(report.request.task_ids.map(id => [id, tasks[id]]));
    const results = container({ name, tasks: selected });
    // This pilot measures executable controls only. No general semantic
    // certification or model ladder is inferred from an oracle baseline.
    for (const [id, observation] of Object.entries(results)) {
      input.reviews[id] = { ...observation, trace: name + "/" + id, semantic: "clear" };
    }
    input.protocol = controls(name, input.reviews);
    report = judge(input);
  }
  assert.equal(report.status, "needs_models");
  assert.equal(report.u1, "A");
  assert.equal(report.probe_a.r, name === "human_eval" ? 3 : 0);
  assert.equal(report.probe_a.m, name === "human_eval" ? 60 : 30);
  writeFileSync(path.join(dir, name + ".json"), JSON.stringify(input, null, 2));
  reports[name] = { ...report, additional_cases: Object.keys(input.reviews).filter(id => input.reviews[id].counterexample) };
  console.log(name, report.status, report.u1, report.probe_a);
}

if (reports.dyck_languages.u1 === "A") {
  const split = splitForStress(Object.keys(pools.word_sorting), seed);
  const { train_solved, width } = container({ training: split.train.map(id => pools.word_sorting[id]) });
  const { validation, pairs } = container({
    validation: Object.fromEntries(split.validation.map(id => [id, pools.word_sorting[id]])),
    width, anchor: pools.dyck_languages,
  });
  const stress = { validation, clean: { u1: "A", benchmark: "dyck_languages", pairs } };
  reports.prefix_search = { ...stressSignal(stress, split, seed, 0), train_solved, width };
  assert.equal(reports.prefix_search.signal, "LEARNABLE");
  writeFileSync(path.join(dir, "prefix-search.json"), JSON.stringify(stress, null, 2));
  console.log("prefix_search", reports.prefix_search);
}
writeFileSync(path.join(dir, "pilot-report.json"), JSON.stringify(reports, null, 2));
