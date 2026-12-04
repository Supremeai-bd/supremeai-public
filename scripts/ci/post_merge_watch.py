#!/usr/bin/env python3
"""Post-Merge Watch (#627): সর্বশেষ main-এর CI run লাল হলে alert।

CI-family workflows-এর (unified-pipeline, smart-pr-guard) latest *completed*
main run failure/cancelled/timed_out হলে `ci-failure` label সহ tracking issue
তৈরি/comment করে; পরে সবুজ হলে recovery comment + close। বাইরের কোনো
notification service লাগে না — issue tracker-ই alert channel।

Exit codes: alert/healthy/unknown → 0; API (infra) error → retry once, তারপর 1
(watch run নিজে লাল → actions tab-এ দৃশ্যযোগ্য)।
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable

# smart-pr-guard/code-quality আলাদা workflow নয় — unified-pipeline-এর job
# (L161)। তাই একটি file-ই যথেষ্ট; ভবিষ্যতে CI-family file যোগ হলে tuple-এ বসাবে।
CI_WORKFLOWS = ("unified-pipeline.yml",)
RED_CONCLUSIONS = {"failure", "cancelled", "timed_out"}
ALERT_LABEL = "ci-failure"
ALERT_LABEL_COLOR = "b60205"
ALERT_LABEL_DESC = "Latest main CI run is red (post-merge watch)"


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


def find_open_alert(api: GitHubApi) -> dict[str, Any] | None:
    issues = api.get("/issues", params={"labels": ALERT_LABEL, "state": "open", "per_page": 10})
    for issue in issues:
        if "pull_request" not in issue:
            return issue
    return None


def ensure_alert_label(api: GitHubApi) -> None:
    try:
        api.post("/labels", {"name": ALERT_LABEL, "color": ALERT_LABEL_COLOR,
                             "description": ALERT_LABEL_DESC})
    except urllib.error.HTTPError as exc:  # 422 = label আছে
        if getattr(exc, "code", None) != 422:
            raise


def _comment_contains_run(api: GitHubApi, issue_number: int, run_url: str) -> bool:
    comments = api.get(f"/issues/{issue_number}/comments", params={"per_page": 100})
    return any(run_url in (c.get("body") or "") for c in comments)


def raise_alert(api: GitHubApi, run: dict[str, Any], existing: dict[str, Any] | None) -> str:
    """Issue তৈরি বা comment (dedupe: একই run URL আগে থাকলে বাদ)।"""
    line = (f"CI red on main: `{run['workflow']}` run #{run['run_number']} "
            f"→ {run['conclusion']}\n{run['html_url']}")
    if existing is None:
        issue = api.post("/issues", {
            "title": f"🔴 CI red on main — {run['workflow']} #{run['run_number']}",
            "body": f"{line}\n\n_Post-merge watch auto-alert (schedule */15)._",
            "labels": [ALERT_LABEL],
        })
        return f"created issue #{issue.get('number')}"
    if _comment_contains_run(api, existing["number"], run["html_url"] or ""):
        return "already reported (dedup)"
    api.post(f"/issues/{existing['number']}/comments", {"body": line})
    return f"commented on issue #{existing['number']}"


def recover(api: GitHubApi, issue: dict[str, Any], run: dict[str, Any]) -> str:
    api.post(f"/issues/{issue['number']}/comments", {
        "body": f"✅ পুনরুদ্ধার: `{run['workflow']}` run #{run['run_number']} সবুজ "
                f"({run['html_url']}) — alert বন্ধ।",
    })
    api.patch(f"/issues/{issue['number']}", {"state": "closed"})
    return f"closed issue #{issue['number']}"


def run(api: GitHubApi, sleep: Callable[[float], None] = time.sleep) -> int:
    """একটি watch cycle। API error → retry once → 1।"""
    for attempt in (1, 2):
        try:
            runs = latest_main_runs(api)
            action, payload = decide(runs)
            if action == "alert":
                ensure_alert_label(api)
                result = raise_alert(api, payload, find_open_alert(api))
                print(f"ALERT: {result} ({payload['workflow']} #{payload['run_number']})")
                return 0
            if action == "healthy":
                open_alert = find_open_alert(api)
                if open_alert:
                    print("RECOVER: " + recover(api, open_alert, payload))
                else:
                    print("healthy (no open alert)")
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
