#!/usr/bin/env python3
"""Branch Creation Guard (AGENTS gate row: no-branch-without-claim)।

বাংলা মন্তব্য: নতুন `agent/*` branch তৈরি হলে যাচাই করে — branch-এ issue-number
থাকতে হবে, issue open থাকতে হবে, আর branch owner-এর সেই issue-তে claim থাকতে
হবে (assignee / atomic-claim marker / '**Agent:**' line)। উল্লঙ্ঘণ হলে
**self-heal**: branch delete + issue-তে ব্যাখ্যা-কমেন্ট।

Safety (destructive action বলে fail-open):
  * শুধু `agent/*` prefix enforce হয় — arena/sync/bot/dependabot/release/...
    platform/automation branches exempt (Arena session branches issue-number
    ছাড়াও তৈরি হয়, সেগুলো এই guard ছুঁবে না)।
  * admin/write permission (মানুষ/OWNER) → advisory only (delete নয়)।
  * verification-এ API error হলে delete করা হয় না (positive confirmation ছাড়া
    কোনো branch মুছবে না)।
  * শুধু `create` event → existing branches grandfathered।

Exit: 0 = keep/advisory/skip, 1 = violation ছিল, remediated (delete+comment),
      2 = usage/config error।
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from typing import Any

from pr_claim_gate import DEFAULT_REPO, api, api_paged

ENFORCE_PREFIX = "agent/"
SKIP_PREFIXES = (
    "arena/",
    "sync/",
    "bot/",
    "dependabot/",
    "release/",
    "gh-pages",
    "hotfix/",
    "main",
    "master",
    "develop",
)

_AGENT_RE = re.compile(r"^agent/(\d+)(?:-|$)")


def classify_ref(ref: str) -> tuple[str, int | None]:
    """→ (mode, issue_number); mode: skip | enforce."""
    name = ref.removeprefix("refs/heads/")
    if name in {"main", "master", "develop", "gh-pages"} or not name.startswith(ENFORCE_PREFIX):
        return "skip", None
    m = _AGENT_RE.match(name)
    if not m:
        # agent/<slug> — issue number নেই → enforceable violation candidate
        return "enforce", None
    return "enforce", int(m.group(1))


def has_actor_claim(issue: dict[str, Any] | None, comments: list[dict[str, Any]], actor: str) -> bool:
    """issue-তে নির্দিষ্ট actor-এর claim আছে কিনা (label-lie tolerant)।"""
    if not issue:
        return False
    actor_l = actor.lower()
    assignees = {(a.get("login") or "").lower() for a in issue.get("assignees", [])}
    if actor_l in assignees:
        return True
    for c in comments:
        b = c.get("body") or ""
        if re.search(rf"atomic-claim:issue=\d+,agent={re.escape(actor)}\b", b):
            return True
        if "Atomic Claim" in b and f"**Agent:** `{actor}`" in b:
            return True
    return False


def decide(
    ref: str,
    issue: dict[str, Any] | None,
    issue_found: bool,
    comments: list[dict[str, Any]],
    actor: str,
    permission: str,
) -> tuple[str, str]:
    """→ (action, reason); action: keep | advisory | delete।"""
    mode, issue_num = classify_ref(ref)
    if mode == "skip":
        return "keep", "non-agent branch prefix — exempt"
    if permission in {"admin", "write"}:
        return "advisory", (
            f"human/privileged actor `{actor}` ({permission}) — advisory only, branch kept"
        )
    if not issue_found or issue is None:
        return "delete", f"issue #{issue_num} নেই/পড়া যায়নি — branch-এর কোনো claim নেই"
    if issue.get("state") != "open":
        return "delete", f"issue #{issue_num} {issue.get('state')} — বন্ধ ইস্যুতে নতুন work branch নয়"
    if not has_actor_claim(issue, comments, actor):
        return "delete", f"issue #{issue_num}-তে `{actor}`-এর claim নেই (assignee/marker অনুপস্থিত)"
    return "keep", f"issue #{issue_num} open + claim verified for `{actor}`"


def run(ref: str, actor: str, repo: str) -> int:
    mode, issue_num = classify_ref(ref)
    if mode == "skip":
        print(f"[branch-guard] skip: {ref} (non-agent prefix)")
        return 0

    # permission (মানুষ- advisory): collaborators endpoint
    permission = "none"
    try:
        perm = api(repo, "GET", f"/repos/{repo}/collaborators/{actor}/permission")
        if isinstance(perm, dict):
            permission = perm.get("permission") or "none"
    except Exception as exc:
        print(f"[branch-guard] permission lookup failed ({exc}) — treating as unprivileged", file=sys.stderr)

    issue: dict[str, Any] | None = None
    issue_found = False
    comments: list[dict[str, Any]] = []
    if issue_num is not None:
        try:
            issue = api(repo, "GET", f"/repos/{repo}/issues/{issue_num}")
            issue_found = issue is not None
            if issue_found:
                comments = api_paged(repo, f"/repos/{repo}/issues/{issue_num}/comments")
        except Exception as exc:
            print(f"[branch-guard] issue fetch failed: {exc} — NO deletion (fail-open)", file=sys.stderr)
            return 0

    action, reason = decide(ref, issue, issue_found, comments, actor, permission)
    branch = ref.removeprefix("refs/heads/")
    print(f"[branch-guard] {branch}: {action} — {reason}")

    if action == "delete":
        try:
            api(repo, "DELETE", f"/repos/{repo}/git/refs/heads/{branch}")
        except Exception as exc:
            print(f"[branch-guard] delete failed: {exc}", file=sys.stderr)
            return 0  # ব্যর্থতায় red? — deletion attempt হয়েছে বলে signal দরকার, তবু fail-open
        if issue_num is not None and issue_found:
            try:
                api(
                    repo,
                    "POST",
                    f"/repos/{repo}/issues/{issue_num}/comments",
                    {
                        "body": (
                            f"🗑️ **Branch Creation Guard (self-heal):** branch `{branch}` "
                            f"মুছে ফেলা হয়েছে — {reason}। "
                            "AGENTS: 'নো ক্লেইম, নো কোড' / claim করে `agent/<issue>-slug` branch নিয়ে আয়।"
                        )
                    },
                )
            except Exception as exc:
                print(f"[branch-guard] comment failed: {exc}", file=sys.stderr)
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="no-branch-without-claim guard (on:create)")
    ap.add_argument("--ref", required=True, help="branch name or refs/heads/...")
    ap.add_argument("--actor", required=True, help="github.actor")
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY") or DEFAULT_REPO)
    args = ap.parse_args(argv)
    return run(args.ref, args.actor, args.repo)


if __name__ == "__main__":
    sys.exit(main())
