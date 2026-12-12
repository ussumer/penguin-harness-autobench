# Reproducing the ADR v5 pilot

Start with the [design and results](../../docs/adr-v5.md). The public alignment check needs Node 24, Python 3.11+ with pip and pyarrow, Git, curl and Docker for Linux amd64 containers. Run from the repository root. The first run downloads the published data, Python wheels and container image. Local evidence stays under the ignored `.autobench/` directory.

```sh
npm test
npm run test:alignment
```

The default run tests GraphWalks and the public AutomationBench pool with simulated API tools. No provider account is required. [The measurement process](alignment/measure.mjs) writes predictions before [the comparison](alignment/run.mjs) opens the public reviews. Inspect `.autobench/alignment/{GraphWalks,AutomationBench}.json` for samples, trials and intervals, `comparison.json` for all overlapping IDs and `timing.json` for wall time. The command fails on benchmark disagreements. Item disagreements are reported separately. The optional `-- --zapier` variant replaces those files and uses the direct simulated tools.

The [workflow contrasts](alignment/cases.py) were authored after reading the sampled tasks. They run against the pinned upstream rubric in two independent networkless containers. Unsupported tasks stay in the denominator as unresolved. A new seed requires new review work. Changing the seed without writing more cases does not measure generalization.

## Historical comparisons

The larger study also needs the local v5 presentation. It is excluded from the repository. Preparation takes several minutes, runs third-party benchmark code in isolated containers and downloads several hundred MB of data.

```sh
npm run test:prepare
npm run test:negative -- path/to/autobench_adr_slides_v5.html
npm run test:regression -- path/to/autobench_adr_slides_v5.html
```

The negative control strips notes, reverses the key and flips three labels. Predictions must stay unchanged and all three additional differences must be detected. Strict regression currently exits **1** for Spider 2.0-Snow and the HumanEval model replay. See `.autobench/regression/comparison.md` and `comparison.json`. A missing measurement file is an execution error. Rows without a usable source have null predictions and a separate D policy fallback.

[plateau.py](plateau.py) regenerates the numeric leaderboard fixture. [ble.mjs](ble.mjs) verifies the normalized public annotations and replays sampling. The Epoch and specialist-study JSON files contain manual source transcriptions. Review-only verdicts and selected clean subsets are excluded from independent validation claims.

## Additional controls

The HumanEval sample has three targeted counterexamples and 57 unresolved items. Running the canonical solution against its own tests cannot clear the latter. The resulting validity interval is [0.008, 1] and the decision is D. [humaneval.mjs](humaneval.mjs) cross-checks both versions separately. [extra-b.mjs](extra-b.mjs) grades historical EvalPlus generations and [aime.mjs](aime.mjs) replays MathArena scores. These are archived runs.

The BBH control selects a sorting prefix width on 200 training cases. On 50 withheld cases the score moves from 16 to 50 correct, with unchanged Dyck-language anchor performance. This exercises the learning statistic only.

## Separate Terminal-Bench replay

The following optional 89-task version differs from the 82-task paper snapshot. It is excluded from the regression denominator.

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
