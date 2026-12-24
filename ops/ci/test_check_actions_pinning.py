#!/usr/bin/env python3
"""Unit tests for ops/ci/check_actions_pinning.py (fail-closed gate, #1192)."""

from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "check_actions_pinning.py"
SHA = "a" * 40


def _run(content: str) -> subprocess.CompletedProcess[str]:
    with tempfile.TemporaryDirectory() as tmp:
        wf = Path(tmp) / "wf.yml"
        wf.write_text(content, encoding="utf-8")
        return subprocess.run(
            [sys.executable, str(SCRIPT), "--check", str(wf)],
            capture_output=True,
            text=True,
            timeout=30,
        )


class TestCheckActionsPinning(unittest.TestCase):
    def test_tag_ref_is_unpinned_and_fails(self) -> None:
        res = _run("jobs:\n  a:\n    steps:\n      - uses: actions/checkout@v5\n")
        self.assertEqual(res.returncode, 1)
        self.assertIn("Unpinned action", res.stdout)

    def test_branch_ref_is_unpinned_and_fails(self) -> None:
        res = _run("jobs:\n  a:\n    steps:\n      - uses: dtolnay/rust-toolchain@stable\n")
        self.assertEqual(res.returncode, 1)

    def test_full_sha_with_version_comment_passes(self) -> None:
        res = _run(f"jobs:\n  a:\n    steps:\n      - uses: actions/checkout@{SHA} # v5\n")
        self.assertEqual(res.returncode, 0)
        self.assertIn("All actions SHA-pinned", res.stdout)

    def test_local_action_is_allowed(self) -> None:
        res = _run("jobs:\n  a:\n    steps:\n      - uses: ./.github/actions/local\n")
        self.assertEqual(res.returncode, 0)

    def test_check_mode_on_real_workflows_passes(self) -> None:
        repo_root = Path(__file__).resolve().parents[2]
        res = subprocess.run(
            [sys.executable, str(SCRIPT), "--check"],
            cwd=repo_root,
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)


if __name__ == "__main__":
    unittest.main()
