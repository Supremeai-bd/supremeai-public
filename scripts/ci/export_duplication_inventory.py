#!/usr/bin/env python3
"""Produce `duplication-inventory.json` for refactoring planning and trend loops (#349 / #990).

Outputs the exact 5-section schema consumed by `plan_duplicate_refactors.py`:
  - exact_file_groups: list[list[str]]
  - python_exact_function_groups: list[list[{"file", "line", "name", "lines"}]]
  - python_semantic_function_groups: list[list[{"file", "line", "name", "lines"}]]
  - jscpd_exact_active: list[{"lines", "tokens", "file_a", "start_a", "end_a", "file_b", "start_b", "end_b"}]
  - jscpd_ast_similar_active: list[{"lines", "tokens", "file_a", "start_a", "end_a", "file_b", "start_b", "end_b"}]
Plus a `summary` trend object for tracking clone inventory deltas over time.
"""

from __future__ import annotations

import argparse
import ast
import hashlib
import json
import subprocess
import tempfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Sequence

EXCLUDED_SEGMENTS = (
    "node_modules/",
    "__pycache__/",
    ".venv/",
    "venv/",
    "dist/",
    "build/",
    "coverage/",
    "archive/",
    ".git/",
    ".patches/",
)

EXCLUDED_SUFFIXES = (
    ".lock",
    ".min.js",
    ".min.css",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".ico",
    ".woff",
    ".woff2",
    ".pdf",
    ".patch",
    ".diff",
)


def is_eligible_repo_file(rel_path: str) -> bool:
    norm = rel_path.replace("\\", "/").removeprefix("./")
    if not norm or norm.endswith("package-lock.json"):
        return False
    if any(norm.startswith(seg) or f"/{seg}" in norm for seg in EXCLUDED_SEGMENTS):
        return False
    lower = norm.lower()
    if any(lower.endswith(sfx) for sfx in EXCLUDED_SUFFIXES):
        return False
    return True


def list_candidate_files(repo_root: Path) -> list[str]:
    try:
        proc = subprocess.run(
            ["git", "ls-files"],
            cwd=repo_root,
            capture_output=True,
            text=True,
            check=True,
        )
        raw = proc.stdout.splitlines()
    except (OSError, subprocess.CalledProcessError):
        raw = [
            str(p.relative_to(repo_root)).replace("\\", "/")
            for p in repo_root.rglob("*")
            if p.is_file()
        ]
    return sorted(f for f in raw if is_eligible_repo_file(f) and (repo_root / f).is_file())


def collect_exact_file_groups(repo_root: Path, rel_files: Sequence[str], min_bytes: int = 64) -> list[list[str]]:
    by_digest: dict[str, list[str]] = defaultdict(list)
    for rel in rel_files:
        path = repo_root / rel
        try:
            normalized = path.read_bytes().replace(b"\r\n", b"\n").strip()
        except OSError:
            continue
        if len(normalized) < min_bytes:
            continue
        digest = hashlib.sha256(normalized).hexdigest()
        by_digest[digest].append(rel)
    groups = [sorted(paths) for paths in by_digest.values() if len(paths) >= 2]
    groups.sort(key=lambda g: (g[0], len(g)))
    return groups


class _IdentifierAnonymizer(ast.NodeTransformer):
    """Anonymize local variable/argument identifiers while preserving control-flow & call shapes."""

    def visit_FunctionDef(self, node: ast.FunctionDef) -> ast.AST:
        self.generic_visit(node)
        node.name = "_fn"
        node.decorator_list = []
        node.returns = None
        return node

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> ast.AST:
        self.generic_visit(node)
        node.name = "_afn"
        node.decorator_list = []
        node.returns = None
        return node

    def visit_arg(self, node: ast.arg) -> ast.AST:
        node.arg = "_arg"
        node.annotation = None
        return node

    def visit_Name(self, node: ast.Name) -> ast.AST:
        node.id = "_id"
        return node


def _strip_docstring(body: list[ast.stmt]) -> list[ast.stmt]:
    if (
        body
        and isinstance(body[0], ast.Expr)
        and isinstance(getattr(body[0], "value", None), ast.Constant)
        and isinstance(body[0].value.value, str)
    ):
        return body[1:]
    return body


def collect_python_function_groups(
    repo_root: Path,
    rel_files: Sequence[str],
    min_func_lines: int = 8,
) -> tuple[list[list[dict[str, Any]]], list[list[dict[str, Any]]]]:
    exact_buckets: dict[str, list[dict[str, Any]]] = defaultdict(list)
    semantic_buckets: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for rel in rel_files:
        if not rel.endswith(".py"):
            continue
        try:
            source = (repo_root / rel).read_text(encoding="utf-8", errors="ignore")
            tree = ast.parse(source, filename=rel)
        except (OSError, SyntaxError):
            continue

        for node in ast.walk(tree):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            start_line = getattr(node, "lineno", 1)
            end_line = getattr(node, "end_lineno", start_line) or start_line
            span = end_line - start_line + 1
            if span < min_func_lines:
                continue

            trimmed_body = _strip_docstring(list(node.body))
            if not trimmed_body:
                continue

            exact_mod = ast.Module(body=trimmed_body, type_ignores=[])
            exact_sig = hashlib.sha256(ast.dump(exact_mod, include_attributes=False).encode("utf-8")).hexdigest()

            anon_copy = ast.parse(source, filename=rel)
            # Anonymize matching node by lineno/col_offset
            target_anon: ast.AST | None = None
            for cand in ast.walk(anon_copy):
                if (
                    isinstance(cand, (ast.FunctionDef, ast.AsyncFunctionDef))
                    and getattr(cand, "lineno", None) == start_line
                    and getattr(cand, "col_offset", None) == getattr(node, "col_offset", None)
                ):
                    cand.body = _strip_docstring(list(cand.body))
                    target_anon = _IdentifierAnonymizer().visit(cand)
                    break
            sem_sig = (
                hashlib.sha256(ast.dump(target_anon, include_attributes=False).encode("utf-8")).hexdigest()
                if target_anon is not None
                else exact_sig
            )

            meta = {
                "file": rel,
                "line": start_line,
                "name": node.name,
                "lines": span,
            }
            exact_buckets[exact_sig].append(meta)
            semantic_buckets[sem_sig].append(meta)

    exact_groups: list[list[dict[str, Any]]] = []
    exact_member_pairs: set[frozenset[tuple[str, int]]] = set()
    for items in exact_buckets.values():
        if len(items) >= 2:
            ordered = sorted(items, key=lambda x: (x["file"], x["line"]))
            exact_groups.append(ordered)
            exact_member_pairs.add(frozenset((i["file"], i["line"]) for i in ordered))

    semantic_groups: list[list[dict[str, Any]]] = []
    for items in semantic_buckets.values():
        if len(items) < 2:
            continue
        key_set = frozenset((i["file"], i["line"]) for i in items)
        if key_set in exact_member_pairs:
            continue
        semantic_groups.append(sorted(items, key=lambda x: (x["file"], x["line"])))

    exact_groups.sort(key=lambda g: (-g[0]["lines"], g[0]["file"], g[0]["line"]))
    semantic_groups.sort(key=lambda g: (-g[0]["lines"], g[0]["file"], g[0]["line"]))
    return exact_groups, semantic_groups


def parse_jscpd_report(report_json: dict[str, Any], repo_root: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    root_resolved = repo_root.resolve()
    for dup in report_json.get("duplicates") or []:
        first = dup.get("firstFile") or {}
        second = dup.get("secondFile") or {}
        name_a = str(first.get("name") or "")
        name_b = str(second.get("name") or "")
        for candidate_root in (root_resolved, repo_root):
            prefix = str(candidate_root).replace("\\", "/") + "/"
            if name_a.replace("\\", "/").startswith(prefix):
                name_a = name_a.replace("\\", "/")[len(prefix) :]
            if name_b.replace("\\", "/").startswith(prefix):
                name_b = name_b.replace("\\", "/")[len(prefix) :]
        name_a = name_a.replace("\\", "/").removeprefix("./")
        name_b = name_b.replace("\\", "/").removeprefix("./")
        if not (is_eligible_repo_file(name_a) and is_eligible_repo_file(name_b)):
            continue
        records.append(
            {
                "lines": int(dup.get("lines") or 0),
                "tokens": int(dup.get("tokens") or 0),
                "file_a": name_a,
                "start_a": int((first.get("startLoc") or {}).get("line") or first.get("start") or 1),
                "end_a": int((first.get("endLoc") or {}).get("line") or first.get("end") or 1),
                "file_b": name_b,
                "start_b": int((second.get("startLoc") or {}).get("line") or second.get("start") or 1),
                "end_b": int((second.get("endLoc") or {}).get("line") or second.get("end") or 1),
            }
        )
    records.sort(key=lambda r: (-r["lines"], -r["tokens"], r["file_a"], r["file_b"]))
    return records


def collect_jscpd_clones(repo_root: Path, min_lines: int = 12, min_tokens: int = 70) -> list[dict[str, Any]]:
    with tempfile.TemporaryDirectory(prefix="dup-inv-jscpd-") as tmp:
        cmd = [
            "npx",
            "--yes",
            "jscpd",
            str(repo_root),
            "--reporters",
            "json",
            "--output",
            tmp,
            "--min-lines",
            str(min_lines),
            "--min-tokens",
            str(min_tokens),
            "--ignore",
            "**/node_modules/**,**/__pycache__/**,**/dist/**,**/build/**,**/coverage/**,**/archive/**,**/.patches/**,**/*.lock,**/package-lock.json",
        ]
        try:
            subprocess.run(cmd, cwd=repo_root, capture_output=True, text=True, timeout=120, check=False)
        except (OSError, subprocess.TimeoutExpired):
            return []
        report_file = Path(tmp) / "jscpd-report.json"
        if not report_file.is_file():
            return []
        try:
            payload = json.loads(report_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        return parse_jscpd_report(payload, repo_root)


def build_duplication_inventory(
    repo_root: Path,
    *,
    min_func_lines: int = 8,
    include_jscpd: bool = False,
) -> dict[str, Any]:
    files = list_candidate_files(repo_root)
    exact_files = collect_exact_file_groups(repo_root, files)
    py_exact, py_semantic = collect_python_function_groups(repo_root, files, min_func_lines=min_func_lines)
    jscpd_exact = collect_jscpd_clones(repo_root) if include_jscpd else []

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "repo_root": str(repo_root.resolve()),
        "summary": {
            "total_candidate_files": len(files),
            "exact_file_groups_count": len(exact_files),
            "python_exact_function_groups_count": len(py_exact),
            "python_semantic_function_groups_count": len(py_semantic),
            "jscpd_exact_active_count": len(jscpd_exact),
            "jscpd_ast_similar_active_count": 0,
        },
        "exact_file_groups": exact_files,
        "python_exact_function_groups": py_exact,
        "python_semantic_function_groups": py_semantic,
        "jscpd_exact_active": jscpd_exact,
        "jscpd_ast_similar_active": [],
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo-root", type=Path, default=Path.cwd())
    parser.add_argument("--output", type=Path, default=Path("duplication-inventory.json"))
    parser.add_argument("--min-func-lines", type=int, default=8)
    parser.add_argument("--with-jscpd", action="store_true", help="Also run jscpd token clone scan")
    args = parser.parse_args(argv)

    inventory = build_duplication_inventory(
        args.repo_root.resolve(),
        min_func_lines=args.min_func_lines,
        include_jscpd=args.with_jscpd,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(inventory, indent=2) + "\n", encoding="utf-8")
    summary = inventory["summary"]
    print(
        f"[duplication-inventory] files={summary['total_candidate_files']} "
        f"exact_files={summary['exact_file_groups_count']} "
        f"py_exact={summary['python_exact_function_groups_count']} "
        f"py_semantic={summary['python_semantic_function_groups_count']} "
        f"jscpd={summary['jscpd_exact_active_count']} -> {args.output}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
