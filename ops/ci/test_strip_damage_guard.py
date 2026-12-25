# বাংলা মন্তব্য: #2746 transport-strip গার্ডের রিগ্রেশন টেস্ট — অস্থায়ী ট্রি ও নমুনা লাইনে;
# নেটওয়ার্ক/push নয়। unittest-স্টাইল (ops/ci কনভেনশন, smart-pr-guard '-p test_*.py' দিয়ে সংগৃহীত)।
from __future__ import annotations

import importlib.util
import os
import subprocess  # nosec B404 - subprocess import for static list-argv tool invocation only
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(os.environ.get(
    "STRIP_DAMAGE_GUARD_SCRIPT",
    Path(__file__).with_name("strip_damage_guard.py"),
))
SPEC = importlib.util.spec_from_file_location("strip_damage_guard_under_test", SCRIPT)
guard = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(guard)

DAMAGED_SAMPLES = [
    'className="w-in(86vw,300px)]"',
    "pb-ax(1.25rem,env(safe-area-inset-bottom))]",
    "p-mp(0.5rem, 1rem)]",
    "gap-alc(1rem + 2vh)]",
]

CLEAN_SAMPLES = [
    'className="pb-[max(1.25rem,env(safe-area-inset-bottom))]"',
    'className="w-[min(86vw,300px)]"',
    "width: clamp(240px, 50vw, 720px);",
    "drop-shadow-[0_1px_6px_rgba(255,255,255,0.65)]",
    "const best = arr[min(i, n)];",
    "matrix[foo(x)] = y;",
]


class FragmentDetectorTest(unittest.TestCase):
    """বাংলা মন্তব্য: Rule A — strip-অবশেষ ফ্র্যাগমেন্ট ডিটেক্টর।"""

    def test_damaged_samples_are_caught(self):
        for sample in DAMAGED_SAMPLES:
            with self.subTest(sample=sample):
                hits = guard.find_damage([sample])
                self.assertTrue(hits, f"ক্ষতি ধরা যায়নি: {sample}")
                self.assertEqual(hits[0][1], "fragment")

    def test_correct_samples_are_clean(self):
        for sample in CLEAN_SAMPLES:
            with self.subTest(sample=sample):
                self.assertEqual(guard.find_damage([sample]), [], f"false positive: {sample}")

    def test_line_numbers_are_one_based(self):
        hits = guard.find_damage(["ok line", 'className="w-in(9px)]"'])
        self.assertEqual(hits[0][0], 2)

    def test_allow_marker_suppresses_known_good_line(self):
        # বাংলা মন্তব্য: রিগ্রেশন-অ্যাসারশনে ক্ষতি-লিটারাল ইচ্ছাকৃত — মার্কার ছাড়া ধরা পড়বে।
        raw = "expect(x).not.toContain('w-in(86vw,300px)]');"
        self.assertTrue(guard.find_damage([raw]))
        marked = raw + " // strip-damage-allow"
        self.assertEqual(guard.find_damage([marked]), [])


class BracketImbalanceTest(unittest.TestCase):
    """বাংলা মন্তব্য: Rule B — ')]' + intact func + ``[``<``]`` ভারসাম্যহীনতা।"""

    def test_partial_strip_with_intact_func_is_caught(self):
        hits = guard.find_damage(["width: calc(1rem)]"])
        self.assertTrue(hits)
        self.assertEqual(hits[0][1], "bracket-imbalance")

    def test_balanced_lines_pass(self):
        self.assertEqual(guard.find_damage(["x = foo(bar[0]) + baz[y];"]), [])
        self.assertEqual(guard.find_damage(["a[min(i, n)] = b;"]), [])

    def test_imbalance_without_func_is_ignored(self):
        # বাংলা মন্তব্য: গণিত-ফাংশন ছাড়া ভারসাম্যহীনতা এই গার্ডের স্কোপ নয় (শব্দ কমানো)।
        self.assertEqual(guard.find_damage(["foo(x)]"]), [])


class ScanTreeTest(unittest.TestCase):
    """বাংলা মন্তব্য: অস্থায়ী ট্রি স্ক্যান — ফাইল আবিষ্কার, skip-dir ও exit চুক্তি।"""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def _write(self, rel: str, content: str) -> Path:
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(content, encoding="utf-8")
        return p

    def test_scan_tree_finds_damage_with_file_line(self):
        self._write("src/a.tsx", 'ok\nclassName="pb-ax(1rem)]"\n')
        self._write("README.md", "docs line with gap-alc(2px)] here\n")
        findings = guard.scan_tree(self.root)
        joined = "\n".join(findings)
        self.assertIn("src/a.tsx:2 [fragment]", joined)
        self.assertIn("README.md:1 [fragment]", joined)

    def test_scan_tree_skips_node_modules_and_dist(self):
        self._write("node_modules/pkg/x.tsx", 'className="pb-ax(1rem)]"\n')
        self._write("dist/b.js.tsx", 'className="pb-ax(1rem)]"\n')
        self.assertEqual(guard.scan_tree(self.root), [])

    def test_scan_tree_honors_paths_limit(self):
        self._write("src/a.tsx", 'className="pb-ax(1rem)]"\n')
        self._write("docs/b.md", "gap-alc(2px)]\n")
        findings = guard.scan_tree(self.root, ["docs"])
        self.assertEqual(len(findings), 1)
        self.assertIn("docs/b.md:1", findings[0])

    def test_non_target_extensions_ignored(self):
        self._write("src/c.ts", "intact\n")
        self._write("src/d.py", "pb-ax(1rem)]\n")
        self.assertEqual(guard.scan_tree(self.root), [])


class CliContractTest(unittest.TestCase):
    """বাংলা মন্তব্য: CLI চুক্তি — self-test সবুজ, ক্ষতি হলে exit 1, ফ্ল্যাগ ছাড়া exit 2।"""

    def test_self_test_exits_zero(self):
        proc = subprocess.run(
            [sys.executable, str(SCRIPT), "--self-test"],
            capture_output=True, text=True, timeout=60,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr or proc.stdout)

    def test_check_exit_one_on_damaged_tree(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "bad.tsx"
            p.write_text('className="w-in(1px)]"\n', encoding="utf-8")
            proc = subprocess.run(
                [sys.executable, str(SCRIPT), "--check", "--paths", tmp],
                capture_output=True, text=True, timeout=60,
                cwd=str(SCRIPT.parent.parent.parent),
            )
        self.assertEqual(proc.returncode, 1)
        self.assertIn("strip-ক্ষতি", proc.stderr)

    def test_missing_flag_exits_two(self):
        proc = subprocess.run(
            [sys.executable, str(SCRIPT)],
            capture_output=True, text=True, timeout=60,
        )
        self.assertEqual(proc.returncode, 2)


if __name__ == "__main__":
    unittest.main()
