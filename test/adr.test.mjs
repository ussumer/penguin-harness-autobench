import assert from "node:assert/strict";
import test from "node:test";
import { judge } from "../tools/adr-v5/judge.mjs";
import { lossInterval, saturation, separation, validity } from "../tools/adr-v5/statistics.mjs";

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);
}

test("Clopper-Pearson encloses doubtful items even when no refusal was proven", () => {
  // Independent Beta quantiles for the fixed and Bonferroni designs in v5.
  const counts = { m: 30, N: 500, r: 0, d: 6 };
  near(lossInterval({ ...counts, alpha: 0.05 })[1], 0.3856665109966071);
  near(lossInterval(counts)[1], 0.41162368367446656);
  assert.deepEqual(lossInterval({ ...counts, d: 30 }), [0, 1]);
  assert.deepEqual(lossInterval({ ...counts, d: undefined }), [0, 1]);
  const [lo, hi] = lossInterval({ m: 100, N: 500, r: 5, d: 8, alpha: 0.05 });
  near(lo, 0.016431879182052155);
  near(hi, 0.21204067708744978);
  assert.deepEqual(lossInterval({ m: 113, N: 113, r: 57, d: 15 }), [57 / 113, 72 / 113]);
});

test("adaptive and fixed budgets use different cutoffs, including exact threshold equality", () => {
  for (const [m, alpha, lastA, firstR] of [[30, 0.025, 1, 12], [60, 0.025, 5, 20], [100, 0.05, 11, 29]]) {
    const decide = (r, d) => validity(lossInterval({ m, N: 500, r, d, alpha }));
    assert.equal(decide(0, lastA), "A");
    assert.equal(decide(0, lastA + 1), "D");
    assert.equal(decide(firstR - 1, 0), "D");
    assert.equal(decide(firstR, 0), "R");
  }
  assert.equal(validity(lossInterval({ m: 19, N: 50, r: 0, d: 0 })), "D");
  assert.equal(validity(lossInterval({ m: 20, N: 50, r: 0, d: 0 })), "A");
  assert.equal(validity([0, 0.2]), "D");
  assert.equal(validity([0.2, 0.2]), "R");
  assert.equal(separation(0.3), "D");
  assert.equal(separation(0.9), "R");
});

const ids = Array.from({ length: 30 }, (_, i) => "task-" + i);
const seed = 20261212;
const protocol = { trace: "controls", monotone: true, units: true, blank: true };
const input = { scope: "validity", round_id: "pilot", domain: "tasks", protocol, seed, task_ids: ids };
const partial = { trace: "case", basis: "contract_only", semantic: "unreviewed", blank: 0 };
const clear = { trace: "solver", semantic: "clear", blank: 0, reference: [1, 1, 1] };

test("a partial audit can establish rejection but cannot certify a pass", () => {
  const proof = { trace: "pair", sandbox: true, controls: [1, 1], observed: [1, 1], expected: 0 };
  const pool = Array.from({ length: 600 }, (_, i) => String(i));
  const journal = { ...input, task_ids: pool, reviews: {} };
  const first = judge(journal).request.task_ids;
  for (const [i, id] of first.entries()) {
    journal.reviews[id] = i < 14 ? { ...partial, counterexample: proof } : partial;
  }
  const report = judge(journal);
  assert.deepEqual([report.status, report.u1, report.u2], ["u1_only", "R", undefined]);
  near(report.loss_interval[0], 0.2618535755771395);
  proof.controls[1] = 0;
  const next = judge(journal).request.task_ids;
  assert.equal(new Set([...first, ...next]).size, 60);
  for (const id of next) journal.reviews[id] = partial;
  assert.equal(judge(journal).u1, "D");
  assert.throws(() => judge({ ...journal, models: [] }));
});

test("protocol-wide failure closes validity without inventing an item count", () => {
  const poc = { scope: "protocol", trace: "aggregate", sandbox: true, observed: [1, 1], expected: 0 };
  const report = judge({ ...input, task_ids: undefined, protocol: { poc } });
  assert.equal(report.u1, "R");
  assert.deepEqual(report.loss_interval, [1, 1]);
  assert.equal(report.task_count, undefined);
});

test("a full journal keeps discrimination separate and requests held-out RSI evidence", () => {
  const reviews = Object.fromEntries(ids.map(id => [id, clear]));
  const journal = { ...input, scope: undefined, reviews, rsi_enabled: true };
  assert.equal(judge(journal).status, "needs_models");
  journal.models = panel([0, 0.25, 0.5, 0.75, 1]);
  const { train, validation } = judge(journal).request;
  assert.equal(new Set([...train, ...validation]).size, ids.length);
  journal.rsi = {
    validation: validation.map(id => ({ id, before: 0, after: 1 })),
    clean: { u1: "A", benchmark: "anchor", pairs: [{ id: "control", before: 1, after: 1 }] },
  };
  const report = judge(journal);
  assert.deepEqual([report.status, report.u1, report.u2, report.rsi_signal], ["ok", "A", "A", "LEARNABLE"]);
  journal.rsi.validation[0].id = train[0];
  assert.throws(() => judge(journal), /split mismatch/);
});

function panel(values) {
  return values.map((value, i) => ({
    id: "model-" + i, scores: Object.fromEntries(ids.map(id => [id, value])),
  }));
}

const full = { ...input, scope: undefined, reviews: Object.fromEntries(ids.map(id => [id, clear])) };

test("saturation matches published endpoints and handles zero variance", () => {
  near(saturation(0.992, 0.982, 500), 0.9163971110314644);
  assert.equal(saturation(1, 0, 500), 0);
  assert.throws(() => saturation(0.1, 0.9, 30));
  for (const value of [0, 0.5, 1]) {
    const result = judge({ ...full, models: panel(Array(5).fill(value)) });
    assert.deepEqual([result.u1, result.u2, result.probe_b.saturation], ["A", "R", 1]);
  }
});

test("five baselines suffice, with no reruns or feedback into validity", () => {
  const models = panel([1, 0.75, 0.5, 0.25, 0]);
  const result = judge({ ...full, models });
  assert.deepEqual([result.status, result.u1, result.u2], ["ok", "A", "A"]);
  assert.deepEqual(judge({ ...full, models: [...models].reverse() }), result);
  assert.deepEqual([result.probe_b.top1, result.probe_b.top5], [1, 0]);
  assert.equal(result.probe_b.interval, undefined);
  const missing = judge({ ...full, models: models.slice(0, 4) });
  assert.equal(missing.status, "needs_models");
  assert.equal(missing.request.model_count, 5);
  assert.equal(missing.request.rerun_ids, undefined);
  assert.throws(() => judge({ ...full, models: [...models, { id: "six" }] }));
  models[4].id = " MODEL-0 ";
  assert.throws(() => judge({ ...full, models }));
  models[4].id = "other";
  delete models[4].scores[ids[0]];
  const pending = judge({ ...full, models });
  assert.deepEqual([pending.status, pending.probe, pending.u2], ["needs_evidence", "B", undefined]);
  models[4].scores[ids[0]] = 2;
  assert.throws(() => judge({ ...full, models }));
});

test("sampled scores use N for the scale and only the requested tasks for means", () => {
  const journal = { ...full, task_ids: Array.from({ length: 144 }, (_, i) => String(i)), reviews: {} };
  const sample = judge(journal).request.task_ids;
  journal.reviews = Object.fromEntries(sample.map(id => [id, clear]));
  journal.models = [0.25, 0.375, 0.5, 0.625, 0.75].map((v, i) => ({
    id: String(i), scores: Object.fromEntries(sample.map(id => [id, v])),
  }));
  const { probe_b } = judge(journal);
  assert.deepEqual([probe_b.m, probe_b.N], [30, 144]);
  near(probe_b.saturation, Math.exp(-8));
});
