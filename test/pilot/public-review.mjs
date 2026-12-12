import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function readSource(cache, name, url) {
  mkdirSync(cache, { recursive: true });
  const file = join(cache, name);
  if (existsSync(file)) return readFileSync(file, "utf8");
  const data = execFileSync("curl", [
    "-fsSL", "--max-time", "30", "--retry", "2", "--retry-all-errors", url,
  ], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  writeFileSync(file, data);
  return data;
}

export function labelsFromReview(html) {
  const summary = /<span class="review-outcome (accepted|doubtful|refused)">\w+<\/span><\/th><td [^>]*>(\d+)<\/td>/g;
  const counts = new Map();
  for (const [, group, count] of html.matchAll(summary)) counts.set(group, Number(count));
  assert.equal(counts.size, 3, "Missing BLE review totals");
  const labels = new Map();
  const groups = /<h3 class="task-group-heading" id="(refused|doubtful|accepted)">.*?<\/h3>\s*<ul[^>]*>(.*?)<\/ul>/gs;
  for (const [, group, list] of html.matchAll(groups)) {
    const ids = Array.from(list.matchAll(/<li id="task-([^"]+)"/g), match => match[1]);
    assert.equal(ids.length, counts.get(group), "Incomplete " + group + " list");
    for (const id of ids) {
      assert.ok(!labels.has(id), "Duplicate BLE task " + id);
      labels.set(id, group[0].toUpperCase());
    }
  }
  const r = counts.get("refused");
  const d = counts.get("doubtful");
  const m = r + d + counts.get("accepted");
  assert.equal([...labels.values()].filter(label => label !== "A").length, r + d);
  return { labels, m, r, d };
}
