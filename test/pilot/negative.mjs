// Run the complete comparison twice, with no writes to the original HTML
// or to comparison.json. Strip notes and perturb labels in a temporary key.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readKey, regression } from "./regression.mjs";

const [html, root = ".autobench"] = process.argv.slice(2);
const base = regression(html, root);
const rows = readKey(readFileSync(html, "utf8"));
const targets = ["MATH-500/u2", "GraphWalks/u1", "SimpleQA Verified/u1"];
const name = row => row.name + "/" + row.axis;
const entries = rows.map(row => ({
  name: row.name, axis: row.axis,
  adr: targets.includes(name(row)) ? ({ A: "R", D: "A", R: "A" })[row.expected] : row.expected,
})).reverse();

const temp = mkdtempSync(join(tmpdir(), "adr-negative-"));
try {
  const path = join(temp, "key.html");
  writeFileSync(path, "const DATA = " + JSON.stringify({ entries }) + "; const tbody = null");
  const changed = regression(path, root);
  assert.equal(base.digests.predictions, changed.digests.predictions);
  assert.notEqual(base.digests.html, changed.digests.html);
  const added = changed.summary.failures.reference.filter(id => !base.summary.failures.reference.includes(id));
  assert.deepEqual(added.sort(), targets.sort(), "Expected three additional mismatches");
  assert.equal(changed.summary.passed, false);
  for (const type of ["paired", "resampled"]) {
    assert.deepEqual(changed.summary.failures[type], base.summary.failures[type]);
  }
  const policyAdded = changed.summary.failures.historical.filter(id => !base.summary.failures.historical.includes(id));
  assert.deepEqual(policyAdded.sort(), targets);
  const report = {
    prediction_sha256: base.digests.predictions, unchanged: true, stripped_notes: true,
    reversed_key_order: true, additional_mismatches: added, existing_failures: base.summary.failures,
  };
  mkdirSync(join(root, "regression"), { recursive: true });
  writeFileSync(join(root, "regression", "negative.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  rmSync(temp, { recursive: true });
}
