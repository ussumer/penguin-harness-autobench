import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { auditPlan } from "../../../skills/autobench-judge/scripts/evidence.mjs";

export const revision = "4a8e1061254004d9dac807054eed33fad7d1ff14";
const image = "python@sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7";
const directory = resolve(".autobench/alignment");

export function prepareAutomation() {
  const repository = join(directory, "automation");
  const deps = join(directory, "deps");
  mkdirSync(deps, { recursive: true });
  const git = args => execFileSync("git", ["-C", repository, ...args], { maxBuffer: 16 * 1024 * 1024 });
  if (!existsSync(join(repository, ".git"))) {
    execFileSync("git", ["clone", "--no-checkout", "--depth=1", "https://github.com/zapier/AutomationBench.git", repository]);
  }
  if (spawnSync("git", ["-C", repository, "cat-file", "-e", revision + "^{commit}"]).status !== 0) {
    git(["fetch", "--depth=1", "origin", revision]);
  }
  const archive = git(["-c", "core.autocrlf=false", "archive", "--format=zip", revision, "automationbench", "uv.lock"]);
  writeFileSync(join(directory, "automation.zip"), archive);
  const lock = git(["show", revision + ":uv.lock"]).toString("utf8");
  if (readdirSync(deps).length < 5) {
    execFileSync("python", ["-m", "pip", "download", "--disable-pip-version-check", "--only-binary=:all:",
      "--no-deps", "--platform", "manylinux2014_x86_64", "--implementation", "cp", "--python-version", "313",
      "--abi", "cp313", "--index-url", "https://pypi.org/simple", "--dest", deps, "pydantic==2.12.5",
      "pydantic-core==2.41.5", "typing-extensions==4.15.0", "annotated-types==0.7.0", "typing-inspection==0.4.2"]);
  }
  assert.equal(readdirSync(deps).length, 5);
  for (const filename of readdirSync(deps)) {
    const sha = createHash("sha256").update(readFileSync(join(deps, filename))).digest("hex");
    assert.ok(filename.endsWith(".whl") && lock.split("\n").some(line =>
      line.includes(filename) && line.includes("sha256:" + sha)), "Unexpected wheel " + filename);
  }
}

export function execute(request) {
  const runner = readFileSync(new URL("./automation.py", import.meta.url), "utf8");
  const data = execFileSync("docker", [
    "run", "--rm", "-i", "--network", "none", "--read-only", "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges", "--pids-limit", "32", "--memory", "768m",
    "--cpus", "2", "--user", "65534:65534", "--tmpfs", "/tmp:rw,exec,nosuid,size=128m",
    "--mount", "type=bind,source=" + join(directory, "automation.zip") + ",target=/input/source.zip,readonly",
    "--mount", "type=bind,source=" + join(directory, "deps") + ",target=/deps,readonly",
    "--mount", "type=bind,source=" + fileURLToPath(new URL("./cases.py", import.meta.url)) + ",target=/input/cases.py,readonly",
    image, "python", "-I", "-B", "-c", runner,
  ], { input: JSON.stringify(request), maxBuffer: 64 * 1024 * 1024, timeout: 90000,
    encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] });
  return JSON.parse(data);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  prepareAutomation();
  const pool = execute({ mode: "manifest" });
  const ids = auditPlan(pool, 20261212).samples[0];
  const rows = execute({ mode: "inspect", ids });
  writeFileSync(join(directory, "selected.json"), JSON.stringify(rows));
  console.log(ids);
}
