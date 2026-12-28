"""Failure triage (autofix router, Tier-1) — offline, stdlib only।

লক করা গুণ: security/process সবসময় human; infra signature infra; generated-only
script-fixable; tests/ci stale-test; app/source test failure llm-fixable;
কিছু না পেলে human (unmapped) + md output খালি (noise নয়)।
"""

import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

from failure_triage import classify, load_priority_file, main as triage_main, render_markdown


class FailureTriageTest(unittest.TestCase):
    def test_security_jobs_are_human_never_autofix(self):
        r = classify(["PR CodeQL (python)"], ["apps/core/tests/test_x.py"])
        self.assertEqual(r["label"], "human")
        self.assertFalse(r["auto_fix_allowed"])
        self.assertIn("#1809", r["reason"])

    def test_process_jobs_are_human(self):
        r = classify(["PR Branch Freshness (live main sync)"], [])
        self.assertEqual(r["label"], "human")
        self.assertIn("freshness", r["reason"])

    def test_infra_signature_is_infra(self):
        r = classify(
            ["PR Tests (Tier 2 battery) (battery-1)"],
            ["apps/core/tests/test_x.py"],
            "urllib3.exceptions.ConnectTimeoutError: connection timed out after 30s",
        )
        self.assertEqual(r["label"], "infra")

    def test_generated_only_files_are_script_fixable(self):
        r = classify(
            ["PR Checks (Tier 1: syntax + guards + fast suite + readiness)"],
            ["ops/ops/_INDEX.md", "docs/generated/LABEL_POLICY.md"],
        )
        self.assertEqual(r["label"], "script-fixable")
        self.assertTrue(r["auto_fix_allowed"])

    def test_tests_ci_failure_is_stale_test(self):
        r = classify(
            ["PR Checks (Tier 1: syntax + guards + fast suite + readiness)"],
            ["tests/ci/test_pr_pipeline_efficiency.py"],
        )
        self.assertEqual(r["label"], "stale-test")
        self.assertFalse(r["auto_fix_allowed"])

    def test_app_test_failure_is_llm_fixable(self):
        r = classify(
            ["PR Tests (Tier 2 battery) (battery-2)"],
            ["apps/core/tests/agents/test_agents_unified.py"],
        )
        self.assertEqual(r["label"], "llm-fixable")
        self.assertFalse(r["auto_fix_allowed"])

    def test_no_inputs_is_human_unmapped(self):
        r = classify([], [])
        self.assertEqual(r["label"], "human")
        self.assertEqual(render_markdown(r), "")

    def test_load_priority_file_formats(self):
        with tempfile.TemporaryDirectory() as td:
            dict_file = Path(td) / "jobs.json"
            dict_file.write_text(
                json.dumps({"jobs": ["J1"], "files": ["tests/ci/test_a.py"]}),
                encoding="utf-8",
            )
            self.assertEqual(
                load_priority_file(str(dict_file)), (["J1"], ["tests/ci/test_a.py"])
            )
            legacy = Path(td) / "legacy.json"
            legacy.write_text(json.dumps(["J1", "J2"]), encoding="utf-8")
            self.assertEqual(load_priority_file(str(legacy)), (["J1", "J2"], []))
            self.assertEqual(load_priority_file(str(Path(td) / "missing.json")), ([], []))

    def test_main_markdown_and_json_exit_zero(self):
        with tempfile.TemporaryDirectory() as td:
            jobs_file = Path(td) / "jobs.json"
            jobs_file.write_text(
                json.dumps({"jobs": ["PR Tests (Tier 2 battery) (guards)"],
                            "files": ["tests/ci/test_a.py"]}),
                encoding="utf-8",
            )
            buf = io.StringIO()
            with redirect_stdout(buf):
                rc = triage_main(["--jobs-file", str(jobs_file), "--format", "md"])
            self.assertEqual(rc, 0)
            self.assertIn("stale-test", buf.getvalue())
            self.assertIn("Failure triage", buf.getvalue())

            buf = io.StringIO()
            with redirect_stdout(buf):
                rc = triage_main(["--jobs-file", str(jobs_file)])
            self.assertEqual(rc, 0)
            payload = json.loads(buf.getvalue())
            self.assertEqual(payload["label"], "stale-test")
            self.assertEqual(payload["files"], ["tests/ci/test_a.py"])


    def test_gate_pass_for_script_fixable(self):
        r = classify(["PR Checks"], ["ops/ops/_INDEX.md"])
        self.assertEqual(r["gate"]["outcome"], "pass")
        self.assertTrue(all(r["gate"]["questions"].values()))

    def test_gate_kill_for_infra_and_empty(self):
        r = classify(["PR Tests"], ["apps/core/tests/test_x.py"], "connection timed out")
        self.assertEqual(r["gate"]["outcome"], "kill")
        self.assertFalse(r["gate"]["questions"]["Q2_in_scope"])
        e = classify([], [])
        self.assertEqual(e["gate"]["outcome"], "kill")
        self.assertFalse(e["gate"]["questions"]["Q1_evidence_present"])

    def test_gate_chain_for_security_and_stale_test(self):
        r = classify(["PR CodeQL (python)"], ["apps/core/tests/test_x.py"])
        self.assertEqual(r["gate"]["outcome"], "chain")
        self.assertFalse(r["gate"]["questions"]["Q7_policy_allows_automation"])
        r2 = classify(["PR Checks"], ["tests/ci/test_a.py"])
        self.assertEqual(r2["gate"]["outcome"], "chain")

    def test_gate_downgrade_for_unmapped(self):
        r = classify(["Some Job"], [])
        self.assertEqual(r["gate"]["outcome"], "downgrade")
        self.assertFalse(r["gate"]["questions"]["Q3_confident_route"])

    def test_main_json_flag_alias(self):
        with tempfile.TemporaryDirectory() as td:
            jobs_file = Path(td) / "jobs.json"
            jobs_file.write_text(
                json.dumps({"jobs": ["PR Checks"], "files": ["ops/ops/_INDEX.md"]}),
                encoding="utf-8",
            )
            buf = io.StringIO()
            with redirect_stdout(buf):
                rc = triage_main(["--jobs-file", str(jobs_file), "--json"])
            self.assertEqual(rc, 0)
            self.assertEqual(json.loads(buf.getvalue())["gate"]["outcome"], "pass")


if __name__ == "__main__":
    unittest.main()
