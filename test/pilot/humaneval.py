"""Cross-run the two trusted dataset snapshots under the Docker launcher."""
import contextlib
import gzip
import io
import json
import multiprocessing
import os
import random
import sys
import zipfile


def load_tasks(stream):
    rows = [json.loads(line) for line in stream]
    tasks = {row["task_id"]: row for row in rows}
    assert len(rows) == len(tasks) == 164
    return tasks


def run_case(solution, checker, sender):
    random.seed(20261212)
    namespace = {}
    try:
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            program = solution["prompt"] + solution["canonical_solution"] + "\n" + checker["test"]
            exec(compile(program, solution["task_id"], "exec"), namespace)
            namespace["check"](namespace[solution["entry_point"]])
        sender.send({"status": "passed"})
    except Exception as error:
        result = {"status": type(error).__name__, "message": str(error)[:160]}
        # Retain the index where the published check stopped, without copying
        # the reference implementation or the extended test corpus into logs.
        frame = error.__traceback__
        while frame:
            if frame.tb_frame.f_code.co_name == "check":
                result["line"] = frame.tb_lineno
                index = frame.tb_frame.f_locals.get("i")
                if isinstance(index, int):
                    result["case_index"] = index
            if frame.tb_frame.f_code.co_name == "assertion":
                for key in ("out", "exp"):
                    result[key] = repr(frame.tb_frame.f_locals[key])[:100]
            frame = frame.tb_next
        sender.send(result)
    finally:
        sender.close()


def isolated_trial(solution, checker):
    ctx = multiprocessing.get_context("fork")
    receiver, sender = ctx.Pipe(duplex=False)
    worker = ctx.Process(target=run_case, args=(solution, checker, sender))
    worker.start()
    sender.close()
    worker.join(20)
    if worker.is_alive():
        worker.kill()
        worker.join()
        return {"status": "timeout"}
    if worker.exitcode != 0:
        return {"status": "process_error", "exit": worker.exitcode}
    return receiver.recv()


def main():
    with zipfile.ZipFile("/input/numpy.whl") as wheel:
        wheel.extractall("/tmp/site")
    sys.path.insert(0, "/tmp/site")
    import numpy
    assert numpy.__version__ == "1.26.4"
    with gzip.open("/input/base.gz", "rt", encoding="utf8") as base:
        original = load_tasks(base)
    with open("/input/plus.jsonl", encoding="utf8") as plus:
        extended = load_tasks(plus)
    assert original.keys() == extended.keys()
    data = {"original": original, "plus": extended}
    report = {"python": sys.version, "numpy": numpy.__version__, "pool_size": len(original),
              "prompt_changes": [], "comparisons": {}}
    for task, row in original.items():
        assert row["entry_point"] == extended[task]["entry_point"]
        if row["prompt"] != extended[task]["prompt"]:
            report["prompt_changes"].append(task)
    for implementation, solutions in data.items():
        for suite, checks in data.items():
            key = implementation + "_to_" + suite
            failed = {}
            for task, solution in solutions.items():
                result = isolated_trial(solution, checks[task])
                if result["status"] != "passed":
                    failed[task] = result
                    print(key, task, result["status"], file=sys.stderr)
            report["comparisons"][key] = {"passed": len(solutions) - len(failed), "failures": failed}
            print(key, "passed", len(solutions) - len(failed), "/", len(solutions), file=sys.stderr)
    print(json.dumps(report))


if __name__ == "__main__" and os.path.isfile("/.dockerenv"):
    main()
