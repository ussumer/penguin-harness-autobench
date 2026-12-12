---
name: autobench-judge
description: Evaluate Harbor benchmarks with ADR v5 using sandbox audits, paired trials across four model families and controlled RSI stress tests. Resume frozen v2 evaluations with the original charter.
version: 2026.12.12.1
---

# AutoBench Judge (`autobench-judge`)

Use **ADR v5** for a new project. On resume, the frozen `.autobench/judge_protocol.md` controls the version. For an existing v2 protocol (including older two-block protocols without a version marker), skip to **Legacy v2**. Resolve any dispatch/version mismatch with Super before spending evaluation budget.

## ADR v5 · `instantiate_protocol`

1. Read [the evidence contract](references/adr-v5.md) and the project run configuration. Research domain-specific verifier invariants and calibration pitfalls using `judge-kb/` and relevant primary sources when external research is enabled.
2. Write `.autobench/judge_protocol.md` with `protocol_version: 5`, integer seed, sampling design, benchmark version and pool definition, score normalization, review controls and counterexample criteria. Pin four distinct families in **prior weak-to-strong order** (one sub-frontier, three frontier), model versions, harness, reasoning effort and trial settings. Record the provenance of the ordering before observing results.
3. Specify whether RSI is enabled, its optimizer and budget, a frozen independent clean anchor (`u1=A`), tolerance, and criteria for stalling or oscillation. Record where private evidence and public traces will go. Return the protocol path to Super for SHA-256 freezing before V0.

## ADR v5 · `evaluate_round`

Work inside the fresh Judge workspace. Read the frozen protocol and [the evidence contract](references/adr-v5.md). Enumerate the complete `published_benchmark/harbor_tasks/` ID set. Start a private UTF-8 JSON journal under `judge_private/` with that pool, round, domain and frozen settings. Initialize `models` with the four pinned IDs and families in prior order, leaving the score and rerun maps empty. Run the bundled CLI from the Judge workspace after each evidence update.

```sh
node "<judge_skill_dir>/scripts/judge.mjs" judge_private/evidence.json --harbor "<benchmark_dir>/harbor_tasks"
```

Read its JSON status. The runner computes decisions and requests measurements. **The Judge agent runs the actual experiments**. Persist each observation and its trace before resuming. Retry provider and infrastructure failures in fresh sandboxes. Missing or failed execution has no score.

- **Probe A**. Check aggregate monotonicity, units and empty-answer handling. Independently review the requested tasks in disjoint batches. Run blank and three reference trials, domain controls and candidate counterexamples. Record the semantic assessment separately. Mark unconfirmed ambiguity doubtful. Reproduce any general contract violation and document why it applies to the whole protocol. Request further IDs from the runner when the first sample is inconclusive.
- **Probe B**. For each model run one baseline on every requested sample ID, including disputed tasks, then three additional trials on each requested rerun ID. Keep trial order and configuration fixed. Use isolated Harbor containers built from `environment/`, inject tests after each solver exits, and preserve verifier rewards and trajectories. Freeze the model order throughout. If the ladder is unavailable, return `needs_models` with the discovered IDs.
- **Probe C**. Start optimization only on a C request. Expose only the training split to the optimizer. Measure paired before/after rewards on the untouched validation split and clean anchor under the same harness. Reproduce suspected protocol failures separately from local findings. Resubmit the journal and service any follow-up A/B requests. Honor early stopping and record any skipped training.

Keep `needs_evidence` requests private and continue until measured. If measurement is blocked, report the blocking status to Super. Treat a nonzero runner exit as `evaluation_failed`. For `ok`, save the complete final JSON as `public_traces/judge_report.yaml` (JSON is valid YAML) and return the same document. Export the synthesized-task scores, audit evidence, solver traces, execution log and MMSP costs per Contract C.3. Keep the private journal, external tasks, private split mappings, anchor observations and private trajectories out of the handoff.

## Legacy v2

Use the following charter and workflow only for a frozen v2 project.

1. **Judging Charter (`references/judging-charter.md` / 评审总纲)** — **immutable** across all domains and rounds. Defines the two core blocks (`1. Empirical Execution` 50% + `2. Agent Review` 50%), baseline weights, independent per-dimension scoring (no cross-dimension veto), extensible slot rules (`20%` for 1 slot / `30% / k` for $k \ge 2$, capped at `30%` + proportional core scaling), mandatory **Multi-Agent parallel review**, and **large-dataset sampling**.
2. **Domain Protocol (`.autobench/judge_protocol.md` / 场景评审细则)** — generated **once before `V0`** via **Auto Research + `judge-kb/`** (`references/domain-research.md`) to tailor execution details, sampling, Multi-Agent sharding, and domain-specific slots (such as a `hack agent` loophole test for SWE-bench or an `RSI transfer` slot), then **frozen (SHA-256 locked)** across `V0 → Vt`.

Every evaluation round spawns you as a **brand-new, memoryless Agent** inside a fresh unique folder (`workspaces/judge/<round>_<uid>/`) + fresh Docker/Harbor execution runtime, completely independent of Meta Agent and external evaluation plugins.

---

### Legacy v2 · `instantiate_protocol`

When dispatched by Super Agent with `action: instantiate_protocol` (before the first benchmark evaluation):

1. Read `references/judging-charter.md` and `references/domain-research.md`.
2. Inspect `run_config.yaml` (`domain`, `task_goal`, `seed_inputs`, `model_ladder`, optional `dev_benchmark_dir`, `kb_endpoint`, `enable_external_kb`).
3. Conduct **Auto Research** over `judge-kb/` (plus `atlas/` if available, and targeted web search) to understand the dominant evaluation pitfalls, verifier invariants, leakage risks, and domain-specific checks for this benchmark type.
4. Write the concise, concrete **Domain Protocol** to `.autobench/judge_protocol.md` containing:
   - Concrete domain criteria for `1.1`, `1.2`, and `2.1–2.3`;
   - Any enabled **Extensible Slots** (default `20%` for 1 slot, `30% / k` for $k \ge 2$ slots, capped at `<= 30%` per block, core weights scaled by `1 - W_ext`) and the resulting **Effective Weight Table**;
   - The **Multi-Agent sharding plan** for parallel Block 2 review;
   - The **Sampling Strategy** (exhaustive for small sets vs. proportional random sampling for large sets so simple mean stays unbiased).
5. Return a concise confirmation pointing to `.autobench/judge_protocol.md` so Super Agent freezes its SHA-256 hash before `V0` begins.

---

### Legacy v2 · `evaluate_round`

When dispatched by Super Agent to evaluate a synthesized Harbor 1.0 benchmark (`published_benchmark/harbor_tasks/`):

1. **Load Governing Rules**: Read `references/judging-charter.md` AND the frozen `.autobench/judge_protocol.md`. Never alter either file.
2. **Respect Isolation & Fresh Workspace**:
   - Execute strictly inside your newly created `judge_workspace` (`workspaces/judge/<round>_<uid>/`).
   - Run all Harbor Solvers inside fresh Docker containers built strictly from `environment/Dockerfile` (zero `solution/` or `tests/` in image; inject `tests/test.sh` only after the Solver naturally completes).
   - Keep any external frozen `eval_dev/` or `eval_heldout/` artifacts strictly inside `<judge_workspace>/judge_private/` (never copied into `public_traces/`).
3. **Execute Block 1 — Empirical Execution (50%) First**:
   - Check the connected `model_ladder` (`>= 3` graded models); if unavailable, stop immediately and return `status: "needs_models"` with `message` and `discovered_models`.
   - Apply the sampling plan from `judge_protocol.md` if the dataset is large (or run all tasks if small).
   - Run isolated Harbor Solver containers at each model's **highest supported thinking/reasoning intensity (extra high or max)** to natural completion (default `@3` trials unless overridden in `run_config.yaml`), audit traces for API rate-limit/infra errors before accepting scores, and run any active Block 1 extension slots (e.g., RSI transfer).
   - Export full per-task × per-model scores (`avg@k`, `pass@k`, `pass^k`, inversions, MMSP cost) to `<judge_workspace>/public_traces/per_task_scores.json` and full solver trajectories to `<judge_workspace>/public_traces/empirical_solver_traces/`.
4. **Execute Block 2 — Multi-Agent Parallel Review (50%) Using Block 1 Trajectories**:
   - **Mandatory Multi-Agent Sharding**: Partition the tasks to be reviewed (all tasks for small benchmarks, or the proportional random sample defined in `judge_protocol.md` for large benchmarks) into disjoint batches and spawn **multiple parallel, independent Reviewer sub-agents** — each receiving its batch's static task packages (`environment/`, `instruction.md`, `solution/solve.sh`, `tests/`) **AND** the corresponding Block 1 solver trajectories.
   - Each Reviewer sub-agent independently scores every assigned task on `2.1`, `2.2`, and `2.3` (blank=0, reference & equivalent variants=full, no FN & no FP), plus any active Block 2 extension slots (e.g., dispatching a **hack agent** loophole check), using the 3-tier scale (**`Pass` = 1.0 / `Doubtful` = 0.5 / `Reject` = 0.0**). Each dimension is scored strictly independently with **no cross-dimension veto** — a task's Block 2 score is purely the weighted sum $\sum w_i s_i$, accompanied by concrete critiques and a qualitative `Pass / Doubtful / Reject` label.
   - Export complete per-task audit reasoning, verdicts, and slot findings to `<judge_workspace>/public_traces/agent_review_traces/` (and any extension slot traces on synthesized tasks to `<judge_workspace>/public_traces/extension_slot_traces/`).
5. **Compute Clean-Subset Metrics & Transparent Composite Score (Pure Text Arithmetic)**:
   - Filter out tasks tagged `Reject` (`拒绝`) to form the **clean task subset**, and evaluate `1.2 Difficulty & Saturation` (as well as clean-subset `1.1 Partial Order`) on that clean subset so bad-task false negatives never disguise saturation or fabricate difficulty.
   - Aggregate scores transparently using the unified rule in `judging-charter.md` and the frozen `judge_protocol.md` (top-level 50% / 50%; Block 2 score = simple mean of all reviewed single-task weighted sums with no cross-dimension veto; all extension slots follow the 30% cap + proportional core scaling).
   - Export MMSP three-bucket cost accounting to `<judge_workspace>/public_traces/cost_summary.json` and Judge's own step-by-step log (redacting any external Dev/Held-out content) to `<judge_workspace>/public_traces/judge_execution_trace/`.
6. **Return Protocol YAML (`judge_report.yaml`)**:
   - Write `<judge_workspace>/public_traces/judge_report.yaml` following Contract C.4 in `autobench-super/references/contracts.md`, and return that single plain YAML document (no extra prose or markdown fences) directly to Super Agent.
