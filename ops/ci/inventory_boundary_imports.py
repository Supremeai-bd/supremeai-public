#!/usr/bin/env python3
"""Boundary import inventory for the Phase-3 client/server split (#1044 B4).

বাংলা মন্তব্য: public tree-তে `src/{server,api,evals,services}` (server-authority
surface) আর client-এর মধ্যের দুই দিকের import গুনে রিপোর্ট করে —

  OUTSIDE→BOUNDARY  client file কোন boundary module import করে
                    (Phase 3-এ যা চলে গেলে client build ভাঙবে / private
                    import থেকে যাবে — এদের কাটা/সরানো লাগবে);
  BOUNDARY→OUTSIDE  boundary code client tree-এর ওপর নির্ভরশীল
                    (নিষ্কাশনের সময় এই edge-গুলো বিচ্ছিন্ন করতে হবে)।

Type-only imports (`import type`, `import { type X }`) আলাদা গোনা হয় —
build time-এ erased, কিন্তু extraction plan-এর জন্য তারাও কাটা লাগে।

Modes:
  default            human-readable report (stdout)
  --json <path>      machine-readable inventory (for future CI ratchet)
  --fail-on-outside  exit 1 if any OUTSIDE→BOUNDARY value import exists
                     (used by the credential-canary gate AFTER extraction;
                     today the boundary still lives in-tree → report-only).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
BOUNDARY = ("src/server", "src/api", "src/evals", "src/services")
IMPORT_RE = re.compile(
    r"""(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]"""
)
TYPE_ONLY_RE = re.compile(
    r"""import\s+type\s+[^'"]*from\s+['"]([^'"]+)['"]"""
    r"""|import\s*\{[^}]*\btype\s+\w[^}]*\}\s*from\s+['"]([^'"]+)['"]"""
)
SCAN_ROOTS = ("src", "functions", "e2e", "public", "packages")
SCAN_FILES = ("server.ts",)
CODE_EXT = {".ts", ".tsx", ".js", ".mjs", ".jsx"}


def _iter_code_files(root: Path):
    for rel in SCAN_ROOTS:
        base = root / rel
        if not base.exists():
            continue
        for p in base.rglob("*"):
            if p.suffix in CODE_EXT and p.is_file():
                yield p
    for rel in SCAN_FILES:
        p = root / rel
        if p.exists():
            yield p


def _resolve(spec: str, importer: Path, root: Path) -> Path | None:
    """Resolve an import specifier to a repo-relative path (or None)."""
    if spec.startswith("@/"):
        target = root / spec[2:]
    elif spec.startswith("."):
        target = (importer.parent / spec).resolve()
    else:
        return None  # bare package import — not a tree boundary edge
    try:
        return target.relative_to(root.resolve())
    except ValueError:
        return None


def _strip_ext(rel: Path) -> str:
    s = str(rel)
    for ext in (".tsx", ".ts", ".jsx", ".js", ".mjs"):
        if s.endswith(ext):
            return s[: -len(ext)]
    return s


def collect(root: Path) -> dict:
    outside_to_boundary: list[dict] = []
    boundary_to_outside: list[dict] = []
    type_only_edges = 0

    for importer in _iter_code_files(root):
        rel_imp = importer.relative_to(root)
        imp_str = str(rel_imp)
        in_boundary = imp_str.startswith(BOUNDARY)
        try:
            text = importer.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        # type-only positions (for exact attribution we mark lines)
        type_lines: set[int] = set()
        for m in TYPE_ONLY_RE.finditer(text):
            type_lines.add(text.count("\n", 0, m.start()) + 1)
        for m in IMPORT_RE.finditer(text):
            spec = m.group(1)
            line_no = text.count("\n", 0, m.start()) + 1
            resolved = _resolve(spec, importer, root)
            if resolved is None:
                continue
            r = str(resolved)
            target_in_boundary = r.startswith(BOUNDARY) or any(
                r == b or r.startswith(b + "/") for b in BOUNDARY
            )
            if in_boundary and not target_in_boundary:
                # boundary → client tree dependency (extraction edge)
                if r.startswith("src/") or r.startswith(("e2e/", "public/", "packages/")):
                    boundary_to_outside.append(
                        {
                            "from": imp_str,
                            "line": line_no,
                            "target": r,
                            "type_only": line_no in type_lines,
                        }
                    )
                    if line_no in type_lines:
                        type_only_edges += 1
            elif not in_boundary and target_in_boundary:
                outside_to_boundary.append(
                    {
                        "from": imp_str,
                        "line": line_no,
                        "target": r,
                        "type_only": line_no in type_lines,
                    }
                )
                if line_no in type_lines:
                    type_only_edges += 1

    def _agg(edges: list[dict]) -> dict:
        by_importer_area = Counter(
            e["from"].split("/")[0] if "/" in e["from"] else "(root)"
            for e in edges
        )
        by_target = Counter(
            next((b for b in BOUNDARY if e["target"].startswith(b)), "?")
            for e in edges
        )
        importers = sorted({e["from"] for e in edges})
        return {
            "edges": len(edges),
            "type_only": sum(1 for e in edges if e["type_only"]),
            "value": sum(1 for e in edges if not e["type_only"]),
            "distinct_importers": len(importers),
            "by_importer_area": dict(by_importer_area.most_common()),
            "by_target": dict(by_target.most_common()),
            "importers": importers,
        }

    return {
        "boundary": list(BOUNDARY),
        "outside_to_boundary": _agg(outside_to_boundary),
        "boundary_to_outside": _agg(boundary_to_outside),
        "outside_to_boundary_detail": outside_to_boundary,
        "boundary_to_outside_detail": boundary_to_outside,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=REPO_ROOT)
    parser.add_argument("--json", type=Path, default=None, help="write inventory JSON")
    parser.add_argument(
        "--fail-on-outside",
        action="store_true",
        help="exit 1 when OUTSIDE→BOUNDARY value imports exist (post-extraction gate)",
    )
    args = parser.parse_args(argv)

    inv = collect(args.root)
    o2b, b2o = inv["outside_to_boundary"], inv["boundary_to_outside"]

    print("## Phase-3 boundary import inventory (#1044 B4)")
    print(f"boundary dirs: {', '.join(inv['boundary'])}")
    print()
    print(f"### OUTSIDE → boundary (client depends on server surface)")
    print(f"- edges: {o2b['edges']} (value {o2b['value']} / type-only {o2b['type_only']})")
    print(f"- distinct importer files: {o2b['distinct_importers']}")
    print("- by importer area:")
    for area, n in o2b["by_importer_area"].items():
        print(f"    {area}: {n}")
    print("- by target dir:")
    for tgt, n in o2b["by_target"].items():
        print(f"    {tgt}: {n}")
    print()
    print(f"### boundary → OUTSIDE (server surface depends on client tree)")
    print(f"- edges: {b2o['edges']} (value {b2o['value']} / type-only {b2o['type_only']})")
    print(f"- distinct files: {b2o['distinct_importers']}")
    for area, n in b2o["by_importer_area"].items():
        print(f"    {area}: {n}")

    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(inv, indent=2) + "\n", encoding="utf-8")
        print(f"\njson written: {args.json}")

    if args.fail_on_outside and o2b["value"] > 0:
        print(
            f"\nFAIL: {o2b['value']} value import(s) from client into the "
            "extracted boundary (credential canary trip).",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
