#!/usr/bin/env python3
"""Run a bounded RustSec audit against the materialized Tauri lockfile.

The workflow installs a version-pinned, SHA-256-verified cargo-audit binary. This
wrapper passes the explicit lockfile path and runs from a fresh directory with a
fresh CARGO_HOME, so Cargo cannot generate a lockfile or read project/user config.

Advisory exceptions are intentionally empty by default. Any exception must be a
single RUSTSEC ID with a rationale, tracking reference, owner, and <=90-day expiry.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from datetime import date, timedelta
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from typing import Any, Callable, Sequence

DEFAULT_TIMEOUT_SECONDS = 240
MAX_TIMEOUT_SECONDS = 600
MAX_EXCEPTION_DAYS = 90

_ADVISORY_ID_RE = re.compile(r"RUSTSEC-\d{4}-\d{4}\Z")
_OWNER_RE = re.compile(r"[A-Za-z0-9-]{1,39}\Z")
_TRACKING_RE = re.compile(
    r"(?:#[1-9]\d*|https://github\.com/[A-Za-z0-9_.-]+/"
    r"[A-Za-z0-9_.-]+/(?:issues|pull)/[1-9]\d*)\Z"
)


@dataclass(frozen=True)
class AdvisoryException:
    """One narrowly scoped, time-limited RustSec advisory exception."""

    advisory_id: str
    reason: str
    tracking: str
    owner: str
    expires_on: str


# Keep empty unless a maintainer-approved, time-limited exception is necessary.
RUSTSEC_ADVISORY_EXCEPTIONS: tuple[AdvisoryException, ...] = ()


class ScanConfigurationError(ValueError):
    """The scan cannot safely run with the supplied paths or exception policy."""


def validate_exceptions(
    exceptions: Sequence[AdvisoryException], *, today: date | None = None
) -> tuple[str, ...]:
    """Validate explicit exceptions and return exact advisory IDs in scan order."""
    current_day = today or date.today()
    seen: set[str] = set()
    advisory_ids: list[str] = []
    for exception in exceptions:
        if not _ADVISORY_ID_RE.fullmatch(exception.advisory_id):
            raise ScanConfigurationError(
                f"Invalid RustSec advisory ID: {exception.advisory_id!r}"
            )
        if exception.advisory_id in seen:
            raise ScanConfigurationError(
                f"Duplicate RustSec advisory exception: {exception.advisory_id}"
            )
        if len(exception.reason.strip()) < 12:
            raise ScanConfigurationError(
                f"Exception {exception.advisory_id} needs a specific rationale"
            )
        if not _TRACKING_RE.fullmatch(exception.tracking.strip()):
            raise ScanConfigurationError(
                f"Exception {exception.advisory_id} needs a GitHub issue/PR reference"
            )
        if not _OWNER_RE.fullmatch(exception.owner):
            raise ScanConfigurationError(
                f"Exception {exception.advisory_id} needs a maintainer owner"
            )
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", exception.expires_on):
            raise ScanConfigurationError(
                f"Exception {exception.advisory_id} expiry must be YYYY-MM-DD"
            )
        try:
            expiry = date.fromisoformat(exception.expires_on)
        except ValueError as error:
            raise ScanConfigurationError(
                f"Exception {exception.advisory_id} expiry must be YYYY-MM-DD"
            ) from error
        if expiry <= current_day:
            raise ScanConfigurationError(
                f"Exception {exception.advisory_id} expired on {expiry.isoformat()}"
            )
        if expiry - current_day > timedelta(days=MAX_EXCEPTION_DAYS):
            raise ScanConfigurationError(
                f"Exception {exception.advisory_id} may not exceed "
                f"{MAX_EXCEPTION_DAYS} days"
            )
        seen.add(exception.advisory_id)
        advisory_ids.append(exception.advisory_id)
    return tuple(advisory_ids)


def build_audit_command(
    executable: str | Path, lockfile: Path, advisory_ids: Sequence[str]
) -> list[str]:
    """Build an argv-only command; never invoke a shell or Cargo project build."""
    command = [
        str(executable),
        "audit",
        "--color",
        "never",
        "--file",
        str(lockfile),
    ]
    for advisory_id in advisory_ids:
        command.extend(("--ignore", advisory_id))
    return command


def run_audit(
    workspace: str | Path,
    *,
    cargo_audit: str | Path = "cargo-audit",
    timeout_seconds: int = DEFAULT_TIMEOUT_SECONDS,
    exceptions: Sequence[AdvisoryException] = RUSTSEC_ADVISORY_EXCEPTIONS,
    runner: Callable[..., Any] | None = None,
) -> int:
    """Audit only the verified lockfile; preserve tool failure and timeout status."""
    root = Path(workspace).resolve()
    manifest = root / "src-tauri" / "Cargo.toml"
    lockfile = root / "src-tauri" / "Cargo.lock"
    for label, path in (("manifest", manifest), ("lockfile", lockfile)):
        if path.is_symlink() or not path.is_file():
            print(
                f"Rust dependency audit requires a regular {label} at {path}; "
                "materialize the tracked lock snapshot with `npm run native:lock`.",
                file=sys.stderr,
            )
            return 2

    if timeout_seconds < 1 or timeout_seconds > MAX_TIMEOUT_SECONDS:
        print(
            f"Audit timeout must be between 1 and {MAX_TIMEOUT_SECONDS} seconds.",
            file=sys.stderr,
        )
        return 2
    if not str(cargo_audit).strip():
        print("cargo-audit executable path is empty.", file=sys.stderr)
        return 2

    try:
        advisory_ids = validate_exceptions(exceptions)
    except ScanConfigurationError as error:
        print(f"Invalid RustSec exception policy: {error}", file=sys.stderr)
        return 2

    command = build_audit_command(cargo_audit, lockfile.resolve(), advisory_ids)
    execute = runner or subprocess.run
    try:
        # Do not run Cargo in the checkout or inherit cargo/audit config from it.
        with tempfile.TemporaryDirectory(prefix="rustsec-audit-") as scratch_path:
            scratch = Path(scratch_path)
            isolated_home = scratch / "home"
            isolated_cargo_home = scratch / "cargo-home"
            isolated_home.mkdir()
            isolated_cargo_home.mkdir()
            environment = os.environ.copy()
            environment.update(
                {
                    "HOME": str(isolated_home),
                    "CARGO_HOME": str(isolated_cargo_home),
                    "CARGO_TERM_COLOR": "never",
                }
            )
            print(
                f"Running cargo-audit against {lockfile} "
                f"(timeout {timeout_seconds}s).",
                flush=True,
            )
            result = execute(
                command,
                cwd=str(scratch),
                env=environment,
                stdin=subprocess.DEVNULL,
                timeout=timeout_seconds,
                check=False,
            )
            return int(result.returncode)
    except subprocess.TimeoutExpired:
        print(
            f"Rust dependency audit timed out after {timeout_seconds} seconds.",
            file=sys.stderr,
        )
        return 124
    except FileNotFoundError:
        print(
            f"cargo-audit executable not found: {cargo_audit}",
            file=sys.stderr,
        )
        return 127
    except PermissionError as error:
        print(f"cargo-audit is not executable: {error}", file=sys.stderr)
        return 126
    except OSError as error:
        print(f"Unable to start cargo-audit: {error}", file=sys.stderr)
        return 126


def _parser() -> argparse.ArgumentParser:
    repository_root = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--workspace",
        type=Path,
        default=repository_root,
        help="repository checkout containing src-tauri/Cargo.lock",
    )
    parser.add_argument(
        "--cargo-audit",
        default="cargo-audit",
        help="path to the pinned cargo-audit executable",
    )
    parser.add_argument(
        "--timeout-seconds",
        type=int,
        default=DEFAULT_TIMEOUT_SECONDS,
        help=f"audit timeout (1-{MAX_TIMEOUT_SECONDS} seconds; default: 240)",
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    arguments = _parser().parse_args(argv)
    return run_audit(
        arguments.workspace,
        cargo_audit=arguments.cargo_audit,
        timeout_seconds=arguments.timeout_seconds,
    )


if __name__ == "__main__":
    raise SystemExit(main())
