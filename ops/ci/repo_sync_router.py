#!/usr/bin/env python3
"""Diff-gated 4-zone repo sync router (SSOT: ops/ci/repo_sync_manifest.yml).

বাংলা মন্তব্য (#2555): প্রতি পুশে অন্ধভাবে পুরো সিঙ্ক না চালিয়ে `git diff`-এর
পরিবর্তিত ফাইল দেখে সিদ্ধান্ত নেয়:
- যেকোনো রিপোতে `two_way` পাথে diff হলে → 2-way sync ট্রিগার।
- `supremeai-public`-এ `private_only` পাথে diff হলে → 1-way sync (public → private)
  এবং তারপর `supremeai-public` থেকে রিমুভ (eviction)।
- `public_only` বা `ignore_both` (বা প্রাইভেটে শুধু `private_only`) → no-op।
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

try:
    import yaml  # type: ignore[import-untyped]
except ModuleNotFoundError:  # pragma: no cover - bare ubuntu-latest runner fallback
    yaml = None

DEFAULT_MANIFEST = Path(__file__).resolve().with_name("repo_sync_manifest.yml")


@dataclass(frozen=True)
class DiffSyncPlan:
    repo_side: str  # "private" | "public"
    trigger_two_way: bool
    trigger_one_way_evict: bool
    two_way_paths: tuple[str, ...] = field(default_factory=tuple)
    evict_to_private_paths: tuple[str, ...] = field(default_factory=tuple)
    ignored_paths: tuple[str, ...] = field(default_factory=tuple)

    @property
    def should_run(self) -> bool:
        return self.trigger_two_way or self.trigger_one_way_evict


def _parse_simple_manifest_fallback(text: str) -> dict[str, Any]:
    """Stdlib-only fallback parser for repo_sync_manifest.yml on bare CI runners.

    বাংলা মন্তব্য (#1044 B4/B3): পুরনো ভার্শন শুধু `two_way`-এর nested
    `dirs:`/`files:` পড়ত — Phase-2 নতুন `unsynced` zone (nested একই গঠন)
    flat list-এ ভেঙে যেত (headers হারিয়ে)। এখন যেকোনো top-level zone-এর
    subsection (`dirs`/`files`/…) ও scalar child ঠিকমতো parse হয়; যে zone-এ
    সরাসরি `- item` আছে সেটা আগের মতোই list থাকে।
    """
    data: dict[str, Any] = {}
    section: str | None = None
    subsection: str | None = None
    for raw_line in text.splitlines():
        stripped = raw_line.split("#", 1)[0].rstrip()
        if not stripped.strip():
            continue
        indent = len(stripped) - len(stripped.lstrip(" "))
        line = stripped.strip()
        if indent == 0 and ":" in line:
            key, val = line.split(":", 1)
            key, val = key.strip(), val.strip().strip('"').strip("'")
            subsection = None
            if val:
                data[key] = val
                section = None
            else:
                data[key] = None  # shape decided by children below
                section = key
        elif section and indent >= 2:
            if line.endswith(":") and not line.startswith("- "):
                # subsection header (`dirs:` / `files:` / …)
                if not isinstance(data.get(section), dict):
                    data[section] = {}
                subsection = line[:-1].strip()
                data[section][subsection] = []
            elif line.startswith("- "):
                item = line[2:].strip().strip('"').strip("'")
                parent = data.get(section)
                if isinstance(parent, dict) and subsection:
                    parent[subsection].append(item)
                elif isinstance(parent, list):
                    parent.append(item)
                elif parent is None:
                    data[section] = [item]
            elif ":" in line:
                # scalar child (`skip_tag: "[skip-mirror-sync]"`)
                ckey, cval = line.split(":", 1)
                ckey = ckey.strip()
                cval = cval.strip().strip('"').strip("'")
                if not isinstance(data.get(section), dict):
                    data[section] = {}
                data[section][ckey] = cval
                subsection = None
    # no-value sections that never received children → empty list (legacy shape)
    for key, val in list(data.items()):
        if val is None:
            data[key] = []
    return data


def load_sync_manifest(path: Path = DEFAULT_MANIFEST) -> dict[str, Any]:
    text = path.read_text(encoding="utf-8")
    data = yaml.safe_load(text) if yaml is not None else _parse_simple_manifest_fallback(text)
    if not isinstance(data, dict) or data.get("schema") != "repo-sync-manifest/1":
        raise ValueError(f"Invalid repo sync manifest at {path}")
    return data


def _norm_rel(value: str) -> str:
    """Normalize a repo-relative path without eating leading dots.

    বাংলা মন্তব্য (#1044 B3): পুরনো `.lstrip("./")` ভুল `.prettierrc.json`-এর
    মতো dotfile-এর leading dot-ও ছুড়ে দিত (`.prettierrc.json` →
    `prettierrc.json`) — ফলে two_way সদস্যতা মিল না খেয়ে file-টি নীরবে
    never-sync হয়ে যেত (manifest↔tree drift)। শুধু `./` prefix কাটা হয়।
    """
    norm = value.replace("\\", "/").strip()
    while norm.startswith("./"):
        norm = norm[2:]
    return norm.strip("/")


def _matches_any(rel_path: str, patterns: list[str]) -> bool:
    norm = _norm_rel(rel_path)
    for pat in patterns:
        p = _norm_rel(pat)
        if p.endswith("/**"):
            prefix = p[:-3]
            if norm == prefix or norm.startswith(prefix + "/"):
                return True
        if p.startswith("**/") and p.endswith("/**"):
            segment = p[3:-3]
            if f"/{segment}/" in f"/{norm}/":
                return True
        if fnmatch.fnmatch(norm, p):
            return True
    return False


def _is_two_way(rel_path: str, manifest: dict[str, Any], repo_side: str) -> bool:
    norm = _norm_rel(rel_path)
    mirror_root = str(manifest.get("private_mirror_root") or "public-mirror").strip("/")
    if repo_side == "private":
        if not norm.startswith(mirror_root + "/"):
            return False
        inner = norm[len(mirror_root) + 1 :]
    else:
        inner = norm

    tw = manifest.get("two_way") or {}
    dirs = [str(d).strip("/") for d in (tw.get("dirs") or [])]
    files = {str(f).strip("/") for f in (tw.get("files") or [])}
    if inner in files:
        return True
    return any(inner == d or inner.startswith(d + "/") for d in dirs)


def plan_diff_sync(
    changed_files: list[str],
    *,
    repo_side: str,
    manifest: dict[str, Any] | None = None,
) -> DiffSyncPlan:
    """Classify changed files from `git diff --name-only` into sync actions."""
    if repo_side not in {"private", "public"}:
        raise ValueError(f"repo_side must be 'private' or 'public', got {repo_side!r}")
    cfg = manifest if manifest is not None else load_sync_manifest()
    ignore_both = list(cfg.get("ignore_both") or [])
    public_only = list(cfg.get("public_only") or [])
    private_only = list(cfg.get("private_only") or [])

    two_way_hits: list[str] = []
    evict_hits: list[str] = []
    ignored_hits: list[str] = []

    for raw in changed_files:
        path = _norm_rel(raw)
        if not path:
            continue
        if _matches_any(path, ignore_both):
            ignored_hits.append(path)
            continue
        if repo_side == "public" and _matches_any(path, public_only):
            ignored_hits.append(path)
            continue
        if repo_side == "public" and _matches_any(path, private_only):
            evict_hits.append(path)
            continue
        if _is_two_way(path, cfg, repo_side):
            two_way_hits.append(path)
        else:
            ignored_hits.append(path)

    return DiffSyncPlan(
        repo_side=repo_side,
        trigger_two_way=bool(two_way_hits),
        trigger_one_way_evict=bool(evict_hits),
        two_way_paths=tuple(sorted(set(two_way_hits))),
        evict_to_private_paths=tuple(sorted(set(evict_hits))),
        ignored_paths=tuple(sorted(set(ignored_hits))),
    )


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for CI workflows (`_ci-mirror-sync.yml`)."""
    parser = argparse.ArgumentParser(description="Diff-gated 4-zone repo sync router")
    parser.add_argument("--repo-side", choices=("private", "public"), required=True)
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST)
    parser.add_argument("--github-output", type=Path, default=None)
    parser.add_argument("--files", nargs="*", default=None, help="Changed file paths (or read from stdin)")
    args = parser.parse_args(argv)

    changed = list(args.files) if args.files is not None else [line.strip() for line in sys.stdin if line.strip()]
    plan = plan_diff_sync(changed, repo_side=args.repo_side, manifest=load_sync_manifest(args.manifest))

    direction = ""
    if args.repo_side == "private" and plan.trigger_two_way:
        direction = "push"
    elif args.repo_side == "public" and plan.should_run:
        direction = "pull"

    if args.github_output is not None:
        with open(args.github_output, "a", encoding="utf-8") as out:
            out.write(f"direction={direction}\n")
            out.write(f"trigger_two_way={str(plan.trigger_two_way).lower()}\n")
            out.write(f"trigger_one_way_evict={str(plan.trigger_one_way_evict).lower()}\n")
            out.write(f"evict_paths={','.join(plan.evict_to_private_paths)}\n")

    print(
        json.dumps(
            {
                "repo_side": plan.repo_side,
                "direction": direction,
                "trigger_two_way": plan.trigger_two_way,
                "trigger_one_way_evict": plan.trigger_one_way_evict,
                "two_way_count": len(plan.two_way_paths),
                "evict_count": len(plan.evict_to_private_paths),
                "ignored_count": len(plan.ignored_paths),
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
