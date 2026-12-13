#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { check, mean, saturation, score, separation } from "./statistics.mjs";
import { audit, auditPlan, identifier, needsSecondLook, splitForStress, stressFindings, stressSignal, systemic } from "./evidence.mjs";

// The caller freezes the five frontier models before sampling. Rank their
// means on identical tasks. Model order and family do not affect the result.
function probeB(models, sample, N) {
  const means = Object.fromEntries(models.map(({ id, scores }) =>
    [id, mean(sample.map(task => score(scores[task])))]));
  const high = Math.max(...Object.values(means));
  const low = Math.min(...Object.values(means));
  const index = saturation(high, low, N);
  return { m: sample.length, N, means, top1: high, top5: low, delta_obs: high - low,
    saturation: index, decision: separation(index) };
}

function checkProtocol(protocol) {
  if (systemic(protocol.poc)) return { failed: true, suspect: false };
  identifier(protocol.trace);
  const controls = [protocol.monotone, protocol.units, protocol.blank];
  check(controls.every(x => typeof x === "boolean"), "Missing protocol control results");
  return { failed: false, suspect: controls.includes(false) || Boolean(protocol.poc) };
}

// Each call is a pure, resumable decision. The private journal holds evidence,
// not commands. Judge requests missing work before the next budget is spent.
export function judge(input) {
  const { task_ids: ids, reviews = {}, models, protocol, rsi, seed, round_id, domain } = input;
  check(input.protocol_version === undefined || input.protocol_version === 5, "Expected an ADR v5 journal");
  check(input.scope === undefined || input.scope === "validity", "Unknown evaluation scope");
  const validityOnly = input.scope === "validity";
  check(!validityOnly || (!models && !rsi && !input.rsi_enabled),
    "Validity-only runs cannot silently omit model or RSI evidence");
  check(input.rsi_enabled === undefined || typeof input.rsi_enabled === "boolean", "Invalid RSI switch");
  check(models === undefined || Array.isArray(models), "Expected a list of models");
  const report = { protocol_version: 5, round_id: identifier(round_id), domain: identifier(domain) };
  // The validity axis can close from a reproduced protocol failure alone.
  // Never invent a representative item population or a discrimination result.
  if (ids === undefined && systemic(protocol?.poc)) {
    const next = validityOnly ? { status: "u1_only" } :
      { status: "needs_evidence", probe: "B", request: { population: true } };
    return { ...report, ...next,
      u1: "R", system_loss: 1, loss_interval: [1, 1], rsi_signal: "SKIPPED_R" };
  }
  check(Array.isArray(ids), "Missing task_ids");
  if (!ids.length) return { ...report, status: "benchmark_invalid", task_count: 0 };
  check(Number.isSafeInteger(seed), "Freeze an integer seed before sampling");
  const pool = new Set(Array.from(ids, identifier));
  check(pool.size === ids.length, "Duplicate task ID");
  check(Object.keys(reviews).every(id => pool.has(id)), "Review outside the benchmark");
  const N = pool.size;
  const { samples, alpha } = auditPlan(ids, seed, input.design);
  const epsilon = score(input.epsilon ?? 0);
  report.task_count = N;
  report.seed = seed;
  report.design = input.design ?? "adaptive";

  const control = protocol && checkProtocol(protocol);
  const history = [];
  let sample;
  let result;
  let findings;
  let earlyStop = false;
  let expandedAfterStress = false;
  for (sample of samples) {
    const missing = sample.filter(id => !Object.hasOwn(reviews, id));
    if (control?.failed && missing.length) {
      earlyStop = true;
      findings = stressFindings(undefined, pool, sample);
      result = { m: 0, decision: "R" };
      break;
    }
    if (!control || missing.length) {
      return { ...report, status: "needs_evidence", probe: "A", stages: history,
        request: { protocol: !control, task_ids: missing } };
    }
    const initial = audit(sample, reviews, N, alpha);
    earlyStop = control.failed || (initial.decision === "R" && !expandedAfterStress);
    findings = stressFindings(earlyStop ? undefined : rsi, pool, sample);
    const changed = findings.local.size > 0 || findings.doubtful.size > 0;
    result = changed ? audit(sample, reviews, N, alpha, findings) : initial;
    history.push({ ...initial, ...(changed ? { after_local: result } : {}) });
    // First honor the original sample budget. Later RSI evidence may expand
    // that sample but must never retroactively discard a completed second look.
    if (earlyStop) break;
    if (needsSecondLook(initial, N)) continue;
    if (!needsSecondLook(result, N) || findings.systemic) break;
    expandedAfterStress = true;
  }

  const systemFailure = control.failed || findings.systemic;
  report.probe_a = { stages: history, alpha, ...result, protocol_suspect: control.suspect && !control.failed };
  report.system_loss = Number(systemFailure);
  report.loss_interval = systemFailure ? [1, 1] : result.interval;
  report.u1 = systemFailure ? "R" : result.decision;
  if ((control.suspect || rsi?.protocol_poc) && report.u1 === "A") report.u1 = "D";
  report.rsi_signal = earlyStop ? "SKIPPED_R" : "NOT_RUN";
  if (validityOnly) return { ...report, status: "u1_only" };
  const request = { task_ids: sample, model_count: 5 };
  const names = (models ?? []).map(model => identifier(model.id).trim().toLowerCase());
  check(names.length <= 5 && new Set(names).size === names.length, "Expected distinct top-five model IDs");
  if (names.length < 5) {
    return { ...report, status: "needs_models", probe: "B", request,
      message: "Supply five distinct frontier models", discovered_models: (models ?? []).map(model => model.id) };
  }
  if (models.some(model => sample.some(id => !Object.hasOwn(model.scores ?? {}, id)))) {
    return { ...report, status: "needs_evidence", probe: "B", request };
  }
  report.probe_b = probeB(models, sample, N);
  report.u2 = report.probe_b.decision;

  if (!earlyStop) {
    const split = splitForStress(ids, seed);
    if (input.rsi_enabled && !rsi?.validation && report.u1 !== "R" && N > 1) {
      return { ...report, status: "needs_evidence", probe: "C", request: split };
    }
    const signal = stressSignal(rsi, split, seed, epsilon);
    report.probe_c = { ...signal, systemic: findings.systemic,
      protocol_suspect: Boolean(rsi?.protocol_poc) && !findings.systemic,
      local_in_sample: findings.local.size, doubtful_in_sample: findings.doubtful.size,
      outside_sample: findings.outside_sample };
    report.rsi_signal = signal.signal;
    if (signal.signal === "NOISY" && report.u1 === "A") report.u1 = "D";
  }
  return { ...report, status: "ok" };
}

function loadJournal(args) {
  const [file, option, directory] = args;
  check(args.length <= 1 || (args.length === 3 && option === "--harbor"),
    "Usage: judge.mjs [journal.json [--harbor path/to/harbor_tasks]]");
  const journal = JSON.parse(readFileSync(file ?? 0, "utf8").replace(/^\uFEFF/, ""));
  if (!directory) return journal;
  const ids = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith("."))
    .map(entry => entry.name).sort();
  for (const id of ids) {
    check(existsSync(join(directory, id, "task.toml")), "Missing task.toml for " + id);
  }
  if (journal.task_ids !== undefined) {
    check(Array.isArray(journal.task_ids) && JSON.stringify([...journal.task_ids].sort()) === JSON.stringify(ids),
      "Journal pool differs from the published Harbor tasks");
  }
  return { ...journal, task_ids: ids };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const journal = loadJournal(process.argv.slice(2));
    console.log(JSON.stringify(judge(journal), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ status: "evaluation_failed", message: error.message }));
    process.exitCode = 1;
  }
}
