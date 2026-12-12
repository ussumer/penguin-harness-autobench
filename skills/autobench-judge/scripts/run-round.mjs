import { judge } from "./judge.mjs";
import { check, score } from "./statistics.mjs";

// A programmatic alternative to servicing the CLI's requests in Penguin.
// The caller owns the private journal. Reuse completed observations on retry.
export async function runRound(journal, harness) {
  let report = judge(journal);
  while (report.status === "needs_evidence") {
    const { probe, request } = report;
    if (probe === "A") {
      if (request.protocol) journal.protocol = await harness.checkProtocol();
      check(journal.protocol, "Protocol checks were not returned");
      journal.reviews = Object.assign(Object.create(null), journal.reviews);
      const batch = request.task_ids.length ? await harness.review(request.task_ids) : {};
      for (const id of request.task_ids) {
        check(Object.hasOwn(batch, id), "Missing audit for " + id);
        journal.reviews[id] = batch[id];
      }
    } else if (probe === "B") {
      for (const model of journal.models) {
        model.scores = Object.assign(Object.create(null), model.scores);
        model.reruns = Object.assign(Object.create(null), model.reruns);
        for (const id of request.task_ids) {
          if (!Object.hasOwn(model.scores, id)) {
            model.scores[id] = score(await harness.solve(model.id, id, 0));
            await harness.checkpoint?.(journal);
          }
        }
        for (const id of request.rerun_ids) {
          const trials = model.reruns[id] ??= [];
          check(Array.isArray(trials), "Expected an array of reruns");
          while (trials.length < request.repeats) {
            trials.push(score(await harness.solve(model.id, id, trials.length + 1)));
            await harness.checkpoint?.(journal);
          }
        }
      }
    } else {
      if (journal.rsi_candidate == null) {
        journal.rsi_candidate = await harness.train(request.train);
        check(journal.rsi_candidate != null, "Missing RSI candidate");
        await harness.checkpoint?.(journal);
      }
      const result = await harness.evaluate(journal.rsi_candidate, request.validation);
      check(result?.validation || result?.protocol_poc, "Missing RSI measurements");
      const local = [...(journal.rsi?.local ?? []), ...(result.local ?? [])];
      journal.rsi = { ...journal.rsi, ...result, local };
      delete journal.rsi_candidate;
    }
    await harness.checkpoint?.(journal);
    report = judge(journal);
    check(!(probe === "C" && report.probe === "C"), "Incomplete RSI evidence");
  }
  return report;
}
