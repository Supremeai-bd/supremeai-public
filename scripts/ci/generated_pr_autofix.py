#!/usr/bin/env python3
"""Deterministic, path-allowlisted generated/sync upkeep (Public #1009 B2 + B5).

কোনো arbitrary lint-fix নয়: শুধু known generators, native lock materialization এবং
changed allowlisted text files-এর Prettier। Generator যদি allowlist-এর বাইরে নতুন diff
দেয় তাহলে fail-closed। Public checkout-এ contract + version + TypeScript fast gate বাধ্যতামূলক।
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path, PurePosixPath
from typing import Callable

Runner = Callable[[list[str], Path], None]

VERSION_OUTPUTS = frozenset({
    "src-tauri/tauri.conf.json",
    "src-tauri/Cargo.toml",
    "src-tauri/Cargo.lock.snapshot.json",
    "packages/vscode-extension/package.json",
    "version.json",
    "public/version.json",
    *(f"packages/vscode-extension/src/contracts/{name}" for name in
      ("models.json", "roles.json", "themes.json", "sync-protocol.json")),
})
CONTRACT_OUTPUTS = frozenset({"src/generated/studioContracts.ts", "src/contracts.ts"})
GENERATED_OUTPUTS = VERSION_OUTPUTS | CONTRACT_OUTPUTS
VERSION_TRIGGERS = frozenset({
    "package.json", "version.json", "src-tauri/Cargo.toml",
    "src-tauri/Cargo.lock.snapshot.json",
    "packages/contracts/models.json", "packages/contracts/roles.json",
    "packages/contracts/themes.json", "packages/contracts/sync-protocol.json",
}) | VERSION_OUTPUTS
CONTRACT_TRIGGERS = frozenset({"packages/contracts/studio-runtime-spec.json"}) | CONTRACT_OUTPUTS
FORMAT_ROOTS = ("src/", "scripts/", "packages/", "e2e/", "examples/", "public/")
FORMAT_ROOT_FILES = frozenset({"package.json", "server.ts", "vite.config.ts", "vitest.config.ts"})
FORMAT_SUFFIXES = frozenset({".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css", ".html", ".md"})
TOOLING_PREFIXES = (".github/", ".githooks/", "supabase/", "functions/", "deploy/", "config/")
TOOLING_FILES = frozenset({"package-lock.json", "scripts/sync-versions.mjs", "scripts/generate-contracts.mjs"})


def normalize_paths(paths: list[str]) -> list[str]:
    out: set[str] = set()
    for raw in paths:
        value = raw.strip().replace("\\", "/").removeprefix("./")
        p = PurePosixPath(value)
        if not value or p.is_absolute() or ".." in p.parts or ".git" in p.parts:
            raise ValueError(f"Unsafe path: {raw!r}")
        out.add(p.as_posix())
    return sorted(out)


def formattable(path: str) -> bool:
    p = PurePosixPath(path)
    if p.suffix.lower() not in FORMAT_SUFFIXES or path in TOOLING_FILES:
        return False
    if path.startswith(TOOLING_PREFIXES):
        return False
    return path in FORMAT_ROOT_FILES or path.startswith(FORMAT_ROOTS)


def trusted_sync_paths(paths: list[str]) -> bool:
    """PR-token auto-fix lane: tooling/workflow/dependency lock বদলালে untrusted।"""
    return bool(paths) and all(formattable(p) or p in GENERATED_OUTPUTS or p.endswith(".toml") and p == "src-tauri/Cargo.toml"
                               for p in paths)


def generator_plan(changed: list[str], all_generators: bool = False) -> list[str]:
    plan: list[str] = []
    touched = set(changed)
    if all_generators or touched & VERSION_TRIGGERS:
        plan.append("versions")
    if all_generators or touched & CONTRACT_TRIGGERS:
        plan.append("contracts")
    # বাংলা: native lock materialization fast preflight; dependency capture/network resolve নয়।
    if all_generators or touched & VERSION_TRIGGERS:
        plan.append("native-lock")
    return plan


def _run(commands: list[str], cwd: Path) -> None:
    subprocess.run(commands, cwd=cwd, check=True)


def _git_lines(root: Path, *args: str) -> list[str]:
    raw = subprocess.check_output(["git", *args], cwd=root)
    return [p.decode() for p in raw.split(b"\0") if p]


def worktree_changes(root: Path) -> list[str]:
    tracked = _git_lines(root, "diff", "--name-only", "-z", "HEAD")
    untracked = _git_lines(root, "ls-files", "--others", "--exclude-standard", "-z")
    return normalize_paths(tracked + untracked)


def _prettier_bin(root: Path, override: str = "") -> str:
    if override:
        p = Path(override)
        if not p.is_file() or not os.access(p, os.X_OK):
            raise RuntimeError(f"Prettier binary unavailable: {override}")
        return str(p.resolve())
    candidate = root / "node_modules" / ".bin" / "prettier"
    if not candidate.is_file():
        raise RuntimeError("node_modules/.bin/prettier missing; run clean npm ci first")
    return str(candidate)


def _check_json_files(root: Path, paths: list[str]) -> None:
    for rel in paths:
        if rel.endswith(".json") and (root / rel).is_file():
            try:
                json.loads((root / rel).read_text(encoding="utf-8"))
            except (OSError, ValueError) as exc:
                raise RuntimeError(f"Invalid JSON before sync push: {rel}: {exc}") from exc


def autofix(
    root: Path,
    changed: list[str],
    *,
    apply: bool = True,
    all_generators: bool = False,
    allow_dirty: bool = False,
    prettier: str = "",
    generic_target: bool = False,
    runner: Runner = _run,
) -> dict[str, object]:
    """Apply/check deterministic upkeep and return a content-addressed receipt payload."""
    root = root.resolve()
    initial = worktree_changes(root)
    if initial and not allow_dirty:
        raise RuntimeError("Autofix requires a clean worktree: " + ", ".join(initial[:8]))
    selected = normalize_paths(changed or (initial if allow_dirty else []))
    if not selected and not all_generators:
        return {"status": "noop", "changed": [], "plan": []}
    if apply and not all_generators and not trusted_sync_paths(selected) and not allow_dirty:
        raise RuntimeError("Changed paths outside trusted sync/autofix allowlist")
    public_contract = (root / "scripts/verify-cross-repo-contracts.mjs").is_file() and not generic_target
    plan = [] if generic_target else generator_plan(selected, all_generators)
    fmt = sorted({p for p in selected if formattable(p) and (root / p).is_file()})
    prettier_bin = _prettier_bin(root, prettier) if fmt or public_contract else ""

    if apply:
        if not generic_target:
            if "versions" in plan:
                runner(["node", "scripts/sync-versions.mjs"], root)
            if "contracts" in plan:
                runner(["node", "scripts/generate-contracts.mjs"], root)
            if "native-lock" in plan:
                runner(["node", "scripts/sync-versions.mjs", "--native-lock-only"], root)
        # Generated .ts/.json-ও একই Prettier SSOT দিয়ে canonical হয়।
        fmt = sorted({p for p in set(fmt) | GENERATED_OUTPUTS if formattable(p) and (root / p).is_file()})
        if fmt:
            runner([prettier_bin, "--write", *fmt], root)
        after = worktree_changes(root)
        new_paths = set(after) - set(initial)
        allowed_new = set(fmt) | (GENERATED_OUTPUTS if not generic_target else set())
        escaped = sorted(new_paths - allowed_new)
        if escaped:
            raise RuntimeError("Generator/autofix escaped path allowlist: " + ", ".join(escaped))
    else:
        after = initial
        if fmt:
            runner([prettier_bin, "--check", *fmt], root)

    _check_json_files(root, worktree_changes(root) or selected)
    runner(["git", "diff", "--check", "HEAD"], root)
    if public_contract:
        # বাংলা: generated output যাই পরিবর্তিত হোক fast verification পুরো contract-এ চলে।
        runner(["node", "scripts/sync-versions.mjs", "--check"], root)
        runner(["node", "scripts/generate-contracts.mjs", "--check"], root)
        runner(["node", "scripts/verify-cross-repo-contracts.mjs"], root)
        tsc = root / "node_modules" / ".bin" / "tsc"
        if not tsc.is_file():
            raise RuntimeError("TypeScript compiler missing after clean dependency install")
        runner([str(tsc), "-p", "tsconfig.json", "--noEmit"], root)
        if apply and fmt:
            runner([prettier_bin, "--check", *fmt], root)

    final = worktree_changes(root)
    digest = hashlib.sha256()
    for rel in final:
        path = root / rel
        payload = b"<deleted>" if not path.exists() else path.read_bytes()
        digest.update(rel.encode() + b"\0" + hashlib.sha256(payload).digest())
    return {
        "status": "changed" if final else "clean",
        "mode": "public-contract" if public_contract else "generic-sync-target",
        "plan": plan,
        "changed": final,
        "content": digest.hexdigest(),
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--root", type=Path, default=Path.cwd())
    ap.add_argument("--files", nargs="*", default=[])
    ap.add_argument("--all", action="store_true", help="Run all allowlisted generators on trusted main")
    ap.add_argument("--check", action="store_true", help="Read-only drift/contract verification")
    ap.add_argument("--allow-dirty", action="store_true", help="Patch-applier mode: patch targets are already modified")
    ap.add_argument("--generic-target", action="store_true", help="Non-Public patch target: Prettier + JSON + whitespace only")
    ap.add_argument("--prettier", default=os.environ.get("PRETTIER_BIN", ""))
    args = ap.parse_args(argv)
    try:
        result = autofix(
            args.root, args.files, apply=not args.check, all_generators=args.all,
            allow_dirty=args.allow_dirty, prettier=args.prettier, generic_target=args.generic_target,
        )
    except (RuntimeError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"::error::generated autofix blocked: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
