#!/usr/bin/env python3
"""বাংলা মন্তব্য: sync_pr_claim_labels.plan_label_change-এর unit tests (offline)।"""

import unittest

from sync_pr_claim_labels import plan_label_change


class TestPlan(unittest.TestCase):
    def test_open_pr_flips_no_pr(self):
        # #587-এর near-miss: PR খোলা অবস্থায় no-pr টিকে ছিল → এখন সঙ্গে সঙ্গে has-pr
        plan = plan_label_change({"status:unclaimed", "no-pr"}, pr_open=True,
                                 other_open_refs=False)
        self.assertEqual(plan, {"add": ["has-pr"], "remove": ["no-pr"]})

    def test_open_pr_already_has(self):
        self.assertIsNone(
            plan_label_change({"status:claimed", "has-pr"}, True, False)
        )

    def test_closed_no_other_sets_no_pr(self):
        plan = plan_label_change({"status:claimed", "has-pr"}, pr_open=False,
                                 other_open_refs=False)
        self.assertEqual(plan, {"add": ["no-pr"], "remove": ["has-pr"]})

    def test_closed_other_open_keeps_has_pr(self):
        self.assertIsNone(
            plan_label_change({"has-pr"}, pr_open=False, other_open_refs=True)
        )

    def test_closed_neither_label_adds_no_pr(self):
        plan = plan_label_change({"status:unclaimed"}, pr_open=False,
                                 other_open_refs=False)
        self.assertEqual(plan, {"add": ["no-pr"], "remove": []})

    def test_unmanaged_untouched(self):
        # has-pr/no-pr/status নেই → জোর করে লেবেল দেওয়া হবে না
        self.assertIsNone(plan_label_change({"area:ci", "P1-high"}, True, False))

    def test_open_no_managed_no_change(self):
        self.assertIsNone(plan_label_change({"area:ci"}, pr_open=True, other_open_refs=False))


if __name__ == "__main__":
    unittest.main()
