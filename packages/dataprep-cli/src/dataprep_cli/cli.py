"""Local-only entry point. Output is published only after the final record."""

import argparse
import json
import sys
from pathlib import Path

from .config import Obj, contract, pipeline
from .files import LIMIT, csv_line, headers, output, records, size_check
from .pipeline import Plan
from .quality import Quality

SEPARATORS = {"comma": ",", "tab": "\t", "semicolon": ";", "pipe": "|"}


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(prog="dataprep", allow_abbrev=False)
    commands = root.add_subparsers(dest="action", required=True)
    for name, help_text in [
        ("validate", "Check a v1 contract"),
        ("apply", "Write a protected CSV"),
        ("report", "Generate aggregate JSON evidence"),
    ]:
        cmd = commands.add_parser(name, help=help_text, allow_abbrev=False)
        cmd.add_argument("input", type=Path)
        cmd.add_argument("--delimiter", choices=SEPARATORS, default="comma")
        if name != "apply":
            cmd.add_argument("--contract", type=Path, required=name == "validate")
        if name != "validate":
            cmd.add_argument("--pipeline", type=Path, required=name == "apply")
        cmd.add_argument("-o", "--output", type=Path, required=name == "apply")
        cmd.add_argument(
            "--force", action="store_true", help="Replace an existing output only"
        )
    return root


def execute(args: argparse.Namespace) -> int:
    source: Path = args.input
    dest: Path | None = args.output
    plan_file: Path | None = getattr(args, "pipeline", None)
    rules_file: Path | None = getattr(args, "contract", None)
    inputs = [p for p in [source, plan_file, rules_file] if p]
    if args.force and not dest:
        raise ValueError("--force requires --output")
    size_check(source)
    rules = contract(rules_file) if rules_file else []
    with source.open(encoding="utf-8-sig", newline="") as stream:
        rows = records(stream, SEPARATORS[args.delimiter])
        columns = headers(next(rows))
        plan = Plan(columns, pipeline(plan_file, columns) if plan_file else [])
        if args.action == "apply":
            assert dest is not None
            with output(dest, inputs, args.force) as out:
                line = "\ufeff" + csv_line(plan.columns, True)
                remaining = LIMIT - len(line.encode())
                if remaining < 0:
                    raise ValueError("Output exceeds 15 MiB")
                out.write(line)
                for row in rows:
                    if plan.run(row) is not None:
                        line = csv_line(row)
                        remaining -= len(line.encode())
                        if remaining < 0:
                            raise ValueError("Output exceeds 15 MiB")
                        out.write(line)
            return 0
        before = Quality(columns, rules)
        after = Quality(plan.columns, rules) if plan_file else None
        for row in rows:
            before.add(row)
            if after and plan.run(row) is not None:
                after.add(row)
    summary: Obj = {
        "kind": "dataprep-cli-quality",
        "version": 1,
        "before": before.summary(),
        "evidence": "Self-generated processing evidence. Accuracy is not certified.",
    }
    if after:
        summary["after"] = after.summary()
        summary["steps"] = [
            dict(type=s.op["type"], affected=s.affected, entered=s.entered, kept=s.kept)
            for s in plan.steps
        ]
    payload = json.dumps(summary, indent=2) + "\n"
    if dest:
        with output(dest, inputs, args.force) as out:
            out.write(payload)
    else:
        sys.stdout.write(payload)
    return int(args.action == "validate" and any(r["failed"] for r in before.checks))


def main(argv: list[str] | None = None) -> int:
    try:
        return execute(parser().parse_args(argv))
    except KeyboardInterrupt:
        print("Interrupted", file=sys.stderr)
        return 130
    except UnicodeError:
        print("Invalid UTF-8 input", file=sys.stderr)
        return 2
    except (ValueError, OverflowError) as exc:
        print(f"Invalid input: {exc}", file=sys.stderr)
        return 2
    except OSError as exc:
        print(f"File operation failed: {exc.strerror}", file=sys.stderr)
        return 3
