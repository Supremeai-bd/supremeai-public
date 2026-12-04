#!/usr/bin/env python3
"""বাংলা মন্তব্য: branch_creation_guard-এর offline unit tests।"""

import unittest

from branch_creation_guard import classify_ref, decide, has_actor_claim


def _issue(state="open", assignees=()):
    return {"state": state, "assignees": [{"login": a} for a in assignees]}


class TestClassify(unittest.TestCase):
    def test_agent_with_issue(self):
        self.assertEqual(classify_ref("agent/587-saiful-work"), ("enforce", 587))
        self.assertEqual(classify_ref("refs/heads/agent/601-x"), ("enforce", 601))

    def test_agent_without_issue(self):
        self.assertEqual(classify_ref("agent/my-work"), ("enforce", None))

    def test_exempt_prefixes(self):
        for ref in ("arena/56498feb-supremeai-public", "sync/patch-abc",
                    "bot/sync-monorepo", "dependabot/npm/next", "release/v1.2.3", "main"):
            self.assertEqual(classify_ref(ref)[0], "skip", ref)


class TestDecide(unittest.TestCase):
    def test_valid_claim_keeps(self):
        action, _ = decide("agent/9-x", _issue(assignees=["agent-1"]), True, [], "agent-1", "read")
        self.assertEqual(action, "keep")

    def test_missing_issue_deletes(self):
        action, reason = decide("agent/9-x", None, False, [], "agent-1", "read")
        self.assertEqual(action, "delete")
        self.assertIn("নেই", reason)

    def test_closed_issue_deletes(self):
        action, _ = decide("agent/9-x", _issue(state="closed"), True, [], "agent-1", "read")
        self.assertEqual(action, "delete")

    def test_no_claim_deletes(self):
        action, _ = decide("agent/9-x", _issue(), True, [], "agent-1", "read")
        self.assertEqual(action, "delete")

    def test_marker_claim_keeps(self):
        comments = [{"body": "<!-- atomic-claim:issue=9,agent=agent-1,ts=1,ttl=30m -->"}]
        action, _ = decide("agent/9-x", _issue(), True, comments, "agent-1", "read")
        self.assertEqual(action, "keep")

    def test_human_admin_advisory(self):
        action, _ = decide("agent/9-x", None, False, [], "alice", "admin")
        self.assertEqual(action, "advisory")

    def test_skip_mode_keeps(self):
        action, _ = decide("arena/x", None, False, [], "agent-1", "none")
        self.assertEqual(action, "keep")


class TestClaimEvidence(unittest.TestCase):
    def test_assignee(self):
        self.assertTrue(has_actor_claim(_issue(assignees=["bob"]), [], "bob"))
        self.assertFalse(has_actor_claim(_issue(assignees=["bob"]), [], "alice"))

    def test_agent_line(self):
        comments = [{"body": "🎯 **Atomic Claim — #9**\n**Agent:** `carol`\n"}]
        self.assertTrue(has_actor_claim(_issue(), comments, "carol"))


if __name__ == "__main__":
    unittest.main()
