import { Component } from "@prismshadow/penguin-core/plugin";
import type { Plugin } from "@prismshadow/penguin-core/plugin";

/**
 * PenguinHarness AutoBench Plugin declaration.
 * Data-only manifest compiled into `ifaces.json` via `penguin-gen-ifaces`.
 *
 * Control & Isolation Architecture (Zero Hardcoded Tool-Intercept Hooks):
 *   Super Agent (`autobench-super`) is the pure master orchestrator (free-form input intake,
 *   Docker/Harbor container & bind-mount isolation, spec snapshots, post-round SHA-256 integrity
 *   verification, full Judge trace delivery, and scoreboard curve tracking).
 *   It orchestrates:
 *     1. `autobench-meta`     — Pipeline architect & evolution engine: in V0 builds/runs a flexible,
 *                               parallel-capable Harbor synthesis pipeline; in V1+ reads full Judge
 *                               results & traces, queries AutoResearch KB + Web Search, evolves Spec & rebuilds
 *     2. `autobench-pipeline` — Editable Harbor 1.0 synthesis building blocks & validation/sanity scripts
 *     3. `autobench-judge`    — Fresh isolated Judge collecting evidence for the ADR v5 runner
 */
@Component({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "autobench.card",
        title: "AutoBench Pipeline & Judge",
        titleZh: "AutoBench 自进化基准合成与评测套件",
        description:
          "Build Harbor 1.0 benchmarks from traces, repositories or documents. A fresh Judge audits task validity, compares four model families on matched tasks and reports RSI stress results. Meta uses the findings to improve the next pipeline round.",
        descriptionZh:
          "从执行轨迹、代码库或文档生成 Harbor 1.0 基准。每轮独立运行 ADR v5 评审，抽样核验题目有效性，用四个模型家族进行配对评测，并报告 RSI 压测结果。Meta 根据证据改进下一轮合成流程。",
        shortDescription:
          "Harbor synthesis and ADR v5 evaluation of validity, model separation and learnability.",
        shortDescriptionZh:
          "合成 Harbor 基准，用 ADR v5 评估有效性、区分度和可学性。",
        category: "rsi",
        icon: "icon.svg",
        quickStart: {
          prompt:
            "Use the `autobench-super` Skill. Inspect my inputs and connected models. Propose a V0 Harbor synthesis and isolated ADR v5 evaluation plan with one sub-frontier model and three frontier models from four different families. Wait for my go-ahead before launching.",
          promptZh:
            "使用 `autobench-super` Skill。查看我的输入素材和 PenguinHarness 已接入的模型，选取四个不同家族的模型（三个前沿、一个次前沿），提出 V0 Harbor 基准合成与隔离的 ADR v5 评测方案，等我确认后启动。",
          skills: ["autobench-super"],
        },
      },
    ],
    "PluginLibraryModule.skills": [
      {
        id: "autobench.skill.super",
        name: "autobench-super",
        path: "skills/autobench-super",
      },
      {
        id: "autobench.skill.pipeline",
        name: "autobench-pipeline",
        path: "skills/autobench-pipeline",
      },
      {
        id: "autobench.skill.judge",
        name: "autobench-judge",
        path: "skills/autobench-judge",
      },
      {
        id: "autobench.skill.meta",
        name: "autobench-meta",
        path: "skills/autobench-meta",
      },
    ],
  },
})
export class AutoBenchPlugin {}

export default { modules: [AutoBenchPlugin] } satisfies Plugin;
