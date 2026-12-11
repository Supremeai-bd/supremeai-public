#!/usr/bin/env python3
"""Guard tests for the fail-closed, bounded Rust dependency audit wrapper."""

from __future__ import annotations

from datetime import date, timedelta
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import Mock

from rust_security_scan import (
    AdvisoryException,
    ScanConfigurationError,
    build_audit_command,
    run_audit,
    validate_exceptions,
)


class RustSecurityScanTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory(
            prefix="rust-security-scan-test-"
        )
        self.addCleanup(self.temporary_directory.cleanup)
        self.workspace = Path(self.temporary_directory.name) / "workspace"
        tauri = self.workspace / "src-tauri"
        tauri.mkdir(parents=True)
        (tauri / "Cargo.toml").write_text("[package]\nname='fixture'\n", encoding="utf-8")
        (tauri / "Cargo.lock").write_text(
            "# safe test fixture; no crate entries\n", encoding="utf-8"
        )

    def test_command_uses_only_explicit_lockfile_and_exact_advisory_ids(self) -> None:
        lockfile = self.workspace / "src-tauri" / "Cargo.lock"
        self.assertEqual(
            build_audit_command(
                "/tmp/cargo-audit",
                lockfile,
                ("RUSTSEC-2026-1234",),
            ),
            [
                "/tmp/cargo-audit",
                "audit",
                "--color",
                "never",
                "--file",
                str(lockfile),
                "--ignore",
                "RUSTSEC-2026-1234",
            ],
        )

    def test_valid_exception_is_short_lived_and_scoped_to_one_advisory(self) -> None:
        exception = AdvisoryException(
            advisory_id="RUSTSEC-2026-1234",
            reason="Upstream fix is pending and this path is not reachable.",
            tracking="#808",
            owner="security-maintainer",
            expires_on="2026-12-31",
        )
        self.assertEqual(
            validate_exceptions((exception,), today=date(2026, 12, 9)),
            ("RUSTSEC-2026-1234",),
        )

    def test_expired_or_long_lived_exception_is_rejected(self) -> None:
        expired = AdvisoryException(
            "RUSTSEC-2026-1234",
            "Upstream fix is pending and this path is not reachable.",
            "#808",
            "security-maintainer",
            "2026-12-09",
        )
        too_long = AdvisoryException(
            "RUSTSEC-2026-1234",
            "Upstream fix is pending and this path is not reachable.",
            "#808",
            "security-maintainer",
            "2027-04-01",
        )
        with self.assertRaisesRegex(ScanConfigurationError, "expired"):
            validate_exceptions((expired,), today=date(2026, 12, 9))
        with self.assertRaisesRegex(ScanConfigurationError, "may not exceed"):
            validate_exceptions((too_long,), today=date(2026, 12, 9))

    def test_exception_requires_valid_id_rationale_tracking_and_owner(self) -> None:
        invalid_cases = (
            (
                AdvisoryException(
                    "RUSTSEC-all",
                    "Upstream fix is pending and this path is not reachable.",
                    "#808",
                    "security-maintainer",
                    "2026-12-31",
                ),
                "Invalid RustSec",
            ),
            (
                AdvisoryException(
                    "RUSTSEC-2026-1234", "skip", "#808", "security-maintainer", "2026-12-31"
                ),
                "specific rationale",
            ),
            (
                AdvisoryException(
                    "RUSTSEC-2026-1234",
                    "Upstream fix is pending and this path is not reachable.",
                    "not-a-ticket",
                    "security-maintainer",
                    "2026-12-31",
                ),
                "GitHub issue/PR",
            ),
            (
                AdvisoryException(
                    "RUSTSEC-2026-1234",
                    "Upstream fix is pending and this path is not reachable.",
                    "#808",
                    "",
                    "2026-12-31",
                ),
                "maintainer owner",
            ),
            (
                AdvisoryException(
                    "RUSTSEC-2026-1234",
                    "Upstream fix is pending and this path is not reachable.",
                    "#808",
                    "security-maintainer",
                    "20261231",
                ),
                "expiry must be YYYY-MM-DD",
            ),
        )
        for exception, message in invalid_cases:
            with self.subTest(message=message):
                with self.assertRaisesRegex(ScanConfigurationError, message):
                    validate_exceptions((exception,), today=date(2026, 12, 9))

    def test_duplicate_exception_id_is_rejected(self) -> None:
        exception = AdvisoryException(
            "RUSTSEC-2026-1234",
            "Upstream fix is pending and this path is not reachable.",
            "#808",
            "security-maintainer",
            "2026-12-31",
        )
        with self.assertRaisesRegex(ScanConfigurationError, "Duplicate"):
            validate_exceptions((exception, exception), today=date(2026, 12, 9))

    def test_only_approved_exception_id_is_passed_to_the_audit_tool(self) -> None:
        exception = AdvisoryException(
            "RUSTSEC-2026-1234",
            "Upstream fix is pending and this path is not reachable.",
            "#808",
            "security-maintainer",
            (date.today() + timedelta(days=30)).isoformat(),
        )
        fake_audit = Mock(
            return_value=subprocess.CompletedProcess(args=[], returncode=0)
        )
        result = run_audit(
            self.workspace,
            exceptions=(exception,),
            runner=fake_audit,
        )
        command, = fake_audit.call_args.args
        self.assertEqual(result, 0)
        self.assertEqual(command.count("--ignore"), 1)
        self.assertEqual(command[-2:], ["--ignore", "RUSTSEC-2026-1234"])

    def test_safe_fixture_guard_propagates_audit_failure(self) -> None:
        # No vulnerable crate or network is used: the fake tool's nonzero result
        # models a RustSec finding and proves CI cannot swallow the failure.
        fake_audit = Mock(
            return_value=subprocess.CompletedProcess(args=[], returncode=1)
        )
        result = run_audit(
            self.workspace,
            cargo_audit="fake-cargo-audit",
            timeout_seconds=17,
            runner=fake_audit,
        )
        self.assertEqual(result, 1)
        command, = fake_audit.call_args.args
        options = fake_audit.call_args.kwargs
        self.assertEqual(command[0:2], ["fake-cargo-audit", "audit"])
        self.assertIn(str((self.workspace / "src-tauri" / "Cargo.lock").resolve()), command)
        self.assertEqual(options["timeout"], 17)
        self.assertIs(options["stdin"], subprocess.DEVNULL)
        self.assertFalse(Path(options["cwd"]).resolve().is_relative_to(self.workspace.resolve()))
        self.assertFalse(
            Path(options["env"]["CARGO_HOME"]).resolve().is_relative_to(self.workspace.resolve())
        )

    def test_expired_exception_fails_before_audit_runs(self) -> None:
        expired = AdvisoryException(
            "RUSTSEC-2026-1234",
            "Upstream fix is pending and this path is not reachable.",
            "#808",
            "security-maintainer",
            "2026-12-09",
        )
        fake_audit = Mock()
        result = run_audit(
            self.workspace,
            exceptions=(expired,),
            runner=fake_audit,
        )
        self.assertEqual(result, 2)
        fake_audit.assert_not_called()

    def test_missing_lockfile_fails_before_audit_runs(self) -> None:
        (self.workspace / "src-tauri" / "Cargo.lock").unlink()
        fake_audit = Mock()
        self.assertEqual(run_audit(self.workspace, runner=fake_audit), 2)
        fake_audit.assert_not_called()

    def test_timeout_fails_closed(self) -> None:
        timeout = subprocess.TimeoutExpired("fake-cargo-audit", 23)
        fake_audit = Mock(side_effect=timeout)
        self.assertEqual(
            run_audit(self.workspace, timeout_seconds=23, runner=fake_audit),
            124,
        )


if __name__ == "__main__":
    unittest.main()
