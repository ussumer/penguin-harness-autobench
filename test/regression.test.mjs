import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { assessLabels, itemVerdict } from "../skills/autobench-judge/scripts/evidence.mjs";
import { judge } from "../skills/autobench-judge/scripts/judge.mjs";
import { runValidity } from "../skills/autobench-judge/scripts/run-round.mjs";
import { referenceValidity } from "../skills/autobench-judge/scripts/reference.mjs";
import { plateau } from "./pilot/plateau.mjs";
import { compare, readKey } from "./pilot/regression.mjs";
import { samplingProbabilities } from "./pilot/sampling.mjs";

test("partial contrasts require reproducible full credit for both variants and never clear an item", () => {
  const row = { basis: "contract_only", blank: 0, trace: "trial", semantic: "unreviewed" };
  const proof = { sandbox: true, trace: "pair", expected: 0, controls: [1, 1], observed: [1, 1] };
  assert.equal(itemVerdict(row), "D");
  assert.equal(itemVerdict({ ...row, counterexample: proof }), "R");
  for (const change of [{ controls: [0, 1] }, { observed: [1] }, { observed: [0, 0] }, { sandbox: false }]) {
    assert.equal(itemVerdict({ ...row, counterexample: { ...proof, ...change } }), "D");
  }
  assert.throws(() => itemVerdict({ ...row, semantic: "clear" }));
});

test("validity-only runs expand unresolved samples without model calls or invented u2", async () => {
  const journal = { scope: "validity", domain: "workflow", round_id: "test", seed: 17,
    task_ids: Array.from({ length: 600 }, (_, i) => String(i)) };
  const batches = [];
  const report = await runValidity(journal, {
    audit(ids) {
      batches.push(ids);
      return { protocol: { trace: "controls", monotone: true, units: true, blank: true },
        reviews: Object.fromEntries(ids.map(id => [id, {
          trace: id, basis: "contract_only", semantic: "unreviewed", blank: 0,
        }])) };
    },
  });
  assert.deepEqual(batches.map(b => b.length), [30, 30]);
  assert.equal(new Set(batches.flat()).size, 60);
  assert.equal(report.status, "u1_only");
  assert.equal(report.u1, "D");
  assert.equal(report.u2, undefined);
  assert.throws(() => judge({ ...journal, rsi_enabled: true }));
});

test("the answer key is joined only by exact benchmark and axis, including negative controls", () => {
  const key = [
    { name: "HLE", axis: "u1", expected: "R" },
    { name: "HLE", axis: "u2", expected: "A" },
    { name: "HLE-Diamond", axis: "u1", expected: "D" },
  ];
  const observed = [{ name: "HLE", axis: "u1", predicted: "R" }];
  const rows = compare(key, observed);
  assert.deepEqual(rows.map(row => row.match), [true, null, null]);
  assert.equal(rows[2].predicted, null);
  const flipped = compare([{ ...key[0], expected: "A" }], observed)[0];
  assert.equal(flipped.predicted, "R");
  assert.equal(flipped.match, false);
  assert.throws(() => compare(key, [...observed, ...observed]), /Duplicate/);
  assert.throws(() => readKey("<html>no table</html>"), /DATA/);
});

test("original five-model snapshot uses numeric inputs only and reproduces published cases", () => {
  const rows = plateau();
  const lookup = name => rows.find(row => row.name === name);
  assert.equal(lookup("SimpleQA").u2, "A");
  assert.equal(lookup("AIME 2025").u2, "D");
  assert.equal(lookup("MATH-500").u2, "R");
  assert.equal(lookup("HumanEval").N, 164);
  assert.equal(lookup("Terminal-Bench 2").N, 82);
  assert.ok(Math.abs(lookup("HumanEval").saturation - 0.96591525685) < 1e-10);
  assert.deepEqual(["A", "D", "R"].map(v => rows.filter(row => row.u2 === v).length), [20, 26, 14]);
});

test("replaying the original counts preserves the population and original uncertainty", () => {
  const cases = [
    [1, 1, 100, 300, "A"], [5, 8, 100, 1000, "D"], [57, 15, 113, 113, "R"],
    [0, 0, 41, 41, "A"], [34, 5, 70, 70, "R"], [0, 0, 31, 31, "A"],
  ];
  for (const [r, d, m, N, expected] of cases) {
    assert.equal(referenceValidity({ design: m === N ? "census" : "sample", r, d, m, N }).decision, expected);
  }
  assert.equal(referenceValidity({ design: "sample", r: 0, m: 100, N: 300 }).decision, "D");
  assert.throws(() => assessLabels(["A", "?","D"], 3));
  const audits = JSON.parse(readFileSync(new URL("./pilot/audits.json", import.meta.url)));
  const spider = referenceValidity({ ...audits.find(row => row.name === "Spider 2.0-Snow"), d: 0 });
  assert.equal(spider.observedDecision, "R");
  assert.deepEqual(spider.interval, [76 / 547, 502 / 547]);
  assert.equal(spider.decision, "D");
  assert.throws(() => referenceValidity({ design: "census", m: 100, N: 101, r: 0, d: 0 }));
});

test("a pre-existing oracle passing its own tests provides no independent semantic clearance", () => {
  const review = { trace: "control", blank: 0, reference: [1, 1, 1], semantic: "unreviewed" };
  assert.equal(itemVerdict(review), "D");
  assert.equal(itemVerdict({ ...review, basis: "supplied_reference", semantic: "clear" }), "D");
  assert.equal(itemVerdict({ ...review, blank: 1 }), "R");
  const ids = Array.from({ length: 164 }, (_, i) => String(i));
  const report = judge({ round_id: "v0", seed: 8, domain: "unknown", task_ids: ids,
    protocol: { trace: "controls", monotone: true, blank: true, units: true },
    reviews: Object.fromEntries(ids.map(id => [id, review])) });
  assert.equal(report.probe_a.m, 60);
  assert.equal(report.probe_a.unreviewed, 60);
  assert.deepEqual(report.loss_interval, [0, 1]);
  assert.equal(report.u1, "D");
});

test("a reproducible general failure closes only the validity axis, with no fabricated sample", () => {
  const poc = { trace: "controls", scope: "protocol", sandbox: true, expected: 0, observed: [1, 1] };
  const input = { round_id: "pilot", domain: "scoring", protocol: { poc } };
  const report = judge(input);
  assert.deepEqual(report.loss_interval, [1, 1]);
  assert.equal(report.u1, "R");
  assert.equal(report.status, "needs_evidence");
  assert.equal(report.u2, undefined);
  assert.equal(report.task_count, undefined);
  poc.observed.pop();
  assert.throws(() => judge(input), /Missing task_ids/);
});

test("without-replacement sensitivity includes the second look and the small-pool census", () => {
  assert.deepEqual(samplingProbabilities({ m: 41, r: 0, d: 0 }), { A: 1, D: 0, R: 0 });
  assert.deepEqual(samplingProbabilities({ m: 10, r: 2, d: 0 }), { A: 0, D: 0, R: 1 });
  const p = samplingProbabilities({ m: 113, r: 57, d: 15 });
  assert.ok(p.D > 0 && p.D < 0.001);
  assert.ok(Math.abs(p.A + p.D + p.R - 1) < 1e-10);
});
