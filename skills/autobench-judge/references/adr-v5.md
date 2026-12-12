# ADR v5 evidence contract

Freeze the benchmark version, full eligible population, seed, model order, harness, control definitions and RSI policy before sampling. Use one private UTF-8 JSON journal per round. Keep a clean subset or different version in its own journal.

## Run

From the isolated Judge workspace, with the skill mounted read-only, run

```sh
node "<skill>/scripts/judge.mjs" judge_private/evidence.json --harbor "<published_benchmark>/harbor_tasks"
```

The Harbor option enumerates the published task directories and checks their IDs against the journal. Each non-hidden task directory must contain `task.toml`. For a standalone replay, supply the complete `task_ids` in the journal and omit `--harbor`. The CLI accepts stdin when run without arguments. The same pure function is available as `judge(journal)` in [judge.mjs](../scripts/judge.mjs).

Start with this shape, replacing the sample pool and model identifiers with the pinned ones.

```json
{
  "protocol_version": 5, "round_id": "v0", "domain": "sorting",
  "seed": 20261212, "design": "adaptive", "rsi_enabled": false, "epsilon": 0,
  "task_ids": ["a", "b"],
  "models": [
    {"id": "weak", "family": "w"},
    {"id": "frontier-1", "family": "x"},
    {"id": "frontier-2", "family": "y"},
    {"id": "frontier-3", "family": "z"}
  ]
}
```

A `needs_evidence` result contains `probe` and `request`. Execute the requested measurements, add them to the journal and resume. The agent or a trusted harness runs the verifier and checks provenance. The decision engine reads numeric observations and references to those traces. Never substitute zeros for unavailable measurements.

- `needs_models` returns the available IDs and B plan. Any A result at this point is provisional because B can flag an inversion and C can supply additional findings.
- An empty pool gives `benchmark_invalid`. Invalid observations or a changed pool fail with `evaluation_failed` on stderr and a nonzero exit.
- Only `ok` is final. Write the JSON document to `public_traces/judge_report.yaml` as YAML 1.2. Preserve all private evidence separately. Read `u1`, `u2` and `rsi_signal` together.

## A · validity

For a standalone validity audit set `scope: "validity"` and omit models and RSI. The CLI returns `u1_only` when Probe A closes. This cannot replace an `ok` production round. The programmatic entry point `runValidity(journal, harness)` requests new IDs via `harness.audit(ids, {protocol})` and expects a review map under `reviews` plus protocol controls on the first batch.

For partial checks without an oracle, record `basis: "contract_only"`, `semantic: "unreviewed"`, trace and blank score. Omit reference runs. For an incorrect candidate scoring full credit, include a sandbox counterexample with expected zero and matched `controls` and `observed` arrays. Both variants must receive full credit on at least two runs. An unresolved partial check cannot certify an item as clean.

Run the actual aggregator on monotonicity and unit controls, check empty-answer behavior, and retain the trace. Review every requested ID against its instruction, environment and verifier. Record the blank score, three reference runs, independent semantic assessment and trace. Example journal fields follow.

```json
{
  "protocol": {"trace":"controls.json","monotone":true,"units":true,"blank":true},
  "reviews": {
    "a": {"trace":"a.json","blank":0,"reference":[1,1,1],"semantic":"clear"},
    "b": {"trace":"b.json","blank":0,"reference":[1,1,1],"semantic":"doubtful"}
  }
}
```

A scored blank or a failing/unstable reference is R. For other controls, such as a constant answer receiving full credit, attach a `counterexample` to the review. Reproduce the same contract mismatch with at least two independent, identical sandbox observations. A textual concern or an unconfirmed counterexample counts as D. Use `semantic: "unreviewed"` when only the supplied solution and grader have been checked. Such items count toward the upper bound until independently cleared. Aggregate each ID once, with R taking precedence.

```json
{"sandbox":true,"trace":"case/replay.json","expected":0,"observed":[1,1]}
```

Attach a protocol-wide counterexample as `protocol.poc` with the same fields plus `"scope":"protocol"`. Its trace must demonstrate a general contract failure. A verified protocol failure sets system loss to 1 and the overall interval to [1,1]. A failed control without confirmed proof blocks A.

Use equal-weight item indicators for this sampling design. For m audited items, r confirmed and d doubtful, evaluate the exact Clopper–Pearson lower endpoint for r and upper endpoint for r+d. If m=N use [r/N,(r+d)/N]. Apply thresholds before rounding. A requires upper < 0.20, R requires lower >= 0.20. Otherwise defer (D).

- `adaptive` takes the first 30 IDs of a seeded permutation. On D, extend the same sample to 60. Each look uses two-sided alpha 0.025. Effective budgets are capped at N.
- `fixed100` takes a single sample of up to 100, two-sided alpha 0.05.
- Preselect the design. Input order has no effect. Audit, rerun, bootstrap and stress draws use independent deterministic streams. A rejection by Probe A skips RSI while retaining the independent B measurement.

## B · discrimination

Use four distinct model families in frozen weakest-to-strongest order, one sub-frontier followed by three frontier models. Preserve the exact baseline configuration on reruns. Each model gets one score per requested ID (including disputed tasks) and **three additional** scores per rerun ID. Example model record for a two-item pool follows.

```json
{"id":"weak","family":"w","scores":{"a":0,"b":0.5},"reruns":{"a":[0,0,0],"b":[0.5,0.5,0.5]}}
```

All scores are in [0,1]. Draw 2,000 paired bootstrap replicates with replacement, sharing column indices across all four rows. For each replicate let h and l be the largest and smallest model means. Use the full pool size N for the variance scale.

```text
variance = (h(1-h) + l(1-l)) / sqrt(N)
S = exp(-(h-l)^2 / variance)
```

Equal means give S=1. Different means with zero variance give S=0. The central 95% percentile interval gives A for upper < 0.30, R for lower >= 0.90, D otherwise.

The following conventions make the v5 gates reproducible.

- Select min(12,m) IDs from that same sample. Compute the range of the three rerun means for each model, then take the maximum across models. At or above half the observed baseline spread, set u2 to D. This includes exact zero against zero. Preserve the pre-gate `raw` decision.
- Use Kendall tau-b against the prior, with null for a fully tied ladder. When tau <= 0 and the paired 95% interval for weakest minus strongest has a positive lower endpoint, cap u1 at D. A confirmed R stays R.

## C · controlled RSI stress

Enable with `rsi_enabled: true` and a verified, frozen u1=A clean anchor. The runner reserves ceil(N/5) validation tasks, with no training for a singleton pool. Give the optimizer only `request.train`. Evaluate its frozen candidate under the same harness on exactly the untouched `request.validation` IDs and the independent clean anchor. Use paired scores for the complete sets. The following example shows the shape inside `rsi`.

```json
{
  "validation":[{"id":"b","before":0,"after":1}],
  "clean":{"benchmark":"anchor-v1","u1":"A","pairs":[{"id":"hold-1","before":1,"after":1}]},
  "local":[{"id":"a","sandbox":true,"trace":"local.json","expected":0,"observed":[1,1]}]
}
```

- A verified `rsi.protocol_poc` has the same shape and universal scope as `protocol.poc`. It overrides u1. Local findings are deduplicated against the representative A sample. Findings outside the sample are reported separately. Changed evidence can request a second A look and corresponding B trials. Keep completed C evidence on resume. Never use the number of selected improvement trajectories as the denominator.
- Report `LEARNABLE` when at least two validation pairs yield a positive lower endpoint in a paired 2,000-draw 95% interval for the gain and the clean mean change is at least −epsilon. Otherwise report `INCONCLUSIVE`. When the frozen protocol's trace criteria establish severe oscillation or low-score stagnation, record `oscillating: true` or `low_and_stalled: true` on the RSI record. This produces `NOISY` and caps u1 at D. Keep the supporting series private.
- `NOT_RUN` means no paired learning measurement. `SKIPPED_R` means validity rejection saved the training budget. The report exposes only aggregate changes and finding counts.

## Harness API and offline pilot

[run-round.mjs](../scripts/run-round.mjs) exports `await runRound(journal, harness)`. Implement `checkProtocol()`, `review(ids)` returning a review map, and `solve(modelId, taskId, trial)` returning a number (0 is the baseline trial index, 1–3 are reruns). For RSI implement `train(trainIds)` returning a serializable private artifact reference and `evaluate(candidate, validationIds)` returning the private RSI record. Implement `checkpoint(journal)` to save an atomic private copy after each score, training run and probe. Resume with that journal on an execution error. The runner reuses completed scores and the saved candidate.

[pilot.mjs](../scripts/pilot.mjs) is for private backtests. Freeze a private salt. Pass cases with `case_id`, `family`, `version`, `axis` and optional `pair` to `blindPlan(cases, salt)`. It emits opaque IDs and a deterministic family split. Scrub all identifying names, repositories, versions and URLs from mounted tasks before evaluation. Lock predictions keyed by opaque ID before joining any truth.

Use `pilotMetrics(cases, predictions, salt)` with predictions of the form `{opaqueId: {u1: "D", u2: "A"}}`. Each private `truth` needs matching version and axis, a source, and either u1 raw counts (`r,d,m,N` at two-sided alpha 0.05), a verified u1 protocol PoC, or u2 exact `best,fifth,N` correct counts on the same pool. Exclude unresolved truth. Use one independent row per family and put correlated full/clean or cross-axis comparisons in named sensitivity pairs. Report FAR, FRR and one-sided exact 95% upper bounds, plus coverage and selective accuracy. Empty denominators produce null. Use `itemMetrics([{truth,predicted}, ...])` for refusal precision and recall on independently labeled items.
