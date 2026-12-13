#!/usr/bin/env python3
"""Unit tests for scripts/ci/detect_build_targets.py."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from detect_build_targets import (
    classify_auxiliary_gates,
    classify_changed_files,
    resolve_targets,
)


class DetectBuildTargetsTests(unittest.TestCase):
    def test_docs_and_patches_skip_all_4_platform_builds_and_codeql_scans(self) -> None:
        files = [
            "docs/audit/2026-12-13-report.md",
            "README.md",
            ".patches/private/fix.patch",
            ".knowledge-share/note.md",
        ]
        targets, reason = resolve_targets(
            event_name="push",
            ref="refs/heads/main",
            changed_files=files,
        )
        self.assertEqual(
            targets,
            {"web": False, "desktop": False, "android": False, "vsix": False},
        )
        self.assertIn("non-artifact changes only", reason)

        aux = classify_auxiliary_gates(
            event_name="push",
            ref="refs/heads/main",
            changed_files=files,
            has_pending_patches=True,
        )
        self.assertEqual(
            aux,
            {
                "scan_js": False,
                "scan_rust": False,
                "deploy_admin_redirect": False,
                "sync_patches": True,
            },
        )

    def test_shared_react_ui_skips_slow_rust_codeql_and_admin_redirect(self) -> None:
        files = ["src/components/video/SupremeVideoEngine.tsx"]
        targets, reason = resolve_targets(
            event_name="push",
            ref="refs/heads/main",
            changed_files=files,
        )
        self.assertEqual(
            targets,
            {"web": True, "desktop": True, "android": True, "vsix": False},
        )
        self.assertIn("web, desktop, android", reason)

        aux = classify_auxiliary_gates(
            event_name="pull_request",
            ref="refs/pull/1008/merge",
            changed_files=files,
            has_pending_patches=False,
        )
        self.assertEqual(
            aux,
            {
                "scan_js": True,
                "scan_rust": False,
                "deploy_admin_redirect": False,
                "sync_patches": False,
            },
        )

    def test_shared_react_ui_on_pr_fast_lanes_web_without_blocking_native_runners(self) -> None:
        targets, reason = resolve_targets(
            event_name="pull_request",
            ref="refs/pull/1008/merge",
            changed_files=["src/components/video/SupremeVideoEngine.tsx"],
        )
        self.assertEqual(
            targets,
            {"web": True, "desktop": False, "android": False, "vsix": False},
        )
        self.assertIn("PR fast-lane", reason)

    def test_tauri_rust_change_enables_rust_codeql_and_skips_js_codeql(self) -> None:
        files = ["src-tauri/src/lib.rs"]
        for evt in ("pull_request", "push"):
            targets, _ = resolve_targets(
                event_name=evt,
                ref="refs/heads/main",
                changed_files=files,
            )
            self.assertEqual(
                targets,
                {"web": False, "desktop": True, "android": True, "vsix": False},
            )
            aux = classify_auxiliary_gates(
                event_name=evt,
                ref="refs/heads/main",
                changed_files=files,
            )
            self.assertEqual(aux["scan_js"], False)
            self.assertEqual(aux["scan_rust"], True)

    def test_admin_redirect_only_enables_admin_deploy_on_main_push(self) -> None:
        files = ["deploy/admin-redirect/_redirects"]
        aux_pr = classify_auxiliary_gates(
            event_name="pull_request",
            ref="refs/pull/1008/merge",
            changed_files=files,
        )
        self.assertFalse(aux_pr["deploy_admin_redirect"])

        aux_main = classify_auxiliary_gates(
            event_name="push",
            ref="refs/heads/main",
            changed_files=files,
        )
        self.assertTrue(aux_main["deploy_admin_redirect"])
        self.assertFalse(aux_main["scan_js"])
        self.assertFalse(aux_main["scan_rust"])

    def test_android_gen_only_builds_android_apk_without_windows_exe_or_web(self) -> None:
        targets, _ = resolve_targets(
            event_name="push",
            ref="refs/heads/main",
            changed_files=["src-tauri/gen/android/app/build.gradle.kts"],
        )
        self.assertEqual(
            targets,
            {"web": False, "desktop": False, "android": True, "vsix": False},
        )

    def test_vscode_extension_only_builds_vsix_only(self) -> None:
        for evt in ("pull_request", "push"):
            targets, _ = resolve_targets(
                event_name=evt,
                ref="refs/heads/main",
                changed_files=["packages/vscode-extension/src/extension.ts"],
            )
            self.assertEqual(
                targets,
                {"web": False, "desktop": False, "android": False, "vsix": True},
            )

    def test_edge_functions_or_server_only_builds_web_only(self) -> None:
        targets, _ = resolve_targets(
            event_name="push",
            ref="refs/heads/main",
            changed_files=["functions/api/v1/chat.ts", "server.ts"],
        )
        self.assertEqual(
            targets,
            {"web": True, "desktop": False, "android": False, "vsix": False},
        )

    def test_shared_contracts_builds_all_4_targets_on_main(self) -> None:
        targets, _ = resolve_targets(
            event_name="push",
            ref="refs/heads/main",
            changed_files=["packages/contracts/models.json"],
        )
        self.assertEqual(
            targets,
            {"web": True, "desktop": True, "android": True, "vsix": True},
        )

    def test_global_manifest_or_pipeline_builds_all_4_on_main(self) -> None:
        targets, reason = resolve_targets(
            event_name="push",
            ref="refs/heads/main",
            changed_files=["package.json"],
        )
        self.assertEqual(
            targets,
            {"web": True, "desktop": True, "android": True, "vsix": True},
        )
        self.assertIn("global manifest/pipeline touched", reason)

    def test_release_tag_and_schedule_always_build_all_4_even_if_files_empty(self) -> None:
        tag_targets, _ = resolve_targets(
            event_name="push",
            ref="refs/tags/v2.5.5",
            changed_files=["README.md"],
        )
        self.assertEqual(tag_targets, {"web": True, "desktop": True, "android": True, "vsix": True})

        sched_targets, _ = resolve_targets(
            event_name="schedule",
            ref="refs/heads/main",
            changed_files=["README.md"],
        )
        self.assertEqual(sched_targets, {"web": True, "desktop": True, "android": True, "vsix": True})

    def test_workflow_dispatch_respects_build_native_input_and_force_all_override(self) -> None:
        full_dispatch, _ = resolve_targets(
            event_name="workflow_dispatch",
            ref="refs/heads/main",
            changed_files=["README.md"],
            dispatch_build_native=True,
        )
        self.assertEqual(full_dispatch, {"web": True, "desktop": True, "android": True, "vsix": True})

        light_dispatch, _ = resolve_targets(
            event_name="workflow_dispatch",
            ref="refs/heads/main",
            changed_files=["src/App.tsx"],
            dispatch_build_native=False,
        )
        self.assertEqual(light_dispatch, {"web": True, "desktop": False, "android": False, "vsix": True})

        forced, _ = resolve_targets(
            event_name="push",
            ref="refs/heads/main",
            changed_files=["README.md"],
            force_all=True,
        )
        self.assertEqual(forced, {"web": True, "desktop": True, "android": True, "vsix": True})

    def test_empty_diff_fails_safe_to_all_targets(self) -> None:
        targets, reason = classify_changed_files([])
        self.assertEqual(targets, {"web": True, "desktop": True, "android": True, "vsix": True})
        self.assertIn("fail-safe all", reason)

    def test_cli_writes_github_output_and_step_summary(self) -> None:
        script = Path(__file__).resolve().parent / "detect_build_targets.py"
        with tempfile.TemporaryDirectory() as tmp:
            out_file = Path(tmp) / "gh_output.txt"
            sum_file = Path(tmp) / "gh_summary.md"
            env = {
                **os.environ,
                "GITHUB_OUTPUT": str(out_file),
                "GITHUB_STEP_SUMMARY": str(sum_file),
            }
            proc = subprocess.run(
                [
                    sys.executable,
                    str(script),
                    "--event-name",
                    "push",
                    "--ref",
                    "refs/heads/main",
                    "--files",
                    "src/App.tsx",
                    "packages/vscode-extension/README.md",
                ],
                env=env,
                capture_output=True,
                text=True,
                check=True,
            )
            parsed = json.loads(proc.stdout)
            self.assertEqual(parsed["build_web"], "true")
            self.assertEqual(parsed["build_desktop"], "true")
            self.assertEqual(parsed["build_android"], "true")
            self.assertEqual(parsed["build_vsix"], "true")
            self.assertEqual(parsed["scan_js"], "true")
            self.assertEqual(parsed["scan_rust"], "false")

            out_text = out_file.read_text(encoding="utf-8")
            self.assertIn("build_desktop=true\n", out_text)
            self.assertIn("scan_rust=false\n", out_text)
            self.assertIn("Smart Build & Scan Matrix", sum_file.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
