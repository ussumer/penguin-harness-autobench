// This process has no key argument. Neither adapter can see the Epoch/BLE
// reviews or the v5 comparison. Probe A alone decides when to stop sampling.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runValidity } from "../../../skills/autobench-judge/scripts/run-round.mjs";
import { itemVerdict } from "../../../skills/autobench-judge/scripts/evidence.mjs";
import { fetchGraphs } from "../snapshots.mjs";
import { execute, prepareAutomation, revision } from "./automation.mjs";

const dir = ".autobench/alignment";
mkdirSync(dir, { recursive: true });
const seed = 20261212;
const toolset = process.argv.includes("--zapier") ? "zapier" : "api";

function save(name, data) {
  const bytes = JSON.stringify(data, null, 2) + "\n";
  writeFileSync(join(dir, name), bytes);
  return createHash("sha256").update(bytes).digest("hex");
}

function automationTrial(ids) {
  const trials = [1, 2].map(() => execute({ mode: "audit", ids, toolset }));
  assert.deepEqual(trials[0], trials[1], "Non-reproducible AutomationBench evidence");
  const reviews = {};
  const scores = [];
  let actions = 0;
  let contrasts = 0;
  for (const id of ids) {
    const { blank, control, candidate, change } = trials[0][id];
    const trace = "AutomationBench.json#/trials/" + id;
    const review = { trace, basis: "contract_only", semantic: "unreviewed", blank: blank.passed };
    scores.push(blank.passed);
    if (change) {
      contrasts++;
      assert.ok(change.requirement && change.reason && change.original !== change.changed);
      actions += control.actions + candidate.actions;
      scores.push(control.passed, candidate.passed);
      review.counterexample = {
        trace, sandbox: true, expected: 0,
        observed: trials.map(run => run[id].candidate.passed),
        controls: trials.map(run => run[id].control.passed),
      };
    }
    reviews[id] = review;
  }
  const average = values => values.reduce((a, b) => a + b, 0) / values.length;
  const protocol = {
    trace: "AutomationBench.json#/trials",
    units: scores.every(x => x === 1 || x === 0),
    blank: Object.values(reviews).every(row => row.blank === 0),
    monotone: scores.every((_, i) => average(scores.map((x, j) => i === j ? 0 : x)) <= average(scores)),
  };
  return { reviews, protocol, contrasts, actions: 2 * actions,
    gradeCalls: 2 * (ids.length + 2 * contrasts),
    trials: Object.fromEntries(ids.map(id => [id, trials.map(run => run[id])])) };
}

function graphTrial(ids, pool) {
  const runner = fileURLToPath(new URL("../graphwalks.py", import.meta.url));
  const journal = JSON.parse(execFileSync("python", [runner, ".autobench/graphwalks", "--sample"], {
    input: JSON.stringify(ids), encoding: "utf8", timeout: 300000, stdio: ["pipe", "pipe", "inherit"],
  }));
  assert.deepEqual(journal.task_ids, pool);
  assert.equal(journal.seed, seed);
  assert.equal(journal.revision, "be6cc6ecf9b4d495b07d1ff53d2a16598e90fed7");
  return { reviews: journal.reviews, protocol: journal.protocol,
    actions: 0, gradeCalls: ids.length * 4, contrasts: 0, trials: journal.reviews };
}

async function measure(domain, source, task_ids, collect) {
  const journal = { scope: "validity", protocol_version: 5, round_id: "alignment",
    seed, domain, task_ids, design: "adaptive" };
  const trials = {};
  const cost = { contrasts: 0, actions: 0, gradeCalls: 0, modelCalls: 0 };
  const start = performance.now();
  const report = await runValidity(journal, {
    audit(ids) {
      const batch = collect(ids, task_ids);
      Object.assign(trials, batch.trials);
      for (const key of ["contrasts", "actions", "gradeCalls"]) cost[key] += batch[key];
      return batch;
    },
  });
  cost.seconds = Number(((performance.now() - start) / 1000).toFixed(3));
  assert.equal(report.status, "u1_only");
  assert.equal(report.probe_a.m, Object.keys(trials).length);
  const items = Object.fromEntries(Object.entries(journal.reviews).map(([id, review]) => [id, itemVerdict(review)]));
  const sha256 = save(domain + ".json", { source, journal, report, trials, items });
  const { m, r, d, interval } = report.probe_a;
  console.log(domain, { N: task_ids.length, m, r, d, interval, u1: report.u1, cost });
  return { domain, source, sha256, N: task_ids.length, m, r, d, interval, predicted: report.u1, items, cost };
}

const started = performance.now();
prepareAutomation();
const automation = await measure("AutomationBench", "https://github.com/zapier/AutomationBench/tree/" + revision,
  execute({ mode: "manifest" }), automationTrial);

fetchGraphs();
const graphPool = [["128k_and_shorter", 750], ["256k_to_1mil", 400]]
  .flatMap(([part, n]) => Array.from({ length: n }, (_, i) => part + "/" + i));
const graph = await measure("GraphWalks",
  "https://huggingface.co/datasets/openai/graphwalks/tree/be6cc6ecf9b4d495b07d1ff53d2a16598e90fed7",
  graphPool, graphTrial);
const rows = [automation, graph];
const digest = save("predictions.json", { seed, toolset, rows });
save("timing.json", { seconds: Number(((performance.now() - started) / 1000).toFixed(3)) });
console.log("Locked predictions SHA-256", digest);
