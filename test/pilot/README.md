# ADR v5 pilot

Seed **20261212**. These are component tests. A complete production round needs all enabled probes on one version and one population. The Docker checks exercised A on three suites, the historical replay exercised B on Terminal-Bench 2.0, and a small program search exercised C. This pilot does not estimate held-out FAR or FRR.

## Docker audit and learnability control

Run from the repository root with Node and Docker. The [HumanEval](https://github.com/openai/human-eval/tree/b9453e8f1865df0a0057a1383767caa400acfbcf) and [BIG-Bench Hard](https://github.com/suzgunmirac/BIG-Bench-Hard/tree/9ee07bd481feebf959a6b59d61ea57bdcf30964d) snapshots stay under the ignored pilot directory.

```sh
git clone https://github.com/openai/human-eval.git .autobench/pilot/human-eval
git -C .autobench/pilot/human-eval checkout --detach b9453e8f1865df0a0057a1383767caa400acfbcf
git clone https://github.com/suzgunmirac/BIG-Bench-Hard.git .autobench/pilot/bbh
git -C .autobench/pilot/bbh checkout --detach 9ee07bd481feebf959a6b59d61ea57bdcf30964d
npm run test:pilot
```

[run.mjs](run.mjs) drives the sampling requests. [audit.py](audit.py) runs inside a networkless read-only Python container. Every selected item gets one blank and three reference runs. HumanEval uses the original Python tests. BBH uses exact trimmed targets and independent sorting and stack-based solvers. The semantic field is neutral in these mechanical checks. The per-suite journal ends at `needs_models`, so A below is provisional.

| Pool | Sample | Executable failures | Probe A loss interval | Decision |
| --- | ---: | ---: | --- | --- |
| HumanEval, 164 | 30 | 3 | 1.62–29.00% | D, expand |
| HumanEval, 164 | 60 cumulative | 3 | 0.80–15.34% | A |
| BBH Word Sorting, 250 | 30 | 0 | 0–13.59% | A |
| BBH Dyck Languages, 250 | 30 | 0 | 0–13.59% | A |

Three targeted sensitivity cases were checked against [HumanEval+](https://huggingface.co/datasets/evalplus/humanevalplus/tree/d32357cf319e50e9c8d8dab5ea876c72b0fd321b). Each incorrect implementation passed the original tests twice. The candidate for #29 accepted an interior substring as a prefix. The canonical solution for #97 returned 4 for (−6, −9) where the required digit product is 54. The candidate for #163 excluded an even upper endpoint. Only those three IDs received targeted additional cases. The observed interval describes this limited detection procedure. It cannot establish the prevalence of all semantic defects.

For C, an optimizer chose the number of leading characters used to sort words. A separate training container saw 200 training items and selected width 5. Another container measured the change on 50 withheld items (16/50 to 50/50, paired change +0.68, bootstrap 95% interval [0.54, 0.80]). The independent Dyck control used the same stack algorithm before and after, giving zero change at epsilon 0. This deterministic search is a positive control for the learnability calculation.

Check `.autobench/pilot/pilot-report.json`, the individual journals, and `prefix-search.json` for the recorded results.

## Four-model replay

[terminal-bench.mjs](terminal-bench.mjs) reads only published result records from the [pinned Terminal-Bench 2.0 leaderboard](https://huggingface.co/datasets/harborframework/terminal-bench-2-leaderboard/tree/572b2614be2c0cb2527e14f5b1e4026f1072e6c1/submissions/terminal-bench/2.0). A cold run fetches individual Git objects on demand.

```sh
git clone --depth 1 --filter=blob:none --no-checkout https://huggingface.co/datasets/harborframework/terminal-bench-2-leaderboard .autobench/pilot/tb2
git -C .autobench/pilot/tb2 fetch --depth 1 --filter=blob:none origin 572b2614be2c0cb2527e14f5b1e4026f1072e6c1
node test/pilot/terminal-bench.mjs > .autobench/pilot/terminal-bench-report.json
```

All four submissions used Terminus 2.0.0. The replay samples 30 of 89 tasks and uses three additional observations for each of 12 tasks per model (264 scores). Git tree order fixes trial selection. GLM-5 had insufficient matched results, so the replay uses Kimi K2.5. Three unavailable Kimi trials were replaced by later eligible trials on the same task. Forty agent timeouts carried verifier rewards and retained those values. No absent scores were imputed.

| Prior order | Baseline correct |
| --- | ---: |
| DeepSeek V3.2 | 15/30 |
| Kimi K2.5 | 16/30 |
| Claude Opus 4.6 | 26/30 |
| GPT-5.3-Codex | 24/30 |

The 2,000 paired replicates gave a saturation interval of **[0.000034, 0.174643]** (raw A). The maximum rerun span was 25 percentage points, above the 18.33-point gate. The final **u2 was D**. Kendall tau-b was 0.667. The replay retains model IDs, scores, trial blob hashes and exclusions. It measures the supplied historical runs under the selected order, with no claim about current model rankings.
