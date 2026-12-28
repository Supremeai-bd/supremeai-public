#!/usr/bin/env python3
"""CI failure triage (autofix router, Tier-1) — advisory, কখনো block করে না।

আগের failed run-এর (failed jobs, failed test files, error signature) ভিত্তিতে
সিদ্ধান্ত দেয় failure-টা কোন পথে যাবে:
- script-fixable: generated/lock-adjacent drift — deterministic autofix lane (ci_basic_autofix / generated_pr_autofix)
- llm-fixable: source/app-test failure — LLM suggestion (Phase A) পথ, test edit নিষিদ্ধ
- stale-test: tests/ci contract assert drift — মানুষ contract আপডেট করবে
- infra: timeout/connection/5xx signature — rerun/investigate, code fix নয়
- human: security finding (#1809 never-do), process lane (freshness/collision), অজানা

Input: Priority Retry Lite-এর jobs-file ({"jobs": [...], "files": [...]}) অথবা
--failed-jobs/--failed-files CLI। Output: JSON (default) বা --format md (step summary-এর জন্য)।
Exit code সবসময় 0 (advisory) — invalid args ছাড়া।
"""

from __future__ import annotations

import argparse
import json
import os
import re
import tempfile
from typing import Any

# Generated/derived আউটপুটের পথ — ci_basic_autofix allowlist + public generated lane-এর union।
GENERATED_EXACT = {
    ".env.example",
    "AGENTS.md",
    "apps/core/AGENTS.md",
    "README.md",
    "config/ci/module_layout_baseline.json",
    "docs/architecture/MODULE_MAP.md",
    "docs/generated/architecture_gap_map.json",
    "docs/generated/architecture_gap_map.mmd",
    "docs/generated/LABEL_POLICY.md",
    "infra/mcp-control-plane/sidecars/issue_label_policy.json",
    "infra/mcp-control-plane/src/policy/policy.schema.generated.ts",
    "apps/core/mcp_runtime/mcp_policy_schema_generated.py",
    "apps/core/openapi.json",
    "apps/gateway/openapi.json",
    "config/api-schemas/hoppscotch/gateway.openapi.json",
    "config/api-schemas/hoppscotch/supremeai_gateway_collection.json",
    "api-schemas/generated/public_endpoints.json",
    "scratchpad/secret_graph_nodes.json",
    "scratchpad/secret_graph_edges.json",
    "ops/ops/_INDEX.md",
}
GENERATED_PREFIXES = ("docs/generated/", "api-schemas/generated/")
GENERATED_SUFFIXES = (".generated.ts",)

SECURITY_JOB_HINTS = ("codeql", "trivy", "bandit", "osv", "secret")
PROCESS_JOB_HINTS = ("branch freshness", "claim", "collision")
INFRA_RE = re.compile(
    r"timed?\s*out|timeout|connection (?:reset|refused|error)|ECONNRESET|"
    r"rate.?limit|\b502\b|\b503\b|temporarily unavailable",
    re.I,
)
_INFRA_TEXT_CAP = 200_000


def _is_generated(path: str) -> bool:
    return (
        path in GENERATED_EXACT
        or path.startswith(GENERATED_PREFIXES)
        or path.endswith(GENERATED_SUFFIXES)
    )


def _safe(text: object) -> str:
    """Log/comment-এ সরাসরি API মান নয় — খারাপ অক্ষর বাদ।"""
    return re.sub(r"[^A-Za-z0-9_./:() \-]", "?", str(text))[:200]


def classify(
    jobs: list[str],
    files: list[str],
    error_text: str = "",
) -> dict[str, Any]:
    """(failed jobs, failed files, error text) → triage সিদ্ধান্ত dict।"""
    jobs = [j for j in jobs if isinstance(j, str) and j.strip()]
    files = [f for f in files if isinstance(f, str) and f.strip()]
    low_jobs = [j.lower() for j in jobs]
    base = {"jobs": [_safe(j) for j in jobs], "files": [_safe(f) for f in files]}

    def verdict(label: str, action: str, reason: str) -> dict[str, Any]:
        return {
            **base,
            "label": label,
            "auto_fix_allowed": label == "script-fixable",
            "action": action,
            "reason": reason,
        }

    if any(any(h in lj for h in SECURITY_JOB_HINTS) for lj in low_jobs):
        return verdict(
            "human",
            "security triage by human",
            "security scanner failure — findings are never auto-fixed (#1809)",
        )
    if any(any(h in lj for h in PROCESS_JOB_HINTS) for lj in low_jobs):
        return verdict(
            "human",
            "process lane (update-branch / collision resolution), not a code fix",
            "freshness/claim lane failure — main moved or PR collision, no code change fixes it",
        )
    if error_text and INFRA_RE.search(error_text[:_INFRA_TEXT_CAP]):
        return verdict(
            "infra",
            "rerun failed jobs (native) / investigate infra",
            "timeout/connection/5xx signature — likely infra or flake, not a code defect",
        )
    if files and all(_is_generated(f) for f in files):
        return verdict(
            "script-fixable",
            "deterministic regen lane (ci_basic_autofix / generated autofix)",
            "all failed files are generated/derived outputs with an allowlisted generator",
        )
    if any(f.startswith("tests/ci/") for f in files):
        return verdict(
            "stale-test",
            "human updates the contract/assert — tests are never auto-edited",
            "guards/contract test failure — usually workflow/code contract drift a human must bless",
        )
    if files:
        return verdict(
            "llm-fixable",
            "LLM suggest-only patch (Phase A); human applies — test edits forbidden",
            "app/source test failure — likely a source defect an LLM may suggest a fix for",
        )
    return verdict(
        "human",
        "inspect failed job logs manually",
        "no failed test files or signatures to route on (unmapped)",
    )


def load_priority_file(path: str) -> tuple[list[str], list[str]]:
    """Priority Retry jobs-file পড়া (dict {"jobs","files"} বা legacy list)।"""
    try:
        with open(path, encoding="utf-8") as fh:
            payload = json.load(fh)
    except Exception:  # noqa: BLE001 — advisory: না পেলে খালি
        return [], []
    if isinstance(payload, dict):
        jobs = payload.get("jobs") if isinstance(payload.get("jobs"), list) else []
        files = payload.get("files") if isinstance(payload.get("files"), list) else []
        return (
            [j for j in jobs if isinstance(j, str)],
            [f for f in files if isinstance(f, str)],
        )
    if isinstance(payload, list):
        return [j for j in payload if isinstance(j, str)], []
    return [], []


def _split_csv(value: str) -> list[str]:
    return [v.strip() for v in (value or "").split(",") if v.strip()]


def _merge(primary: list[str], extra: list[str]) -> list[str]:
    seen = list(primary)
    for item in extra:
        if item not in seen:
            seen.append(item)
    return seen


def render_markdown(result: dict[str, Any]) -> str:
    if not result["jobs"] and not result["files"]:
        return ""  # ত্রুটির আগের run নেই — summary noise নয়
    lines = [
        "## 🩺 Failure triage (autofix router, advisory)",
        "",
        f"- **Class:** `{result['label']}`"
        + (" (deterministic lane may auto-fix)" if result["auto_fix_allowed"] else ""),
        f"- **Action:** {result['action']}",
        f"- **Reason:** {result['reason']}",
    ]
    if result["jobs"]:
        lines.append("- **Failed jobs:** " + ", ".join(f"`{j}`" for j in result["jobs"][:6]))
    if result["files"]:
        lines.append("- **Failed files:** " + ", ".join(f"`{f}`" for f in result["files"][:8]))
    lines.append("")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--jobs-file",
        default=os.path.join(tempfile.gettempdir(), "priority-failed-jobs.json"),
        help='Priority Retry Lite jobs-file ({"jobs": [...], "files": [...]})',
    )
    parser.add_argument("--failed-jobs", default="", help="comma-separated failed job names")
    parser.add_argument("--failed-files", default="", help="comma-separated failed file paths")
    parser.add_argument("--error-text-file", default="", help="optional file with error/log text")
    parser.add_argument("--format", choices=["json", "md"], default="json")
    args = parser.parse_args(argv)

    jobs, files = load_priority_file(args.jobs_file)
    jobs = _merge(jobs, _split_csv(args.failed_jobs))
    files = _merge(files, _split_csv(args.failed_files))
    error_text = ""
    if args.error_text_file:
        try:
            with open(args.error_text_file, encoding="utf-8", errors="replace") as fh:
                error_text = fh.read()
        except Exception:  # noqa: BLE001 — advisory
            error_text = ""
    result = classify(jobs, files, error_text)
    if args.format == "md":
        print(render_markdown(result))
    else:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
