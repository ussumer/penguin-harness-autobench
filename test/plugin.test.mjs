import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WS_SCRIPT = path.join(ROOT, "skills/autobench-super/scripts/workspace-lifecycle.mjs");
const CHARTER_PATH = path.join(ROOT, "skills/autobench-judge/references/judging-charter.md");
const DOMAIN_RESEARCH_PATH = path.join(ROOT, "skills/autobench-judge/references/domain-research.md");

function parseFrontmatter(filePath) {
  const txt = fs.readFileSync(filePath, "utf8");
  const match = txt.replaceAll("\r\n", "\n").match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, `Missing YAML frontmatter in ${filePath}`);
  const kv = {};
  for (const line of match[1].split("\n")) {
    const idx = line.indexOf(":");
    if (idx > 0) {
      kv[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }
  return kv;
}

test("1. Plugin manifest, bundled ADR runner, ifaces.json SHA-256 and skill frontmatters are valid", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const ifaces = JSON.parse(fs.readFileSync(path.join(ROOT, "ifaces.json"), "utf8"));
  assert.equal(pkg.version, "0.4.0");
  assert.ok(pkg.files.includes("docs"), "package.json files must include docs/ for README SVGs");
  assert.ok(!pkg.files.includes("hooks"), "package.json files must not include removed hooks/");
  assert.equal(fs.existsSync(path.join(ROOT, "hooks")), false, "hooks/ directory must be removed");
  assert.equal(
    fs.existsSync(path.join(ROOT, "skills/autobench-pipeline/scripts")),
    false,
    "skills/autobench-pipeline/scripts/ must be removed (zero hardcoded pipeline gatekeeper scripts)"
  );
  assert.ok(fs.existsSync(path.join(ROOT, "skills/autobench-judge/scripts/judge.mjs")));
  assert.ok(pkg.files.includes("skills"));

  // Verify genuine penguin-gen-ifaces table format + SHA-256 hash integrity
  const { hash, ...body } = ifaces;
  assert.match(hash, /^[0-9a-f]{64}$/, "ifaces.json must carry a 64-hex SHA-256 hash");
  const expectedHash = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
  assert.equal(hash, expectedHash, "ifaces.json SHA-256 hash must match body");
  assert.ok(ifaces.ifaces[`${pkg.name}#AutoBenchPlugin`], "Missing AutoBenchPlugin interface entry");
  assert.deepEqual(ifaces.plugin.modules, ["AutoBenchPlugin"]);

  const contributes = ifaces.modules.AutoBenchPlugin.contributes;
  assert.equal(contributes["PluginLibraryModule.hooks"], undefined, "No hardcoded pre_tool_use hook should be registered");
  const card = contributes["PluginLibraryModule.cards"][0];
  assert.ok(card.title && card.titleZh && card.descriptionZh, "Card must carry localized metadata");

  const skills = contributes["PluginLibraryModule.skills"];
  assert.equal(skills.length, 4);

  const seenNames = new Set();
  for (const s of skills) {
    const skillMd = path.join(ROOT, s.path, "SKILL.md");
    assert.ok(fs.existsSync(skillMd), `Missing ${skillMd}`);
    const fm = parseFrontmatter(skillMd);
    assert.equal(fm.name, s.name, `Frontmatter name mismatch in ${skillMd}`);
    assert.ok(!seenNames.has(fm.name), `Duplicate skill name ${fm.name}`);
    seenNames.add(fm.name);
    assert.ok(fm.description && !fm.description.includes("\n"), `Description must be single line in ${skillMd}`);
    assert.match(fm.version, /^\d{4}\.\d{2}\.\d{2}\.\d+$/, `Invalid dated version in ${skillMd}`);
  }
});

test("2. Workspace lifecycle separates Meta Design (:rw spec) from Clean Pipeline Execution (:ro spec) across V0 and V1+", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "autobench-ws-"));
  const bundledSpec = path.join(ROOT, "skills/autobench-pipeline/references");
  const judgeSkillDir = path.join(ROOT, "skills/autobench-judge");

  const initRes = JSON.parse(
    execFileSync("node", [WS_SCRIPT, "init-project", tmp, bundledSpec, judgeSkillDir], { encoding: "utf8" })
  );
  assert.equal(initRes.ok, true);
  assert.ok(fs.existsSync(initRes.integrity_manifest));
  assert.ok(fs.existsSync(initRes.starter_snapshot));
  assert.ok(fs.existsSync(path.join(initRes.spec_dir, "00-global-rules.md")));
  assert.ok(fs.existsSync(path.join(initRes.spec_dir, "01-preprocess.md")));

  const m0 = JSON.parse(execFileSync("node", [WS_SCRIPT, "init-meta-round", tmp, "v0"], { encoding: "utf8" }));
  const normalized = (mounts) => mounts.map(mount => mount.replaceAll("\\", "/"));
  assert.ok(normalized(m0.recommended_meta_design_mounts).some((m) => m.endsWith(":rw") && m.includes("/spec/current")));
  assert.ok(normalized(m0.recommended_pipeline_run_mounts).some((m) => m.endsWith(":ro") && m.includes("/spec/current")));
  assert.ok(!normalized(m0.recommended_pipeline_run_mounts).some((m) => m.includes("/workspaces/meta/")));
  assert.ok(fs.existsSync(m0.pipeline_scripts_dir));
  assert.ok(fs.existsSync(path.join(m0.pipeline_workspace, "stage_logs/review_calibration")));

  const snap0 = JSON.parse(execFileSync("node", [WS_SCRIPT, "snapshot-spec", tmp, "v0"], { encoding: "utf8" }));
  assert.equal(snap0.ok, true);
  assert.ok(snap0.files["01-preprocess.md"]);

  // Simulate Meta evolving 01-preprocess.md in v1, then restoring v0 cleanly (without touching 00-global-rules.md!)
  const p01 = path.join(initRes.spec_dir, "01-preprocess.md");
  const orig01 = fs.readFileSync(p01, "utf8");
  fs.writeFileSync(p01, orig01 + "\n# V1 evolution edit\n", "utf8");

  const m1 = JSON.parse(execFileSync("node", [WS_SCRIPT, "init-meta-round", tmp, "v1"], { encoding: "utf8" }));
  assert.equal(m1.readonly_history_dirs.length, 2);
  assert.ok(normalized(m1.recommended_meta_design_mounts).some((m) => m.endsWith(":rw") && m.includes("/spec/current")));
  assert.ok(normalized(m1.recommended_pipeline_run_mounts).some((m) => m.endsWith(":ro") && m.includes("/spec/current")));
  assert.ok(normalized(m1.recommended_meta_design_mounts).some((m) => m.endsWith(":ro") && m.includes("/pipeline/v0")));

  const restored = JSON.parse(execFileSync("node", [WS_SCRIPT, "restore-spec", tmp, "v0"], { encoding: "utf8" }));
  assert.equal(restored.ok, true);
  assert.ok(restored.restored_files.includes("01-preprocess.md"));
  assert.ok(!restored.restored_files.includes("00-global-rules.md"));
  assert.equal(fs.readFileSync(p01, "utf8"), orig01);

  // Fresh unique Judge folder per round (plus setup), preserving prior folders on disk
  const jSetup = JSON.parse(execFileSync("node", [WS_SCRIPT, "init-judge", tmp, "setup"], { encoding: "utf8" }));
  const j0 = JSON.parse(execFileSync("node", [WS_SCRIPT, "init-judge", tmp, "v0"], { encoding: "utf8" }));
  const j1 = JSON.parse(execFileSync("node", [WS_SCRIPT, "init-judge", tmp, "v1"], { encoding: "utf8" }));
  assert.notEqual(jSetup.judge_workspace, j0.judge_workspace);
  assert.notEqual(j0.judge_workspace, j1.judge_workspace);
  assert.ok(j1.preserved_prior_judge_folders.includes(path.basename(j0.judge_workspace)));
  assert.ok(fs.existsSync(j0.public_traces_dir) && fs.existsSync(j0.judge_private_dir));
  assert.ok(j0.recommended_docker_mounts.some(m => m.startsWith(judgeSkillDir + ":") && m.endsWith(":ro")));
  assert.ok(j0.recommended_docker_mounts.some(m => m.includes("published_benchmark") && m.endsWith(":ro")));
  assert.equal(j0.recommended_docker_mounts.filter(m => m.endsWith(":rw")).length, 1);
  assert.ok(j1.recommended_docker_mounts.every(m => !m.includes(j0.judge_workspace)));

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("3. Post-round SHA-256 verify-integrity locks 00-global-rules, Judging Charter, and frozen judge_protocol.md while allowing 01..05 edits", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "autobench-int-"));
  const bundledSpec = path.join(ROOT, "skills/autobench-pipeline/references");
  const mockJudgeDir = path.join(tmp, "mock_judge_skill");
  fs.cpSync(path.join(ROOT, "skills/autobench-judge"), mockJudgeDir, { recursive: true });

  const initRes = JSON.parse(
    execFileSync("node", [WS_SCRIPT, "init-project", tmp, bundledSpec, mockJudgeDir], { encoding: "utf8" })
  );

  // Phase A creates .autobench/judge_protocol.md and Super freezes it
  const protocolPath = path.join(tmp, ".autobench", "judge_protocol.md");
  fs.writeFileSync(protocolPath, "# Frozen Domain Protocol\n- hack_agent extension slot (20%)\n", "utf8");
  const freezeRes = JSON.parse(execFileSync("node", [WS_SCRIPT, "freeze-judge-protocol", tmp], { encoding: "utf8" }));
  assert.equal(freezeRes.ok, true);
  assert.match(freezeRes.judge_protocol_sha256, /^[0-9a-f]{64}$/);
  const judge = JSON.parse(execFileSync("node", [WS_SCRIPT, "init-judge", tmp, "v0"], { encoding: "utf8" }));
  assert.ok(judge.recommended_docker_mounts.some(m => m.startsWith(protocolPath + ":") && m.endsWith(":ro")));

  // Legitimate edit to 01-preprocess.md passes verify-integrity cleanly
  fs.appendFileSync(path.join(initRes.spec_dir, "01-preprocess.md"), "\n<!-- meta edit -->\n");
  const cleanCheck = JSON.parse(execFileSync("node", [WS_SCRIPT, "verify-integrity", tmp], { encoding: "utf8" }));
  assert.equal(cleanCheck.ok, true);
  assert.deepEqual(cleanCheck.violations, []);

  // Tampering with 00-global-rules.md, Judging Charter, AND frozen judge_protocol.md is caught
  fs.appendFileSync(path.join(initRes.spec_dir, "00-global-rules.md"), "\n# tamper\n");
  fs.appendFileSync(path.join(mockJudgeDir, "references", "judging-charter.md"), "\n# tamper\n");
  fs.appendFileSync(protocolPath, "\n# tamper\n");
  let errOut = null;
  try {
    execFileSync("node", [WS_SCRIPT, "verify-integrity", tmp], { encoding: "utf8" });
  } catch (e) {
    errOut = JSON.parse(e.stdout);
  }
  assert.ok(errOut, "verify-integrity must exit non-zero on tampering");
  assert.equal(errOut.ok, false);
  assert.ok(errOut.violations.some((v) => v.target === "00-global-rules.md" && v.reason === "modified"));
  assert.ok(
    errOut.violations.some((v) => v.target === "autobench-judge/references/judging-charter.md" && v.reason === "modified")
  );
  assert.ok(errOut.violations.some((v) => v.target === "judge_protocol.md" && v.reason === "modified"));

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("4. Judging Charter & Domain Research text rules encode all core dimensions, weights, slot caps, Multi-Agent review, and sampling", () => {
  assert.ok(fs.existsSync(CHARTER_PATH), "Missing judging-charter.md");
  assert.ok(fs.existsSync(DOMAIN_RESEARCH_PATH), "Missing domain-research.md");

  const charter = fs.readFileSync(CHARTER_PATH, "utf8");
  for (const required of [
    "评审总纲",
    "50%",
    "1.1",
    "60%",
    "1.2",
    "40%",
    "2.1",
    "25%",
    "2.2",
    "30%",
    "2.3",
    "45%",
    "No Veto",
    "20%",
    "30%",
    "Multi-Agent",
    "proportional random sampling",
    "simple mean",
    "hack agent",
  ]) {
    assert.ok(charter.includes(required), `judging-charter.md must explicitly define '${required}'`);
  }
  assert.doesNotMatch(
    charter,
    /Hard Veto|硬红线|一票否决|Gate Slot|门禁型/,
    "judging-charter.md must not include cross-dimension hard veto or gate-slot veto rules"
  );

  const domainResearch = fs.readFileSync(DOMAIN_RESEARCH_PATH, "utf8");
  for (const required of ["Auto Research", "judge-kb/", "judge_protocol.md", "freeze-judge-protocol", "MMSP"]) {
    assert.ok(domainResearch.includes(required), `domain-research.md must cover '${required}'`);
  }
});

test("5. Skills and references contain zero stale hardcoded guard-hook, pipeline gatekeeper, or legacy score-report references", () => {
  const skillsRoot = path.join(ROOT, "skills");
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && /\.(md|mjs)$/.test(entry.name)) {
        const txt = fs.readFileSync(full, "utf8");
        assert.doesNotMatch(
          txt,
          /guard-isolation\.mjs|guard_state\.json|\bset-role\b|\bset-snapshot\b|validate-harbor\.mjs|check-sanity\.mjs|--require-calibration|score-report\.mjs|judge_raw_inputs\.json|rubric-audit\.md|partial-order\.md|rsi-transfer\.md/,
          `Stale hardcoded guard, pipeline gatekeeper, or removed Judge script reference in ${full}`
        );
      }
    }
  };
  walk(skillsRoot);
});

test("6. Natural numeric round sorting orders v2 before v10", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "autobench-sort-"));
  for (const r of ["v0", "v1", "v2", "v9", "v10"]) {
    execFileSync("node", [WS_SCRIPT, "init-versioned", tmp, "pipeline", r], { encoding: "utf8" });
  }
  const v11 = JSON.parse(execFileSync("node", [WS_SCRIPT, "init-versioned", tmp, "pipeline", "v11"], { encoding: "utf8" }));
  const names = v11.readonly_history_dirs.map((p) => path.basename(p));
  assert.deepEqual(names, ["v0", "v1", "v2", "v9", "v10"]);
  fs.rmSync(tmp, { recursive: true, force: true });
});
