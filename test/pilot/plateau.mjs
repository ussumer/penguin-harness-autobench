// Akhtar et al., ICML 2026, §2 (https://proceedings.mlr.press/v306/akhtar26a.html).
// Rebuild with plateau.py. The optional v5 document is used only after inference.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { saturation } from "../../skills/autobench-judge/scripts/paired.mjs";
import { separation } from "../../skills/autobench-judge/scripts/statistics.mjs";

export const source = "https://github.com/evaleval/benchmark-saturation/blob/6285e3dda145f575a0ccb3f7f4d70cd429832add/data/manual_annotation_data.csv";

// This is a five-model leaderboard snapshot, not a four-model paired probe.
// top1 and top5 are percentages and can be rounded/averaged in the source.
export function plateau() {
  const rows = JSON.parse(readFileSync(new URL("./plateau.json", import.meta.url), "utf8"));
  assert.equal(rows.length, 60);
  return rows.map(({ id, name, N, top1, top5 }, index) => {
    assert.equal(id, index + 1);
    assert.ok(Number.isSafeInteger(N) && N > 0);
    assert.ok(Number.isFinite(top1) && Number.isFinite(top5) && 0 <= top5 && top5 <= top1 && top1 <= 100);
    const s = saturation([top1 / 100, top5 / 100], N);
    return { id, name, N, top1, top5, saturation: s, u2: separation([s, s]) };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = plateau();
  const result = { source, rows };
  if (process.argv[2]) {
    const html = readFileSync(process.argv[2], "utf8");
    const payload = html.match(/const DATA\s*=\s*(\{.*?\});\s*const tbody/s);
    assert.ok(payload, "Missing v5 data table");
    const names = new Set(rows.map(row => row.name));
    const labels = JSON.parse(payload[1]).entries.filter(row => row.axis === "u2" && names.has(row.name));
    const expected = new Map(labels.map(row => [row.name, row.adr]));
    assert.equal(expected.size, rows.length);
    result.mismatches = rows.filter(row => row.u2 !== expected.get(row.name)).map(row => row.name);
    result.matched = rows.length - result.mismatches.length;
  }
  console.log(JSON.stringify(result, null, 2));
}
