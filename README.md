# `@penguinharness/autobench`

**AutoBench** is a PenguinHarness plugin for synthesizing Harbor 1.0 benchmarks and evaluating them with ADR v5. It reports separate decisions for task validity (`u1`) and model discrimination (`u2`), plus an RSI learnability signal. The [Judge evidence contract](skills/autobench-judge/references/adr-v5.md) describes the executable interface.

Instead of hardcoding brittle domain recipes, rigid input enums, bare-bones V0 rough drafts, or restrictive `pre_tool_use` regex hooks, AutoBench enforces clean **OS-level Docker & Harbor container isolation** orchestrated by `Super Agent`: users freely supply whatever inputs they want (agent/harness traces, Hugging Face Daily Papers, existing benchmarks, code repositories, docs, or mixed sources); right from **`V0`**, `Meta Agent` combines our core pipeline process (`00..05*.md`), [`AutoBench-Knowledge-Base`](https://github.com/Prism-Shadow/AutoBench-Knowledge-Base), and live Web / recent benchmark papers to design a **high-standard synthesis pipeline** (including mandatory **Independent Review** and **Real Empirical Docker/Harbor Calibration**) and then **steps back** so clean Pipeline Workers execute end-to-end; in `V1 → Vt`, `Meta Agent` reads **Judge's full results AND full synthesized-benchmark Judge traces** plus KB/Web to upgrade the pipeline further and again steps back for clean execution.

---

## 1. System Architecture & Evolution Loop

AutoBench converges cleanly onto **3 Agent roles** with zero coupling to external evaluation or RSI plugins and zero hardcoded tool-intercept hooks:

| Agent Role | Skill | Lifecycle | Dedicated Workspace | Core Responsibility |
| :--- | :--- | :--- | :--- | :--- |
| **Super Agent** | `autobench-super` | Persistent across `V0 → Vt` | `.autobench/workspaces/super/`<br>`.autobench/archive/` | Pure top-level orchestrator (never builds the synthesis pipeline itself): accepts any free-form user inputs, bootstraps its workspace from scratch, discovers connected models in PenguinHarness, orchestrates **Docker & Harbor container mount isolation**, manages atomic spec snapshots + post-round SHA-256 integrity checks, delivers **full Judge results & full Judge traces** into Meta's workspace, dispatches a brand-new Judge each round, and tracks the continuous `V0 → Vt` curve. |
| **Meta Agent** | `autobench-meta`<br>*(architects `autobench-pipeline`)* | Persistent across `V0 → Vt` | `.autobench/workspaces/meta/v<t>/`<br>`.autobench/workspaces/pipeline/v<t>/` | Pure **Pipeline Architect & Evolution Engine**: in **`V0`**, combines core pipeline stages (`00..05*.md`), user seeds, AutoResearch KB, and web papers to design a **high-standard V0 pipeline** (`.autobench/spec/current/01..05*.md` + orchestration scripts), then **steps back** while clean Pipeline Workers run end-to-end (Meta never hand-edits tasks); in `V1+`, reads **full Judge results + full Judge traces** + KB/Web to upgrade the pipeline Spec and again steps back for clean worker execution. |
| **Fixed Judge** | `autobench-judge` | Fresh instance per round | `.autobench/workspaces/judge/v<t>_<uid>/` | Collects sandbox evidence, runs matched model trials and evaluates RSI under a frozen domain protocol. Publishes the decisions and synthesized-task traces. Private evidence stays inside the Judge workspace. |

> **Workspace & Spec Hygiene**: At project startup (`workspace-lifecycle.mjs init-project`), bundled reference specs are copied into `.autobench/spec/current/` so installed plugin files are never mutated, and baseline SHA-256 hashes of `00-global-rules.md`, `skills/autobench-judge/`, and (after Phase A) `.autobench/judge_protocol.md` are recorded for non-intrusive post-round verification (`verify-integrity`).

---

## 2. Flexible, Parallel-Capable Harbor Synthesis (`autobench-pipeline`)

![Flexible Parallel Harbor Synthesis Pipeline](docs/assets/pipeline-loop.svg)

Rather than locking `V0` into one rigid single-threaded ordering, `autobench-pipeline` defines **5 modular building blocks** with open topology and parallel execution so both `V0` and `V1+` keep a rich search space:

1. **Free-Form User Inputs → Data Cleaning & Task Mining (`01-preprocess.md`)**:
   - Users freely supply any combination of execution traces, harness-development traces, Hugging Face Daily Papers / arXiv links, existing benchmarks, repositories, logs, or prompts — no fixed input enum or hand-written manifest required.
   - Clean/denoise raw inputs, prevent contamination, and optionally use an upstream **Miner Agent** to extract diverse candidate task blueprints into `workspace/clean_seeds.jsonl` (saving the heuristic plan in `workspace/preprocess_plan.md` / `v0_data_heuristics.md`).
2. **1-Task Canary Pilot → Parallel Worker Fan-Out (`02..05*.md`, Zero Hardcoded Pipeline Gatekeepers)**:
   - Meta Agent designs the domain-specific pipeline. Judge evaluates its output using the same frozen protocol across rounds.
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

### ADR v5

Before V0, Super verifies four connected model families and freezes the design, seed, model order, harness settings and RSI policy in `.autobench/judge_protocol.md`. The Judge agent runs the experiments in Harbor. A dependency-free Node runner requests missing observations and computes the following decisions.

| Probe | Measurement | Interpretation |
| --- | --- | --- |
| A · Validity | Audit 30 random tasks, expanding to 60 if inconclusive, capped at the pool size. Check blank and reference submissions, protocol controls and semantic counterexamples. | Doubtful items only increase the upper bound. Accept when the upper bound is below 20% loss, reject when the lower bound reaches 20%, defer otherwise. |
| B · Discrimination | Run one sub-frontier and three frontier models from four families on the same tasks. Repeat up to 12 tasks three times per model. | Accept when the 95% saturation interval lies below 0.30, reject when its lower bound reaches 0.90, defer otherwise. Check rerun noise and significant inversions against the frozen order. |
| C · RSI | When enabled, optimize on the training split and measure paired changes on validation and a separate clean anchor. | A reproducible general protocol failure rejects validity. Count local findings only in the representative audit sample. An early validity rejection skips training. |

Interpret A, D and R independently for each use. An accurate benchmark can have too little spread for model ranking. Read the final `u1`, `u2` and `rsi_signal` together with the intervals and diagnostic flags in `public_traces/judge_report.yaml`.

Existing [two-block v2 projects](skills/autobench-judge/references/judging-charter.md) retain their pinned Judge build, protocol and composite score. Start a separate project for v5 so the original integrity manifest remains verifiable.

The original [architecture overview](docs/assets/architecture.svg) and [isolation diagram](docs/assets/judge-and-isolation.svg) illustrate the earlier evaluation workflow.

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
│   ├── autobench-judge/                     # Executable ADR v5 and legacy v2 references
│   │   ├── SKILL.md
│   │   ├── scripts/                         # Judge CLI, evidence, paired statistics and pilot metrics
│   │   └── references/{adr-v5, judging-charter, domain-research}.md
│   └── autobench-meta/                      # Meta Agent + KB query protocol + evolution policy
│       ├── SKILL.md
│       └── references/{kb-query-protocol.md, evolution-policy.md}
└── test/
    ├── plugin.test.mjs                      # Plugin contracts and workspace integrity
    ├── adr.test.mjs                         # Judge regressions
    └── pilot/                               # Optional benchmark exercises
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
Use the `autobench-super` Skill. Inspect my inputs and the connected models in PenguinHarness. Propose a V0 Harbor synthesis and ADR v5 evaluation plan with four distinct model families. Wait for my go-ahead before launching.
```

### Run the decision engine locally

From a checkout with Node.js, use an evidence journal conforming to the [v5 contract](skills/autobench-judge/references/adr-v5.md).

```bash
node skills/autobench-judge/scripts/judge.mjs path/to/evidence.json
```

A partial journal yields a request for the next observations. Supply the measured results and run again. Keep the journal and requests private. Publish only a completed report and approved traces.

Run the unit and integrity suites with `npm test`. To regenerate `ifaces.json` after editing the plugin card, use Node.js 24 or later, install the development dependencies and run `npm run build`.

The [ADR v5 design and pilot report](docs/adr-v5.md) follows a scoring error from one invoice to a benchmark decision. Run `npm run test:alignment` to compare sampled GraphWalks and AutomationBench decisions with Epoch and BLE. See the [reproduction guide](test/pilot/README.md) for requirements, item disagreements and the two unresolved historical comparisons.
