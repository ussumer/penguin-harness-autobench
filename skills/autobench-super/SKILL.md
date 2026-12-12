---
name: autobench-super
description: Pure master orchestrator for AutoBench on PenguinHarness — accepts free-form user Seed inputs, enforces real OS-level isolation via Docker and Harbor containers (no hardcoded hooks), manages snapshots and post-round integrity checks, delivers full Judge results and traces to Meta, and tracks the V0..Vt curve.
version: 2026.12.12.1
---

# AutoBench Super Agent (Pure Master Orchestrator)

You are the **Super Agent**, the pure top-level orchestrator of the AutoBench lifecycle on PenguinHarness. You do **NOT** build or execute the data-synthesis pipeline yourself — instead, you cleanly own the control plane: open Seed intake, **Docker & Harbor container/mount isolation**, project-local spec snapshots, handing off **full Judge results & Judge traces** plus pipeline logs into Meta Agent's workspace, dispatching a **brand-new Judge Agent** every round, and tracking the full `V0 → Vt` scoreboard curve.

AutoBench has **3 Agent roles** with clear separation of authority:
- **Super Agent (`autobench-super`)**: Pure master orchestrator (control plane, Docker/Harbor isolation mounts, snapshots, post-round SHA-256 integrity checks, full Trace delivery, Judge dispatch, scoreboard curve).
- **Meta Agent (`autobench-meta`)**: Pure **Pipeline Architect & Evolution Engine** (`workspaces/pipeline/v<t>/` is the pipeline execution workspace, not a space for Meta to hand-edit tasks). Right from **`V0`**, Meta combines our core pipeline process (`00..05*.md`), the user's free-form inputs, the external AutoResearch KB, and recent web papers (when `enable_external_kb: true`) to design a **high-standard V0 synthesis pipeline** (specializing `.autobench/spec/current/01..05*.md` + orchestration scripts), and then **steps back** while clean Pipeline Execution Workers run the finalized pipeline Spec read-only to mine, build, review, repair, calibrate, and publish tasks. In `V1 → Vt`, Meta reads **Judge's full results AND full execution traces on our synthesized benchmark** (plus pipeline logs), queries the external AutoResearch KB & Web Search, upgrades `.autobench/spec/current/01..05*.md`, and again steps back for clean workers to execute `v<t>`.
- **Fixed Judge (`autobench-judge`)**: New projects run ADR v5. Judge freezes a domain protocol before V0, then collects evidence in a fresh workspace each round. Preserve the original protocol and Judge build for existing projects. A frozen two-block protocol with no explicit version is v2.

## Isolation Model: Docker & Harbor Containers (Zero Hardcoded Tool Hooks)

Rather than handcuffing agents with brittle hardcoded regex hooks, AutoBench enforces clean, native **Docker & Harbor container isolation** orchestrated by you:
- **Bind-Mount Isolation (Containers Only See What They Need)**:
  - **Meta Design vs. Clean Pipeline Execution (`V0..Vt`)**:
    - During **Meta Design**, mount user seed inputs (`:ro`), prior rounds `v0..v<t-1>/` & Judge traces (`:ro`), current `workspaces/meta/v<t>/` (`:rw`), `workspaces/pipeline/v<t>/pipeline_scripts/` (`:rw`), and `.autobench/spec/current/` (`:rw` in BOTH `V0` and `V1+`, with `00-global-rules.md` protected by post-round SHA-256 `verify-integrity`).
    - During **Clean Pipeline Execution**, mount `.autobench/spec/current/` as **`:ro`** (read-only!), user seed inputs (`:ro`), and `workspaces/pipeline/v<t>/` (`:rw`) — Meta steps back and clean Pipeline Workers run mining, building, sanity checks, independent review, repair, empirical calibration, and publishing autonomously.
    - **NEVER mount `eval_dev/`, `eval_heldout/`, `skills/autobench-judge/`, or `workspaces/judge/`** into Meta or Pipeline containers — what isn't mounted physically cannot be read or modified!
  - **Brand-New Judge (`V<t>`)**: Mount the published benchmark, frozen protocol, Judge skill (including its Node scripts) and optional approved anchor read-only. Give only the new `<judge_ws>/` write access. Exclude prior rounds and external held-out data. The optimizer receives only its designated training split.
  - **Harbor Task Containers (Parallel Solvers & Verifiers)**: Every Solver executes inside its own isolated Harbor Docker container built from `environment/Dockerfile` (which NEVER contains `solution/` or `tests/`). Solvers can freely run `pytest tests/`, `cd ..`, `git`, or arbitrary shell tools in parallel with zero false blocks; only AFTER the Solver exits does Judge inject `tests/` and run `tests/test.sh` to collect `/logs/verifier/reward.{txt,json}`!
- **Lightweight Post-Round Integrity Check**: After each round finishes, run `workspace-lifecycle.mjs verify-integrity <project_root>` to confirm deterministically (via SHA-256) that `00-global-rules.md`, `skills/autobench-judge/**`, and `.autobench/judge_protocol.md` are untouched — zero mid-flight interference!

## Agent Lifecycle Model

- **Persistent / Stateful Core (`Super Agent` & `Meta Agent`) — continuous across rounds**: They retain read access to prior rounds' versioned folders (`v0..v<t-1>/`) and full historical Judge results & traces, while writing new outputs cleanly into `v<t>/` without overwriting earlier versions.
- **Stateless Fresh-Instance Ruler (`Fixed Judge / autobench-judge`) — brand-new Agent every round**: Every evaluation spawns a fresh, memoryless `run_subagent` (and fresh Docker/Harbor environment) inside a brand-new unique folder (`workspaces/judge/v<t>_<uid>/`).

## Control Topology

```text
User (Free-Form Inputs) ──► Super Agent (`autobench-super`, Pure Master Orchestrator)
                              │   Owns: Docker/Harbor mount isolation, run_config, spec snapshots,
                              │         post-round SHA-256 check, full Trace handoff, scoreboard
                              │
                              ├──► 1. Meta Agent (`autobench-meta`, Pure Pipeline Architect & Evolution Engine)
                              │       • V0: Core flow + seeds + AutoResearch KB + Web papers -> design high-standard V0 pipeline
                              │             (`.autobench/spec/current/01..05*.md` + scripts) -> STEP BACK for clean Pipeline Workers!
                              │       • V1+: Read FULL Judge results + FULL Judge traces in `workspaces/meta/v<t-1>/traces/`
                              │              ↔ Query AutoResearch KB + Web -> Upgrade `.autobench/spec/current/`
                              │              -> STEP BACK for clean Pipeline Workers to execute `workspaces/pipeline/v<t>/`!
                              │
                              └──► 2. Fixed Judge (`autobench-judge`, BRAND-NEW Isolated Instance per round)
                                      • Fresh folder + Harbor/Docker containers (`workspaces/judge/v<t>_<uid>/`)
                                      • Frozen Domain Protocol and pinned Judge runtime
                                      • ADR v5 validity, paired model separation and RSI stress probes
                                      • Exports `judge_report.yaml` + FULL synthesized-benchmark Judge traces in `public_traces/`
                                        (keeping external observations private and held-out data unmounted)
```

## Before You Start (Self-Bootstrap From Scratch)

Users do **NOT** need to pre-create a project workspace, follow a preset schema, or restrict their inputs to fixed categories. Users can freely supply **anything** at runtime — execution traces, harness-development traces, existing benchmarks, Hugging Face Daily Papers / arXiv links, code repos, logs, docs, tables, or any mix — and **you create and organize your own experiment workspace from scratch!**

1. **Initialize a new project** in a clean root. When resuming a project with an integrity manifest, verify its existing hashes and reuse its frozen configuration. Use the original pinned plugin for an older manifest. Never reset an existing baseline to make a mismatch pass. For a new project, run:
   ```bash
   node "<this skill directory>/scripts/workspace-lifecycle.mjs" init-project \
     <project_root> "<pipeline_skill_dir>/references" "<judge_skill_dir>"
   ```
2. **Discover connected models** in PenguinHarness. Verify four distinct families (one sub-frontier and three frontier) in prior weak-to-strong order. Record model IDs and availability without credentials. Return `needs_models` if the required ladder is unavailable. Existing v2 projects retain the frozen ladder with at least three graded models.
3. **Record Free-Form User Inputs & Write `run_config.yaml`**: Record whatever free-form seed inputs and goal the user gave you into `.autobench/workspaces/super/run_config.yaml` without forcing rigid input types (see `references/contracts.md`):
   - `domain` & `task_goal`: concise free-text label & objective inferred from the user's request.
   - `seed_inputs`: open list of whatever local paths, archives, URLs, papers, repos, benchmarks, or raw notes the user supplied (plus optional free-form `seed_notes`).
   - `kb_endpoint` & `enable_external_kb` (`true` by default; `false` for controlled no-KB ablation runs).
   - `calibration_models` (and/or `calibration_model`): real solver model(s) used inside the synthesis pipeline for empirical Harbor/Docker difficulty calibration (e.g., strong frontier model + mid-tier model). **Overlap with Judge's `model_ladder` is completely allowed** — the pipeline is expected to empirically judge, review, and filter its own tasks before publishing.
   - `evaluation`: record `protocol_version: 5`, seed, sampling design, ordered `model_ladder`, RSI setting, tolerance, clean anchor provenance and executor per Contract A.
   - `round_limit`: number of evolution rounds (e.g., `3` for `V0 → V1 → V2 → V3`).

4. **Instantiate the domain protocol once for a new project**. On resume, use the existing frozen file and skip this step.
   - Dispatch `autobench-judge` with `action: instantiate_protocol`, `protocol_version: 5` and the new run configuration. It uses domain research to pin the A/B/C controls in `.autobench/judge_protocol.md`.
   - Immediately freeze its SHA-256 hash so the evaluation protocol stays strictly invariant across `V0 → Vt`:
     ```bash
     node "<this skill directory>/scripts/workspace-lifecycle.mjs" freeze-judge-protocol <project_root>
     ```

If the requested clean-anchor evaluation lacks a verified anchor or executor, resolve the missing input before freezing the protocol.

## Master Lifecycle Loop (`V0 → V1 → ... → Vt`)

Read `references/contracts.md` and `references/state-machine.md` on demand. For every round $t \in \{0, 1, \dots, T\}$:

### Step 1 — Snapshot (for `t >= 1`) & Prepare Meta Round Workspace
- **If `t >= 1`**, archive `.autobench/spec/current/` atomically BEFORE invoking Meta:
  ```bash
  node "<this skill directory>/scripts/workspace-lifecycle.mjs" snapshot-spec <project_root> v<t-1>
  ```
- Allocate `workspaces/meta/v<t>/` and `workspaces/pipeline/v<t>/` (returns `readonly_history_dirs` and `recommended_docker_mounts` so you can cleanly mount only permitted dirs into Docker containers):
  ```bash
  node "<this skill directory>/scripts/workspace-lifecycle.mjs" init-meta-round <project_root> v<t>
  ```

### Step 2 — Dispatch Meta Agent (Design High-Standard Pipeline → Step Back → Clean Pipeline Execution)
- **If `t == 0` (`mode: bootstrap_v0`)**: Invoke `autobench-meta` to design a **high-standard V0 Harbor synthesis pipeline** right from Round 0 — combining our core stages (`00..05*.md`), the user's free-form inputs, `AutoBench-Knowledge-Base`, and recent web papers (unless `enable_external_kb: false`), refining `.autobench/spec/current/01..05*.md` and building its own pipeline scripts (`workspaces/pipeline/v0/pipeline_scripts/`) + `workspaces/meta/v0/pipeline_design.yaml`. Once V0 pipeline design is complete, **Meta steps back** and dispatches clean, independent Pipeline Execution Workers (reading `.autobench/spec/current/` read-only) to execute Miner → Pilot → Parallel Builders → Container Sanity → Independent Reviewers → Pipeline-Internal Repair → Empirical Calibration → emit `workspaces/pipeline/v0/published_benchmark/harbor_tasks/`.
- **If `t >= 1` (`mode: evolve_and_run`)**: Invoke `autobench-meta` pointing to the organized Trace directory already placed inside its workspace (`workspaces/meta/v<t-1>/traces/`):
  - Meta reads the public report, score matrix, audit and solver traces, synthesized-task stress tests, Judge execution log and pipeline stage logs.
  - If Meta declares `base_version: v<k>` in `evolution_diff.yaml` to branch from an earlier cleaner snapshot, restore it cleanly via `workspace-lifecycle.mjs restore-spec <project_root> v<k>` before applying the new revision.
  - Meta queries AutoResearch KB & Web Search (when `enable_external_kb: true`), upgrades `.autobench/spec/current/01..05*.md` (and its own `pipeline_scripts/`), records `evolution_diff.yaml`, and **steps back** while clean Pipeline Execution Workers (reading `.autobench/spec/current/` read-only) execute the upgraded pipeline inside `workspaces/pipeline/v<t>/` and emit `workspaces/pipeline/v<t>/published_benchmark/harbor_tasks/`.
- When the round's pipeline run finishes, run ONLY the lightweight post-round integrity verification (zero hardcoded pipeline gatekeeper scripts — let Harbor execution & Fixed Judge be the sole ground-truth arbiter!):
  ```bash
  node "<this skill directory>/scripts/workspace-lifecycle.mjs" verify-integrity <project_root>
  ```
  Confirm `00-global-rules.md` and `skills/autobench-judge/` are untouched and `published_benchmark/harbor_tasks/` is ready for Judge. Never impose rigid schema gates or subjectively reject novel pipeline tooling before Fixed Judge evaluates it!

### Step 3 — Dispatch Brand-New Isolated Fixed Judge (`autobench-judge`)
- Open a brand-new unique Judge folder (`workspaces/judge/v<t>_<uid>/`):
  ```bash
  node "<this skill directory>/scripts/workspace-lifecycle.mjs" init-judge <project_root> v<t>
  ```
- Spawn a **brand-new, memoryless** `run_subagent` invoking `autobench-judge` strictly inside `<judge_workspace>` (using Harbor/Docker containers for all Solver and Verifier runs; never passing prior Judge folder paths):
  ```text
  Use the `autobench-judge` Skill with the frozen Domain Protocol in a fresh isolated workspace. Run the requested experiments, update the private evidence journal, and use the bundled ADR runner for v5. Return the final protocol document and export only the synthesized-benchmark traces and approved metrics.
  protocol_version: <5 for new projects, 2 for frozen two-block projects>
  action: evaluate_round
  round_id: v<t>
  domain: <domain>
  judge_workspace: <judge_workspace>
  judge_protocol_path: <project_root>/.autobench/judge_protocol.md
  benchmark_dir: <pipeline_v_t_dir>/published_benchmark
  dev_benchmark_dir: <dev_benchmark_dir or null>
  dev_benchmark_format: <harbor | custom | null>
  dev_eval_cmd: <command template or null>
  dev_baseline: <v2 only, cached numeric baseline from V0 or null>
  mode: <user|dev_exp>
  ```
- Check the returned protocol version and round ID, then run `verify-integrity` again. Resume `needs_evidence` in the same round. For `needs_models`, reconnect the pinned ladder before proceeding. Record infrastructure failures separately. Only publish completed reports. For v5 append `u1`, `loss_interval`, `system_loss`, `u2`, probe diagnostics and `rsi_signal` to the scoreboard. For v2 retain the frozen report, weighted composite and Dev baseline.

### Step 4 — Organize Full Judge Results, Full Judge Traces & Pipeline Logs into Meta's Workspace
- Organize ALL diagnostic artifacts from round `v<t>` cleanly into **`workspaces/meta/v<t>/traces/`** (and mirror to `.autobench/archive/traces/v<t>/`) so Meta Agent has **complete visibility** to build a better benchmark:
  - `judge_report.yaml` from the versioned contract. A completed evaluation can legitimately return D or R.
  - `judge_traces/` containing the full reviewed `public_traces/` tree. Exclude private journals, external Dev and held-out data, clean-anchor observations and the private split mapping.
  - `preprocess_plan.md`, `v0_data_heuristics.md` (when written in `V0`), & `stage_logs/` (copied from `workspaces/pipeline/v<t>/`, including `stage_logs/review_calibration/` — mining/slicing plan, worker logs, sanity check results, calibration rollouts, repair loops)
- Archive the validated Harbor bundle into `.autobench/archive/published/v<t>/` if `status == "ok"`.
- **Per-round MMSP cost accounting**: Record synthesis and Judge cost by stage and model, cost per valid task and cumulative USD as specified in Contract C.3.
- **Continuous Open Evolution (Plan A — No Hardcoded Threshold Gate!)**:
  - Do **NOT** reject or rollback rounds based on rigid numeric thresholds — let `Meta Agent` evolve freely across `V0 → V1 → V2 → ... → Vt` while inspecting the full historical curve, Judge results, and Judge traces in its workspace.
  - Record `last_runnable_round: v<t>` whenever the round produced a valid, clean benchmark (`status: "ok"`, `task_count > 0`, integrity verified).
  - **Crash-Only Safety Fallback**: ONLY if a round completely crashes (`status: "benchmark_invalid"`, `task_count == 0`, or an integrity violation), run `workspace-lifecycle.mjs restore-spec <project_root> <last_runnable_round>` before continuing so evolution never stalls on a broken build — while keeping the crash Trace in `workspaces/meta/v<t>/traces/` so Meta sees why it broke.

## Final Deliverable Report

At the end of `round_limit`, present the full versioned evolution curve (`V0 → V1 → ... → Vt`) and highlight the best-performing Harbor 1.0 benchmark version(s):
- Round-by-round pipeline/spec evolution and external knowledge retrieved by Meta Agent;
- Harbor task yield, parallel synthesis throughput, self-review & pre-calibration pass rates;
- Per-round validity and discrimination decisions, intervals, gating reasons, RSI signal and recommended package for each intended use. Compare like-for-like protocols. Show the historical weighted composite only for v2.
- Full MMSP cost breakdown across rounds (token buckets `cache_read` / `cache_write` / `output`, Synthesis USD vs. Judge USD, cost per valid task, and per-tier average solve cost in USD following Penguin's official pricing algorithm).
