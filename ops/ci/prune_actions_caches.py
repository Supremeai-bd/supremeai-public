#!/usr/bin/env python3
"""LRU + Closed-PR GitHub Actions Cache Pruner.

# বাংলা মন্তব্য: টাইম-ভিত্তিক (>24h) ডিলিটের বদলে নিরাপদ LRU নীতি:
# ১) Closed/Merged PR (`refs/pull/<N>/merge`) এর সব cache ডিলিট।
# ২) `refs/heads/main`-এ সর্বশেষ ব্যবহৃত (`last_accessed_at`) টপ N-টি (ডিফল্ট ৩৫)
#    hot cache রেখে বাকি পুরনোগুলো ডিলিট — যাতে ২-৫ দিন PR না হলেও hot cache অক্ষত থাকে।
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from typing import Any

PR_REF_RE = re.compile(r"^refs/pull/(\d+)/")


def _api(method: str, path: str) -> Any:
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""
    req = urllib.request.Request(
        f"https://api.github.com{path}",
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "User-Agent": "supremeai-cache-pruner/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=25) as r:
        raw = r.read().decode("utf-8", errors="replace")
        return json.loads(raw) if raw.strip() else {}


def list_all_caches(repo: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    page = 1
    while page <= 20:
        data = _api("GET", f"/repos/{repo}/actions/caches?per_page=100&page={page}")
        batch = data.get("actions_caches") or []
        out.extend(batch)
        if len(batch) < 100:
            break
        page += 1
    return out


def list_open_pr_numbers(repo: str) -> set[int]:
    open_prs: set[int] = set()
    page = 1
    while page <= 10:
        batch = _api("GET", f"/repos/{repo}/pulls?state=open&per_page=100&page={page}")
        if not isinstance(batch, list) or not batch:
            break
        for pr in batch:
            if isinstance(pr, dict) and isinstance(pr.get("number"), int):
                open_prs.add(pr["number"])
        if len(batch) < 100:
            break
        page += 1
    return open_prs


def select_caches_to_delete(
    caches: list[dict[str, Any]],
    open_prs: set[int],
    *,
    keep_main: int = 35,
) -> list[dict[str, Any]]:
    to_delete: list[dict[str, Any]] = []
    main_caches: list[dict[str, Any]] = []

    for c in caches:
        ref = str(c.get("ref") or "")
        m = PR_REF_RE.match(ref)
        if m:
            pr_num = int(m.group(1))
            if pr_num not in open_prs:
                to_delete.append(c)
        elif ref == "refs/heads/main":
            main_caches.append(c)

    main_caches.sort(key=lambda x: str(x.get("last_accessed_at") or ""), reverse=True)
    if len(main_caches) > keep_main:
        to_delete.extend(main_caches[keep_main:])
    return to_delete


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Prune closed-PR and cold main GitHub Actions caches (LRU).")
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", "Supremeai-bd/supremeai-public"))
    ap.add_argument("--keep-main", type=int, default=35, help="Number of hottest main caches to keep (default: 35)")
    ap.add_argument("--dry-run", action="store_true", help="Report what would be deleted without deleting")
    args = ap.parse_args(argv)

    caches = list_all_caches(args.repo)
    open_prs = list_open_pr_numbers(args.repo)
    targets = select_caches_to_delete(caches, open_prs, keep_main=args.keep_main)
    reclaim_mb = sum(int(c.get("size_in_bytes") or 0) for c in targets) / (1024 * 1024)

    print(
        f"Caches total={len(caches)}, open_prs={len(open_prs)}, "
        f"prune_candidates={len(targets)} (~{reclaim_mb:.1f} MB), keep_main={args.keep_main}"
    )

    if args.dry_run:
        return 0

    deleted = 0
    for c in targets:
        cid = c.get("id")
        try:
            _api("DELETE", f"/repos/{args.repo}/actions/caches/{cid}")
            deleted += 1
        except urllib.error.HTTPError as exc:
            print(f"WARN: failed to delete cache {cid}: HTTP {exc.code}")

    print(f"Deleted {deleted}/{len(targets)} stale cache(s) (~{reclaim_mb:.1f} MB reclaimed).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
