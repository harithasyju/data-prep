"""Invoke the exact isolated Python command used by the composite action."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

ACTION = Path(__file__).resolve().parents[1]


class Gate(unittest.TestCase):
    def setUp(self) -> None:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.root = self.base / "workspace"
        self.root.mkdir()
        self.summary = self.base / "summary"
        self.output = self.base / "output"
        self.config = self.root / "dataprep.json"
        self.good = "SECRET good.csv"
        self.bad = "SECRET bad.csv"
        self.contract = "SECRET.json"
        (self.root / self.good).write_text("id\n1\n2\n")
        (self.root / self.bad).write_text(
            "id\nSECRET::error::oops\nSECRET::error::oops\n"
        )
        (self.root / self.contract).write_text(
            json.dumps(
                {
                    "kind": "dataprep-contract",
                    "version": 1,
                    "rules": [{"column": "id", "kind": "unique"}],
                }
            )
        )

    def invoke(self, code: int, inputs: dict[str, str] | None = None) -> str:
        self.summary.write_text("")
        self.output.write_text("")
        env = dict(
            os.environ,
            GITHUB_WORKSPACE=str(self.root),
            GITHUB_STEP_SUMMARY=str(self.summary),
            GITHUB_OUTPUT=str(self.output),
            DATAPREP_INPUTS=json.dumps(inputs or {}),
            PYTHONPATH=str(self.root),
        )
        process = subprocess.run(
            [sys.executable, "-I", "-S", "-B", str(ACTION / "gate.py")],
            cwd=self.root,
            env=env,
            text=True,
            capture_output=True,
            timeout=30,
        )
        self.assertEqual(process.returncode, code, process.stderr)
        self.assertEqual(self.output.read_text(), f"code={code}\n")
        self.assertEqual(process.stderr, "")
        text = process.stdout + self.summary.read_text()
        self.assertNotIn("SECRET", text)
        self.assertNotIn("oops", text)
        self.assertEqual(text.count("::error"), int(code != 0))
        return text

    def run_gate(
        self, datasets: list[Any], codes: list[int], dest: str = "reports"
    ) -> bytes:
        self.config.write_text(
            json.dumps(
                {"datasets": datasets, "contract": self.contract, "report-dir": dest}
            )
        )
        self.invoke(max(codes))
        folder = self.root / dest
        for p in folder.iterdir():
            self.assertNotIn("SECRET", p.read_text())
            self.assertNotIn("oops", p.read_text())
        self.assertEqual(
            self.summary.read_bytes(), (folder / "summary.md").read_bytes()
        )
        xml = ET.parse(folder / "junit.xml").getroot()
        self.assertEqual(len(xml.findall("testcase")), len(codes))
        self.assertEqual(len(xml.findall("testcase/failure")), codes.count(1))
        self.assertEqual(len(xml.findall("testcase/error")), sum(c > 1 for c in codes))
        raw = (folder / "results.json").read_bytes()
        doc = json.loads(raw)
        self.assertEqual(
            (doc["kind"], doc["version"], doc["code"]), ("dataprep-ci", 1, max(codes))
        )
        self.assertEqual([d["code"] for d in doc["datasets"]], codes)
        return raw

    def test_mixed_and_repeatable(self) -> None:
        paths = [self.good, self.bad, "missing.csv", self.good]
        first = self.run_gate(paths, [0, 1, 2, 2])
        second = self.run_gate(paths, [0, 1, 2, 2], "again")
        self.assertEqual(first, second)
        self.assertEqual(
            json.loads(first)["datasets"][1]["checks"],
            [{"rule": 1, "active": True, "checked": 2, "failed": 1}],
        )
        self.assertNotIn(b"sha256", first)
        for p in (self.root / "reports").iterdir():
            self.assertEqual(
                p.read_bytes(), (self.root / "again" / p.name).read_bytes()
            )

    def test_direct_inputs_failure_and_schema_drift(self) -> None:
        self.invoke(1, {"datasets": json.dumps([self.bad]), "contract": self.contract})
        (self.root / self.good).write_text("renamed\n1\n")
        data = json.loads(self.run_gate([self.good], [1]))
        self.assertFalse(data["datasets"][0]["checks"][0]["active"])

    def test_invalid_configuration(self) -> None:
        for value in (
            "[]",
            "{",
            "{}",
            '{"datasets":[]}',
            '{"datasets":[],"datasets":[]}',
            "a" * 65537,
        ):
            self.config.write_text(value)
            self.invoke(2)
        for i, value in enumerate(
            [
                "{",
                "null",
                '{"kind":"dataprep-contract","version":2,"rules":[]}',
                '{"kind":"dataprep-contract","version":1,"rules":[]}',
            ]
        ):
            (self.root / self.contract).write_text(value)
            self.run_gate([self.good], [2], f"out{i}")
        self.invoke(2, {"datasets": "[]", "manifest": "x", "contract": self.contract})

    def test_paths(self) -> None:
        (self.root / "shortcut").symlink_to(self.root)
        (self.root / "link").symlink_to(self.root / self.good)
        os.link(self.root / self.bad, self.root / "hard")
        paths = [
            "",
            42,
            "/etc/passwd",
            "../file",
            "*.csv",
            "./local",
            "//network",
            "a\\b",
            "a/../b",
            ".git/config",
            "x\n::error::oops",
            "$(touch oops)",
            "--help",
            "a%0A",
            "shortcut/" + self.good,
            "link",
            "hard",
            self.contract,
        ]
        self.run_gate(paths, [2] * len(paths))
        self.assertFalse((self.root / "oops").exists())
        for dest in (
            "../outside",
            "shortcut/out",
            "reports",
            "link",
            "/tmp/out",
            ".github/actions",
            "",
        ):
            self.config.write_text(
                json.dumps(
                    {
                        "datasets": [self.good],
                        "contract": self.contract,
                        "report-dir": dest,
                    }
                )
            )
            self.invoke(2)
        self.assertFalse((self.base / "outside").exists())
        self.assertFalse((self.root / "out").exists())

    def test_bad_csv_and_command_injection(self) -> None:
        (self.root / self.bad).write_text('id\n"SECRET')
        self.run_gate([self.bad, self.good], [2, 0])
        (self.root / self.contract).write_text(
            json.dumps(
                {
                    "kind": "dataprep-contract",
                    "version": 1,
                    "rules": [{"column": "SECRET\n::error::oops", "kind": "present"}],
                }
            )
        )
        self.run_gate([self.good], [1], "out")

    def test_isolation_and_large_file(self) -> None:
        (self.root / "json.py").write_text('raise RuntimeError("SECRET")')
        (self.root / "dataprep_cli.py").write_text('raise RuntimeError("SECRET")')
        (self.root / self.good).write_text(
            "id\n" + "".join(f"{i}\n" for i in range(100000))
        )
        data = json.loads(self.run_gate([self.good], [0]))
        self.assertEqual(data["datasets"][0]["checks"][0]["checked"], 100000)
        with (self.root / self.good).open("a") as f:
            f.write("extra\n")
        self.run_gate([self.good], [2], "limit")

    def test_runtime_error(self) -> None:
        self.config.write_text(
            json.dumps({"datasets": [self.good], "contract": self.contract})
        )
        self.summary = self.base / "nonexistent" / "summary"
        with self.assertRaises(FileNotFoundError):
            self.summary.read_text()
        # A runner-provided summary channel fails after validation.
        env = dict(
            os.environ,
            GITHUB_WORKSPACE=str(self.root),
            GITHUB_STEP_SUMMARY=str(self.summary),
            GITHUB_OUTPUT=str(self.output),
            DATAPREP_INPUTS="{}",
        )
        result = subprocess.run(
            [sys.executable, "-I", "-S", "-B", str(ACTION / "gate.py")],
            cwd=self.root,
            env=env,
            capture_output=True,
            timeout=10,
        )
        self.assertEqual(result.returncode, 3)
        self.assertEqual(self.output.read_text(), "code=3\n")
        self.assertNotIn(b"SECRET", result.stdout + result.stderr)
