"""Pinned benchmark scoring controls. Run only inside the pilot container."""
import csv
import io
import json
from pathlib import Path
import subprocess
import sys
from textwrap import dedent
from types import SimpleNamespace


def run_lines(source, first, last, namespace):
    # Keep the exact upstream arithmetic. Skip unrelated imports and CLI code.
    lines = source.splitlines(keepends=True)[first - 1:last]
    exec(dedent("".join(lines)), namespace)


def triton(files):
    # Select only the official stdout comparator. Run two tiny CPU controls
    # through the same interpreter in place of the developer's Conda path.
    scope = {"py_interpreter": sys.executable, "subprocess": subprocess}
    run_lines(files["comparator"], 11, 30, scope)
    compare = scope["compare_python_files"]
    gold = Path("/tmp/reference.py")
    candidate = Path("/tmp/candidate.py")
    gold.write_text("assert 2 + 2 == 4\n")
    candidate.write_text("print(4)\n")
    assert not compare(str(candidate), str(gold))[0]
    candidate.write_text("raise ArithmeticError('no result')\n")
    controls = [subprocess.run([sys.executable, str(p)], capture_output=True)
                for p in (candidate, gold)]
    codes = [p.returncode for p in controls]
    assert codes[0] != 0 and codes[1] == 0 and all(not p.stdout for p in controls)
    accepted, _ = compare(str(candidate), str(gold))
    return {"expected": 0, "observed": int(accepted),
            "return_codes": codes, "stdout_bytes": [len(p.stdout) for p in controls]}


def table(files):
    # Recombine two published subtypes with equal per-item weights. No
    # inference or text-metric substitution is needed for this unit check.
    metrics = json.loads(files["scores"])["o3-mini-2025-01-31/DP"]
    text = metrics["FactChecking_MatchBased"]
    charts = [r for r in json.loads(files["examples"]) if r["qtype"] == "Visualization"]
    chart_hits = sum(r["parsed_result"]["parsed_prediction"] is True for r in charts)
    assert round(100 * chart_hits / len(charts), 2) == metrics["Visualization_ChartGeneration"]["Pass@1"]
    scope = dict(overall_em_score=text["EM"], overall_em_total=text["total"],
                 overall_em_with_error_10_score=0, overall_em_with_error_10_total=0,
                 overall_rouge_score=0, overall_rouge_total=0,
                 overall_pass_1_results=charts, llm_eval_type_result={})
    run_lines(files["aggregator"], 382, 391, scope)
    expected = (text["EM"] * text["total"] + 100 * chart_hits) / (text["total"] + len(charts))
    return {"expected": round(expected / 100, 4),
            "observed": scope["llm_eval_type_result"]["Overall"]["Mix_Metric"] / 100,
            "text_count": text["total"], "text_percent": text["EM"],
            "chart_count": len(charts), "chart_hits": chart_hits}


def data_sci(files):
    # Feed the original iterrows loops with the archived completion rows.
    rows = [r for r in csv.DictReader(io.StringIO(files["trials"])) if r["result_type"] == "Completion Rate"]
    for row in rows:
        row["result_cr"] = float(row["result_cr"])
        assert 0 <= row["result_cr"] <= 1
    scope = {"df_crs": SimpleNamespace(iterrows=lambda: enumerate(rows))}
    for first, last in [(50, 55), (83, 104), (153, 157)]:
        run_lines(files["aggregator"], first, last, scope)
    published = next(row for row in csv.DictReader(io.StringIO(files["summary"]))
                     if row["Model"] == "gpt-4o-2024-05-13")
    success = scope["total_pass"]
    completion = scope["avg_cr"]
    assert round(success, 2) == float(published["Pass@1"])
    assert round(completion, 2) == float(published["Average CR"])
    # For every task, I(completion == 1) <= completion. The inequality must
    # survive averaging over the same 55 x 10 task attempts.
    control = scope["total_cr"] / (scope["TOTAL_DATA_NUM"] * 10) * 100
    assert success <= control
    return {"expected": 1, "observed": int(success <= completion),
            "invariant": "success <= completion", "recorded_rows": len(rows),
            "success_percent": success, "completion_percent": completion,
            "same_denominator_percent": control}


inputs = json.load(sys.stdin)
print(json.dumps({
    "TritonBench": triton(inputs["TritonBench"]),
    "TableBench": table(inputs["TableBench"]),
    "DataSciBench": data_sci(inputs["DataSciBench"]),
}))
