"""Dependabot gate balanced policy contract (owner 2026-12-28) — offline পরীক্ষা।

apply-dependabot-update.yml-এর decision wiring (auto/hold/close), compatibility
lookup, parity→close রাউটিং আর non-npm soak বাগ-ফিক্স লক করা। সিদ্ধান্তের
আসল গাণিতিক যাচাই workflow-এর classify shell-এ (scenario simulation দিয়ে
প্রমাণিত); এখানে শুধু contract অপরিবর্তিত থাকা ধরা হয়।
"""

from __future__ import annotations

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / ".github/workflows/apply-dependabot-update.yml"


class DependabotGatePolicyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.text = WORKFLOW.read_text(encoding="utf-8")

    def test_compat_and_alert_lookup_enabled(self) -> None:
        self.assertIn("compat-lookup: true", self.text)
        self.assertIn("alert-lookup: true", self.text)
        self.assertIn("updated-dependencies-json", self.text)

    def test_decision_outputs_wired(self) -> None:
        for name in ("decision", "compat_min", "compat_known", "maintainer_changes"):
            self.assertIn(f"steps.classify.outputs.{name}", self.text)
        # downstream jobs শুধু decision/compat_min পড়ে (compat_known/maintainer summary-তে)।
        for name in ("decision", "compat_min"):
            self.assertIn(f"needs.analyse.outputs.{name}", self.text)

    def test_three_way_routing(self) -> None:
        self.assertIn("needs.analyse.outputs.decision == 'auto'", self.text)
        self.assertIn("needs.analyse.outputs.decision == 'hold'", self.text)
        self.assertIn("needs.analyse.outputs.decision == 'close'", self.text)
        self.assertIn("'Auto-reject (parity fail / lowest compatibility)'", self.text)
        self.assertIn('gh pr close "$PR"', self.text)

    def test_parity_fail_routes_to_close_not_red_job(self) -> None:
        segment = self.text.split("Gate: @types/node", 1)[1].split("Gate: lockfile", 1)[0]
        self.assertIn("parity=fail", segment)
        self.assertNotIn("exit 1", segment)
        self.assertIn('reason="parity gate fail', self.text)

    def test_non_npm_soak_uses_dependabot_cooldown(self) -> None:
        self.assertIn('if [ "$ecosystem" != "npm" ]; then eff_soak="pass"; fi', self.text)

    def test_thresholds_documented_in_classify(self) -> None:
        self.assertIn("(v >= 80)", self.text)
        self.assertIn("(v >= 90)", self.text)
        self.assertIn("(v < 50)", self.text)

    def test_warning_summary_waits_for_close_job(self) -> None:
        self.assertIn(
            "needs: [analyse, auto-merge, flag-for-human, close-low-compat]",
            self.text,
        )


if __name__ == "__main__":
    unittest.main()
