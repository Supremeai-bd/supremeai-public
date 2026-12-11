"""বাংলা মন্তব্য: কোনো network/branch write ছাড়া rank-one updater-এর mutation contract যাচাই।"""
import copy
import io
import json
import subprocess
import unittest
from unittest.mock import patch

import update_rank_one_pr as updater

REPO = "Supremeai-bd/supremeai-public"
HEAD = "a" * 40


class FakeGh:
    def __init__(self):
        self.candidates = [{"number": 7}]
        self.pr = {
            "state": "OPEN", "isDraft": False, "baseRefName": "main",
            "labels": [{"name": updater.RANK}, {"name": "bug"}],
            "mergeable": "MERGEABLE", "mergeStateStatus": "BEHIND", "headRefOid": HEAD,
        }
        self.calls = []
        self.fail_method = None
        self.ahead_by = 0

    def __call__(self, args, payload):
        self.calls.append((args, payload))
        if args[:2] == ["pr", "list"]:
            return copy.deepcopy(self.candidates)
        if args[:2] == ["pr", "view"]:
            return copy.deepcopy(self.pr)
        if args[:2] == ["api", "--method"]:
            if args[2] == self.fail_method:
                raise subprocess.CalledProcessError(1, ["gh", *args])
            return None
        if args[:1] == ["api"] and "/compare/" in args[1]:
            return {"ahead_by": self.ahead_by}
        raise AssertionError(args)

    @property
    def writes(self):
        return [(args, body) for args, body in self.calls if args[:2] == ["api", "--method"]]


class RankOneUpdaterTests(unittest.TestCase):
    def setUp(self):
        self.gh = FakeGh()

    def run_updater(self, **kwargs):
        return updater.update_rank_one(REPO, gh=self.gh, **kwargs)

    def test_only_lists_rank_one_and_updates_fresh_behind_head(self):
        self.assertEqual(self.run_updater(), "update-requested")
        command = self.gh.calls[0][0]
        self.assertEqual(command[command.index("--label") + 1], updater.RANK)
        self.assertEqual(command[command.index("--limit") + 1], "2")
        self.assertEqual(self.gh.calls[1][0][:3], ["pr", "view", "7"])
        self.assertEqual(self.gh.writes, [
            (["api", "--method", "PUT", f"repos/{REPO}/pulls/7/update-branch"], {"expected_head_sha": HEAD})
        ])

    def test_empty_rank_list_is_noop(self):
        self.gh.candidates = []
        self.assertEqual(self.run_updater(), "no-ranked-pr")
        self.assertEqual(len(self.gh.calls), 1)

    def test_multiple_or_malformed_candidates_fail_closed(self):
        for candidates in [[{"number": 7}, {"number": 8}], {}, [None], [{"number": True}], [{"number": -1}]]:
            with self.subTest(candidates=candidates):
                self.gh.candidates = candidates
                with self.assertRaises(ValueError):
                    self.run_updater()
                self.assertEqual(self.gh.writes, [])

    def test_rechecks_rank_and_skips_blocked_or_reranked_pr(self):
        for labels in [[{"name": "bug"}]] + [
            [{"name": updater.RANK}, {"name": blocked}] for blocked in updater.BLOCKED
        ]:
            with self.subTest(labels=labels):
                self.gh.pr["labels"] = labels
                self.assertEqual(self.run_updater(), "ineligible-queue")
                self.assertEqual(self.gh.writes, [])

    def test_skips_closed_draft_or_non_main_pr(self):
        for key, value in [("state", "MERGED"), ("state", "CLOSED"), ("isDraft", True), ("baseRefName", "release")]:
            with self.subTest(key=key, value=value):
                old = self.gh.pr[key]
                self.gh.pr[key] = value
                self.run_updater()
                self.gh.pr[key] = old
                self.assertEqual(self.gh.writes, [])

    def test_clean_blocked_and_unknown_statuses_do_not_update(self):
        for mergeable, status in [("MERGEABLE", "CLEAN"), ("MERGEABLE", "BLOCKED"), ("UNKNOWN", "BEHIND"), (None, None)]:
            with self.subTest(mergeable=mergeable, status=status):
                self.gh.pr.update(mergeable=mergeable, mergeStateStatus=status)
                self.gh.ahead_by = 0
                self.run_updater()
                self.assertEqual(self.gh.writes, [])

    def test_blocked_or_unknown_status_updates_when_compare_shows_behind(self):
        for mergeable, status in [("MERGEABLE", "BLOCKED"), ("UNKNOWN", "UNKNOWN"), ("UNKNOWN", "BEHIND")]:
            with self.subTest(mergeable=mergeable, status=status):
                self.gh = FakeGh()
                self.gh.pr.update(mergeable=mergeable, mergeStateStatus=status)
                self.gh.ahead_by = 2
                self.assertEqual(self.run_updater(), "update-requested")
                self.assertEqual(self.gh.writes, [
                    (["api", "--method", "PUT", f"repos/{REPO}/pulls/7/update-branch"], {"expected_head_sha": HEAD})
                ])

    def test_conflict_marks_needs_fix_then_removes_only_rank_labels(self):
        self.gh.pr.update(mergeable="CONFLICTING", mergeStateStatus="DIRTY")
        self.gh.pr["labels"] += [{"name": "queue:rank-2"}, {"name": "has-pr"}]
        self.assertEqual(self.run_updater(), "marked-conflict")
        self.assertEqual(self.gh.writes, [
            (["api", "--method", "POST", f"repos/{REPO}/issues/7/labels"], {"labels": ["queue:needs-fix"]}),
            (["api", "--method", "DELETE", f"repos/{REPO}/issues/7/labels/queue%3Arank-1"], None),
            (["api", "--method", "DELETE", f"repos/{REPO}/issues/7/labels/queue%3Arank-2"], None),
        ])

    def test_dirty_state_is_conflicting_even_while_mergeable_is_unknown(self):
        self.gh.pr.update(mergeable="UNKNOWN", mergeStateStatus="DIRTY")
        self.assertEqual(self.run_updater(), "marked-conflict")
        self.assertEqual([args[2] for args, _ in self.gh.writes], ["POST", "DELETE"])

    def test_failed_needs_fix_write_does_not_remove_rank(self):
        self.gh.pr["mergeable"] = "CONFLICTING"
        self.gh.fail_method = "POST"
        with self.assertRaises(subprocess.CalledProcessError):
            self.run_updater()
        self.assertEqual([args[2] for args, _ in self.gh.writes], ["POST"])

    def test_update_and_rank_removal_failures_are_not_swallowed(self):
        for method in ["PUT", "DELETE"]:
            with self.subTest(method=method):
                self.gh = FakeGh()
                if method == "DELETE":
                    self.gh.pr["mergeable"] = "CONFLICTING"
                self.gh.fail_method = method
                with self.assertRaises(subprocess.CalledProcessError):
                    self.run_updater()

    def test_requires_valid_expected_sha_before_update(self):
        for head in [None, "", "abc", "z" * 40]:
            self.gh.pr["headRefOid"] = head
            with self.assertRaises(ValueError):
                self.run_updater()
            self.assertEqual(self.gh.writes, [])

    def test_dry_run_never_writes_even_on_conflicts(self):
        self.assertEqual(self.run_updater(dry_run=True), "would-update")
        self.gh.pr["mergeable"] = "CONFLICTING"
        self.assertEqual(self.run_updater(dry_run=True), "would-mark-conflict")
        self.assertEqual(self.gh.writes, [])

    def test_invalid_repo_or_labels_fail_closed(self):
        with self.assertRaises(ValueError):
            updater.update_rank_one("bad/repo/extra", gh=self.gh)
        self.gh.pr["labels"] = ["queue:rank-1"]
        with self.assertRaises(ValueError):
            self.run_updater()
        self.assertEqual(self.gh.writes, [])

    def test_gh_runner_uses_json_stdin_and_bounded_checked_subprocess(self):
        response = subprocess.CompletedProcess([], 0, stdout='{"ok": true}')
        with patch.object(subprocess, "run", return_value=response) as run:
            self.assertEqual(updater.gh_json(["api", "--method", "PUT", "repos/o/r/pulls/7/update-branch"], {"expected_head_sha": HEAD}), {"ok": True})
            args, kwargs = run.call_args
            self.assertEqual(args[0][-2:], ["--input", "-"])
            self.assertEqual(json.loads(kwargs["input"]), {"expected_head_sha": HEAD})
            self.assertTrue(kwargs["check"])
            self.assertEqual(kwargs["timeout"], 30)
            self.assertNotIn("shell", kwargs)

    def test_main_exposes_failed_api_call_as_failure(self):
        with patch.object(updater, "gh_json", side_effect=subprocess.CalledProcessError(1, ["gh"])), patch("sys.stderr", new_callable=io.StringIO) as stderr:
            self.assertEqual(updater.main(["--repo", REPO]), 1)
            self.assertIn("::error::", stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
