import contextlib
import io
import json
import os
import signal
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import patch

from dataprep_cli.cli import main
from dataprep_cli.files import RECORD, protect, records

FIX = Path(__file__).resolve().parents[1] / "fixtures"


class CLI(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.src = self.folder / "sample.csv"
        self.src.write_bytes(b"a,b\n1,x\n2,y\n")
        self.dest = self.folder / "out.csv"
        self.cfg = self.folder / "pipeline.json"
        self.rules = self.folder / "contract.json"
        self.rules.write_text('{"kind":"dataprep-contract","version":1,"rules":[]}')
        self.plan([{"type": "removeDuplicates"}])

    def plan(self, ops: list[dict[str, Any]], columns: list[str] | None = None) -> None:
        self.cfg.write_text(
            json.dumps(
                dict(
                    kind="dataprep-pipeline",
                    version=1,
                    columns=columns or ["a", "b"],
                    operations=ops,
                )
            )
        )

    def invoke(self, code: int, *args: object) -> str:
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            result = main([str(a) for a in args])
        self.assertEqual(result, code, err.getvalue())
        self.assertNotIn("SECRET", out.getvalue() + err.getvalue())
        return out.getvalue()

    def apply(self, code: int, force: bool = True) -> None:
        self.invoke(
            code,
            "apply",
            self.src,
            "--pipeline",
            self.cfg,
            "-o",
            self.dest,
            *(["--force"] if force else []),
        )

    def test_shared_goldens(self) -> None:
        gold = json.loads((FIX / "golden.json").read_bytes())
        for case in json.loads((FIX / "cases.json").read_bytes()):
            name = case["name"]
            with self.subTest(name=name):
                args = ["--delimiter", case.get("sep", "comma")]
                if name == "example":
                    self.src.write_bytes((FIX / "example.csv").read_bytes())
                    self.cfg.write_bytes((FIX / "pipeline.json").read_bytes())
                    self.rules.write_bytes((FIX / "contract.json").read_bytes())
                else:
                    self.src.write_bytes(case["csv"].encode())
                    self.rules.write_text(
                        json.dumps(
                            dict(
                                kind="dataprep-contract",
                                version=1,
                                rules=case.get("rules", []),
                            )
                        )
                    )
                    if "ops" in case:
                        self.plan(case["ops"], case["columns"])
                if "ops" in case or name == "example":
                    args += ["--pipeline", str(self.cfg)]
                if case.get("error"):
                    self.invoke(2, "report", self.src, *args)
                    continue
                expected = gold[name]
                actual = json.loads(
                    self.invoke(0, "report", self.src, "--contract", self.rules, *args)
                )
                for key in ("before", "after", "steps"):
                    self.assertEqual(actual.get(key), expected.get(key))
                failed = any(r["failed"] for r in expected["before"]["checks"])
                checked = self.invoke(
                    int(failed),
                    "validate",
                    self.src,
                    "--contract",
                    self.rules,
                    *args[:2],
                )
                self.assertEqual(json.loads(checked)["before"], expected["before"])
                if "csv" in expected:
                    self.invoke(0, "apply", self.src, *args, "-o", self.dest, "--force")
                    self.assertEqual(self.dest.read_bytes(), expected["csv"].encode())

    def test_interrupt_after_first_write(self) -> None:
        self.dest.write_bytes(b"old")
        with patch(
            "dataprep_cli.pipeline.Plan.run",
            side_effect=[["1", "x"], KeyboardInterrupt()],
        ):
            self.apply(130)
        self.assertEqual(self.dest.read_bytes(), b"old")
        self.assertEqual(len(list(self.folder.iterdir())), 4)
        self.apply(0)

    @unittest.skipUnless(os.name == "posix", "requires POSIX SIGINT")
    def test_real_interrupt_during_stream(self) -> None:
        self.src.write_bytes(b"a,b\n" + b"1,0123456789abcdef\n" * 100000)
        self.plan([{"type": "trimWhitespace", "column": "*"}] * 10)
        self.dest.write_bytes(b"old")
        initial = set(self.folder.iterdir())
        with subprocess.Popen(
            [
                "dataprep",
                "apply",
                str(self.src),
                "--pipeline",
                str(self.cfg),
                "--force",
                "-o",
                str(self.dest),
            ],
            stderr=subprocess.PIPE,
        ) as proc:
            try:
                deadline = time.monotonic() + 10
                while proc.poll() is None and time.monotonic() < deadline:
                    if any(
                        p.stat().st_size > 0
                        for p in set(self.folder.iterdir()) - initial
                    ):
                        proc.send_signal(signal.SIGINT)
                        break
                    time.sleep(0.005)
                _, error = proc.communicate(timeout=10)
                self.assertEqual(proc.returncode, 130, error)
            finally:
                if proc.poll() is None:
                    proc.kill()
        self.assertEqual(self.dest.read_bytes(), b"old")
        self.assertEqual(initial, set(self.folder.iterdir()))

    def test_shared_interrupted_pipeline(self) -> None:
        self.src.write_bytes((FIX / "example.csv").read_bytes())
        self.cfg.write_bytes((FIX / "pipeline.json").read_bytes())
        with patch("dataprep_cli.pipeline.Step.edit", side_effect=KeyboardInterrupt):
            self.apply(130)
        self.assertFalse(self.dest.exists())
        self.assertEqual(self.src.read_bytes(), (FIX / "example.csv").read_bytes())

    def test_late_conversion_error_and_bad_csv_preserve_files(self) -> None:
        self.dest.write_bytes(b"old")
        self.plan(
            [
                {"type": "trimWhitespace", "column": "*"},
                {"type": "standardizeCase", "column": "b", "mode": "upper"},
            ]
        )
        for data in [
            "a,b\n1,A\n2,SECRETü",
            'a,b\n1,A\n2,"bad',
            'a,b\n1,A\n2,x"',
            "a,b\n1,A\n2,\x00",
        ]:
            self.src.write_bytes(data.encode())
            self.apply(2)
            self.assertEqual(self.dest.read_bytes(), b"old")
            self.assertEqual(self.src.read_bytes(), data.encode())
        self.src.write_bytes(b"a,b\n1,\xff")
        self.apply(2)
        self.assertEqual(self.dest.read_bytes(), b"old")

    def test_aliases_and_overwrite(self) -> None:
        self.apply(0, False)
        self.apply(2, False)
        self.dest.unlink()
        os.link(self.src, self.dest)
        self.apply(2)
        self.dest.unlink()
        self.dest.symlink_to(self.src)
        self.apply(2)
        for path in (self.src, self.rules):
            self.invoke(
                2, "report", self.src, "--contract", self.rules, "--force", "-o", path
            )
        self.assertEqual(self.src.read_bytes(), b"a,b\n1,x\n2,y\n")

    def test_failure_during_publication(self) -> None:
        self.dest.write_bytes(b"old")
        with patch("os.replace", side_effect=OSError(5, "I/O error")):
            self.apply(3)
        self.assertEqual(self.dest.read_bytes(), b"old")
        self.assertEqual(len(list(self.folder.iterdir())), 4)

    def test_contract_schema(self) -> None:
        for raw in [
            "null",
            "[1]",
            '{"version":true}',
            '{"x":1,"x":2}',
            '{"kind":"dataprep-contract","version":true,"rules":[]}',
        ]:
            self.rules.write_text(raw)
            self.invoke(2, "validate", self.src, "--contract", self.rules)
        invalid: list[dict[str, Any]] = [
            {"kind": "range", "min": True},
            {"kind": "range", "max": float("nan")},
            {"kind": "range", "min": 4, "max": 2},
            {"kind": "allowed", "values": [1]},
            {"kind": "email", "extra": "SECRET"},
            {"kind": "other"},
        ]
        for rule in invalid:
            self.rules.write_text(
                json.dumps(
                    dict(
                        kind="dataprep-contract",
                        version=1,
                        rules=[dict(column="a", **rule)],
                    )
                )
            )
            self.invoke(2, "validate", self.src, "--contract", self.rules)

    def test_reject_unsupported_or_invalid_pipeline(self) -> None:
        for op in [
            dict(type="fillMissing", column="a", strategy="mean"),
            dict(type="unknown"),
            dict(type="removeDuplicates", bogus="SECRET"),
            dict(type="renameColumn", column="a", value="b"),
            dict(type="dropColumn", column="x"),
        ]:
            self.plan([op])
            self.apply(2)
        self.plan([dict(type="removeDuplicates")] * 101)
        self.apply(2)
        self.assertFalse(self.dest.exists())

    def test_bounds(self) -> None:
        for text in [
            "a\n" + "x" * RECORD + "\n",
            "," * 150 + "\n",
            "a\n" + "x\n" * 100001,
        ]:
            with self.assertRaises(ValueError):
                for _ in records(io.StringIO(text), ","):
                    pass
        self.plan([dict(type="findReplace", column="b", find="x", replace=" " * 2048)])
        self.src.write_text("a,b\n1," + "x" * 2048)
        self.apply(2)
        self.assertFalse(self.dest.exists())

    def test_formula_safety(self) -> None:
        for value in [
            "=1",
            "\ufeff+1",
            "\t-2",
            "\r",
            "\n",
            " \u200b@x",
            "\x01-2",
            "＝a",
            "＋a",
            "－x",
            "＠a",
        ]:
            self.assertEqual(protect(value), "'" + value)
        for value in ["+123", "-0.1", "-2e-4"]:
            self.assertEqual(protect(value), value)

    def test_installed_command(self) -> None:
        result = subprocess.run(
            ["dataprep", "report", str(self.src)], check=True, capture_output=True
        )
        self.assertEqual(json.loads(result.stdout)["before"]["rows"], 2)

    def test_report_v1_golden(self) -> None:
        result = subprocess.run(
            [
                "dataprep",
                "report",
                str(FIX / "example.csv"),
                "--contract",
                str(FIX / "contract.json"),
                "--pipeline",
                str(FIX / "pipeline.json"),
            ],
            check=True,
            capture_output=True,
        )
        self.assertEqual(
            json.loads(result.stdout),
            json.loads((FIX / "cli-report.json").read_bytes()),
        )
