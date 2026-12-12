# AutoBench System Interface Contracts

These three contracts define clean subsystem boundaries across the AutoBench stack:
- **Pipeline & Judge**: `@penguinharness/autobench` (isolated via Docker & Harbor containers, zero hardcoded tool hooks)
- **AutoResearch KB**: `AutoBench-Knowledge-Base` retrieval interface
- **Free-Form User Seed Inputs**: Any traces, papers, repos, benchmarks, docs, or prompts supplied by the user

---

## Contract A — Free-Form User Inputs → Auto-Generated `run_config.yaml`

Users may freely supply **any** seed material in any combination or format at runtime — e.g., agent/coding/harness development traces, existing benchmarks, Hugging Face Daily Papers or arXiv URLs, code repositories, spreadsheets, logs, documents, or plain natural-language instructions — without conforming to rigid categories or hand-writing a manifest.

On startup, `Super Agent` records whatever the user provided into `.autobench/workspaces/super/run_config.yaml`:

```yaml
schema_version: 1
domain: "<free-text domain label inferred from user goal>"
task_goal: "<concise summary of what benchmark capability the user wants to evaluate>"
dataset_name: "<short run slug>"
seed_inputs:                          # completely open list: local files, archives, dirs, URLs, papers, benchmarks, etc.
  - "<any user-supplied path, archive, repo, benchmark dir, or URL>"
seed_notes: "<optional free-form user guidance or context>"
cutoff_date: "2026-12-01"             # temporal boundary against future leakage
round_limit: 3                        # V0 -> V1 -> V2 -> V3
kb_endpoint: ./AutoBench-Knowledge-Base  # local checkout path or MCP/CLI adapter (optional)
enable_external_kb: true              # set false for controlled no-KB ablation forks
calibration_model: "<strong/mid calibration model>"  # or calibration_models: [...] — overlap with Judge ladder is allowed!
calibration_models:                                  # real solver model(s) executed inside Docker/Harbor during Stage 05 calibration
  - "<mid-model>"
  - "<frontier-model>"
isolation:
  mode: docker_harbor                 # OS-level Docker bind-mount + Harbor container isolation (zero pre_tool_use hook)
  heldout_dir: ./eval_heldout         # optional; NEVER mounted into Meta/Pipeline/Judge containers
evaluation:
  protocol_version: 5
  seed: 20261212                      # fixed before sampling
  design: adaptive                    # 30 -> 60, or fixed100
  enable_rsi_transfer: auto           # auto requires a verified u1=A anchor and executor
  epsilon: 0                          # allowed clean-anchor degradation in [0,1]
  dev_benchmark_dir: ./eval_dev/doc2harness  # optional frozen external Dev benchmark (mounted :ro ONLY into Judge!)
  dev_benchmark_format: harbor        # harbor (standard Harbor tasks) | custom (external evaluator such as Doc2Harness)
  dev_eval_cmd: null                  # custom executor receives artifact and output directory, emits per-ID scores in [0,1]
  # Pin actual IDs, versions and reasoning settings before any measurement.
  # Order is prior weak-to-strong. The last three models are frontier models.
  model_ladder:
    - { id: "<sub-frontier>", family: "<family-1>" }
    - { id: "<frontier-1>", family: "<family-2>" }
    - { id: "<frontier-2>", family: "<family-3>" }
    - { id: "<frontier-3>", family: "<family-4>" }
  mode: user                          # user (default: human sampling OFF) | dev_exp (optional sampling ON)
```

Resolve `enable_rsi_transfer` to a Boolean `rsi_enabled` before freezing. If explicitly enabled, record the verified anchor, executor and training policy. V5 requires paired per-item observations for validation and clean-anchor deltas. A custom evaluator must produce matched scores for each ID. The v2 aggregate Dev baseline and three-model minimum apply only to existing two-block protocols.

> **Solver Reasoning Intensity**: Use the pinned highest supported reasoning intensity and natural completion. Collect one baseline score per sample item and three additional runs on the designated rerun subset for each model.

> **Isolation by Mount Boundary**: Pipeline/Meta containers mount ONLY `seed_inputs` (`:ro`), prior rounds/traces (`:ro`), and current round output dirs (`:rw`). Neither `dev_benchmark_dir` nor `heldout_dir` is ever mounted into Meta or Pipeline containers.

---

## Contract B — AutoResearch KB Query Contract

Regardless of the internal representation used by `AutoBench-Knowledge-Base`, Meta Agent interacts with it through a stable query abstraction (when `enable_external_kb: true`):

- **Input**:
  - `domain`: free-text target domain / capability focus
  - `stage`: `preprocess | design-env | write-instruction | rubric-verifier | review-calibrate | judge`
  - `failure_symptoms`: list of standardized tags (e.g., `["high_saturation", "unstable_reruns", "high_fn_rigid_assert", "leakage_or_shortcut", "rsi_no_transfer"]`)
  - `top_k`: default `5`
- **Output (YAML / JSON list of method cards)**:
  ```yaml
  results:
    - work_id: "<kb_entry_id>"
      kb: "<builder-kb | judge-kb>"
      title: "<method card title from external KB>"
      relevance_reason: "<why this external method addresses the trace symptom>"
      actionable_pattern: "..."
      pitfalls: "..."
      source_path: "<builder-kb|judge-kb>/notes/<slug>.md"
  ```
- **Fallback**: If no CLI/MCP adapter is running, Meta Agent filters/greps `builder-kb/index/README.md` and `judge-kb/index/README.md` by tag/keyword (rather than dumping the full index into context) and reads only the top 3–5 matching `notes/<slug>.md` files. If no local KB is available, fall back to live Web Search.

---

## Contract C — Harbor Output, Full Judge Traces & Judge Protocol YAML Contract

### C.1 Canonical Harbor 1.0 Task Directory (Mandatory for ALL Synthesized Tasks)

```text
<round_dir>/harbor_tasks/<task_id>/
├── task.toml                # version = "1.0" + [metadata], [verifier], [agent], [environment]
├── instruction.md           # Clean, concise, leak-free prompt
├── environment/
│   ├── Dockerfile           # Version/digest-pinned image; deterministic deps; no solution/test leakage
│   └── ...                  # Seed assets, DBs, mock APIs (no .git/node_modules fixtures — build in Dockerfile RUN)
├── solution/
│   └── solve.sh             # Executable oracle reference solution
└── tests/
    ├── test.sh              # Runs verifier -> writes /logs/verifier/reward.txt (0..1) or reward.json
    └── test_outputs.py      # Deterministic state/output assertions or calibrated rubric script
```

Canonical `task.toml` skeleton:
```toml
version = "1.0"

[metadata]
author_name = "autobench"
difficulty = "medium"        # easy | medium | hard
verifier_type = "deterministic"  # deterministic | calibrated_rubric
tags = ["custom"]

[verifier]
timeout_sec = 300

[agent]
timeout_sec = 600

[environment]
cpus = 2
memory_mb = 4096
```

### C.2 Self-Contained Benchmark Bundle (`published_benchmark/`)

Assembled cleanly by the synthesis pipeline's own packaging step (no plugin-hardcoded gatekeeper script required):
- Clean copy of runnable Harbor 1.0 tasks under `published_benchmark/harbor_tasks/<task_id>/` (free of debug sidecars / `.git` / `__pycache__` / `node_modules`) consumed directly by `autobench-judge` (zero coupling to external evaluation/RSI plugins);
- Optional pipeline-generated `manifest.json` or `benchmark_config.toml` metadata for browsing/export.

### C.3 Full Judge Trace Export (`<judge_workspace>/public_traces/` → `workspaces/meta/v<t>/traces/judge_traces/`)

To help Meta Agent diagnose weaknesses and craft the strongest possible benchmark, Judge exports **complete evaluation results and full execution traces on our synthesized benchmark** into `<judge_workspace>/public_traces/`:

```text
<judge_workspace>/public_traces/
├── judge_report.yaml              # Final document from the pinned protocol
├── per_task_scores.json           # Matched baseline, reruns, model IDs and per-trial costs
├── cost_summary.json              # Per-probe and per-model MMSP costs
├── empirical_solver_traces/       # Solver trajectories and verifier outputs on synthesized tasks
├── agent_review_traces/           # Task controls, semantic findings and executable evidence
├── extension_slot_traces/         # Synthesized-task stress evidence safe for Meta
└── judge_execution_trace/         # Execution log without private data
```

> **MMSP Cost Accounting Convention (Aligned with Penguin Official Pricing)**: Every round's synthesis (`stage_logs/cost_summary.json`), Judge evaluation (`public_traces/cost_summary.json`), and Super scoreboard (`autobench_scoreboard.yaml`) record token usage and USD cost using Penguin's official **MMSP three-bucket pricing algorithm** (matching `penguin cost` and Penguin's model catalog `/docs/models`):
> - **Three token buckets** (USD per million tokens): `cache_read` (cache-hit input rate), `cache_write` (cache-write rate, or standard input rate for vendors without a separate cache-write fee), and `output` (thinking + reply output rate).
> - **Formula**: `(cache_read * rate_cache_read + cache_write * rate_cache_write + output * rate_output) / 1e6`, applying off-peak rates when the model's MMSP/Penguin catalog entry specifies an off-peak discount window and the request timestamp falls outside peak hours (peak rates otherwise).
> - On PenguinHarness, agents can directly query `penguin cost --by session --json` / `--by model --json` or sum per-request `token_usage` buckets against the Project's MMSP pricing table so per-task solve cost, Judge cost, Synthesis cost, and cost per valid task stay 100% consistent with Penguin's Cost Center.

> **Isolation Boundary**: Keep evidence journals, intermediate requests, split mappings, external tasks, anchor observations and private trajectories under `judge_private/`. Check exported files for private paths, identifiers and embedded content before sharing. The Judge process holds credentials separately from public evidence.

### C.4 Judge Protocol YAML (`judge_report.yaml`)

#### ADR v5 (default)

Read [the ADR v5 evidence contract](../../autobench-judge/references/adr-v5.md) and use the bundled `scripts/judge.mjs` inside the Judge workspace. Input is a private JSON journal. Each request specifies the next measurements. The Judge performs those measurements in Harbor, records evidence and reruns the CLI. Only a completed `ok` result enters the scoreboard. JSON output is a YAML 1.2 document and can be saved directly as `judge_report.yaml`.

| Field | Super and Meta interpretation |
| --- | --- |
| `protocol_version`, `round_id`, `domain`, `task_count`, `seed`, `design` | Identity and sampling context. Preserve the exact frozen protocol alongside the archive. |
| `u1`, `loss_interval`, `system_loss`, `probe_a` | Final validity decision and evidence. A system failure overrides the item interval. |
| `u2`, `probe_b` | Final discrimination decision, paired saturation interval, model order and rerun diagnostics. |
| `rsi_signal`, `probe_c` when available | Training status, validation and anchor changes, and scope of confirmed findings. |

Handle `needs_evidence` inside Judge. Return `needs_models` to Super if the ladder cannot be run. Preserve `benchmark_invalid` and `evaluation_failed` as distinct failure statuses. A completed R is a scientific result and remains in the curve.

#### Frozen v2 only

Preserve the original charter, block weights, trials and report structure for these projects.

```yaml
protocol_version: 2
status: "ok"                         # ok | benchmark_invalid | evaluation_failed | contaminated | needs_models
round_id: "v0"
domain: "harness"
judge_protocol_path: ".autobench/judge_protocol.md"
dataset_coverage:
  total_tasks: 20
  empirical_evaluated_tasks: 20
  reviewed_tasks: 20
  sampling_strategy: "exhaustive"    # exhaustive | proportional_random (equal-rate random sample for unbiased mean)
  review_workers: 4                  # Multi-Agent parallel Reviewer sub-agents used in Block 2

block1_empirical:                    # Fixed top-level weight: 0.50
  weight: 0.50
  effective_weights:
    partial_order: 0.60              # Scaled by (1 - W_ext) when Block 1 extension slots are active
    difficulty_saturation: 0.40
    # extension_slots: { rsi_transfer: 0.20 }   # if active, core scales to 0.48 / 0.32
  runs_per_task: 3
  partial_order:
    score: 0.95
    kendall_tau: 1.0
    tier_spread: 0.40
    item_inversion_rate: 0.05
    scores_by_tier:
      "weak-model": 0.20
      "mid-model": 0.42
      "frontier-model": 0.60
    pass_at_3_by_tier:
      "weak-model": 0.25
      "mid-model": 0.75
      "frontier-model": 0.75
    pass_all_3_by_tier:
      "weak-model": 0.00
      "mid-model": 0.25
      "frontier-model": 0.50
  difficulty_saturation:
    score: 0.85
    clean_task_count: 17             # Evaluated on clean subset after removing Rejected tasks
    strongest_tier: "frontier-model"
    strongest_tier_clean_score: 0.59
    strongest_tier_raw_score: 0.60
    saturated: false
  extension_slots: []                # Optional Block 1 extension slots from judge_protocol.md (<= 30% total)
  block_score: 0.91

block2_agent_review:                 # Fixed top-level weight: 0.50
  weight: 0.50
  effective_weights:
    domain_authenticity: 0.25        # Scaled by (1 - W_ext) when Block 2 extension slots are active
    anti_leakage_isolation: 0.30
    verifier_reference_validity: 0.45
    # extension_slots: { hack_agent_probe: 0.20 }  # if active, core scales to 0.20 / 0.24 / 0.36
  verdicts:
    pass: 17                         # 通过 (qualitative label; does not override weighted dimension scores)
    doubtful: 1                      # 存疑
    reject: 2                        # 拒绝 (flagged bad tasks excluded from Block 1.2 clean subset)
  dimension_means:
    domain_authenticity: 0.90
    anti_leakage_isolation: 0.95
    verifier_reference_validity: 0.86
  extension_slots: []                # Optional Block 2 extension slots (e.g., hack_agent_probe at 0.20; 1 slot = 20%, k>=2 = 30%/k)
  top_issues:
    - { category: "verifier_fn_hidden_rule", count: 2 }
    - { category: "anti_leakage_isolation", count: 1 }
  block_score: 0.897                 # Simple mean of reviewed single-task weighted sums (0.25*0.90 + 0.30*0.95 + 0.45*0.86)

composite_score: 0.904               # 0.50 * block1.block_score + 0.50 * block2.block_score
auto_diagnostics: []                 # e.g. ["strong_model_saturated", "high_reject_rate", "high_item_inversion"]
diagnostic_trace_refs:
  - "public_traces/per_task_scores.json"
  - "public_traces/cost_summary.json"
  - "public_traces/empirical_solver_traces/"
  - "public_traces/agent_review_traces/"
  - "public_traces/extension_slot_traces/"
  - "public_traces/judge_execution_trace/"
```

*(For `status: "needs_models"`, include `message` and `discovered_models: [...]` cleanly in YAML.)*
