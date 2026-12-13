#!/usr/bin/env python3
"""B5 agent preflight tests: hermetic versions and strictly read-only GitHub calls."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from agent_preflight import github_checks, local_checks

REPO = "Supremeai-bd/supremeai-public"


class AgentPreflightTests(unittest.TestCase):
    def _root(self):
        root = Path(tempfile.mkdtemp(prefix="agent-preflight-"))
        (root / ".github").mkdir()
        (root / ".nvmrc").write_text("24\n")
        (root / ".github/python-version").write_text("3.12\n")
        (root / "node_modules/.bin").mkdir(parents=True)
        (root / "node_modules/.bin/prettier").write_text("")
        return root

    def _local_runner(self, node="v24.1.0", python="Python 3.12.2"):
        def run(cmd, cwd):
            if cmd[:2] == ["node", "--version"]:
                return 0, node
            if cmd[:2] == ["python3", "--version"]:
                return 0, python
            if cmd[:2] == ["git", "status"]:
                return 0, ""
            if cmd[:3] == ["git", "rev-list", "--count"]:
                return 0, "0"
            return 0, "ok"
        return run

    def test_local_runtime_pin_dependency_contract(self):
        rows = local_checks(self._root(), self._local_runner())
        self.assertTrue(all(r["status"] == "PASS" for r in rows), rows)
        bad = {r["name"]: r["status"] for r in local_checks(self._root(), self._local_runner(node="v22.22.3"))}
        self.assertEqual(bad["node24"], "BLOCKED")

    def _gh_runner(self, prs, commands):
        def run(cmd, cwd):
            commands.append(cmd)
            assert cmd[:2] == ["gh", "api"] and "-X" not in cmd and "-f" not in cmd
            path = cmd[2]
            if path == f"repos/{REPO}":
                return 0, json.dumps({"permissions": {"pull": True, "push": True}})
            if path == f"repos/{REPO}/issues/1009":
                return 0, json.dumps({"number": 1009, "state": "open", "labels": [], "assignees": []})
            if "/comments?" in path or "/files?" in path:
                return 0, "[]"
            if "/pulls?state=open" in path:
                return 0, json.dumps([] if "page=2" in path else prs)
            raise AssertionError(path)
        return run

    def test_read_only_permission_and_no_probe_mutation(self):
        commands = []
        rows = github_checks(REPO, 1009, "arena-a", ["scripts/ci/a.py"], self._root(),
                             self._gh_runner([], commands))
        self.assertTrue(all(r["status"] == "PASS" for r in rows), rows)
        self.assertTrue(all(c[:2] == ["gh", "api"] for c in commands))

    def test_newer_foreign_claim_beats_my_old_claim_without_assignee(self):
        events = [
            {"created_at": "2026-12-13T20:00:00Z", "body": "<!-- atomic-claim:issue=1009,agent=arena-a,ts=1,ttl=30m -->"},
            {"created_at": "2026-12-13T20:01:00Z", "body": "<!-- atomic-claim:issue=1009,agent=arena-b,ts=2,ttl=30m -->"},
        ]
        own_newer = [{**events[0], "created_at": "2026-12-13T20:02:00Z"}, events[1]]
        for ordered, expected in ((events, "BLOCKED"), (own_newer, "PASS")):
            def run(cmd, cwd):
                if "/comments?" in cmd[2]:
                    return 0, json.dumps(ordered)
                if cmd[2] == f"repos/{REPO}/issues/1009":
                    return 0, json.dumps({"number": 1009, "state": "open", "labels": [{"name": "status:claimed"}], "assignees": []})
                return self._gh_runner([], [])(cmd, cwd)
            rows = {r["name"]: r["status"] for r in github_checks(REPO, 1009, "arena-a", [], self._root(), run)}
            self.assertEqual(rows["claim-collision"], expected)

    def test_open_pr_reference_and_file_overlap_block_before_claim(self):
        commands = []
        prs = [{"number": 1010, "title": "CI", "body": "Refs #1009"}]

        def run(cmd, cwd):
            commands.append(cmd)
            if "/files?" in cmd[2] and "page=1" in cmd[2]:
                return 0, json.dumps([{"filename": "scripts/ci/a.py"}])
            return self._gh_runner(prs, commands)(cmd, cwd)

        rows = {r["name"]: r["status"] for r in github_checks(
            REPO, 1009, "arena-a", ["scripts/ci/a.py"], self._root(), run)}
        self.assertEqual(rows["pr-reference-collision"], "BLOCKED")
        self.assertEqual(rows["file-collision"], "BLOCKED")


if __name__ == "__main__":
    unittest.main()
