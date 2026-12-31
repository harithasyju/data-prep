"""Plan the full schema before processing. Per-step filters preserve input order."""

import re
from dataclasses import dataclass, field

from .config import Obj, check
from .files import RECORD, missing, trim


@dataclass
class Step:
    op: Obj
    index: int
    seen: set[tuple[str, ...]] = field(default_factory=set)
    entered: int = 0
    kept: int = 0
    affected: int = 0
    remaining_units: int = 64 * 1024 * 1024

    def edit(self, v: str) -> str:
        op = self.op
        match op["type"]:
            case "trimWhitespace":
                return trim(v)
            case "fillMissing":
                return op.get("value", "") if missing(v) else v
            case "findReplace":
                find, repl = op["find"], op["replace"]
                check(
                    len(v) + v.count(find) * (len(repl) - len(find)) <= RECORD,
                    "replacement size",
                )
                return v.replace(find, repl)
            case "standardizeCase":
                if missing(v):
                    return v
                check(v.isascii(), "non-ASCII case conversion")
                if op["mode"] == "upper":
                    return v.upper()
                if op["mode"] == "lower":
                    return v.lower()
                return re.sub(r"\b[a-z]", lambda m: m[0].upper(), v.lower())
        raise ValueError("Unsupported operation")

    def run(self, row: list[str]) -> list[str] | None:
        self.entered += 1
        i = self.index
        keep = True
        match self.op["type"]:
            case "removeDuplicates":
                key = tuple(row)
                keep = key not in self.seen
                self.seen.add(key)
            case "dropMissing":
                keep = not (any(map(missing, row)) if i == -1 else missing(row[i]))
            case "dropColumn":
                row.pop(i)
                self.affected += 1
            case "renameColumn":
                self.affected += int(self.op["column"] != trim(self.op["value"]))
            case _:
                changed = False
                for j in range(len(row)) if i == -1 else [i]:
                    value = self.edit(row[j])
                    if self.op["type"] in ("findReplace", "fillMissing"):
                        self.remaining_units -= len(value.encode("utf-16-le")) // 2
                        check(self.remaining_units >= 0, "replacement output budget")
                    changed |= value != row[j]
                    row[j] = value
                self.affected += int(changed)
        if not keep:
            self.affected += 1
            return None
        self.kept += 1
        return row


class Plan:
    def __init__(self, columns: list[str], ops: list[Obj]):
        self.columns = columns.copy()
        self.steps: list[Step] = []
        self.remaining = 64 * 1024 * 1024
        for n, op in enumerate(ops, 1):
            ctx = f"pipeline step {n}"
            kind = op["type"]
            col = op.get("column")
            index = -1
            if col is not None and not (
                col == "*" and kind in ("trimWhitespace", "dropMissing")
            ):
                check(col in self.columns, ctx + " column")
                index = self.columns.index(col)
            if kind == "dropColumn":
                check(len(self.columns) > 1, ctx + " would drop last column")
                self.columns.pop(index)
            if kind == "renameColumn":
                name = trim(op["value"])
                check(
                    bool(name) and (name == col or name not in self.columns),
                    ctx + " header",
                )
                self.columns[index] = name
            self.steps.append(Step(op, index))

    def run(self, row: list[str]) -> list[str] | None:
        for n, step in enumerate(self.steps, 1):
            if step.op["type"] == "removeDuplicates":
                self.remaining -= sum(len(v) + 16 for v in row)
                check(self.remaining >= 0, "deduplication memory budget")
            try:
                if step.run(row) is None:
                    return None
            except ValueError as exc:
                raise ValueError(f"Step {n}: {exc}") from exc
            check(sum(map(len, row)) <= RECORD, "expanded record size")
        return row
