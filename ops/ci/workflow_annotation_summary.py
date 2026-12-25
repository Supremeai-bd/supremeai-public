#!/usr/bin/env python3
"""Summarize completed-run GitHub annotations without copying untrusted messages.

Run only trusted default-branch code, with a read-only token.
Annotations and bounded plain-job-log category counts share this reporter. Raw log
messages never leave memory; missing evidence is explicitly incomplete, not clean.
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.request
from urllib.parse import urlsplit
from collections import Counter

API = "https://api.github.com"
MAX_LOG_BYTES = 5 * 1024 * 1024
LOG_SCAN_SECONDS = 60
LOG_PATTERNS = {
    # বাংলা মন্তব্য: সব জবের লগ থেকে error, warning ও info একসাথে ধরার জন্য সম্পূর্ণ ক্যাটাগরি।
    "error": re.compile(r"\berror\b|::error::|\b(?:Traceback|Exception|FAIL(?:ED)?|stall-abort)\b", re.I),
    "warning": re.compile(r"\bwarn(?:ing)?\b|::warning::", re.I),
    "info": re.compile(r"\binfo\b|::notice::", re.I),
    "deprecation": re.compile(r"deprecat|\b(?:FutureWarning|UserWarning)\b", re.I),
    "fallback": re.compile(r"\bfall(?:back|ing[ -]+back)\b", re.I),
    "skip": re.compile(r"\bskip(?:ped|ping)?\b", re.I),
}


class LogRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # বাংলা মন্তব্য (#1493): signed log URL-এ GitHub token পাঠানো নিষিদ্ধ।
        target = urlsplit(newurl)
        if target.scheme != "https" or not target.hostname or target.username or target.password:
            raise ValueError("Unsafe log redirect")
        redirected = super().redirect_request(req, fp, code, msg, headers, newurl)
        if redirected is not None:
            redirected.remove_header("Authorization")
        return redirected


def job_log(repo: str, job: int, token: str) -> str:
    req = urllib.request.Request(
        f"{API}/repos/{repo}/actions/jobs/{job}/logs",
        headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"},
    )
    with urllib.request.build_opener(LogRedirectHandler()).open(req, timeout=10) as response:
        raw = response.read(MAX_LOG_BYTES + 1)
    if not raw.strip():
        raise ValueError("Empty log evidence")
    if len(raw) > MAX_LOG_BYTES:
        raise ValueError("Log byte limit exceeded")
    return raw.decode("utf-8", errors="replace")


def log_report(repo: str, jobs: list, token: str, fetch) -> list[str]:
    lines = ["", "## Plain job-log error, warning, and info indicators", "",
             "| Source | Error | Warning | Info | Deprecation | Fallback | Skip | Details |",
             "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |"]
    totals = Counter()
    scanned = unavailable = skipped = pending = 0
    deadline = time.monotonic() + LOG_SCAN_SECONDS
    for job in jobs:
        if job.get("status") != "completed":
            pending += 1
            continue
        if job.get("conclusion") == "skipped":
            skipped += 1
            continue
        try:
            if time.monotonic() >= deadline:
                raise TimeoutError("Log scan deadline")
            text = fetch(repo, job["id"], token)
            counts = Counter()
            for line in text.splitlines():
                for category, pattern in LOG_PATTERNS.items():
                    counts[category] += bool(pattern.search(line))
            scanned += 1
            totals.update(counts)
            if not any(counts[k] for k in LOG_PATTERNS):
                continue
            # বাংলা: শুধু count ও যাচাইকৃত numeric job link; raw text/path নয়।
            jid = job["id"]
            lines.append(
                f"| Actions job `{jid}` | {counts['error']} | {counts['warning']} | {counts['info']} | "
                f"{counts['deprecation']} | {counts['fallback']} | {counts['skip']} | "
                f"[Open original log](https://github.com/{repo}/actions/runs/{job['_source_run']}/job/{jid}) |"
            )
        except Exception:
            # No exception text: API errors and log bodies may contain secrets.
            unavailable += 1
    if unavailable or pending:
        lines += ["", "**INCOMPLETE LOG SCAN:** unavailable or unfinished jobs are NOT zero warnings."]
    lines += [
        "",
        f"**Log totals:** {totals['error']} error, {totals['warning']} warning, {totals['info']} info, "
        f"{totals['deprecation']} deprecation, {totals['fallback']} fallback, {totals['skip']} skip.",
        f"Log coverage: {scanned} scanned, {unavailable} unavailable, {pending} pending, {skipped} skipped.",
        "Heuristic category counts are per matching line, may overlap and are not exhaustive. "
        "Annotations are counted separately, not added to log counts. Raw messages are never copied. "
        "Logs may be unavailable until the source job completes; the reporter itself is still running. "
        "Each log is bounded to 5 MiB; new downloads stop after a 60-second scan budget.",
    ]
    return lines


def pages(path: str, token: str):
    """Fetch a paginated GitHub list; failure must never masquerade as zero."""
    for page in range(1, 101):
        separator = "&" if "?" in path else "?"
        req = urllib.request.Request(
            f"{API}{path}{separator}per_page=100&page={page}",
            headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"},
        )
        with urllib.request.urlopen(req, timeout=20) as response:  # nosec B310 - urlopen with env/config-owned https URL from repo SSOT (fixed scheme)
            body = json.load(response)
        yield body
        # Github endpoints may wrap arrays in named objects.
        items = body.get("jobs", body.get("check_runs")) if isinstance(body, dict) else body
        if not isinstance(items, list):
            raise ValueError("Invalid GitHub response")
        if len(items) < 100:
            return
    raise RuntimeError("Pagination limit reached")


def report(repo: str, run: str, attempt: str, sha: str, token: str, fetch=pages, *, log_fetch=None) -> str:
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
        raise ValueError("Invalid repository")
    if not re.fullmatch(r"[1-9][0-9]*", run) or not re.fullmatch(r"[1-9][0-9]*", attempt):
        raise ValueError("Invalid source run")
    if not re.fullmatch(r"[0-9a-fA-F]{40}", sha) or not token:
        raise ValueError("Missing source SHA or token")
    root = f"/repos/{repo}"
    jobs = []
    for page in fetch(f"{root}/actions/runs/{run}/attempts/{attempt}/jobs", token):
        jobs.extend(page["jobs"])
    # Treat an empty jobs response as unavailable, never as a clean run.
    if not jobs:
        raise ValueError("No source jobs returned")

    checks = []
    job_statuses = Counter(str(job.get("conclusion") or job.get("status") or "unknown") for job in jobs)
    pending_jobs = sum(1 for job in jobs if job.get("status") != "completed")
    pending_codeql = 0
    codeql_count = 0
    missing_checks = 0
    for job in jobs:
        job_id = job.get("id")
        if not isinstance(job_id, int) or isinstance(job_id, bool) or job_id <= 0:
            raise ValueError("Invalid job id")
        job["_source_run"] = run
        # বাংলা: Actions job.id এবং check_run.id আলাদা API identity।
        match = re.fullmatch(re.escape(API + root) + r"/check-runs/([1-9][0-9]*)", str(job.get("check_run_url", "")))
        if match:
            checks.append((int(match[1]), "Actions job", job_id))
        else:
            missing_checks += 1
    # Security-scanning's CodeQL check is separate from Actions jobs. It is
    # scoped to the same SHA, not necessarily uniquely attributable to this run.
    for page in fetch(f"{root}/commits/{sha}/check-runs", token):
        for check in page["check_runs"]:
            if check.get("name") == "CodeQL" and (check.get("app") or {}).get("slug") == "github-advanced-security":
                cid = check.get("id")
                if isinstance(cid, int) and not isinstance(cid, bool) and cid > 0:
                    checks.append((cid, "Same-SHA CodeQL", None))
                    codeql_count += 1
                    if check.get("status") != "completed":
                        pending_codeql += 1

    lines = ["## Error, warning, and hint annotations", "",
             f"Source: [run {run}, attempt {attempt}](https://github.com/{repo}/actions/runs/{run}/attempts/{attempt}) · SHA `{sha[:12]}`", "",
             "| Source | Error (failure) annotations | Warning annotations | Hint (notice) annotations | Details |",
             "| --- | ---: | ---: | ---: | --- |"]
    totals = Counter()
    seen = set()
    for cid, kind, job_id in checks:
        if cid in seen:
            continue
        seen.add(cid)
        counts = Counter()
        for page in fetch(f"{root}/check-runs/{cid}/annotations", token):
            for annotation in page:
                level = annotation.get("annotation_level")
                if level in ("failure", "warning", "notice"):
                    counts[level] += 1
        totals.update(counts)
        if counts:
            # Link to the original check; do not copy raw messages, file paths,
            # branch names, or titles into a summary where secrets may be exposed.
            check_url = (f"https://github.com/{repo}/actions/runs/{run}/job/{job_id}"
                         if kind == "Actions job" else f"https://github.com/{repo}/runs/{cid}")
            lines.append(f"| {kind} `{cid}` | {counts['failure']} | {counts['warning']} | {counts['notice']} | [Open original check]({check_url}) |")
    if missing_checks:
        lines += ["", f"**INCOMPLETE ANNOTATIONS:** {missing_checks} job(s) had no valid check-run URL; their annotation counts are unknown."]
    if pending_jobs or pending_codeql:
        lines += ["", f"**INCOMPLETE SNAPSHOT:** {pending_jobs} job(s) and {pending_codeql} CodeQL check(s) were not completed. "
                  "This includes the reporter itself when it runs inside the source workflow; later warnings may be missing."]
    lines += ["", f"**Total:** {totals['failure']} error, {totals['warning']} warning, {totals['notice']} hint annotations in the sources above.",
              f"Source jobs: {len(jobs)}; skipped: {job_statuses['skipped']}, cancelled: {job_statuses['cancelled']}. "
              f"Same-SHA CodeQL checks found: {codeql_count}; not completed: {pending_codeql}.",
              "Counts are a snapshot; checks still running may add annotations later.", "",
              "Coverage: source-run job annotations visible at snapshot time and same-SHA CodeQL checks only. "
              "Dependabot, other commits and inaccessible checks are not included. "
              "Hint = GitHub `notice`-level annotation (advisory, never blocking). "
              "Open the original checks for individual messages; this summary does not copy potentially sensitive text."]
    if log_fetch is not None:
        lines.extend(log_report(repo, jobs, token, log_fetch))
    else:
        lines += ["", "No plain-log scan was requested; annotation counts alone do not cover plain-log warnings."]
    return "\n".join(lines) + "\n"


def main() -> int:
    dest = os.environ.get("GITHUB_STEP_SUMMARY")
    if not dest:
        print("Annotation summary unavailable: no summary path", file=sys.stderr)
        return 1
    try:
        text = report(os.getenv("GITHUB_REPOSITORY", ""), os.getenv("SOURCE_RUN_ID", ""),
                      os.getenv("SOURCE_RUN_ATTEMPT", ""), os.getenv("SOURCE_HEAD_SHA", ""),
                      os.getenv("GH_TOKEN", ""), log_fetch=job_log)
    except Exception as exc:
        # No API responses / exception bodies: they could include credentials.
        text = ("## Warning and failure annotations\n\n"
                f"**INCOMPLETE:** could not retrieve all source annotations ({type(exc).__name__}). "
                "Do not interpret this as zero warnings; inspect the source run manually.\n")
        with open(dest, "a", encoding="utf-8") as stream:
            stream.write(text)
        print("::error::Warning summary incomplete; inspect source run manually.", file=sys.stderr)
        return 1
    with open(dest, "a", encoding="utf-8") as stream:
        stream.write(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
