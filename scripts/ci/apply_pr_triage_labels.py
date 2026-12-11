#!/usr/bin/env python3
"""বাংলা মন্তব্য: dependency-triage লেবেলের একক canonical writer — #912।

apply-dependabot-update.yml-এর "Label for triage" স্টেপ আগে ইনলাইন
`gh label create ... || true` + `gh pr edit ... --add-label ... || true`
লিখত — একই label-namespace-এ দ্বিতীয় writer + `|| true`-এ নীরব ব্যর্থতা,
দুটোই Invariant S0.1 (#430) লঙ্ঘন। এখন সেই স্টেপ এই স্ক্রিপ্টের মাধ্যমেই লেখে:

  * vocabulary `issue_label_policy.json`-এর বিপরীতে যাচাই — অনুমোদন-বহির্ভূত
    নতুন নাম এখানেই স্পষ্ট ব্যর্থ হয় (LabelPolicyError), চুপচাপ লেখা হয় না
  * PR-এ লেবেল আগেই থাকলে idempotent skip — পুনঃরান নিরাপদ
  * যেকোনো REST ব্যর্থতা স্পষ্ট exit(2) — কোনো নীরব দমন নেই

Usage:
  python3 scripts/ci/apply_pr_triage_labels.py --pr 42 --repo owner/repo --risk major
  (workflow: .github/workflows/apply-dependabot-update.yml → "Label for triage")
"""
from __future__ import annotations

import argparse
import sys
import urllib.error

from issue_label_policy import LabelPolicyError, validate_new_labels
from pr_claim_gate import api, api_paged

# বাংলা মন্তব্য: এই writer-এর মালিকানাধীন namespace — scripts/ci/label_writers.json-এও একই দাবি আছে।
TRIAGE_LABELS = ("dependencies", "needs-human-review")
RISK_PREFIX = "risk:"
LABEL_COLOR = "fbca04"


def build_labels(risk: str) -> list[str]:
    """বাংলা: classify-এর risk output থেকে সম্পূর্ণ triage লেবেল-সেট (ক্রম স্থিতিশীল)।"""
    name = risk.strip()
    if not name:
        raise ValueError("risk output খালি — classify স্টেপ ভাঙা; অন্ধ লেবেল নিষিদ্ধ")
    return [RISK_PREFIX + name, *TRIAGE_LABELS]


def apply(repo: str, pr: int, risk: str) -> int:
    wanted = build_labels(risk)
    repo_labels = {x["name"] for x in api_paged(repo, f"/repos/{repo}/labels")}
    # বাংলা: রিপোর বিদ্যমান লেবেল-সেটের বিপরীতে vocabulary যাচাই — অনুমোদিত নয় এমন
    # নতুন নাম এখানেই ধরা পড়ে; policy-বহির্ভূত কিছু চুপচাপ তৈরি হয় না।
    validate_new_labels(wanted, repo_labels)

    current = {x["name"] for x in api_paged(repo, f"/repos/{repo}/issues/{pr}/labels")}
    added = 0
    for name in wanted:
        if name in current:
            continue
        if name not in repo_labels:
            try:
                api(repo, "POST", f"/repos/{repo}/labels", {"name": name, "color": LABEL_COLOR})
            except urllib.error.HTTPError as exc:
                if getattr(exc, "code", None) != 422:  # 422 = label আগেই আছে (race) — নিরাপদ
                    raise
            repo_labels.add(name)
        api(repo, "POST", f"/repos/{repo}/issues/{pr}/labels", {"labels": [name]})
        print(f"  +{name}")
        added += 1
    print(f"triage labels: {added} added, {len(wanted) - added} already present")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description="Apply dependency-triage labels to a PR (single canonical writer — #912)"
    )
    ap.add_argument("--pr", type=int, required=True)
    ap.add_argument("--repo", required=True)
    ap.add_argument("--risk", required=True)
    args = ap.parse_args(argv)
    try:
        return apply(args.repo, args.pr, args.risk)
    except LabelPolicyError as exc:
        # বাংলা: vocabulary drift = স্পষ্ট ব্যর্থতা — `|| true`-এর নীরব দমন এখানে ফিরে আসে না।
        print(f"ERROR: label policy rejected triage labels: {exc}", file=sys.stderr)
        return 2
    except urllib.error.HTTPError as exc:
        print(f"ERROR: GitHub REST failure: {exc.code} {exc.reason}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
