"""CI entry point. Only emit fixed script names, line numbers and error classes."""

import runpy
import sys
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def check(name):
    path = ROOT / (name + ".py")
    if not name.isidentifier() or not name.endswith("smoke"):
        raise ValueError("Unknown browser suite")
    try:
        runpy.run_path(str(path), run_name="__main__")
    except Exception as error:
        frames = traceback.extract_tb(error.__traceback__)
        lines = [frame.lineno for frame in frames if frame.filename == str(path)]
        line = lines[-1] if lines else 1
        print(
            f"::error file=scripts/{name}.py,line={line}::{name} failed at {line} ({type(error).__name__})",
            flush=True,
        )
        raise


if __name__ == "__main__":
    for suite in sys.argv[1:]:
        check(suite)
