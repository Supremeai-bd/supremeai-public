#!/usr/bin/env python3
"""Allowlisted deterministic generator/native-lock/Prettier upkeep (#1009 B2/B5)."""
from __future__ import annotations
import argparse, hashlib, json, os, subprocess, sys
from pathlib import Path, PurePosixPath
from typing import Callable

Runner = Callable[[list[str], Path], None]
VERSION_OUTPUTS = frozenset({
    "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock.snapshot.json",
    "packages/vscode-extension/package.json", "version.json", "public/version.json",
    *(f"packages/vscode-extension/src/contracts/{n}.json" for n in ("models", "roles", "themes", "sync-protocol")),
})
CONTRACT_OUTPUTS = frozenset({"src/generated/studioContracts.ts", "src/contracts.ts"})
GENERATED_OUTPUTS = VERSION_OUTPUTS | CONTRACT_OUTPUTS
VERSION_TRIGGERS = VERSION_OUTPUTS | frozenset({
    "package.json", "packages/contracts/models.json", "packages/contracts/roles.json",
    "packages/contracts/themes.json", "packages/contracts/sync-protocol.json",
})
CONTRACT_TRIGGERS = frozenset({"packages/contracts/studio-runtime-spec.json"}) | CONTRACT_OUTPUTS
# বাংলা মন্তব্য (#1453): src-tauri/ যোগ — versions-জেনারেটর এই ট্রি-তেই লেখে
# (tauri.conf.json), আর Code Quality gate ওখানে prettier চালায়; অনুমোদন-তালিকায় না-থাকায়
# bot নিজের generated output ফরম্যাট করত না → প্রতি পুশে format-tug-of-war লুপ।
FORMAT_ROOTS = ("src/", "src-tauri/", "scripts/", "packages/", "e2e/", "examples/", "public/")
FORMAT_FILES = frozenset({"package.json", "server.ts", "vite.config.ts", "vitest.config.ts"})
SUFFIXES = frozenset({".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".css", ".html", ".md"})
TOOLING_DIRS = (".github/", ".githooks/", "supabase/", "functions/", "deploy/", "config/")
TOOLING_FILES = frozenset({"package-lock.json", "scripts/sync-versions.mjs", "scripts/generate-contracts.mjs"})


def normalize_paths(paths: list[str]) -> list[str]:
    out = set()
    for raw in paths:
        value = raw.strip().replace("\\", "/").removeprefix("./")
        p = PurePosixPath(value)
        if not value or p.is_absolute() or ".." in p.parts or ".git" in p.parts:
            raise ValueError(f"Unsafe path: {raw!r}")
        out.add(p.as_posix())
    return sorted(out)


def formattable(path: str) -> bool:
    return (PurePosixPath(path).suffix.lower() in SUFFIXES and path not in TOOLING_FILES
            and not path.startswith(TOOLING_DIRS) and (path in FORMAT_FILES or path.startswith(FORMAT_ROOTS)))


TRUSTED_SYNC_ROOTS = ("src/", "src-tauri/", "packages/", "e2e/", "examples/", "public/", "docs/")


def trusted_sync_paths(paths: list[str]) -> bool:
    """PR-token lane never trusts scripts, tooling, hooks/config or dependency locks."""
    return bool(paths) and all(
        p != "package.json"
        and p not in TOOLING_FILES
        and not p.startswith("scripts/")
        and not p.startswith(TOOLING_DIRS)
        and (
            formattable(p)
            or p in GENERATED_OUTPUTS
            or p == "src-tauri/Cargo.toml"
            or p.startswith(TRUSTED_SYNC_ROOTS)
        )
        for p in paths
    )


def unsafe_hook(path: str) -> bool:
    name = PurePosixPath(path).name
    return (path in TOOLING_FILES | {"package.json", "tsconfig.json"} or path.startswith("node_modules/")
            or name.startswith(".prettierrc") or name.startswith("prettier.config."))


def generator_plan(changed: list[str], all_generators: bool = False) -> list[str]:
    touched = set(changed)
    version = all_generators or bool(touched & VERSION_TRIGGERS)
    return (["versions"] if version else []) + (["contracts"] if all_generators or touched & CONTRACT_TRIGGERS else []) + (["native-lock"] if version else [])


def _run(command: list[str], cwd: Path) -> None:
    # Child generators (node scripts, prettier, tsc) log progress to stdout.
    # Callers redirect this script's stdout to a JSON file (B5 upkeep), so
    # child stdout must never land there: route it to stderr (Actions log).
    subprocess.run(command, cwd=cwd, check=True, stdout=sys.stderr)


def _git(root: Path, *args: str) -> list[str]:
    return [p.decode() for p in subprocess.check_output(["git", *args], cwd=root).split(b"\0") if p]


def worktree_changes(root: Path) -> list[str]:
    return normalize_paths(_git(root, "diff", "--name-only", "-z", "HEAD") + _git(root, "ls-files", "--others", "--exclude-standard", "-z"))


def _prettier(root: Path, override: str) -> str:
    path = Path(override) if override else root / "node_modules/.bin/prettier"
    if not path.is_file() or (override and not os.access(path, os.X_OK)):
        raise RuntimeError(f"Prettier unavailable ({path}); run clean npm ci first")
    return str(path.resolve())


def autofix(root: Path, changed: list[str], *, apply: bool = True, all_generators: bool = False,
            allow_dirty: bool = False, prettier: str = "", generic_target: bool = False,
            runner: Runner = _run) -> dict[str, object]:
    root = root.resolve()
    initial = worktree_changes(root)
    if initial and not allow_dirty:
        raise RuntimeError("Autofix requires a clean worktree: " + ", ".join(initial[:8]))
    selected = normalize_paths(changed or (initial if allow_dirty else []))
    if not selected and not all_generators:
        return {"status": "noop", "changed": [], "plan": []}
    if apply and not all_generators and (any(map(unsafe_hook, selected)) or not (allow_dirty or trusted_sync_paths(selected))):
        raise RuntimeError("Changed paths outside trusted sync/autofix allowlist or modify executed hooks")
    public = (root / "scripts/verify-cross-repo-contracts.mjs").is_file() and not generic_target
    plan = [] if generic_target else generator_plan(selected, all_generators)
    fmt = sorted(p for p in selected if formattable(p) and (root / p).is_file())
    pretty = _prettier(root, prettier) if fmt or public else ""
    if apply:
        for name, script in (("versions", "sync-versions.mjs"), ("contracts", "generate-contracts.mjs")):
            if name in plan:
                runner(["node", f"scripts/{script}"], root)
        if "native-lock" in plan:
            runner(["node", "scripts/sync-versions.mjs", "--native-lock-only"], root)
        fmt = sorted(p for p in set(fmt) | GENERATED_OUTPUTS if formattable(p) and (root / p).is_file())
        if fmt:
            runner([pretty, "--write", *fmt], root)
        escaped = sorted(set(worktree_changes(root)) - set(initial) - set(fmt) - (GENERATED_OUTPUTS if not generic_target else set()))
        if escaped:
            raise RuntimeError("Generator/autofix escaped path allowlist: " + ", ".join(escaped))
    elif fmt:
        runner([pretty, "--check", *fmt], root)
    for rel in worktree_changes(root) or selected:
        if rel.endswith(".json") and (root / rel).is_file():
            try:
                json.loads((root / rel).read_text(encoding="utf-8"))
            except (OSError, ValueError) as exc:
                raise RuntimeError(f"Invalid JSON before sync push: {rel}: {exc}") from exc
    runner(["git", "diff", "--check", "HEAD"], root)
    if public:
        for command in (["node", "scripts/sync-versions.mjs", "--check"], ["node", "scripts/generate-contracts.mjs", "--check"],
                        ["node", "scripts/verify-cross-repo-contracts.mjs"]):
            runner(command, root)
        tsc = root / "node_modules/.bin/tsc"
        if not tsc.is_file():
            raise RuntimeError("TypeScript compiler missing after clean dependency install")
        runner([str(tsc), "-p", "tsconfig.json", "--noEmit"], root)
        if apply and fmt:
            runner([pretty, "--check", *fmt], root)
    final = worktree_changes(root)
    digest = hashlib.sha256()
    for rel in final:
        path = root / rel
        payload = path.read_bytes() if path.exists() else b"<deleted>"
        digest.update(rel.encode() + b"\0" + hashlib.sha256(payload).digest())
    return {"status": "changed" if final else "clean", "mode": "public-contract" if public else "generic-sync-target",
            "plan": plan, "changed": final, "content": digest.hexdigest()}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--root", type=Path, default=Path.cwd())
    ap.add_argument("--files", nargs="*", default=[])
    for flag, help_text in (("--all", "all trusted-main generators"), ("--check", "read-only verification"),
                            ("--allow-dirty", "pre-modified patch target"), ("--generic-target", "non-Public target")):
        ap.add_argument(flag, action="store_true", help=help_text)
    ap.add_argument("--prettier", default=os.environ.get("PRETTIER_BIN", ""))
    args = ap.parse_args(argv)
    try:
        result = autofix(args.root, args.files, apply=not args.check, all_generators=args.all,
                         allow_dirty=args.allow_dirty, prettier=args.prettier, generic_target=args.generic_target)
    except (RuntimeError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"::error::generated autofix blocked: {exc}", file=sys.stderr)
        # stdout contract: always exactly one JSON object (even on failure),
        # so redirecting callers never parse an empty/garbled /tmp/upkeep.json.
        print(json.dumps({"status": "error", "error": str(exc)}, ensure_ascii=False))
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
