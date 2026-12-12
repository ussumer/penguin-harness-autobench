import { check, interval95, mean, pairedMeans, score, separation, shuffled } from "./statistics.mjs";

function spread(values) {
  return Math.max(...values) - Math.min(...values);
}

export function saturation(means, N) {
  const high = Math.max(...means);
  const low = Math.min(...means);
  if (high === low) return 1;
  const variance = (high * (1 - high) + low * (1 - low)) / Math.sqrt(N);
  return variance === 0 ? 0 : Math.exp(-((high - low) ** 2) / variance);
}

// Models are frozen weakest to strongest. The prior is untied, so tau-b
// only needs a tie correction for observed means.
function kendall(means) {
  let signed = 0;
  let comparable = 0;
  for (let i = 0; i < means.length; i++) {
    for (let j = 0; j < i; j++) {
      const sign = Math.sign(means[i] - means[j]);
      signed += sign;
      comparable += Math.abs(sign);
    }
  }
  return comparable ? signed / Math.sqrt(6 * comparable) : null;
}

export function pairedPlan(ids, seed) {
  return { task_ids: ids, rerun_ids: shuffled(ids, [seed, "reruns"]).slice(0, 12), repeats: 3 };
}

export function checkLadder(models) {
  check(Array.isArray(models) && models.length === 4, "Expected four models in prior order");
  for (const key of ["id", "family"]) {
    check(models.every(model => typeof model[key] === "string" && model[key].trim()) &&
      new Set(models.map(model => model[key].trim().toLowerCase())).size === 4,
    "Expected four distinct model " + key + " values");
  }
}

export function probeB(models, ids, N, seed) {
  checkLadder(models);
  check(ids.length > 0 && new Set(ids).size === ids.length && Number.isSafeInteger(N) && N >= ids.length,
    "Invalid paired sample");
  const { rerun_ids } = pairedPlan(ids, seed);
  const rows = models.map(model => ids.map(id => score(model.scores?.[id])));
  const means = rows.map(mean);
  const observed = spread(means);
  const runSpreads = models.map(model => {
    const runs = rerun_ids.map(id => {
      const trials = model.reruns?.[id];
      check(Array.isArray(trials) && trials.length === 3, "Expected three matched reruns for " + id);
      return Array.from(trials, score);
    });
    return spread([0, 1, 2].map(i => mean(runs.map(trials => trials[i]))));
  });

  const samples = [];
  const weakMinusStrong = [];
  pairedMeans(rows, [seed, "paired"], current => {
    samples.push(saturation(current, N));
    weakMinusStrong.push(current[0] - current[3]);
  });
  const interval = interval95(samples);
  const inversionInterval = interval95(weakMinusStrong);
  const tau = kendall(means);
  // Accumulated rounding in bounded partial-credit means can move exact
  // equality below the gate (e.g. 8/12 - 6/12 vs half of 10/30).
  const run = Math.max(...runSpreads);
  const noisy = run + Number.EPSILON * ids.length >= 0.5 * observed;
  const inversion = tau !== null && tau <= 0 && inversionInterval[0] > 0;
  return {
    m: ids.length, N, resamples: 2000, rerun_count: rerun_ids.length,
    model_order: models.map(({ id, family }) => ({ id, family })),
    means: Object.fromEntries(models.map((model, i) => [model.id, means[i]])),
    run_spans: Object.fromEntries(models.map((model, i) => [model.id, runSpreads[i]])),
    delta_obs: observed, run_span: run, kendall_tau: tau, weak_minus_strong_95: inversionInterval,
    saturation: saturation(means, N), interval, raw: separation(interval),
    noisy, inversion, decision: noisy ? "D" : separation(interval),
  };
}
