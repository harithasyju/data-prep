"""Closed v1 schemas. JSON values remain untrusted until checked."""

import json
import math
from pathlib import Path
from typing import Any

from .files import LIMIT, size_check, trim

Obj = dict[str, Any]
RULES = {
    "required",
    "present",
    "number",
    "integer",
    "range",
    "boolean",
    "date",
    "email",
    "unique",
    "allowed",
}
STEPS = {
    "removeDuplicates": set(),
    "dropMissing": {"column"},
    "dropColumn": {"column"},
    "trimWhitespace": {"column"},
    "renameColumn": {"column", "value"},
    "findReplace": {"column", "find", "replace"},
    "standardizeCase": {"column", "mode"},
    "fillMissing": {"column", "strategy"},
}


def unique(pairs: list[tuple[str, Any]]) -> Obj:
    result: Obj = {}
    for key, val in pairs:
        if key in result:
            raise ValueError("Duplicate JSON key")
        result[key] = val
    return result


def check(ok: bool, context: str) -> None:
    if not ok:
        raise ValueError(f"Invalid or unsupported {context}")


def text(val: object) -> bool:
    return (
        isinstance(val, str)
        and "\0" not in val
        and not any(0xD800 <= ord(c) <= 0xDFFF for c in val)
    )


def header(val: Any) -> bool:
    return text(val) and bool(trim(val))


def load(path: Path, kind: str) -> Obj:
    size_check(path)
    with path.open("rb") as stream:
        body = stream.read(LIMIT + 1)
    check(len(body) <= LIMIT, "configuration size")
    try:
        doc = json.loads(body.decode("utf-8-sig"), object_pairs_hook=unique)
    except (json.JSONDecodeError, RecursionError) as exc:
        raise ValueError("Malformed configuration JSON") from exc
    keys = {"kind", "version"} | (
        {"rules"} if kind == "contract" else {"columns", "operations"}
    )
    check(
        isinstance(doc, dict)
        and set(doc) == keys
        and doc["kind"] == "dataprep-" + kind
        and type(doc["version"]) is int
        and doc["version"] == 1,
        kind + " v1 document",
    )
    assert isinstance(doc, dict)
    return doc


def contract(path: Path) -> list[Obj]:
    rules = load(path, "contract")["rules"]
    check(isinstance(rules, list) and len(rules) <= 1500, "rule count")
    result = []
    for i, r in enumerate(rules, 1):
        ctx = f"rule {i}"
        check(
            isinstance(r, dict)
            and header(r.get("column"))
            and text(r.get("kind"))
            and r["kind"] in RULES,
            ctx,
        )
        extra = set(r) - {"column", "kind"}
        if r["kind"] == "range":
            check(
                bool(extra)
                and extra <= {"min", "max"}
                and all(
                    type(r[k]) in (int, float) and math.isfinite(r[k]) for k in extra
                ),
                ctx,
            )
            check(float(r.get("min", -math.inf)) <= float(r.get("max", math.inf)), ctx)
        elif r["kind"] == "allowed":
            check(
                extra == {"values"}
                and isinstance(r["values"], list)
                and bool(r["values"])
                and all(map(text, r["values"])),
                ctx,
            )
            r["values"] = set(r["values"])
        else:
            check(not extra, ctx)
        result.append(r)
    return result


def pipeline(path: Path, columns: list[str]) -> list[Obj]:
    doc = load(path, "pipeline")
    expected = doc["columns"]
    check(
        isinstance(expected, list)
        and 1 <= len(expected) <= 150
        and all(map(header, expected))
        and len(set(expected)) == len(expected),
        "pipeline headers",
    )
    if set(expected) != set(columns):
        raise ValueError("Schema mismatch: missing or unexpected columns")
    ops = doc["operations"]
    check(isinstance(ops, list) and 1 <= len(ops) <= 100, "operation count")
    steps = []
    for i, op in enumerate(ops, 1):
        ctx = f"pipeline step {i}"
        check(
            isinstance(op, dict)
            and all(map(text, op.values()))
            and op.get("type") in STEPS,
            ctx,
        )
        kind = op["type"]
        required = {"type"} | STEPS[kind]
        check(
            set(op) == required
            or (kind == "fillMissing" and set(op) == required | {"value"}),
            ctx,
        )
        if kind == "fillMissing":
            check(op["strategy"] == "custom", ctx + " (only custom fill supported)")
        if kind == "standardizeCase":
            check(op["mode"] in ("lower", "upper", "title"), ctx)
        if kind == "findReplace":
            check(bool(op["find"]), ctx)
        if "column" in op:
            check(header(op["column"]), ctx)
        steps.append(op)
    return steps
