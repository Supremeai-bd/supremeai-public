#!/usr/bin/env python3
"""Unit tests for `scripts/ci/purge_stale_workflow_runs.py` (offline, stdlib only)."""

from __future__ import annotations

import unittest

from purge_stale_workflow_runs import plan_retention


def _run(
    rid: int,
    *,
    wf: str = "unified-pipeline.yml",
    event: str = "pull_request",
    status: str = "completed",
    conclusion: str | None = "success",
    head_sha: str = "a" * 40,
    head_branch: str = "feat/x",
    failed_jobs: list[str] | None = None,
) -> dict:
    item = {
        "id": rid,
        "path": f".github/workflows/{wf}",
        "name": wf,
        "event": event,
        "status": status,
        "conclusion": conclusion,
        "head_sha": head_sha,
        "head_branch": head_branch,
        "created_at": f"2026-12-01T00:{rid // 60:02d}:{rid % 60:02d}Z",
    }
    if failed_jobs is not None:
        item["_failed_jobs"] = failed_jobs
    return item


class TestPurgeStaleWorkflowRuns(unittest.TestCase):
    def test_keeps_newest_10_pr_success_and_pipeline_success_per_workflow(self):
        runs = [_run(i, event="pull_request", conclusion="success") for i in range(1, 16)] + [
            _run(100 + i, event="push", conclusion="success", head_branch="main")
            for i in range(1, 15)
        ]
        to_delete, kept = plan_retention(runs, main_sha="f" * 40, open_prs=[])
        deleted_ids = {r["id"] for r in to_delete}
        # Newest 10 PR success (6..15) kept, oldest 5 (1..5) deleted
        self.assertEqual(deleted_ids & set(range(1, 16)), {1, 2, 3, 4, 5})
        # Newest 10 push success (105..114) kept, oldest 4 (101..104) deleted
        self.assertEqual(deleted_ids & set(range(101, 115)), {101, 102, 103, 104})
        self.assertIn(15, kept)
        self.assertIn(114, kept)

    def test_keeps_oldest_failed_run_plus_tail_and_deletes_middle_duplicates(self):
        runs = [
            _run(
                i,
                event="pull_request",
                conclusion="failure",
                failed_jobs=["1/4 Build & Deploy Web Studio"],
            )
            for i in range(1, 10)
        ]
        to_delete, kept = plan_retention(
            runs, main_sha="f" * 40, open_prs=[], failure_tail=2
        )
        # Oldest (#1) + newest 2 (#8, #9) kept; middle (#2..#7) deleted
        self.assertEqual({r["id"] for r in to_delete}, {2, 3, 4, 5, 6, 7})
        self.assertIn(1, kept)
        self.assertIn(8, kept)
        self.assertIn(9, kept)

    def test_protects_active_current_main_and_open_prs(self):
        main_sha = "m" * 40
        open_sha = "o" * 40
        runs = [
            _run(1, status="in_progress", conclusion=None),
            _run(2, event="push", conclusion="cancelled", head_sha=main_sha),
            _run(3, event="pull_request", conclusion="cancelled", head_sha=open_sha),
            _run(4, event="pull_request", conclusion="cancelled", head_sha="z" * 40),
        ]
        to_delete, kept = plan_retention(
            runs,
            main_sha=main_sha,
            open_prs=[{"head": {"sha": open_sha, "ref": "feat/open"}}],
        )
        self.assertEqual([r["id"] for r in to_delete], [4])
        self.assertTrue({1, 2, 3}.issubset(kept))


if __name__ == "__main__":
    unittest.main()
