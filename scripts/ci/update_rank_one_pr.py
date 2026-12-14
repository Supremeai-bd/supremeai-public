#!/usr/bin/env python3
"""বাংলা মন্তব্য: main push-এ শুধু fresh, eligible rank-1 PR আপডেট; merge/force-push নয়।"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from collections.abc import Callable
from typing import Any
from urllib.parse import quote

RANK = "queue:rank-1"
BLOCKED = {"queue:needs-fix", "queue:needs-owner-review", "queue:hold", "hold:admin-approval"}
Gh = Callable[[list[str], dict[str, Any] | None], Any]


def gh_json(args: list[str], payload: dict[str, Any] | None = None) -> Any:
    command = ["gh", *args]
    if payload is not None:
        command += ["--input", "-"]
    completed = subprocess.run(
        command, input=json.dumps(payload) if payload is not None else None,
        text=True, capture_output=True, check=True, timeout=30,
    )
    return json.loads(completed.stdout) if completed.stdout.strip() else None


def update_rank_one(repo: str, *, gh: Gh = gh_json, dry_run: bool = False) -> str:
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        raise ValueError("Expected owner/repository")
    # বাংলা মন্তব্য: দুইটি পাওয়া মানেই ambiguous queue; কাউকে অনুমানে নির্বাচন নয়।
    candidates = gh([
        "pr", "list", "--repo", repo, "--state", "open", "--label", RANK,
        "--limit", "2", "--json", "number",
    ], None)
    if not isinstance(candidates, list) or len(candidates) > 1:
        raise ValueError("Ambiguous or malformed rank-one candidate list")
    if not candidates:
        return "no-ranked-pr"
    number = candidates[0].get("number") if isinstance(candidates[0], dict) else None
    if type(number) is not int or number <= 0:
        raise ValueError("Invalid pull request number")
    # বাংলা মন্তব্য: list snapshot পুরোনো হতে পারে—write-এর আগে PR আবার পড়তে হবে।
    pr = gh([
        "pr", "view", str(number), "--repo", repo, "--json",
        "state,isDraft,labels,mergeable,mergeStateStatus,headRefOid,baseRefName",
    ], None)
    if not isinstance(pr, dict) or not isinstance(pr.get("labels"), list):
        raise ValueError("Malformed pull request state")
    labels = set()
    for label in pr["labels"]:
        if not isinstance(label, dict) or not isinstance(label.get("name"), str):
            raise ValueError("Malformed pull request labels")
        labels.add(label["name"])
    if pr.get("state") != "OPEN" or pr.get("isDraft") is not False:
        return "ineligible-state"
    if pr.get("baseRefName") != "main" or RANK not in labels or labels & BLOCKED:
        return "ineligible-queue"
    issue = f"repos/{repo}/issues/{number}"
    if pr.get("mergeable") == "CONFLICTING" or pr.get("mergeStateStatus") == "DIRTY":
        if dry_run:
            return "would-mark-conflict"
        # বাংলা মন্তব্য: targeted label delta; অন্য agent-এর label/assignee overwrite নয়।
        # আগে needs-fix, তারপর rank সরাই—প্রথম write ফেল করলে rank হারানো চলবে না।
        gh(["api", "--method", "POST", f"{issue}/labels"], {"labels": ["queue:needs-fix"]})
        for label in sorted(labels):
            if re.fullmatch(r"queue:rank-\d+", label):
                gh(["api", "--method", "DELETE", f"{issue}/labels/{quote(label, safe='')}"], None)
        return "marked-conflict"
    head = pr.get("headRefOid")
    if not isinstance(head, str) or not re.fullmatch(r"[0-9a-fA-F]{40}", head):
        raise ValueError("Missing expected head SHA")
    # বাংলা মন্তব্য: main push-এর পর পরই mergeStateStatus প্রায়ই BLOCKED/UNKNOWN থাকে —
    # supremeai-এর মতো compare/{head}...main (ahead_by > 0) দিয়ে আসল behind অবস্থা যাচাই করি।
    is_behind = pr.get("mergeable") == "MERGEABLE" and pr.get("mergeStateStatus") == "BEHIND"
    if not is_behind and pr.get("mergeStateStatus") != "CLEAN":
        compare = gh(["api", f"repos/{repo}/compare/{head}...main"], None)
        ahead_by = compare.get("ahead_by", 0) if isinstance(compare, dict) else 0
        is_behind = isinstance(ahead_by, int) and ahead_by > 0
    if not is_behind:
        return "not-behind-or-unknown"
    if dry_run:
        return "would-update"
    # বাংলা মন্তব্য: REST পুরোনো gh-তেও চলে; head বদলে গেলে GitHub write প্রত্যাখ্যান করবে।
    # 403/422 বা timeout কখনো || true দিয়ে সফল হিসেবে লুকাব না; merge/rebase নয়।
    gh(["api", "--method", "PUT", f"repos/{repo}/pulls/{number}/update-branch"],
       {"expected_head_sha": head})
    return "update-requested"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", ""))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    try:
        outcome = update_rank_one(args.repo, gh=gh_json, dry_run=args.dry_run)
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        # বাংলা মন্তব্য: credentials বা untrusted API body log-এ নয়; ব্যর্থ exit status দৃশ্যমান।
        print(f"::error::Rank-one branch updater failed ({type(error).__name__})", file=sys.stderr)
        return 1
    print(f"Rank-one branch updater: {outcome}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
