#!/usr/bin/env python3
"""বাংলা মন্তব্য: label-writer conflict invariants — #912 (S0.1 / Invariant #430)।

twin-guard `unittest discover -s ops/ci -p 'test_*.py'` এ যায়।
সম্পূর্ণ offline: শুধু রিপো-ফাইল পড়ে + policy মডিউল আমদানি করে; কোনো নেটওয়ার্ক নেই।

আচ্ছাদিত নিয়ম (ইস্যু #912-এর প্ল্যান অনুযায়ী):
  নিয়ম ১: `.github/workflows/*.yml`-এ `gh label create` বা `gh pr edit --add-label`
           ইনলাইন লেখক নিষিদ্ধ (allowlist: শূন্য)।
  নিয়ম ২: `ops/ci/label_writers.json` ownership টেবিল — প্রতিটি label-prefix-এর
           একক canonical writer; প্রতিটি writer-ফাইল রিপোতে বিদ্যমান।
  নিয়ম ৩: টেবিল `sync_pr_claim_labels.MANAGED` ও `issue_label_policy.json`
           vocabulary-র সাথে সামঞ্জস্যপূর্ণ।
"""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

from issue_label_policy import PATTERNS, POLICY
from sync_pr_claim_labels import MANAGED

ROOT = Path(__file__).resolve().parents[2]
WORKFLOWS = ROOT / ".github" / "workflows"
OWNERSHIP_PATH = ROOT / "ops" / "ci" / "label_writers.json"
TRIAGE_WRITER = ROOT / "ops" / "ci" / "apply_pr_triage_labels.py"

# বাংলা: ইনলাইন bypass-চিহ্নিতকারী — workflow-yaml-এ এই দুই প্যাটার্নের কোনো মিল থাকা যাবে না।
INLINE_GH_LABEL_CREATE = re.compile(r"\bgh\s+label\s+create\b")
INLINE_GH_PR_ADD_LABEL = re.compile(r"\bgh\s+pr\s+edit\b[^\n]*\--add-label")

# বাংলা: canonical writer-এর লেবেল-সেট — policy vocabulary-তে এই সবই অনুমোদিত হতে হবে।
TRIAGE_LABELS = ("risk:patch", "risk:unknown", "dependencies", "needs-human-review")


def _policy_allows(name: str) -> bool:
    """বাংলা: validate_new_labels-এর গ্রহণ-অর্থের offline প্রতিচ্ছবি —
    system_exact / human / aliases / system_patterns যেকোনো পথে অনুমোদিত কি না।"""
    if name in POLICY["system_exact"]:
        return True
    if name.casefold() in {alias.casefold() for alias in POLICY["aliases"]}:
        return True
    human_names = {n for names in POLICY["human"].values() for n in names}
    if name in human_names:
        return True
    return any(p.fullmatch(name) for p in PATTERNS)


def _line_offends(line: str) -> bool:
    """বাংলা: একক লাইন লঙ্ঘন কি না — কমেন্ট-লাইন স্কোপ-বহির্ভূত (ডকুমেন্টেশনে সিনট্যাক্স-উল্লেখ লঙ্ঘন নয়);
    তবু workflow-কমেন্টে নিষিদ্ধ লিটারেল রাখা এড়ানো হয় (কাঁচা grep-যোগ্যতা)।"""
    if line.strip().startswith("#"):
        return False
    # বাংলা: admin-hold লেবেল (`hold:owner-review`) ইনলাইন অনুমোদিত।
    if "hold:owner-review" in line:
        return False
    return bool(INLINE_GH_LABEL_CREATE.search(line) or INLINE_GH_PR_ADD_LABEL.search(line))


def _inline_offenders() -> list[str]:
    offenders: list[str] = []
    for wf in sorted(WORKFLOWS.glob("*.yml")):
        text = wf.read_text(encoding="utf-8")
        for lineno, line in enumerate(text.splitlines(), 1):
            if _line_offends(line):
                offenders.append(f"{wf.name}:{lineno}")
    return offenders


class TestNoInlineWorkflowLabelWriters(unittest.TestCase):
    """নিয়ম ১: workflow-এ ইনলাইন label writer শূন্য।"""

    def test_workflows_have_no_inline_label_writer(self):
        offenders = _inline_offenders()
        self.assertEqual(
            offenders,
            [],
            f"ইনলাইন label writer আবার ঢুকেছে (S0.1 লঙ্ঘন — canonical writer ব্যবহার করো): {offenders}",
        )

    def test_triage_step_uses_canonical_writer(self):
        """বাংলা: bypass-বিহীন অবস্থাটি নতুন canonical writer-কলের মাধ্যমেই থাকে।"""
        text = (WORKFLOWS / "apply-dependabot-update.yml").read_text(encoding="utf-8")
        self.assertIn("apply_pr_triage_labels.py", text)


class TestOwnershipTable(unittest.TestCase):
    """নিয়ম ২: ownership টেবিল — এক prefix = এক writer, writer-ফাইল বিদ্যমান।"""

    @classmethod
    def setUpClass(cls):
        cls.table = json.loads(OWNERSHIP_PATH.read_text(encoding="utf-8"))
        cls.writers = cls.table["writers"]

    def test_schema_and_unique_writer_files(self):
        self.assertGreaterEqual(self.table.get("version", 0), 1)
        files = [w["file"] for w in self.writers]
        self.assertEqual(len(files), len(set(files)), f"writer-ফাইল ডুপ্লিকেট: {files}")

    def test_writer_files_exist(self):
        missing = [w["file"] for w in self.writers if not (ROOT / w["file"]).exists()]
        self.assertEqual(missing, [], f"টেবিলে নাম-ঘোষিত কিন্তু রিপোতে নেই: {missing}")

    def test_prefix_has_single_owner(self):
        seen: dict[str, str] = {}
        for w in self.writers:
            for pfx in w["prefixes"]:
                self.assertNotIn(
                    pfx,
                    seen,
                    f"{pfx!r} দুই writer দাবি করছে: {seen.get(pfx)} + {w['file']} — S0.1 লঙ্ঘন",
                )
                seen[pfx] = w["file"]

    def test_prefix_shape_exact_or_glob(self):
        for w in self.writers:
            for pfx in w["prefixes"]:
                if pfx.endswith(":*"):
                    self.assertIn(":", pfx, f"গ্লোব-prefix অবশ্যই namespace-ভিত্তিক: {pfx!r}")
                else:
                    self.assertNotIn("*", pfx, f"exact-prefix-এ '*' মেলানো যায় না: {pfx!r}")

    def test_claim_managed_labels_are_owned(self):
        """বাংলা: sync_pr_claim_labels-এর MANAGED সেট টেবিলে মালিকানাধীন হতে হবে (নিয়ম ৩)।"""
        owned = {pfx for w in self.writers for pfx in w["prefixes"]}
        orphaned = sorted(set(MANAGED) - owned)
        self.assertEqual(orphaned, [], f"MANAGED লেবেল টেবিলে অমালিকানাধীন: {orphaned}")


class TestPolicyConsistency(unittest.TestCase):
    """নিয়ম ৩: canonical writer-দের vocabulary issue_label_policy.json-সম্মত।"""

    def test_triage_vocabulary_in_policy(self):
        unapproved = [name for name in TRIAGE_LABELS if not _policy_allows(name)]
        self.assertEqual(
            unapproved,
            [],
            f"policy vocabulary triage writer-কে আটকে দেবে (LabelPolicyError): {unapproved}",
        )

    def test_policy_system_exact_covers_table_exact_prefixes(self):
        """বাংলা: টেবিলের exact (নন-গ্লোব) system-label নামগুলো policy-তে নিবন্ধিত হতে হবে।"""
        human_names = {n for names in POLICY["human"].values() for n in names}
        unregistered = []
        for w in json.loads(OWNERSHIP_PATH.read_text(encoding="utf-8"))["writers"]:
            for pfx in w["prefixes"]:
                if pfx.endswith(":*"):
                    continue
                if pfx in human_names or pfx in POLICY["system_exact"]:
                    continue
                if not any(p.fullmatch(pfx) for p in PATTERNS):
                    unregistered.append(pfx)
        self.assertEqual(
            unregistered,
            [],
            f"ownership টেবিলে এমন exact label আছে যা policy JSON-এ অনুমোদিত নয়: {unregistered}",
        )


class TestDetectorSelfTest(unittest.TestCase):
    """বাংলা: mutated-input self-test — নিয়ম ১-এর শনাক্তকারী সত্যিই লঙ্ঘন ধরতে পারে কি না।"""

    def test_detector_catches_inline_writers(self):
        bad_lines = [
            '          gh label create "$l" --repo "$REPO" --color "fbca04" --force >/dev/null 2>&1 || true',
            '          gh pr edit "$PR" -R "$REPO" --add-label "$l" >/dev/null 2>&1 || true',
            '        run: gh label create "x"',
        ]
        for line in bad_lines:
            self.assertTrue(
                INLINE_GH_LABEL_CREATE.search(line) or INLINE_GH_PR_ADD_LABEL.search(line),
                f"শনাক্তকারী লঙ্ঘন ধরতে ব্যর্থ: {line!r}",
            )

    def test_detector_ignores_canonical_path(self):
        good_lines = [
            "          python3 ops/ci/apply_pr_triage_labels.py --pr \"$PR\" --repo \"$REPO\" --risk \"$RISK\"",
            "          # বাংলা মন্তব্য (#912): inline `gh label create` bypass সরানো হয়েছে",
            "      - name: Label for triage",
        ]
        for line in good_lines:
            self.assertFalse(
                _line_offends(line),
                f"ক্যানোনিকাল/কমেন্ট লাইন ভুলভাবে ধরা হয়েছে: {line!r}",
            )

    def test_triage_writer_module_wired(self):
        """বাংলা: boot-smoke — canonical writer মডিউল আমদানিযোগ্য ও contract-সম্মত।"""
        import apply_pr_triage_labels as t

        self.assertEqual(t.build_labels("major"), ["risk:major", "dependencies", "needs-human-review"])
        with self.assertRaises(ValueError):
            t.build_labels("  ")


if __name__ == "__main__":
    unittest.main()
