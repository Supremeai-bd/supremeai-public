#!/usr/bin/env python3
"""Verification labs — repo-র guard/triage tool গুলোর এক জায়গায় health probe।

কেন: অনেকগুলো guard script আছে, কিন্তু "এগুলো এখনো ঠিকমতো JSON contract
মানে কিনা / চালু আছে কিনা" একবারে দেখার উপায় নেই। Labs একটি ছোট,
read-only, allowlist-ভিত্তিক probe চালায়: প্রতিটি lab হয়
  - run: নির্দিষ্ট argv দিয়ে subprocess চালিয়ে stdout JSON parse করে
    (exit code নথিভুক্ত হয়, কিন্তু sparse checkout-এ guardian-এর মতো
    tool-এর exit 1 স্বাভাবিক হতে পারে — JSON বৈধতাই contract), অথবা
  - scan: AST/text স্ক্যান করে --json/--format support আছে কিনা দেখে।
নিরাপত্তা: argv allowlist-এ hardcode করা; কোনো --write/--commit পাস হয়
না; shell ব্যবহার হয় না (list-form subprocess)।

Modes: default text summary · --json (agent contract) · --format md
"""

from __future__ import annotations

import argparse
import ast
import json
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]

# (name, relative path, mode, argv) — argv শুধু read-only probe-এর জন্য।
LABS: list[tuple[str, str, str, list[str]]] = [
    ("failure_triage", "ops/ci/failure_triage.py", "run", ["--json"]),
    ("generate_agent_catalog", "ops/ci/generate_agent_catalog.py", "run", ["--json"]),
    ("repo_surface_manifest", "ops/ci/repo_surface_manifest.py", "run", ["--json"]),
    ("architecture_gap_guardian", "ops/ci/architecture_gap_guardian.py", "run", ["--json", "--check"]),
    ("cli_registry_check", "ops/ci/cli_registry_check.py", "run", ["--json"]),
    ("workflow_job_name_guard", "ops/ci/workflow_job_name_guard.py", "run", ["--json", "--check"]),
    ("secret_graph_regen", "ops/ci/secret_graph_regen.py", "run", ["--json", "--check"]),
    ("mirror_drift_guard", "ops/ci/mirror_drift_guard.py", "run", ["--json"]),
    ("battery_status_summary", "ops/ci/battery_status_summary.py", "run", ["--json"]),
    ("check_gateway_context", "ops/ci/check_gateway_context.py", "run", ["--json"]),
    ("active_slot_status", "ops/ci/active_slot_status.py", "run", ["--dry-run", "--json"]),
    ("brain_shadow_report", "ops/ci/brain_shadow_report.py", "scan", []),
    ("module_layout_guard", "ops/ci/module_layout_guard.py", "scan", []),
    ("license_ssot_guard", "ops/ci/license_ssot_guard.py", "scan", []),
    ("deploy_preflight_guard", "ops/ci/deploy_preflight_guard.py", "scan", []),
    ("pr_ci_runs", "ops/ci/pr_ci_runs.py", "scan", []),
    ("rate_limit_endpoint_checker", "ops/ci/rate_limit_endpoint_checker.py", "run", ["--json"]),
    ("guard_inventory", "ops/ci/guard_inventory.py", "run", ["--json", "--check"]),
    ("tracker_freshness", "ops/ci/tracker_freshness.py", "scan", []),
    ("secret_hygiene_guard", "ops/ci/secret_hygiene_guard.py", "run", ["--json", "--check"]),
    ("sle_ledger", "ops/ci/sle_ledger.py", "scan", []),
    ("rls_rbac_auditor", "ops/ci/rls_rbac_auditor.py", "run", ["--json"]),
    ("validate_constitution_governance", "ops/ci/validate_constitution_governance.py", "run", ["--json"]),
    ("readiness_contract", "ops/ci/readiness_contract.py", "run", ["--json"]),
    ("nightly_red_issue", "ops/ci/nightly_red_issue.py", "run", ["--json", "--report", "/nonexistent-nightly-report.json"]),
    ("semgrep_guard", "ops/ci/semgrep_guard.py", "scan", []),
    ("silent_failure_guard", "ops/ci/silent_failure_guard.py", "run", ["--json", "--check"]),
    ("public_surface_guard", "ops/ci/public_surface_guard.py", "run", ["--json", "--check"]),
    ("schema_contract", "ops/ci/schema_contract.py", "run", ["--json", "--check"]),
    ("timeout_policy_guard", "ops/ci/timeout_policy_guard.py", "run", ["--json", "--check"]),
    ("webhook_signature_checker", "ops/ci/webhook_signature_checker.py", "run", ["--json"]),
    ("advisory_fast_preflight", "ops/ci/advisory_fast_preflight.py", "run", ["--json"]),
    ("bisect_lesson_feed", "ops/ci/bisect_lesson_feed.py", "run", ["--json"]),
    ("docs_garbage_tree_sweep", "ops/ci/docs_garbage_tree_sweep.py", "run", ["--json"]),
    ("check_database_schema", "ops/ci/check_database_schema.py", "run", ["--json", "--self-test"]),
    ("coverage_quality_gate", "ops/ci/coverage_quality_gate.py", "scan", []),
    ("connections_check", "ops/ci/connections_check.py", "run", ["--json"]),
    ("measure_autofix_acceptance", "ops/ci/measure_autofix_acceptance.py", "run", ["--json"]),
]


def _scan_json_support(path: Path) -> bool:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return False
    return "--json" in text or "--format" in text


def _ast_parseable(path: Path) -> bool:
    try:
        ast.parse(path.read_text(encoding="utf-8"))
        return True
    except (SyntaxError, UnicodeDecodeError, OSError):
        return False


def run_lab(root: Path, name: str, rel: str, mode: str, argv: list[str],
            timeout: int = 180) -> dict[str, Any]:
    path = root / rel
    lab: dict[str, Any] = {"name": name, "path": rel, "mode": mode,
                           "json_contract": False, "exit_code": None,
                           "status": "missing", "summary": ""}
    if not path.exists():
        lab["summary"] = "not present in this tree"
        return lab
    if mode == "scan":
        supported = _scan_json_support(path)
        parseable = _ast_parseable(path)
        lab["json_contract"] = supported
        lab["status"] = "pass" if (supported and parseable) else "fail"
        lab["summary"] = f"json_flag={supported} parseable={parseable}"
        return lab
    try:
        proc = subprocess.run([sys.executable, str(path), *argv], cwd=str(root),
                              capture_output=True, text=True, timeout=timeout)
    except (subprocess.TimeoutExpired, OSError) as exc:
        lab["status"] = "fail"
        lab["summary"] = f"{type(exc).__name__}: {exc}"
        return lab
    lab["exit_code"] = proc.returncode
    parsed: Any = None
    try:
        parsed = json.loads(proc.stdout)
    except (json.JSONDecodeError, ValueError):
        parsed = None
    lab["json_contract"] = isinstance(parsed, (dict, list))
    lab["status"] = "pass" if lab["json_contract"] else "fail"
    if isinstance(parsed, dict):
        keys = ", ".join(list(parsed)[:6])
        lab["summary"] = f"json keys: {keys}"
    elif isinstance(parsed, list):
        lab["summary"] = f"json list len={len(parsed)}"
    else:
        lab["summary"] = (proc.stderr.strip().splitlines() or ["stdout not JSON"])[-1][:160]
    return lab


def run_all_labs(root: Path, labs: list[tuple[str, str, str, list[str]]] | None = None) -> dict[str, Any]:
    results = [run_lab(root, *lab) for lab in (labs or LABS)]
    summary = {
        "total": len(results),
        "pass": sum(r["status"] == "pass" for r in results),
        "fail": sum(r["status"] == "fail" for r in results),
        "missing": sum(r["status"] == "missing" for r in results),
        "json_capable": sum(r["json_contract"] for r in results),
    }
    return {"schema": 1, "root": root.name, "labs": results, "summary": summary}


def render_markdown(report: dict[str, Any]) -> str:
    s = report["summary"]
    lines = [f"## Verification labs: {s['pass']} pass / {s['fail']} fail / {s['missing']} missing "
             f"(JSON-capable {s['json_capable']}/{s['total']})", "",
             "| Lab | Mode | Status | JSON | Exit | Summary |", "|---|---|---|---|---|---|"]
    for lab in report["labs"]:
        lines.append(f"| {lab['name']} | {lab['mode']} | {lab['status']} | "
                     f"{'yes' if lab['json_contract'] else 'no'} | "
                     f"{lab['exit_code'] if lab['exit_code'] is not None else '-'} | {lab['summary']} |")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=str(ROOT), help="repo root (default: parents[2])")
    parser.add_argument("--format", choices=["text", "md"], default="text")
    parser.add_argument("--json", action="store_true", help="stdout-এ JSON (agent contract)")
    parser.add_argument("--fail-on-lab-failure", action="store_true",
                        help="কোনো lab fail হলে exit 1 (ডিফল্টে শুধু রিপোর্ট)")
    args = parser.parse_args(argv)
    root = Path(args.root)
    report = run_all_labs(root)
    s = report["summary"]
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    elif args.format == "md":
        print(render_markdown(report))
    else:
        for lab in report["labs"]:
            print(f"[{lab['status']}] {lab['name']} ({lab['mode']}) exit={lab['exit_code']} — {lab['summary']}")
        print(f"labs: pass={s['pass']} fail={s['fail']} missing={s['missing']} json_capable={s['json_capable']}/{s['total']}")
    if args.fail_on_lab_failure and s["fail"]:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
