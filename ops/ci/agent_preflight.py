#!/usr/bin/env python3
"""Read-only agent readiness/collision preflight (Public #1009 B5); never creates probes."""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Callable

from pr_claim_gate import extract_issue_refs

ROOT = Path(__file__).resolve().parents[2]
Runner = Callable[[list[str], Path], tuple[int, str]]


def run_cmd(cmd: list[str], cwd: Path) -> tuple[int, str]:
    p = subprocess.run(cmd, cwd=cwd, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    return p.returncode, p.stdout.strip()


def local_checks(root: Path, run: Runner = run_cmd) -> list[dict[str, str]]:
    checks: list[dict[str, str]] = []

    def add(name: str, ok: bool, detail: str) -> None:
        checks.append({"name": name, "status": "PASS" if ok else "BLOCKED", "detail": re.sub(r"\s+", " ", detail)[:300]})

    node_pin = (root / ".nvmrc").read_text().strip()
    py_pin = (root / ".github/python-version").read_text().strip()
    code, node = run(["node", "--version"], root)
    m = re.search(r"v(\d+)", node)
    add("node24", code == 0 and node_pin == "24" and bool(m and m.group(1) == "24"), f"pin={node_pin}, actual={node}")
    code, py = run(["python3", "--version"], root)
    m = re.search(r"(\d+\.\d+)\.", py)
    add("python312", code == 0 and py_pin == "3.12" and bool(m and m.group(1) == "3.12"), f"pin={py_pin}, actual={py}")
    code, dirty = run(["git", "status", "--porcelain"], root)
    add("clean-worktree", code == 0 and not dirty, "clean" if not dirty else dirty)
    code, fetched = run(["git", "fetch", "--quiet", "origin", "main"], root)
    if code == 0:
        code, behind = run(["git", "rev-list", "--count", "HEAD..origin/main"], root)
        add("latest-main", code == 0 and behind.strip() == "0", f"behind={behind or fetched}")
    else:
        add("latest-main", False, "origin/main fetch failed: " + fetched)
    if not (root / "node_modules/.bin/prettier").is_file():
        add("dependencies", False, "node_modules missing; run npm ci")
    else:
        code, out = run(["npm", "ls", "--depth=0", "--ignore-scripts"], root)
        add("dependencies", code == 0, "npm dependency tree ready" if code == 0 else out)
    code, out = run(["node", "scripts/sync-versions.mjs", "--check"], root)
    add("generated-pins", code == 0, out or "versions/native lock snapshot clean")
    code, out = run(["python3", "-c", "import json,ssl,urllib.request"], root)
    add("python-stdlib", code == 0, out or "CI stdlib ready")
    return checks


def _gh_pages(path: str, root: Path, run: Runner) -> list[dict]:
    out: list[dict] = []
    for page in range(1, 11):
        code, raw = run(["gh", "api", f"{path}{'&' if '?' in path else '?'}per_page=100&page={page}"], root)
        if code != 0 or not isinstance((chunk := json.loads(raw)), list):
            raise ValueError(f"read-only GitHub GET failed: {path}: {raw[:160]}")
        out.extend(chunk)
        if len(chunk) < 100:
            return out
    raise ValueError(f"GitHub history cap reached: {path}")


def github_checks(repo: str, issue: int, agent: str, touching: list[str], root: Path,
                  run: Runner = run_cmd) -> list[dict[str, str]]:
    checks: list[dict[str, str]] = []

    def add(name: str, ok: bool, detail: str) -> None:
        checks.append({"name": name, "status": "PASS" if ok else "BLOCKED", "detail": re.sub(r"\s+", " ", detail)[:300]})

    code, raw = run(["gh", "api", f"repos/{repo}"], root)
    meta = json.loads(raw) if code == 0 else {}
    perms = meta.get("permissions") or {}
    add("read-only-auth-permission", code == 0 and perms.get("pull") is True and perms.get("push") is True,
        f"GET repo permissions: pull={perms.get('pull')}, push={perms.get('push')}" if code == 0 else raw)
    code, raw = run(["gh", "api", f"repos/{repo}/issues/{issue}"], root)
    target = json.loads(raw) if code == 0 else {}
    if code != 0 or target.get("state") != "open" or "pull_request" in target:
        add("issue-state", False, "target is not a readable OPEN issue")
        return checks
    add("issue-state", True, f"{repo}#{issue} OPEN")
    thread = _gh_pages(f"repos/{repo}/issues/{issue}/comments", root, run)
    claims: list[tuple[str, str]] = []
    releases = []
    for comment in thread:
        body = str(comment.get("body") or "")
        created = str(comment.get("created_at") or "")
        if "atomic-claim-release" in body or "atomic-claim-expiry" in body or "Claim expired" in body:
            releases.append(created)
            continue
        match = re.search(rf"atomic-claim:issue={issue},agent=([\w.:-]+),", body)
        legacy = re.search(r"\*\*Agent:\*\*\s*`([^`]+)`", body) if "Atomic Claim" in body else None
        if match or legacy:
            claims.append((created, (match or legacy).group(1)))  # type: ignore[union-attr]
    latest_release = max(releases, default="")
    latest_claim = max(claims, default=("", ""))
    active_owner = latest_claim[1] if latest_claim[0] and latest_claim[0] >= latest_release else ""
    assignees = [a.get("login") for a in target.get("assignees", [])]
    foreign_assignee = [a for a in assignees if a != agent]
    labels = {x.get("name") for x in target.get("labels", []) if isinstance(x, dict)}
    label_locked = bool(labels & {"status:claimed", "status:in-progress"})
    own_active = not foreign_assignee and (assignees == [agent] or active_owner == agent)
    clear = not assignees and not active_owner and not label_locked
    add("claim-collision", own_active or clear,
        "own idempotent claim" if own_active else "unclaimed" if clear
        else f"active/ambiguous claim owner={active_owner or 'label-or-assignee'}")
    prs = _gh_pages(f"repos/{repo}/pulls?state=open", root, run)
    linked = [p["number"] for p in prs if issue in extract_issue_refs((p.get("body") or "") + "\n" + (p.get("title") or ""), repo)]
    add("pr-reference-collision", not linked and "has-pr" not in labels, f"linked_open_prs={linked}")
    overlaps: dict[int, list[str]] = {}
    planned = [p.strip().removeprefix("./") for p in touching if p.strip()]
    for pr in prs:
        files = [f["filename"] for f in _gh_pages(f"repos/{repo}/pulls/{pr['number']}/files", root, run)]
        hit = [a for a in planned for b in files if a == b or a.startswith(b.rstrip("/") + "/") or b.startswith(a.rstrip("/") + "/")]
        if hit:
            overlaps[pr["number"]] = sorted(set(hit))
    add("file-collision", not overlaps, json.dumps(overlaps) if overlaps else f"checked={len(prs)} open PRs")
    return checks


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--issue", type=int)
    ap.add_argument("--agent", default=os.environ.get("AGENT_ID", ""))
    ap.add_argument("--touching-files", default="")
    ap.add_argument("--repo", default=os.environ.get("GH_REPO", "Supremeai-bd/supremeai-public"))
    ap.add_argument("--local-only", action="store_true")
    args = ap.parse_args(argv)
    try:
        checks = local_checks(ROOT)
        if not args.local_only:
            if not args.issue or not args.agent:
                raise ValueError("--issue and --agent required unless --local-only")
            checks += github_checks(args.repo, args.issue, args.agent, args.touching_files.split(","), ROOT)
    except (ValueError, OSError, json.JSONDecodeError) as exc:
        checks.append({"name": "preflight", "status": "BLOCKED", "detail": str(exc)[:300]})
    for c in checks:
        print(f"::{'notice' if c['status'] == 'PASS' else 'error'} title=Agent preflight::{c['name']} {c['status']} — {c['detail']}")
    print(json.dumps({"status": "PASS" if all(c["status"] == "PASS" for c in checks) else "BLOCKED", "checks": checks}))
    return 0 if all(c["status"] == "PASS" for c in checks) else 1


if __name__ == "__main__":
    raise SystemExit(main())
