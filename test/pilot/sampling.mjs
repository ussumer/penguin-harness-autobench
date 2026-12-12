import { lossInterval, validity } from "../../skills/autobench-judge/scripts/statistics.mjs";

// Integrate over all random permutations of the published A/D/R counts.
// This tests stopping and resampling sensitivity with perfect item labels.
function choose(n, k) {
  if (k < 0 || k > n) return 0;
  let product = 1;
  for (let i = 1; i <= Math.min(k, n - k); i++) product *= (n - i + 1) / i;
  return product;
}

export function samplingProbabilities({ m: N, r, d }) {
  const counts = [N - r - d, d, r];
  const probabilities = { A: 0, D: 0, R: 0 };
  const decisions = new Map();
  function visit(m, accepted, doubtful, refused, mass) {
    const draw = Math.min(30, N - m);
    const combinations = choose(N - m, draw);
    const remaining = [counts[0] - accepted, counts[1] - doubtful, counts[2] - refused];
    for (let x = 0; x <= Math.min(draw, remaining[2]); x++) {
      for (let y = 0; y <= Math.min(draw - x, remaining[1]); y++) {
        const z = draw - x - y;
        if (z > remaining[0]) continue;
        const p = mass * choose(remaining[2], x) * choose(remaining[1], y) *
          choose(remaining[0], z) / combinations;
        const key = [m + draw, refused + x, doubtful + y].join("/");
        if (!decisions.has(key)) {
          const interval = lossInterval({ N, m: m + draw, r: refused + x, d: doubtful + y });
          decisions.set(key, validity(interval));
        }
        const verdict = decisions.get(key);
        if (m === 0 && draw < N && verdict === "D") visit(draw, z, y, x, p);
        else probabilities[verdict] += p;
      }
    }
  }
  visit(0, 0, 0, 0, 1);
  return probabilities;
}
