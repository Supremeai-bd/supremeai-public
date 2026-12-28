"""measure_detectors (public twin): triage_gate measured, core-only detectors skipped.

Core-এর tests/ci/test_measure_detectors.py-এর unittest twin।
"""

import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "measure_detectors.py"
ROOT = SCRIPT.parents[2]


def _load():
    spec = importlib.util.spec_from_file_location("measure_detectors_public_test", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


measure = _load()


class TestMeasureDetectorsPublic(unittest.TestCase):
    def test_public_tree_triage_measured_others_skipped(self):
        report = measure.run_measurements(ROOT)
        by_name = {d["name"]: d for d in report["detectors"]}
        self.assertEqual(by_name["triage_gate"]["status"], "measured")
        self.assertEqual(by_name["triage_gate"]["passed"], 6)
        self.assertEqual(by_name["triage_gate"]["cases"], 6)
        for name in ("surface_routing", "registry_check", "artifact_preview"):
            self.assertEqual(by_name[name]["status"], "skipped", name)
        self.assertEqual(report["summary"]["pass_rate_pct"], 100.0)
        self.assertEqual(report["summary"]["skipped_detectors"], 3)

    def test_empty_root_all_skipped(self):
        with tempfile.TemporaryDirectory() as td:
            report = measure.run_measurements(Path(td))
            self.assertTrue(all(d["status"] == "skipped" for d in report["detectors"]))
            self.assertEqual(report["summary"]["cases"], 0)

    def test_broken_detector_reported(self):
        def boom(root):
            raise RuntimeError("kaboom")

        report = measure.run_measurements(ROOT, detectors=[("boom", boom)])
        d = report["detectors"][0]
        self.assertEqual(d["status"], "measured")
        self.assertEqual(d["passed"], 0)
        self.assertIn("kaboom", d["details"][0]["case"])


if __name__ == "__main__":
    unittest.main()
