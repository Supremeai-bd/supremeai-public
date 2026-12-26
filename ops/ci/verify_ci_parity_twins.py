#!/usr/bin/env python3
"""Verify declared CI-tooling parity twins (P3 governance guard).

Checks:
1. Every twin declared in `packages/contracts/ci-parity-twins.json` exists on disk,
   compiles cleanly with `py_compile`, contains its required invariant symbols, and
   matches its declared `normalized_lf_sha256` digest.
2. When `PRIVATE_REPO_ROOT` (or sibling `../supremeai`) is available, `exact-twin`
   entries are additionally verified byte-for-byte (LF-normalized) against the
   private repository copy.
3. With `--run-tests`, executes `unittest discover` on `ops/ci/test_*.py`.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import py_compile
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST_PATH = ROOT / "packages" / "contracts" / "ci-parity-twins.json"


def normalized_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def verify_manifest(private_root: Path | None = None) -> tuple[list[str], int]:
    errors: list[str] = []
    if not MANIFEST_PATH.is_file():
        return [f"Missing manifest: {MANIFEST_PATH}"], 0

    data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    twins = data.get("twins")
    if not isinstance(twins, list) or not twins:
        return ["ci-parity-twins.json must contain a non-empty 'twins' list."], 0

    for entry in twins:
        rel = str(entry.get("path") or "").strip()
        mode = str(entry.get("mode") or "").strip()
        expected_norm = str(entry.get("normalized_lf_sha256") or "").strip()
        target = ROOT / rel
        if not rel or not target.is_file():
            errors.append(f"Missing declared CI twin: {rel}")
            continue

        try:
            py_compile.compile(str(target), doraise=True)
        except py_compile.PyCompileError as exc:
            errors.append(f"Syntax error in {rel}: {exc}")
            continue

        actual_norm = normalized_sha256(target)
        # বাংলা মন্তব্য: directional-twin এন্ট্রিতে normalized_lf_sha256 না থাকলে অযথা Digest drift দেবে না।
        if expected_norm and actual_norm != expected_norm:
            errors.append(
                f"Digest drift in {rel}: expected {expected_norm[:12]}…, got {actual_norm[:12]}…. "
                "Coordinate twin updates across both repos and update packages/contracts/ci-parity-twins.json."
            )

        text = target.read_text(encoding="utf-8")
        for sym in entry.get("required_symbols") or []:
            if sym not in text:
                errors.append(f"{rel} missing required invariant symbol: {sym!r}")

        if private_root and private_root.is_dir():
            priv_target = private_root / rel
            if not priv_target.is_file():
                errors.append(f"Private twin missing at {priv_target}")
            elif mode == "exact-twin":
                priv_norm = normalized_sha256(priv_target)
                if priv_norm != actual_norm:
                    errors.append(
                        f"Cross-repo exact-twin mismatch for {rel}: "
                        f"public={actual_norm[:12]}… vs private={priv_norm[:12]}…"
                    )

    return errors, len(twins)


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify CI parity twins manifest and digests.")
    parser.add_argument(
        "--private-root",
        default=os.environ.get("PRIVATE_REPO_ROOT", ""),
        help="Optional path to Supremeai-bd/supremeai checkout for cross-repo exact-twin check.",
    )
    parser.add_argument(
        "--run-tests",
        action="store_true",
        help="Also run unittest suite under ops/ci.",
    )
    args = parser.parse_args()

    priv = Path(args.private_root).resolve() if args.private_root else (ROOT.parent / "supremeai")
    private_root = priv if priv.is_dir() else None

    errors, twin_count = verify_manifest(private_root=private_root)
    if errors:
        for err in errors:
            print(f"[ci-twin-parity] FAIL: {err}", file=sys.stderr)
        return 1

    if args.run_tests:
        proc = subprocess.run(
            [sys.executable, "-m", "unittest", "discover", "-s", "ops/ci", "-p", "test_*.py"],
            cwd=ROOT,
        )
        if proc.returncode != 0:
            return proc.returncode

    scope = f" + cross-repo ({private_root})" if private_root else ""
    print(f"[ci-twin-parity] PASS: {twin_count} declared CI parity twins verified{scope}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
