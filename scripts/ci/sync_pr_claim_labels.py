#!/usr/bin/env python3
"""PR-event ভিত্তিক has-pr/no-pr label sync — #577-এর item 1।

বাংলা মন্তব্য: public repo-তে কোনো PR খোলা/বন্ধ হলে referenced ইস্যুর
`has-pr`/`no-pr` লেবেল সঙ্গে সঙ্গে মিলিয়ে দেওয়া হয় — নইলে প্রতিদিন ০৩:০০Z
reconcile-এর আগ পর্যন্ত stale `no-pr` থাকে (#587 near-miss হয়েছে ঠিক এটায়)।

সীমাবদ্ধতা (issue_lifecycle.py-এর সাথে conflict এড়াতে ইচ্ছাকৃত):
  * শুধু `has-pr`/`no-pr` ছোঁয় — `status:*` label বা assignee কখনো নয়;
    reconcile/status-transition owner বন্ধোতরীভাবে `issue_lifecycle.py`।
  * শুধু OPEN referenced issues-এ; closed/PR-type/bridge-workorder বাদ।
  * logic `issue_lifecycle.plan_labels`-এর সাথে মিল: open PR থাকলে has-pr,
    নাহলে no-pr (একই হিসাব daily reconcile করে — এখানে শুধু সময় আগে)।

Usage:
  scripts/ci/sync_pr_claim_labels.py --pr 602 --event opened --apply
  (default = dry-run print; --apply ছাড়া কিছু বদলায় না)
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from typing import Any

from pr_claim_gate import (
    DEFAULT_REPO,
    _label_names,
    api,
    api_paged,
    extract_issue_refs,
    is_bridge_workorder,
)

MANAGED = {"has-pr", "no-pr", "status:claimed", "status:in-progress", "status:unclaimed"}


def plan_label_change(
    current_labels: set[str], pr_open: bool, other_open_refs: bool
) -> dict[str, list[str]] | None:
    """এক ইস্যুর জন্য label plan (None = কিছু বদলাতে হবে না)।"""
    if not (current_labels & MANAGED):
        return None  # unmanaged issue — নিজের লেবেল দিয়ে জোর করে নয়
    want_has = pr_open or other_open_refs
    add: list[str] = []
    remove: list[str] = []
    if want_has:
        if "has-pr" not in current_labels:
            add.append("has-pr")
        if "no-pr" in current_labels:
            remove.append("no-pr")
    else:
        if "has-pr" in current_labels:
            remove.append("has-pr")
        if "no-pr" not in current_labels:
            add.append("no-pr")
    if not add and not remove:
        return None
    return {"add": add, "remove": remove}


def _apply(repo: str, issue_number: int, plan: dict[str, list[str]]) -> None:
    if plan["add"]:
        api(repo, "POST", f"/repos/{repo}/issues/{issue_number}/labels", {"labels": plan["add"]})
    for lbl in plan["remove"]:
        api(repo, "DELETE", f"/repos/{repo}/issues/{issue_number}/labels/{lbl}")


def run(pr_number: int, event: str, repo: str, apply: bool) -> int:
    pr = api(repo, "GET", f"/repos/{repo}/pulls/{pr_number}")
    if not pr:
        print(f"ERROR: PR #{pr_number} not found", file=sys.stderr)
        return 2
    pr_open = pr.get("state") == "open"
    refs = sorted(extract_issue_refs(pr.get("body") or "", repo))
    if not refs:
        print("No linked-issue references — nothing to sync.")
        return 0

    # closed event-এ অন্য কোনো open PR কি এখনো এই ইস্যু রেফার করছে দেখতে হবে
    other_bodies: list[str] = []
    if not pr_open:
        for opr in api_paged(repo, f"/repos/{repo}/pulls?state=open"):
            if opr.get("number") != pr_number:
                other_bodies.append(opr.get("body") or "")

    changed = 0
    for num in refs:
        issue = api(repo, "GET", f"/repos/{repo}/issues/{num}")
        if not issue or issue.get("state") != "open" or "pull_request" in issue:
            print(f"  #{num}: closed/PR/missing — skipped")
            continue
        if is_bridge_workorder(issue):
            print(f"  #{num}: bridge workorder — skipped")
            continue
        other_refs = any(num in extract_issue_refs(b, repo) for b in other_bodies)
        plan = plan_label_change(_label_names(issue), pr_open, other_refs)
        if plan is None:
            print(f"  #{num}: labels already correct")
            continue
        action = "APPLY" if apply else "DRY-RUN"
        print(f"  #{num}: {action} +{plan['add']} -{plan['remove']}")
        if apply:
            _apply(repo, num, plan)
        changed += 1
    print(f"{'Synced' if apply else 'Would sync'} {changed}/{len(refs)} issue(s).")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Sync has-pr/no-pr labels on PR events")
    ap.add_argument("--pr", type=int, required=True)
    ap.add_argument("--event", required=True, choices=["opened", "reopened", "closed"])
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY") or DEFAULT_REPO)
    ap.add_argument("--apply", action="store_true", help="label change সত্যিকারভাবে করো")
    args = ap.parse_args(argv)
    return run(args.pr, args.event, args.repo, args.apply)


if __name__ == "__main__":
    sys.exit(main())
