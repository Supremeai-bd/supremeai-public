#!/usr/bin/env python3
"""বাংলা মন্তব্য: pr_claim_gate-এর unit tests — offline, stdlib only।
twin-guard `unittest discover -s scripts/ci -p 'test_*.py'` এ যায়।
"""

import unittest
from pathlib import Path
from unittest import mock

from pr_claim_gate import (
    claim_evidence,
    collision_overlaps,
    equivalent_sync_prs,
    extract_issue_refs,
    is_bridge_workorder,
    is_dependabot_lockfile_pair,
    is_mirror_issue,
    parse_touching_files,
    run_single_flight,
    scope_violations,
    strip_noise,
    trusted_sync_identity,
)

REPO = "Supremeai-bd/supremeai-public"


def _issue(labels=(), assignees=(), body="", title=""):
    return {
        "title": title,
        "labels": [{"name": x} for x in labels],
        "assignees": [{"login": x} for x in assignees],
        "body": body,
    }


def _c(body, ts="2026-12-03T10:00:00Z"):
    return {"body": body, "created_at": ts}


class TestExtractRefs(unittest.TestCase):
    def test_keyword_midline(self):
        # #588 PR body-র ঠিক ফরম্যাট: keyword + dash + prose এক লাইনে
        self.assertEqual(
            extract_issue_refs("Fixes #588 — P1 findings #3…", REPO), {588}
        )

    def test_standalone_and_multiple(self):
        body = "Closes #10\nand resolves #11 too"
        self.assertEqual(extract_issue_refs(body, REPO), {10, 11})

    def test_url_form_same_repo(self):
        body = "https://github.com/Supremeai-bd/supremeai-public/issues/77"
        self.assertEqual(extract_issue_refs("Fixes " + body, REPO), {77})

    def test_other_repo_ignored(self):
        body = "Fixes https://github.com/Supremeai-bd/supremeai/issues/77"
        self.assertEqual(extract_issue_refs(body, REPO), set())
        body2 = "Fixes Supremeai-bd/supremeai#77"
        self.assertEqual(extract_issue_refs(body2, REPO), set())

    def test_bare_mention_not_counted(self):
        # keyword ছাড়া শুধু #99 → link নয় (lifecycle-এর মতো conservative)
        self.assertEqual(extract_issue_refs("related to #99 and see #100", REPO), set())

    def test_code_fence_and_comment_stripped(self):
        body = "<!-- Fixes #5 -->\n```\nFixes #6\n```\nFixes #7"
        self.assertEqual(extract_issue_refs(body, REPO), {7})

    def test_refs_keyword(self):
        self.assertEqual(extract_issue_refs("refs #42", REPO), {42})


class TestClaimEvidence(unittest.TestCase):
    def test_assignee_wins(self):
        ok, why = claim_evidence(_issue(labels=["status:unclaimed"], assignees=["alice"]), [])
        self.assertTrue(ok)
        self.assertIn("assignee", why)

    def test_status_claimed_label(self):
        ok, _ = claim_evidence(_issue(labels=["status:claimed"]), [])
        self.assertTrue(ok)

    def test_marker_newer_than_nothing(self):
        issue = _issue(labels=["status:unclaimed"])
        comments = [_c("<!-- atomic-claim:issue=9,agent=a,ts=1796330000,ttl=30m -->")]
        ok, _ = claim_evidence(issue, comments)
        self.assertTrue(ok)  # label-lie: unclaimed থাকলেও claim comment নতুন

    def test_expiry_after_claim_fails(self):
        issue = _issue(labels=["status:unclaimed"])
        comments = [
            _c("<!-- atomic-claim:issue=9,agent=a,ts=1796330000,ttl=30m -->",
               ts="2026-12-03T10:00:00Z"),
            _c("Claim expired: <!-- atomic-claim-expiry:issue=9,through=11:00 -->",
               ts="2026-12-03T11:00:00Z"),
        ]
        ok, why = claim_evidence(issue, comments)
        self.assertFalse(ok)
        self.assertIn("released/expired", why)

    def test_expiry_then_reclaim_passes(self):
        issue = _issue(labels=["status:unclaimed"])
        comments = [
            _c("<!-- atomic-claim-expiry:issue=9,through=11:00 -->",
               ts="2026-12-03T11:00:00Z"),
            _c("<!-- atomic-claim:issue=9,agent=a,ts=1796334000,ttl=30m -->",
               ts="2026-12-03T12:00:00Z"),
        ]
        ok, _ = claim_evidence(issue, comments)
        self.assertTrue(ok)

    def test_no_evidence_fails(self):
        ok, why = claim_evidence(_issue(labels=["status:unclaimed"]), [_c("nothing here")])
        self.assertFalse(ok)

    def test_bridge_lease_comment_counts(self):
        issue = _issue(labels=["status:unclaimed"])
        comments = [_c("🛠️ Work started — lease: GRANT_NEW (issue_lifecycle, agent=b)")]
        ok, _ = claim_evidence(issue, comments)
        self.assertTrue(ok)


class TestTouchingFiles(unittest.TestCase):
    def test_bullet_format(self):
        comments = [
            _c("**Touching files:**\n- `a.ts`\n- `src/b.ts` *(নতুন)*\n\nmore text")
        ]
        self.assertEqual(parse_touching_files(comments), {"a.ts", "src/b.ts"})

    def test_inline_format(self):
        comments = [_c("Touching files: x.py, y/z.py")]
        self.assertEqual(parse_touching_files(comments), {"x.py", "y/z.py"})

    def test_last_declaration_wins(self):
        comments = [
            _c("**Touching files:**\n- `old.ts`"),
            _c("Touching files: new.ts"),
        ]
        self.assertEqual(parse_touching_files(comments), {"new.ts"})

    def test_none(self):
        self.assertEqual(parse_touching_files([_c("no declaration")]), set())


class TestScope(unittest.TestCase):
    def test_within(self):
        self.assertEqual(
            scope_violations({"a.ts", "src/"}, ["a.ts", "src/x/y.ts"]), []
        )

    def test_violation(self):
        self.assertEqual(
            scope_violations({"a.ts"}, ["a.ts", "secrets/b.ts"]), ["secrets/b.ts"]
        )

    def test_empty_declared_skips(self):
        self.assertEqual(scope_violations(set(), ["anything.ts"]), [])


class TestCollision(unittest.TestCase):
    def test_overlap(self):
        out = collision_overlaps(
            ["a.ts", "b.ts"], {7: ["b.ts", "c.ts"], 8: ["z.ts"]}
        )
        self.assertEqual(out, {7: ["b.ts"]})

    def test_disjoint(self):
        self.assertEqual(collision_overlaps(["a.ts"], {7: ["b.ts"]}), {})


class TestMirror(unittest.TestCase):
    def test_mirror_detected(self):
        body = "<!-- cross-repo-sync:pair=abc,src=Supremeai-bd/supremeai#1537,peer=x#577 -->"
        self.assertTrue(is_mirror_issue(_issue(body=body)))

    def test_canonical_not_mirror(self):
        body = "<!-- cross-repo-sync:pair=abc,src=Supremeai-bd/supremeai-public#588,peer=y#88 -->"
        self.assertFalse(is_mirror_issue(_issue(body=body)))

    def test_strip_noise(self):
        self.assertNotIn("code", strip_noise("```\ncode\n```\nreal"))


class TestBridgeWorkorder(unittest.TestCase):
    def test_bridge_queued_label(self):
        self.assertTrue(is_bridge_workorder(_issue(labels=["bridge:queued", "status:unclaimed"])))

    def test_bridge_title_prefix(self):
        self.assertTrue(
            is_bridge_workorder(
                _issue(title="🌉 Bridge Work Order — test(server,workspace): finding #12")
            )
        )

    def test_legacy_body_markers(self):
        self.assertTrue(is_bridge_workorder(_issue(body="<!-- bridge-work-order -->")))
        self.assertTrue(is_bridge_workorder(_issue(body="Workorder: bridge-123")))

    def test_regular_issue_not_bridge_workorder(self):
        self.assertFalse(
            is_bridge_workorder(
                _issue(title="fix(server): regular issue", labels=["P1-high"], body="normal body")
            )
        )


if __name__ == "__main__":
    unittest.main()


# ── Verification / Discovery / Self-Merge gates (#617) ──────────────────


class TestVerificationGate(unittest.TestCase):
    def test_missing_section(self):
        from pr_claim_gate import verification_gate
        self.assertIn("Verification Gate FAIL", verification_gate("## Summary\nFixes #1"))

    def test_section_without_fence(self):
        from pr_claim_gate import verification_gate
        self.assertIsNotNone(verification_gate("## Test Evidence\nall good, trust me"))

    def test_section_with_fence(self):
        from pr_claim_gate import verification_gate
        self.assertIsNone(verification_gate("## Test Evidence\n```\n222 passed\n```"))

    def test_bot_exempt(self):
        from pr_claim_gate import is_exempt_from_evidence
        self.assertTrue(is_exempt_from_evidence({"user": {"login": "dependabot[bot]"}, "title": "x", "body": ""}))
        self.assertTrue(is_exempt_from_evidence({"user": {"login": "a"}, "title": "chore(sync): bump", "body": ""}))
        self.assertTrue(is_exempt_from_evidence({"user": {"login": "a"}, "title": "t",
                                                 "body": "<!-- cross-repo-sync:pair=abc,src=x#1 -->"}))
        self.assertFalse(is_exempt_from_evidence({"user": {"login": "agent-1"}, "title": "fix(ci): y", "body": "z"}))


class TestDiscoveryGate(unittest.TestCase):
    def test_combo_same_line_without_ref_fails(self):
        from pr_claim_gate import discovery_gate
        body = "## Summary\nWe discovered a bug in the login path.\nFixes #9"
        self.assertIn("Discovery Disclosure Gate FAIL", discovery_gate(body))

    def test_combo_with_discovery_ref_passes(self):
        from pr_claim_gate import discovery_gate
        body = "Discovered a vulnerability in auth.\n\nDiscovery issue: #42"
        self.assertIsNone(discovery_gate(body))

    def test_marker_and_severity_on_different_lines_pass(self):
        from pr_claim_gate import discovery_gate
        body = "The tests found failures.\nThen we fixed the bug."
        self.assertIsNone(discovery_gate(body))

    def test_no_combo_passes(self):
        from pr_claim_gate import discovery_gate
        self.assertIsNone(discovery_gate("Refactors the claim gate. Fixes #617"))

    def test_bengali_marker(self):
        from pr_claim_gate import discovery_gate
        self.assertIn("FAIL", discovery_gate("লগিনে একটা vulnerability পাওয়া গেছে"))


class TestSelfMerge(unittest.TestCase):
    def test_self_merge_detected(self):
        from pr_claim_gate import self_merge_violation
        pr = {"state": "closed", "merged": True, "number": 5,
              "user": {"login": "alice"}, "merged_by": {"login": "alice"}}
        self.assertIsNotNone(self_merge_violation(pr))

    def test_other_merger_ok(self):
        from pr_claim_gate import self_merge_violation
        pr = {"state": "closed", "merged": True, "number": 5,
              "user": {"login": "alice"}, "merged_by": {"login": "bob"}}
        self.assertIsNone(self_merge_violation(pr))

    def test_closed_not_merged_ok(self):
        from pr_claim_gate import self_merge_violation
        pr = {"state": "closed", "merged": False, "user": {"login": "a"}, "merged_by": None}
        self.assertIsNone(self_merge_violation(pr))

    def test_owner_self_merge_exempt(self):
        from pr_claim_gate import self_merge_violation
        pr = {"state": "closed", "merged": True, "number": 795,
              "user": {"login": "paykaribazaronline"}, "merged_by": {"login": "paykaribazaronline"}}
        self.assertIsNone(self_merge_violation(pr))


class TestTrustedSyncWorkflowContract(unittest.TestCase):
    def test_autofix_uses_trusted_main_no_persisted_credentials_and_nonforced_push(self):
        root = Path(__file__).resolve().parents[2]
        text = (root / ".github/workflows/pr-claim-gate.yml").read_text()
        self.assertIn("persist-credentials: false", text)
        self.assertIn("origin/main:scripts/ci/generated_pr_autofix.py", text)
        self.assertIn("--sync-single-flight --apply", text)
        self.assertIn("generated-upkeep:", text)
        single = text.split("  sync-single-flight:\n", 1)[1].split("  claim-gate:\n", 1)[0]
        self.assertIn("contains(github.event.pull_request.labels.*.name, 'auto-sync')", single)
        claim = text.split("  claim-gate:\n", 1)[1].split("\n\n  ", 1)[0]
        self.assertIn("needs.sync-single-flight.result == 'skipped'", claim)
        self.assertNotIn("--force", text)
        claim_script = (root / "scripts/ci/atomic_claim.sh").read_text()
        self.assertLess(claim_script.index("agent_preflight.py"), claim_script.index("update_status_label()"))
        self.assertIn('"agent:preflight"', (root / "package.json").read_text())


class TestTrustedSyncSingleFlight(unittest.TestCase):
    """#1003/#1004 live fixture shape: same contract JSON, PAT human author, two bot lanes।"""

    PATH = "packages/contracts/agent-capability-receipts.json"

    def _fixtures(self, right_blob="a" * 40):
        common = {"state": "open", "labels": [{"name": "auto-sync"}],
                  "user": {"login": "paykaribazaronline"},
                  "base": {"ref": "main", "sha": "d" * 40}}
        left = {**common, "number": 1003,
                "title": "chore(mirror): sync from Supremeai-bd/supremeai@3e28d15e035b [skip-mirror-sync]",
                "body": "Automated bi-directional mirror sync (Supremeai-bd/supremeai → Supremeai-bd/supremeai-public).",
                "head": {"ref": "mirror/private-to-public", "sha": "1" * 40,
                         "repo": {"full_name": REPO}}}
        right = {**common, "number": 1004,
                 "title": "chore(sync): automated cross-repo patch from Supremeai-bd/supremeai",
                 "body": "## Automated Cross-Repo Patch Synchronization\n\n- **Source Repo:** `Supremeai-bd/supremeai` (`main`)",
                 "head": {"ref": "sync/patch-910616d04b1abd2ea810b137", "sha": "2" * 40,
                          "repo": {"full_name": REPO}}}
        return left, right, right_blob

    def _mock_api(self, left, right, right_blob):
        calls = []

        def fake_api(repo, method, path, payload=None):
            calls.append((method, path, payload))
            if method == "GET" and path.endswith("/pulls/1003"):
                return dict(left)
            if method == "GET" and path.endswith("/pulls/1004"):
                return dict(right)
            if "/pulls?state=open" in path:
                return [] if "page=2" in path else [left, right]
            if "/files" in path:
                return [] if "page=2" in path else [{"filename": self.PATH, "status": "modified"}]
            if "/contents/" in path:
                blob = right_blob if path.endswith("ref=" + right["head"]["sha"]) else "a" * 40
                return {"sha": blob}
            if "/comments" in path and method == "GET":
                return []
            if method in {"POST", "PATCH"}:
                return {"ok": True}
            raise AssertionError((method, path))

        return calls, fake_api

    def test_1003_1004_exact_content_closes_only_mirror_loser(self):
        left, right, blob = self._fixtures()
        self.assertEqual(trusted_sync_identity(left)["source_sha"], "3e28d15e035b")
        calls, fake_api = self._mock_api(left, right, blob)
        with mock.patch("pr_claim_gate.api", side_effect=fake_api), \
                mock.patch("pr_claim_gate._token", return_value="x"):
            self.assertEqual(run_single_flight(1004, REPO, apply=True), 0)
        patches = [c for c in calls if c[0] == "PATCH"]
        self.assertEqual([(c[1], c[2]) for c in patches],
                         [(f"/repos/{REPO}/pulls/1003", {"state": "closed"})])
        self.assertTrue(any(c[0] == "POST" and "content=" in str(c[2]) for c in calls))

    def test_different_head_content_never_supersedes(self):
        left, right, blob = self._fixtures(right_blob="c" * 40)
        calls, fake_api = self._mock_api(left, right, blob)
        with mock.patch("pr_claim_gate.api", side_effect=fake_api), \
                mock.patch("pr_claim_gate._token", return_value="x"):
            self.assertEqual(run_single_flight(1004, REPO, apply=True), 0)
        self.assertFalse([c for c in calls if c[0] in {"POST", "PATCH"}])

    def test_human_overlap_and_base_mismatch_stay_blocked(self):
        left, right, _ = self._fixtures()
        human = dict(right, number=1012, labels=[], title="feat: human edit")
        self.assertIsNone(trusted_sync_identity(human))
        mismatched = dict(right, base={"ref": "main", "sha": "e" * 40})
        _, fake_api = self._mock_api(left, mismatched, "a" * 40)
        with mock.patch("pr_claim_gate.api", side_effect=fake_api), \
                mock.patch("pr_claim_gate._token", return_value="x"):
            same, reason = equivalent_sync_prs(REPO, left, mismatched)
        self.assertFalse(same)
        self.assertEqual(reason, "base_mismatch")

    def test_dependabot_lockfile_pair_allowed_but_human_blocked(self):
        dep1 = {"user": {"login": "dependabot[bot]"}, "head": {"ref": "dependabot/npm_and_yarn/safe-patch-1"}}
        dep2 = {"user": {"login": "dependabot[bot]"}, "head": {"ref": "dependabot/npm_and_yarn/safe-minor-2"}}
        human = {"user": {"login": "alice"}, "head": {"ref": "feat/deps"}}
        self.assertTrue(is_dependabot_lockfile_pair(dep1, dep2, ["package.json", "package-lock.json"]))
        self.assertFalse(is_dependabot_lockfile_pair(dep1, dep2, ["package.json", "src/App.tsx"]))
        self.assertFalse(is_dependabot_lockfile_pair(dep1, human, ["package.json", "package-lock.json"]))
