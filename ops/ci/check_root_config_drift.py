#!/usr/bin/env python3
"""Root-config ↔ repo_sync_manifest drift gate (Refs #1044 B3, Phase 2 public-side).

বাংলা মন্তব্য: `server.ts` সহ রুটের build/app config ফাইলগুলোর সঙ্গে
`ops/ci/repo_sync_manifest.yml` (D4 SSOT) এর ঘোষণা মিলিয়ে দেখে —
- ঘোষিত `two_way.files` ফাইল ট্রি-তে আছে (হারালে sync declaration drift);
- প্রতিটি রুট config ফাইল ঠিক একটি zone-এ classified (unclassified হলে
  নীরবে never-sync হয়ে দুই repo আলাদা হয়ে যায় — সেটাই drift);
- zone exclusivity: একটি পাথ দুই action zone-এ থাকলে router-এর precedence
  লুকিয়ে ভুল সিদ্ধান্ত দেবে → বন্ধ;
- critical public_only trio (`.github/**`, `package-lock.json`,
  `knowledge-share/**`) অপরিবর্তিত থাকে।
Content parity (দুই repo-র ফাইলের ভিতরের মিল) এখানে নয় — সেটা private-side
tree-hash guard-এর কাজ; এখানকার কাজ ম্যানিফেস্ট ↔ public tree consistency.
"""

from __future__ import annotations

import argparse
import fnmatch
import subprocess
import sys
from pathlib import Path

from repo_sync_router import _is_two_way, _matches_any, _norm_rel, load_sync_manifest


def _matches_unsynced(rel_path: str, manifest: dict) -> bool:
    """Phase-2 `unsynced` zone (#2371): exists in-tree, engine NEVER syncs it.

    `src`, `src-tauri`, `e2e`, `public` এখানে থাকে — copier derived scope থেকে
    বাদ যায়; router-ও two_way না হওয়ায় এদের ignore করে (ফল একই)।
    """
    us = manifest.get("unsynced") or {}
    if not isinstance(us, dict):
        return False
    norm = _norm_rel(rel_path)
    dirs = [str(d).strip("/") for d in (us.get("dirs") or [])]
    files = {str(f).strip("/") for f in (us.get("files") or [])}
    if norm in files:
        return True
    return any(norm == d or norm.startswith(d + "/") for d in dirs)

REPO_ROOT = Path(__file__).resolve().parents[2]

# রুটের build/app/env config ফাইল — এদের অবশ্যই একটি zone-এ থাকতে হবে।
# VCS/hygiene dotfiles (.gitignore, .gitattributes, .prettierignore,
# .graphifyignore) ইচ্ছাকৃতভাবে বাদ: প্রতিটি repo নিজের hygiene নিজেই রাখে।
CONFIG_PATTERNS: tuple[str, ...] = (
    "*.config.js",
    "*.config.ts",
    "*.config.mjs",
    "*.config.cjs",
    "tsconfig*.json",
    "package*.json",
    "version.json",
    "index.html",
    "server.ts",
    "metadata.json",
    ".prettierrc.json",
    ".npmrc",
    ".nvmrc",
    "requirements-dev.lock",
    ".env.example",
)

CRITICAL_PUBLIC_ONLY: tuple[str, ...] = (".github/**", "package-lock.json", "knowledge-share/**")

ACTION_ZONES = ("two_way", "public_only", "private_only")


def tracked_root_files(repo_root: Path) -> list[str]:
    """Tracked files at the repository root (no directory component)."""
    out = subprocess.run(
        ["git", "ls-files"],
        cwd=repo_root,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return sorted(line for line in out.splitlines() if line and "/" not in line)


def zones_for(path: str, manifest: dict) -> list[str]:
    """All zones whose declaration matches `path` (no precedence applied)."""
    zones: list[str] = []
    if _matches_any(path, list(manifest.get("ignore_both") or [])):
        zones.append("ignore_both")
    if _matches_any(path, list(manifest.get("public_only") or [])):
        zones.append("public_only")
    if _matches_any(path, list(manifest.get("private_only") or [])):
        zones.append("private_only")
    if _matches_unsynced(path, manifest):
        zones.append("unsynced")
    if _is_two_way(path, manifest, repo_side="public"):
        zones.append("two_way")
    return zones


def is_config_file(name: str) -> bool:
    return any(fnmatch.fnmatch(name, pat) for pat in CONFIG_PATTERNS)


def check(manifest: dict, root_files: list[str]) -> tuple[list[str], dict[str, str]]:
    """Return (problems, effective_scope_report for root config files)."""
    problems: list[str] = []

    # 1. Zone exclusivity over declared + root-config paths.
    declared: set[str] = set()
    # `two_way`/`unsynced` = {dirs, files} dict; বাকি জোনগুলো flat list।
    for zone in ("two_way", "public_only", "private_only", "unsynced"):
        zone_val = manifest.get(zone)
        if isinstance(zone_val, dict):
            for sub_val in zone_val.values():
                declared.update(str(e) for e in (sub_val or []))
        else:
            declared.update(str(e) for e in (zone_val or []))
    candidates = sorted(declared | {f for f in root_files if is_config_file(f)})
    for path in candidates:
        zones = zones_for(path, manifest)
        action_zones = [z for z in zones if z in ACTION_ZONES]
        if len(action_zones) > 1:
            # যেকোনো দুই action zone একই পাথে ভিন্ন ফলাফল দেয় (sync / no-sync /
            # evict) — runtime-এ precedence লুকিয়ে একটি মুছে যায়।
            problems.append(
                f"zone conflict: {path} declared in multiple action zones {action_zones}"
            )
        # ignore_both/unsynced + public_only = দুটোই no-sync (redundant, harmless);
        # ignore_both/unsynced + two_way/private_only = বিপরীত intent, ভাঙা।
        lethal = [z for z in action_zones if z in ("two_way", "private_only")]
        for passive in ("ignore_both", "unsynced"):
            if passive in zones and lethal:
                problems.append(
                    f"zone conflict: {path} is {passive} AND {lethal} — "
                    f"{passive} wins at runtime, declaration is contradictory"
                )

    # 2. Declared two_way root files must exist in the public tree.
    tw_files = [str(f) for f in ((manifest.get("two_way") or {}).get("files") or [])]
    root_set = set(root_files)
    for entry in tw_files:
        if "/" in entry:
            continue  # directories are covered by tree presence elsewhere
        if entry not in root_set:
            problems.append(
                f"declared two_way file missing from tree: {entry} "
                "(manifest↔tree drift — sync would silently no-op)"
            )

    # 3. Critical public_only trio must stay public_only and never two_way/evict.
    for crit in CRITICAL_PUBLIC_ONLY:
        zones = zones_for(crit, manifest)
        if "public_only" not in zones:
            problems.append(f"critical public_only entry missing: {crit}")
        for bad in ("two_way", "private_only", "unsynced"):
            if bad in zones:
                problems.append(f"critical entry {crit} leaked into {bad} zone")

    # 4. Every root config file must be classified (exactly one effective zone).
    report: dict[str, str] = {}
    for name in root_files:
        if not is_config_file(name):
            continue
        zones = zones_for(name, manifest)
        action = [z for z in zones if z in ACTION_ZONES]
        if not zones:
            problems.append(
                f"unclassified root config: {name} — declare it in "
                "ops/ci/repo_sync_manifest.yml (two_way / public_only / "
                "private_only / ignore_both / unsynced) so sync intent is explicit"
            )
            report[name] = "UNCLASSIFIED"
        elif len(action) > 1 or (
            any(z in ("ignore_both", "unsynced") for z in zones)
            and any(z in ("two_way", "private_only") for z in action)
        ):
            report[name] = "CONFLICT"
        else:
            report[name] = zones[0]

    return problems, report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=REPO_ROOT)
    parser.add_argument("--manifest", type=Path, default=None)
    parser.add_argument("--quiet", action="store_true", help="only print problems")
    args = parser.parse_args(argv)

    from repo_sync_router import DEFAULT_MANIFEST

    manifest = load_sync_manifest(args.manifest or DEFAULT_MANIFEST)
    root_files = tracked_root_files(args.repo_root)
    problems, report = check(manifest, root_files)

    if not args.quiet:
        print("[root-config-drift] effective scope (root configs):")
        for name, zone in sorted(report.items()):
            print(f"  {zone:<14} {name}")

    if problems:
        for p in problems:
            print(f"::error title=root-config drift::{p}", file=sys.stderr)
        print(f"[root-config-drift] FAIL — {len(problems)} problem(s).", file=sys.stderr)
        return 1
    print(f"[root-config-drift] PASS — {len(report)} root configs classified, no drift.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
