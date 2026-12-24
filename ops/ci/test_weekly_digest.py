#!/usr/bin/env python3
"""Tests for OA-006 weekly internet digest (ops/ci/weekly_digest.py).

Runs with the repo-standard ``python3 -m unittest discover -s ops/ci -p 'test_*.py'``.
Network is always mocked — these cover window math, dedupe/render, artifact
re-collection and the issue upsert contract, never live endpoints.
"""

from __future__ import annotations

import io
import json
import tempfile
import unittest
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import patch

import weekly_digest as wd

NOW = datetime(2026, 12, 28, 6, 37, tzinfo=UTC)  # a Monday → covers ISO week before it


def make_item(title: str, category: str = "ai_updates", url: str = "", **extra):
    item = {
        "source": "ai-world-updates",
        "title": title,
        "description": f"desc for {title}",
        "url": url or f"https://example.com/{title.replace(' ', '-')}",
        "timestamp": "2026-12-27T10:00:00+00:00",
        "category": category,
    }
    item.update(extra)
    return item


def make_sample(day: str, items, status=None):
    return {
        "captured_at": f"{day}T03:23:00+00:00",
        "source": "internet-monitor",
        "history": items,
        "status": status or {"initialized": True, "check_interval": 3600, "timestamp": f"{day}T03:23:00"},
    }


class IsoWeekTests(unittest.TestCase):
    def test_monday_belongs_to_new_week_and_render_covers_previous(self):
        # 2026-12-28 is Monday of ISO week 53; the brief must label the week it covers.
        self.assertEqual(wd.iso_week_id(NOW), "2026-W53")
        body = wd.render_digest([], NOW)
        self.assertIn("2026-W52", body)

    def test_marker_format_is_stable(self):
        body = wd.render_digest([], NOW)
        self.assertIn("<!-- weekly-digest:2026-W52 -->", body)
        self.assertRegex(body, wd.MARKER_RE.pattern)


class CaptureTests(unittest.TestCase):
    def test_capture_wraps_history_and_status_into_dated_sample(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "daily-capture.json"

            def fake_http(url, token, **kwargs):
                if url.endswith("/internet-monitor/history"):
                    return {"success": True, "data": [make_item("Alpha")], "count": 1}
                if url.endswith("/internet-monitor/status"):
                    return {"success": True, "data": {"initialized": True, "check_interval": 3600}}
                raise AssertionError(f"unexpected url {url}")

            with patch.object(wd, "_http", side_effect=fake_http):
                sample = wd.capture("https://core.example/", "tok", out)

            self.assertTrue(out.exists())
            on_disk = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(on_disk["source"], "internet-monitor")
            self.assertEqual(len(on_disk["history"]), 1)
            self.assertTrue(on_disk["status"]["initialized"])
            self.assertEqual(sample["captured_at"], on_disk["captured_at"])
            self.assertEqual(wd.capture.__name__, "capture")  # trivial identity guard

    def test_capture_fails_closed_on_http_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(wd, "_http", side_effect=RuntimeError("HTTP 500")):
                with self.assertRaises(RuntimeError):
                    wd.capture("https://core.example", "tok", Path(tmp) / "x.json")


class DedupeRenderTests(unittest.TestCase):
    def test_dedupe_merges_rolling_window_duplicates_across_days(self):
        samples = [
            make_sample("2026-12-21", [make_item("Same Story")]),
            make_sample("2026-12-22", [make_item("Same Story"), make_item("Fresh One", "github_trending")]),
        ]
        items = wd.dedupe_items(samples)
        self.assertEqual(len(items), 2)
        same = next(i for i in items if i["title"] == "Same Story")
        self.assertEqual(same["days_seen"], ["2026-12-21", "2026-12-22"])

    def test_render_groups_categories_with_counts_and_links(self):
        samples = [
            make_sample(
                "2026-12-23",
                [
                    make_item("Repo One", "github_trending"),
                    make_item("Model News", "ai_updates"),
                    make_item("CVE-2026-0001", "security_alert"),
                    make_item("Weird", "totally_new_category"),
                ],
            )
        ]
        body = wd.render_digest(samples, NOW)
        self.assertIn("🔥 GitHub Trending (1)", body)
        self.assertIn("🤖 AI Updates (1)", body)
        self.assertIn("🛡️ Security Alerts (1)", body)
        self.assertIn("📦 Uncategorised (1)", body)
        self.assertIn("[Repo One](https://example.com/Repo-One)", body)
        self.assertIn("4 unique updates across 4 categories from 1 daily capture\n", body)
        self.assertIn("## Monitor Status", body)
        self.assertNotIn("No daily captures", body)

    def test_render_honest_empty_state_when_no_captures(self):
        body = wd.render_digest([], NOW)
        self.assertIn("No daily captures in the last window", body)
        self.assertIn("honest empty brief", body)
        self.assertIn("<!-- weekly-digest:2026-W52 -->", body)

    def test_render_truncates_long_descriptions(self):
        long_desc = "x" * 400
        samples = [make_sample("2026-12-23", [make_item("Long", description=long_desc)])]
        body = wd.render_digest(samples, NOW)
        self.assertIn("...", body)
        self.assertNotIn(long_desc, body)


class FetchCapturesTests(unittest.TestCase):
    def _zip_bytes(self, sample) -> bytes:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("daily-capture.json", json.dumps(sample))
        return buf.getvalue()

    def test_fetch_filters_by_window_and_skips_expired_artifacts(self):
        inside = make_sample("2026-12-24", [make_item("In Window")])
        outside = make_sample("2026-12-01", [make_item("Too Old")])
        calls: list[str] = []

        def fake_http(url, token, **kwargs):
            calls.append(url)
            if "/actions/workflows/" in url and "/runs?" in url:
                return {
                    "workflow_runs": [
                        {"id": 11, "event": "schedule", "created_at": "2026-12-27T03:23:00Z"},
                        {"id": 12, "event": "push", "created_at": "2026-12-27T04:00:00Z"},
                        {"id": 13, "event": "schedule", "created_at": "2026-11-01T03:23:00Z"},
                    ]
                }
            if url.endswith("/runs/11/artifacts"):
                return {
                    "artifacts": [
                        {"name": "daily-capture", "expired": False, "archive_download_url": "https://x/11"},
                        {"name": "other-thing", "expired": False, "archive_download_url": "https://x/o"},
                    ]
                }
            if url.endswith("/runs/12/artifacts") or url.endswith("/runs/13/artifacts"):
                raise AssertionError("must not fetch artifacts for filtered-out runs")
            raise AssertionError(f"unexpected url {url}")

        def fake_bytes(url, token):
            self.assertEqual(url, "https://x/11")
            # bundle both samples: one inside window, one too old
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as zf:
                zf.writestr("a.json", json.dumps(inside))
                zf.writestr("b.json", json.dumps(outside))
            return buf.getvalue()

        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(wd, "_http", side_effect=fake_http), patch.object(
                wd, "_http_bytes", side_effect=fake_bytes
            ):
                kept = wd.fetch_captures(
                    "org/repo", "tok", 7, Path(tmp), now=NOW
                )

        self.assertEqual(len(kept), 1)
        self.assertEqual(kept[0]["history"][0]["title"], "In Window")
        # runs list + artifacts for run 11 only (runs 12/13 filtered before artifact fetch)
        self.assertEqual(len(calls), 2)


class DeliverTests(unittest.TestCase):
    BODY = wd.render_digest([], NOW)

    def test_deliver_creates_issue_then_comment(self):
        seq = iter(
            [
                {"items": []},  # search: no issue yet
                {"number": 42},  # created issue
                {"comments": []} if False else [],  # no comments
            ]
        )

        def fake_http(url, token, method="GET", payload=None, **kwargs):
            if "/search/issues" in url:
                return {"items": []}
            if url.endswith("/issues") and method == "POST":
                self.assertEqual(payload["title"], wd.DIGEST_TITLE)
                return {"number": 42}
            if "/issues/42/comments" in url and method == "GET":
                return []
            if "/issues/42/comments" in url and method == "POST":
                self.assertIn("weekly-digest:2026-W52", payload["body"])
                return {"id": 7}
            raise AssertionError(f"unexpected {method} {url}")

        with patch.object(wd, "_http", side_effect=fake_http):
            result = wd.deliver("org/repo", "tok", self.BODY)
        self.assertEqual(result, "created issue #42 for 2026-W52")

    def test_deliver_updates_existing_week_comment_instead_of_duplicating(self):
        def fake_http(url, token, method="GET", payload=None, **kwargs):
            if "/search/issues" in url:
                return {"items": [{"number": 42, "title": wd.DIGEST_TITLE}]}
            if "/issues/42/comments" in url and method == "GET":
                return [{"id": 7, "body": "old\n<!-- weekly-digest:2026-W52 -->"}]
            if url.endswith("/issues/comments/7") and method == "PATCH":
                self.assertIn("weekly-digest:2026-W52", payload["body"])
                return {}
            if method == "POST":
                raise AssertionError("must PATCH existing week, not post a new comment")
            raise AssertionError(f"unexpected {method} {url}")

        with patch.object(wd, "_http", side_effect=fake_http):
            result = wd.deliver("org/repo", "tok", self.BODY)
        self.assertEqual(result, "updated comment on #42 for 2026-W52")

    def test_deliver_reuses_preferred_issue_by_exact_title(self):
        seen: list[str] = []

        def fake_http(url, token, method="GET", payload=None, **kwargs):
            if "/search/issues" in url:
                seen.append("search")
                return {
                    "items": [
                        {"number": 1, "title": "something else"},
                        {"number": 9, "title": wd.DIGEST_TITLE},
                    ]
                }
            if "/issues/9/comments" in url and method == "GET":
                seen.append("comments-9")
                return []
            if "/issues/9/comments" in url and method == "POST":
                return {}
            raise AssertionError(f"unexpected {method} {url}")

        with patch.object(wd, "_http", side_effect=fake_http):
            wd.deliver("org/repo", "tok", self.BODY)
        self.assertIn("comments-9", seen)

    def test_marker_regex_requires_exact_comment_contract(self):
        self.assertIsNone(wd.MARKER_RE.search("no marker here"))
        self.assertIsNotNone(wd.MARKER_RE.search("x <!-- weekly-digest:2027-W01 --> y"))


if __name__ == "__main__":
    unittest.main()
