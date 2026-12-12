// Produce fresh observations before the local answer key is opened. Reruns
// reuse hash-checked snapshots only, never a previous decision or journal.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fetchGraphs, snapshot } from "./snapshots.mjs";

const human = "https://raw.githubusercontent.com/openai/human-eval/b9453e8f1865df0a0057a1383767caa400acfbcf/";
const bbh = "https://raw.githubusercontent.com/suzgunmirac/BIG-Bench-Hard/9ee07bd481feebf959a6b59d61ea57bdcf30964d/";
const plus = "https://huggingface.co/datasets/evalplus/humanevalplus/resolve/d32357cf319e50e9c8d8dab5ea876c72b0fd321b/";

function run(file) {
  console.log("Running " + file);
  execFileSync(file.endsWith(".py") ? "python" : process.execPath, [join("test/pilot", file)],
    { stdio: ["ignore", "ignore", "inherit"] });
}

execFileSync("python", ["-c", "from hashlib import file_digest; import pyarrow.parquet"]);
execFileSync("docker", ["info", "--format", "{{.OSType}}"]);
snapshot("pilot/human-eval/data/HumanEval.jsonl.gz", human + "data/HumanEval.jsonl.gz",
  "b796127e635a67f93fb35c04f4cb03cf06f38c8072ee7cee8833d7bee06979ef");
snapshot("pilot/bbh/bbh/dyck_languages.json", bbh + "bbh/dyck_languages.json",
  "3f9badedf15c2be1ce53d94fdf016299bb30ba231ef087ab9f51a7ed6d0bdc25");
snapshot("pilot/bbh/bbh/word_sorting.json", bbh + "bbh/word_sorting.json",
  "2a6132d2c99f00d0d2eb1113ac6b4a918bd969d863c48749210d969713db8d43");
snapshot("pilot/heplus/test.jsonl", plus + "test.jsonl",
  "908377f1daf28dcb36846db73a5662b2e05a9907407c2696c89ad9d3b0b04492");
fetchGraphs();

for (const script of ["ble.mjs", "protocol.mjs", "graphwalks.py", "run.mjs", "aime.mjs", "extra-b.mjs", "humaneval.mjs"]) {
  run(script);
}
console.log("Observations ready in .autobench");
