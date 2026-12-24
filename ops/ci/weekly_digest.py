#!/usr/bin/env python3
"""OA-006 weekly internet digest — Phase C "internet_monitor → weekly admin digest".

Three subcommands (run by .github/workflows/weekly-internet-digest.yml):

* ``capture``          — pull the core admin ``/internet-monitor/history`` + ``/status``
                         (24h rolling Redis window) and persist one dated JSON sample.
* ``fetch-captures``   — re-collect the last N days of ``daily-capture`` artifacts from
                         this workflow's own successful runs (the accumulation layer that
                         turns the 24h core window into a weekly dataset).
* ``compile``          — dedupe + render the samples into a markdown brief with an
                         idempotency marker ``<!-- weekly-digest:YYYY-Www -->``.
* ``deliver``          — upsert the brief onto the permanent GitHub issue (create once,
                         then one comment per ISO week; re-runs PATCH the same comment).

Stdlib only (urllib/zipfile/json) so the runner needs nothing beyond python3.
Core calls authenticate with the SUPREMEAI service token (Bearer, system_admin) — the
same mechanism ops/ci/sync_agent_rules.py already uses against ``/admin-api/agent-rules``.
"""

from __future__ import annotations

import argparse
import io
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

# Bangla note (OA-006): category labels mirror internet_monitor_agent.CATEGORIES so the
# brief stays aligned with the core monitor without importing core code here.
CATEGORY_LABELS: list[tuple[str | None, str]] = [
    ("github_trending", "🔥 GitHub Trending"),
    ("ai_updates", "🤖 AI Updates"),
    ("system_capability", "🧩 System Capability"),
    ("security_alert", "🛡️ Security Alerts"),
    (None, "📦 Uncategorised"),
]

DIGEST_TITLE = "🌐 Weekly Internet Digests (Phase C)"
MARKER_RE = re.compile(r"<!--\s*weekly-digest:(\d{4}-W\d{2})\s*-->")
USER_AGENT = "supremeai-weekly-digest (github-actions)"


# --------------------------------------------------------------------------- utils


def utc_now() -> datetime:
    return datetime.now(UTC)


def iso_week_id(dt: datetime) -> str:
    """``2026-W52`` — ISO week of ``dt`` (UTC)."""
    year, week, _ = dt.isocalendar()
    return f"{year}-W{week:02d}"


def parse_iso(ts: str) -> datetime:
    """Parse GitHub/core ISO-8601 timestamps (``Z`` or ``+00:00``)."""
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def _http(
    url: str,
    token: str,
    *,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
    accept: str = "application/vnd.github+json",
) -> Any:
    """Single JSON request helper. Raises RuntimeError on any HTTP error."""
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", f"Bearer {token}")
    req.add_header("Accept", accept)
    req.add_header("User-Agent", USER_AGENT)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 (https only, token-bearer)
            body = resp.read()
    except urllib.error.HTTPError as exc:  # 4xx/5xx
        detail = ""
        try:
            detail = exc.read().decode("utf-8", "replace")[:300]
        except Exception:  # noqa: BLE001
            pass
        raise RuntimeError(f"HTTP {exc.code} for {url}: {detail}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"network error for {url}: {exc.reason}") from exc
    if not body:
        return {}
    return json.loads(body)


def _http_bytes(url: str, token: str) -> bytes:
    """Binary GET (artifact archive, redirects followed by urllib)."""
    req = urllib.request.Request(url)
    req.add_header("Authorization", f"Bearer {token}")
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("User-Agent", USER_AGENT)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:  # noqa: S310
            return resp.read()
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"HTTP {exc.code} for {url}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"network error for {url}: {exc.reason}") from exc


# ------------------------------------------------------------------------- capture


def capture(core_url: str, core_token: str, out_path: Path) -> dict[str, Any]:
    """Fetch the monitor's rolling window + status and write one capture sample."""
    base = core_url.rstrip("/")
    history = _http(f"{base}/internet-monitor/history", core_token)
    status = _http(f"{base}/internet-monitor/status", core_token)
    items = history.get("data") if isinstance(history, dict) else None
    sample: dict[str, Any] = {
        "captured_at": utc_now().isoformat(),
        "source": "internet-monitor",
        "history": items or [],
        "status": (status.get("data") or {}) if isinstance(status, dict) else {},
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(sample, ensure_ascii=False, indent=2), encoding="utf-8")
    return sample


# ------------------------------------------------------------------ accumulation


def fetch_captures(
    repo: str,
    token: str,
    window_days: int,
    out_dir: Path,
    *,
    now: datetime | None = None,
    api_base: str = "https://api.github.com",
) -> list[dict[str, Any]]:
    """Download ``daily-capture`` artifacts from recent successful runs of this workflow.

    Only samples whose ``captured_at`` falls inside the window are kept; each JSON is
    also copied into ``out_dir`` so ``compile`` can read a plain directory.
    """
    now = now or utc_now()
    cutoff = now - timedelta(days=window_days)
    out_dir.mkdir(parents=True, exist_ok=True)
    wf = urllib.parse.quote("weekly-internet-digest.yml", safe="")
    runs = _http(
        f"{api_base}/repos/{repo}/actions/workflows/{wf}/runs?status=success&per_page=50",
        token,
    )
    kept: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    for run in runs.get("workflow_runs", []):
        if run.get("event") not in ("schedule", "workflow_dispatch"):
            continue
        try:
            created = parse_iso(run["created_at"])
        except (KeyError, ValueError):
            continue
        if created < cutoff - timedelta(days=1):  # runs older than the window: skip early
            continue
        artifacts = _http(f"{api_base}/repos/{repo}/actions/runs/{run['id']}/artifacts", token)
        for art in artifacts.get("artifacts", []):
            name = str(art.get("name") or "")
            if not name.startswith("daily-capture") or art.get("expired"):
                continue
            blob = _http_bytes(art["archive_download_url"], token)
            with zipfile.ZipFile(io.BytesIO(blob)) as zf:
                for member in zf.namelist():
                    if not member.endswith(".json"):
                        continue
                    sample = json.loads(zf.read(member).decode("utf-8"))
                    captured = sample.get("captured_at", "")
                    try:
                        if parse_iso(captured) < cutoff:
                            continue
                    except ValueError:
                        continue
                    key = f"{name}:{member}:{captured}"
                    if key in seen_keys:
                        continue
                    seen_keys.add(key)
                    (out_dir / f"{len(kept):02d}-{member}").write_text(
                        json.dumps(sample, ensure_ascii=False), encoding="utf-8"
                    )
                    kept.append(sample)
    kept.sort(key=lambda s: str(s.get("captured_at", "")))
    return kept


def load_capture_dir(captures_dir: Path) -> list[dict[str, Any]]:
    samples: list[dict[str, Any]] = []
    for path in sorted(captures_dir.glob("*.json")):
        try:
            samples.append(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, json.JSONDecodeError):
            continue
    return samples


# ------------------------------------------------------------------------ compile


def dedupe_items(samples: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Merge rolling-window duplicates → unique items with day-visibility counts."""
    merged: dict[tuple[str, str, str], dict[str, Any]] = {}
    for sample in samples:
        captured = str(sample.get("captured_at", ""))[:10]
        for item in sample.get("history", []) or []:
            if not isinstance(item, dict):
                continue
            title = str(item.get("title") or "").strip()
            url = str(item.get("url") or "").strip()
            category = str(item.get("category") or "").strip() or "other"
            if not title and not url:
                continue
            key = (category, title.lower(), url)
            entry = merged.get(key)
            if entry is None:
                merged[key] = {
                    "category": category,
                    "title": title or url,
                    "url": url,
                    "description": str(item.get("description") or "").strip(),
                    "source": str(item.get("source") or "").strip(),
                    "days": {captured} if captured else set(),
                    "first_seen": str(item.get("timestamp") or captured or ""),
                }
            elif captured:
                entry["days"].add(captured)
    items = list(merged.values())
    for entry in items:
        entry["days_seen"] = sorted(entry.pop("days"))
    return items


def render_digest(samples: list[dict[str, Any]], run_at: datetime) -> str:
    """Pure markdown rendering — the tested heart of the digest."""
    week = iso_week_id(run_at - timedelta(days=1))  # Monday run covers the week before it
    lines: list[str] = [
        f"# 🌐 Weekly Internet Digest — {week}",
        "",
    ]
    if not samples:
        lines += [
            "> ⚠️ **No daily captures in the last window.**",
            "> The core monitor was unreachable, `SUPREMEAI_CORE_URL`/`SUPREMEAI_API_KEY`",
            "> were not provisioned, or history had expired (24h Redis TTL).",
            "> This honest empty brief is posted so the gap stays visible — see the",
            "> owner queue for provisioning follow-ups.",
            "",
        ]
    else:
        stamps = sorted(str(s.get("captured_at", "")) for s in samples if s.get("captured_at"))
        window = f"{stamps[:1][0][:10]} → {stamps[-1:][0][:10]}" if stamps else "unknown"
        items = dedupe_items(samples)
        by_cat: dict[str, list[dict[str, Any]]] = {}
        for item in items:
            by_cat.setdefault(item["category"], []).append(item)
        capture_word = "capture" if len(samples) == 1 else "captures"
        lines += [
            f"> Source: SupremeAI core `internet_monitor` (admin) · **{len(samples)}** daily "
            f"{capture_word} · window **{window}** (UTC) · **{len(items)}** unique updates",
            "> Samples read the monitor's rolling 24h / 50-item window, so coverage is a "
            "high-signal sample rather than a full-week ledger.",
            "",
            "## Highlights",
            "",
            f"- {len(items)} unique updates across {len(by_cat)} categories "
            f"from {len(samples)} daily {capture_word}",
            "",
        ]
        for key, label in CATEGORY_LABELS:
            cat_items = by_cat.pop(key, []) if key else []
            if key is None:
                cat_items += by_cat.pop("other", [])
                cat_items += [i for rest in by_cat.values() for i in rest]
                by_cat = {}
            if not cat_items:
                continue
            cat_items.sort(key=lambda i: (i["days_seen"][-1] if i["days_seen"] else ""), reverse=True)
            lines.append(f"## {label} ({len(cat_items)})")
            lines.append("")
            for item in cat_items:
                days = len(item["days_seen"])
                freshness = f" · seen {days} day{'s' if days != 1 else ''}" if days else ""
                title = item["title"].replace("\n", " ").strip()
                desc = item["description"].replace("\n", " ").strip()
                if len(desc) > 220:
                    desc = desc[:217] + "..."
                head = f"- [{title}]({item['url']})" if item["url"] else f"- {title}"
                if desc and desc.lower() != title.lower():
                    head += f" — {desc}"
                if item["source"]:
                    head += f" · _{item['source']}_"
                lines.append(head + freshness)
            lines.append("")
        status = next((s.get("status") or {} for s in reversed(samples) if s.get("status")), {})
        if status:
            lines += [
                "## Monitor Status",
                "",
                f"- initialized: `{status.get('initialized')}` · "
                f"check_interval: `{status.get('check_interval')}s` · "
                f"last sample: `{status.get('timestamp', 'n/a')}`",
                "",
            ]
    lines += [
        "---",
        "_Generated by `.github/workflows/weekly-internet-digest.yml` "
        "(OA-006, Phase C spec: supremeai#970). Re-runs upsert this week's comment._",
        "",
        f"<!-- weekly-digest:{week} -->",
    ]
    return "\n".join(lines)


# ------------------------------------------------------------------------ deliver


def _find_digest_issue(repo: str, token: str, api_base: str) -> int | None:
    q = urllib.parse.quote(f'repo:{repo} is:issue is:open in:title "{DIGEST_TITLE}"')
    res = _http(f"{api_base}/search/issues?q={q}&per_page=5", token)
    for item in res.get("items", []):
        if item.get("title") == DIGEST_TITLE:
            return int(item["number"])
    return None


def deliver(repo: str, token: str, body: str, api_base: str = "https://api.github.com") -> str:
    """Create-or-reuse the permanent digest issue; upsert this week's comment."""
    match = MARKER_RE.search(body)
    week = match.group(1) if match else iso_week_id(utc_now() - timedelta(days=1))
    number = _find_digest_issue(repo, token, api_base)
    created_issue = False
    if number is None:
        issue = _http(
            f"{api_base}/repos/{repo}/issues",
            token,
            method="POST",
            payload={
                "title": DIGEST_TITLE,
                "body": (
                    "Permanent home for the **Phase C weekly internet digest** "
                    "(OA-006, spec: supremeai#970). The workflow appends one comment "
                    "per ISO week from the `internet_monitor` daily captures — re-runs "
                    "update the same week's comment instead of duplicating it."
                ),
            },
        )
        number = int(issue["number"])
        created_issue = True
    comments = _http(f"{api_base}/repos/{repo}/issues/{number}/comments?per_page=100", token)
    for comment in comments:
        if f"weekly-digest:{week}" in str(comment.get("body") or ""):
            _http(
                f"{api_base}/repos/{repo}/issues/comments/{comment['id']}",
                token,
                method="PATCH",
                payload={"body": body},
            )
            return f"updated comment on #{number} for {week}"
    _http(
        f"{api_base}/repos/{repo}/issues/{number}/comments",
        token,
        method="POST",
        payload={"body": body},
    )
    prefix = "created issue" if created_issue else "commented"
    return f"{prefix} #{number} for {week}"


# --------------------------------------------------------------------------- cli


def _require(value: str | None, hint: str) -> str:
    if not value:
        raise SystemExit(f"error: {hint} is required (OA-006 fail-closed)")
    return value


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="OA-006 weekly internet digest")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_cap = sub.add_parser("capture", help="snapshot the core monitor window")
    p_cap.add_argument("--core-url", default=os.environ.get("SUPREMEAI_CORE_URL", ""))
    p_cap.add_argument("--token", default=os.environ.get("SUPREMEAI_API_KEY", ""))
    p_cap.add_argument("--out", required=True)

    p_fetch = sub.add_parser("fetch-captures", help="collect daily-capture artifacts")
    p_fetch.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", ""))
    p_fetch.add_argument("--token", default=os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN", ""))
    p_fetch.add_argument("--window-days", type=int, default=7)
    p_fetch.add_argument("--out-dir", required=True)

    p_comp = sub.add_parser("compile", help="render captures into a markdown brief")
    p_comp.add_argument("--captures-dir", required=True)
    p_comp.add_argument("--out", required=True)

    p_del = sub.add_parser("deliver", help="upsert the brief onto the digest issue")
    p_del.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY", ""))
    p_del.add_argument("--token", default=os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN", ""))
    p_del.add_argument("--body-file", required=True)

    args = parser.parse_args(argv)

    if args.cmd == "capture":
        core_url = _require(args.core_url, "core URL (--core-url / SUPREMEAI_CORE_URL)")
        token = _require(args.token, "core service token (--token / SUPREMEAI_API_KEY)")
        sample = capture(core_url, token, Path(args.out))
        print(f"captured {len(sample['history'])} updates → {args.out}")
        return 0

    if args.cmd == "fetch-captures":
        repo = _require(args.repo, "repository (--repo / GITHUB_REPOSITORY)")
        token = _require(args.token, "GitHub token (--token / GH_TOKEN)")
        kept = fetch_captures(repo, token, args.window_days, Path(args.out_dir))
        print(f"kept {len(kept)} capture(s) from the last {args.window_days} day(s)")
        return 0

    if args.cmd == "compile":
        samples = load_capture_dir(Path(args.captures_dir))
        body = render_digest(samples, utc_now())
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(body, encoding="utf-8")
        print(f"compiled {len(samples)} capture(s) → {args.out}")
        return 0

    if args.cmd == "deliver":
        repo = _require(args.repo, "repository (--repo / GITHUB_REPOSITORY)")
        token = _require(args.token, "GitHub token (--token / GH_TOKEN)")
        body = Path(args.body_file).read_text(encoding="utf-8")
        print(deliver(repo, token, body))
        return 0

    return 1


if __name__ == "__main__":
    sys.exit(main())
