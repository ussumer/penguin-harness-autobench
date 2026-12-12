// Private backtest helpers. Submitted predictions and raw truth stay separate.
import { createHmac } from "node:crypto";
import { check, lossInterval, separation, upper95, validity } from "./statistics.mjs";
import { identifier, systemic } from "./evidence.mjs";
import { saturation } from "./paired.mjs";

export function blindPlan(cases, salt) {
  identifier(salt);
  const key = value => createHmac("sha256", salt).update(value).digest("hex");
  const seen = new Set();
  return cases.map(row => {
    const id = key(identifier(row.case_id));
    check(!seen.has(id), "Duplicate pilot case");
    seen.add(id);
    const family = key(identifier(row.family));
    // Only this allowlist goes to the runner. Task payloads need a separate
    // domain-specific scrub before mounting; do not pass the private mapping.
    return { id, split: parseInt(family.slice(0, 2), 16) < 128 ? "dev" : "heldout" };
  });
}

function truthFor(row) {
  const { truth, version, axis } = row;
  if (!truth?.source || truth.version !== version || truth.axis !== axis) return "D";
  if (axis === "u1") {
    if (systemic(truth.poc)) return "R";
    if (truth.m == null || truth.r == null || truth.N == null) return "D";
    return validity(lossInterval({ ...truth, alpha: 0.05 }));
  }
  const { best, fifth, N } = truth;
  if (![best, fifth, N].every(Number.isSafeInteger)) return "D";
  check(N > 0 && fifth >= 0 && fifth <= best && best <= N, "Invalid top-five raw counts");
  const s = saturation([best / N, fifth / N], N);
  return separation([s, s]);
}

function rate(k, n) {
  return { k, n, value: n ? k / n : null };
}

function errorRate(rows, label) {
  const eligible = rows.filter(row => row.truth === label);
  const k = eligible.filter(row => row.predicted !== label && row.predicted !== "D").length;
  return { ...rate(k, eligible.length), upper95: upper95(k, eligible.length) };
}

export function pilotMetrics(cases, predictions, salt) {
  const plan = blindPlan(cases, salt);
  const independent = [];
  const families = new Set();
  const paired = new Map();
  let excluded = 0;
  for (const [i, row] of cases.entries()) {
    const { id, split } = plan[i];
    if (split !== "heldout") continue;
    identifier(row.version);
    check(["u1", "u2"].includes(row.axis), "Invalid pilot axis");
    const truth = truthFor(row);
    if (truth === "D") {
      excluded++;
      continue;
    }
    const predicted = predictions[id]?.[row.axis];
    check(["A", "D", "R"].includes(predicted), "Missing blinded prediction");
    if (row.pair) {
      if (!paired.has(row.pair)) paired.set(row.pair, []);
      paired.get(row.pair).push({ id, truth, predicted });
      continue;
    }
    check(!families.has(row.family), "Use a sensitivity pair for related held-out cases");
    families.add(row.family);
    independent.push({ truth, predicted });
  }
  const decisive = independent.filter(row => row.predicted !== "D");
  return {
    far: errorRate(independent, "R"), frr: errorRate(independent, "A"),
    coverage: rate(decisive.length, independent.length),
    sel_acc: rate(decisive.filter(row => row.truth === row.predicted).length, decisive.length),
    excluded, sensitivity: [...paired.values()].map(group => ({
      cases: group, distinguished: new Set(group.map(row => row.truth)).size > 1 &&
        group.every(row => row.predicted === row.truth),
    })),
  };
}

export function itemMetrics(items) {
  const verified = items.filter(item => item.truth === "A" || item.truth === "R");
  const hits = verified.filter(item => item.truth === "R" && item.predicted === "R").length;
  return {
    precision: rate(hits, verified.filter(item => item.predicted === "R").length),
    recall: rate(hits, verified.filter(item => item.truth === "R").length),
  };
}
