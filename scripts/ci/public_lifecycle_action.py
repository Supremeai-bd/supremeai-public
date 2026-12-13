#!/usr/bin/env python3
"""Guarded, dry-run-first Public-only lifecycle executor (Public #1009 B4 / A4 input)."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import urllib.request
from pathlib import Path
from typing import Any, Callable

from sync_issue_cross_repo import sanitize_cross_repo_text

REPO = "Supremeai-bd/supremeai-public"
Api = Callable[[str, str, dict[str, Any] | None], Any]
SHA = re.compile(r"^[0-9a-fA-F]{40}$")


def rest(token: str) -> Api:
    def call(method: str, path: str, payload: dict[str, Any] | None = None) -> Any:
        req = urllib.request.Request(
            f"https://api.github.com/repos/{REPO}{path}", method=method,
            data=json.dumps(payload).encode() if payload is not None else None,
            headers={**({"Authorization": f"Bearer {token}"} if token else {}),
                     "Accept": "application/vnd.github+json"},
        )
        with urllib.request.urlopen(req, timeout=30) as response:  # nosec B310 - fixed GitHub host/repo
            raw = response.read()
            return json.loads(raw) if raw else {}
    return call


def comments(issue: int, api: Api) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for page in range(1, 21):
        chunk = api("GET", f"/issues/{issue}/comments?per_page=100&page={page}", None)
        if not isinstance(chunk, list) or not chunk:
            break
        out.extend(chunk)
        if len(chunk) == 100 and page == 20:
            raise ValueError("comment history cap reached; fail closed")
        if len(chunk) < 100:
            break
    return out


def state_matches(issue: dict[str, Any], state: str, reason: str | None = None) -> bool:
    actual = issue.get("state_reason")
    if state == "open":
        return issue.get("state") == "open" and actual in (None, "reopened") and (reason is None or actual == reason)
    return issue.get("state") == state and (reason is None or actual == reason)


def close_blocker(issue: dict[str, Any], item: dict[str, Any]) -> str | None:
    ev = item.get("evidence") or {}
    labels = {x.get("name", "") if isinstance(x, dict) else str(x) for x in issue.get("labels", [])}
    if item.get("intent") != "full" or str(item.get("reference", "")).lower() != "fixes":
        return "partial_or_non_closing_reference"
    if labels & {"type:epic", "type:board", "standing-board"} or any(x.startswith("hold:") for x in labels):
        return "epic_board_or_hold"
    if issue.get("state_reason") == "reopened" and ev.get("reopened_resolved") is not True:
        return "unresolved_reopen"
    if not SHA.fullmatch(str(ev.get("merge_sha") or "")) or ev.get("checks_green") is not True:
        return "missing_sha_pinned_green_evidence"
    if ev.get("acceptance_complete") is not True or not ev.get("checks"):
        return "acceptance_or_checks_incomplete"
    if not isinstance(ev["checks"], list) or any(not isinstance(c, dict) or c.get("conclusion") != "success"
                                                   for c in ev["checks"]):
        return "non_green_check"
    return None


def execute(digest: dict[str, Any], approved: set[int], apply: bool, api: Api) -> list[dict[str, Any]]:
    digest_sha = str(digest.get("digest_sha") or digest.get("sha") or "")
    if not SHA.fullmatch(digest_sha):
        raise ValueError("A4 digest must be SHA-pinned (digest_sha/sha)")
    items = digest.get("actions") or digest.get("candidates") or []
    numbers = [int(x.get("issue") or x.get("number") or 0) for x in items]
    if not items or len(numbers) != len(set(numbers)) or set(numbers) != approved or 0 in numbers:
        raise ValueError("Explicit --approved-issues must exactly equal unique digest actions")
    receipts: list[dict[str, Any]] = []
    for item, number in zip(items, numbers):
        action = str(item.get("action") or "")
        marker = str(item.get("evidence_marker") or "")
        if action not in {"close", "reopen", "retitle", "comment"} or not re.fullmatch(r"[\w:./=-]{8,160}", marker):
            raise ValueError(f"#{number}: invalid action/evidence marker")
        before = api("GET", f"/issues/{number}", None)
        if not isinstance(before, dict) or "pull_request" in before:
            raise ValueError(f"#{number}: Public issue unreadable")
        old_comments = comments(number, api)
        receipt = hashlib.sha256(f"{digest_sha}|{number}|{json.dumps(item, sort_keys=True)}".encode()).hexdigest()[:20]
        tag = f"<!-- public-lifecycle-action:v1:receipt={receipt} -->"
        already = any(tag in str(c.get("body") or "") for c in old_comments)
        expected = item.get("expected") or {}
        exp_state = expected.get("state", item.get("expected_state"))
        exp_reason = expected.get("state_reason", item.get("expected_state_reason"))
        exp_title = expected.get("title", item.get("expected_title"))
        desired_state = "closed" if action == "close" else "open" if action == "reopen" else before["state"]
        desired_reason = "completed" if action == "close" else "reopened" if action == "reopen" else before.get("state_reason")
        desired_title = str(item.get("title") or "") if action == "retitle" else before["title"]
        at_target = state_matches(before, desired_state, desired_reason if desired_state == "closed" else None) and before["title"] == desired_title
        if already:
            if not at_target:
                raise ValueError(f"#{number}: receipt exists but state/title conflicts")
            receipts.append({"receipt": receipt, "issue": number, "status": "already_applied"})
            continue
        if action == "close" and (blocker := close_blocker(before, item)):
            if before.get("state") != "open":
                raise ValueError(f"#{number}: closed issue lacks valid close evidence")
            receipts.append({"receipt": receipt, "issue": number, "status": "kept_open", "reason": blocker})
            continue
        if not at_target:
            if exp_state and not state_matches(before, exp_state, exp_reason):
                raise ValueError(f"#{number}: expected state/reason precondition failed")
            if exp_title is not None and before.get("title") != exp_title:
                raise ValueError(f"#{number}: exact title precondition failed")
        if action == "comment" and not str(item.get("comment") or "").strip():
            raise ValueError(f"#{number}: empty comment")
        row = {"receipt": receipt, "issue": number, "action": action,
               "status": "would_apply" if not apply else "applied", "before_state": before["state"]}
        if apply:
            payload: dict[str, Any] = {}
            if not at_target and action in {"close", "reopen"}:
                payload = {"state": desired_state}
                if action == "close":
                    payload["state_reason"] = "completed"
            if not at_target and action == "retitle":
                payload = {"title": desired_title}
            if payload:  # at_target without receipt = receipt-repair only, no blind PATCH
                api("PATCH", f"/issues/{number}", payload)
            text = (f"{tag}\n**Public lifecycle receipt** — `{action}`, evidence `{marker}`, "
                    f"digest `{digest_sha}`.\n\n" + sanitize_cross_repo_text(str(item.get("comment") or ""))).rstrip()
            api("POST", f"/issues/{number}/comments", {"body": text})
            after = api("GET", f"/issues/{number}", None)
            if (after.get("body") != before.get("body") or after.get("title") != desired_title
                    or not state_matches(after, desired_state, desired_reason if desired_state == "closed" else None)
                    or not any(tag in str(c.get("body") or "") for c in comments(number, api))):
                raise RuntimeError(f"#{number}: post-REST read-back/body preservation failed")
            row.update({"after_state": after["state"], "after_state_reason": after.get("state_reason")})
        receipts.append(row)
    return receipts


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--digest", type=Path, required=True)
    ap.add_argument("--approved-issues", required=True, help="Comma-separated exact Public issue allowlist")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--receipts", type=Path)
    args = ap.parse_args(argv)
    try:
        approved = {int(x) for x in args.approved_issues.split(",") if x.strip()}
        token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""
        if args.apply and not token:
            raise ValueError("apply requires GH_TOKEN/GITHUB_TOKEN")
        rows = execute(json.loads(args.digest.read_text()), approved, args.apply, rest(token))
        if args.receipts:
            old = json.loads(args.receipts.read_text()) if args.receipts.exists() else []
            by_id = {r["receipt"]: r for r in old + rows}
            if len(by_id) != len(old) + sum(r["receipt"] not in {x["receipt"] for x in old} for r in rows):
                raise ValueError("duplicate receipt")
            args.receipts.write_text(json.dumps(list(by_id.values()), ensure_ascii=False, indent=2) + "\n")
        print(json.dumps({"repo": REPO, "mode": "apply" if args.apply else "dry-run", "receipts": rows}, ensure_ascii=False))
        return 0
    except (ValueError, RuntimeError, OSError, json.JSONDecodeError) as exc:
        print(f"::error::lifecycle blocked: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
