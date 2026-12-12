#!/usr/bin/env node
/**
 * AutoBench Workspace, Snapshot & Post-Round Integrity Manager (`workspace-lifecycle.mjs`).
 * Pure Node.js built-ins only.
 *
 * Isolation Philosophy (v0.2.0 — Zero Hardcoded Tool-Intercept Hooks):
 *   - Real OS/filesystem isolation is enforced by Super Agent via Docker bind mounts and Harbor
 *     containers (only mount what each agent needs: `:ro` for seeds/history/benchmarks, `:rw` for
 *     current round output; NEVER mount `eval_dev/`, `eval_heldout/`, or prior Judge folders into
 *     Meta/Pipeline containers, and NEVER mount `solution/` or `tests/` into Solver containers!).
 *   - This script manages clean versioned directories, atomic spec snapshots/restores, and
 *     lightweight post-round SHA-256 integrity checks on `00-global-rules.md` and `autobench-judge/`
 *     without ever blocking agents mid-flight.
 *
 * Usage:
 *   node workspace-lifecycle.mjs init-project          <project_root> [bundled_references_dir] [judge_skill_dir]
 *   node workspace-lifecycle.mjs freeze-judge-protocol <project_root> [protocol_path]
 *   node workspace-lifecycle.mjs init-meta-round       <project_root> <round_id>
 *   node workspace-lifecycle.mjs init-versioned        <project_root> <pipeline|meta> <round_id>
 *   node workspace-lifecycle.mjs init-judge            <project_root> <round_id>
 *   node workspace-lifecycle.mjs snapshot-spec         <project_root> <round_id>
 *   node workspace-lifecycle.mjs restore-spec          <project_root> <round_id>
 *   node workspace-lifecycle.mjs verify-integrity      <project_root>
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function validateRoundId(roundId) {
  if (!roundId || !/^(v\d+[a-z0-9_-]*|setup|protocol)$/i.test(roundId)) {
    throw new Error(`Invalid round_id '${roundId}' (expected e.g. v0, v1, v2, setup)`);
  }
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function hashDirectory(dirPath) {
  const hashes = {};
  if (!dirPath || !fs.existsSync(dirPath)) return hashes;
  const walk = (cur) => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (entry.name === ".git" || entry.name === "__pycache__" || entry.name === "node_modules") continue;
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(dirPath, full).split(path.sep).join("/");
        hashes[rel] = sha256File(full);
      }
    }
  };
  walk(dirPath);
  return Object.fromEntries(Object.keys(hashes).sort().map((k) => [k, hashes[k]]));
}

function listPreviousRounds(roleRoot, currentRound) {
  if (!fs.existsSync(roleRoot)) return [];
  return fs
    .readdirSync(roleRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== currentRound && /^v\d+/i.test(d.name))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((name) => path.join(roleRoot, name));
}

function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, filePath);
}

function initProject(projectRoot, bundledSpecDir, judgeSkillDir) {
  const root = path.resolve(projectRoot);
  const superDir = path.join(root, ".autobench", "workspaces", "super");
  const archiveDir = path.join(root, ".autobench", "archive");
  const specCurrent = path.join(root, ".autobench", "spec", "current");

  ensureDir(superDir);
  ensureDir(path.join(archiveDir, "snapshots"));
  ensureDir(path.join(archiveDir, "published"));
  ensureDir(path.join(archiveDir, "traces"));
  ensureDir(path.join(root, ".autobench", "workspaces", "meta"));
  ensureDir(path.join(root, ".autobench", "workspaces", "pipeline"));
  ensureDir(path.join(root, ".autobench", "workspaces", "judge"));
  ensureDir(specCurrent);

  const copiedSpecFiles = [];
  if (bundledSpecDir && fs.existsSync(bundledSpecDir)) {
    for (const entry of fs.readdirSync(bundledSpecDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".md")) {
        const dest = path.join(specCurrent, entry.name);
        if (!fs.existsSync(dest)) {
          fs.copyFileSync(path.join(bundledSpecDir, entry.name), dest);
          copiedSpecFiles.push(entry.name);
        }
      }
    }
  }

  // Record baseline SHA-256 manifest for non-intrusive post-round integrity verification
  const globalRulesPath = path.join(specCurrent, "00-global-rules.md");
  const resolvedJudgeDir = judgeSkillDir ? path.resolve(judgeSkillDir) : null;
  const manifestPath = path.join(root, ".autobench", "integrity_manifest.json");
  const manifest = {
    schema_version: 3,
    created_at: new Date().toISOString(),
    global_rules_path: globalRulesPath,
    global_rules_sha256: fs.existsSync(globalRulesPath) ? sha256File(globalRulesPath) : null,
    judge_skill_dir: resolvedJudgeDir && fs.existsSync(resolvedJudgeDir) ? resolvedJudgeDir : null,
    judge_skill_hashes: resolvedJudgeDir && fs.existsSync(resolvedJudgeDir) ? hashDirectory(resolvedJudgeDir) : {},
    judge_protocol_path: null,
    judge_protocol_sha256: null,
  };
  writeJsonAtomic(manifestPath, manifest);

  // Preserve baseline starter spec snapshot before Meta specializes V0
  const starterSnap = path.join(archiveDir, "snapshots", "spec_starter");
  if (!fs.existsSync(starterSnap) && fs.existsSync(specCurrent)) {
    ensureDir(starterSnap);
    for (const entry of fs.readdirSync(specCurrent, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".md")) {
        fs.copyFileSync(path.join(specCurrent, entry.name), path.join(starterSnap, entry.name));
      }
    }
  }

  return {
    ok: true,
    action: "init-project",
    project_root: root,
    super_workspace: superDir,
    spec_dir: specCurrent,
    starter_snapshot: starterSnap,
    copied_spec_files: copiedSpecFiles,
    integrity_manifest: manifestPath,
  };
}

function initMetaRound(projectRoot, roundId) {
  validateRoundId(roundId);
  const root = path.resolve(projectRoot);
  const metaRoot = path.join(root, ".autobench", "workspaces", "meta");
  const pipeRoot = path.join(root, ".autobench", "workspaces", "pipeline");
  const specCurrent = path.join(root, ".autobench", "spec", "current");
  const metaDir = path.join(metaRoot, roundId);
  const pipeDir = path.join(pipeRoot, roundId);
  const pipeScriptsDir = path.join(pipeDir, "pipeline_scripts");

  ensureDir(path.join(metaDir, "traces"));
  ensureDir(path.join(metaDir, "spec_draft"));
  ensureDir(pipeScriptsDir);
  ensureDir(path.join(pipeDir, "workspace"));
  ensureDir(path.join(pipeDir, "harbor_tasks"));
  ensureDir(path.join(pipeDir, "published_benchmark"));
  ensureDir(path.join(pipeDir, "stage_logs", "review_calibration"));

  const prevMeta = listPreviousRounds(metaRoot, roundId);
  const prevPipe = listPreviousRounds(pipeRoot, roundId);

  // Separate Architect vs. Executor Docker bind-mount blueprints (applies identically to V0 and V1+!):
  // 1) Meta Design phase: mounts spec/current `:rw` (00-global-rules.md protected via SHA-256 verify-integrity)
  //    plus metaDir and pipeline_scripts `:rw` — Meta designs the pipeline then steps back!
  const metaDesignMounts = [
    ...prevMeta.map((p) => `${p}:${p}:ro`),
    ...prevPipe.map((p) => `${p}:${p}:ro`),
    `${specCurrent}:${specCurrent}:rw`,
    `${metaDir}:${metaDir}:rw`,
    `${pipeScriptsDir}:${pipeScriptsDir}:rw`,
  ];

  // 2) Clean Pipeline Execution phase: mounts spec/current `:ro` and ONLY pipeline workspace `:rw`
  //    (Meta workspace is NOT mounted so clean Pipeline Workers run strictly from the designed Spec/scripts!)
  const pipelineRunMounts = [
    ...prevPipe.map((p) => `${p}:${p}:ro`),
    `${specCurrent}:${specCurrent}:ro`,
    `${pipeDir}:${pipeDir}:rw`,
  ];

  return {
    ok: true,
    action: "init-meta-round",
    round_id: roundId,
    meta_workspace: metaDir,
    pipeline_workspace: pipeDir,
    pipeline_scripts_dir: pipeScriptsDir,
    spec_dir: specCurrent,
    readonly_history_dirs: [...prevMeta, ...prevPipe],
    recommended_meta_design_mounts: metaDesignMounts,
    recommended_pipeline_run_mounts: pipelineRunMounts,
    recommended_docker_mounts: metaDesignMounts,
  };
}

function initVersioned(projectRoot, role, roundId) {
  if (!["pipeline", "meta"].includes(role)) {
    throw new Error(`Role must be 'pipeline' or 'meta', got '${role}'`);
  }
  validateRoundId(roundId);

  const root = path.resolve(projectRoot);
  const roleRoot = path.join(root, ".autobench", "workspaces", role);
  const roundDir = path.join(roleRoot, roundId);
  ensureDir(roundDir);
  if (role === "pipeline") {
    ensureDir(path.join(roundDir, "workspace"));
    ensureDir(path.join(roundDir, "harbor_tasks"));
    ensureDir(path.join(roundDir, "published_benchmark"));
    ensureDir(path.join(roundDir, "stage_logs", "review_calibration"));
  } else {
    ensureDir(path.join(roundDir, "traces"));
    ensureDir(path.join(roundDir, "spec_draft"));
  }

  const prevRounds = listPreviousRounds(roleRoot, roundId);
  return {
    ok: true,
    action: "init-versioned",
    role,
    round_id: roundId,
    workspace: roundDir,
    readonly_history_dirs: prevRounds,
  };
}

function initJudge(projectRoot, roundId) {
  validateRoundId(roundId);
  const root = path.resolve(projectRoot);
  const judgeBase = path.join(root, ".autobench", "workspaces", "judge");
  ensureDir(judgeBase);

  const priorFolders = fs
    .readdirSync(judgeBase, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const uid = crypto.randomBytes(4).toString("hex");
  const judgeWs = path.join(judgeBase, `${roundId}_${uid}`);
  const judgeEnv = path.join(judgeWs, "env");
  const judgeLogs = path.join(judgeWs, "logs");
  const judgePrivate = path.join(judgeWs, "judge_private");
  const publicTraces = path.join(judgeWs, "public_traces");
  const manifestPath = path.join(root, ".autobench", "integrity_manifest.json");
  const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : {};
  const published = path.join(root, ".autobench", "workspaces", "pipeline", roundId, "published_benchmark");
  // Linux containers cannot use a Windows drive letter as the target path.
  const target = (source, name) => process.platform === "win32" ? `/autobench/${name}` : source;
  const readOnly = [
    [manifest.judge_skill_dir, "skill"],
    [manifest.judge_protocol_path, "judge_protocol.md"],
    [published, "published_benchmark"],
  ].filter(([source]) => source && fs.existsSync(source));
  ensureDir(judgeEnv);
  ensureDir(judgeLogs);
  ensureDir(judgePrivate);
  ensureDir(publicTraces);

  return {
    ok: true,
    action: "init-judge",
    round_id: roundId,
    judge_workspace: judgeWs,
    judge_env_dir: judgeEnv,
    judge_private_dir: judgePrivate,
    public_traces_dir: publicTraces,
    preserved_prior_judge_folders: priorFolders,
    recommended_docker_mounts: [
      ...readOnly.map(([source, name]) => `${source}:${target(source, name)}:ro`),
      `${judgeWs}:${target(judgeWs, "judge")}:rw`,
    ],
  };
}

function snapshotSpec(projectRoot, roundId) {
  validateRoundId(roundId);
  const root = path.resolve(projectRoot);
  const specCurrent = path.join(root, ".autobench", "spec", "current");
  if (!fs.existsSync(specCurrent)) {
    throw new Error(`Spec directory not found: ${specCurrent}`);
  }
  const snapDir = path.join(root, ".autobench", "archive", "snapshots", `spec_${roundId}`);
  const tmpDir = `${snapDir}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  ensureDir(tmpDir);

  const files = {};
  for (const entry of fs.readdirSync(specCurrent, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".md")) {
      const src = path.join(specCurrent, entry.name);
      const dst = path.join(tmpDir, entry.name);
      fs.copyFileSync(src, dst);
      files[entry.name] = sha256File(dst);
    }
  }
  fs.rmSync(snapDir, { recursive: true, force: true });
  fs.renameSync(tmpDir, snapDir);

  return {
    ok: true,
    action: "snapshot-spec",
    round_id: roundId,
    snapshot_dir: snapDir,
    files,
  };
}

function restoreSpec(projectRoot, roundId) {
  validateRoundId(roundId);
  const root = path.resolve(projectRoot);
  const specCurrent = path.join(root, ".autobench", "spec", "current");
  const snapDir = path.join(root, ".autobench", "archive", "snapshots", `spec_${roundId}`);
  if (!fs.existsSync(snapDir)) {
    throw new Error(`Snapshot not found: ${snapDir}`);
  }
  ensureDir(specCurrent);

  const restored = [];
  for (const entry of fs.readdirSync(snapDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    if (entry.name.toLowerCase() === "00-global-rules.md") continue; // Never overwrite immutable global rules
    fs.copyFileSync(path.join(snapDir, entry.name), path.join(specCurrent, entry.name));
    restored.push(entry.name);
  }
  restored.sort();
  return {
    ok: true,
    action: "restore-spec",
    round_id: roundId,
    restored_files: restored,
    spec_dir: specCurrent,
  };
}

function freezeJudgeProtocol(projectRoot, protocolPath) {
  const root = path.resolve(projectRoot);
  const manifestPath = path.join(root, ".autobench", "integrity_manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Integrity manifest not found: ${manifestPath}`);
  }
  const target = protocolPath ? path.resolve(protocolPath) : path.join(root, ".autobench", "judge_protocol.md");
  if (!fs.existsSync(target)) {
    throw new Error(`Judge protocol file not found: ${target}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.judge_protocol_path = target;
  manifest.judge_protocol_sha256 = sha256File(target);
  manifest.judge_protocol_frozen_at = new Date().toISOString();
  writeJsonAtomic(manifestPath, manifest);
  return {
    ok: true,
    action: "freeze-judge-protocol",
    judge_protocol_path: target,
    judge_protocol_sha256: manifest.judge_protocol_sha256,
    integrity_manifest: manifestPath,
  };
}

function verifyIntegrity(projectRoot) {
  const root = path.resolve(projectRoot);
  const manifestPath = path.join(root, ".autobench", "integrity_manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Integrity manifest not found: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const violations = [];

  if (manifest.global_rules_sha256) {
    if (!fs.existsSync(manifest.global_rules_path)) {
      violations.push({ target: "00-global-rules.md", reason: "deleted" });
    } else {
      const actual = sha256File(manifest.global_rules_path);
      if (actual !== manifest.global_rules_sha256) {
        violations.push({ target: "00-global-rules.md", reason: "modified" });
      }
    }
  }

  if (manifest.judge_skill_dir) {
    const currentHashes = hashDirectory(manifest.judge_skill_dir);
    const expectedHashes = manifest.judge_skill_hashes || {};
    const allKeys = new Set([...Object.keys(expectedHashes), ...Object.keys(currentHashes)]);
    for (const rel of [...allKeys].sort()) {
      if (!(rel in currentHashes)) {
        violations.push({ target: `autobench-judge/${rel}`, reason: "deleted" });
      } else if (!(rel in expectedHashes)) {
        violations.push({ target: `autobench-judge/${rel}`, reason: "added" });
      } else if (currentHashes[rel] !== expectedHashes[rel]) {
        violations.push({ target: `autobench-judge/${rel}`, reason: "modified" });
      }
    }
  }

  if (manifest.judge_protocol_sha256) {
    if (!manifest.judge_protocol_path || !fs.existsSync(manifest.judge_protocol_path)) {
      violations.push({ target: "judge_protocol.md", reason: "deleted" });
    } else if (sha256File(manifest.judge_protocol_path) !== manifest.judge_protocol_sha256) {
      violations.push({ target: "judge_protocol.md", reason: "modified" });
    }
  }

  return {
    ok: violations.length === 0,
    action: "verify-integrity",
    violations,
  };
}

function main() {
  const [cmd, a, b, c] = process.argv.slice(2);
  try {
    let out;
    if (cmd === "init-project" && a) {
      out = initProject(a, b, c);
    } else if (cmd === "freeze-judge-protocol" && a) {
      out = freezeJudgeProtocol(a, b);
    } else if (cmd === "init-meta-round" && a && b) {
      out = initMetaRound(a, b);
    } else if (cmd === "init-versioned" && a && b && c) {
      out = initVersioned(a, b, c);
    } else if (cmd === "init-judge" && a && b) {
      out = initJudge(a, b);
    } else if (cmd === "snapshot-spec" && a && b) {
      out = snapshotSpec(a, b);
    } else if (cmd === "restore-spec" && a && b) {
      out = restoreSpec(a, b);
    } else if (cmd === "verify-integrity" && a) {
      out = verifyIntegrity(a);
    } else {
      console.error(
        "Usage:\n" +
          "  node workspace-lifecycle.mjs init-project          <project_root> [bundled_references_dir] [judge_skill_dir]\n" +
          "  node workspace-lifecycle.mjs freeze-judge-protocol <project_root> [protocol_path]\n" +
          "  node workspace-lifecycle.mjs init-meta-round       <project_root> <round_id>\n" +
          "  node workspace-lifecycle.mjs init-versioned        <project_root> <pipeline|meta> <round_id>\n" +
          "  node workspace-lifecycle.mjs init-judge            <project_root> <round_id>\n" +
          "  node workspace-lifecycle.mjs snapshot-spec         <project_root> <round_id>\n" +
          "  node workspace-lifecycle.mjs restore-spec          <project_root> <round_id>\n" +
          "  node workspace-lifecycle.mjs verify-integrity      <project_root>"
      );
      process.exit(2);
    }
    console.log(JSON.stringify(out, null, 2));
    if (cmd === "verify-integrity" && !out.ok) {
      process.exit(1);
    }
  } catch (err) {
    console.error(JSON.stringify({ ok: false, error: err.message }));
    process.exit(1);
  }
}

main();
