#!/usr/bin/env python3
"""B4 guarded Public lifecycle + fail-closed frontend parity tests."""
from __future__ import annotations

import copy
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

from public_lifecycle_action import execute, state_matches

ROOT = Path(__file__).resolve().parents[2]
VERIFIER = ROOT / "scripts/verify-cross-repo-contracts.mjs"
SHA = "a" * 40


class FakePublicApi:
    def __init__(self, **overrides):
        self.issue = {"number": 814, "title": "Complete work", "state": "open", "state_reason": None,
                      "body": "<!-- cross-repo-sync:pair=abc123def456,src=Supremeai-bd/supremeai-public#814 -->",
                      "labels": [], **overrides}
        self.comments = []
        self.writes = []

    def __call__(self, method, path, payload=None):
        if method == "GET" and path == "/issues/814":
            return copy.deepcopy(self.issue)
        if method == "GET" and "/comments?" in path:
            return copy.deepcopy(self.comments) if "page=1" in path else []
        self.writes.append((method, path, payload))
        if method == "PATCH":
            self.issue.update(payload)
            if payload.get("state") == "open":
                self.issue["state_reason"] = "reopened"
        if method == "POST":
            self.comments.append({"id": len(self.comments) + 1, **payload})
        return copy.deepcopy(self.issue)


def digest(**changes):
    action = {"issue": 814, "action": "close", "evidence_marker": "a4:814:merged", "intent": "full",
              "reference": "Fixes", "expected": {"state": "open", "title": "Complete work"},
              "evidence": {"merge_sha": SHA, "checks_green": True, "acceptance_complete": True,
                           "checks": [{"name": "CI", "conclusion": "success"}]}}
    action.update(changes)
    return {"schemaVersion": "1.0", "digest_sha": SHA, "actions": [action]}


class LifecycleTests(unittest.TestCase):
    def test_open_reopened_reason_is_valid(self):
        self.assertTrue(state_matches({"state": "open", "state_reason": "reopened"}, "open"))
        api = FakePublicApi(state_reason="reopened")
        item = {"issue": 814, "action": "retitle", "title": "Aligned", "evidence_marker": "a4:814:title",
                "expected": {"state": "open", "title": "Complete work"}}
        rows = execute({"digest_sha": SHA, "actions": [item]}, {814}, True, api)
        self.assertEqual(rows[0]["after_state_reason"], "reopened")
        self.assertEqual(api.issue["title"], "Aligned")
        self.assertIn("cross-repo-sync:pair=", api.issue["body"])
        closed = FakePublicApi(state="closed", state_reason="completed")
        reopen = {"issue": 814, "action": "reopen", "evidence_marker": "a4:814:reopen",
                  "expected": {"state": "closed", "state_reason": "completed"}}
        rows = execute({"digest_sha": SHA, "actions": [reopen]}, {814}, True, closed)
        self.assertEqual((rows[0]["after_state"], rows[0]["after_state_reason"]), ("open", "reopened"))

    def test_full_intent_green_close_and_idempotent_retry(self):
        api = FakePublicApi()
        original_body = api.issue["body"]
        first = execute(digest(), {814}, True, api)
        self.assertEqual(first[0]["status"], "applied")
        self.assertEqual((api.issue["state"], api.issue["state_reason"]), ("closed", "completed"))
        self.assertEqual(api.issue["body"], original_body)
        writes = len(api.writes)
        second = execute(digest(), {814}, True, api)
        self.assertEqual(second[0]["status"], "already_applied")
        self.assertEqual(len(api.writes), writes)

    def test_partial_refs_red_reopen_and_epic_stay_open(self):
        cases = [
            ({"reference": "Refs"}, {}),
            ({"intent": "partial"}, {}),
            ({"evidence": {"merge_sha": SHA, "checks_green": False, "acceptance_complete": True,
                           "checks": [{"conclusion": "failure"}]}}, {}),
            ({}, {"state_reason": "reopened"}),
            ({}, {"labels": [{"name": "type:epic"}]}),
        ]
        for action, issue in cases:
            with self.subTest(action=action, issue=issue):
                api = FakePublicApi(**issue)
                rows = execute(digest(**action), {814}, True, api)
                self.assertEqual(rows[0]["status"], "kept_open")
                self.assertEqual(api.issue["state"], "open")
                self.assertEqual(api.writes, [])

    def test_exact_allowlist_and_dry_run_are_mandatory(self):
        api = FakePublicApi()
        with self.assertRaises(ValueError):
            execute(digest(), set(), True, api)
        rows = execute(digest(), {814}, False, api)
        self.assertEqual(rows[0]["status"], "would_apply")
        self.assertEqual(api.writes, [])

    def test_comment_receipt_redacts_secret(self):
        api = FakePublicApi()
        item = {"issue": 814, "action": "comment", "evidence_marker": "a4:814:note",
                "comment": "token ghp_" + "A1b2C3d4" * 4}
        execute({"digest_sha": SHA, "actions": [item]}, {814}, True, api)
        self.assertNotIn("ghp_", api.comments[0]["body"])
        self.assertIn("[REDACTED_SECRET]", api.comments[0]["body"])


class FrontendParityTests(unittest.TestCase):
    def test_real_public_src_has_nonzero_coverage(self):
        out = subprocess.check_output(["node", str(VERIFIER), "--frontend-only"], cwd=ROOT, text=True)
        report = json.loads(out)
        self.assertGreater(report["filesScanned"], 100)
        self.assertGreater(report["callsScanned"], 0)

    def test_zero_calls_and_route_drift_fail_closed(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "src").mkdir()
            no_files = subprocess.run(["node", str(VERIFIER), "--frontend-only"], cwd=root, capture_output=True)
            self.assertNotEqual(no_files.returncode, 0)
            self.assertIn("files=0", no_files.stderr.decode())
            (root / "src/app.ts").write_text("export const x = 1;\n")
            zero = subprocess.run(["node", str(VERIFIER), "--frontend-only"], cwd=root, capture_output=True)
            self.assertNotEqual(zero.returncode, 0)
            self.assertIn("calls=0", zero.stderr.decode())
            (root / "src/app.ts").write_text("export const f = (id) => fetch(`/api/chat/${id}`);\n")
            artifact = root / "routes.json"
            artifact.write_text(json.dumps({"sha": SHA, "routes": ["/api/chat/:id"]}))
            ok = subprocess.run(["node", str(VERIFIER), "--frontend-only"], cwd=root,
                                env={**os.environ, "CORE_ROUTE_ARTIFACT": str(artifact)}, capture_output=True)
            self.assertEqual(ok.returncode, 0, ok.stderr)
            report_path = root / "coverage.json"
            artifact.write_text(json.dumps({"sha": SHA, "routes": ["/api/other"]}))
            bad = subprocess.run(["node", str(VERIFIER), "--frontend-only"], cwd=root,
                                 env={**os.environ, "CORE_ROUTE_ARTIFACT": str(artifact),
                                      "FRONTEND_COVERAGE_REPORT": str(report_path)}, capture_output=True)
            self.assertNotEqual(bad.returncode, 0)
            self.assertEqual(len(json.loads(report_path.read_text())["uncovered"]), 1)
            artifact.write_text(json.dumps({"sha": SHA, "routes": [{}]}))
            malformed = subprocess.run(["node", str(VERIFIER), "--frontend-only"], cwd=root,
                                       env={**os.environ, "CORE_ROUTE_ARTIFACT": str(artifact)}, capture_output=True)
            self.assertNotEqual(malformed.returncode, 0)


if __name__ == "__main__":
    unittest.main()
