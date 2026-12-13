import { createHash } from "node:crypto";

export function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function score(x) {
  check(Number.isFinite(x) && x >= 0 && x <= 1, "Expected a finite score in [0,1]");
  return x;
}

export function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

// Invert P_p(X >= k) = tail below the mode. Summing upwards from k
// avoids cancellation against 1, even for small one-sided tail probabilities.
function lower(k, n, tail) {
  if (k === 0) return 0;
  if (k === n) return Math.pow(tail, 1 / n);
  let logChoose = 0;
  for (let i = 1; i <= Math.min(k, n - k); i++) {
    logChoose += Math.log((n - i + 1) / i);
  }
  let lo = 0;
  let hi = k / n;
  for (let step = 0; step < 60; step++) {
    const p = (lo + hi) / 2;
    let term = Math.exp(logChoose + k * Math.log(p) + (n - k) * Math.log1p(-p));
    let sum = term;
    for (let i = k; i < n && term > Number.EPSILON * sum; i++) {
      term *= ((n - i) / (i + 1)) * (p / (1 - p));
      sum += term;
    }
    if (sum < tail) lo = p;
    else hi = p;
  }
  return (lo + hi) / 2;
}

export function lossInterval({ r, d, m, N, alpha = 0.025 }) {
  check(Number.isSafeInteger(N) && m <= N, "Invalid population");
  return countsInterval(r, d, m, alpha, m === N);
}

function countsInterval(r, d, m, alpha, census) {
  check([r, m].every(Number.isSafeInteger) && m > 0 && r >= 0 && r <= m,
    "Invalid refusal count or sample size");
  check(d == null || (Number.isSafeInteger(d) && d >= 0 && r + d <= m), "Invalid doubtful count");
  check(Number.isFinite(alpha) && alpha > 0 && alpha < 1, "Invalid alpha");
  const possible = d == null ? m : r + d;
  if (census) return [r / m, possible / m];
  return [lower(r, m, alpha / 2), 1 - lower(m - possible, m, alpha / 2)];
}

export function validity([lo, hi]) {
  check(score(lo) <= score(hi), "Reversed loss interval");
  if (lo >= 0.2) return "R";
  return hi < 0.2 ? "A" : "D";
}

// Akhtar et al. §2, k = 5, alpha = 0.5. N is the full benchmark size.
export function saturation(high, low, N) {
  check(Number.isSafeInteger(N) && N > 0, "Invalid population");
  check(score(high) >= score(low), "Reversed model scores");
  if (high === low) return 1;
  const variance = (high * (1 - high) + low * (1 - low)) / Math.sqrt(N);
  return variance === 0 ? 0 : Math.exp(-((high - low) ** 2) / variance);
}

export function separation(index) {
  if (score(index) >= 0.9) return "R";
  return index < 0.3 ? "A" : "D";
}

// Deterministic, independent streams for audit sampling and RSI.
// Draw 32-bit words in batches so reproducibility does not depend on Math.random.
export function sampler(seed) {
  let bytes = Buffer.alloc(0);
  let counter = 0;
  return (size) => {
    const limit = 2 ** 32 - (2 ** 32 % size);
    let word;
    do {
      if (!bytes.length) {
        bytes = createHash("sha256").update(JSON.stringify([seed, counter++])).digest();
      }
      word = bytes.readUInt32LE();
      bytes = bytes.subarray(4);
    } while (word >= limit);
    return word % size;
  };
}

export function shuffled(ids, seed) {
  const result = [...ids].sort();
  const draw = sampler(seed);
  for (let i = result.length - 1; i > 0; i--) {
    const j = draw(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function interval95(values) {
  values.sort((a, b) => a - b);
  function quantile(p) {
    const index = (values.length - 1) * p;
    const lo = Math.floor(index);
    return values[lo] + (index - lo) * (values[Math.ceil(index)] - values[lo]);
  }
  return [quantile(0.025), quantile(0.975)];
}

export function pairedMeans(rows, seed, visit) {
  const m = rows[0].length;
  check(m > 0 && rows.every(row => row.length === m), "Unpaired bootstrap input");
  const draw = sampler(seed);
  for (let b = 0; b < 2000; b++) {
    const sums = rows.map(() => 0);
    for (let j = 0; j < m; j++) {
      const col = draw(m);
      for (let i = 0; i < rows.length; i++) sums[i] += rows[i][col];
    }
    visit(sums.map(sum => sum / m));
  }
}
