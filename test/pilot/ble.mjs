// Replay published BLE labels, without pretending to have discovered the
// original findings in a sandbox. Run: node test/pilot/ble.mjs [cache-dir]
import assert from "node:assert/strict";
import { labelsFromReview, readSource } from "./public-review.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assessLabels, auditPlan, needsSecondLook } from "../../skills/autobench-judge/scripts/evidence.mjs";
import { lossInterval, validity } from "../../skills/autobench-judge/scripts/statistics.mjs";
import { samplingProbabilities } from "./sampling.mjs";

const seed = 20261212;
const snapshot = createHash("sha256");
const cache = process.argv[2] ?? ".autobench/ble";
mkdirSync(cache, { recursive: true });

// Table 1 distinguishes exhaustive censuses from stratified samples of 100.
const paper = "https://arxiv.org/abs/2611.27622v1";
const populations = {
  deepswe: 113, "terminal-bench-science": 70, "terminal-bench-4": 66, "gdp-pdf": 100,
  "aa-omniscience": 300, "hle-diamond": 1000, "harvey-lab": 2010, automationbench: 600,
};
// Two censuses name all Refused/Doubtful tasks but omit Accepted IDs.
// Recover the complement only on the exact revision linked by each review.
const manifests = {
  deepswe: ["datacurve-ai/deep-swe", "0b9fabbb63b9104d678fe965e1632f2dd9eaa2ea"],
  "terminal-bench-science": ["harbor-framework/terminal-bench-science", "f81afac4f11048e77a15dfc8fb1dbfb897fea0ce"],
};

function replay(labels) {
  const { alpha, samples } = auditPlan([...labels.keys()], seed);
  const stages = [];
  for (const sample of samples) {
    const stage = assessLabels(sample.map(id => labels.get(id)), labels.size, alpha);
    stages.push(stage);
    if (!needsSecondLook(stage, labels.size)) break;
  }
  return { N: labels.size, stages, decision: stages.at(-1).decision, sampled_ids: samples[stages.length - 1] };
}

function cohort(slug, N) {
  const source = "https://benchmarks-last-exam.com/blog/" + slug + "-review/";
  const html = readSource(cache, slug + ".html", source);
  const { labels, m, r, d } = labelsFromReview(html);
  const interval = lossInterval({ r, d, m, N, alpha: 0.05 });
  const reference = { m, r, d, interval, decision: validity(interval) };
  const row = { slug, N, source, listed: labels.size, reference };
  if (manifests[slug]) {
    assert.equal(m, N, "A complement requires a complete census");
    const [repo, revision] = manifests[slug];
    assert.ok(html.includes(repo + "/tree/" + revision), "BLE benchmark revision changed");
    row.manifest = "https://api.github.com/repos/" + repo + "/git/trees/" + revision + "?recursive=1";
    const { tree, truncated } = JSON.parse(readSource(cache, slug + "-tree.json", row.manifest));
    assert.equal(truncated, false);
    const ids = new Set(tree.filter(entry => entry.path.startsWith("tasks/") && entry.path.endsWith("/task.toml"))
      .map(entry => entry.path.split("/").at(-2)));
    assert.equal(ids.size, N);
    for (const id of labels.keys()) assert.ok(ids.has(id), "Unknown task in BLE census: " + id);
    for (const id of ids) if (!labels.has(id)) labels.set(id, "A");
  }
  const records = [...labels.keys()].sort().map(id => [id, labels.get(id)]);
  snapshot.update(JSON.stringify([slug, N, m, records]));
  // Never promote the sampled 100 tasks into a complete benchmark.
  if (m < N) return row;
  assert.equal(labels.size, N);
  assert.deepEqual(assessLabels([...labels.values()], N), reference);
  row.replay = replay(labels);
  row.probabilities = samplingProbabilities(reference);
  assert.ok(Math.abs(Object.values(row.probabilities).reduce((x, y) => x + y) - 1) < 1e-10);
  row.accepted_subset = replay(new Map([...labels].filter(([, label]) => label === "A")));
  return row;
}

const cohorts = Object.entries(populations).map(([slug, N]) => cohort(slug, N));
assert.equal(cohorts.reduce((sum, row) => sum + row.reference.m, 0), 749);
assert.equal(cohorts.reduce((sum, row) => sum + row.listed, 0), 472);
// Pin the normalized IDs/labels, independent of article formatting or view counters.
const labels_sha256 = snapshot.digest("hex");
assert.equal(labels_sha256, "4f9a9567fb35405a49c4ee0fa1f9cc5348878248d43548a19a8ff06bb39d39a6",
  "BLE labels have changed since the pilot snapshot");
const report = JSON.stringify({ paper, seed, labels_sha256, cohorts }, null, 2);
writeFileSync(join(cache, "report.json"), report + "\n");
console.log(report);
