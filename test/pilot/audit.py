"""Evaluate public data in a networkless, read-only pilot container."""
import json
import sys


def human_eval(task, program):
    # Each trial runs in a fresh namespace.
    namespace = {}
    try:
        exec(program + "\n" + task["test"], namespace)
        namespace["check"](namespace[task["entry_point"]])
    except (AssertionError, TypeError, ValueError, IndexError, AttributeError):
        return 0
    return 1


# Additional cases were checked against HumanEval+ (indices 7, 8 and 26
# respectively). These targeted sensitivity checks are not a blind backtest.
# Each tuple identifies an input, its contract result, and a candidate.
# A body of None selects the original canonical solution.
CONTROLS = {
    "filter_by_prefix": ((["a", "ab", "abc", "ba", "bb", "bc"], "a"), ["a", "ab", "abc"],
                         "return [x for x in strings if prefix in x]"),
    "multiply": ((-6, -9), 54, None),
    "generate_integers": ((5, 6), [6],
                          "return [i for i in range(min(a, b), min(10, max(a, b))) if i % 2 == 0]"),
}


def counterexample(task):
    name = task["entry_point"]
    if name not in CONTROLS:
        return None
    args, expected, body = CONTROLS[name]
    solution = task["canonical_solution"] if body is None else "\n    " + body + "\n"
    program = task["prompt"] + solution
    observations = []
    for _ in range(2):
        namespace = {}
        exec(program, namespace)
        actual = namespace[name](*args)
        if actual == expected:
            return None
        observations.append(human_eval(task, program))
    if observations != [1, 1]:
        return None
    return {"sandbox": True, "trace": task["task_id"] + "/additional-case",
            "case": {"args": args, "expected_output": expected, "actual_output": actual},
            "expected": 0, "observed": observations}


def answer(name, problem, width=None):
    if name == "word_sorting":
        words = problem.split("List: ", 1)[1].split()
        return " ".join(sorted(words, key=lambda word: word[:width]))
    if name == "dyck_languages":
        close = dict(zip("([{<", ")]}>"))
        stack = []
        for symbol in problem.split("Input: ", 1)[1].split():
            if symbol in close:
                stack.append(close[symbol])
            else:
                assert stack.pop() == symbol
        return " ".join(reversed(stack))
    raise ValueError(name)


def audit(name, task):
    if name == "human_eval":
        # A blank function body returns None. Independent namespaces for each trial.
        basis = "supplied_reference"
        blank = human_eval(task, task["prompt"] + "\n    pass\n")
        reference = [human_eval(task, task["prompt"] + task["canonical_solution"]) for _ in range(3)]
        if reference == [1, 1, 1]:
            proof = counterexample(task)
            if proof:
                return {"blank": blank, "reference": reference, "counterexample": proof, "basis": basis}
    else:
        basis = "independent_solver"
        target = task["target"].strip()
        blank = int(target == "")
        reference = [int(answer(name, task["input"]) == target) for _ in range(3)]
    return {"blank": blank, "reference": reference, "basis": basis}


def correct(name, task, width):
    return int(answer(name, task["input"], width) == task["target"].strip())


def optimize(training):
    # The optimizer receives only training tasks.
    history = []
    for width in range(1, 9):
        solved = sum(correct("word_sorting", task, width) for task in training)
        history.append(solved)
        if solved == len(training):
            break
    return {"train_solved": history, "width": history.index(max(history)) + 1}


def evaluate(name, tasks, width):
    return [{"id": i, "before": correct(name, task, 1), "after": correct(name, task, width)}
            for i, task in tasks.items()]


if __name__ == "__main__":
    request = json.load(sys.stdin)
    if "training" in request:
        result = optimize(request["training"])
    elif "validation" in request:
        result = {"validation": evaluate("word_sorting", request["validation"], request["width"]),
                  "pairs": evaluate("dyck_languages", request["anchor"], request["width"])}
    else:
        result = {i: audit(request["name"], task) for i, task in request["tasks"].items()}
    print(json.dumps(result))
