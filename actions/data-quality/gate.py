"""Local CI adapter. Only generated ordinals, counts and fixed strings leave this module."""

import io
import json
import os
import re
import stat
import sys
import tomllib
import xml.etree.ElementTree as ET
from contextlib import redirect_stderr, redirect_stdout
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

PACKAGE = Path(__file__).resolve().parents[2] / "packages/dataprep-cli"
LABELS = ("passed", "failed", "invalid input", "runtime error")
DEFAULT = "dataprep-reports"


@dataclass(frozen=True)
class Check:
    rule: int
    active: bool
    checked: int
    failed: int


@dataclass(frozen=True)
class Result:
    dataset: int
    code: int
    checks: list[Check]


def require(ok: bool) -> None:
    if not ok:
        raise ValueError


def unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    require(len(pairs) == len(dict(pairs)))
    return dict(pairs)


def safe_path(root: Path, value: object, *, directory: bool = False) -> Path:
    """Allow only portable literal path components in a stable, isolated checkout."""
    if not isinstance(value, str) or not 1 <= len(value) <= 1024:
        raise ValueError
    target = root
    for part in value.split("/"):
        require(bool(re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9._ -]{0,199}", part)))
        require(not part.endswith((" ", ".")))
        target /= part
        require(not target.is_symlink())
    if directory:
        require(not target.exists() and target.parent.is_dir())
    else:
        require(target.is_file())
        info = target.stat()
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
    return target


def settings(root: Path) -> tuple[list[object], object, Path]:
    inputs = json.loads(
        os.environ.get("DATAPREP_INPUTS", "{}"), object_pairs_hook=unique
    )
    require(isinstance(inputs, dict))
    require(set(inputs) <= {"datasets", "contract", "report-dir", "manifest"})
    require(all(isinstance(v, str) for v in inputs.values()))
    if inputs.get("datasets") or inputs.get("contract"):
        require(not inputs.get("manifest"))
        cfg = dict(inputs)
        cfg["datasets"] = json.loads(inputs.get("datasets", ""))
    else:
        require(not inputs.get("report-dir"))
        manifest = safe_path(root, inputs.get("manifest") or "dataprep.json")
        with manifest.open("rb") as stream:
            raw = stream.read(65537)
        require(len(raw) <= 65536)
        cfg = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
        require(
            isinstance(cfg, dict) and set(cfg) <= {"datasets", "contract", "report-dir"}
        )
    paths = cfg.get("datasets")
    if not isinstance(paths, list) or not 1 <= len(paths) <= 100:
        raise ValueError
    dest = cfg.get("report-dir", DEFAULT)
    if inputs.get("datasets") and dest == "":
        dest = DEFAULT
    return paths, cfg.get("contract"), safe_path(root, dest, directory=True)


def validate(index: int, source: Path, contract: Path) -> Result:
    # -I -S and a revision-local package keep checkout modules and site hooks out.
    from dataprep_cli.cli import main

    buffer = io.StringIO()
    with redirect_stdout(buffer), redirect_stderr(io.StringIO()):
        code = main(["validate", str(source), "--contract", str(contract)])
    if code not in (0, 1):
        return Result(index, 2 if code == 2 else 3, [])
    report = json.loads(buffer.getvalue())
    if report["kind"] != "dataprep-cli-quality" or report["version"] != 1:
        raise RuntimeError
    checks = [
        Check(c["rule"], c["active"], c["checked"], c["failed"])
        for c in report["before"]["checks"]
    ]
    if not checks:
        return Result(index, 2, [])
    failed = any(not c.active or c.failed for c in checks)
    return Result(index, 1 if failed or code else 0, checks)


def collect(root: Path, paths: list[object], config: object) -> list[Result]:
    results = []
    for i, raw in enumerate(paths, 1):
        try:
            source = safe_path(root, raw)
            contract = safe_path(root, config)
            require(source != contract and raw not in paths[: i - 1])
            result = validate(i, source, contract)
        except ValueError:
            result = Result(i, 2, [])
        except Exception:
            result = Result(i, 3, [])
        results.append(result)
    return results


def render(results: list[Result], dest: Path) -> str:
    code = max(r.code for r in results)
    data = dict(
        kind="dataprep-ci", version=1, code=code, datasets=[asdict(r) for r in results]
    )
    suite = ET.Element(
        "testsuite",
        name="dataprep-v1",
        tests=str(len(results)),
        failures=str(sum(r.code == 1 for r in results)),
        errors=str(sum(r.code > 1 for r in results)),
    )
    lines = [
        "## DataPrep quality gate",
        "",
        "| Dataset | Result | Failed rules | Inactive rules |",
        "|---|---|---:|---:|",
    ]
    for result in results:
        case = ET.SubElement(
            suite, "testcase", classname="dataprep", name=f"dataset-{result.dataset}"
        )
        status = LABELS[result.code]
        if result.code:
            ET.SubElement(
                case, "failure" if result.code == 1 else "error", message=status
            )
        failed = sum(c.failed > 0 for c in result.checks)
        inactive = sum(not c.active for c in result.checks)
        lines.append(f"| {result.dataset} | {status} | {failed} | {inactive} |")
    summary = "\n".join(lines) + "\n"
    # Never reuse a stale report directory or follow existing output entries.
    dest.mkdir(mode=0o700)
    for name, content in (
        ("results.json", json.dumps(data, indent=2) + "\n"),
        ("junit.xml", ET.tostring(suite, encoding="unicode") + "\n"),
        ("summary.md", summary),
    ):
        with (dest / name).open("x", encoding="utf-8") as fp:
            fp.write(content)
    return summary


def append(key: str, text: str) -> None:
    if path := os.environ.get(key):
        with Path(path).open("a", encoding="utf-8") as out:
            out.write(text)


def run() -> int:
    code = 3
    try:
        project = tomllib.loads(
            (PACKAGE / "pyproject.toml").read_text(encoding="utf-8")
        )["project"]
        if (project["name"], project["version"]) != ("dataprep-studio-cli", "0.1.0"):
            raise RuntimeError
        sys.path.insert(0, str(PACKAGE / "src"))
        root = Path(os.environ["GITHUB_WORKSPACE"]).resolve(strict=True)
        try:
            paths, contract, dest = settings(root)
        except (ValueError, RecursionError):
            code = 2
        else:
            results = collect(root, paths, contract)
            summary = render(results, dest)
            append("GITHUB_STEP_SUMMARY", summary)
            print(summary)
            code = max(r.code for r in results)
    except Exception:
        code = 3
    try:
        append("GITHUB_OUTPUT", f"code={code}\n")
    except OSError:
        code = 3
    if code:
        print(f"::error title=DataPrep quality gate::{LABELS[code]} (exit {code})")
    return code


if __name__ == "__main__":
    sys.exit(run())
