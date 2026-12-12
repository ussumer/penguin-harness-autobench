"""Regenerate plateau.json from Akhtar et al.'s pinned ICML 2026 annotations.

Run python test/pilot/plateau.py [path/to/manual_annotation_data.csv].
Only task counts and the two published percentage scores enter the fixture.
"""
import csv
import hashlib
import io
import json
from pathlib import Path
import sys
from urllib.request import urlopen

URL = ("https://raw.githubusercontent.com/evaleval/benchmark-saturation/"
       "6285e3dda145f575a0ccb3f7f4d70cd429832add/data/manual_annotation_data.csv")
SHA256 = "a0b6b3e8dcb4e3a07690043b623468dfc4f9afeb6f3ea2c6d21def27b5d8d326"

# Short display names keyed by one-based annotation ID, independent of ratings.
NAMES = [
    "MATH-500", "GPQA", "MMLU-Pro", "BBH", "ARC-AGI", "MMLU", "Winogrande",
    "HellaSwag", "GSM8K", "TruthfulQA", "LiveCodeBench", "LiveBench", "LegalBench",
    "AIR-Bench 2024", "SWE-bench (快照)", "RewardBench", "SQuaD v2", "GLUE",
    "SuperGLUE", "AIME 2025", "SimpleQA", "MMMLU", "Global MMLU", "MGSM", "MCLM",
    "SIB-200", "MMLU-Indic", "GSM8k-Indic", "HEAD-QA", "BoolQ", "PIQA", "SocialIQa",
    "OpenBookQA", "RACE", "HumanEval", "MBPP", "DROP", "TriviaQA", "Natural Questions",
    "LAMBADA", "ANLI", "Tydiqa", "CommonsenseQA", "Belebele", "QuAC", "AGI Eval",
    "C-Eval", "MultiPL-E", "Flores-101", "QuALITY", "MMLU-Redux", "Arena-Hard v0.1",
    "HLE (原版)", "IFEval", "Terminal Bench", "Terminal-Bench 2", "τ2-Bench", "FrontierMath",
    "USMLE / MedQA", "FACTS Grounding",
]


def extract(raw):
    raw = raw.replace(b"\r\n", b"\n")
    if hashlib.sha256(raw).hexdigest() != SHA256:
        raise ValueError("Expected the pinned manual_annotation_data.csv")
    for row in csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))):
        if not row["ID"]:
            continue
        i = int(row["ID"])
        yield {
            "id": i, "name": NAMES[i - 1],
            "N": int(row["Quantity of test samples"].replace(",", "")),
            "top1": float(row["top model 1"]), "top5": float(row["top model 5"]),
        }


if __name__ == "__main__":
    raw = Path(sys.argv[1]).read_bytes() if len(sys.argv) > 1 else urlopen(URL, timeout=60).read()
    lines = [json.dumps(row, ensure_ascii=False) for row in extract(raw)]
    Path(__file__).with_suffix(".json").write_text("[\n  " + ",\n  ".join(lines) + "\n]\n", encoding="utf-8")
