# Meta Agent Evolution Policy & Anti-Drift Rules

General evolution principles applied across all domains (domain-specific techniques are retrieved live from the external AutoResearch KB and Web Search rather than hardcoded here).

## 1. Attributable-Edit & Open Search-Space Discipline
- Keep each round's edits in `.autobench/spec/current/` (`01..05*.md`) focused and clearly attributable (typically 1–2 files per round; broader multi-file edits are allowed when explicitly justified as an `architecture_upgrade` reshaping pipeline topology, mining, or parallel fan-out).
- Never overwrite global invariants in `.autobench/spec/current/00-global-rules.md` (Harbor 1.0 format compliance, zero leakage, external evolution, workspace hygiene).
- Classify each round's revision in `evolution_diff.yaml`:
  - `edit_type: methodology_upgrade` — backed by concrete evidence in `workspaces/meta/v<t-1>/traces/` (Judge results + Judge traces) AND external KB note(s) or web citation(s) (unless `enable_external_kb: false`).
  - `edit_type: architecture_upgrade` — reshaping pipeline topology, stage ordering, upstream task mining, parallel worker coordination, or feedback routing based on concrete Trace evidence.
  - `edit_type: engineering_fix` — fixing clear broken-build/script/wiring defects backed strictly by concrete failure traces without forcing artificial paper citations.
- **Optional Branching (`base_version`)**: If round `v<t-1>` degraded sharply, you may declare `base_version: v<k>` in `evolution_diff.yaml` to base your revision on an earlier clean snapshot (`archive/snapshots/spec_v<k>.tar.gz`) instead of piling patches on a degraded spec.

## 2. Anti-Format-Drift Rule
Closed-loop benchmark optimizers can accidentally "cheat" difficulty metrics by tightening cosmetic formatting rules (e.g., requiring exact whitespace, exotic wrappers, or undocumented JSON key ordering) instead of deepening real domain reasoning.
- **Forbidden edits**: Adding arbitrary formatting penalties, shrinking timeouts below reasonable solver headroom, or stripping necessary environment documentation.
- **Rewarded edits**: Deepen authentic reasoning, improve seed quality and diversity, correct verified scoring defects and improve environment realism. In v5, use paired separation and rerun noise to guide difficulty changes. Retain any historical difficulty band only for a frozen v2 project.

## 3. Upstream-Fix-Over-Task-Patching Rule
- Never hardcode per-task patches or task-ID exceptions into the Textual Framework Spec.
- Use Judge's full results and full Judge traces (`empirical_solver_traces/`, `agent_review_traces/`, `extension_slot_traces/`, `judge_execution_trace/`) to diagnose **systemic** weaknesses in the synthesis pipeline and fix them upstream in `01..05*.md`.

## 4. Diversity Preservation Rule
- Prevent evolution from collapsing onto one narrow trick or repeatedly cloning tasks from a single seed artifact; maintain genuine capability and scenario diversity across rounds.
