import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { itemVerdict, splitForStress } from "../skills/autobench-judge/scripts/evidence.mjs";
import { judge } from "../skills/autobench-judge/scripts/judge.mjs";
import { blindPlan, itemMetrics, pilotMetrics } from "../skills/autobench-judge/scripts/pilot.mjs";
import { runRound } from "../skills/autobench-judge/scripts/run-round.mjs";

const cli = fileURLToPath(new URL("../skills/autobench-judge/scripts/judge.mjs", import.meta.url));
const pass = { blank: 0, reference: [1, 1, 1], semantic: "clear", trace: "trials" };
const proof = { trace: "two-replays", sandbox: true, expected: 0, observed: [1, 1] };
const protocol = { monotone: true, units: true, blank: true, trace: "controls" };

function journal(n = 113) {
  return {
    round_id: "v0", domain: "pilot", seed: 42,
    task_ids: Array.from({ length: n }, (_, i) => "task-" + i),
    models: [0, 1, 2, 3].map(i => ({ id: String(i), family: "family-" + i })),
  };
}

function harness() {
  return {
    checkProtocol: () => protocol,
    review: ids => Object.fromEntries(ids.map(id => [id, pass])),
    solve: model => Number(model) / 3,
    train: ids => ({ ids }),
    evaluate(candidate, ids) {
      assert.ok(ids.every(id => !candidate.ids.includes(id)));
      return {
        validation: ids.map(id => ({ id, before: 0, after: 1 })),
        clean: { benchmark: "private-anchor", u1: "A", pairs: [{ id: "private-id", before: 1, after: 1 }] },
      };
    },
  };
}

test("CLI resumes a private journal, refuses old schemas, and rejects an empty pool", () => {
  const input = journal();
  const invoke = x => spawnSync(process.execPath, [cli], { input: JSON.stringify(x), encoding: "utf8" });
  const initial = JSON.parse(invoke(input).stdout);
  assert.equal(initial.probe, "A");
  assert.equal(initial.request.task_ids.length, 30);
  assert.deepEqual(judge({ ...input, task_ids: input.task_ids.toReversed() }), initial);
  const reviews = harness().review(initial.request.task_ids);
  const next = JSON.parse(invoke({ ...input, protocol, reviews, models: [] }).stdout);
  assert.equal(next.status, "needs_models");
  assert.deepEqual(next.request.task_ids, initial.request.task_ids);
  assert.equal(next.request.rerun_ids.length, 12);
  assert.equal(judge(journal(0)).status, "benchmark_invalid");
  assert.throws(() => judge({ ...input, task_ids: ["x", "x"] }), /Duplicate/);
  const bad = invoke({ ...input, protocol_version: 2 });
  assert.equal(bad.status, 1);
  assert.equal(JSON.parse(bad.stderr).status, "evaluation_failed");
});

test("only measured item failures raise the lower bound", () => {
  assert.equal(itemVerdict({ ...pass, blank: 0.1 }), "R");
  assert.equal(itemVerdict({ ...pass, reference: [1, 0, 1] }), "R");
  assert.equal(itemVerdict({ ...pass, counterexample: proof }), "R");
  assert.equal(itemVerdict({ ...pass, counterexample: { ...proof, observed: [1] } }), "D");
  assert.equal(itemVerdict({ ...pass, counterexample: { ...proof, sandbox: false } }), "D");
  const rounding = { ...proof, expected: 0.3, observed: [0.1 + 0.2, 0.1 + 0.2] };
  assert.equal(itemVerdict({ ...pass, counterexample: rounding }), "D");
  assert.equal(itemVerdict({ ...pass, semantic: "doubtful" }), "D");
  assert.throws(() => itemVerdict({ ...pass, reference: [1, null, 1] }));
});

test("CLI checks the journal against the actual published Harbor pool", t => {
  const dir = mkdtempSync(join(tmpdir(), "adr-pool-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "evidence.json");
  const input = journal(2);
  for (const id of input.task_ids) {
    mkdirSync(join(dir, id));
    writeFileSync(join(dir, id, "task.toml"), 'version = "1.0"');
  }
  const invoke = () => spawnSync(process.execPath, [cli, file, "--harbor", dir], { encoding: "utf8" });
  writeFileSync(file, JSON.stringify(input));
  assert.deepEqual(JSON.parse(invoke().stdout), judge(input));
  input.task_ids.pop();
  writeFileSync(file, JSON.stringify(input));
  assert.match(invoke().stderr, /pool differs/);
});

test("30 to 60 is cumulative, and the paired sample includes disputed tasks", async () => {
  const input = journal();
  const batches = [];
  const report = await runRound(input, {
    ...harness(),
    review(ids) {
      batches.push(ids);
      return Object.fromEntries(ids.map((id, i) => [id, i < 3 ? { ...pass, semantic: "doubtful" } : pass]));
    },
  });
  assert.deepEqual(batches.map(batch => batch.length), [30, 30]);
  assert.equal(new Set(batches.flat()).size, 60);
  assert.deepEqual(report.probe_a.stages.map(s => [s.r, s.d, s.decision]), [[0, 3, "D"], [0, 6, "D"]]);
  assert.equal(report.loss_interval[0], 0);
  assert.equal(report.probe_b.m, 60);
  assert.equal(report.u2, "A");
  assert.deepEqual(Object.keys(input.models[0].scores), batches.flat());
});

test("confirmed failures stop RSI early while keeping u2 independent", async () => {
  const hooks = harness();
  hooks.train = () => assert.fail("early stop must skip optimization");
  const failed = { ...journal(), rsi_enabled: true };
  const first = await runRound(failed, {
    ...hooks, review: ids => Object.fromEntries(ids.map((id, i) => [id, i < 12 ? { ...pass, blank: 1 } : pass])),
  });
  assert.equal(first.probe_a.m, 30);
  assert.deepEqual([first.u1, first.u2, first.rsi_signal], ["R", "A", "SKIPPED_R"]);
  const global = await runRound({ ...journal(), rsi_enabled: true }, {
    ...hooks, checkProtocol: () => ({ ...protocol, poc: { ...proof, scope: "protocol" } }),
  });
  assert.deepEqual(global.loss_interval, [1, 1]);
  assert.equal(global.probe_a.m, 0);
  assert.equal(global.u1, "R");
  const suspect = await runRound(journal(), { ...hooks, checkProtocol: () => ({ ...protocol, units: false }) });
  assert.equal(suspect.u1, "D");
  assert.equal(suspect.system_loss, 0);
  const local = ["task-0", "task-1"].map(id => ({ ...proof, id }));
  const confirmed = await runRound({ ...journal(10), rsi_enabled: true, rsi: { local } }, hooks);
  assert.equal(confirmed.u1, "R");
  assert.equal(confirmed.probe_c.local_in_sample, 2);
});

test("RSI uses the frozen holdout and publishes only aggregate changes", async () => {
  const input = { ...journal(), rsi_enabled: true, rsi: {} };
  const report = await runRound(input, harness());
  assert.deepEqual([report.status, report.u1, report.u2, report.rsi_signal], ["ok", "A", "A", "LEARNABLE"]);
  assert.doesNotMatch(JSON.stringify(report), /private-id|private-anchor|task-/);
  assert.deepEqual(judge(JSON.parse(JSON.stringify(input))), report);
  input.rsi.clean.pairs[0].after = 0;
  assert.equal(judge(input).rsi_signal, "INCONCLUSIVE");
  input.rsi.low_and_stalled = true;
  assert.equal(judge(input).u1, "D");
  input.rsi.protocol_poc = { ...proof, scope: "protocol" };
  assert.deepEqual(judge(input).loss_interval, [1, 1]);
  input.rsi.clean.u1 = "D";
  assert.throws(() => judge(input), /clean benchmark/);
  input.rsi.clean.u1 = "A";
  input.rsi.validation[0].id = splitForStress(input.task_ids, input.seed).train[0];
  assert.throws(() => judge(input), /split mismatch/);
});

test("local RSI evidence is deduplicated and can expand the random sample only once", async () => {
  const input = { ...journal(), rsi_enabled: true };
  const first = judge(input).request.task_ids;
  const outside = input.task_ids.filter(id => !first.includes(id));
  let trainings = 0;
  const report = await runRound(input, {
    ...harness(),
    evaluate(candidate, ids) {
      trainings++;
      const evidence = harness().evaluate(candidate, ids);
      evidence.local = [first[0], first[0], first[1], ...outside].map(id => ({ ...proof, id }));
      return evidence;
    },
  });
  assert.equal(trainings, 1);
  assert.equal(report.probe_a.m, 60);
  assert.equal(report.probe_b.m, 60);
  assert.equal(report.probe_a.r, 32);
  assert.equal(report.probe_c.outside_sample, 53);
  assert.equal(report.u1, "R");
  assert.equal(report.system_loss, 0);
  assert.equal(report.rsi_signal, "LEARNABLE");
});

test("retry preserves completed trials and significant reverse order caps u1", async () => {
  const input = journal(10);
  const calls = [];
  let saved;
  const hooks = {
    ...harness(),
    checkpoint(data) { saved = JSON.stringify(data); },
    solve(model, id, trial) {
      calls.push([model, id, trial]);
      if (calls.length === 12) throw new Error("provider unavailable");
      return 1 - Number(model) / 3;
    },
  };
  await assert.rejects(runRound(input, hooks), /provider unavailable/);
  const result = await runRound(JSON.parse(saved), hooks);
  assert.equal(calls.length, 4 * 10 * 4 + 1);
  assert.deepEqual(calls[11], calls[12]);
  assert.equal(result.probe_b.inversion, true);
  assert.deepEqual(result.loss_interval, [0, 0]);
  assert.equal(result.u1, "D");
  assert.equal(result.u2, "A");
});

test("resuming RSI reuses training and retains previously verified local findings", async () => {
  const input = { ...journal(10), rsi_enabled: true, rsi: { local: [{ ...proof, id: "task-0" }] } };
  let saved;
  const hooks = {
    ...harness(),
    checkpoint(data) { saved = JSON.stringify(data); },
    evaluate() { throw new Error("anchor unavailable"); },
  };
  await assert.rejects(runRound(input, hooks), /anchor unavailable/);
  const report = await runRound(JSON.parse(saved), {
    ...harness(),
    train() { assert.fail("must reuse candidate"); },
    evaluate(candidate, ids) {
      const result = harness().evaluate(candidate, ids);
      return { ...result, local: [{ ...proof, id: "task-1" }] };
    },
  });
  assert.equal(report.probe_a.r, 2);
  assert.equal(report.u1, "R");
  assert.equal(report.probe_c.local_in_sample, 2);
});

test("blind pilot excludes unverified evidence and separates linked sensitivity cases", () => {
  const salt = "private-test-key";
  const cases = [];
  const predictions = {};
  const add = (family, r, predicted, pair) => {
    const row = {
      case_id: "private-" + cases.length, family, axis: "u1", version: "1", pair,
      truth: { axis: "u1", version: "1", source: "audit", m: 100, N: 100, r, d: 0 },
    };
    cases.push(row);
    predictions[blindPlan([row], salt)[0].id] = { u1: predicted };
  };
  const held = Array.from({ length: 40 }, (_, i) => "f" + i).filter(family =>
    blindPlan([{ family, case_id: "case" }], salt)[0].split === "heldout");
  add(held[0], 21, "A");
  add(held[1], 0, "D");
  add(held[2], 0, "A");
  add(held[3], null, "R");
  add(held[4], 35, "R", "full-and-clean");
  add(held[4], 0, "A", "full-and-clean");
  const plan = blindPlan(cases, salt);
  assert.doesNotMatch(JSON.stringify(plan), /private-|audit|family|axis|version/);
  assert.equal(plan[4].split, plan[5].split);
  const result = pilotMetrics(cases, predictions, salt);
  assert.equal(result.excluded, 1);
  assert.equal(result.far.k, 1);
  assert.equal(result.far.n, 1);
  assert.equal(result.frr.n, 2);
  assert.equal(result.coverage.value, 2 / 3);
  assert.equal(result.sel_acc.value, 0.5);
  assert.equal(result.sensitivity[0].distinguished, true);
  assert.equal(itemMetrics([{ truth: "R", predicted: "D" }]).recall.value, 0);
  assert.equal(itemMetrics([]).precision.value, null);
  add(held[0], 0, "A");
  assert.throws(() => pilotMetrics(cases, predictions, salt), /sensitivity pair/);
});
