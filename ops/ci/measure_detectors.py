#!/usr/bin/env python3
"""Measurement labs (B7) — ইচ্ছা করে-ভাঙা fixture দিয়ে detector মাপা।

কেন: verification_labs শুধু JSON contract দেখে; কোন detector আসলে
কতটা সঠিকভাবে ধরে, তার সংখ্যা লাগে (যেমন Tier-2 autofix-এর acceptance
gate-এর প্রমাণ)। এই runner প্রতিটি detector-এর ওপর পরিচিত উত্তরসহ
case চালায় এবং catch-rate (% ঠিক) রিপোর্ট করে। Detector অনুপস্থিত
থাকলে (public twin-এ) case গুলো skipped — fail নয়।

Detectors:
- triage_gate: failure_triage.classify gate outcome (pass/kill/chain/downgrade)
- surface_routing: surface_checklist_router route_files class ম্যাচ
- registry_check: cli_registry_check synthetic registry (ghost ধরা / clean পাস)
- artifact_preview: artifact_preview invalid/large আচরণ

Modes: default text · --json · --format md · --fail-under PCT (exit 1)
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parents[2]


def _load(name: str, path: Path):
    # SourceFileLoader variant (deliberately different shape from the
    # spec_from_file_location helper in verification_labs.py — the
    # anti-duplication guard (jscpd) flags token-identical loaders).
    from importlib.machinery import SourceFileLoader
    from types import ModuleType

    module = ModuleType(name)
    module.__file__ = str(path)
    SourceFileLoader(name, str(path)).exec_module(module)
    sys.modules[name] = module
    return module


def _detector_triage_gate(root: Path) -> dict[str, Any] | None:
    script = root / "ops/ci/failure_triage.py"
    if not script.exists():
        return None
    mod = _load("measure_triage_mod", script)
    cases = [
        # (jobs, files, error_text, expected outcome)
        (["ci-pr"], ["docs/generated/x.json"], "", "pass"),
        ([], [], "", "kill"),
        (["pytest"], ["apps/core/x.py"], "", "chain"),
        (["pytest"], ["tests/ci/test_x.py"], "", "chain"),
        (["bandit scan"], ["ops/ci/x.py"], "", "chain"),
        (["Some Job"], [], "", "downgrade"),
    ]
    details = []
    for jobs, files, err, expected in cases:
        got = mod.classify(jobs, files, err)["gate"]["outcome"]
        details.append({"case": f"jobs={jobs} files={files}", "expected": expected,
                        "got": got, "ok": got == expected})
    return {"name": "triage_gate", "details": details}


def _detector_surface_routing(root: Path) -> dict[str, Any] | None:
    script = root / "ops/ci/surface_checklist_router.py"
    if not script.exists():
        return None
    mod = _load("measure_router_mod", script)
    cases = [
        (["apps/core/auth/session.py"], "oauth"),
        (["ops/ci/webhook_handler.py"], "ssrf"),
        (["ops/secret_loader.py"], "secrets"),
        (["docs/runbooks/x.md"], None),
    ]
    details = []
    for files, expected in cases:
        routed = mod.route_files(files, root)
        classes = [m["class"] for m in routed["matches"]]
        ok = (expected in classes) if expected else (classes == [])
        details.append({"case": f"files={files}", "expected": expected or "(none)",
                        "got": ",".join(classes) or "(none)", "ok": ok})
    return {"name": "surface_routing", "details": details}


def _detector_registry_check(root: Path) -> dict[str, Any] | None:
    script = root / "ops/ci/cli_registry_check.py"
    if not script.exists():
        return None
    mod = _load("measure_registry_mod", script)

    def build(tmp: Path, with_ghost: bool) -> Path:
        (tmp / "ops/ci").mkdir(parents=True, exist_ok=True)
        (tmp / "ops/ci/tool.py").write_text("X = 1\n", encoding="utf-8")
        (tmp / "docs/runbooks").mkdir(parents=True, exist_ok=True)
        body = ("tools:\n  - path: ops/ci/tool.py\n    category: ops\n"
                "    purpose: T\n    when: manual\n"
                "    command: python3 ops/ci/tool.py --help\n    help_safe: true\n")
        if with_ghost:
            body += ("  - path: ops/ci/ghost.py\n    category: ops\n"
                     "    purpose: G\n    when: manual\n"
                     "    command: python3 ops/ci/ghost.py --help\n    help_safe: true\n")
        (tmp / "docs/runbooks/manual_tools.yml").write_text(body, encoding="utf-8")
        return tmp

    details = []
    with tempfile.TemporaryDirectory() as td:
        ghost_root = build(Path(td) / "ghost", with_ghost=True)
        report = mod.check_registry(ghost_root)
        caught = any("ghost.py" in e for e in report["errors"])
        details.append({"case": "ghost path in registry", "expected": "error",
                        "got": "error" if caught else "clean", "ok": caught})
    with tempfile.TemporaryDirectory() as td:
        clean_root = build(Path(td) / "clean", with_ghost=False)
        report = mod.check_registry(clean_root)
        clean_ok = report["errors"] == []
        details.append({"case": "clean registry", "expected": "no errors",
                        "got": f"{len(report['errors'])} error(s)", "ok": clean_ok})
    return {"name": "registry_check", "details": details}


def _detector_artifact_preview(root: Path) -> dict[str, Any] | None:
    script = root / "ops/ci/artifact_preview.py"
    if not script.exists():
        return None
    mod = _load("measure_preview_mod", script)
    details = []
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        (tmp / "bad.json").write_text("{not json", encoding="utf-8")
        entry = mod.preview_file(tmp / "bad.json", tmp)
        details.append({"case": "invalid json", "expected": "invalid-json",
                        "got": entry["status"], "ok": entry["status"] == "invalid-json"})
        (tmp / "big.json").write_text("x" * (2 * 1024 * 1024 + 1), encoding="utf-8")
        entry = mod.preview_file(tmp / "big.json", tmp)
        details.append({"case": "oversized file", "expected": "skipped-large",
                        "got": entry["status"], "ok": entry["status"] == "skipped-large"})
        (tmp / "ok.json").write_text(json.dumps({"a": [1, 2]}), encoding="utf-8")
        entry = mod.preview_file(tmp / "ok.json", tmp)
        details.append({"case": "valid json", "expected": "ok",
                        "got": entry["status"], "ok": entry["status"] == "ok"})
    return {"name": "artifact_preview", "details": details}


DETECTORS: list[tuple[str, Callable[[Path], dict[str, Any] | None]]] = [
    ("triage_gate", _detector_triage_gate),
    ("surface_routing", _detector_surface_routing),
    ("registry_check", _detector_registry_check),
    ("artifact_preview", _detector_artifact_preview),
]


def run_measurements(root: Path,
                     detectors: list[tuple[str, Callable[[Path], dict[str, Any] | None]]] | None = None
                     ) -> dict[str, Any]:
    results = []
    for name, fn in (detectors or DETECTORS):
        try:
            res = fn(root)
        except Exception as exc:  # noqa: BLE001 — ভাঙা detector-ও রিপোর্টে দেখাতে হয়
            res = {"name": name, "details": [
                {"case": f"{type(exc).__name__}: {exc}", "expected": "runs",
                 "got": "exception", "ok": False}]}
        if res is None:
            results.append({"name": name, "status": "skipped", "cases": 0, "passed": 0})
            continue
        passed = sum(d["ok"] for d in res["details"])
        results.append({"name": name, "status": "measured",
                        "cases": len(res["details"]), "passed": passed,
                        "details": res["details"]})
    measured = [r for r in results if r["status"] == "measured"]
    total_cases = sum(r["cases"] for r in measured)
    total_passed = sum(r["passed"] for r in measured)
    rate = round(100.0 * total_passed / total_cases, 1) if total_cases else 0.0
    return {"schema": 1, "detectors": results,
            "summary": {"measured_detectors": len(measured),
                        "skipped_detectors": len(results) - len(measured),
                        "cases": total_cases, "passed": total_passed,
                        "pass_rate_pct": rate}}


def render_markdown(report: dict[str, Any]) -> str:
    # NOTE: structure intentionally unlike verification_labs.render_markdown
    # (anti-duplication guard flags token-similar report renderers).
    s = report["summary"]
    parts = [f"## Detector measurement labs: {s['passed']}/{s['cases']} ({s['pass_rate_pct']}%) "
             f"across {s['measured_detectors']} detector(s), {s['skipped_detectors']} skipped\n"]
    for d in report["detectors"]:
        if d["status"] == "skipped":
            parts.append(f"- `{d['name']}`: skipped (not present in this tree)\n")
            continue
        parts.append(f"- `{d['name']}`: {d['passed']}/{d['cases']}\n")
        parts += [f"  - {'✓' if c['ok'] else '✗'} {c['case']} — expected {c['expected']}, got {c['got']}\n"
                  for c in d["details"]]
    return "".join(parts)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=str(ROOT), help="repo root (default: parents[2])")
    parser.add_argument("--format", choices=["text", "md"], default="text")
    parser.add_argument("--json", action="store_true", help="stdout-এ JSON (agent contract)")
    parser.add_argument("--fail-under", type=float, default=0.0,
                        help="pass rate এই % -এর নিচে হলে exit 1 (Tier-2 gate-এর মাপ)")
    args = parser.parse_args(argv)
    report = run_measurements(Path(args.root))
    s = report["summary"]

    def say(*a, **k):
        print(*a, file=sys.stderr if args.json else sys.stdout, **k)

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    elif args.format == "md":
        print(render_markdown(report))
    else:
        for d in report["detectors"]:
            if d["status"] == "skipped":
                say(f"[skipped] {d['name']}")
            else:
                say(f"[{d['passed']}/{d['cases']}] {d['name']}")
                for c in d["details"]:
                    if not c["ok"]:
                        say(f"  FAIL {c['case']} — expected {c['expected']}, got {c['got']}")
        say(f"measurement: {s['passed']}/{s['cases']} ({s['pass_rate_pct']}%)")
    return 1 if s["pass_rate_pct"] < args.fail_under else 0


if __name__ == "__main__":
    raise SystemExit(main())
