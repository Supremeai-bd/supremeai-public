#!/usr/bin/env python3
"""Smart Build Matrix Target Detector for SupremeAI Unified Pipeline.

Automatically determines which platform artifacts (Web Studio, Windows EXE/MSI,
Android APK, VS Code VSIX) actually need to be built for a given CI event and
git diff, while guaranteeing full-matrix execution on release tags (`v*`),
weekly scheduled smoke runs (`schedule`), and manual `workflow_dispatch` runs.

Outputs (written to `$GITHUB_OUTPUT` when set, and printed as a Markdown summary
to `$GITHUB_STEP_SUMMARY` when set):
  - build_web:     'true' | 'false'
  - build_desktop: 'true' | 'false'
  - build_android: 'true' | 'false'
  - build_vsix:    'true' | 'false'
  - matrix_reason: human-readable explanation of why targets were selected
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import os
import subprocess
import sys

ALL_PLATFORMS = ("web", "desktop", "android", "vsix")

# Shared monorepo manifests / CI definitions that affect all 4 targets
GLOBAL_SHARED_PATTERNS = (
    ".github/workflows/unified-pipeline.yml",
    "package.json",
    "package-lock.json",
    "version.json",
    ".npmrc",
    "scripts/sync-versions.mjs",
    "scripts/desktop-release-manifest.mjs",
    "scripts/ci/detect_build_targets.py",
)

# Shared React 19 UI + config bundled into Web Studio, Desktop EXE/MSI, AND Android APK
APP_UI_PATTERNS = (
    "src/**",
    "public/**",
    "index.html",
    "vite*.config.ts",
    "tsconfig*.json",
    "packages/contracts/**",
)

# Web Studio + Edge Gateway / Server / E2E-only paths (not bundled inside Tauri EXE/APK or VSIX)
WEB_EDGE_ONLY_PATTERNS = (
    "functions/**",
    "server.ts",
    "e2e/**",
    "playwright.config.*",
    "scripts/build-cloudflare-functions.mjs",
    "scripts/check-server-budget.mjs",
    "scripts/server-scope-deps.mjs",
)

# Native Tauri v2 core (shared by Windows EXE/MSI & Android APK)
TAURI_SHARED_PATTERNS = (
    "src-tauri/**",
)

# Android-only native wrapper inside src-tauri (does not require rebuilding Windows EXE)
ANDROID_ONLY_TAURI_PATTERNS = (
    "src-tauri/gen/android/**",
)

# VS Code Extension (.vsix)
VSIX_PATTERNS = (
    "packages/vscode-extension/**",
    "packages/contracts/**",
    "scripts/verify-cross-repo-contracts.mjs",
    "scripts/generate-contracts.mjs",
)

# Non-buildable / docs / governance-only paths (skip heavy artifact builds when ONLY these change)
NON_BUILD_PATTERNS = (
    "docs/**",
    "*.md",
    ".patches/**",
    ".knowledge-share/**",
    "deploy/admin-redirect/**",
    "examples/**",
    ".github/ISSUE_TEMPLATE/**",
    ".github/PULL_REQUEST_TEMPLATE*",
    ".github/workflows/branch-creation-guard.yml",
    ".github/workflows/cross-repo-issue-sync.yml",
    ".github/workflows/owner-approval.yml",
    ".github/workflows/post-merge-watch.yml",
    ".github/workflows/pr-claim-gate.yml",
    ".github/workflows/apply-dependabot-update.yml",
    ".github/workflows/security-scan.yml",
)


def _matches_any(path: str, patterns: tuple[str, ...]) -> bool:
    norm = path.strip().replace("\\", "/")
    while norm.startswith("./"):
        norm = norm[2:]
    for pat in patterns:
        if fnmatch.fnmatch(norm, pat):
            return True
        if pat.endswith("/**") and (norm == pat[:-3] or norm.startswith(pat[:-2])):
            return True
    return False


def classify_changed_files(files: list[str]) -> tuple[dict[str, bool], str]:
    """Pure classifier: given changed file paths, decide which of the 4 targets need building."""
    cleaned = [f.strip().replace("\\", "/") for f in files if f and f.strip()]
    if not cleaned:
        return {k: True for k in ALL_PLATFORMS}, "empty-or-unknown-diff (fail-safe all)"

    targets = {k: False for k in ALL_PLATFORMS}
    reasons: list[str] = []

    for f in cleaned:
        if _matches_any(f, GLOBAL_SHARED_PATTERNS):
            return {k: True for k in ALL_PLATFORMS}, f"global manifest/pipeline touched ({f})"

        matched_specific = False

        if _matches_any(f, VSIX_PATTERNS):
            targets["vsix"] = True
            matched_specific = True

        if _matches_any(f, ANDROID_ONLY_TAURI_PATTERNS):
            targets["android"] = True
            matched_specific = True
        elif _matches_any(f, TAURI_SHARED_PATTERNS):
            targets["desktop"] = True
            targets["android"] = True
            matched_specific = True

        if _matches_any(f, APP_UI_PATTERNS):
            targets["web"] = True
            targets["desktop"] = True
            targets["android"] = True
            matched_specific = True

        if _matches_any(f, WEB_EDGE_ONLY_PATTERNS):
            targets["web"] = True
            matched_specific = True

        if matched_specific:
            continue

        if _matches_any(f, NON_BUILD_PATTERNS) or f.startswith("scripts/ci/"):
            continue

        # Unknown top-level or build-script file -> conservative fallback for all 4 targets
        targets["web"] = True
        targets["desktop"] = True
        targets["android"] = True
        targets["vsix"] = True
        reasons.append(f"unclassified path ({f}) -> conservative full matrix")
        break

    active = [k for k in ALL_PLATFORMS if targets[k]]
    if not active:
        reason = f"non-artifact changes only ({len(cleaned)} docs/governance/patch file(s))"
    elif not reasons:
        reason = f"selective path match ({len(cleaned)} changed file(s) -> {', '.join(active)})"
    else:
        reason = "; ".join(reasons)

    return targets, reason


def _native_core_touched(files: list[str]) -> bool:
    """True when PR explicitly modifies Rust/Tauri native code or native lock/manifests."""
    native_pr_patterns = (
        "src-tauri/**",
        "scripts/sync-versions.mjs",
    )
    return any(_matches_any(f, native_pr_patterns) for f in files)


def resolve_targets(
    *,
    event_name: str,
    ref: str,
    changed_files: list[str] | None,
    dispatch_build_native: bool = True,
    force_all: bool = False,
) -> tuple[dict[str, bool], str]:
    """Combine event semantics (tag / schedule / dispatch / push / PR) with diff classification."""
    if force_all:
        return {k: True for k in ALL_PLATFORMS}, "force_all=true override"

    if ref.startswith("refs/tags/v"):
        return {k: True for k in ALL_PLATFORMS}, f"release tag ({ref}) builds all 4 platforms"

    if event_name == "schedule":
        return {k: True for k in ALL_PLATFORMS}, "scheduled weekly smoke builds all 4 platforms"

    if event_name == "workflow_dispatch":
        return (
            {
                "web": True,
                "desktop": bool(dispatch_build_native),
                "android": bool(dispatch_build_native),
                "vsix": True,
            },
            f"workflow_dispatch (build_native={str(bool(dispatch_build_native)).lower()})",
        )

    if changed_files is None:
        if event_name == "pull_request":
            return (
                {"web": True, "desktop": False, "android": False, "vsix": True},
                "pull_request diff unavailable (default web + vsix)",
            )
        return {k: True for k in ALL_PLATFORMS}, "git diff unavailable on push (fail-safe all)"

    targets, reason = classify_changed_files(changed_files)

    if event_name == "pull_request":
        # On PRs, run Web / VSIX only when affected, and run heavy Windows EXE / Android APK
        # builds on PRs ONLY when Tauri/Rust (`src-tauri/**`) is directly modified.
        # Once merged to `main` (`push`), full affected native builds (EXE + APK) run automatically!
        if not _native_core_touched(changed_files):
            targets = {
                **targets,
                "desktop": False,
                "android": False,
            }
            reason = f"{reason} [PR fast-lane: native EXE/APK deferred to main merge unless src-tauri/** changed]"

    return targets, f"{event_name}: {reason}"


def git_changed_files(event_name: str, base_ref: str, before_sha: str, head_sha: str) -> list[str] | None:
    """Resolve changed file list from git history with safe fallbacks."""
    null_sha = "0" * 40
    candidates: list[list[str]] = []

    if event_name == "pull_request" and base_ref:
        candidates.append(["git", "diff", "--name-only", f"origin/{base_ref}...HEAD"])
        candidates.append(["git", "diff", "--name-only", f"{base_ref}...HEAD"])
    elif event_name == "push":
        if before_sha and before_sha != null_sha:
            candidates.append(["git", "diff", "--name-only", before_sha, head_sha or "HEAD"])
        candidates.append(["git", "diff", "--name-only", "HEAD~1", "HEAD"])

    for cmd in candidates:
        res = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if res.returncode == 0:
            return [line.strip() for line in res.stdout.splitlines() if line.strip()]
    return None


def format_summary_markdown(targets: dict[str, bool], reason: str, sample_files: list[str] | None) -> str:
    badge = lambda on: "✅ **BUILD**" if on else "⏭️ **SKIP** (unaffected)"
    lines = [
        "### 🎯 Smart Build Target Matrix",
        "",
        f"- **Decision Reason:** `{reason}`",
        "",
        "| Platform Artifact | Decision |",
        "| :--- | :--- |",
        f"| **1/4 Web Studio (`dist/` + Cloudflare Pages)** | {badge(targets['web'])} |",
        f"| **2/4 Windows Desktop (`NSIS .exe` & `.msi`)** | {badge(targets['desktop'])} |",
        f"| **3/4 Android Mobile (`Tauri v2 .apk`)** | {badge(targets['android'])} |",
        f"| **4/4 VS Code Extension (`.vsix`)** | {badge(targets['vsix'])} |",
    ]
    if sample_files is not None:
        shown = sample_files[:12]
        suffix = f" (+{len(sample_files) - len(shown)} more)" if len(sample_files) > len(shown) else ""
        joined = ", ".join(f"`{p}`" for p in shown) if shown else "_(none)_"
        lines.extend(["", f"**Changed files ({len(sample_files)}):** {joined}{suffix}", ""])
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Detect which platform builds are needed for CI.")
    parser.add_argument("--event-name", default=os.environ.get("GITHUB_EVENT_NAME", "push"))
    parser.add_argument("--ref", default=os.environ.get("GITHUB_REF", "refs/heads/main"))
    parser.add_argument("--base-ref", default=os.environ.get("GITHUB_BASE_REF", "main"))
    parser.add_argument("--before-sha", default=os.environ.get("BEFORE_SHA", ""))
    parser.add_argument("--head-sha", default=os.environ.get("GITHUB_SHA", "HEAD"))
    parser.add_argument(
        "--dispatch-build-native",
        default=os.environ.get("DISPATCH_BUILD_NATIVE", "true"),
        help="Boolean string from workflow_dispatch inputs.build_native",
    )
    parser.add_argument(
        "--force-all",
        default=os.environ.get("FORCE_ALL_TARGETS", "false"),
        help="Boolean string to force building all 4 targets",
    )
    parser.add_argument(
        "--files",
        nargs="*",
        default=None,
        help="Explicit list of changed files (for unit testing / CLI dry-run).",
    )
    args = parser.parse_args(argv)

    dispatch_native = str(args.dispatch_build_native).strip().lower() not in {"false", "0", "no", ""}
    force_all = str(args.force_all).strip().lower() in {"true", "1", "yes"}

    changed = (
        list(args.files)
        if args.files is not None
        else git_changed_files(args.event_name, args.base_ref, args.before_sha, args.head_sha)
    )

    targets, reason = resolve_targets(
        event_name=args.event_name,
        ref=args.ref,
        changed_files=changed,
        dispatch_build_native=dispatch_native,
        force_all=force_all,
    )

    payload = {
        "build_web": "true" if targets["web"] else "false",
        "build_desktop": "true" if targets["desktop"] else "false",
        "build_android": "true" if targets["android"] else "false",
        "build_vsix": "true" if targets["vsix"] else "false",
        "matrix_reason": reason,
    }
    print(json.dumps(payload, indent=2))

    gh_out = os.environ.get("GITHUB_OUTPUT")
    if gh_out:
        with open(gh_out, "a", encoding="utf-8") as fh:
            for key, val in payload.items():
                # Guard against newlines in GITHUB_OUTPUT single-line key=value syntax
                clean_val = str(val).replace("\r", " ").replace("\n", " ")
                fh.write(f"{key}={clean_val}\n")

    gh_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if gh_summary:
        with open(gh_summary, "a", encoding="utf-8") as fh:
            fh.write(format_summary_markdown(targets, reason, changed))

    return 0


if __name__ == "__main__":
    sys.exit(main())
