// Compute every prediction before opening the answer key. The user's HTML and
// private journals remain local. Run npm run test:regression -- path/to/v5.html.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { judge } from "../../skills/autobench-judge/scripts/judge.mjs";
import { pairedPlan, probeB } from "../../skills/autobench-judge/scripts/paired.mjs";
import { assessLabels, auditPlan, itemVerdict } from "../../skills/autobench-judge/scripts/evidence.mjs";
import { referenceValidity } from "../../skills/autobench-judge/scripts/reference.mjs";
import { sampleInterval, validity } from "../../skills/autobench-judge/scripts/statistics.mjs";
import { plateau, source as plateauSource } from "./plateau.mjs";
import { formatReport } from "./report.mjs";

const cohorts = {
  deepswe: ["DeepSWE (全113题)", "DeepSWE (41题子集)"],
  "terminal-bench-science": ["TB-Science (全70题)", "TB-Science (31题子集)"],
  "terminal-bench-4": ["Terminal-Bench 4.0"],
  "gdp-pdf": ["GDP.pdf"],
  "aa-omniscience": ["AA-Omniscience v1.1"],
  "hle-diamond": ["HLE-Diamond"],
  "harvey-lab": ["Harvey LAB"],
  automationbench: ["AutomationBench"],
};
const json = file => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const key = row => JSON.stringify([row.name, row.axis]);

export function readKey(html) {
  const data = html.match(/const DATA\s*=\s*(\{.*?\});\s*const tbody/s);
  assert.ok(data, "Expected the v5 DATA table");
  const rows = JSON.parse(data[1]).entries.map(({ name, axis, adr }) => ({ name, axis, expected: adr }));
  assert.equal(rows.length, 152);
  assert.equal(new Set(rows.map(row => row.name)).size, 143);
  assert.equal(new Set(rows.map(key)).size, rows.length);
  assert.ok(rows.every(row => ["u1", "u2"].includes(row.axis) && ["A", "D", "R"].includes(row.expected)));
  return rows;
}

export function compare(expected, predictions) {
  const results = new Map(predictions.map(row => [key(row), row]));
  assert.equal(results.size, predictions.length, "Duplicate benchmark and use");
  const rows = expected.map(row => {
    const observation = results.get(key(row));
    // The policy abstains on missing data. There is no evidence-based
    // prediction to include in the verified denominator, even for a D key.
    if (!observation) return { ...row, method: "missing", policy: "D", predicted: null, match: null };
    results.delete(key(row));
    assert.ok(["A", "D", "R"].includes(observation.predicted));
    const policy = observation.historical?.decision ?? observation.predicted;
    return { ...observation, ...row, policy, match: observation.predicted === row.expected };
  });
  assert.equal(results.size, 0, "Unmatched source IDs: " + [...results.keys()].join(", "));
  return rows;
}

function publicAudits() {
  const epoch = json(new URL("./epoch.json", import.meta.url));
  const studies = json(new URL("./audits.json", import.meta.url));
  const rows = [];
  for (const record of json(new URL("./scope.json", import.meta.url))) {
    // These are use-specific policy checks. They do not execute a grader.
    if (record.use === "combined_refusal_and_helpfulness") {
      const { refusal_targets, helpful_targets } = record;
      const constantRefusal = refusal_targets / (refusal_targets + helpful_targets);
      rows.push({ name: record.name, axis: "u1", source: record.source, evidence: record,
        method: "scope", predicted: constantRefusal === 1 ? "R" : "D" });
    } else if (record.use === "correctness_and_timing") {
      rows.push({ name: record.name, axis: "u1", source: record.source, evidence: record,
        method: "external", predicted: record.reported_failures.length ? "R" : "D" });
    }
  }
  for (const study of [...epoch, ...studies]) {
    // BFCL has an independent task audit AND a non-equivalent model slice.
    // Keep the slice separate. These sources must not be pooled.
    if (study.design === "model_slice" && epoch.some(row => row.name === study.name)) continue;
    const source = study.source ?? "https://epoch.ai/benchmarks/" + study.slug + "/review";
    const evidence = { ...study, d: 0 }; // these particular audits report binary events
    const result = referenceValidity(evidence);
    const row = { name: study.name, axis: "u1", source, evidence, predicted: result.decision };
    if (study.design === "public_subset") {
      // Reproduce the historical CP calculation separately. An availability
      // sample cannot establish an equally tight bound for every task.
      row.method = "restricted";
      const interval = sampleInterval(evidence);
      row.historical = { interval, decision: validity(interval) };
      row.interval = result.interval;
      row.observed = result.observed;
    } else {
      row.method = result.externalOnly ? "external" : result.restricted ? "restricted" : "counts";
      row.interval = result.interval ?? result.diagnostic;
    }
    const other = studies.find(item => item.name === study.name && item !== study);
    if (other) row.separate_study = { evidence: other, ...referenceValidity({ ...other, d: 0 }) };
    rows.push(row);
  }
  return rows;
}

export function predict(root) {
  const rows = publicAudits();
  for (const { name, N, top1, top5, saturation, u2 } of plateau()) {
    rows.push({ name, axis: "u2", method: "snapshot", predicted: u2, N, top1, top5, saturation,
      source: plateauSource });
  }
  const ble = json(join(root, "ble/report.json"));
  assert.deepEqual(ble.cohorts.map(row => row.slug).sort(), Object.keys(cohorts).sort());
  for (const row of ble.cohorts) {
    const [name, clean] = cohorts[row.slug];
    const { m, r, d } = row.reference;
    const { interval, decision } = referenceValidity({ design: m === row.N ? "census" : "sample", m, r, d, N: row.N });
    rows.push({ name, axis: "u1", method: "ble", predicted: decision, interval, m, r, d, N: row.N,
      source: row.source, replay: row.replay, probabilities: row.probabilities });
    if (clean) {
      const size = m - r - d;
      assert.equal(size, row.accepted_subset.N);
      const subset = referenceValidity({ design: "census", r: 0, d: 0, m: size, N: size });
      rows.push({ name: clean, axis: "u1", method: "subset", predicted: subset.decision,
        interval: subset.interval, N: size, source: row.source, replay: row.accepted_subset });
    }
  }
  const controls = json(join(root, "protocol/protocol.json"));
  assert.deepEqual(Object.keys(controls).sort(), ["DataSciBench", "TableBench", "TritonBench"]);
  for (const [name, control] of Object.entries(controls)) {
    const { trials, source, protocol } = control;
    assert.equal(trials.length, 2);
    assert.deepEqual(trials[0], trials[1]);
    assert.deepEqual(protocol.poc.observed, trials.map(t => t.observed));
    assert.equal(protocol.poc.expected, trials[0].expected);
    const measured = judge({ round_id: "pilot", domain: "scoring", protocol });
    rows.push({ name: name === "TritonBench" ? "TritonBench v1" : name, axis: "u1", method: "control",
      predicted: measured.u1, interval: measured.loss_interval, trials,
      source: "https://github.com/" + source.repo + "/tree/" + source.revision });
  }
  const graph = json(join(root, "graphwalks/journal.json"));
  const graphSample = judge(graph);
  assert.equal(graph.task_ids.length, 1150);
  assert.equal(graphSample.status, "needs_models");
  const all = assessLabels(graph.task_ids.map(id => itemVerdict(graph.reviews[id])), graph.task_ids.length);
  rows.push({ name: "GraphWalks", axis: "u1", method: "solver", predicted: all.decision,
    interval: all.interval, N: all.m, r: all.r, d: all.d, probe: graphSample.probe_a,
    source: "https://huggingface.co/datasets/openai/graphwalks/tree/" + graph.revision });
  const { paired, human } = pairedReplays(root, rows);
  rows.push({ name: "HumanEval", axis: "u1", method: "incomplete", predicted: human.u1,
    N: human.task_count, interval: human.loss_interval, probe: human.probe_a,
    source: "https://github.com/openai/human-eval/tree/b9453e8f1865df0a0057a1383767caa400acfbcf" });
  const crosscheck = json(join(root, "humaneval/crosscheck.json"));
  assert.equal(crosscheck.pool_size, human.task_count);
  const checks = {};
  for (const [name, run] of Object.entries(crosscheck.comparisons)) {
    assert.equal(run.passed + Object.keys(run.failures).length, crosscheck.pool_size);
    checks[name] = run.passed;
  }
  return { rows, paired, human, checks };
}

function tally(rows) {
  const matched = rows.filter(row => row.match === true).length;
  const mismatches = rows.filter(row => row.match === false).map(row => row.name + "/" + row.axis);
  return { rows: rows.length, matched, mismatches };
}

// Recompute the full paired probe for every binary assignment to the three
// timed-out attempts. Never replace the actual scores with an imputation.
function timeoutSensitivity({ models, task_ids, seed }, N) {
  const missing = models.flatMap((model, index) => model.timeouts.map(([id, trial]) => [index, id, trial]));
  if (missing.length > 10) return { timeouts: missing.length, evaluated: 0 };
  const decisions = { A: 0, D: 0, R: 0 };
  const bounds = [];
  for (let mask = 0; mask < 2 ** missing.length; mask++) {
    const copy = structuredClone(models);
    missing.forEach(([index, id, trial], bit) => {
      const value = (mask >> bit) & 1;
      if (trial === 0) copy[index].scores[id] = value;
      else copy[index].reruns[id][trial - 1] = value;
    });
    const result = probeB(copy, task_ids, N, seed);
    decisions[result.decision]++;
    bounds.push(result.interval[1]);
  }
  return { timeouts: missing.length, evaluated: bounds.length, decisions, largestUpper: Math.max(...bounds) };
}

// The original top-five snapshot and the historical four-family runs have
// different model populations. Never substitute one prediction for the other.
function pairedReplays(root, rows) {
  const paired = [];
  let human;
  for (const [name, path] of [["HumanEval", "extra-b/report.json"], ["AIME 2025", "aime/report.json"]]) {
    const measured = json(join(root, path));
    const baseline = rows.find(row => row.axis === "u2" && row.name === name);
    const { models, seed, task_ids, rerun_ids } = measured;
    assert.equal(seed, 20261212);
    assert.deepEqual(rerun_ids, pairedPlan(task_ids, seed).rerun_ids);
    for (const model of models) {
      assert.deepEqual(Object.keys(model.scores).sort(), [...task_ids].sort());
      assert.deepEqual(Object.keys(model.reruns).sort(), [...rerun_ids].sort());
    }
    let result;
    let sensitivity;
    if (name === "HumanEval") {
      const journal = json(join(root, "pilot/human_eval.json"));
      assert.equal(measured.reference_passes, baseline.N);
      assert.equal(journal.task_ids.length, baseline.N);
      assert.equal(seed, journal.seed);
      assert.deepEqual(task_ids, judge(journal).request.task_ids);
      human = judge({ ...journal, models });
      assert.equal(human.status, "ok");
      result = human.probe_b;
      sensitivity = timeoutSensitivity(measured, baseline.N);
    } else {
      const pool = Array.from({ length: baseline.N }, (_, i) => String(i + 1));
      assert.deepEqual(task_ids, auditPlan(pool, seed).samples[0]);
      result = probeB(models, task_ids, baseline.N, seed);
    }
    paired.push({ name, axis: "u2", originalN: baseline.N, originalS: baseline.saturation,
      originalSpread: (baseline.top1 - baseline.top5) / 100,
      predicted: result.decision, ...result, sensitivity, seed, source_file: path,
      source: measured.revision ? measured.source + "/tree/" + measured.revision : measured.source,
      trials: models.length * (task_ids.length + 3 * rerun_ids.length) });
  }
  return { paired, human };
}

function matchReplays(expected, predictions) {
  const keys = new Map(expected.map(row => [key(row), row.expected]));
  return predictions.map(row => {
    assert.ok(keys.has(key(row)), "Unmatched replay " + key(row));
    return { ...row, expected: keys.get(key(row)), match: keys.get(key(row)) === row.predicted };
  });
}

export function evaluate(expected, observations) {
  const { rows: predictions, human, checks } = observations;
  const rows = compare(expected, predictions);
  const methods = [...new Set(rows.map(row => row.method))];
  const byMethod = Object.fromEntries(methods.map(method => [method, tally(rows.filter(row => row.method === method))]));
  const resampled = matchReplays(expected, predictions.filter(row => row.replay).map(row => ({
    name: row.name, axis: row.axis, N: row.N, ...row.replay.stages.at(-1),
    predicted: row.replay.decision, probabilities: row.probabilities,
  })));
  const paired = matchReplays(expected, observations.paired);
  const missing = rows.filter(row => row.method === "missing");
  const missingDecisive = missing.filter(row => row.expected !== "D").map(row => row.name + "/" + row.axis);
  const scopeChanges = rows.filter(row => row.historical && row.historical.decision !== row.predicted);
  const historical = rows.filter(row => row.policy !== row.expected).map(row => row.name + "/" + row.axis);
  const summary = {
    benchmarks: new Set(rows.map(row => row.name)).size, axes: rows.length, byMethod,
    numeric: tally(rows.filter(row => ["snapshot", "counts", "ble", "subset"].includes(row.method))),
    executed: tally(rows.filter(row => ["solver", "control"].includes(row.method))),
    resampled: tally(resampled), paired: tally(paired),
    missingByAxis: Object.fromEntries(["u1", "u2"].map(axis => [axis, missing.filter(row => row.axis === axis).length])),
    missingDecisive, scopeChanges: scopeChanges.map(row => row.name),
    failures: {
      reference: tally(rows).mismatches, historical,
      resampled: tally(resampled).mismatches, paired: tally(paired).mismatches, missingDecisive,
    },
  };
  summary.passed = Object.values(summary.failures).every(list => list.length === 0);
  return { summary, resampled, paired, human, checks, rows };
}

export function regression(htmlPath, root = ".autobench") {
  const observations = predict(root);
  const predictions = createHash("sha256").update(JSON.stringify(observations)).digest("hex");
  const html = readFileSync(htmlPath, "utf8");
  const expected = readKey(html);
  const report = evaluate(expected, observations);
  report.digests = { predictions, html: createHash("sha256").update(html).digest("hex") };
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.ok(process.argv[2], "Usage: npm run test:regression -- path/to/v5.html [evidence-dir]");
  const root = process.argv[3] ?? ".autobench";
  const result = regression(process.argv[2], root);
  const out = join(root, "regression");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "comparison.json"), JSON.stringify(result, null, 2) + "\n");
  writeFileSync(join(out, "comparison.md"), formatReport(result));
  console.log(JSON.stringify(result.summary, null, 2));
  if (!result.summary.passed) process.exitCode = 1;
}
