import { check, interval95, lossInterval, mean, pairedMeans, score, shuffled, validity } from "./statistics.mjs";

export function identifier(id) {
  check(typeof id === "string" && id.trim().length > 0, "Expected a nonempty identifier");
  return id;
}

function confirmed(proof) {
  if (proof?.sandbox !== true || typeof proof.trace !== "string" || !proof.trace.trim() ||
    !Array.isArray(proof.observed) || proof.expected == null) return false;
  const expected = score(proof.expected);
  const results = Array.from(proof.observed, score);
  // An arithmetic rounding difference in a partial-credit aggregate is not
  // evidence of a reproducible contract failure.
  const tolerance = 1e-12;
  return results.length >= 2 && results.every(value =>
    Math.abs(value - results[0]) <= tolerance && Math.abs(value - expected) > tolerance);
}

// A protocol-wide finding requires two identical executions of a general
// contract violation. No item count or verbal concern can set this bit.
export function systemic(proof) {
  return proof?.scope === "protocol" && confirmed(proof);
}

export function itemVerdict(review) {
  const { blank, reference, semantic, trace, counterexample } = review;
  identifier(trace);
  check(["clear", "doubtful", "unreviewed"].includes(semantic), "Missing semantic review");
  // A contract-only audit has no complete oracle. A directly observed
  // false acceptance still supplies a lower bound. It can never clear a task.
  if (review.basis === "contract_only") {
    check(semantic === "unreviewed" && reference == null, "A partial audit cannot certify an oracle");
    if (score(blank) > 0) return "R";
    if (!confirmed(counterexample)) return "D";
    const controls = counterexample.controls;
    return counterexample.expected === 0 && Array.isArray(controls) &&
      controls.length === counterexample.observed.length &&
      Array.from(controls, score).every(value => value === 1) &&
      counterexample.observed.every(value => value === 1) ? "R" : "D";
  }
  check(Array.isArray(reference) && reference.length === 3, "Expected three reference trials");
  const trials = Array.from(reference, score);
  if (score(blank) > 0 || trials.some(value => value !== 1) || confirmed(counterexample)) return "R";
  return semantic !== "clear" || review.basis === "supplied_reference" || counterexample ? "D" : "A";
}

export function audit(ids, reviews, N, alpha, findings) {
  const verdicts = ids.map(id => {
    const original = itemVerdict(reviews[id]);
    if (findings?.local.has(id)) return "R";
    if (original === "A" && findings?.doubtful.has(id)) return "D";
    return original;
  });
  const unreviewed = ids.filter((id, i) => verdicts[i] === "D" &&
    (reviews[id].semantic === "unreviewed" || reviews[id].basis === "supplied_reference")).length;
  return { ...assessLabels(verdicts, N, alpha), unreviewed };
}

// External adjudications can replay the sampling rule without pretending
// that a published label is an executable counterexample from this Judge.
export function assessLabels(labels, N, alpha = 0.025) {
  check(Array.isArray(labels) && Array.from(labels).every(label => ["A", "D", "R"].includes(label)),
    "Expected A/D/R item labels");
  const m = labels.length;
  const r = labels.filter(label => label === "R").length;
  const d = labels.filter(label => label === "D").length;
  const interval = lossInterval({ r, d, m, N, alpha });
  return { m, r, d, interval, decision: validity(interval) };
}

// Live evidence collection and replay of independent item annotations use the
// same permutation, alpha spending, census cap and stopping rule.
export function auditPlan(ids, seed, design = "adaptive") {
  check(design === "adaptive" || design === "fixed100", "Unknown sampling design");
  const fixed = design === "fixed100";
  const order = shuffled(ids, [seed, "audit"]);
  const alpha = fixed ? 0.05 : 0.025;
  const samples = (fixed ? [100] : [30, 60]).map(limit => order.slice(0, limit));
  return { alpha, samples };
}

export function needsSecondLook(stage, N) {
  return stage.m < N && stage.decision === "D";
}

export function splitForStress(ids, seed) {
  const pool = shuffled(ids, [seed, "rsi"]);
  const size = Math.ceil(pool.length / 5);
  return { train: pool.slice(size), validation: pool.slice(0, size) };
}

function deltas(rows, expected) {
  check(Array.isArray(rows) && rows.length > 0, "Missing paired RSI observations");
  const ids = new Set(rows.map(row => identifier(row.id)));
  check(ids.size === rows.length, "Duplicate RSI observation");
  if (expected) {
    check(expected.length === rows.length && expected.every(id => ids.has(id)), "RSI validation split mismatch");
  }
  return rows.map(row => score(row.after) - score(row.before));
}

// Validation/anchor rows are private. Only their aggregates leave the Judge.
export function stressSignal(stress, split, seed, epsilon) {
  if (!stress?.validation && !stress?.clean) return { signal: "NOT_RUN" };
  check(split.train.length > 0, "RSI requires disjoint training and validation tasks");
  check(stress.clean?.u1 === "A", "RSI needs a frozen u1=A clean benchmark");
  identifier(stress.clean.benchmark);
  const change = deltas(stress.validation, split.validation);
  const baseline = deltas(stress.clean.pairs);
  const samples = [];
  pairedMeans([change], [seed, "stress"], ([delta]) => samples.push(delta));
  const interval = interval95(samples);
  const deltaClean = mean(baseline);
  const significant = change.length >= 2 && interval[0] > 0;
  let signal = "INCONCLUSIVE";
  if (stress.oscillating === true || stress.low_and_stalled === true) signal = "NOISY";
  else if (significant && deltaClean + Number.EPSILON >= -score(epsilon)) signal = "LEARNABLE";
  return { signal, delta_val: mean(change), delta_val_95: interval, delta_clean: deltaClean,
    validation_count: change.length, clean_count: baseline.length, epsilon };
}

export function stressFindings(stress, taskIds, sample) {
  const local = new Set();
  const doubtful = new Set();
  const verified = new Set();
  const findings = stress?.local ?? [];
  check(Array.isArray(findings), "Expected a list of local RSI findings");
  for (const finding of findings) {
    check(taskIds.has(finding.id), "Unknown task in local RSI findings");
    if (confirmed(finding)) {
      verified.add(finding.id);
      if (sample.includes(finding.id)) local.add(finding.id);
    } else if (sample.includes(finding.id)) {
      doubtful.add(finding.id);
    }
  }
  for (const id of local) doubtful.delete(id);
  return { local, doubtful, outside_sample: verified.size - local.size, systemic: systemic(stress?.protocol_poc) };
}
