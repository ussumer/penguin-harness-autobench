import { check, lossInterval, sampleInterval, score, validity } from "./statistics.mjs";

// Historical evidence has different sampling designs from the prospective
// 30/60 protocol. Each record describes ONE source, version, use and population.
// Never pool overlapping, heterogeneous studies, or infer counts from a rate.
export function referenceValidity(record) {
  const { design, r, d, m, N, rate } = record;
  let interval;
  switch (design) {
    case "sample":
    case "census":
      check(design === "census" ? m === N : m < N, "Population does not match study design");
      interval = lossInterval({ r, d, m, N, alpha: 0.05 });
      break;
    case "partial":
    case "public_subset": {
      // Availability-selected observations only constrain the observed items.
      // The remaining N-m items can all be good or all be bad.
      check(Number.isSafeInteger(N) && m <= N, "Invalid partial audit");
      const observed = lossInterval({ r, d, m, N: m });
      interval = [r / N, d == null ? 1 : (r + d + N - m) / N];
      return { interval, decision: validity(interval), observed, observedDecision: validity(observed) };
    }
    case "model_slice": {
      const diagnostic = sampleInterval({ r, d, m });
      // The v5 trajectory rule can flag a high disagreement rate. A single
      // model cannot establish a benchmark-wide pass.
      return { diagnostic, decision: validity(diagnostic) === "R" ? "R" : "D", restricted: true };
    }
    case "score_cap":
      interval = [0, score(rate)];
      break;
    case "reported_rate":
      // A rounded rate is a diagnostic only. Blind-image shortcuts constrain
      // the lower end of loss for the visual-dependence use.
      return { decision: score(rate) >= 0.20 ? "R" : "D", restricted: true };
    case "review":
      check(["Verified", "Flawed"].includes(record.review), "Unknown external verdict");
      return { decision: record.review === "Verified" ? "A" : "R", externalOnly: true };
    default:
      throw new Error("Unknown audit design");
  }
  return { interval, decision: validity(interval) };
}
