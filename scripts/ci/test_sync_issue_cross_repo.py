#!/usr/bin/env python3
"""Unit tests for scripts/ci/sync_issue_cross_repo.py (Issue #310 / supremeai#1071)."""

from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import sync_issue_cross_repo as sync_mod  # noqa: E402


class InMemoryGitHubApi:
    """Hermetic in-memory GitHub Issues API mock for deterministic sync & claim tests."""

    def __init__(self) -> None:
        self.issues: dict[str, dict[int, dict[str, Any]]] = {
            sync_mod.SSOT_REPO: {},
            sync_mod.PUBLIC_REPO: {},
        }
        self.comments: dict[tuple[str, int], list[dict[str, Any]]] = {}
        self.patch_calls = 0

    def add_issue(
        self,
        repo: str,
        number: int,
        title: str,
        body: str = "",
        labels: list[str] | None = None,
        state: str = "open",
    ) -> dict[str, Any]:
        obj = {
            "number": number,
            "title": title,
            "body": body,
            "labels": [{"name": lbl} for lbl in (labels or [])],
            "state": state,
            "html_url": f"https://github.com/{repo}/issues/{number}",
        }
        self.issues.setdefault(repo, {})[number] = obj
        return obj

    def __call__(
        self, url: str, method: str = "GET", data: dict[str, Any] | None = None
    ) -> tuple[int, Any]:
        prefix = "https://api.github.com/repos/"
        rest = url[len(prefix) :].split("?", 1)[0]
        parts = rest.split("/")
        repo = f"{parts[0]}/{parts[1]}"

        if len(parts) == 3 and parts[2] == "issues":
            if method == "GET":
                return 200, list(self.issues.get(repo, {}).values())
            if method == "POST" and data:
                repo_map = self.issues.setdefault(repo, {})
                next_num = (max(repo_map.keys()) + 1) if repo_map else 1
                created = self.add_issue(
                    repo,
                    next_num,
                    str(data.get("title") or ""),
                    str(data.get("body") or ""),
                    list(data.get("labels") or []),
                )
                return 201, created

        if len(parts) == 4 and parts[2] == "issues":
            num = int(parts[3])
            issue = self.issues.get(repo, {}).get(num)
            if not issue:
                return 404, {"error": "not found"}
            if method == "GET":
                return 200, issue
            if method == "PATCH" and data:
                self.patch_calls += 1
                if "title" in data:
                    issue["title"] = data["title"]
                if "body" in data:
                    issue["body"] = data["body"]
                if "labels" in data:
                    issue["labels"] = [{"name": lbl} for lbl in data["labels"]]
                if "state" in data:
                    issue["state"] = data["state"]
                return 200, issue

        if len(parts) == 5 and parts[2] == "issues" and parts[4] == "comments":
            num = int(parts[3])
            key = (repo, num)
            if method == "GET":
                return 200, list(self.comments.get(key, []))
            if method == "POST" and data:
                entry = {"body": str(data.get("body") or "")}
                self.comments.setdefault(key, []).append(entry)
                return 201, entry

        return 500, {"error": f"Unhandled mock route: {method} {url}"}


class SyncIssueCrossRepoTests(unittest.TestCase):
    def test_pair_id_is_order_independent(self) -> None:
        forward = sync_mod.compute_pair_id(
            "Supremeai-bd/supremeai", 1071, "Supremeai-bd/supremeai-public", 310
        )
        reverse = sync_mod.compute_pair_id(
            "Supremeai-bd/supremeai-public", 310, "Supremeai-bd/supremeai", 1071
        )
        self.assertEqual(forward, reverse)
        self.assertEqual(len(forward), 12)

    def test_marker_roundtrip_and_upsert(self) -> None:
        marker = sync_mod.format_sync_marker(
            "17ac76013ec6",
            "Supremeai-bd/supremeai",
            1071,
            "Supremeai-bd/supremeai-public",
            310,
        )
        body = sync_mod.upsert_sync_marker("## সমস্যা\nবিস্তারিত বিবরণ", marker)
        parsed = sync_mod.parse_sync_marker(body)
        self.assertIsNotNone(parsed)
        assert parsed is not None
        self.assertEqual(parsed["pair"], "17ac76013ec6")
        self.assertEqual(parsed["src_repo"], "Supremeai-bd/supremeai")
        self.assertEqual(parsed["src_num"], 1071)
        self.assertEqual(parsed["peer_repo"], "Supremeai-bd/supremeai-public")
        self.assertEqual(parsed["peer_num"], 310)

    def test_sanitizes_tokens_across_visibility_boundary(self) -> None:
        fake_pat = "ghp_" + ("A1b2C3d4" * 3)
        fake_bearer = "Bearer " + ("Zx9Yw8Vu7Ts6" * 2)
        cleaned = sync_mod.sanitize_cross_repo_text(f"Leaked {fake_pat} and {fake_bearer}")
        self.assertNotIn("ghp_", cleaned)
        self.assertEqual(cleaned.count("[REDACTED_SECRET]"), 2)

    def test_desired_labels_syncs_priority_and_status_only(self) -> None:
        desired = sync_mod.compute_desired_labels(
            source_labels=["P1-high", "status:unclaimed", "area:ci"],
            target_existing_labels=["enhancement"],
            title="[P1] CI গার্ড",
            add_mirror_label=True,
        )
        self.assertEqual(
            desired,
            ["P1-high", "cross-repo-mirror", "enhancement", "status:unclaimed"],
        )

    def test_creates_mirror_idempotently_and_propagates_close(self) -> None:
        api = InMemoryGitHubApi()
        api.add_issue(
            sync_mod.SSOT_REPO,
            1071,
            "[P0] দুই রেপোর ইস্যু রিয়েল-টাইম অটো-সিঙ্ক",
            "মূল বিবরণ",
            labels=["P0-critical", "status:unclaimed", "area:ci"],
        )
        res1 = sync_mod.sync_single_issue(
            sync_mod.SSOT_REPO, 1071, verify_honest=True, api_fn=api
        )
        self.assertEqual(res1["action"], "created")
        self.assertEqual(res1["peer"], f"{sync_mod.PUBLIC_REPO}#1")

        patches_before = api.patch_calls
        res2 = sync_mod.sync_single_issue(
            sync_mod.SSOT_REPO, 1071, verify_honest=True, api_fn=api
        )
        self.assertEqual(res2["action"], "noop")
        self.assertEqual(api.patch_calls, patches_before)

        # Rename source title + close -> peer still matched via body marker and closed!
        api.issues[sync_mod.SSOT_REPO][1071]["title"] = "[P0] আপডেটেড শিরোনাম"
        api.issues[sync_mod.SSOT_REPO][1071]["state"] = "closed"
        res3 = sync_mod.sync_single_issue(
            sync_mod.SSOT_REPO, 1071, verify_honest=True, api_fn=api
        )
        self.assertEqual(res3["action"], "updated")
        self.assertEqual(api.issues[sync_mod.PUBLIC_REPO][1]["state"], "closed")
        self.assertEqual(
            api.issues[sync_mod.PUBLIC_REPO][1]["title"], "[P0] আপডেটেড শিরোনাম"
        )

    def test_atomic_claim_blocks_duplicate_agent_with_409_conflict(self) -> None:
        api = InMemoryGitHubApi()
        api.add_issue(sync_mod.SSOT_REPO, 500, "[P1] Shared sync bug", "Details")
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 500, api_fn=api)

        code1, claim1 = sync_mod.check_or_claim_atomic(
            sync_mod.SSOT_REPO, 500, agent_id="agent-alpha", apply_claim=True, api_fn=api
        )
        self.assertEqual(code1, 200)
        self.assertFalse(claim1["conflict"])

        # Agent-beta tries to claim the mirrored public issue -> 409 Conflict!
        code2, claim2 = sync_mod.check_or_claim_atomic(
            sync_mod.PUBLIC_REPO, 1, agent_id="agent-beta", apply_claim=True, api_fn=api
        )
        self.assertEqual(code2, 409)
        self.assertTrue(claim2["conflict"])
        self.assertEqual(claim2["claimedBy"], "agent-alpha")

    def test_bilingual_duplicate_detection_flags_near_identical_issues(self) -> None:
        api = InMemoryGitHubApi()
        api.add_issue(
            sync_mod.SSOT_REPO,
            1029,
            "[P1] রিয়েল-টাইম সিঙ্ক /api/v1/sync প্রোডাকশনে ৪০৪ রিটার্ন করছে",
            "ক্লায়েন্ট থেকে /api/v1/sync এ কল করলে প্রোডাকশনে ৪০৪ এরর আসে।",
            labels=["P1-high"],
        )
        api.add_issue(
            sync_mod.PUBLIC_REPO,
            288,
            "[P1] রিয়েল-টাইম সিঙ্ক /api/v1/sync প্রোডাকশনে ৪০৪ রিটার্ন করছে",
            "ক্লায়েন্ট থেকে /api/v1/sync এ কল করলে প্রোডাকশনে ৪০৪ এরর আসে।",
            labels=["P1-high"],
        )
        res = sync_mod.sync_single_issue(sync_mod.PUBLIC_REPO, 288, api_fn=api)
        self.assertEqual(len(res["duplicates"]), 1)
        self.assertGreaterEqual(res["duplicates"][0]["similarity"], 0.86)


if __name__ == "__main__":
    unittest.main()
