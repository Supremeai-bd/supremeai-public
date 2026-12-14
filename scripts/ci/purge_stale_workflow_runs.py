#!/usr/bin/env python3
"""GitHub Actions workflow run retention & deduplication janitor (`supremeai-public`).

বাংলা মন্তব্য: `supremeai` মূল রিপোর `purge_stale_workflow_runs.py` ও owner-approved retention
নীতির প্যারিটি অনুযায়ী প্রতি পাইপলাইন পরিচ্ছন্ন রাখে:
  ১. চলমান (`in_progress` / `queued` / `waiting`), বর্তমান `main` HEAD, ওপেন PR-এর বর্তমান
     `head_sha` / `hold:*` লেবেলযুক্ত PR এবং `release` ইভেন্টের রান সবসময় সুরক্ষিত (`keep`)।
  ২. প্রতিটি workflow-এর জন্য:
     - সর্বশেষ ১০টি সফল PR রান (`event in PR_EVENTS and conclusion == 'success'`) রাখা হয়।
     - সর্বশেষ ১০টি সফল নন-PR পাইপলাইন রান (`push` / `workflow_dispatch` / `create` ইত্যাদি) রাখা হয়।
     - সর্বশেষ ১০টি শিডিউলড/নাইটলি রান (`event == 'schedule'`) রাখা হয়।
  ৩. ব্যর্থ রান (`failure` / `timed_out` / `startup_failure`):
     - প্রতি workflow-এর **সবচেয়ে পুরোনো (oldest)** ব্যর্থ রান এবং প্রতিটি স্বতন্ত্র
       `(workflow, event_class, failed_jobs)` সিগনেচারের **সবচেয়ে পুরোনো রান + শেষ ২টি সাম্প্রতিক টেইল**
       সুরক্ষিত রেখে মাঝের ডুপ্লিকেট ব্যর্থ রানগুলো মোছা হয়।
  ৪. পুরোনো `cancelled` / `skipped` এবং সীমাতিরিক্ত পুরোনো `success` রান মোছা হয়।
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any

API = "https://api.github.com"
DEFAULT_REPO = "Supremeai-bd/supremeai-public"
PR_EVENTS = frozenset({"pull_request", "pull_request_target", "pull_request_review"})
FAILURE_CONCLUSIONS = frozenset({"failure", "timed_out", "startup_failure"})
KEEP_SUCCESS_DEFAULT = 10
KEEP_SCHEDULE_DEFAULT = 10
FAILURE_TAIL_DEFAULT = 2


def get_github_token() -> str:
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""
    if token.strip():
        return token.strip()
    try:
        res = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True, check=True)
        return res.stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return ""


def _req(url: str, token: str, method: str = "GET") -> urllib.request.Request:
    return urllib.request.Request(
        url,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "User-Agent": "SupremeAI-Public-Workflow-Retention",
        },
    )


def get_json(repo: str, token: str, path: str) -> Any:
    with urllib.request.urlopen(_req(f"{API}/repos/{repo}/{path}", token), timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_all_runs(repo: str, token: str, max_pages: int = 40) -> list[dict[str, Any]]:
    runs: list[dict[str, Any]] = []
    for page in range(1, max_pages + 1):
        data = get_json(repo, token, f"actions/runs?per_page=100&page={page}")
        batch = data.get("workflow_runs") or []
        runs.extend(batch)
        if len(batch) < 100:
            break
    return runs


def fetch_open_prs(repo: str, token: str) -> list[dict[str, Any]]:
    prs: list[dict[str, Any]] = []
    for page in range(1, 10):
        batch = get_json(repo, token, f"pulls?state=open&per_page=100&page={page}")
        if not isinstance(batch, list) or not batch:
            break
        prs.extend(batch)
        if len(batch) < 100:
            break
    return prs


def enrich_failed_jobs(repo: str, token: str, runs: list[dict[str, Any]]) -> None:
    failed = [
        r for r in runs if r.get("status") == "completed" and r.get("conclusion") in FAILURE_CONCLUSIONS
    ]

    def _load(run: dict[str, Any]) -> tuple[int, list[str]]:
        rid = int(run["id"])
        if run.get("conclusion") == "startup_failure":
            return rid, ["startup_failure"]
        if isinstance(run.get("_failed_jobs"), list):
            return rid, [str(x) for x in run["_failed_jobs"]]
        try:
            payload = get_json(repo, token, f"actions/runs/{rid}/jobs?per_page=50")
            names = sorted(
                {
                    str(j.get("name"))
                    for j in (payload.get("jobs") or [])
                    if isinstance(j, dict) and j.get("conclusion") in FAILURE_CONCLUSIONS
                }
            )
            return rid, names or ["unknown"]
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError):
            return rid, ["unknown"]

    with ThreadPoolExecutor(max_workers=10) as pool:
        mapped = dict(pool.map(_load, failed))
    for run in failed:
        run["_failed_jobs"] = mapped.get(int(run["id"]), ["unknown"])


def plan_retention(
    runs: list[dict[str, Any]],
    *,
    main_sha: str,
    open_prs: list[dict[str, Any]],
    keep_pr_success: int = KEEP_SUCCESS_DEFAULT,
    keep_pipeline_success: int = KEEP_SUCCESS_DEFAULT,
    keep_schedule: int = KEEP_SCHEDULE_DEFAULT,
    failure_tail: int = FAILURE_TAIL_DEFAULT,
) -> tuple[list[dict[str, Any]], dict[int, str]]:
    """Returns `(to_delete_oldest_first, kept_reasons_by_id)`."""
    deduped = {int(r["id"]): r for r in runs}
    rows = sorted(
        deduped.values(),
        key=lambda r: (str(r.get("created_at") or ""), int(r["id"])),
        reverse=True,
    )

    open_heads = {str((p.get("head") or {}).get("sha") or "") for p in open_prs}
    open_branches = {str((p.get("head") or {}).get("ref") or "") for p in open_prs}

    keep_reasons: dict[int, str] = {}

    def keep(rid: int, reason: str) -> None:
        if rid not in keep_reasons:
            keep_reasons[rid] = reason

    for r in rows:
        rid = int(r["id"])
        if r.get("status") != "completed":
            keep(rid, "active_or_queued")
            continue
        if main_sha and r.get("head_sha") == main_sha:
            keep(rid, "current_main_head")
        if r.get("head_sha") in open_heads or (
            r.get("event") in PR_EVENTS and r.get("head_branch") in open_branches
        ):
            keep(rid, "open_pr_evidence")
        if r.get("event") == "release":
            keep(rid, "release_event")

    wf_pr_ok: Counter[str] = Counter()
    wf_pipe_ok: Counter[str] = Counter()
    wf_sched: Counter[str] = Counter()

    for r in rows:
        if r.get("status") != "completed":
            continue
        rid = int(r["id"])
        wf = str(r.get("path") or r.get("name") or "unknown").split("/")[-1]
        ev = str(r.get("event") or "")
        co = str(r.get("conclusion") or "")

        if ev == "schedule":
            wf_sched[wf] += 1
            if wf_sched[wf] <= keep_schedule:
                keep(rid, f"newest_{keep_schedule}_schedule:{wf}")

        if co == "success":
            if ev in PR_EVENTS:
                wf_pr_ok[wf] += 1
                if wf_pr_ok[wf] <= keep_pr_success:
                    keep(rid, f"newest_{keep_pr_success}_pr_success:{wf}")
            else:
                wf_pipe_ok[wf] += 1
                if wf_pipe_ok[wf] <= keep_pipeline_success:
                    keep(rid, f"newest_{keep_pipeline_success}_pipeline_success:{wf}")

    wf_failures: dict[str, list[tuple[str, int]]] = defaultdict(list)
    sig_failures: dict[tuple[str, str, str], list[tuple[str, int]]] = defaultdict(list)

    for r in rows:
        if r.get("status") == "completed" and r.get("conclusion") in FAILURE_CONCLUSIONS:
            wf = str(r.get("path") or r.get("name") or "unknown").split("/")[-1]
            ev_cls = "pr" if r.get("event") in PR_EVENTS else str(r.get("event") or "")
            jobs_sig = "|".join(r.get("_failed_jobs") or ["unknown"])
            entry = (str(r.get("created_at") or ""), int(r["id"]))
            wf_failures[wf].append(entry)
            sig_failures[(wf, ev_cls, jobs_sig)].append(entry)

    for wf, entries in wf_failures.items():
        entries.sort()
        keep(entries[0][1], f"oldest_failed_workflow:{wf}")

    for sig, entries in sig_failures.items():
        entries.sort()
        keep(entries[0][1], f"oldest_failed_signature:{sig[0]}")
        for _, rid in entries[-max(1, failure_tail) :]:
            keep(rid, f"latest_failed_tail:{sig[0]}")

    to_delete = [r for r in reversed(rows) if int(r["id"]) not in keep_reasons]
    return to_delete, keep_reasons


def delete_runs(repo: str, token: str, runs: list[dict[str, Any]], workers: int = 12) -> dict[str, int]:
    stats: Counter[str] = Counter()

    def _del(rid: int) -> str:
        try:
            with urllib.request.urlopen(
                _req(f"{API}/repos/{repo}/actions/runs/{rid}", token, "DELETE"), timeout=20
            ) as resp:
                return "deleted" if resp.status in (200, 204) else f"http_{resp.status}"
        except urllib.error.HTTPError as exc:
            return "already_gone" if exc.code == 404 else f"http_{exc.code}"
        except (urllib.error.URLError, TimeoutError):
            return "network_error"

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        futs = [pool.submit(_del, int(r["id"])) for r in runs]
        for fut in as_completed(futs):
            stats[fut.result()] += 1
    return dict(stats)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", DEFAULT_REPO))
    ap.add_argument("--keep-pr-success", type=int, default=KEEP_SUCCESS_DEFAULT)
    ap.add_argument("--keep-pipeline-success", type=int, default=KEEP_SUCCESS_DEFAULT)
    ap.add_argument("--keep-schedule", type=int, default=KEEP_SCHEDULE_DEFAULT)
    ap.add_argument("--failure-tail", type=int, default=FAILURE_TAIL_DEFAULT)
    ap.add_argument("--max-deletions", type=int, default=500)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)

    token = get_github_token()
    if not token:
        print("ERROR: GH_TOKEN or GITHUB_TOKEN required.", file=sys.stderr)
        return 1

    main_sha = get_json(args.repo, token, "git/ref/heads/main")["object"]["sha"]
    open_prs = fetch_open_prs(args.repo, token)
    runs = fetch_all_runs(args.repo, token)
    enrich_failed_jobs(args.repo, token, runs)

    to_delete, kept = plan_retention(
        runs,
        main_sha=main_sha,
        open_prs=open_prs,
        keep_pr_success=args.keep_pr_success,
        keep_pipeline_success=args.keep_pipeline_success,
        keep_schedule=args.keep_schedule,
        failure_tail=args.failure_tail,
    )
    bounded = to_delete[: max(0, args.max_deletions)]
    result: dict[str, Any] = {
        "repo": args.repo,
        "scanned": len(runs),
        "kept": len(kept),
        "eligible_to_delete": len(to_delete),
        "selected": len(bounded),
        "dry_run": args.dry_run,
    }
    if not args.dry_run and bounded:
        result["delete_stats"] = delete_runs(args.repo, token, bounded)
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
