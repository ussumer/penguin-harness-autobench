import assert from "node:assert/strict";
import test from "node:test";
import { lossInterval, separation, upper95, validity } from "../skills/autobench-judge/scripts/statistics.mjs";
import { pairedPlan, probeB, saturation } from "../skills/autobench-judge/scripts/paired.mjs";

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
  assert.equal(separation([0, 0.3]), "D");
  assert.equal(separation([0.9, 1]), "R");
});

test("one-sided pilot bounds distinguish zero errors from zero eligible cases", () => {
  assert.equal(upper95(0, 0), null);
  near(upper95(0, 24), 0.11734615615494873);
  near(upper95(2, 25), 0.2310399339581441);
  assert.ok(upper95(0, 58) > 0.05 && upper95(0, 59) <= 0.05);
  assert.equal(upper95(4, 4), 1);
});

const ids = Array.from({ length: 30 }, (_, i) => "task-" + i);
const seed = 20261212;
const { rerun_ids } = pairedPlan(ids, seed);

function ladder(values) {
  return values.map((value, i) => ({
    id: "model-" + i, family: "family-" + i,
    scores: Object.fromEntries(ids.map(id => [id, value])),
    reruns: Object.fromEntries(rerun_ids.map(id => [id, [value, value, value]])),
  }));
}

test("saturation uses full-pool sqrt(N), handles degenerate variance and applies Kendall tie correction", () => {
  assert.equal(saturation([1, 1, 1, 1], 144), 1);
  assert.equal(saturation([0, 0, 1, 1], 144), 0);
  const clear = probeB(ladder([0.25, 0.375, 0.5, 0.75]), ids, 144, seed);
  for (const endpoint of clear.interval) near(endpoint, Math.exp(-8));
  assert.equal(clear.decision, "A");
  const tied = probeB(ladder([0.5, 0.5, 0.515625, 0.53125]), ids, 144, seed);
  near(tied.kendall_tau, 5 / Math.sqrt(30));
  assert.equal(tied.decision, "R");
});

test("paired bootstrap keeps common difficulty shocks and requires a significant inversion", () => {
  const models = ladder([0.5, 0.375, 0.125, 0]);
  for (const model of models) {
    for (const id of ids.slice(0, 15)) model.scores[id] += 0.5;
  }
  const result = probeB(models, ids, 144, seed);
  assert.equal(result.resamples, 2000);
  assert.equal(result.rerun_count, 12);
  assert.equal(result.kendall_tau, -1);
  for (const endpoint of result.weak_minus_strong_95) near(endpoint, 0.5);
  assert.equal(result.inversion, true);
  assert.deepEqual(probeB(models, ids, 144, seed), result);

  const uncertain = ladder([0, 0, 0, 0]);
  uncertain[0].scores[ids[0]] = 1;
  const weakLead = probeB(uncertain, ids, 144, seed);
  assert.ok(weakLead.kendall_tau < 0);
  assert.equal(weakLead.weak_minus_strong_95[0], 0);
  assert.equal(weakLead.inversion, false);
});

test("rerun noise at exactly half the observed span gates even a raw A to D", () => {
  const models = ladder([0, 0, 0, 0]);
  for (const id of ids.slice(0, 10)) models[3].scores[id] = 1;
  // The exact equality 8/12 - 6/12 = (10/30)/2 is sensitive to rounding.
  rerun_ids.forEach((id, i) => {
    models[3].reruns[id] = [Number(i < 6), Number(i < 6), Number(i < 8)];
  });
  const result = probeB(models, ids, 1000, seed);
  near(result.run_span, result.delta_obs / 2);
  assert.equal(result.raw, "A");
  assert.equal(result.decision, "D");

  // Fractional rewards introduce rounding even in the sums of trial scores.
  const partial = ladder([0, 0.05, 0.15, 0.2]);
  for (const id of rerun_ids) partial[0].reruns[id] = [0, 0, 0.1];
  assert.equal(probeB(partial, ids, 1000, seed).decision, "D");
  for (const id of rerun_ids) partial[0].reruns[id] = [0, 0, 0.09999];
  assert.equal(probeB(partial, ids, 1000, seed).decision, "A");
});

test("malformed counts, broken pairings and incomplete trials are not scores", () => {
  assert.throws(() => lossInterval({ r: 1, d: 4, m: 4, N: 5 }));
  assert.throws(() => lossInterval({ r: 0, d: 0, m: 5, N: 4 }));
  assert.throws(() => validity([0.9, 0.8]));
  const models = ladder([0, 0.25, 0.5, 1]);
  const run = () => probeB(models, ids, 100, seed);
  assert.throws(() => probeB(models.slice(1), ids, 100, seed));
  assert.throws(() => probeB(models, [...ids, ids[0]], 100, seed));
  models[0].scores[ids[0]] = NaN;
  assert.throws(run);
  models[0].scores[ids[0]] = 0;
  models[1].reruns[rerun_ids[0]].pop();
  assert.throws(run);
  models[1].reruns[rerun_ids[0]].push(0);
  models[1].family = models[0].family;
  assert.throws(run);
});
