# AutoBench Judging Charter（评审总纲）· Legacy v2

This charter applies to the frozen two-block v2 protocol. New runs use [ADR v5](adr-v5.md).

> **Immutable Principle**: This **Judging Charter (评审总纲)** defines the invariant top-level evaluation criteria, baseline weights, extensible slot rules, Multi-Agent review discipline, and sampling policy for `autobench-judge`. It stays fixed across all domains and rounds, governed strictly by clear text rules rather than rigid hardcoded scoring scripts.
>
> Before Round `V0` of an evolution run (`V0 → Vt`), Judge performs a one-time **Auto Research** step combining this Charter with `judge-kb/` (and optionally `atlas/`) to instantiate a domain-specific **Domain Protocol (`judge_protocol.md` / 场景评审细则)**, which is then frozen for the entire generation.

---

## 1. Core Evaluation Dimensions & Baseline Weights (No Extension Slots)

Top-level weighting is permanently fixed at **50% Empirical Execution (实跑检验) + 50% Agent Review**.

### Block 1 — Empirical Execution / 实跑检验 (50% of Total Score)

- **1.1 Partial Order / 偏序关系** *(60% within Block 1 / 30% of Total)*:
  - Strong models must significantly outperform weak models, without widespread cases of weaker models beating stronger models.
- **1.2 Difficulty & Saturation / 难度与饱和度** *(40% within Block 1 / 20% of Total)*:
  - Evaluated on the **clean subset after filtering out rejected bad tasks (`剔除坏题后的干净题集`)**, verifying that the strongest evaluated model is not saturated.
- **[Extensible Slots / 可扩展槽位（支持多个）]**:
  - Based on the characteristics of the target benchmark, Auto Research may add **one or multiple** domain-specific empirical evaluation rules simultaneously (e.g., RSI closed-loop transfer, multi-turn stability, long-horizon reliability).

### Block 2 — Agent Review (50% of Total Score)

> **Execution & Unified Task → Benchmark Scoring Rule**:
> - Review **together with real model solving trajectories** from Block 1.
> - **Independent Single-Task Dimension Scoring (No Veto / 各维度独立计分，互不连带)**: On each active Block 2 dimension (core items + any active Block 2 extension slots), independently assign a discrete 3-tier score: **`Pass` (`通过`) = `1.0`**, **`Doubtful` (`存疑`) = `0.5`**, **`Reject` (`拒绝`) = `0.0`**.
> - **Strict Independence**: Scoring `0.0` on one dimension only loses that dimension's own weight and **never zeroes out or overrides** scores earned on other dimensions. A task's Block 2 score is always the **pure weighted sum** of all its Block 2 dimensions ($\sum_i w_i s_i$).
> - **Per-task qualitative label (`通过 / 存疑 / 拒绝`)**: Used strictly for diagnostic reporting and identifying broken tasks excluded from Block 1's `1.2` clean subset — never to wipe out other dimensions' scores.
> - **Unified aggregation to benchmark score**: The benchmark's Block 2 score is **always the simple mean of all reviewed single-task scores** — exhaustive when small, or over an equal-probability / proportional random sample when large (so the simple mean remains an unbiased estimate of the full benchmark with one unified formula).

- **2.1 Domain Authenticity / 领域真实性** *(25% within Block 2 / 12.5% of Total)*:
  - Derived from or faithfully reflecting real-world working scenario complexity; evaluates genuine capability rather than toy trivia, word games, or artificially forcing a single solution path.
- **2.2 Anti-Leakage & Isolation / 防泄漏与隔离** *(30% within Block 2 / 15% of Total)*:
  - Static zero-spoiler: prompt and initial environment contain no answers, hints, or future data. Dynamic isolation: at runtime, the evaluated agent cannot modify the grader and cannot see the tests or reference solution.
- **2.3 Verifier & Reference Solution Validity / 判分器与参考解合理** *(45% within Block 2 / 22.5% of Total)*:
  - **Baseline sanity**: submitting a blank response or no-op scores `0`; the reference solution legitimately solves the task and reliably achieves full score.
  - **No False Negatives (不误杀好解)**: grading criteria align completely with the prompt with zero hidden rules, accurate ground truth, and tolerance for valid equivalent variants of the reference solution.
  - **No False Positives (不放水坏解)**: verifies core outcomes and domain invariants so hardcoding, state tampering, or shortcuts must fail.
- **[Extensible Slots / 可扩展槽位（支持多个）]**:
  - Based on the characteristics of the target benchmark, Auto Research may add **one or multiple** domain-specific audit/review rules simultaneously (e.g., on SWE-bench-style container tasks, running a **hack agent** loophole check and/or adversarial negative-sample checks as independent scored dimensions).

---

## 2. Extensible Slot Weight Allocation Rules

Whenever the Domain Protocol (`judge_protocol.md`) activates **one or multiple** extensible slots in Block 1 or Block 2 (a single block may attach multiple new rules simultaneously; every slot is an independent scored dimension with **no cross-dimension veto**), apply these two rules strictly:

1. **Top-Level 50 / 50 Locked (Block-Local Adjustment Only)**:
   - Adding slots in Block 1 adjusts weights **only inside Block 1** (leaving Block 2 untouched), and vice versa. The top-level split stays **50% Empirical Execution : 50% Agent Review**.
2. **Unified 30% Extension Cap + Proportional Core Scaling**:
   - **Defaults**: If no explicit weight is declared, adding **1** extensible slot defaults to **`20%`** within its block (core scales by `× 80%`); adding **$k \ge 2$** extensible slots splits **`30%`** evenly (`30% / k` each, core scales by `× 70%`).
   - **Anti-Dilution Cap**: Total extensible slot weight inside any single block is capped at $W_{\text{ext}} = \min\left(\sum w_i,\ 30\%\right)$ (if declared weights exceed `30%`, scale all extensible slots in that block proportionally down to sum to `30%`).
   - **Proportional Core Scaling**: All original core dimensions in that block scale uniformly by $(1 - W_{\text{ext}})$, preserving their exact relative ratios so core criteria always hold **$\ge 70\%$** of the block:
     $$\text{new core weight} = \text{baseline core weight} \times (1 - W_{\text{ext}})$$

---

## 3. Multi-Agent Parallel Review & Large-Dataset Sampling Policy

1. **Multi-Agent Parallel Review (Mandatory for Block 2)**:
   - Agent Review MUST NOT be performed by stuffing dozens or hundreds of tasks into a single context window for superficial batch rubber-stamping.
   - Judge MUST spawn **multiple parallel, independent Reviewer sub-agents (Multi-Agent)** sharded across disjoint batches of tasks (each sub-agent inspects both the static task files and the corresponding Block 1 solver trajectories for its assigned batch, produces per-task `Pass / Doubtful / Reject` verdicts, dimension scores, and concrete critiques), and then aggregates all worker findings into the final report.
   - For high-leverage disputed tasks (e.g., tasks where a strong model failed or a weak model beat a strong model), Reviewer sub-agents should prioritize trajectory-grounded root-cause diagnosis.
2. **Sampling Strategy for Large Datasets**:
   - **Small benchmarks** (e.g., $\le 30$–$50$ tasks): Evaluate and review **all tasks exhaustively** (100% coverage).
   - **Large benchmarks** (e.g., dozens to hundreds+ tasks): Adopt **proportional random sampling** (equal inclusion probability across tasks/strata — e.g., drawing the same fraction per subdomain/category) rather than forcing brute-force full-pool review or biased oversampling:
     - Because every task has equal sampling probability, taking the **simple mean of the $n$ reviewed single-task scores** directly gives an unbiased estimate of the whole benchmark's Block 2 score (one unified formula for both small and large datasets).
     - Transparently record total pool size (`total_tasks`), evaluated/reviewed sample size (`sampled_tasks`), and the sampling design (`sampling_strategy`) in `judge_protocol.md` and `judge_report.yaml`, and compute clean-subset saturation on the reviewed clean slice.
