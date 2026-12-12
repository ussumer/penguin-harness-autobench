import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";

const graph = "https://huggingface.co/datasets/openai/graphwalks/resolve/be6cc6ecf9b4d495b07d1ff53d2a16598e90fed7/";

export function snapshot(relative, url, sha) {
  const path = join(".autobench", relative);
  mkdirSync(dirname(path), { recursive: true });
  function verify(file) {
    const data = readFileSync(file);
    const bytes = path.endsWith(".json") ? data.toString("utf8").replaceAll("\r\n", "\n") : data;
    assert.equal(createHash("sha256").update(bytes).digest("hex"), sha, "Unexpected snapshot " + path);
  }
  if (existsSync(path)) return verify(path);
  const temp = path + ".part-" + process.pid;
  try {
    execFileSync("curl", ["-fsSL", "--retry", "3", "--retry-all-errors", "--connect-timeout", "20",
      "--max-time", "1200", "-o", temp, url], { stdio: "inherit" });
    verify(temp);
    renameSync(temp, path);
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
  }
}

export function fetchGraphs() {
  snapshot("graphwalks/graphwalks_128k_and_shorter.parquet", graph + "graphwalks_128k_and_shorter.parquet",
    "54036036c91d8e04bb2a5fcd9e36f8e2a852cacece5dfc2b1ee40e3a6182b516");
  snapshot("graphwalks/graphwalks_256k_to_1mil.parquet", graph + "graphwalks_256k_to_1mil.parquet",
    "537879431c72a42e3b500f80efc3047e7facb90390b6063d33679b4320985911");
}
