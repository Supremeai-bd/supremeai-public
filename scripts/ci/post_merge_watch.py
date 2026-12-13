#!/usr/bin/env python3
"""Scoped Post-Merge Watch (#627 / Public #1009 B1).

শুধু watcher-এর নিজের, machine-marked alert-ই recovery evidence মিলে close করে।
অন্য কোনো open ``ci-failure`` issue (যেমন cross-repo patch conflict #999) কখনো
অসংশ্লিষ্ট green run-এ বন্ধ হয় না। Missing/skipped job বা non-descendant SHA =
UNKNOWN → OPEN; অনুমানকে recovery বলা হয় না।
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable

CI_WORKFLOWS = ("unified-pipeline.yml",)
RED_CONCLUSIONS = {"failure", "cancelled", "timed_out"}
ALERT_LABEL = "ci-failure"
ALERT_LABEL_COLOR = "b60205"
ALERT_LABEL_DESC = "Scoped main CI alert (post-merge watch)"
MARKER_RE = re.compile(
    r"<!--\s*post-merge-watch:v1:repo=(?P<repo>[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+);"
    r"fp=(?P<fp>[0-9a-f]{16});workflow=(?P<workflow>[^;]+);"
    r"jobs=(?P<jobs>[^;]+);run=(?P<run>\d+);sha=(?P<sha>[0-9a-fA-F]{40});\s*-->"
)
LEGACY_TITLE_RE = re.compile(r"^🔴 CI red on main — (?P<workflow>[\w.-]+\.yml) #\d+$")
LEGACY_RUN_RE = re.compile(r"/actions/runs/(?P<run>\d+)")
SHA_RE = re.compile(r"^[0-9a-fA-F]{40}$")
# বাংলা: reporter/aggregator নিজেরা root cause নয়; upstream লাল job-ই fingerprint-এ যাবে।
AGGREGATE_PREFIXES = ("Summarize Workflow Warnings", "Fail-Fast:", "PR Landing Decision")
MAX_TRACKED_JOBS = 8


class GitHubApi:
    """Thin stdlib REST client; every path is scoped below /repos/{repo}."""

    def __init__(self, repo: str, token: str, base: str = "https://api.github.com") -> None:
        self.repo = repo
        self.base = base
        self.token = token

    def _request(self, method: str, path: str, payload: dict[str, Any] | None = None,
                 params: dict[str, Any] | None = None) -> Any:
        url = f"{self.base}/repos/{self.repo}{path}"
        if params:
            url += "?" + urllib.parse.urlencode(params)
        data = json.dumps(payload).encode() if payload is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("Accept", "application/vnd.github+json")
        req.add_header("Authorization", f"Bearer {self.token}")
        if data is not None:
            req.add_header("Content-Type", "application/json")
        with urllib.request.urlopen(req, timeout=30) as resp:  # nosec B310 - fixed GitHub API host
            body = resp.read()
            return json.loads(body) if body else {}

    def get(self, path: str, params: dict | None = None) -> Any:
        return self._request("GET", path, params=params)

    def post(self, path: str, payload: dict) -> Any:
        return self._request("POST", path, payload)

    def patch(self, path: str, payload: dict) -> Any:
        return self._request("PATCH", path, payload)


def _run_view(raw: dict[str, Any], workflow: str) -> dict[str, Any]:
    return {
        "workflow": workflow,
        "id": raw.get("id"),
        "run_number": raw.get("run_number"),
        "conclusion": raw.get("conclusion"),
        "html_url": raw.get("html_url"),
        "head_sha": str(raw.get("head_sha") or ""),
        "created_at": raw.get("created_at") or raw.get("run_started_at") or "",
    }


def latest_main_runs(api: GitHubApi, workflows: tuple[str, ...] = CI_WORKFLOWS) -> list[dict[str, Any]]:
    """প্রতিটি watched workflow-এর latest completed main run।"""
    runs: list[dict[str, Any]] = []
    for wf in workflows:
        page = api.get(
            f"/actions/workflows/{urllib.parse.quote(wf)}/runs",
            params={"branch": "main", "status": "completed", "per_page": 5},
        )
        for run in page.get("workflow_runs", []):
            if run.get("conclusion") in RED_CONCLUSIONS | {"success"}:
                runs.append(_run_view(run, wf))
                break
    return runs


def decide(runs: list[dict[str, Any]]) -> tuple[str, dict[str, Any] | str]:
    if not runs:
        return "unknown", "no completed main runs found"
    for run in runs:
        if run.get("conclusion") in RED_CONCLUSIONS:
            return "alert", run
    return "healthy", runs[0]


def _jobs(api: GitHubApi, run_id: int) -> tuple[list[dict[str, Any]], bool]:
    """(jobs, complete) — truncated/unreadable list কখনো complete evidence নয়।"""
    try:
        page = api.get(f"/actions/runs/{int(run_id)}/jobs", params={"per_page": 100})
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError):
        return [], False
    if not isinstance(page, dict) or not isinstance(page.get("jobs"), list):
        return [], False
    jobs = [j for j in page["jobs"] if isinstance(j, dict)]
    total = page.get("total_count", len(jobs))
    return jobs, isinstance(total, int) and total == len(jobs)


def failure_spec(api: GitHubApi, repo: str, run: dict[str, Any]) -> dict[str, Any]:
    """Stable fingerprint across SHAs; exact failed-job names recovery-তে যাচাই হয়।"""
    jobs, complete = _jobs(api, int(run["id"]))
    failed = [
        j for j in jobs
        if j.get("conclusion") in RED_CONCLUSIONS
        and not str(j.get("name") or "").startswith(AGGREGATE_PREFIXES)
    ]
    names = sorted({str(j["name"]) for j in failed if j.get("name")})
    if not names and complete and not jobs:
        names = ["__workflow__"]  # job তৈরির আগেই workflow invalid/startup failure
    complete = complete and bool(names) and len(names) <= MAX_TRACKED_JOBS
    fp_material = f"{repo.lower()}|{run['workflow']}|" + "|".join(names or ["unknown"])
    return {
        "repo": repo,
        "fp": hashlib.sha256(fp_material.encode()).hexdigest()[:16],
        "workflow": run["workflow"],
        "jobs": names or ["unknown"],
        "run": int(run["id"]),
        "sha": str(run.get("head_sha") or ""),
        "complete": complete and bool(SHA_RE.fullmatch(str(run.get("head_sha") or ""))),
    }


def _marker(spec: dict[str, Any]) -> str:
    jobs = urllib.parse.quote(json.dumps(spec["jobs"], separators=(",", ":")), safe="")
    return (
        f"<!-- post-merge-watch:v1:repo={spec['repo']};fp={spec['fp']};workflow={spec['workflow']};"
        f"jobs={jobs};run={int(spec['run'])};sha={spec['sha']}; -->"
    )


def _parse_marker(issue: dict[str, Any]) -> dict[str, Any] | None:
    match = MARKER_RE.search(str(issue.get("body") or ""))
    if not match:
        return None
    try:
        jobs = json.loads(urllib.parse.unquote(match.group("jobs")))
        if not isinstance(jobs, list) or not all(isinstance(j, str) for j in jobs):
            return None
        return {**match.groupdict(), "jobs": jobs, "run": int(match.group("run"))}
    except (ValueError, TypeError):
        return None


def _alert_line(run: dict[str, Any]) -> str:
    return (
        f"CI red on main: `{run['workflow']}` run #{run.get('run_number')} → {run['conclusion']}\n"
        f"{run.get('html_url') or ''}"
    )


def _adopt_legacy(api: GitHubApi, repo: str, issue: dict[str, Any]) -> dict[str, Any] | None:
    """শুধু পুরোনো post-merge-watch format adopt করে; #999-এর মতো foreign label-mate নয়।"""
    if not LEGACY_TITLE_RE.match(str(issue.get("title") or "")):
        return None
    body = str(issue.get("body") or "")
    if "_Post-merge watch auto-alert" not in body:
        return None
    match = LEGACY_RUN_RE.search(body)
    if not match:
        return None
    try:
        raw = api.get(f"/actions/runs/{int(match.group('run'))}")
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError):
        return None
    if not isinstance(raw, dict) or raw.get("head_branch") not in (None, "main"):
        return None
    workflow = LEGACY_TITLE_RE.match(str(issue["title"])).group("workflow")  # type: ignore[union-attr]
    run = _run_view(raw, workflow)
    spec = failure_spec(api, repo, run)
    owned = {**issue, "body": f"{_marker(spec)}\n\n{body}", "_watch_spec": spec}
    api.patch(f"/issues/{int(issue['number'])}", {"body": owned["body"]})
    return owned


def find_open_alerts(api: GitHubApi, repo: str | None = None) -> list[dict[str, Any]]:
    page = api.get("/issues", params={"labels": ALERT_LABEL, "state": "open", "per_page": 100})
    issues = page if isinstance(page, list) else []
    out: list[dict[str, Any]] = []
    for issue in issues:
        if not isinstance(issue, dict) or "pull_request" in issue:
            continue
        spec = _parse_marker(issue)
        if spec:
            out.append({**issue, "_watch_spec": spec})
        elif repo:
            adopted = _adopt_legacy(api, repo, issue)
            if adopted:
                out.append(adopted)
    return out


def find_open_alert(api: GitHubApi) -> dict[str, Any] | None:
    """Backward-compatible first **owned** alert; foreign ci-failure issues are ignored."""
    alerts = find_open_alerts(api)
    return alerts[0] if alerts else None


def ensure_alert_label(api: GitHubApi) -> None:
    try:
        api.post("/labels", {"name": ALERT_LABEL, "color": ALERT_LABEL_COLOR, "description": ALERT_LABEL_DESC})
    except urllib.error.HTTPError as exc:
        if getattr(exc, "code", None) != 422:
            raise


def _comment_contains_run(api: GitHubApi, issue_number: int, run_url: str) -> bool:
    comments = api.get(f"/issues/{issue_number}/comments", params={"per_page": 100})
    return isinstance(comments, list) and any(run_url in str(c.get("body") or "") for c in comments)


def raise_alert(api: GitHubApi, run: dict[str, Any], existing: dict[str, Any] | None = None,
                repo: str | None = None) -> str:
    repo = repo or api.repo
    spec = failure_spec(api, repo, run)
    marker = _marker(spec)
    line = _alert_line(run)
    jobs = ", ".join(f"`{name}`" for name in spec["jobs"])
    body = (
        f"{marker}\n\n{line}\n\n- **Failing job(s):** {jobs}\n"
        f"- **Failed SHA:** `{spec['sha'] or 'unavailable'}`\n"
        f"- **Recovery evidence complete:** `{str(spec['complete']).lower()}`\n\n"
        "_Scoped post-merge watch: only the same job(s) succeeding on a descendant main SHA closes this alert._"
    )
    if existing is None:
        issue = api.post("/issues", {
            "title": f"🔴 CI red on main — {run['workflow']} #{run.get('run_number')}",
            "body": body,
            "labels": [ALERT_LABEL],
        })
        return f"created issue #{issue.get('number')}"
    number = int(existing["number"])
    if _comment_contains_run(api, number, str(run.get("html_url") or "")):
        return "already reported (dedup)"
    # বাংলা: original run/SHA marker অপরিবর্তিত থাকে; পরবর্তী red run ইতিহাস comment-এ যায়।
    api.post(f"/issues/{number}/comments", {"body": line})
    return f"updated issue #{number}"


def recovery_verdict(api: GitHubApi, issue: dict[str, Any], green: dict[str, Any]) -> tuple[bool, str]:
    spec = issue.get("_watch_spec") or _parse_marker(issue)
    if (not spec or spec.get("workflow") != green.get("workflow")
            or str(spec.get("repo") or "").lower() != getattr(api, "repo", "supremeai-bd/supremeai-public").lower()):
        return False, "not_an_owned_matching_alert"
    if not SHA_RE.fullmatch(str(green.get("head_sha") or "")):
        return False, "green_sha_unavailable"
    if spec["sha"].lower() == str(green["head_sha"]).lower():
        return False, "same_sha_cannot_repair_red_run"
    try:
        comparison = api.get(f"/compare/{spec['sha']}...{green['head_sha']}")
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError):
        return False, "sha_ancestry_unavailable"
    if not isinstance(comparison, dict) or comparison.get("status") != "ahead":
        return False, "green_sha_not_a_descendant"
    jobs, complete = _jobs(api, int(green["id"]))
    if not complete:
        return False, "green_jobs_incomplete"
    by_name = {str(j.get("name")): j for j in jobs}
    if spec["jobs"] == ["__workflow__"]:
        return (green.get("conclusion") == "success", "workflow_run_green")
    missing = [name for name in spec["jobs"] if (by_name.get(name) or {}).get("conclusion") != "success"]
    if missing:
        return False, "original_failed_jobs_not_green:" + ",".join(missing)
    return True, "same_jobs_green_on_descendant_sha"


def recover(api: GitHubApi, issue: dict[str, Any], run: dict[str, Any]) -> str:
    ok, why = recovery_verdict(api, issue, run)
    number = int(issue["number"])
    if not ok:
        return f"kept open issue #{number} ({why})"
    api.post(f"/issues/{number}/comments", {
        "body": (
            f"✅ পুনরুদ্ধার: `{run['workflow']}` run #{run.get('run_number')} "
            f"(`{run.get('head_sha')}`)-এ মূল failing job(s) সফল — {run.get('html_url')}।\n\n"
            "_Recovery gate: descendant main SHA + original failed job(s) = success._"
        ),
    })
    api.patch(f"/issues/{number}", {"state": "closed", "state_reason": "completed"})
    return f"closed issue #{number}"


def run(api: GitHubApi, sleep: Callable[[float], None] = time.sleep) -> int:
    """একটি watch cycle; API/transport error → একবার retry → 1, state mismatch → honest open।"""
    repo = getattr(api, "repo", "supremeai-bd/supremeai-public")
    for attempt in (1, 2):
        try:
            runs = latest_main_runs(api)
            action, payload = decide(runs)
            if action == "alert":
                ensure_alert_label(api)
                spec = failure_spec(api, repo, payload)  # type: ignore[arg-type]
                existing = next(
                    (i for i in find_open_alerts(api, repo)
                     if (i.get("_watch_spec") or {}).get("fp") == spec["fp"]), None,
                )
                print("ALERT: " + raise_alert(api, payload, existing, repo))  # type: ignore[arg-type]
                return 0
            if action == "healthy":
                alerts = find_open_alerts(api, repo)
                if not alerts:
                    print("healthy (no owned alert; foreign ci-failure issues untouched)")
                for issue in alerts:
                    if (issue.get("_watch_spec") or {}).get("workflow") == payload.get("workflow"):  # type: ignore[union-attr]
                        print("RECOVER: " + recover(api, issue, payload))  # type: ignore[arg-type]
                return 0
            print(f"unknown: {payload}")
            return 0
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError) as exc:
            print(f"attempt {attempt}/2 failed: {exc}", file=sys.stderr)
            if attempt == 1:
                sleep(5)
                continue
            return 1
    return 1


def main() -> int:
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN") or ""
    repo = os.environ.get("GITHUB_REPOSITORY", "")
    if not token or not repo:
        print("GITHUB_TOKEN/GITHUB_REPOSITORY missing", file=sys.stderr)
        return 1
    return run(GitHubApi(repo, token))


if __name__ == "__main__":
    raise SystemExit(main())
