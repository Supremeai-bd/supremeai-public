#!/usr/bin/env python3
"""Canonical PR Landing Decision & Admin-Approval Hold Gate (`pr_landing_gate.py`).

Implements SupremeAI's autonomous PR landing & human-in-the-loop (HITL) governance:
1. Evaluates whether a PR genuinely requires Admin Approval (`ADMIN_APPROVAL_PATHS`:
   workflows, auth/session security, Tauri native capabilities/dependencies, governance
   guards, or explicit `hold:*` / `needs-human-review` labels).
2. Normal PRs (`LOW` / `MEDIUM` risk: UI, features, edge routes, tests, docs, VSIX, etc.):
   - Automatically removes stale `hold:admin-approval` / `approved-by:*` labels if present.
   - Immediately outputs `decision=AUTO_MERGE` once CI passes.
3. Sensitive PRs (`HIGH` risk — requires Admin Approval):
   - Inspects GitHub PR reviews from repository admins (`ADMIN_LOGINS`).
   - If NO admin `APPROVED` review (with no newer `CHANGES_REQUESTED`) exists:
     * Applies `hold:admin-approval` label via the single canonical label-writer contract
       (validated against `issue_label_policy.json`, respecting Invariant S0.1 / #430).
     * Posts or updates a single idempotent comment (`<!-- pr-admin-approval-gate -->`)
       explaining the exact sensitive files touched and holding merge until approved.
     * Outputs `decision=HOLD_ADMIN_APPROVAL`.
   - Once an authorized admin approves:
     * Removes `hold:admin-approval` and records `approved-by:<admin>`.
     * Outputs `decision=AUTO_MERGE` so the PR merges automatically into `main`.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
from typing import Any
from urllib.parse import quote

from issue_label_policy import validate_new_labels
from pr_claim_gate import api, api_paged

HOLD_ADMIN_LABEL = "hold:admin-approval"
HOLD_ADMIN_COLOR = "d93f0b"
HOLD_ADMIN_DESC = "Sensitive path touched — held until repository admin approves"
APPROVED_BY_PREFIX = "approved-by:"
APPROVED_BY_COLOR = "0e8a16"
GATE_COMMENT_MARKER = "<!-- pr-admin-approval-gate -->"

# Authorized 6 Organization / Repository Admins of `Supremeai-bd` whose `APPROVED` review unlocks `hold:admin-approval`.
ORG_ADMIN_LOGINS = frozenset(
    {
        "paykaribazaronline",
        "njelmedia",
        "saifulhaqueniloy",
        "ziaulhaquezia01",
        "itnjel",
        "supremeaibd",
    }
)
DEFAULT_ADMIN_LOGINS = ORG_ADMIN_LOGINS

# Any existing PR label that explicitly blocks autonomous merge until cleared/reviewed.
# Note: `hold:ci-failed` is transient (applied by Tower when any check fails on an older SHA/run);
# once live CI checks pass, `pr_landing_gate.py` clears `hold:ci-failed` automatically instead of deadlocking!
EXTERNAL_HOLD_LABELS = frozenset(
    {
        "needs-human-review",
        "queue:needs-owner-review",
        "queue:hold",
        "queue:needs-fix",
        "hold:merge-conflict",
        "hold:dynamic-refactor",
    }
)


def parse_admin_logins(raw: str | None = None) -> frozenset[str]:
    if not raw or not raw.strip():
        return ORG_ADMIN_LOGINS
    parsed = {part.strip().lower() for part in raw.split(",") if part.strip()}
    return frozenset(parsed) or ORG_ADMIN_LOGINS


def resolve_org_and_repo_admins(
    repo: str,
    explicit_csv: str | None = None,
) -> frozenset[str]:
    """Resolve the live set of Org/Repo Admins via GitHub API, unioned with the 6 canonical Org Admins.

    Ensures all 6 `Supremeai-bd` Org Admins ALWAYS have approve access (even if token scope on a
    public runner cannot query org membership), while also dynamically honoring any newly added
    Org/Repo admin without code edits.
    """
    if explicit_csv and explicit_csv.strip():
        return parse_admin_logins(explicit_csv)

    admins = set(ORG_ADMIN_LOGINS)
    try:
        collabs = api_paged(repo, f"/repos/{repo}/collaborators?permission=admin")
        for c in collabs:
            login = (c.get("login") or "").strip().lower()
            perms = c.get("permissions") or {}
            if login and (perms.get("admin") is True or not perms):
                admins.add(login)
    except Exception:
        # Public GITHUB_TOKEN may return 403 on collaborators endpoint; canonical 6 Org Admins remain active.
        pass
    return frozenset(admins)


def find_latest_admin_approval(
    reviews: list[dict[str, Any]],
    pr_author: str = "",
    admin_logins: frozenset[str] = ORG_ADMIN_LOGINS,
) -> tuple[bool, str]:
    """Return `(approved, reviewer_login)` from the latest decisive Org Admin review(s).

    - All 6 `Supremeai-bd` Org Admins (`ORG_ADMIN_LOGINS`) have full approval authority.
    - Tracks each Org Admin reviewer's latest non-COMMENTED state (`APPROVED` vs `CHANGES_REQUESTED` / `DISMISSED`).
    - Any active `CHANGES_REQUESTED` from an Org Admin blocks merge even if another approved earlier.
    """
    latest_by_admin: dict[str, str] = {}
    order: list[str] = []

    for rev in reviews:
        login_raw = ((rev.get("user") or {}).get("login") or "").strip()
        login = login_raw.lower()
        state = (rev.get("state") or "").strip().upper()
        if not login or login not in admin_logins:
            continue
        if state == "COMMENTED" or not state:
            continue
        latest_by_admin[login] = state
        if login in order:
            order.remove(login)
        order.append(login)

    if any(st == "CHANGES_REQUESTED" for st in latest_by_admin.values()):
        return False, ""

    for login in reversed(order):
        if latest_by_admin.get(login) == "APPROVED":
            return True, login

    return False, ""


def evaluate_landing_decision(
    *,
    risk_tier: str,
    guard_passed: bool,
    is_draft: bool,
    current_labels: set[str],
    reviews: list[dict[str, Any]],
    pr_author: str = "",
    admin_logins: frozenset[str] = DEFAULT_ADMIN_LOGINS,
    ai_verdict: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Pure decision engine for unit-testable PR landing governance."""
    risk = (risk_tier or "HIGH").strip().upper()

    if is_draft:
        return {
            "decision": "HOLD_DRAFT",
            "needs_admin_approval": False,
            "approved_by": "",
            "add_labels": [],
            "remove_labels": [],
            "reason": "PR is currently in Draft state.",
        }

    if not guard_passed:
        return {
            "decision": "OWNER_REVIEW",
            "needs_admin_approval": True,
            "approved_by": "",
            "add_labels": [HOLD_ADMIN_LABEL],
            "remove_labels": [],
            "reason": "Smart PR Guard preflight did not pass.",
        }

    # Check if an external hold label (e.g., Dependabot major/minor `needs-human-review` or merge-conflict) is set
    # (`hold:ci-failed` is cleared automatically when live CI is green, not treated as a permanent blocker)
    blocking_external = sorted(
        lbl
        for lbl in current_labels
        if lbl in EXTERNAL_HOLD_LABELS
        or (lbl.startswith("hold:") and lbl not in {HOLD_ADMIN_LABEL, "hold:ci-failed"})
    )
    stale_ci_failed = ["hold:ci-failed"] if "hold:ci-failed" in current_labels else []

    approved, approver = find_latest_admin_approval(
        reviews, pr_author=pr_author, admin_logins=admin_logins
    )

    # Requires Admin Approval when HIGH risk OR when Dependabot/queue flagged `needs-human-review`
    requires_admin = (risk == "HIGH") or ("needs-human-review" in current_labels) or (
        "queue:needs-owner-review" in current_labels
    )

    # Hard queue blockers (`hold:merge-conflict`, `queue:needs-fix`, etc.) always hold
    hard_blockers = [
        lbl
        for lbl in blocking_external
        if lbl not in {"needs-human-review", "queue:needs-owner-review"}
    ]
    if hard_blockers:
        return {
            "decision": "HOLD_BLOCKED",
            "needs_admin_approval": False,
            "approved_by": "",
            "add_labels": [],
            "remove_labels": [],
            "reason": f"Blocked by active hold label(s): {', '.join(hard_blockers)}",
        }

    if not requires_admin:
        # LOW or MEDIUM risk -> Auto-merge immediately! Clean up any stale hold:admin-approval / hold:ci-failed labels.
        stale = sorted(
            {lbl for lbl in current_labels if lbl in {HOLD_ADMIN_LABEL, "hold:ci-failed"}}
        )
        return {
            "decision": "AUTO_MERGE",
            "needs_admin_approval": False,
            "approved_by": approver,
            "add_labels": [],
            "remove_labels": stale,
            "reason": f"{risk} risk PR passed all CI gates — no admin approval required.",
        }

    # Sensitive / HIGH risk PR: check admin approval OR verified AI PR Review APPROVE (>=85%)!
    if approved and approver:
        approved_label = f"{APPROVED_BY_PREFIX}{approver}"
        to_remove = sorted(
            {lbl for lbl in current_labels if lbl in {HOLD_ADMIN_LABEL, "hold:ci-failed"}}
        )
        to_add = [] if approved_label in current_labels else [approved_label]
        return {
            "decision": "AUTO_MERGE",
            "needs_admin_approval": True,
            "approved_by": approver,
            "add_labels": to_add,
            "remove_labels": to_remove,
            "reason": f"HIGH risk / admin-gated PR approved by @{approver} — unlocked for auto-merge.",
        }

    # Security (#1192 follow-up to #1193): AI verdict এখন সম্পূর্ণ advisory —
    # HIGH-risk PR আর AI APPROVE দিয়ে unlock হয় না। #1193 comment-author
    # যাচাই forged comment বন্ধ করেছে, কিন্তু PR content-এর prompt-injection
    # দিয়ে bot-এর verdict-ই প্রভাবিত করা যায়; তাই `ai_verdict` প্যারামিটারটি
    # backward-compat-এর জন্য রাখা হয়েছে, সিদ্ধান্তে এর কোনো ওজন নেই —
    # HIGH-risk-এ admin approval-ই একমাত্র unlock পথ (fail-closed)।

    # Not yet approved -> apply `hold:admin-approval` (and clear stale `hold:ci-failed`) and hold!
    to_add = [] if HOLD_ADMIN_LABEL in current_labels else [HOLD_ADMIN_LABEL]
    stale_approved = sorted(
        {
            *(lbl for lbl in current_labels if lbl.startswith(APPROVED_BY_PREFIX)),
            *stale_ci_failed,
        }
    )
    return {
        "decision": "OWNER_REVIEW",
        "needs_admin_approval": True,
        "approved_by": "",
        "add_labels": to_add,
        "remove_labels": stale_approved,
        "reason": "Touches sensitive admin-gated paths (CI workflow, auth/security, Tauri capabilities, or governance) — held with `hold:admin-approval` until an admin approves.",
    }


def _ensure_label_definition(repo: str, name: str, repo_labels: set[str]) -> None:
    validate_new_labels([name], repo_labels)
    if name in repo_labels:
        return
    color = HOLD_ADMIN_COLOR if name == HOLD_ADMIN_LABEL else APPROVED_BY_COLOR
    desc = HOLD_ADMIN_DESC if name == HOLD_ADMIN_LABEL else "Admin review approval recorded"
    try:
        api(
            repo,
            "POST",
            f"/repos/{repo}/labels",
            {"name": name, "color": color, "description": desc},
        )
    except urllib.error.HTTPError as exc:
        code = getattr(exc, "code", None)
        exc.close()
        if code != 422:
            raise
    repo_labels.add(name)


def reconcile_pr_labels(
    repo: str,
    pr_number: int,
    add_labels: list[str],
    remove_labels: list[str],
) -> None:
    if not add_labels and not remove_labels:
        return
    repo_labels = {x["name"] for x in api_paged(repo, f"/repos/{repo}/labels")}
    for name in add_labels:
        _ensure_label_definition(repo, name, repo_labels)
    if add_labels:
        api(
            repo,
            "POST",
            f"/repos/{repo}/issues/{pr_number}/labels",
            {"labels": add_labels},
        )
    for name in remove_labels:
        try:
            api(
                repo,
                "DELETE",
                f"/repos/{repo}/issues/{pr_number}/labels/{quote(name, safe='')}",
            )
        except urllib.error.HTTPError as exc:
            code = getattr(exc, "code", None)
            exc.close()
            if code != 404:
                raise


def build_hold_comment(
    pr_number: int,
    risk_tier: str,
    sensitive_files: list[str],
    admin_logins: frozenset[str] = ORG_ADMIN_LOGINS,
) -> str:
    file_bullets = (
        "\n".join(f"- `{p}`" for p in sensitive_files[:12])
        if sensitive_files
        else "- _(flagged by risk/review label)_"
    )
    admins_formatted = ", ".join(f"`@{a}`" for a in sorted(admin_logins))
    return (
        f"{GATE_COMMENT_MARKER}\n"
        f"### 🛡️ Org Admin Approval Required (`{HOLD_ADMIN_LABEL}`)\n\n"
        f"PR **#{pr_number}** passed automated preflight checks, and is **on hold** because it modifies "
        f"admin-gated critical paths (**Risk Tier: `{risk_tier}`**):\n\n"
        f"{file_bullets}\n\n"
        f"**Authorized Org Admins ({len(admin_logins)}):** {admins_formatted}\n\n"
        f"**Next step:** Once any of the 6 Org Admins submits an **Approve** review on this PR "
        f"(or removes `{HOLD_ADMIN_LABEL}`), the hold label will clear automatically and the PR will squash-merge into `main`."
    )


def upsert_hold_comment_if_needed(
    repo: str,
    pr_number: int,
    risk_tier: str,
    sensitive_files: list[str],
    admin_logins: frozenset[str] = ORG_ADMIN_LOGINS,
) -> None:
    body = build_hold_comment(pr_number, risk_tier, sensitive_files, admin_logins)
    comments = api_paged(repo, f"/repos/{repo}/issues/{pr_number}/comments")
    for c in comments:
        if GATE_COMMENT_MARKER in (c.get("body") or ""):
            if (c.get("body") or "").strip() != body.strip():
                api(
                    repo,
                    "PATCH",
                    f"/repos/{repo}/issues/comments/{c['id']}",
                    {"body": body},
                )
            return
    api(repo, "POST", f"/repos/{repo}/issues/{pr_number}/comments", {"body": body})


def filter_admin_gated_files(files: list[str]) -> list[str]:
    """Identify which changed files triggered the HIGH / admin-approval requirement."""
    import re

    patterns = (
        re.compile(r"^\.github/workflows/"),
        re.compile(r"^functions/api/auth"),
        re.compile(r"^src/services/auth"),
        re.compile(r"^src/server/middleware/auth"),
        re.compile(r"^src-tauri/(?:Cargo\.|tauri\.conf\.json|capabilities/)"),
        re.compile(r"^scripts/(?:smart-pr-guard\.mjs|apply-branch-protection)"),
        re.compile(r"^ops/ci/(?:pr_claim_gate|pr_landing_gate|issue_label_policy|label_writers)"),
    )
    return [f for f in files if any(p.search(f) for p in patterns)]


TRUSTED_AI_VERDICT_AUTHORS = frozenset({"github-actions[bot]"})
AI_VERDICT_COMMENT_MARKER = "<!-- ai-pr-review-verdict -->"
AI_VERDICT_JSON_PREFIX = "<!-- ai-verdict-json:"


def extract_trusted_ai_verdict(
    comments: list[dict[str, Any]],
    head_sha: str,
) -> dict[str, Any] | None:
    """P0 security: only accept AI verdict comments authored by github-actions[bot].

    # বাংলা মন্তব্য: যেকোনো ইউজারের কমেন্ট থেকে `<!-- ai-verdict-json:... -->` নেওয়া হলে
    # PR author নিজেই জাল APPROVE বসিয়ে HIGH-risk admin hold বাইপাস করতে পারত। তাই
    # শুধুমাত্র `github-actions[bot]`-এর কমেন্ট + ক্যানোনিকাল মার্কার + ম্যাচিং head_sha গ্রহণ করা হয়।
    """
    if not head_sha:
        return None
    for c in reversed(comments):
        if not isinstance(c, dict):
            continue
        author = ((c.get("user") or {}).get("login") or "").strip().lower()
        if author not in TRUSTED_AI_VERDICT_AUTHORS:
            continue
        cbody = c.get("body") or ""
        if AI_VERDICT_COMMENT_MARKER not in cbody or AI_VERDICT_JSON_PREFIX not in cbody:
            continue
        start = cbody.find(AI_VERDICT_JSON_PREFIX) + len(AI_VERDICT_JSON_PREFIX)
        end = cbody.find(" -->", start)
        if end <= start:
            continue
        try:
            parsed = json.loads(cbody[start:end])
        except ValueError:
            continue
        if not isinstance(parsed, dict) or parsed.get("head_sha") != head_sha:
            continue
        # Defense-in-depth (#1192 follow-up): verdict/confidence schema যাচাই —
        # bot comment-এর payload-ও অপ্রত্যাশিত হলে (_extract_json ব্যর্থতা ইত্যাদি)
        # সেটি unlock-এর ভিত্তি হতে পারে না। Provider allowlist ইচ্ছাকৃতভাবে
        # বাধ্যতামূলক নয়: author যাচাই-ই আসল সুরক্ষা, provider শুধু তথ্যমূলক।
        if parsed.get("verdict") not in {"APPROVE", "HOLD"}:
            continue
        try:
            confidence = int(parsed.get("confidence", 0))
        except (ValueError, TypeError):
            continue
        parsed["confidence"] = max(0, min(100, confidence))
        return parsed
    return None


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Evaluate PR auto-merge vs admin-approval hold.")
    parser.add_argument("--pr", type=int, required=True)
    parser.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "Supremeai-bd/supremeai-public"))
    parser.add_argument("--risk", default=os.environ.get("RISK_TIER", "LOW"))
    parser.add_argument("--guard-passed", default=os.environ.get("PR_GUARD_PASSED", "true"))
    parser.add_argument("--admins", default=os.environ.get("SUPREMEAI_ADMIN_APPROVERS", ""))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)

    guard_ok = str(args.guard_passed).strip().lower() == "true"
    admin_logins = (
        parse_admin_logins(args.admins)
        if args.dry_run
        else resolve_org_and_repo_admins(args.repo, args.admins)
    )

    pr = api(args.repo, "GET", f"/repos/{args.repo}/pulls/{args.pr}")
    if not pr:
        print(f"ERROR: PR #{args.pr} not found in {args.repo}", file=sys.stderr)
        return 2

    is_draft = bool(pr.get("draft"))
    head_sha = ((pr.get("head") or {}).get("sha") or "").strip()
    pr_author = ((pr.get("user") or {}).get("login") or "").strip()
    current_labels = {lbl["name"] for lbl in (pr.get("labels") or []) if isinstance(lbl, dict) and "name" in lbl}
    reviews = api_paged(args.repo, f"/repos/{args.repo}/pulls/{args.pr}/reviews")
    changed_files = [f["filename"] for f in api_paged(args.repo, f"/repos/{args.repo}/pulls/{args.pr}/files")]

    ai_verdict: dict[str, Any] | None = None
    if head_sha:
        try:
            comments = api_paged(args.repo, f"/repos/{args.repo}/issues/{args.pr}/comments")
            ai_verdict = extract_trusted_ai_verdict(comments, head_sha)
        except Exception:
            ai_verdict = None

    outcome = evaluate_landing_decision(
        risk_tier=args.risk,
        guard_passed=guard_ok,
        is_draft=is_draft,
        current_labels=current_labels,
        reviews=reviews,
        pr_author=pr_author,
        admin_logins=admin_logins,
        ai_verdict=ai_verdict,
    )

    print("==========================================")
    print("   SupremeAI PR Landing Gate Assessment")
    print("==========================================")
    print(f"PR: #{args.pr} (author: @{pr_author}, draft: {is_draft})")
    print(f"Risk Tier: {args.risk}")
    print(f"Needs Admin Approval: {outcome['needs_admin_approval']}")
    print(f"Decision: {outcome['decision']}")
    print(f"Reason: {outcome['reason']}")
    if outcome["add_labels"]:
        print(f"Labels to add: {outcome['add_labels']}")
    if outcome["remove_labels"]:
        print(f"Labels to remove: {outcome['remove_labels']}")
    print("==========================================")

    if not args.dry_run:
        reconcile_pr_labels(
            args.repo,
            args.pr,
            outcome["add_labels"],
            outcome["remove_labels"],
        )
        if outcome["decision"] == "OWNER_REVIEW" and HOLD_ADMIN_LABEL in (
            current_labels | set(outcome["add_labels"])
        ):
            sensitive = filter_admin_gated_files(changed_files)
            upsert_hold_comment_if_needed(args.repo, args.pr, args.risk, sensitive, admin_logins)

    gh_out = os.environ.get("GITHUB_OUTPUT")
    if gh_out:
        with open(gh_out, "a", encoding="utf-8") as fh:
            fh.write(f"decision={outcome['decision']}\n")
            fh.write(f"needs_admin_approval={str(outcome['needs_admin_approval']).lower()}\n")
            fh.write(f"approved_by={outcome['approved_by']}\n")

    gh_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if gh_summary:
        icon = "🚀" if outcome["decision"] == "AUTO_MERGE" else "🛡️"
        with open(gh_summary, "a", encoding="utf-8") as fh:
            fh.write(
                f"### {icon} PR Landing Decision: `{outcome['decision']}`\n"
                f"- **Risk Tier:** `{args.risk}`\n"
                f"- **Admin Approval Required:** `{outcome['needs_admin_approval']}`\n"
                f"- **Reason:** {outcome['reason']}\n\n"
            )

    return 0


if __name__ == "__main__":
    sys.exit(main())
