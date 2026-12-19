#!/usr/bin/env python3
"""Redacted read-only Public release circuit breaker (#1009 B6). No deploy/rotation/DB action."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Callable

from post_merge_watch import GitHubApi, create_ci_failure_issue, ensure_alert_label

REPO = "Supremeai-bd/supremeai-public"
MARKER = "<!-- public-release-preflight:v1 -->"
Transport = Callable[[str, dict[str, str]], int]


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # 3xx = UNKNOWN; never forward provider credentials to another origin


def http_get(url: str, headers: dict[str, str]) -> int:
    req = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with urllib.request.build_opener(_NoRedirect).open(req, timeout=12) as response:
            return int(response.status)
    except urllib.error.HTTPError as exc:
        return int(exc.code)


def evaluate(env: dict[str, str], transport: Transport = http_get) -> dict[str, object]:
    checks: list[dict[str, object]] = []

    def probe(name: str, required: tuple[str, ...], call: Callable[[], int]) -> None:
        missing = [k for k in required if not env.get(k, "").strip()]
        if missing:
            checks.append({"provider": name, "status": "BLOCKED", "reason": "missing:" + ",".join(missing)})
            return
        try:
            code = call()
        except (OSError, ValueError, urllib.error.URLError) as exc:
            checks.append({"provider": name, "status": "UNKNOWN", "reason": type(exc).__name__})
            return
        status = "PASS" if 200 <= code < 300 else "BLOCKED" if code in (400, 401, 403, 404) else "UNKNOWN"
        checks.append({"provider": name, "status": status, "http": code})

    gh = env.get("GITHUB_TOKEN") or env.get("GH_TOKEN") or ""
    probe("github", () if gh else ("GITHUB_TOKEN",), lambda: transport(
        f"https://api.github.com/repos/{env.get('GITHUB_REPOSITORY', REPO)}",
        {"Authorization": f"Bearer {gh}", "Accept": "application/vnd.github+json"} if gh else {},
    ) if gh else 401)
    cf_token, account = env.get("CLOUDFLARE_API_TOKEN", ""), env.get("CLOUDFLARE_ACCOUNT_ID", "")
    project = env.get("CF_PAGES_PROJECT", "supremeai-studio")

    def cloudflare() -> int:
        headers = {"Authorization": f"Bearer {cf_token}"}
        code = transport("https://api.cloudflare.com/client/v4/user/tokens/verify", headers)
        if not 200 <= code < 300:
            return code
        path = f"accounts/{urllib.parse.quote(account, safe='')}/pages/projects/{urllib.parse.quote(project, safe='')}"
        return transport(f"https://api.cloudflare.com/client/v4/{path}", headers)

    probe("cloudflare", ("CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"), cloudflare)
    raw_url = env.get("SUPABASE_URL") or env.get("VITE_SUPABASE_URL") or ""
    key = (env.get("SUPABASE_ANON_KEY") or env.get("SUPREMEAI_SUPABASE_ANON_KEY")
           or env.get("VITE_SUPABASE_ANON_KEY") or "")
    try:
        parsed = urllib.parse.urlsplit(raw_url)
        host = (parsed.hostname or "").lower()
        safe_url = (parsed.scheme == "https" and bool(re.fullmatch(r"[a-z0-9-]+\.supabase\.co", host))
                    and parsed.path in ("", "/") and not parsed.username and not parsed.password
                    and not parsed.query and not parsed.fragment)
    except ValueError:
        safe_url = False
    if not safe_url or not key:
        reason = "invalid_or_missing_url" if not safe_url else "missing:SUPABASE_ANON_KEY"
        # #1050/#2382: reason/fingerprint স্ট্রিং অপরিবর্তিত (ডেডুপ চুক্তি); মানুষের
        # জন্য কনফিগ-মেরামত নির্দেশনা আলাদা hint ফিল্ডে — মান কখনো এখানে আসে না।
        hint = ""
        if not safe_url:
            hint = "repair: set SUPABASE_URL or VITE_SUPABASE_URL to the https project URL (https://<ref>.supabase.co)"
        else:
            hint = ("repair: add any one repo secret — SUPABASE_ANON_KEY, SUPREMEAI_SUPABASE_ANON_KEY "
                    "or VITE_SUPABASE_ANON_KEY (anon/publishable key, never service-role)")
        check: dict[str, object] = {"provider": "supabase", "status": "BLOCKED", "reason": reason}
        check["hint"] = hint
        checks.append(check)
    else:
        probe("supabase", (), lambda: transport(raw_url.rstrip("/") + "/rest/v1/",
              {"apikey": key, "Authorization": f"Bearer {key}"}))
    states = {str(c["status"]) for c in checks}
    overall = "BLOCKED" if "BLOCKED" in states else "UNKNOWN" if "UNKNOWN" in states else "PASS"
    material = "|".join(f"{c['provider']}:{c['status']}:{c.get('reason', c.get('http'))}" for c in checks)
    return {"status": overall, "fingerprint": hashlib.sha256(material.encode()).hexdigest()[:16], "checks": checks}


def reconcile_alert(report: dict[str, object], token: str, run_url: str, api: GitHubApi | None = None) -> str:
    client = api or GitHubApi(REPO, token)
    owned = []
    for page in range(1, 6):
        items = client.get("/issues", params={"labels": "ci-failure", "state": "open", "per_page": 100, "page": page})
        if not isinstance(items, list):
            raise RuntimeError("alert listing failed")
        owned += [i for i in items if MARKER in str(i.get("body") or "") and "pull_request" not in i]
        if len(items) < 100:
            break
    else:
        raise RuntimeError("alert history cap; refusing duplicate")
    fp = str(report["fingerprint"])
    lines = []
    for c in report["checks"]:
        line = f"- **{c['provider']}**: `{c['status']}` ({c.get('reason', 'HTTP ' + str(c.get('http')))})"
        if c.get("hint"):
            line += f" — {c['hint']}"
        lines.append(line)  # redacted: no env value/response body
    title = f"🔴 Release preflight {report['status']} — Public circuit breaker"
    body = (f"{MARKER}\n<!-- fp={fp} -->\n\n**Release circuit breaker:** `{report['status']}`\n\n"
            + "\n".join(lines) + f"\n\nEvidence run: {run_url}\n\n"
            "_Dependent release fan-out stays paused. Human-gated config/secret repair required; no rotation/deploy attempted._")
    if report["status"] == "PASS":
        for issue in owned:
            client.post(f"/issues/{issue['number']}/comments", {"body": f"✅ Release preflight recovered ({fp}) — {run_url}"})
            client.patch(f"/issues/{issue['number']}", {"state": "closed", "state_reason": "completed"})
        return f"recovered={len(owned)}"
    if owned:
        issue = owned[0]
        def close_duplicates() -> int:
            for duplicate in owned[1:]:
                client.patch(f"/issues/{duplicate['number']}", {"state": "closed", "state_reason": "not_planned"})
            return len(owned) - 1
        if f"<!-- fp={fp} -->" in str(issue.get("body") or ""):
            closed = close_duplicates()
            return f"dedup issue=#{issue['number']}" + (f" duplicates_closed={closed}" if closed else "")
        client.patch(f"/issues/{issue['number']}", {"body": body, "title": title})
        client.post(f"/issues/{issue['number']}/comments", {"body": f"Status changed to `{report['status']}` (`{fp}`) — {run_url}"})
        close_duplicates()
        return f"updated issue=#{issue['number']}"
    ensure_alert_label(client)  # #1010: post_merge_watch.py is the sole ci-failure label writer
    issue = create_ci_failure_issue(client, title, body)
    return f"created issue=#{issue['number']}"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--upsert-alert", action="store_true")
    args = ap.parse_args()
    env = dict(os.environ)
    env.setdefault("GITHUB_REPOSITORY", REPO)
    report = evaluate(env)
    alert = "disabled"
    if args.upsert_alert:
        token = env.get("GITHUB_TOKEN") or env.get("GH_TOKEN") or ""
        if not token:
            alert = "token_missing"  # evaluate() already reports GitHub BLOCKED
        else:
            try:
                alert = reconcile_alert(report, token, env.get("RELEASE_RUN_URL", "manual-preflight"))
            except (OSError, ValueError, RuntimeError, KeyError, TypeError) as exc:
                report["status"], alert = "UNKNOWN", "reconcile_" + type(exc).__name__
    report["alert"] = alert
    print(json.dumps(report, ensure_ascii=False))
    if output := env.get("GITHUB_OUTPUT"):
        with open(output, "a", encoding="utf-8") as fh:
            fh.write(f"status={report['status']}\n")
    if report["status"] != "PASS":
        print(f"::error title=Release circuit breaker::{report['status']} — dependent release fan-out paused; alert={alert}")
    return 0 if report["status"] == "PASS" else 1 if report["status"] == "BLOCKED" else 2


if __name__ == "__main__":
    raise SystemExit(main())
