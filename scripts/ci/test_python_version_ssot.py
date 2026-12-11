#!/usr/bin/env python3
"""বাংলা মন্তব্য: Python runtime SSOT guard — stdlib unittest/pytest দুটোতেই চলে।"""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
VERSION_FILE = ".github/python-version"
# বাংলা মন্তব্য: block-style YAML step সীমা ধরে প্রতিটি setup-python আলাদা যাচাই।
STEP = re.compile(r"(?m)^( +)-[ \t]+")
SETUP = re.compile(r"\buses:\s*['\"]?actions/setup-python@")
VERSION_KEY = re.compile(r"(?<![\w-])['\"]?python-version['\"]?\s*:")
FILE_KEY = re.compile(
    r"(?m)^\s*python-version-file:\s*(?:\.github/python-version|"
    r"'\.github/python-version'|\"\.github/python-version\")[ \t]*$"
)


def workflow_violations(text):
    # বাংলা মন্তব্য: comment-এ থাকা উদাহরণ গার্ডে false-positive হবে না।
    text = "\n".join(line.split("#", 1)[0].rstrip() for line in text.splitlines())
    errors = []
    if VERSION_KEY.search(text):
        errors.append("python-version overrides the SSOT; use python-version-file")
    steps = list(STEP.finditer(text))
    setup_count = 0
    for index, step in enumerate(steps):
        end = next(
            (other.start() for other in steps[index + 1:]
             if len(other.group(1)) <= len(step.group(1))),
            len(text),
        )
        block = text[step.start():end]
        direct_setup = re.compile(
            rf"(?m)^{step.group(1)}(?:-\s+|  )uses:\s*['\"]?actions/setup-python@"
        )
        if direct_setup.search(block):
            setup_count += 1
            if len(FILE_KEY.findall(block)) != 1:
                errors.append(f"setup-python must reference {VERSION_FILE} exactly once")
    # বাংলা মন্তব্য: inline/অচেনা step format নীরবে এড়িয়ে যাওয়া নিষিদ্ধ।
    if len(SETUP.findall(text)) != setup_count:
        errors.append("setup-python step could not be checked")
    return errors


class TestPythonVersionSSOT(unittest.TestCase):
    def test_single_version_file(self):
        # বাংলা মন্তব্য: নির্দিষ্ট minor hardcode নয়; upgrade কেবল SSOT ফাইলেই হবে।
        self.assertRegex((ROOT / VERSION_FILE).read_text(), r"\A3\.[0-9]+\n\Z")

    def test_all_workflows_use_ssot(self):
        workflows = sorted(
            path for path in (ROOT / ".github/workflows").iterdir()
            if path.suffix in (".yml", ".yaml")
        )
        self.assertTrue(workflows, "No workflows found")
        self.assertTrue(any(SETUP.search(path.read_text()) for path in workflows))
        for path in workflows:
            with self.subTest(workflow=path.name):
                self.assertEqual(workflow_violations(path.read_text()), [])

    def test_guard_is_in_existing_ci_discovery(self):
        pipeline = (ROOT / ".github/workflows/unified-pipeline.yml").read_text()
        self.assertIn("python3 -m unittest discover -s scripts/ci -p 'test_*.py'", pipeline)

    def test_guard_accepts_native_file_input(self):
        for value in (VERSION_FILE, f"'{VERSION_FILE}'", f'"{VERSION_FILE}"'):
            with self.subTest(value=value):
                self.assertEqual(workflow_violations(
                    "      - name: Setup Python\n"
                    "        uses: actions/setup-python@v7 # বাংলা মন্তব্য: SSOT\n"
                    "        with:\n"
                    f"          python-version-file: {value}\n"
                ), [])

    def test_guard_rejects_overrides(self):
        for value in ("'3.11'", "'3.12'", "3.13", "${{ vars.PYTHON_VERSION }}"):
            with self.subTest(value=value):
                self.assertTrue(workflow_violations(
                    "      - uses: actions/setup-python@v7\n"
                    "        with:\n"
                    f"          python-version: {value}\n"
                    f"          python-version-file: {VERSION_FILE}\n"
                ))

    def test_guard_rejects_missing_or_wrong_file(self):
        for setting in ("", "python-version-file: .python-version", "python-version-file: ''"):
            with self.subTest(setting=setting):
                self.assertTrue(workflow_violations(
                    "      - uses: actions/setup-python@v7\n"
                    f"        with:\n          {setting}\n"
                ))

    def test_guard_does_not_borrow_next_steps_setting(self):
        self.assertTrue(workflow_violations(
            "      - uses: actions/setup-python@v7\n"
            "      - uses: actions/setup-python@v7\n"
            "        with:\n"
            f"          python-version-file: {VERSION_FILE}\n"
        ))

    def test_guard_handles_workflow_level_sequences(self):
        self.assertEqual(workflow_violations(
            "on:\n  schedule:\n    - cron: '0 * * * *'\n"
            "jobs:\n  check:\n    steps:\n"
            "      - uses: actions/checkout@v5\n"
            "      - uses: actions/setup-python@v7\n"
            "        with:\n"
            f"          python-version-file: {VERSION_FILE}\n"
        ), [])

    def test_guard_rejects_unchecked_inline_step(self):
        self.assertTrue(workflow_violations(
            "      - {uses: actions/setup-python@v7}\n"
        ))

    def test_guard_rejects_inline_override(self):
        self.assertTrue(workflow_violations(
            "      - uses: actions/setup-python@v7\n"
            "        with: {python-version: '3.12'}\n"
        ))

    def test_guard_ignores_commented_settings(self):
        self.assertEqual(workflow_violations(
            "# - uses: actions/setup-python@v7\n"
            "#   python-version: '3.12'\n"
        ), [])


if __name__ == "__main__":
    unittest.main()
