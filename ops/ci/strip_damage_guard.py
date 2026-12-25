#!/usr/bin/env python3
"""strip_damage_guard.py — transport-strip ক্ষতি শনাক্তকারী CI গার্ড (#2746).

বাংলা মন্তব্য: এজেন্ট/Tower transport-পাইপলাইন নীরবভাবে ``[m`` জাতীয় সিকোয়েন্স
খেয়ে ফেলে — ফলে বৈধ Tailwind arbitrary-class (``w-[min(...)]``, ``pb-[max(...)]``,
``[clamp(...)]``, ``[calc(...)]``) ভেঙে ``w-in(...)]`` / ``pb-ax(...)]`` ধরনের
অজানা ক্লাস হয়ে যায়, যা বিল্ড-টাইমে ধরা পড়ে না কিন্তু রানটাইমে লেআউট ভাঙে
(প্রমাণ: #2745/#1202 মোবাইল JARVIS লেআউট-বাগ, supremeai#2746)।

শনাক্তকারী নিয়ম (দুটি, স্বাধীন):
  * fragment  — ক্লাস-সদৃশ টোকেনের শেষে strip-অবশেষ ``-in(`` / ``-ax(`` /
                ``-mp(`` / ``-alc(`` (``[min(→in(``, ``[max(→ax(``, ``[clamp(
                থেকে অংশ→mp(``, ``[calc(→alc(``)।
  * bracket-imbalance — একই লাইনে ``)]`` আছে + intact ``min(/max(/clamp(/calc(``
                আছে + ``[`` সংখ্যা < ``]`` সংখ্যা (আংশিক strip-এর স্বাক্ষর)।

Known-good escape: লাইনে inline মার্কার ``strip-damage-allow`` থাকলে সেই লাইন
স্কিপ হয় (যেমন: ক্ষতি-অনুপস্থিতির রিগ্রেশন অ্যাসারশন বা ডকুমেন্টেশন কমেন্ট —
eslint-disable-এর স্ট্যান্ডার্ড ধাঁচ)।

ব্যবহার:
  python ops/ci/strip_damage_guard.py --self-test   # মেকানিক্স প্রমাণ (fast lane)
  python ops/ci/strip_damage_guard.py --check       # বর্তমান ট্রি স্ক্যান (fast lane)
  python ops/ci/strip_damage_guard.py --check --paths src,docs

exit: 0 = পরিষ্কার · 1 = ক্ষতি ধরা পড়েছে · 2 = ব্যবহার-ত্রুটি
CI-tooling exact-twin (Rule 10): দুই রিপোতে (supremeai ↔ supremeai-public)
byte-অভিন্ন — packages/contracts/ci-parity-twins.json ঘোষণা দেখো।
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

# বাংলা মন্তব্য: inline allowlist মার্কার — এই স্ট্রিং থাকা লাইন যাচাই-বাইপাস (known-good)।
ALLOW_MARKER = "strip-damage-allow"

# বাংলা মন্তব্য: strip-অবশেষ ফ্র্যাগমেন্ট — শব্দ-সীমায় ক্লাস-সদৃশ প্রিফিক্সের পরে
# ``-in(`` ইত্যাদি; intact ``[min(``-জাতীয় রূপ কখনো ম্যাচ করে না (``-`` এর আগে ``[``)।
FRAG_RE = re.compile(r"""(?:^|[\s"'`(])(?:[a-z][a-z0-9]*(?:-[a-z0-9]+)*)-(in|ax|mp|alc)\(""")

# বাংলা মন্তব্য: Rule B — intact গণিত-ফাংশন থাকলেও বন্ধনী-ভারসাম্যহীনতা আংশিক strip নির্দেশ করে।
FUNC_RE = re.compile(r"\b(?:min|max|clamp|calc)\(")

EXTENSIONS = {".ts", ".tsx", ".md"}
SKIP_DIRS = {
    ".git", "node_modules", "dist", "build", "out", "coverage",
    ".next", ".turbo", "__pycache__", ".venv", "vendor", "public-mirror",
}

REPO_ROOT = Path(__file__).resolve().parents[2]


def find_damage(lines: list[str]) -> list[tuple[int, str, str]]:
    """এক লাইন-তালিকায় strip-ক্ষতি খোঁজো — [(line_no, rule, snippet)] ফেরত।"""
    damages: list[tuple[int, str, str]] = []
    for idx, line in enumerate(lines, 1):
        # বাংলা মন্তব্য: known-good escape — মার্কারযুক্ত লাইন (রিগ্রেশন-অ্যাসারশন/ডক) স্কিপ।
        if ALLOW_MARKER in line:
            continue
        frag = FRAG_RE.search(line)
        if frag:
            snippet = line.strip()[:120]
            damages.append((idx, "fragment", snippet))
            continue
        # বাংলা মন্তব্য: Rule B — ')]' + intact func + ভারসাম্যহীন ``[``/``]`` গণনা।
        if (
            ")]" in line
            and FUNC_RE.search(line)
            and line.count("[") < line.count("]")
        ):
            damages.append((idx, "bracket-imbalance", line.strip()[:120]))
    return damages


def _is_skipped(path: Path, root: Path) -> bool:
    # বাংলা মন্তব্য: root-এর বাইরের (absolute) path হলে পুরো parts ধরে skip-dir মিলবো।
    try:
        rel_parts = path.relative_to(root).parts
    except ValueError:
        rel_parts = path.parts
    return any(part in SKIP_DIRS for part in rel_parts[:-1])


def iter_target_files(root: Path, paths: list[str] | None = None):
    """স্ক্যানযোগ্য ফাইল ইটারেটর — ``*.ts``/``*.tsx``/``*.md``, skip-dir বাদ।"""
    bases: list[Path] = []
    for p in (paths or []):
        candidate = Path(p)
        # বাংলা মন্তব্য: absolute path সরাসরি সম্মান করা হয়; relative হলে root-এ যোগ হয়।
        bases.append(candidate if candidate.is_absolute() else root / candidate)
    if not bases:
        bases = [root]
    for base in bases:
        if base.is_file() and base.suffix in EXTENSIONS:
            yield base
            continue
        if not base.is_dir():
            continue
        for p in sorted(base.rglob("*")):
            if p.suffix not in EXTENSIONS or not p.is_file():
                continue
            if _is_skipped(p, root):
                continue
            yield p


def scan_tree(root: Path, paths: list[str] | None = None) -> list[str]:
    """পুরো ট্রি স্ক্যান — বাংলা ``file:line [rule] snippet`` রিপোর্ট তালিকা ফেরত।"""
    findings: list[str] = []
    for path in iter_target_files(root, paths):
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        for line_no, rule, snippet in find_damage(text.splitlines()):
            try:
                rel = path.relative_to(root)
            except ValueError:
                rel = path
            findings.append(f"{rel}:{line_no} [{rule}] {snippet}")
    return findings


SELF_TEST_DAMAGED = [
    # বাংলা মন্তব্য: প্রমাণিত ক্ষতি-নমুনা (#2746/#1202) — প্রতিটি ধরা আবশ্যক।
    'className="w-in(86vw,300px)]"',
    "pb-ax(1.25rem,env(safe-area-inset-bottom))]",
    "p-mp(0.5rem, 1rem)]",
    "gap-alc(1rem + 2vh)]",
    "expect(x).not.toContain('w-in(86vw,300px)]');",
    # বাংলা মন্তব্য: Rule B নমুনা — intact calc( কিন্তু খোয়া যাওয়া ``[``।
    "width: calc(1rem)]",
]

SELF_TEST_CLEAN = [
    'className="pb-[max(1.25rem,env(safe-area-inset-bottom))]"',
    'className="w-[min(86vw,300px)]"',
    "width: clamp(240px, 50vw, 720px);",
    "drop-shadow-[0_1px_6px_rgba(255,255,255,0.65)]",
    "const best = arr[min(i, n)];",
    "matrix[foo(x)] = y;",
    # বাংলা মন্তব্য: মার্কারযুক্ত known-good লাইন স্কিপ হওয়া আবশ্যক।
    "expect(x).not.toContain('w-in(86vw,300px)]'); // strip-damage-allow",
    "{/* বাংলা মন্তব্য: pb-ax(...) strip-ক্ষত সংশোধন নথি — strip-damage-allow */}",
]


def self_test() -> int:
    """মেকানিক্স প্রমাণ: ক্ষতি-নমুনা ধরা + সঠিক নমুনা পাস + মার্কার সম্মান।"""
    failures: list[str] = []
    for sample in SELF_TEST_DAMAGED:
        if not find_damage([sample]):
            failures.append(f"ক্ষতি-নমুনা ধরা যায়নি: {sample[:80]}")
    for sample in SELF_TEST_CLEAN:
        hits = find_damage([sample])
        if hits:
            failures.append(f"false positive সঠিক নমুনায়: {sample[:80]} → {hits}")
    if failures:
        print("[strip-damage-guard] self-test FAIL:", file=sys.stderr)
        for f in failures:
            print(f"  - {f}", file=sys.stderr)
        return 1
    print(
        f"[strip-damage-guard] self-test OK: {len(SELF_TEST_DAMAGED)} ক্ষতি-নমুনা ধরা পড়েছে, "
        f"{len(SELF_TEST_CLEAN)} সঠিক নমুনা পরিষ্কার, মার্কার-escape সক্রিয়"
    )
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="transport-strip ক্ষতি শনাক্তকারী গার্ড (#2746)")
    parser.add_argument("--self-test", action="store_true", help="অন্তর্নির্মিত নমুনা দিয়ে মেকানিক্স যাচাই")
    parser.add_argument("--check", action="store_true", help="বর্তমান ট্রি স্ক্যান (fail-closed)")
    parser.add_argument("--paths", default="", help="কমা-বিভাজিত আপেক্ষিক পাথ সীমা (ডিফল্ট: পুরো রিপো)")
    args = parser.parse_args()

    if not args.self_test and not args.check:
        parser.print_usage()
        print(
            "ত্রুটি: --self-test অথবা --check একটি দিতে হবে (gate-সক্ষম ফ্ল্যাগ ছাড়া রান নিষিদ্ধ)",
            file=sys.stderr,
        )
        return 2

    exit_code = 0
    if args.self_test:
        exit_code = self_test() or exit_code
    if args.check:
        root = REPO_ROOT if REPO_ROOT.is_dir() else Path.cwd()
        paths = [p for p in args.paths.split(",") if p.strip()]
        findings = scan_tree(root, paths or None)
        if findings:
            print(f"[strip-damage-guard] CHECK FAIL: {len(findings)}টি strip-ক্ষতি পাওয়া গেছে:", file=sys.stderr)
            for f in findings:
                print(f"  - {f}", file=sys.stderr)
            print(
                "  বাংলা মন্তব্য: সঠিক রূপ উদাহরণ — w-[min(86vw,300px)] / pb-[max(1.25rem,env(safe-area-inset-bottom))]; "
                "known-good হলে লাইনে 'strip-damage-allow' মার্কার দাও।",
                file=sys.stderr,
            )
            exit_code = 1
        else:
            print("[strip-damage-guard] CHECK OK: ট্রি পরিষ্কার (strip-ক্ষতি নেই)")
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
