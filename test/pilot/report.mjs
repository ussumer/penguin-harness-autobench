// The local answer key and audit report are intentionally excluded from git.
const methods = {
  snapshot: "论文前五名快照", counts: "公开计数或分值估计", ble: "BLE 外部审查",
  subset: "全审后选取的洁净子集", solver: "独立求解", control: "双容器协议复现",
  restricted: "限定样本或近似比例", scope: "用途分析", external: "外部裁决或披露",
  incomplete: "未完成独立语义审查", missing: "无独立观测",
};
const fmt = n => n.toFixed(6);
const pct = n => (100 * n).toFixed(2) + "%";
const bounds = pair => "[" + pair.map(fmt).join(", ") + "]";
const cell = text => String(text).replaceAll("|", "\\|").replace(/[\r\n]+/g, " ");
const hits = row => row.matched + "/" + row.rows;
const mark = row => row.match === null ? "未验证" : row.match ? "一致" : "**不同**";

function evidence(row) {
  if (row.method === "missing") return "仅按证据不足暂判 D，排除在验证分母外";
  let note;
  if (row.method === "snapshot") {
    note = "N=" + row.N + "，前一/前五 " + row.top1 + "% / " + row.top5 + "%，S=" + fmt(row.saturation);
  } else if (row.method === "control") {
    const t = row.trials[0];
    note = "两次实跑均得 " + t.observed + "，契约值 " + t.expected;
    if (t.recorded_rows) note += "，" + t.recorded_rows + " 行，SR " +
      pct(t.success_percent / 100) + " > CR " + pct(t.completion_percent / 100);
  } else if (row.method === "solver" || row.method === "incomplete") {
    const p = row.probe;
    note = "抽 " + p.m + "/" + row.N + "，" + p.r + "R，" + p.d + "D";
    if (p.unreviewed) note += "，其中 " + p.unreviewed + " 道未独立审查";
    if (row.method === "solver") note += "，全量 " + row.r + "R，" + row.d + "D";
  } else if (row.method === "ble") {
    note = row.r + "R，" + row.d + "D，审 " + row.m + "/" + row.N;
  } else if (row.method === "subset") {
    note = row.N + " 题均取自外部接受集，与全量版相关";
  } else {
    const e = row.evidence;
    if (e.design === "review") note = "Epoch " + e.review;
    else if (e.design === "reported_rate") note = "报告约 " + pct(e.rate) + "，未反推原始计数";
    else if (e.design === "score_cap") note = "全审折算估损约 " + pct(e.rate);
    else if (e.design) note = e.r + "/" + e.m + (e.N ? "，全池 " + e.N : "，限所测模型轨迹");
    else if (row.method === "scope") note = "正常对照 " + e.helpful_targets + "，未执行评分器";
    else note = "仅作者披露";
    if (row.historical) note += "，沿用 v5 抽样假设得 " + row.historical.decision +
      " " + bounds(row.historical.interval) + "。全池保守界";
  }
  if (row.interval) note += (row.historical ? "为 " : "，") + bounds(row.interval);
  return cell(note) + " [来源](" + row.source + ")";
}

export function formatReport({ summary: s, rows, resampled, paired, human, checks, digests }) {
  const lines = [
    "# ADR v5 回归核对", "",
    "严格回归" + (s.passed ? "通过" : "**未通过**") + "。共 " + s.benchmarks + " 个基准、" + s.axes +
      " 条用途判定。先从观测生成预测并计算摘要，再读取 v5 的名称、用途和标签。", "",
    "沿用原稿的统计假设、外部裁决和缺数暂判规则，逐行对照有 " + s.failures.historical.length +
      " 条差异。该数字只检查规则复现，不能衡量独立判断能力。", "",
    "已有数值复算一致 " + hits(s.numeric) + "，包括论文快照、公开计数、折算估计和同源子集。独立求解与评分器实跑一致 " +
      hits(s.executed) + "。BLE 标签重抽一致 " + hits(s.resampled) + "，四模型回放一致 " + hits(s.paired) + "。", "",
    "另有 " + s.missingByAxis.u1 + " 条 u1 和 " + s.missingByAxis.u2 +
      " 条 u2 缺少独立证据。暂判 D 不算验证成功。没有按家族预留并盲化的独立测试集，不估计盲测准确率、FAR 或 FRR。", "",
    "## 需要复核", "",
    ...rows.filter(row => row.match === false).map(row => "- " + cell(row.name) + " " + row.axis +
      " 原判 " + row.expected + "，本次 " + row.predicted + "。" + evidence(row)),
    ...paired.filter(row => !row.match).map(row => "- " + cell(row.name) + " u2 原判 " + row.expected +
      "，四模型回放 " + row.predicted + "。历史快照头部分差 " + pct(row.originalSpread) +
      "，回放分差 " + pct(row.delta_obs) + "。"),
    ...resampled.filter(row => !row.match).map(row => "- " + cell(row.name) + " 抽样判定不同。"),
    ...s.missingDecisive.map(name => "- " + cell(name) + " 缺少原 A/R 所需的独立证据。"), "",
    "## 分组核对", "",
    "| 方法 | 行数 | 与原判一致 |", "|---|---:|---:|",
    ...Object.entries(s.byMethod).map(([id, group]) => "| " + methods[id] + " | " + group.rows +
      " | " + (id === "missing" ? "不计" : group.matched) + " |"), "",
    "## 四模型同题回放", "",
    "各模型在同一批题上取基线，并在固定 12 题上各取另外三次结果。区间使用 2,000 次配对重抽。" +
      "模型组不同于原论文前五名，回放使用已发布答卷或得分。", "",
    "| 基准 | 每模型题数 | 总观测 | 各模型基线得分 | S 的 95% 区间 | 重跑跨度 / 门限 | 原判 → 本次 |",
    "|---|---:|---:|---|---|---|---|",
    ...paired.map(row => "| [" + cell(row.name) + "](" + row.source + ") | " + row.m + " | " + row.trials +
      " | " + Object.entries(row.means).map(([id, mean]) => cell(id) + " " + Math.round(row.m * mean) + "/" + row.m).join("，") +
      " | " + bounds(row.interval) + " | " + pct(row.run_span) + " / " + pct(row.delta_obs / 2) +
      " | " + row.expected + " → " + row.predicted + " " + mark(row) + " |"), "",
    ...paired.filter(row => row.sensitivity).map(({ name, sensitivity: t }) => cell(name) +
      " 中 " + t.timeouts + " 次超时按未通过计。敏感度分析枚举 " + t.evaluated + " 种二元赋值" +
      (t.evaluated ? "，得到 " + t.decisions.A + " A、" + t.decisions.D + " D、" + t.decisions.R +
        " R。最高区间上界 " + fmt(t.largestUpper) : "") + "。"), "",
    "HumanEval 合并判定为 u1=" + human.u1 + "、u2=" + human.u2 + "。独立的版本交叉检查中，原解过原测 " +
      checks.original_to_original + "/164，原解过增强测试 " + checks.original_to_plus + "/164，增强解过原测 " +
      checks.plus_to_original + "/164，增强解过增强测试 " + checks.plus_to_plus +
      "/164。超时、版本差异和检查器错误未算作已证实坏题。", "",
    "## BLE 重抽", "",
    "固定种子 20261212。此处只验证已知题级标注经抽样能否恢复原分类。洁净子集由同一组标签筛出。", "",
    "| 题池 | 抽样 / 全池 | R | D | 损失区间 | 原判 → 重抽 |", "|---|---:|---:|---:|---|---|",
    ...resampled.map(row => "| " + cell(row.name) + " | " + row.m + "/" + row.N + " | " + row.r +
      " | " + row.d + " | " + bounds(row.interval) + " | " + row.expected + " → " + row.predicted + " |"), "",
    "## 逐项记录", "",
    "| 基准 | 用途 | v5 原判 | 按现有证据 | 按原稿口径 | 证据核对 | 方法 | 观测及来源 |", "|---|---|---|---|---|---|---|---|",
    ...rows.map(row => "| " + cell(row.name) + " | " + row.axis + " | " + row.expected + " | " +
      (row.predicted ?? "—") + " | " + row.policy + " | " + mark(row) + " | " + methods[row.method] + " | " + evidence(row) + " |"),
    "", "预测 SHA-256 `" + digests.predictions + "`", "", "原稿 SHA-256 `" + digests.html + "`", "",
  ];
  return lines.join("\n");
}
