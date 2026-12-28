"""verification_labs (public twin): run-mode JSON contract + scan detection.

Core-এর tests/ci/test_verification_labs.py-এর unittest twin — public
ops/ci test runner unittest discover ব্যবহার করে।
"""

import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "verification_labs.py"


def _load():
    spec = importlib.util.spec_from_file_location("verification_labs_public_test", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


labs = _load()

GOOD = (
    "import json, sys\n"
    "if '--json' in sys.argv:\n"
    "    print(json.dumps({'ok': True, 'n': 3}))\n"
)
BAD = "print('not json')\n"
SCAN_OK = "# tool with --json flag\nX = 1\n"
SCAN_BAD = "X = 1  # no json support\n"

FAKE_LABS = [
    ("good", "ops/ci/good.py", "run", ["--json"]),
    ("bad", "ops/ci/bad.py", "run", ["--json"]),
    ("scan_ok", "ops/ci/scan_ok.py", "scan", []),
    ("scan_bad", "ops/ci/scan_bad.py", "scan", []),
    ("ghost", "ops/ci/ghost.py", "run", ["--json"]),
]


class TestVerificationLabs(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        d = self.root / "ops/ci"
        d.mkdir(parents=True)
        (d / "good.py").write_text(GOOD, encoding="utf-8")
        (d / "bad.py").write_text(BAD, encoding="utf-8")
        (d / "scan_ok.py").write_text(SCAN_OK, encoding="utf-8")
        (d / "scan_bad.py").write_text(SCAN_BAD, encoding="utf-8")

    def tearDown(self):
        self._tmp.cleanup()

    def test_run_lab_pass_and_fail(self):
        good = labs.run_lab(self.root, *FAKE_LABS[0])
        self.assertEqual(good["status"], "pass")
        self.assertTrue(good["json_contract"])
        self.assertEqual(good["exit_code"], 0)
        bad = labs.run_lab(self.root, *FAKE_LABS[1])
        self.assertEqual(bad["status"], "fail")
        self.assertFalse(bad["json_contract"])

    def test_scan_and_missing(self):
        self.assertEqual(labs.run_lab(self.root, *FAKE_LABS[2])["status"], "pass")
        self.assertEqual(labs.run_lab(self.root, *FAKE_LABS[3])["status"], "fail")
        self.assertEqual(labs.run_lab(self.root, *FAKE_LABS[4])["status"], "missing")

    def test_run_all_summary(self):
        report = labs.run_all_labs(self.root, FAKE_LABS)
        self.assertEqual(report["summary"], {"total": 5, "pass": 2, "fail": 2,
                                             "missing": 1, "json_capable": 2})
        self.assertIn("2 pass / 2 fail / 1 missing", labs.render_markdown(report))

    def test_triage_lab_shape_when_present(self):
        # public failure_triage (P0 gate, #1359) --json contract-এ আছে
        result = labs.run_lab(self.root, "failure_triage", "ops/ci/failure_triage.py",
                              "run", ["--json"])
        # fake root-এ script নেই → missing (tolerant by design)
        self.assertEqual(result["status"], "missing")


if __name__ == "__main__":
    unittest.main()
