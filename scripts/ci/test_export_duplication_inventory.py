#!/usr/bin/env python3
"""Unit tests for scripts/ci/export_duplication_inventory.py (#349 / #990)."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_duplication_inventory as inv


class ExportDuplicationInventoryTests(unittest.TestCase):
    def test_dot_directory_paths_are_not_relabelled_as_ordinary_paths(self) -> None:
        # বাংলা মন্তব্য (#1495): ./ prefix বাদ যাবে, .github পরিচয় নয়।
        root = Path("/repo")
        report = {"duplicates": [{
            "lines": 12, "tokens": 80,
            "firstFile": {"name": "./.github/scripts/a.py"},
            "secondFile": {"name": ".github/scripts/b.py"},
        }]}
        parsed = inv.parse_jscpd_report(report, root)
        self.assertEqual(parsed[0]["file_a"], ".github/scripts/a.py")
        self.assertEqual(parsed[0]["file_b"], ".github/scripts/b.py")

    def test_hidden_git_directory_remains_excluded(self) -> None:
        # বাংলা মন্তব্য: dot মুছে .git/ হঠাৎ eligible git/ হয়ে যাওয়া চলবে না।
        self.assertFalse(inv.is_eligible_repo_file("./.git/config"))
        self.assertFalse(inv.is_eligible_repo_file(".git/config"))

    def test_produces_exact_file_and_python_function_groups_matching_planner_schema(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            root = Path(tmpdir)
            shared_content = "\n".join([f"# module header line {i}" for i in range(6)]) + "\nx = 42\n"
            (root / "src").mkdir()
            (root / "mirror").mkdir()
            (root / "src" / "alpha.txt").write_text(shared_content, encoding="utf-8")
            (root / "mirror" / "alpha_copy.txt").write_text(shared_content.replace("\n", "\r\n"), encoding="utf-8")

            # Exact Python function duplicate across two files
            fn_a = (
                "def compute_budget(limit, used):\n"
                "    if limit <= 0:\n"
                "        return 0\n"
                "    remaining = limit - used\n"
                "    if remaining < 0:\n"
                "        return 0\n"
                "    ratio = remaining / limit\n"
                "    return round(ratio, 4)\n"
            )
            # Semantically identical structure with renamed variables in a third function
            fn_sem_1 = (
                "def score_alpha(latency_ms, cap_ms):\n"
                "    if cap_ms <= 0:\n"
                "        return 1.0\n"
                "    scaled = latency_ms / cap_ms\n"
                "    denom = 1.0 + scaled\n"
                "    val = 1.0 / denom\n"
                "    clamped = max(0.0, min(1.0, val))\n"
                "    return clamped\n"
            )
            fn_sem_2 = (
                "def score_beta(duration_ms, window_ms):\n"
                "    if window_ms <= 0:\n"
                "        return 1.0\n"
                "    norm = duration_ms / window_ms\n"
                "    divisor = 1.0 + norm\n"
                "    out = 1.0 / divisor\n"
                "    bounded = max(0.0, min(1.0, out))\n"
                "    return bounded\n"
            )
            (root / "src" / "one.py").write_text(fn_a + "\n" + fn_sem_1, encoding="utf-8")
            (root / "src" / "two.py").write_text(fn_a + "\n" + fn_sem_2, encoding="utf-8")

            # Excluded directories must be ignored
            (root / "node_modules").mkdir()
            (root / "node_modules" / "ignored.txt").write_text(shared_content, encoding="utf-8")

            out_path = root / "out" / "duplication-inventory.json"
            rc = inv.main(["--repo-root", str(root), "--output", str(out_path), "--min-func-lines", "8"])
            self.assertEqual(rc, 0)

            data = json.loads(out_path.read_text(encoding="utf-8"))
            for required_key in (
                "exact_file_groups",
                "python_exact_function_groups",
                "python_semantic_function_groups",
                "jscpd_exact_active",
                "jscpd_ast_similar_active",
                "summary",
            ):
                self.assertIn(required_key, data)

            self.assertEqual(data["exact_file_groups"], [["mirror/alpha_copy.txt", "src/alpha.txt"]])
            self.assertEqual(len(data["python_exact_function_groups"]), 1)
            self.assertEqual(
                [item["name"] for item in data["python_exact_function_groups"][0]],
                ["compute_budget", "compute_budget"],
            )
            self.assertEqual(len(data["python_semantic_function_groups"]), 1)
            self.assertEqual(
                sorted(item["name"] for item in data["python_semantic_function_groups"][0]),
                ["score_alpha", "score_beta"],
            )

    def test_parse_jscpd_report_normalizes_paths_and_filters_excluded(self) -> None:
        root = Path("/repo")
        report = {
            "duplicates": [
                {
                    "lines": 24,
                    "tokens": 130,
                    "firstFile": {"name": "/repo/src/a.ts", "startLoc": {"line": 10}, "endLoc": {"line": 33}},
                    "secondFile": {"name": "/repo/src/b.ts", "startLoc": {"line": 5}, "endLoc": {"line": 28}},
                },
                {
                    "lines": 40,
                    "tokens": 200,
                    "firstFile": {"name": "/repo/node_modules/pkg/x.js", "start": 1, "end": 40},
                    "secondFile": {"name": "/repo/src/b.ts", "start": 1, "end": 40},
                },
            ]
        }
        parsed = inv.parse_jscpd_report(report, root)
        self.assertEqual(len(parsed), 1)
        self.assertEqual(parsed[0]["file_a"], "src/a.ts")
        self.assertEqual(parsed[0]["file_b"], "src/b.ts")
        self.assertEqual(parsed[0]["lines"], 24)


if __name__ == "__main__":
    unittest.main()
