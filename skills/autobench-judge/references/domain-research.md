# Legacy v2 · Domain Auto-Research & Protocol Instantiation (`judge_protocol.md`)

For new projects use the [ADR v5 workflow](../SKILL.md) and [evidence contract](adr-v5.md). The instructions below govern the two-block v2 protocol.

Because different benchmark domains (SWE / Docker containers, document rubrics, GUI/computer-use, scientific computing, harness engineering, multimodal reasoning, etc.) fail in very different ways, Judge does **not** rely on hardcoded domain scripts. Instead, before Round `V0`, Judge instantiates the immutable **Judging Charter (`judging-charter.md`)** into a concrete **Domain Protocol (`.autobench/judge_protocol.md`)** through **Auto Research + `judge-kb/`**.

---

## 1. How Auto Research Builds `judge_protocol.md` (Once Before `V0`)

1. **Read the Immutable Charter**: Load `references/judging-charter.md` in full. Never weaken, omit, or override any core dimension, baseline weight, or the 30% extension cap.
2. **Consult `judge-kb/` (and Optionally `atlas/`) + Targeted Web Research**:
   - If `kb_endpoint` (`AutoBench-Knowledge-Base`) is available and `enable_external_kb` is not `false`:
     - Search/filter `judge-kb/index/README.md` (and `judge-kb/ranking/README.md`) by the target `domain` and evaluation architecture (e.g., container harness vs. document rubric vs. mock-API vs. closed QA), and read the top 3–5 most relevant `judge-kb/notes/*.md` & `judge-kb/experiences/*.md` files.
     - Optionally query `atlas/` (via `python3 <kb>/atlas/abk/abk.py`) to inspect frontier peer benchmarks, common verifier types, and known evaluation pitfalls in this domain.
   - Supplement with targeted Web Search when the domain involves newly emerging evaluation setups.
3. **Concretize Every Charter Item for This Domain**:
   Write `.autobench/judge_protocol.md` as a concise, unambiguous Markdown specification containing:
   - **Block 1 Execution Plan**:
     - The verified `model_ladder` (`>= 3` connected models with clear capability spread; pause with `status: "needs_models"` if unavailable);
     - How `1.1 Partial Order` and `1.2 Difficulty & Saturation` (on the clean subset) are executed and measured;
     - Any domain-specific Block 1 **Extensible Slots** (1 or multiple) + their weights following the Charter's unified rule (`20%` for 1 slot, `30% / k` for $k \ge 2$, capped at `30%`, e.g., an **RSI Closed-Loop Transfer** slot when a frozen `dev_benchmark_dir` is provided).
   - **Block 2 Multi-Agent Review Plan**:
     - Concrete domain checks for `2.1 Domain Authenticity`, `2.2 Anti-Leakage & Isolation`, and `2.3 Verifier & Reference Solution Validity` (blank=0, reference & equivalent variants=full, no FN & no FP), scored strictly independently with no cross-dimension veto;
     - Any domain-specific Block 2 **Extensible Slots** (1 or multiple) + their weights following the Charter's unified rule (e.g., a **Hack Agent Loophole Probe** for SWE/container tasks and/or an **Adversarial Negative-Sample Check**);
     - **Multi-Agent Sharding Plan**: Number of parallel Reviewer sub-agents and tasks-per-worker batch size so no single context window is overloaded;
     - **Sampling Strategy** (for large datasets): Exhaustive threshold for small benchmarks vs. proportional random sampling (equal sampling rate per subdomain/category, sample size $n$) so the simple mean of reviewed single-task scores directly yields an unbiased benchmark score.
   - **Effective Weight Table**: Explicitly list the final computed weights (Block 1 = 50%, Block 2 = 50%, every core item + active slot summing to 100% within each block) so every subsequent round follows the exact same arithmetic transparently.
4. **Freeze for the Entire Evolution Generation (`V0 → Vt`)**:
   - Once `.autobench/judge_protocol.md` is written, Super Agent locks its SHA-256 hash via `workspace-lifecycle.mjs freeze-judge-protocol <project_root>`.
   - Across `V0 → V1 → ... → Vt`, every fresh Judge instance follows the **exact same frozen `judge_protocol.md`** so round-to-round comparisons stay apples-to-apples.

---

## 2. Operational Execution Principles (Prose Discipline, Zero Rigid Scripts)

All domain protocols instantiated from the Charter should uphold these practical measurement standards:

- **Model Ladder & `@3` Trials**:
  - Require **`>= 3` connected models** spanning a clear capability gradient (any families/providers). If fewer than 3 usable models exist or no clear gradient exists, stop cleanly and report `status: "needs_models"` with `message` and `discovered_models` — never fabricate scores.
  - Default Block 1 empirical runs to **`@3` (`runs_per_task = 3`)** independent Harbor/Docker trials per `(model, task)` unless explicitly overridden in `run_config.yaml`, using unbiased `avg@3` as the primary score alongside `pass@3` and `pass^3`.
- **Highest Thinking Intensity & Natural Completion**:
  - Run all evaluated solver models at their **highest supported thinking/reasoning intensity (extra high or max)** and wait for **natural completion** before injecting `tests/test.sh` — never throttle reasoning effort or impose short wall-clock solver timeouts that confound latency with capability.
  - Keep container concurrency bounded safely to avoid API rate-limit storms; after solving, inspect traces for rate-limit/infra errors (`rate_limited`, `429`, `Too many concurrent requests`, provider auth/network errors) and re-run any corrupted trials cleanly before scoring.
- **Container & External-Benchmark Isolation**:
  - Every Harbor Solver runs inside a fresh Docker container built strictly from `environment/Dockerfile` (zero `solution/` or `tests/` inside the image); `tests/` is injected only after the Solver exits.
  - If an **RSI Transfer** slot is enabled against an external frozen `dev_benchmark_dir` (Harbor or custom evaluator), run a **brand-new isolated RSI Optimizer** that sees ONLY synthesized benchmark artifacts (zero Dev leakage), and compare `dev_baseline` vs. `dev_after_rsi` using the **exact same target solver model, reasoning intensity, and harness** (`V0` `dev_baseline` may be cached across rounds when model/harness are unchanged). Keep all raw external Dev/Held-out files and Dev trajectories strictly inside `<judge_workspace>/judge_private/`.
- **MMSP Three-Bucket Cost Accounting**:
  - Record Judge token usage and USD cost in `<judge_workspace>/public_traces/cost_summary.json` (broken down by Block 1 / Block 2 / Extension Slots and per evaluated model) using Penguin's official **MMSP three-bucket pricing algorithm** (`cache_read`, `cache_write`, `output` [thinking + reply] in USD/M tokens with peak/off-peak catalog rates, e.g., via `penguin cost --by session --json` or summing trace `token_usage` records).
