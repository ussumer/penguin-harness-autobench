// Fresh child process finishes prediction before the comparison reads reviews.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { labelsFromReview, readSource } from "../public-review.mjs";
import { referenceValidity } from "../../../skills/autobench-judge/scripts/reference.mjs";

const args = process.argv.slice(2);
assert.ok(args.every(x => x === "--zapier"), "Usage: npm run test:alignment [-- --zapier]");
execFileSync(process.execPath, [fileURLToPath(new URL("./measure.mjs", import.meta.url)), ...args],
  { stdio: "inherit" });
const dir = ".autobench/alignment/";
const bytes = readFileSync(dir + "predictions.json");
const { rows, toolset, seed } = JSON.parse(bytes);
const sha = data => createHash("sha256").update(data).digest("hex");
const epoch = "https://epoch.ai/benchmarks/graphwalks/review";
const ble = "https://benchmarks-last-exam.com/blog/automationbench-review/";
const review = readSource(".autobench/epoch", "graphwalks.html", epoch);
assert.match(review, /independent solver reproduced the stated answer for all 1,150 tasks/);
const article = readSource(".autobench/ble", "automationbench.html", ble);
assert.ok(article.includes("4a8e1061254004d9dac807054eed33fad7d1ff14"));
const { labels, m, r, d } = labelsFromReview(article);
assert.deepEqual([m, r, d, labels.size], [100, 71, 10, 100], "BLE snapshot changed");
const references = {
  GraphWalks: { source: epoch, design: "census", N: 1150, m: 1150, r: 0, d: 0 },
  AutomationBench: { source: ble, design: "sample", N: 600, m, r, d },
};
assert.deepEqual(rows.map(row => row.domain).sort(), Object.keys(references).sort());
const results = rows.map(row => {
  const ref = references[row.domain];
  assert.equal(row.N, ref.N);
  assert.equal(sha(readFileSync(dir + row.domain + ".json")), row.sha256);
  const expected = referenceValidity(ref).decision;
  const overlap = row.domain === "AutomationBench" ? Object.entries(row.items)
    .filter(([id]) => labels.has(id))
    .map(([id, observed]) => ({ id, observed, published: labels.get(id) })) : [];
  return { domain: row.domain, ref, expected, observed: row.predicted, match: row.predicted === expected, overlap };
});
const output = { toolset, seed, predictions_sha256: sha(bytes), results };
writeFileSync(dir + "comparison.json", JSON.stringify(output, null, 2) + "\n");
console.log(JSON.stringify(output, null, 2));
if (results.some(row => !row.match)) process.exitCode = 1;
