// Full, unfiltered cross-check. Run: node test/pilot/humaneval.mjs
// Input snapshots belong in .autobench/pilot/{human-eval,heplus}/.
// Only the three hash-pinned files are mounted into the networkless container.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const output = resolve(".autobench/humaneval");
const wheel = join(output, "numpy-1.26.4-cp312-cp312-manylinux_2_17_x86_64.manylinux2014_x86_64.whl");
mkdirSync(output, { recursive: true });
if (!existsSync(wheel)) {
  execFileSync("python", ["-m", "pip", "download", "numpy==1.26.4", "--dest", output,
    "--only-binary", ":all:", "--no-deps", "--platform", "manylinux2014_x86_64",
    "--python-version", "312", "--abi", "cp312", "--implementation", "cp",
    "--index-url", "https://pypi.org/simple", "--disable-pip-version-check"]);
}

const inputs = [
  ["base.gz", ".autobench/pilot/human-eval/data/HumanEval.jsonl.gz",
    "b796127e635a67f93fb35c04f4cb03cf06f38c8072ee7cee8833d7bee06979ef"],
  ["plus.jsonl", ".autobench/pilot/heplus/test.jsonl",
    "908377f1daf28dcb36846db73a5662b2e05a9907407c2696c89ad9d3b0b04492"],
  ["numpy.whl", wheel, "675d61ffbfa78604709862923189bad94014bef562cc35cf61d3a07bba02a7ed"],
];
const mounts = inputs.flatMap(([name, path, sha]) => {
  assert.equal(createHash("sha256").update(readFileSync(path)).digest("hex"), sha, name);
  return ["--mount", "type=bind,source=" + resolve(path) + ",target=/input/" + name + ",readonly"];
});
const code = readFileSync(new URL("humaneval.py", import.meta.url), "utf8");
const result = execFileSync("docker", [
  "run", "--rm", "--network", "none", "--platform", "linux/amd64", "--read-only",
  "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "65534:65534",
  "--memory", "768m", "--cpus", "2", "--pids-limit", "32", "--env", "OPENBLAS_NUM_THREADS=1",
  "--tmpfs", "/tmp:rw,exec,nosuid,size=192m", ...mounts,
  "python@sha256:78387bc3881b8273120a12ebe6c1ab22b018ccc2c9adf565ae1ac9b536e184ea",
  "python", "-I", "-B", "-c", code,
], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 900000 });

const report = JSON.parse(result);
report.sha256 = Object.fromEntries(inputs.map(([name, , sha]) => [name, sha]));
const contents = JSON.stringify(report, null, 2);
writeFileSync(join(output, "crosscheck.json"), contents + "\n");
console.log(contents);
