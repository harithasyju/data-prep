"""Streaming contract evaluation and parsed-dataset fingerprints."""

import calendar
import hashlib
import json
import math
import re
from collections.abc import Sequence

from .config import Obj, check
from .files import SPACE, missing


def compact(parts: Sequence[str]) -> bytes:
    return json.dumps(parts, ensure_ascii=False, separators=(",", ":")).encode()


def email(v: str) -> bool:
    local, _, domain = v.partition("@")
    labels = domain.split(".")
    return bool(
        local
        and not local.startswith(".")
        and not local.endswith(".")
        and ".." not in v
        and not any(c in SPACE + '<>(),:;[]\\"' for c in v)
        and len(labels) > 1
        and all(
            re.fullmatch("[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?", label)
            for label in labels
        )
    )


def valid(v: str, rule: Obj) -> bool:
    match rule["kind"]:
        case "required":
            return not missing(v)
        case "email":
            return email(v)
        case "boolean":
            return v.lower() in ("true", "false")
        case "integer":
            return bool(re.fullmatch(r"[+-]?[0-9]+", v))
        case "date":
            if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", v):
                return False
            year, month, day = map(int, v.split("-"))
            return 1 <= month <= 12 and 1 <= day <= calendar.monthrange(year, month)[1]
        case "allowed":
            return v in rule["values"]
        case "number" | "range":
            if not re.fullmatch(r"[+-]?[0-9]+(?:\.[0-9]+)?", v):
                return False
            if rule["kind"] == "number":
                return True
            number = float(v)
            return math.isfinite(number) and float(
                rule.get("min", -math.inf)
            ) <= number <= float(rule.get("max", math.inf))
    raise ValueError("Unknown rule")


class Quality:
    def __init__(self, columns: list[str], rules: list[Obj]):
        self.width = len(columns)
        self.count = self.empty = 0
        self.digest = hashlib.sha256(b'{"columns":' + compact(columns) + b',"rows":[')
        self.rows: set[tuple[str, ...]] = set()
        self.unique: dict[int, set[str]] = {}
        self.checks: list[Obj] = []
        self.active: list[tuple[int, Obj, Obj]] = []
        self.remaining = 64 * 1024 * 1024
        for n, rule in enumerate(rules, 1):
            exists = rule["column"] in columns
            present = rule["kind"] == "present"
            result: Obj = dict(
                rule=n,
                kind=rule["kind"],
                active=present or exists,
                checked=int(present),
                failed=int(present and not exists),
            )
            self.checks.append(result)
            if exists and not present:
                i = columns.index(rule["column"])
                if rule["kind"] == "unique":
                    self.unique[i] = set()
                self.active.append((i, rule, result))

    def add(self, row: list[str]) -> None:
        self.remaining -= sum(len(v) + 16 for v in row) + 32 * len(self.unique)
        check(self.remaining >= 0, "quality memory budget")
        if self.count:
            self.digest.update(b",")
        self.digest.update(compact(row))
        self.count += 1
        self.rows.add(tuple(row))
        absent = list(map(missing, row))
        self.empty += sum(absent)
        for i, rule, result in self.active:
            if rule["kind"] != "required" and absent[i]:
                continue
            result["checked"] += 1
            ok = (
                row[i] not in self.unique[i]
                if rule["kind"] == "unique"
                else valid(row[i], rule)
            )
            result["failed"] += int(not ok)
        for i, seen in self.unique.items():
            if not absent[i]:
                seen.add(row[i])

    def summary(self) -> Obj:
        digest = self.digest.copy()
        digest.update(b"]}")
        return dict(
            rows=self.count,
            columns=self.width,
            cells=self.width * self.count,
            missing=self.empty,
            duplicates=self.count - len(self.rows),
            sha256=digest.hexdigest(),
            checks=self.checks,
        )
