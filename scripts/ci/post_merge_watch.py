#!/usr/bin/env python3
"""Post-Merge Watch (#627): সর্বশেষ main-এর CI run লাল হলে scoped alert।

B1 (#1009): watcher শুধু নিজের machine-marked alert-ই original failing job(s)
descendant main SHA-তে সফল হলে বন্ধ করে। Foreign `ci-failure` বা skipped/missing
job evidence কখনো recovery নয়। API error → retry once → 1।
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
ALERT_LABEL_DESC = "Latest main CI run is red (post-merge watch)"
MARKER_RE = re.compile(
    r"<!--\s*post-merge-watch:v1:repo=(?P<repo>[\w.-]+/[\w.-]+);fp=(?P<fp>[0-9a-f]{16});"
    r"workflow=(?P<workflow>[^;]+);jobs=(?P<jobs>[^;]+);run=(?P<run>\d+);"
    r"sha=(?P<sha>[0-9a-fA-F]{40});\s*-->"
)
AGGREGATE_PREFIXES = ("Summarize Workflow Warnings", "Fail-Fast:", "PR Landing Decision")


class GitHubApi:
    """Thin urllib JSON client (gh CLI নয় — runner-ে token env দিয়ে সরাসরি)।"""

    def __init__(self, repo: str, token: str, base: str = "https://api.github.com") -> None:
        self.repo = repo
        self.base = base.rstrip("/")
        self.token = token

    def _request(self, method: str, path: str, payload: dict[str, Any] | None = None,
                 params: dict[str, Any] | None = None) -> Any:
        # GitHub REST path সবসময় /repos/{owner}/{repo}/... দিয়ে শুরু হয়।
        url = f"{self.base}/repos/{self.repo}{path}"
        if params:
            url += "?" + urllib.parse.urlencode(params)
        data = json.dumps(payload).encode() if payload is not None else None
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("Accept", "application/vnd.github+json")
        req.add_header("Authorization", f"Bearer {self.token}")
        if data is not None:
            req.add_header("Content-Type", "application/json")
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = resp.read()
            return json.loads(body) if body else {}

    def get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        return self._request("GET", path, params=params)

    def post(self, path: str, payload: dict[str, Any]) -> Any:
        return self._request("POST", path, payload)

    def patch(self, path: str, payload: dict[str, Any]) -> Any:
        return self._request("PATCH", path, payload)


def latest_main_runs(api: GitHubApi, workflows: tuple[str, ...] = CI_WORKFLOWS) -> list[dict[str, Any]]:
    """প্রতিটি CI workflow-এর latest completed main run (repo order অনুযায়ী)।"""
    runs: list[dict[str, Any]] = []
    for wf in workflows:
        page = api.get(
            f"/actions/workflows/{urllib.parse.quote(wf)}/runs",
            params={"branch": "main", "status": "completed", "per_page": 5},
        )
        for run in page.get("workflow_runs", []):
            if run.get("conclusion") in RED_CONCLUSIONS or run.get("conclusion") == "success":
                runs.append({
                    "workflow": wf,
                    "id": run.get("id"),
                    "run_number": run.get("run_number"),
                    "conclusion": run.get("conclusion"),
                    "html_url": run.get("html_url"),
                    "head_sha": str(run.get("head_sha") or ""),
                })
                break  # প্রতি workflow-এর সর্বশেষ completed একটিই যথেষ্ট
    return runs


def decide(runs: list[dict[str, Any]]) -> tuple[str, dict[str, Any] | str]:
    """('alert'|'healthy'|'unknown', run-or-reason)। CI_WORKFLOWS order = priority।"""
    if not runs:
        return "unknown", "no completed main runs found"
    for run in runs:  # order: unified-pipeline আগে
        if run.get("conclusion") in RED_CONCLUSIONS:
            return "alert", run
    return "healthy", runs[0]


def _jobs(api: GitHubApi, run_id: int) -> tuple[list[dict[str, Any]], bool]:
    try:
        page = api.get(f"/actions/runs/{int(run_id)}/jobs", params={"per_page": 100})
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError):
        return [], False
    jobs = page.get("jobs") if isinstance(page, dict) else None
    if not isinstance(jobs, list):
        return [], False
    return jobs, page.get("total_count", len(jobs)) == len(jobs)


def failure_spec(api: GitHubApi, repo: str, run: dict[str, Any]) -> dict[str, Any]:
    jobs, complete = _jobs(api, int(run["id"]))
    names = sorted({str(j["name"]) for j in jobs
                    if j.get("name") and j.get("conclusion") in RED_CONCLUSIONS
                    and not str(j["name"]).startswith(AGGREGATE_PREFIXES)})
    if not names and complete and not jobs:
        names = ["__workflow__"]  # job তৈরির আগেই workflow invalid
    sha = str(run.get("head_sha") or "")
    if not complete or not names or len(names) > 8 or not re.fullmatch(r"[0-9a-fA-F]{40}", sha):
        names, sha = ["__unreadable__"], sha if re.fullmatch(r"[0-9a-fA-F]{40}", sha) else "0" * 40
    fp = hashlib.sha256(f"{repo.lower()}|{run['workflow']}|{'|'.join(names)}".encode()).hexdigest()[:16]
    return {"repo": repo, "fp": fp, "workflow": run["workflow"], "jobs": names,
            "run": int(run["id"]), "sha": sha}


def _marker(spec: dict[str, Any]) -> str:
    jobs = urllib.parse.quote(json.dumps(spec["jobs"], separators=(",", ":")), safe="")
    return (f"<!-- post-merge-watch:v1:repo={spec['repo']};fp={spec['fp']};workflow={spec['workflow']};"
            f"jobs={jobs};run={spec['run']};sha={spec['sha']}; -->")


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


def find_open_alerts(api: GitHubApi) -> list[dict[str, Any]]:
    repo = getattr(api, "repo", "supremeai-bd/supremeai-public").lower()
    issues = api.get("/issues", params={"labels": ALERT_LABEL, "state": "open", "per_page": 100})
    out = []
    for issue in issues if isinstance(issues, list) else []:
        spec = _parse_marker(issue)
        if "pull_request" not in issue and spec and spec["repo"].lower() == repo:
            out.append({**issue, "_watch_spec": spec})
    return out


def find_open_alert(api: GitHubApi) -> dict[str, Any] | None:
    alerts = find_open_alerts(api)
    return alerts[0] if alerts else None


def ensure_alert_label(api: GitHubApi) -> None:
    try:
        api.post("/labels", {"name": ALERT_LABEL, "color": ALERT_LABEL_COLOR,
                             "description": ALERT_LABEL_DESC})
    except urllib.error.HTTPError as exc:  # 422 = label আছে
        if getattr(exc, "code", None) != 422:
            raise


def create_ci_failure_issue(api: GitHubApi, title: str, body: str) -> dict[str, Any]:
    """Single canonical `ci-failure` label writer; callers supply an owned marker body."""
    return api.post("/issues", {"title": title, "body": body, "labels": [ALERT_LABEL]})


def _comment_contains_run(api: GitHubApi, issue_number: int, run_url: str) -> bool:
    comments = api.get(f"/issues/{issue_number}/comments", params={"per_page": 100})
    return any(run_url in (c.get("body") or "") for c in comments)


def raise_alert(api: GitHubApi, run: dict[str, Any], existing: dict[str, Any] | None = None,
                repo: str | None = None) -> str:
    repo = repo or getattr(api, "repo", "supremeai-bd/supremeai-public")
    spec = failure_spec(api, repo, run)
    line = (f"CI red on main: `{run['workflow']}` run #{run['run_number']} "
            f"→ {run['conclusion']}\n{run['html_url']}")
    if existing is None:
        body = (f"{_marker(spec)}\n\n{line}\n\n- **Failing job(s):** "
                + ", ".join(f"`{j}`" for j in spec["jobs"])
                + f"\n- **Failed SHA:** `{spec['sha']}`\n\n_Scoped post-merge watch auto-alert._")
        issue = create_ci_failure_issue(api, f"🔴 CI red on main — {run['workflow']} #{run['run_number']}", body)
        return f"created issue #{issue.get('number')}"
    if _comment_contains_run(api, existing["number"], run["html_url"] or ""):
        return "already reported (dedup)"
    # Original run/SHA marker স্থির; নতুন red run ইতিহাস comment-এ থাকে।
    api.post(f"/issues/{existing['number']}/comments", {"body": line})
    return f"commented on issue #{existing['number']}"


def recovery_verdict(api: GitHubApi, issue: dict[str, Any], green: dict[str, Any]) -> tuple[bool, str]:
    spec = issue.get("_watch_spec") or _parse_marker(issue)
    if not spec or spec["workflow"] != green.get("workflow"):
        return False, "not_an_owned_matching_alert"
    old, new = spec["sha"].lower(), str(green.get("head_sha") or "").lower()
    if not re.fullmatch(r"[0-9a-f]{40}", new) or old == new or set(old) == {"0"}:
        return False, "invalid_or_same_recovery_sha"
    try:
        comparison = api.get(f"/compare/{old}...{new}")
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError):
        return False, "sha_ancestry_unavailable"
    if not isinstance(comparison, dict) or comparison.get("status") != "ahead":
        return False, "green_sha_not_a_descendant"
    jobs, complete = _jobs(api, int(green["id"]))
    if not complete:
        return False, "green_jobs_incomplete"
    if spec["jobs"] == ["__workflow__"]:
        return green.get("conclusion") == "success", "workflow_run_green"
    by_name = {str(j.get("name")): j for j in jobs}
    missing = [n for n in spec["jobs"] if (by_name.get(n) or {}).get("conclusion") != "success"]
    return (False, "original_failed_jobs_not_green:" + ",".join(missing)) if missing else (True, "ok")


def recover(api: GitHubApi, issue: dict[str, Any], run: dict[str, Any]) -> str:
    ok, why = recovery_verdict(api, issue, run)
    if not ok:
        return f"kept open issue #{issue['number']} ({why})"
    api.post(f"/issues/{issue['number']}/comments", {
        "body": f"✅ পুনরুদ্ধার: `{run['workflow']}` run #{run['run_number']} (`{run['head_sha']}`)-এ "
                f"মূল failing job(s) সবুজ ({run['html_url']}) — scoped alert বন্ধ।",
    })
    api.patch(f"/issues/{issue['number']}", {"state": "closed", "state_reason": "completed"})
    return f"closed issue #{issue['number']}"


def run(api: GitHubApi, sleep: Callable[[float], None] = time.sleep) -> int:
    """একটি watch cycle। API error → retry once → 1।"""
    repo = getattr(api, "repo", "supremeai-bd/supremeai-public")
    for attempt in (1, 2):
        try:
            runs = latest_main_runs(api)
            action, payload = decide(runs)
            if action == "alert":
                ensure_alert_label(api)
                spec = failure_spec(api, repo, payload)
                existing = next((i for i in find_open_alerts(api)
                                 if i["_watch_spec"]["fp"] == spec["fp"]), None)
                print("ALERT: " + raise_alert(api, payload, existing, repo))
                return 0
            if action == "healthy":
                alerts = [i for i in find_open_alerts(api) if i["_watch_spec"]["workflow"] == payload["workflow"]]
                for issue in alerts:
                    print("RECOVER: " + recover(api, issue, payload))
                if not alerts:
                    print("healthy (no owned alert; foreign ci-failure untouched)")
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
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    repo = os.environ.get("GITHUB_REPOSITORY", "")
    if not token or not repo:
        print("GITHUB_TOKEN/GITHUB_REPOSITORY missing", file=sys.stderr)
        return 1
    return run(GitHubApi(repo, token))


if __name__ == "__main__":
    raise SystemExit(main())
