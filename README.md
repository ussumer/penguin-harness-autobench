# `@penguinharness/autobench`

For a standalone benchmark audit, give `autobench-judge` a task set and intended use. Request `adr_audit` for validity (A), or specify probes A/B/C for validity, frontier separation and learning gain. [Three questions, three verdicts · 中文](docs/adr-audit.md)

**AutoBench** is a native **PenguinHarness** Skill plugin for **automated Harbor 1.0 benchmark synthesis, self-contained multi-ruler evaluation, and external-knowledge-driven pipeline evolution**.

Instead of hardcoding brittle domain recipes, rigid input enums, bare-bones V0 rough drafts, or restrictive `pre_tool_use` regex hooks, AutoBench enforces clean **OS-level Docker & Harbor container isolation** orchestrated by `Super Agent`: users freely supply whatever inputs they want (agent/harness traces, Hugging Face Daily Papers, existing benchmarks, code repositories, docs, or mixed sources); right from **`V0`**, `Meta Agent` combines our core pipeline process (`00..05*.md`), [`AutoBench-Knowledge-Base`](https://github.com/Prism-Shadow/AutoBench-Knowledge-Base), and live Web / recent benchmark papers to design a **high-standard synthesis pipeline** (including mandatory **Independent Review** and **Real Empirical Docker/Harbor Calibration**) and then **steps back** so clean Pipeline Workers execute end-to-end; in `V1 → Vt`, `Meta Agent` reads **Judge's full results AND full synthesized-benchmark Judge traces** plus KB/Web to upgrade the pipeline further and again steps back for clean execution.

---

## 1. System Architecture & Evolution Loop

![AutoBench System Architecture Overview](docs/assets/architecture.svg)

AutoBench converges cleanly onto **3 Agent roles** with zero coupling to external evaluation or RSI plugins and zero hardcoded tool-intercept hooks:

| Agent Role | Skill | Lifecycle | Dedicated Workspace | Core Responsibility |
| :--- | :--- | :--- | :--- | :--- |
| **Super Agent** | `autobench-super` | Persistent across `V0 → Vt` | `.autobench/workspaces/super/`<br>`.autobench/archive/` | Pure top-level orchestrator (never builds the synthesis pipeline itself): accepts any free-form user inputs, bootstraps its workspace from scratch, discovers connected models in PenguinHarness, orchestrates **Docker & Harbor container mount isolation**, manages atomic spec snapshots + post-round SHA-256 integrity checks, delivers **full Judge results & full Judge traces** into Meta's workspace, dispatches a brand-new Judge each round, and tracks the continuous `V0 → Vt` curve. |
| **Meta Agent** | `autobench-meta`<br>*(architects `autobench-pipeline`)* | Persistent across `V0 → Vt` | `.autobench/workspaces/meta/v<t>/`<br>`.autobench/workspaces/pipeline/v<t>/` | Pure **Pipeline Architect & Evolution Engine**: in **`V0`**, combines core pipeline stages (`00..05*.md`), user seeds, AutoResearch KB, and web papers to design a **high-standard V0 pipeline** (`.autobench/spec/current/01..05*.md` + orchestration scripts), then **steps back** while clean Pipeline Workers run end-to-end (Meta never hand-edits tasks); in `V1+`, reads **full Judge results + full Judge traces** + KB/Web to upgrade the pipeline Spec and again steps back for clean worker execution. |
| **Fixed Judge** | `autobench-judge` | **Brand-new stateless instance per round** | `.autobench/workspaces/judge/v<t>_<uid>/` | Pure text-rule evaluation suite governed by the immutable **Judging Charter** (`50%` Empirical Execution + `50%` Multi-Agent Review, extensible Gate/Scored slots, large-dataset sampling) and a domain-tailored **Domain Protocol** (`.autobench/judge_protocol.md`, instantiated once before `V0` via Auto Research + `judge-kb/` and frozen for `V0 → Vt`). Exports `judge_report.yaml` + full synthesized-benchmark traces to `public_traces/` (keeping external `eval_dev/` & `eval_heldout/` strictly inside `judge_private/`). |

> **Workspace & Spec Hygiene**: At project startup (`workspace-lifecycle.mjs init-project`), bundled reference specs are copied into `.autobench/spec/current/` so installed plugin files are never mutated, and baseline SHA-256 hashes of `00-global-rules.md`, `skills/autobench-judge/`, and (after Phase A) `.autobench/judge_protocol.md` are recorded for non-intrusive post-round verification (`verify-integrity`).

---

## 2. Flexible, Parallel-Capable Harbor Synthesis (`autobench-pipeline`)

![Flexible Parallel Harbor Synthesis Pipeline](docs/assets/pipeline-loop.svg)

Rather than locking `V0` into one rigid single-threaded ordering, `autobench-pipeline` defines **5 modular building blocks** with open topology and parallel execution so both `V0` and `V1+` keep a rich search space:

1. **Free-Form User Inputs → Data Cleaning & Task Mining (`01-preprocess.md`)**:
   - Users freely supply any combination of execution traces, harness-development traces, Hugging Face Daily Papers / arXiv links, existing benchmarks, repositories, logs, or prompts — no fixed input enum or hand-written manifest required.
   - Clean/denoise raw inputs, prevent contamination, and optionally use an upstream **Miner Agent** to extract diverse candidate task blueprints into `workspace/clean_seeds.jsonl` (saving the heuristic plan in `workspace/preprocess_plan.md` / `v0_data_heuristics.md`).
2. **1-Task Canary Pilot → Parallel Worker Fan-Out (`02..05*.md`, Zero Hardcoded Pipeline Gatekeepers)**:
   - The plugin ships **zero hardcoded pipeline gatekeeper scripts** inside `autobench-pipeline` (and **zero hardcoded scoring scripts** inside `autobench-judge`): `Meta Agent` designs and builds whatever domain-tailored pipeline tooling fits best, judged solely by real Harbor execution and the Judging Charter.
   - Verify end-to-end wiring on **1 quick pilot Harbor task first** (including container sanity `Oracle=1, No-op=0`, independent review, and real empirical calibration), then fan out **multiple parallel synthesis worker pipelines** concurrently across disjoint `task_id`s!
   - Each synthesis worker covers the core capabilities in whichever order fits the seed data best:
     - **Task Instruction Authoring (`03-write-instruction.md`)**: Realistic, behavior-driven, leak-free `instruction.md` and `task.toml` (never pseudocode recipes).
     - **Rubric & Verifier Authoring (`04-rubric-verifier.md`)**: Working `solution/solve.sh` + `tests/test.sh` (`deterministic` or `calibrated_rubric`) writing numeric `[0, 1]` scores to `/logs/verifier/reward.txt` (or `reward.json`).
     - **Environment Synthesis (`02-design-env.md`)**: Reproducible `environment/{Dockerfile, fixtures}` with zero `# BUG` spoilers and zero mirrored workspace tests.
     - **Independent Review & Empirical Calibration (`05-review-calibrate.md`)**: Container-isolated sanity verification, **independent Reviewer sub-agents** (never author self-stamps), and **real empirical Docker/Harbor solver calibration rollouts** with strong/mid models (zero mental guesses; overlap with Judge models allowed), plus pipeline-internal repair/hardening loops.
3. **Clean Harbor 1.0 Output Assembly (`published_benchmark/harbor_tasks/`)**:
   - The pipeline packages its vetted, runnable Harbor 1.0 tasks cleanly into `published_benchmark/harbor_tasks/<task_id>/` and hands off to the brand-new isolated Fixed Judge.

---

## 3. Self-Contained Fixed Judge, Full Trace Handoff & Docker/Harbor Isolation

![Self-Contained 3-Ruler Fixed Judge and Docker/Harbor Container Isolation](docs/assets/judge-and-isolation.svg)

### Model Discovery & Domain Protocol Instantiation Before Launch
Before running `V0`, `Super Agent` creates its own project workspace from scratch, probes connected models in PenguinHarness (`>= 3` usable models with a clear capability gradient; pauses with `status: "needs_models"` otherwise), and runs `autobench-judge` (`action: instantiate_protocol`) once to combine the immutable **Judging Charter** with **Auto Research + `judge-kb/`** into a frozen `.autobench/judge_protocol.md`.

### Judging Charter (`autobench-judge`, Pure Text Rules — Zero Hardcoded Scoring Scripts)

| Block (Fixed 50 / 50) | Core Dimensions & Baseline Block Weights | Extensible Slots & Execution Discipline |
| :--- | :--- | :--- |
| **1. Empirical Execution (50%)** | `1.1 Partial Order` (**60%**): strong models beat weak models without widespread inversions.<br>`1.2 Difficulty & Saturation` (**40%**): strongest model is not saturated on the **clean subset** after removing rejected bad tasks. | Supports domain-specific slots (e.g., RSI transfer to frozen Dev). Runs parallel Harbor containers at highest thinking intensity (`@3` default) and exports `per_task_scores.json` + `empirical_solver_traces/`. |
| **2. Multi-Agent Review (50%)** | `2.1 Domain Authenticity` (**25%**) · `2.2 Anti-Leakage & Isolation` (**30%**) · `2.3 Verifier & Reference Solution Validity` (**45%** — blank=0, reference & equivalent variants=full, no FN & no FP). | **Multi-Agent parallel sharded Reviewers** score each dimension independently (`Pass=1 / Doubtful=0.5 / Reject=0`, pure weighted sum with **no cross-dimension veto**), aggregated uniformly via **simple mean** (**proportional random sampling** for large sets); supports multiple domain slots (e.g., `hack agent`). |

- **Extensible Slot Weight Rules**: Top-level `50% / 50%` stays locked; every extensible slot is an independent scored dimension (**no veto slots**), defaulting to `20%` (1 slot) or `30%` split evenly (`>=2` slots), capped at `30%` per block with original core weights scaled proportionally by `(1 - W_ext)`.

### Real OS-Level Docker & Harbor Container Isolation (Zero Hardcoded Hooks)
Instead of brittle regex `pre_tool_use` hooks that break `pytest tests/`, `cp`, `cd ..`, and parallel workers:
- **Bind-Mount Boundary (`recommended_docker_mounts`)**: Meta/Pipeline containers mount ONLY user seeds (`:ro`), prior rounds/traces (`:ro`), and current round outputs (`:rw`) — `eval_dev/`, `eval_heldout/`, `skills/autobench-judge/`, and `workspaces/judge/` are never mounted.
- **Harbor Task Sandboxes**: Every Solver runs inside its own container built strictly from `environment/Dockerfile`, completely free to run tests, git, and build tools in parallel; `/tests` is injected ONLY after the Solver exits.
- **Fresh Judge Container per Round**: Prior Judge directories stay on disk for offline audit and are never mounted into new Judge runs.
- **Post-Round SHA-256 Verification**: `workspace-lifecycle.mjs verify-integrity` verifies after every round that `00-global-rules.md`, `skills/autobench-judge/**`, and the frozen `.autobench/judge_protocol.md` were never modified, without ever interrupting agents mid-turn.

---

## 4. Continuous `V0 → Vt` Evolution Policy

- **Full Judge Traces + External Knowledge (`V1+`)**: `Meta Agent` inspects **both** full Judge results (`judge_report.yaml`, `per_task_scores.json`) **AND** full synthesized-benchmark Judge traces (`workspaces/meta/v<t-1>/traces/judge_traces/`) alongside pipeline logs, queries `AutoBench-Knowledge-Base` + targeted Web Search, revises `.autobench/spec/current/01..05*.md` (supporting `methodology_upgrade`, `architecture_upgrade`, or `engineering_fix`), logs `evolution_diff.yaml`, and spawns clean parallel pipeline workers. Set `enable_external_kb: false` for controlled no-KB ablation forks.
- **No Rigid Threshold Rollback (Plan A)**: Real benchmark evolution is non-monotonic; Super Agent records every round's full curve in `autobench_scoreboard.yaml`. Meta may optionally declare `base_version: v<k>` (restored cleanly via `workspace-lifecycle.mjs restore-spec`), while Super restores the last runnable snapshot **only on hard crashes** (`status: "benchmark_invalid"`, `task_count == 0`, or an integrity violation).

---

## 5. Repository Structure & Contracts

```text
penguin-harness-autobench/
├── package.json & tsconfig.json             # @penguinharness/autobench v0.4.0
├── src/index.ts & ifaces.json               # 1 card, 4 Skills (zero hardcoded hooks or pipeline scripts!)
├── icon.svg & LICENSE & README.md
├── docs/assets/                             # Architecture, Pipeline & Judge/Docker Isolation SVGs
├── skills/
│   ├── autobench-super/                     # Super Agent orchestrator + contracts + Docker/Harbor state machine
│   │   ├── SKILL.md
│   │   ├── references/{contracts.md, state-machine.md}
│   │   └── scripts/workspace-lifecycle.mjs  # Versioned dirs, Docker mount blueprints, snapshots & SHA-256 check
│   ├── autobench-pipeline/                  # Pure Markdown Harbor synthesis building blocks (zero hardcoded scripts!)
│   │   ├── SKILL.md
│   │   └── references/{00-global-rules, 01-preprocess, 02-design-env,
│   │                   03-write-instruction, 04-rubric-verifier, 05-review-calibrate}.md
│   ├── autobench-judge/                     # Pure text-rule Judge (Judging Charter + Auto Research Domain Protocol)
│   │   ├── SKILL.md
│   │   └── references/{judging-charter, domain-research, adr-audit}.md
│   └── autobench-meta/                      # Meta Agent + KB query protocol + evolution policy
│       ├── SKILL.md
│       └── references/{kb-query-protocol.md, evolution-policy.md}
└── test/
    └── plugin.test.mjs                      # Automated unit, contract & SHA-256 integrity tests
```

Three explicit subsystem contracts are documented in [`skills/autobench-super/references/contracts.md`](skills/autobench-super/references/contracts.md):
- **Contract A**: Free-form user inputs → auto-generated `.autobench/workspaces/super/run_config.yaml` (Docker/Harbor isolation config, connected model discovery, Harbor + custom `dev_eval_cmd` RSI switches).
- **Contract B**: `AutoBench-Knowledge-Base` structured query & index-grep fallback protocol.
- **Contract C**: Canonical Harbor 1.0 task layout, `published_benchmark/` bundle, full synthesized-benchmark `public_traces/` export to Meta, and Judging Charter `judge_report.yaml`.

---

## 6. Quick Start & Local Verification

### Start in PenguinHarness
Enable `@penguinharness/autobench` and freely give Super Agent whatever inputs you have (local trace archives, Hugging Face Daily Papers / URLs, existing benchmarks, code repos, or prompts):

```text
Use the `autobench-super` Skill. Inspect the free-form inputs I provide and check which models are actually connected in PenguinHarness (pausing to ask me only if fewer than 3 graded models are available), propose a flexible, parallel-capable V0 Harbor benchmark synthesis & Docker/Harbor-isolated Judge evaluation plan, and wait for my go-ahead before launching.
```

### Run Local Unit & Integrity Tests (Zero External Dependencies)

```bash
node --test test/plugin.test.mjs
```

Expected output (**6/6 passing**):

```text
✔ 1. Plugin manifest (v0.4.0, zero hooks, zero pipeline/judge hardcoded scripts), ifaces.json SHA-256, and all 4 SKILL.md frontmatters are valid
✔ 2. Workspace lifecycle separates Meta Design (:rw spec) from Clean Pipeline Execution (:ro spec) across V0 and V1+
✔ 3. Post-round SHA-256 verify-integrity locks 00-global-rules, Judging Charter, and frozen judge_protocol.md while allowing 01..05 edits
✔ 4. Judging Charter & Domain Research text rules encode all core dimensions, weights, slot caps, Multi-Agent review, and sampling
✔ 5. Skills and references contain zero stale hardcoded guard-hook, pipeline gatekeeper, or legacy score-report references
✔ 6. Natural numeric round sorting orders v2 before v10
ℹ tests 6 · pass 6 · fail 0
```
