#!/usr/bin/env python3
"""Tests for post_merge_watch.py (#627) — pure decide/raise/recover paths + FakeApi."""
from __future__ import annotations

import unittest
import urllib.error
from typing import Any

from post_merge_watch import (
    CI_WORKFLOWS,
    GitHubApi,
    decide,
    ensure_alert_label,
    find_open_alert,
    latest_main_runs,
    raise_alert,
    recover,
    recovery_verdict,
    run,
)

SHA_A = "a" * 40
SHA_B = "b" * 40
OK_RUN = {"id": 1, "run_number": 100, "conclusion": "success", "head_sha": SHA_B,
          "html_url": "https://x/actions/runs/1"}
RED_RUN = {"id": 2, "run_number": 101, "conclusion": "failure", "head_sha": SHA_A,
           "html_url": "https://x/actions/runs/2"}


def owned_body(jobs=("Code Quality",), run=2, sha=SHA_A):
    import hashlib
    import json
    import urllib.parse
    encoded = urllib.parse.quote(json.dumps(list(jobs), separators=(",", ":")), safe="")
    material = "supremeai-bd/supremeai-public|unified-pipeline.yml|" + "|".join(jobs)
    fp = hashlib.sha256(material.encode()).hexdigest()[:16]
    return (f"<!-- post-merge-watch:v1:repo=Supremeai-bd/supremeai-public;fp={fp};workflow=unified-pipeline.yml;"
            f"jobs={encoded};run={run};sha={sha}; -->\n\nbot alert")


class FakeApi(GitHubApi):  # type: ignore[misc]
    """Route-table fake: get/post/patch recorded; no network."""

    def __init__(self, routes: dict[tuple, Any] | None = None) -> None:
        self.routes = routes or {}
        self.posts: list[tuple[str, dict]] = []
        self.patches: list[tuple[str, dict]] = []

    def get(self, path: str, params: dict | None = None) -> Any:
        key = (path, tuple(sorted((params or {}).items())))
        if key in self.routes:
            val = self.routes[key]
            if isinstance(val, Exception):
                raise val
            return val
        # fallback: path-only key (ignore params)
        for (p, _), val in self.routes.items():
            if p == path:
                if isinstance(val, Exception):
                    raise val
                return val
        if path == "/labels":
            raise urllib.error.HTTPError("u", 422, "exists", {}, None)
        return [] if path.endswith("comments") else {}

    def post(self, path: str, payload: dict) -> Any:
        self.posts.append((path, payload))
        if path == "/issues":
            return {"number": 555}
        return {}

    def patch(self, path: str, payload: dict) -> Any:
        self.patches.append((path, payload))
        return {}


def wf_runs(conclusions: dict[str, str]) -> dict[tuple, Any]:
    """routes for /actions/workflows/{wf}/runs (params-aware keys)."""
    routes: dict[tuple, Any] = {}
    for wf, concl in conclusions.items():
        run = dict(OK_RUN if concl == "success" else RED_RUN, conclusion=concl)
        routes[(f"/actions/workflows/{wf}/runs",
                (("branch", "main"), ("per_page", 5), ("status", "completed")))] = {
            "workflow_runs": [dict(run, html_url=f"https://x/actions/runs/{wf}/{concl}")]
        }
    routes[("/actions/runs/1/jobs", (("per_page", 100),))] = {
        "total_count": 1, "jobs": [{"name": "Code Quality", "conclusion": "success"}]}
    routes[("/actions/runs/2/jobs", (("per_page", 100),))] = {
        "total_count": 1, "jobs": [{"name": "Code Quality", "conclusion": "failure"}]}
    routes[(f"/compare/{SHA_A}...{SHA_B}", ())] = {"status": "ahead"}
    return routes


class TestDecide(unittest.TestCase):
    def test_all_green_is_healthy(self):
        action, payload = decide([dict(OK_RUN, workflow="unified-pipeline.yml")])
        self.assertEqual(action, "healthy")
        self.assertEqual(payload["workflow"], "unified-pipeline.yml")

    def test_unified_red_is_alert(self):
        action, payload = decide([
            dict(RED_RUN, workflow="unified-pipeline.yml"),
            dict(OK_RUN, workflow="smart-pr-guard.yml"),
        ])
        self.assertEqual(action, "alert")
        self.assertEqual(payload["conclusion"], "failure")

    def test_smart_guard_red_is_alert(self):
        action, payload = decide([
            dict(OK_RUN, workflow="unified-pipeline.yml"),
            dict(RED_RUN, workflow="smart-pr-guard.yml"),
        ])
        self.assertEqual(action, "alert")

    def test_no_runs_is_unknown(self):
        action, reason = decide([])
        self.assertEqual(action, "unknown")
        self.assertIn("no completed", reason)

    def test_cancelled_and_timed_out_are_red(self):
        for concl in ("cancelled", "timed_out"):
            action, _ = decide([dict(RED_RUN, workflow="unified-pipeline.yml", conclusion=concl)])
            self.assertEqual(action, "alert", concl)


class TestLatestMainRuns(unittest.TestCase):
    def test_picks_latest_completed_per_workflow_in_order(self):
        api = FakeApi(wf_runs({"unified-pipeline.yml": "failure",
                               "smart-pr-guard.yml": "success"}))
        runs = latest_main_runs(api, workflows=("unified-pipeline.yml",
                                                "smart-pr-guard.yml"))
        self.assertEqual([r["workflow"] for r in runs],
                         ["unified-pipeline.yml", "smart-pr-guard.yml"])
        self.assertEqual(runs[0]["conclusion"], "failure")

    def test_missing_workflow_page_is_skipped(self):
        api = FakeApi(wf_runs({"unified-pipeline.yml": "success"}))
        runs = latest_main_runs(api)
        self.assertEqual(len(runs), 1)
        self.assertEqual(runs[0]["workflow"], "unified-pipeline.yml")

    def test_default_scope_is_ci_family_only(self):
        self.assertEqual(CI_WORKFLOWS, ("unified-pipeline.yml",))


class TestAlertPaths(unittest.TestCase):
    def test_creates_issue_when_no_open_alert(self):
        api = FakeApi(wf_runs({"unified-pipeline.yml": "failure",
                               "smart-pr-guard.yml": "success"}))
        code = run(api, sleep=lambda _s: None)
        self.assertEqual(code, 0)
        created = [p for p in api.posts if p[0] == "/issues"]
        self.assertEqual(len(created), 1)
        self.assertIn("ci-failure", created[0][1]["labels"])
        self.assertIn("unified-pipeline.yml", created[0][1]["title"])

    def test_comments_on_existing_open_alert(self):
        routes = wf_runs({"unified-pipeline.yml": "failure",
                          "smart-pr-guard.yml": "success"})
        routes[("/issues", (("labels", "ci-failure"), ("per_page", 100), ("state", "open")))] = [
            {"number": 42, "title": "old", "body": owned_body()}]
        routes[("/issues/42/comments", (("per_page", 100),))] = []
        api = FakeApi(routes)
        code = run(api, sleep=lambda _s: None)
        self.assertEqual(code, 0)
        comments = [p for p in api.posts if p[0] == "/issues/42/comments"]
        self.assertEqual(len(comments), 1)

    def test_dedupe_skips_duplicate_run_comment(self):
        run_url = "https://x/actions/runs/unified-pipeline.yml/failure"
        routes = wf_runs({"unified-pipeline.yml": "failure",
                          "smart-pr-guard.yml": "success"})
        routes[("/issues", (("labels", "ci-failure"), ("per_page", 100), ("state", "open")))] = [
            {"number": 42}]
        routes[("/issues/42/comments", (("per_page", 100),))] = [
            {"body": f"already said {run_url}"}]
        api = FakeApi(routes)
        code = run(api, sleep=lambda _s: None)
        self.assertEqual(code, 0)
        self.assertFalse([p for p in api.posts if p[0] == "/issues/42/comments"])


class TestRecoverPaths(unittest.TestCase):
    def test_green_closes_open_alert(self):
        routes = wf_runs({"unified-pipeline.yml": "success",
                          "smart-pr-guard.yml": "success"})
        routes[("/issues", (("labels", "ci-failure"), ("per_page", 100), ("state", "open")))] = [
            {"number": 42, "body": owned_body()}]
        api = FakeApi(routes)
        code = run(api, sleep=lambda _s: None)
        self.assertEqual(code, 0)
        self.assertIn(("/issues/42", {"state": "closed", "state_reason": "completed"}), api.patches)
        self.assertTrue([p for p in api.posts if p[0] == "/issues/42/comments"])

    def test_green_never_closes_999_or_foreign_ci_failure(self):
        routes = wf_runs({"unified-pipeline.yml": "success"})
        routes[("/issues", (("labels", "ci-failure"), ("per_page", 100), ("state", "open")))] = [
            {"number": 999, "title": "Cross-repo patch conflict", "body": "patch-sha deadbeef"},
            {"number": 998, "title": "Human CI investigation", "body": "no machine marker"},
        ]
        api = FakeApi(routes)
        code = run(api, sleep=lambda _s: None)
        self.assertEqual(code, 0)
        self.assertEqual(api.patches, [])
        self.assertEqual(api.posts, [])

    def test_1007_style_alert_closes_only_when_original_job_is_green(self):
        api = FakeApi(wf_runs({"unified-pipeline.yml": "success"}))
        issue = {"number": 1007, "body": owned_body(("Install Dependencies",))}
        api.routes[("/actions/runs/1/jobs", (("per_page", 100),))] = {
            "total_count": 2,
            "jobs": [{"name": "Install Dependencies", "conclusion": "success"},
                     {"name": "Other", "conclusion": "success"}],
        }
        self.assertEqual(recover(api, issue, dict(OK_RUN, workflow="unified-pipeline.yml")),
                         "closed issue #1007")
        self.assertEqual(api.patches[-1][1]["state_reason"], "completed")

    def test_skipped_original_job_is_not_recovery(self):
        api = FakeApi(wf_runs({"unified-pipeline.yml": "success"}))
        api.routes[("/actions/runs/1/jobs", (("per_page", 100),))] = {
            "total_count": 1, "jobs": [{"name": "Code Quality", "conclusion": "skipped"}]}
        ok, reason = recovery_verdict(api, {"number": 7, "body": owned_body()},
                                      dict(OK_RUN, workflow="unified-pipeline.yml"))
        self.assertFalse(ok)
        self.assertIn("Code Quality", reason)
        self.assertEqual(api.patches, [])

    def test_unrelated_branch_green_is_not_recovery(self):
        api = FakeApi(wf_runs({"unified-pipeline.yml": "success"}))
        api.routes[(f"/compare/{SHA_A}...{SHA_B}", ())] = {"status": "diverged"}
        ok, reason = recovery_verdict(api, {"number": 7, "body": owned_body()},
                                      dict(OK_RUN, workflow="unified-pipeline.yml"))
        self.assertFalse(ok)
        self.assertEqual(reason, "green_sha_not_a_descendant")

    def test_green_without_alert_does_nothing(self):
        api = FakeApi(wf_runs({"unified-pipeline.yml": "success",
                               "smart-pr-guard.yml": "success"}))
        code = run(api, sleep=lambda _s: None)
        self.assertEqual(code, 0)
        self.assertFalse(api.patches)
        self.assertFalse([p for p in api.posts if p[0] == "/issues"])


class TestInfraErrors(unittest.TestCase):
    def test_api_error_retries_then_exits_1(self):
        calls = {"n": 0}

        class FlakyApi(FakeApi):
            def get(self, path: str, params: dict | None = None) -> Any:
                calls["n"] += 1
                raise urllib.error.URLError("boom")

        sleeps: list[float] = []
        code = run(FlakyApi(), sleep=sleeps.append)
        self.assertEqual(code, 1)
        self.assertEqual(calls["n"], 2)
        self.assertEqual(sleeps, [5])

    def test_unknown_does_not_alert(self):
        api = FakeApi({})
        code = run(api, sleep=lambda _s: None)
        self.assertEqual(code, 0)
        self.assertFalse(api.posts)


class TestLabelHelper(unittest.TestCase):
    def test_ensure_label_ignores_422(self):
        class LabeledApi(FakeApi):
            def post(self, path: str, payload: dict) -> Any:
                if path == "/labels":
                    raise urllib.error.HTTPError("u", 422, "exists", {}, None)
                return super().post(path, payload)

        ensure_alert_label(LabeledApi())  # no raise

    def test_ensure_label_propagates_other_errors(self):
        class BrokenApi(FakeApi):
            def post(self, path: str, payload: dict) -> Any:
                if path == "/labels":
                    raise urllib.error.HTTPError("u", 403, "nope", {}, None)
                return super().post(path, payload)

        with self.assertRaises(urllib.error.HTTPError):
            ensure_alert_label(BrokenApi())


class TestGitHubApiUrl(unittest.TestCase):
    """Regression: _request বাধ্যতামূলকভাবে /repos/{repo} prefix বসায় (#627)।"""

    def test_request_paths_include_repo_prefix(self):
        import io
        import urllib.request
        from unittest import mock

        seen: list[str] = []

        class FakeResp(io.BytesIO):
            def __enter__(self): return self
            def __exit__(self, *a): return False

        def fake_urlopen(req, timeout=None):
            seen.append(req.full_url)
            return FakeResp(b'{"workflow_runs": []}')

        api = GitHubApi("owner/repo", "tok")
        with mock.patch.object(urllib.request, "urlopen", fake_urlopen):
            api.get("/actions/workflows/unified-pipeline.yml/runs",
                    params={"branch": "main"})
            api.post("/issues", {"title": "x"})
        self.assertTrue(seen[0].startswith(
            "https://api.github.com/repos/owner/repo/actions/workflows/"))
        self.assertTrue(seen[1].startswith("https://api.github.com/repos/owner/repo/issues"))


class TestFindAlert(unittest.TestCase):
    def test_skips_pull_requests(self):
        routes = {("/issues", (("labels", "ci-failure"), ("per_page", 100), ("state", "open"))): [
            {"number": 1, "pull_request": {}},
            {"number": 2, "body": owned_body()},
        ]}
        self.assertEqual(find_open_alert(FakeApi(routes))["number"], 2)


if __name__ == "__main__":
    unittest.main()
