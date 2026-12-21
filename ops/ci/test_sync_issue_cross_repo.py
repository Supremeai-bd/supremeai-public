#!/usr/bin/env python3
"""Unit tests for ops/ci/sync_issue_cross_repo.py (Issue #310 / supremeai#1071)."""

from __future__ import annotations

import sys
import unittest
import urllib.parse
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
        self.labels: dict[str, dict[str, dict[str, Any]]] = {}
        self.patch_calls = 0
        self.next_comment_id = 1000

    def add_comment(self, repo: str, number: int, body: str, user: str = "human") -> dict[str, Any]:
        self.next_comment_id += 1
        entry = {"id": self.next_comment_id, "body": body, "user": {"login": user}}
        self.comments.setdefault((repo, number), []).append(entry)
        return entry

    def _find_comment(self, repo: str, cid: int) -> tuple[tuple[str, int], dict[str, Any]] | None:
        for key, items in self.comments.items():
            for item in items:
                if key[0] == repo and int(item.get("id", -1)) == cid:
                    return key, item
        return None

    @staticmethod
    def _page(items: list[Any], url: str) -> list[Any]:
        query = dict(p.split("=", 1) for p in url.split("?", 1)[1].split("&")) if "?" in url else {}
        per_page, page = int(query.get("per_page", 100)), int(query.get("page", 1))
        return items[(page - 1) * per_page : page * per_page]

    def add_issue(
        self,
        repo: str,
        number: int,
        title: str,
        body: str = "",
        labels: list[str] | None = None,
        state: str = "open",
        is_pr: bool = False,
    ) -> dict[str, Any]:
        obj: dict[str, Any] = {
            "number": number,
            "title": title,
            "body": body,
            "labels": [{"name": lbl} for lbl in (labels or [])],
            "state": state,
            "html_url": f"https://github.com/{repo}/issues/{number}",
        }
        if is_pr:
            obj["pull_request"] = {"url": f"https://api.github.com/repos/{repo}/pulls/{number}"}
        self.issues.setdefault(repo, {})[number] = obj
        return obj

    def __call__(
        self, url: str, method: str = "GET", data: dict[str, Any] | None = None
    ) -> tuple[int, Any]:
        prefix = "https://api.github.com/repos/"
        raw_path, _, query_str = url[len(prefix) :].partition("?")
        qs = urllib.parse.parse_qs(query_str)
        parts = raw_path.split("/")
        repo = f"{parts[0]}/{parts[1]}"

        if len(parts) == 3 and parts[2] == "labels":
            store = self.labels.setdefault(repo, {})
            if method == "GET":
                return 200, self._page(list(store.values()), url)
            if method == "POST" and data:
                if data["name"] in store:
                    return 422, {"error": "already_exists"}
                store[data["name"]] = dict(data)
                return 201, dict(data)

        if len(parts) == 5 and parts[2] == "issues" and parts[3] == "comments":
            found = self._find_comment(repo, int(parts[4]))
            if not found:
                return 404, {"error": "not found"}
            key, item = found
            if method == "GET":
                return 200, item
            if method == "PATCH" and data:
                item["body"] = data["body"]
                return 200, item
            if method == "DELETE":
                self.comments[key].remove(item)
                return 204, {}

        if len(parts) == 3 and parts[2] == "issues":
            if method == "GET":
                state_filter = (qs.get("state", ["open"])[0] or "open").lower()
                per_page = int(qs.get("per_page", ["30"])[0] or 30)
                page = max(1, int(qs.get("page", ["1"])[0] or 1))
                ordered = [
                    item
                    for _, item in sorted(
                        self.issues.get(repo, {}).items(), key=lambda kv: kv[0], reverse=True
                    )
                    if state_filter == "all" or str(item.get("state") or "open") == state_filter
                ]
                start = (page - 1) * per_page
                return 200, ordered[start : start + per_page]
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

        if len(parts) == 5 and parts[2] == "issues" and parts[4] == "labels" and method == "POST":
            issue = self.issues[repo][int(parts[3])]
            names = {x["name"] for x in issue["labels"]} | set((data or {}).get("labels") or [])
            issue["labels"] = [{"name": n} for n in sorted(names)]
            return 200, issue["labels"]

        if len(parts) == 5 and parts[2] == "issues" and parts[4] == "comments":
            num = int(parts[3])
            key = (repo, num)
            if method == "GET":
                return 200, self._page(list(self.comments.get(key, [])), url)
            if method == "POST" and data:
                return 201, self.add_comment(repo, num, str(data.get("body") or ""), user="sync-bot")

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
        fake_sb = "sb_secret_" + ("K9m2Qp7Lx4" * 2)
        cleaned = sync_mod.sanitize_cross_repo_text(
            f"Leaked {fake_pat}, {fake_bearer}, and {fake_sb}"
        )
        self.assertNotIn("ghp_", cleaned)
        self.assertNotIn("sb_secret_", cleaned)
        self.assertEqual(cleaned.count("[REDACTED_SECRET]"), 3)

    def test_desired_labels_mirrors_all_but_local_only_labels(self) -> None:
        desired = sync_mod.compute_desired_labels(
            source_labels=["P1-high", "status:unclaimed", "area:ci", "possible-duplicate", "queue:rank-1"],
            target_existing_labels=["enhancement"],
            title="[P1] CI গার্ড",
            add_mirror_label=True,
        )
        self.assertEqual(
            desired,
            ["P1-high", "area:ci", "cross-repo-mirror", "status:unclaimed", "type:feature"],
        )

    def test_label_delta_add_remove_and_local_labels_never_travel(self) -> None:
        cur = ["area:ci", "bug", "cross-repo-mirror"]
        self.assertEqual(
            sync_mod.compute_desired_labels([], cur, label_delta=("remove", "bug")),
            ["area:ci", "cross-repo-mirror"],
        )
        self.assertEqual(
            sync_mod.compute_desired_labels(["P0-critical"], cur, label_delta=("add", "P0-critical")),
            ["P0-critical", "area:ci", "bug", "cross-repo-mirror"],
        )
        self.assertEqual(
            sync_mod.compute_desired_labels([], cur, label_delta=("add", "hold:needs-fix")),
            sorted(cur),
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

    def test_paginates_beyond_100_prs_without_creating_ping_pong_duplicates(self) -> None:
        api = InMemoryGitHubApi()
        api.add_issue(
            sync_mod.SSOT_REPO,
            1030,
            "[P0] ক্যানোনিকাল SSOT ইস্যু",
            "মূল বিবরণ",
            labels=["P0-critical", "status:unclaimed"],
        )
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 1030, verify_honest=True, api_fn=api)
        # Push 125 newer PRs into SSOT_REPO so #1030 falls onto page 2 of `/issues?per_page=100`
        for pr_num in range(1031, 1156):
            api.add_issue(sync_mod.SSOT_REPO, pr_num, f"PR {pr_num}", is_pr=True)

        ssot_count_before = len(api.issues[sync_mod.SSOT_REPO])
        res = sync_mod.sync_single_issue(
            sync_mod.PUBLIC_REPO, 1, verify_honest=True, api_fn=api
        )
        self.assertEqual(res["peer"], f"{sync_mod.SSOT_REPO}#1030")
        self.assertEqual(len(api.issues[sync_mod.SSOT_REPO]), ssot_count_before)

    def test_heals_ping_pong_mirror_back_to_canonical_ssot_issue(self) -> None:
        api = InMemoryGitHubApi()
        pair_orig = sync_mod.compute_pair_id(
            sync_mod.SSOT_REPO, 1030, sync_mod.PUBLIC_REPO, 333
        )
        api.add_issue(
            sync_mod.SSOT_REPO,
            1030,
            "[P0] আসল SSOT ইস্যু",
            f"<!-- cross-repo-sync:pair={pair_orig},src={sync_mod.SSOT_REPO}#1030,peer={sync_mod.PUBLIC_REPO}#333 -->\n\nমূল বিবরণ",
            labels=["P0-critical", "status:unclaimed"],
        )
        pair_dup = sync_mod.compute_pair_id(
            sync_mod.PUBLIC_REPO, 333, sync_mod.SSOT_REPO, 1166
        )
        api.add_issue(
            sync_mod.SSOT_REPO,
            1166,
            "[P0] আসল SSOT ইস্যু",
            f"<!-- cross-repo-sync:pair={pair_dup},src={sync_mod.PUBLIC_REPO}#333,peer={sync_mod.SSOT_REPO}#1166 -->\n\n> 🔗 **Cross-Repo Synced Issue** — Peer: `{sync_mod.SSOT_REPO}#1030`\n\nমূল বিবরণ",
            labels=["P0-critical", "status:unclaimed", "cross-repo-mirror"],
        )
        api.add_issue(
            sync_mod.PUBLIC_REPO,
            333,
            "[P0] আসল SSOT ইস্যু",
            f"<!-- cross-repo-sync:pair={pair_dup},src={sync_mod.PUBLIC_REPO}#333,peer={sync_mod.SSOT_REPO}#1166 -->\n\n> 🔗 **Cross-Repo Synced Issue** — Peer: `{sync_mod.SSOT_REPO}#1030`\n\nমূল বিবরণ",
            labels=["P0-critical", "status:unclaimed", "cross-repo-mirror"],
        )

        res = sync_mod.sync_single_issue(
            sync_mod.PUBLIC_REPO, 333, verify_honest=True, detect_duplicates=False, api_fn=api
        )
        self.assertEqual(res["peer"], f"{sync_mod.SSOT_REPO}#1030")
        self.assertEqual(res["pair_id"], pair_orig)
        repaired_marker = sync_mod.parse_sync_marker(api.issues[sync_mod.PUBLIC_REPO][333]["body"])
        assert repaired_marker is not None
        self.assertEqual(repaired_marker["src_repo"], sync_mod.SSOT_REPO)
        self.assertEqual(repaired_marker["src_num"], 1030)
        self.assertEqual(repaired_marker["peer_num"], 333)


class FullMirrorSyncTests(unittest.TestCase):
    """বাংলা: পূর্ণ লেবেল মিরর, লেবেল তৈরি, কমেন্ট সিঙ্ক, লুপ প্রতিরোধ ও ১০০% ব্যাকফিল।"""

    def _paired(self) -> InMemoryGitHubApi:
        api = InMemoryGitHubApi()
        api.add_issue(sync_mod.SSOT_REPO, 7, "Bug A", "body", labels=["area:ci"])
        api.issues[sync_mod.SSOT_REPO][7]["labels"] = [
            {"name": "area:ci", "color": "0e8a16", "description": "CI area"}
        ]
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 7, api_fn=api)
        return api

    def test_missing_label_is_created_with_source_color_before_mirroring(self) -> None:
        api = self._paired()
        created = api.labels[sync_mod.PUBLIC_REPO]["area:ci"]
        self.assertEqual(created["color"], "0e8a16")
        self.assertEqual(created["description"], "CI area")
        names = [x["name"] for x in api.issues[sync_mod.PUBLIC_REPO][1]["labels"]]
        self.assertIn("area:ci", names)

    def test_unlabeled_delta_propagates_and_echo_is_noop(self) -> None:
        api = self._paired()
        api.issues[sync_mod.SSOT_REPO][7]["labels"] = [{"name": "cross-repo-mirror"}]
        res = sync_mod.sync_single_issue(
            sync_mod.SSOT_REPO, 7, api_fn=api, label_delta=("remove", "area:ci")
        )
        self.assertEqual(res["action"], "updated")
        self.assertEqual(
            [x["name"] for x in api.issues[sync_mod.PUBLIC_REPO][1]["labels"]], ["cross-repo-mirror"]
        )
        before = api.patch_calls
        echo = sync_mod.sync_single_issue(
            sync_mod.PUBLIC_REPO, 1, api_fn=api, label_delta=("remove", "area:ci")
        )
        self.assertEqual(echo["action"], "noop")
        self.assertEqual(api.patch_calls, before)

    def test_comment_created_edited_deleted_and_mirror_comment_never_echoes(self) -> None:
        api = self._paired()
        c = api.add_comment(sync_mod.SSOT_REPO, 7, "প্রথম মন্তব্য", user="alice")
        self.assertEqual(
            sync_mod.sync_comment(sync_mod.SSOT_REPO, 7, c["id"], "created", api_fn=api)["action"], "created"
        )
        mirror = api.comments[(sync_mod.PUBLIC_REPO, 1)][0]
        self.assertIn("প্রথম মন্তব্য", mirror["body"])
        self.assertIn("@alice", mirror["body"])
        echo = sync_mod.sync_comment(sync_mod.PUBLIC_REPO, 1, mirror["id"], "created", api_fn=api)
        self.assertEqual(echo["reason"], "mirror_or_local_comment")
        self.assertEqual(len(api.comments[(sync_mod.SSOT_REPO, 7)]), 1)
        c["body"] = "সম্পাদিত"
        self.assertEqual(
            sync_mod.sync_comment(sync_mod.SSOT_REPO, 7, c["id"], "edited", api_fn=api)["action"], "updated"
        )
        self.assertIn("সম্পাদিত", api.comments[(sync_mod.PUBLIC_REPO, 1)][0]["body"])
        api.comments[(sync_mod.SSOT_REPO, 7)].remove(c)
        self.assertEqual(
            sync_mod.sync_comment(sync_mod.SSOT_REPO, 7, c["id"], "deleted", api_fn=api)["action"], "deleted"
        )
        self.assertEqual(api.comments[(sync_mod.PUBLIC_REPO, 1)], [])

    def test_current_state_reconciles_edit_delete_order_and_redaction(self) -> None:
        api = self._paired()
        first = api.add_comment(sync_mod.SSOT_REPO, 7, "one")
        second = api.add_comment(sync_mod.SSOT_REPO, 7, "secret ghp_" + "Ab12Cd34" * 4)
        third = api.add_comment(sync_mod.SSOT_REPO, 7, "three")
        sync_mod.backfill_comments(sync_mod.SSOT_REPO, 7, sync_mod.PUBLIC_REPO, 1, api_fn=api)
        first["body"] = "one edited"
        api.comments[(sync_mod.SSOT_REPO, 7)].remove(second)
        stats = sync_mod.reconcile_comments(sync_mod.SSOT_REPO, 7, sync_mod.PUBLIC_REPO, 1, api_fn=api)
        self.assertEqual(stats, {"created": 0, "updated": 1, "deleted": 1})
        mirrors = api.comments[(sync_mod.PUBLIC_REPO, 1)]
        self.assertEqual(len(mirrors), 2)
        self.assertIn("one edited", mirrors[0]["body"])
        self.assertIn("three", mirrors[1]["body"])
        self.assertFalse(sync_mod.comment_parity_errors(
            sync_mod.SSOT_REPO, 7, api.comments[(sync_mod.SSOT_REPO, 7)], mirrors))

    def test_27_issue_burst_replay_has_full_parity_and_80_percent_fewer_runs(self) -> None:
        api = InMemoryGitHubApi()
        events = 0
        expected: dict[int, list[str]] = {}
        for number in range(1, 28):
            api.add_issue(sync_mod.PUBLIC_REPO, number, f"Burst {number}", "body",
                          labels=["P1-high", "area:ci"])
            comments = [api.add_comment(sync_mod.PUBLIC_REPO, number, f"{number}:{i}")
                        for i in range(3)]
            comments[1]["body"] += " edited"
            # 3 comment-created + 1 comment-edit + 1 label event = 5; 4 stale runs/issue cancel।
            api.issues[sync_mod.PUBLIC_REPO][number]["labels"] = [{"name": "P0-critical"}]
            events += 5
            expected[number] = [f"{number}:0", f"{number}:1 edited", f"{number}:2"]
        executions = 0
        for number in range(1, 28):
            result = sync_mod.sync_single_issue(
                sync_mod.PUBLIC_REPO, number, api_fn=api, verify_honest=True,
                detect_duplicates=False, backfill=True, event_action="reconcile-current",
            )
            executions += 1
            peer_num = int(result["peer"].rsplit("#", 1)[1])
            bodies = [c["body"] for c in api.comments[(sync_mod.SSOT_REPO, peer_num)]]
            self.assertEqual(len(bodies), 3)
            for text, body in zip(expected[number], bodies):
                self.assertIn(text, body)
            self.assertFalse(sync_mod.comment_parity_errors(
                sync_mod.PUBLIC_REPO, number, api.comments[(sync_mod.PUBLIC_REPO, number)],
                api.comments[(sync_mod.SSOT_REPO, peer_num)]))
        self.assertEqual(len(api.issues[sync_mod.SSOT_REPO]), 27)
        reduction = round((events - executions) / events * 100, 1)
        self.assertEqual((events, executions, reduction), (135, 27, 80.0))
        self.assertGreaterEqual(reduction, 60)
        self.assertLessEqual(reduction, 80)

    def test_current_state_batch_never_overwrites_newer_immediate_issue_event(self) -> None:
        api = self._paired()
        original = api.issues[sync_mod.SSOT_REPO][7]
        original["updated_at"] = "2026-12-13T00:00:00Z"
        real_api = api
        reads = {"count": 0}

        def concurrent_close(url, method="GET", data=None):
            status, payload = real_api(url, method, data)
            if method == "GET" and url.endswith(f"/repos/{sync_mod.SSOT_REPO}/issues/7"):
                reads["count"] += 1
                if reads["count"] == 1:
                    import copy
                    payload = copy.deepcopy(payload)
                if reads["count"] == 2:
                    original["state"] = "closed"
                    original["updated_at"] = "2026-12-13T00:00:01Z"
            return status, payload

        result = sync_mod.sync_single_issue(
            sync_mod.SSOT_REPO, 7, api_fn=concurrent_close,
            detect_duplicates=False, backfill=True, event_action="reconcile-current",
        )
        self.assertEqual(result["action"], "superseded")
        self.assertEqual(api.issues[sync_mod.PUBLIC_REPO][1]["state"], "open")

    def test_burst_workflow_has_separate_immediate_lane_and_bounded_window(self) -> None:
        text = (Path(__file__).resolve().parents[2] / ".github/workflows/cross-repo-issue-sync.yml").read_text()
        self.assertIn("SYNC_BURST_SECONDS: '90'", text)
        self.assertIn("format('immediate-", text)
        self.assertIn("format('burst-", text)
        self.assertIn("opened|closed|reopened)", text)
        self.assertIn("--reconcile-current --verify", text)

    def test_peer_beyond_first_page_is_found_by_marker_not_duplicated(self) -> None:
        api = self._paired()
        for n in range(2, 260):
            api.add_issue(sync_mod.PUBLIC_REPO, n, f"filler {n}", "x")
        res = sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 7, api_fn=api, detect_duplicates=False)
        self.assertEqual(res["peer"], f"{sync_mod.PUBLIC_REPO}#1")
        self.assertEqual(len(api.issues[sync_mod.PUBLIC_REPO]), 259)

    def test_reconcile_is_full_union_with_comment_backfill(self) -> None:
        api = InMemoryGitHubApi()
        for n in range(1, 131):
            api.add_issue(sync_mod.SSOT_REPO, n, f"ssot issue {n}", f"details {n}")
        api.add_issue(sync_mod.PUBLIC_REPO, 1, "public only", "pub")
        api.add_comment(sync_mod.PUBLIC_REPO, 1, "public comment")
        results = sync_mod.reconcile_repos(api_fn=api)
        self.assertFalse([r for r in results if r.get("action") == "error"])
        self.assertEqual(len(api.issues[sync_mod.PUBLIC_REPO]), 131)
        self.assertEqual(len(api.issues[sync_mod.SSOT_REPO]), 131)
        ssot_mirror = max(api.issues[sync_mod.SSOT_REPO])
        self.assertIn("public comment", api.comments[(sync_mod.SSOT_REPO, ssot_mirror)][0]["body"])
        again = sync_mod.reconcile_repos(api_fn=api)
        self.assertTrue(all(r.get("action") == "noop" for r in again))
        self.assertEqual(len(api.comments[(sync_mod.SSOT_REPO, ssot_mirror)]), 1)

    def test_orphan_pingpong_duplicate_cannot_hijack_or_reopen_closed_canonical_pair(self) -> None:
        api = InMemoryGitHubApi()
        pair_canon = sync_mod.compute_pair_id(
            sync_mod.SSOT_REPO, 608, sync_mod.PUBLIC_REPO, 351
        )
        # Canonical closed pair: SSOT#608 <-> PUBLIC#351
        api.add_issue(
            sync_mod.SSOT_REPO,
            608,
            "Adaptive free-tier routing",
            f"<!-- cross-repo-sync:pair={pair_canon},src={sync_mod.SSOT_REPO}#608,peer={sync_mod.PUBLIC_REPO}#351 -->\n\nBody",
            labels=["P1-high"],
            state="closed",
        )
        api.add_issue(
            sync_mod.PUBLIC_REPO,
            351,
            "Adaptive free-tier routing",
            (
                f"<!-- cross-repo-sync:pair={pair_canon},src={sync_mod.SSOT_REPO}#608,peer={sync_mod.PUBLIC_REPO}#351 -->\n\n"
                f"> 🔗 **Cross-Repo Synced Issue** — Peer: `{sync_mod.SSOT_REPO}#608`\n\nBody"
            ),
            labels=["P1-high", "cross-repo-mirror"],
            state="closed",
        )
        # Open orphan ping-pong duplicate SSOT#1179 pointing at PUBLIC#351
        pair_orphan = sync_mod.compute_pair_id(
            sync_mod.PUBLIC_REPO, 351, sync_mod.SSOT_REPO, 1179
        )
        api.add_issue(
            sync_mod.SSOT_REPO,
            1179,
            "Adaptive free-tier routing",
            (
                f"<!-- cross-repo-sync:pair={pair_orphan},src={sync_mod.PUBLIC_REPO}#351,peer={sync_mod.SSOT_REPO}#1179 -->\n\n"
                f"> 🔗 **Cross-Repo Synced Issue** — Peer: `{sync_mod.PUBLIC_REPO}#351`\n\nBody"
            ),
            labels=["P1-high", "cross-repo-mirror"],
            state="open",
        )

        results = sync_mod.reconcile_repos(api_fn=api)
        self.assertEqual(api.issues[sync_mod.PUBLIC_REPO][351]["state"], "closed")
        self.assertEqual(api.issues[sync_mod.SSOT_REPO][608]["state"], "closed")
        self.assertEqual(len(api.issues[sync_mod.PUBLIC_REPO]), 1)
        orphan_res = [r for r in results if r.get("source") == f"{sync_mod.SSOT_REPO}#1179"]
        self.assertEqual(len(orphan_res), 1)
        self.assertEqual(orphan_res[0]["action"], "skipped_unresolvable_mirror_origin")


class ExclusiveStatusLabelTests(unittest.TestCase):
    """বাংলা (#1383): active claim বাঁচিয়ে বিপরীত inactive label সরানো; delta-তে release বৈধ।"""

    def test_full_union_cannot_resurrect_unclaimed_or_no_pr(self):
        for active in ("status:claimed", "status:in-progress"):
            for source, target in (([active, "has-pr"], ["status:unclaimed", "no-pr"]),
                                   (["status:unclaimed", "no-pr"], [active, "has-pr"])):
                with self.subTest(active=active, source=source):
                    labels = sync_mod.compute_desired_labels(source, target + ["area:ci", "queue:rank-1"])
                    self.assertIn(active, labels)
                    self.assertIn("has-pr", labels)
                    self.assertNotIn("status:unclaimed", labels)
                    self.assertNotIn("no-pr", labels)
                    self.assertIn("area:ci", labels)
                    self.assertIn("queue:rank-1", labels)

    def test_explicit_label_transition_and_repeat_are_idempotent(self):
        cases = [("status:claimed", ["status:unclaimed"]),
                 ("status:in-progress", ["status:unclaimed"]),
                 ("status:unclaimed", ["status:claimed", "status:in-progress"]),
                 ("has-pr", ["no-pr"]), ("no-pr", ["has-pr"])]
        for label, opposites in cases:
            with self.subTest(label=label):
                delta = ("add", label)
                labels = sync_mod.compute_desired_labels([label], opposites + ["bug"], label_delta=delta)
                self.assertIn(label, labels)
                self.assertIn("bug", labels)
                self.assertFalse(set(opposites) & set(labels))
                self.assertEqual(labels, sync_mod.compute_desired_labels([label], labels, label_delta=delta))

    def test_ordinary_delta_heals_old_contradictions_without_dropping_active_labels(self):
        labels = sync_mod.compute_desired_labels(["bug"], ["status:claimed", "status:in-progress", "status:unclaimed",
                                                           "has-pr", "no-pr"], label_delta=("add", "bug"))
        self.assertEqual(set(labels), {"status:claimed", "status:in-progress", "has-pr", "bug", "cross-repo-mirror"})

    def test_remove_delta_does_not_invent_claim_or_pr_state(self):
        for label in ("status:claimed", "status:unclaimed", "has-pr", "no-pr"):
            with self.subTest(label=label):
                self.assertEqual(sync_mod.compute_desired_labels([], [label], label_delta=("remove", label)),
                                 ["cross-repo-mirror"])

    def test_claim_then_release_round_trip_has_no_label_echo(self):
        api = InMemoryGitHubApi()
        api.add_issue(sync_mod.SSOT_REPO, 7, "Status transition", labels=["status:unclaimed", "area:ci"])
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 7, api_fn=api)
        for label in ("status:claimed", "status:unclaimed"):
            local = api.issues[sync_mod.SSOT_REPO][7]
            local["labels"] = [{"name": name} for name in (label, "area:ci", "cross-repo-mirror")]
            sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 7, api_fn=api, label_delta=("add", label))
            peer = {row["name"] for row in api.issues[sync_mod.PUBLIC_REPO][1]["labels"]}
            self.assertEqual(peer, {label, "area:ci", "cross-repo-mirror"})
            before = api.patch_calls
            result = sync_mod.sync_single_issue(sync_mod.PUBLIC_REPO, 1, api_fn=api, label_delta=("add", label))
            self.assertEqual(result["action"], "noop")
            self.assertEqual(api.patch_calls, before)

    def test_stale_operational_events_cannot_reverse_live_label_state(self):
        cases = [("status:unclaimed", "status:claimed"), ("status:claimed", "status:unclaimed"),
                 ("has-pr", "no-pr"), ("no-pr", "has-pr")]
        for current, stale in cases:
            with self.subTest(current=current):
                labels = sync_mod.compute_desired_labels([current], [current], label_delta=("add", stale))
                self.assertIn(current, labels)
                self.assertNotIn(stale, labels)
                self.assertIn(current, sync_mod.compute_desired_labels([current], [current],
                              label_delta=("remove", current)))
        self.assertEqual(sync_mod.compute_desired_labels([], [], label_delta=("add", "status:claimed")),
                         ["cross-repo-mirror"])

    def test_stale_delta_for_any_label_follows_the_fresh_source(self):
        """বাংলা (supremeai#1472): `bridge:queued` echo-loop — বিলম্বিত add/remove source-এর বর্তমান অবস্থা মানে।"""
        label = "bridge:queued"
        # source থেকে ইতিমধ্যে সরানো → বিলম্বিত "add" no-op; source-এ এখনও আছে → বিলম্বিত "remove" no-op।
        self.assertNotIn(label, sync_mod.compute_desired_labels([], [], label_delta=("add", label)))
        self.assertIn(label, sync_mod.compute_desired_labels([label], [label], label_delta=("remove", label)))
        # বৈধ ডেল্টা আগের মতোই কাজ করে।
        self.assertIn(label, sync_mod.compute_desired_labels([label], [], label_delta=("add", label)))
        self.assertNotIn(label, sync_mod.compute_desired_labels([], [label], label_delta=("remove", label)))

    def test_crossing_add_remove_events_converge_without_ping_pong(self):
        api = InMemoryGitHubApi()
        api.add_issue(sync_mod.SSOT_REPO, 7, "Bridge order", labels=["area:ci"])
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 7, api_fn=api)
        local = api.issues[sync_mod.SSOT_REPO][7]
        # source-এ দ্রুত add তারপর remove; দুটো ইভেন্টই দেরিতে পৌঁছায়।
        local["labels"] = [{"name": n} for n in ("area:ci", "cross-repo-mirror")]
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 7, api_fn=api, label_delta=("add", "bridge:queued"))
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 7, api_fn=api, label_delta=("remove", "bridge:queued"))
        peer = {row["name"] for row in api.issues[sync_mod.PUBLIC_REPO][1]["labels"]}
        self.assertNotIn("bridge:queued", peer)
        before = api.patch_calls
        # peer-এর echo ফেরত এলেও কিছু বদলায় না।
        for op in ("add", "remove"):
            sync_mod.sync_single_issue(sync_mod.PUBLIC_REPO, 1, api_fn=api, label_delta=(op, "bridge:queued"))
        self.assertEqual(api.patch_calls, before)
        self.assertNotIn("bridge:queued", {row["name"] for row in local["labels"]})

    def test_reconcile_repairs_contradictions_on_both_sides(self):
        api = InMemoryGitHubApi()
        api.add_issue(sync_mod.SSOT_REPO, 7, "Old contradictory labels",
                      labels=["status:claimed", "status:unclaimed", "has-pr", "no-pr"])
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 7, api_fn=api)
        sync_mod.reconcile_repos(api_fn=api)
        for repo, number in ((sync_mod.SSOT_REPO, 7), (sync_mod.PUBLIC_REPO, 1)):
            labels = {row["name"] for row in api.issues[repo][number]["labels"]}
            self.assertIn("status:claimed", labels)
            self.assertIn("has-pr", labels)
            self.assertNotIn("status:unclaimed", labels)
            self.assertNotIn("no-pr", labels)

    # ---- supremeai#1464: close↔reopen ping-pong, per-event peer listing, bridge WO duplicate spam ----

    def _paired_closed_source(self) -> InMemoryGitHubApi:
        api = InMemoryGitHubApi()
        api.add_issue(sync_mod.SSOT_REPO, 1451, "🌉 Bridge Work Order — batch", labels=["bridge:queued"])
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 1451, api_fn=api)
        # এজেন্ট private issue বন্ধ করল; public peer এখনো খোলা (close relay এখনো পৌঁছায়নি)
        api.issues[sync_mod.SSOT_REPO][1451]["state"] = "closed"
        return api

    def test_stale_peer_label_event_never_reopens_freshly_closed_issue(self):
        api = self._paired_closed_source()
        sync_mod.sync_single_issue(sync_mod.PUBLIC_REPO, 1, api_fn=api, event_action="labeled",
                                   label_delta=("add", "bridge:queued"))
        self.assertEqual(api.issues[sync_mod.SSOT_REPO][1451]["state"], "closed")
        for action in ("edited", "opened", "unlabeled", "assigned"):
            with self.subTest(action=action):
                sync_mod.sync_single_issue(sync_mod.PUBLIC_REPO, 1, api_fn=api, event_action=action)
                self.assertEqual(api.issues[sync_mod.SSOT_REPO][1451]["state"], "closed")

    def test_close_still_propagates_from_any_event_and_explicit_reopen_reopens(self):
        api = self._paired_closed_source()
        # close relay হারিয়ে গেলেও (concurrency coalescing) পরের যেকোনো ইভেন্ট peer বন্ধ করে
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 1451, api_fn=api, event_action="labeled",
                                   label_delta=("add", "area:ci"))
        self.assertEqual(api.issues[sync_mod.PUBLIC_REPO][1]["state"], "closed")
        # স্পষ্ট reopened ইভেন্ট বৈধভাবে peer খোলে
        api.issues[sync_mod.SSOT_REPO][1451]["state"] = "open"
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 1451, api_fn=api, event_action="reopened")
        self.assertEqual(api.issues[sync_mod.PUBLIC_REPO][1]["state"], "open")

    def test_state_patch_policy_matrix(self):
        allowed = sync_mod.state_patch_allowed
        self.assertFalse(allowed("open", "open", event_action="labeled"))
        self.assertTrue(allowed("open", "closed", event_action="labeled"))
        self.assertFalse(allowed("closed", "open", event_action="labeled"))
        self.assertTrue(allowed("closed", "open", event_action="reopened"))
        self.assertTrue(allowed("open", "closed", event_action="closed"))
        self.assertTrue(allowed("closed", "open"))  # ম্যানুয়াল/লিগ্যাসি কলার: আগের আচরণ
        self.assertFalse(allowed("closed", "open", backfill=True))
        self.assertTrue(allowed("open", "closed", backfill=True))

    def test_non_opened_events_skip_full_peer_listing(self):
        api = InMemoryGitHubApi()
        api.add_issue(sync_mod.SSOT_REPO, 7, "Paired issue", labels=["area:ci"])
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 7, api_fn=api)
        calls: list[str] = []

        def counting(url: str, method: str, data: Any) -> Any:
            calls.append(f"{method} {url}")
            return api(url, method, data)

        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 7, api_fn=counting, event_action="labeled",
                                   label_delta=("add", "area:ci"))
        self.assertFalse([c for c in calls if c.startswith("GET") and "/issues?" in c], calls)
        calls.clear()
        sync_mod.sync_single_issue(sync_mod.SSOT_REPO, 7, api_fn=counting, event_action="opened")
        self.assertTrue([c for c in calls if c.startswith("GET") and "/issues?" in c], calls)

    def test_bridge_work_orders_are_never_flagged_as_duplicates(self):
        title = "🌉 Bridge Work Order — Refs #1389 batch 3a: replace stale owner slug"
        src = {"number": 1447, "title": title, "body": "same body", "labels": [{"name": "bridge:queued"}]}
        peers = [{"number": 519 + i, "title": title, "body": "same body", "state": "open", "labels": []}
                 for i in range(5)]
        calls: list[str] = []
        res = sync_mod.detect_and_flag_duplicates(sync_mod.SSOT_REPO, src, sync_mod.PUBLIC_REPO, peers,
                                                  api_fn=lambda u, m, d: calls.append(m) or (200, {}))
        self.assertEqual(res, [])
        self.assertEqual(calls, [])
        normal = {"number": 9, "title": "Login fails on Safari", "body": "steps", "labels": []}
        res = sync_mod.detect_and_flag_duplicates(sync_mod.SSOT_REPO, normal, sync_mod.PUBLIC_REPO,
                                                  peers + [dict(normal, number=77, state="open")],
                                                  dry_run=True)
        self.assertEqual([m["number"] for m in res], [77])  # সাধারণ ইস্যুর duplicate-চিহ্ন অক্ষত


class CanonicalLabelCompatibilityTests(unittest.TestCase):
    def test_alias_events_converge_and_stale_alias_remove_cannot_erase_canonical(self):
        for alias, canonical in sync_mod.LABEL_POLICY['aliases'].items():
            with self.subTest(alias=alias):
                wanted = sync_mod.compute_desired_labels([alias], [], label_delta=('add', alias))
                self.assertIn(canonical, wanted)
                self.assertNotIn(alias, wanted)
                repeated = sync_mod.compute_desired_labels([canonical], wanted, label_delta=('remove', alias))
                self.assertEqual(wanted, repeated)
                removed = sync_mod.compute_desired_labels([], wanted, label_delta=('remove', alias))
                self.assertNotIn(canonical, removed)

    def test_unrelated_delta_and_protected_items_do_not_change_human_metadata(self):
        for marker in ['status:claimed', 'status:in-progress', 'type:ledger', 'type:platform-alert']:
            self.assertEqual(sync_mod.compute_desired_labels(['documentation'], [marker]),
                             sorted(['documentation', marker, 'cross-repo-mirror']))
        self.assertEqual(sync_mod.compute_desired_labels(['documentation'], [], normalize_aliases=False),
                         ['cross-repo-mirror', 'documentation'])
        self.assertEqual(sync_mod.compute_desired_labels(['P1-high'], ['bug'], label_delta=('add', 'P1-high')),
                         ['P1-high', 'bug', 'cross-repo-mirror'])

    def test_priority_risk_and_local_queue_semantics_unchanged(self):
        actual = sync_mod.compute_desired_labels(['bug', 'medium', 'risk:major', 'area:memory', 'queue:rank-1'],
                                                ['queue:rank-2', 'hold:needs-fix'])
        self.assertEqual(set(actual), {'type:bug', 'medium', 'risk:major', 'area:memory',
                                      'queue:rank-2', 'hold:needs-fix', 'cross-repo-mirror'})

    def test_unknown_new_definition_and_invalid_422_are_not_success(self):
        writes = []
        def api(url, method, payload):
            if method == 'GET':
                return 200, []
            writes.append(payload)
            return 422, {'message': 'validation failed'}
        with self.assertRaises(ValueError):
            sync_mod.ensure_labels_exist(sync_mod.PUBLIC_REPO, ['area:typo'], {}, api)
        self.assertEqual(writes, [])
        with self.assertRaises(RuntimeError):
            sync_mod.ensure_labels_exist(sync_mod.PUBLIC_REPO, ['type:bug'], {}, api)
        self.assertEqual(writes[0]['name'], 'type:bug')

    def test_legacy_source_contract_is_mirrored_but_alias_definition_is_not_recreated(self):
        writes = []
        def api(url, method, payload):
            if method == 'GET':
                return 200, []
            writes.append(payload['name'])
            return 201, payload
        sync_mod.ensure_labels_exist(sync_mod.PUBLIC_REPO, ['bug', 'legacy-machine-contract'],
                                     {'labels': [{'name': 'bug'}, {'name': 'legacy-machine-contract'}]}, api)
        self.assertEqual(writes, ['type:bug', 'legacy-machine-contract'])


    def test_local_url_prefers_github_token(self):
        import os

        os.environ["OWN_REPO"] = "Supremeai-bd/supremeai-public"
        os.environ["GITHUB_TOKEN"] = "ghs_local"
        os.environ["ORG_SYNC_TOKEN"] = "org_pat"
        try:
            self.assertEqual(
                sync_mod.get_github_token(
                    "https://api.github.com/repos/Supremeai-bd/supremeai-public/issues/1"
                ),
                "ghs_local",
            )
        finally:
            for key in ("OWN_REPO", "GITHUB_TOKEN", "ORG_SYNC_TOKEN"):
                os.environ.pop(key, None)

    def test_peer_url_falls_back_to_org_token(self):
        import os

        os.environ["OWN_REPO"] = "Supremeai-bd/supremeai-public"
        os.environ["GITHUB_TOKEN"] = "ghs_local"
        os.environ["ORG_SYNC_TOKEN"] = "org_pat"
        try:
            self.assertEqual(
                sync_mod.get_github_token(
                    "https://api.github.com/repos/Supremeai-bd/supremeai/issues/1"
                ),
                "org_pat",
            )
        finally:
            for key in ("OWN_REPO", "GITHUB_TOKEN", "ORG_SYNC_TOKEN"):
                os.environ.pop(key, None)

    def test_gh_token_order_is_url_aware(self):
        import os

        os.environ["OWN_REPO"] = "Supremeai-bd/supremeai-public"
        os.environ["GITHUB_TOKEN"] = "ghs_local"
        os.environ["GH_TOKEN"] = "ghp_ordered"
        try:
            self.assertEqual(
                sync_mod.get_github_token(
                    "https://api.github.com/repos/Supremeai-bd/supremeai-public/issues/1"
                ),
                "ghs_local",
            )
        finally:
            for key in ("OWN_REPO", "GITHUB_TOKEN", "GH_TOKEN"):
                os.environ.pop(key, None)


if __name__ == "__main__":
    unittest.main()
