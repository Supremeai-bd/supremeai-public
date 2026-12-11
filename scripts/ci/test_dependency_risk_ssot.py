#!/usr/bin/env python3
"""বাংলা মন্তব্য: dependency policy SSOT, legacy-union golden ও runtime regression।"""

import copy
import fnmatch
import json
from pathlib import Path
import re
import subprocess
import tempfile
import unittest

from build_risk_regex import (
    DEPENDABOT_PATH, ROOT, build_regex, high_risk_patterns, load_policy, sync_dependabot,
)


# বাংলা মন্তব্য: refactor-পূর্ব regex ও specialized group union-এর স্বাধীন golden।
LEGACY_REGEX = re.compile(
    r"^(react|react-dom|react-is|@types/react|@types/react-dom|typescript|vite|vitest|"
    r"@vitejs/.*|@vitest/.*|next|eslint-config-next|@tauri-apps/.*|tauri|tauri-.*|"
    r"webpack|esbuild|rollup|@babel/.*|electron|prisma|@prisma/.*|node-fetch|undici|sharp|canvas)$"
)
LEGACY_PAIRS = {
    "react-ecosystem": ["react", "react-dom", "react-is", "@types/react", "@types/react-dom"],
    "vite-toolchain": ["vite", "vite-*", "@vitejs/*", "vitest", "@vitest/*"],
    "ts-node-toolchain": ["typescript", "@types/node"],
    "vscode-api": ["@types/vscode", "@vscode/*", "esbuild"],
    "tauri": ["tauri*", "@tauri-apps/*"],
}
STANDALONE = {
    "next", "eslint-config-next", "webpack", "rollup", "@babel/*", "electron", "prisma",
    "@prisma/*", "node-fetch", "undici", "sharp", "canvas",
}
WORKFLOW = ROOT / ".github/workflows/apply-dependabot-update.yml"


class TestDependencyRiskSSOT(unittest.TestCase):
    def setUp(self):
        self.policy = load_policy()
        self.dependabot = DEPENDABOT_PATH.read_text()

    def test_policy_is_legacy_union(self):
        self.assertEqual(self.policy["pairs"], LEGACY_PAIRS)
        self.assertEqual(set(self.policy["high_risk"]), STANDALONE)
        expected = STANDALONE.union(*map(set, LEGACY_PAIRS.values()))
        self.assertEqual(set(high_risk_patterns(self.policy)), expected)

    def test_dependabot_generated_patterns_are_current(self):
        self.assertEqual(sync_dependabot(self.dependabot, self.policy), self.dependabot)
        self.assertEqual(subprocess.run(
            ["python3", str(ROOT / "scripts/ci/build_risk_regex.py"), "--check"],
            capture_output=True, text=True,
        ).returncode, 0)

    def test_workflow_uses_generated_regex_only(self):
        workflow = WORKFLOW.read_text()
        self.assertEqual(workflow.count('HIGH_RISK_RE="$(python3 scripts/ci/build_risk_regex.py)"'), 1)
        self.assertNotRegex(workflow, r'''HIGH_RISK_RE\s*=\s*['"]\^''')
        self.assertIn('grep -qE "$HIGH_RISK_RE"', workflow)
        pipeline = (ROOT / ".github/workflows/unified-pipeline.yml").read_text()
        self.assertIn("python3 -m unittest discover -s scripts/ci -p 'test_*.py'", pipeline)

    def test_regex_golden_and_grep_ere_compatibility(self):
        corpus = {"lodash", "zod", "reactive", "preact", "nextjs", "my-react", "rollup-plugin-x"}
        for pattern in high_risk_patterns(self.policy):
            base = pattern.rstrip("*")
            for suffix in ("", "x", "plugin-react", "foo/bar", ".evil", "-extra"):
                value = base + suffix
                corpus.update((value, "prefix-" + value, value.upper()))
        for path in (ROOT / "package.json", ROOT / "packages/vscode-extension/package.json"):
            manifest = json.loads(path.read_text())
            corpus.update(manifest.get("dependencies", {}))
            corpus.update(manifest.get("devDependencies", {}))
        expected = sorted(name for name in corpus if LEGACY_REGEX.fullmatch(name) or any(
            fnmatch.fnmatchcase(name, p) for ps in LEGACY_PAIRS.values() for p in ps
        ))
        regex = build_regex(self.policy)
        self.assertEqual(sorted(name for name in corpus if re.fullmatch(regex, name)), expected)
        result = subprocess.run(["grep", "-E", regex], input="\n".join(sorted(corpus)) + "\n",
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines(), expected)

    def test_policy_change_updates_both_consumers(self):
        changed = copy.deepcopy(self.policy)
        changed["pairs"]["vite-toolchain"].append("new-vite-peer")
        self.assertIsNone(re.fullmatch(build_regex(self.policy), "new-vite-peer"))
        self.assertIsNotNone(re.fullmatch(build_regex(changed), "new-vite-peer"))
        rendered = sync_dependabot(self.dependabot, changed)
        self.assertEqual(rendered.replace("          - 'new-vite-peer'\n", ""), self.dependabot)
        self.assertEqual(sync_dependabot(rendered, changed), rendered)

    def test_drift_is_detected_and_repairable(self):
        drifted = self.dependabot.replace("          - 'react-dom'\n", "")
        self.assertNotEqual(drifted, self.dependabot)
        self.assertEqual(sync_dependabot(drifted, self.policy), self.dependabot)

    def test_unknown_missing_duplicate_or_inline_group_fails_closed(self):
        mutations = [
            self.dependabot.replace("react-ecosystem:", "unknown-pair:"),
            self.dependabot.replace("    groups:\n", "    groups:\n      unexpected:\n        patterns:\n          - 'surprise'\n", 1),
            self.dependabot.replace("      react-ecosystem:", "      react-copy:\n        patterns: ['react']\n      react-ecosystem:"),
            self.dependabot + "\n      react-ecosystem:\n        patterns:\n          - 'react'\n",
            self.dependabot.replace("        patterns:\n          - 'typescript'\n          - '@types/node'", "        patterns: ['typescript', '@types/node']"),
        ]
        for text in mutations:
            with self.subTest(text=text[-100:]), self.assertRaises(ValueError):
                sync_dependabot(text, self.policy)

    def test_invalid_policies_fail_closed(self):
        policies = [{}, {"high_risk": [], "pairs": {}}, {**self.policy, "extra": []}]
        for pattern in ("*", "", "foo|bar", "foo$", "foo**", "foo?", "foo\nbar", 42):
            policies.append({**self.policy, "high_risk": [pattern]})
        policies.append({**self.policy, "high_risk": ["react", "react"]})
        for policy in policies:
            with self.subTest(policy=policy), self.assertRaises(ValueError):
                build_regex(policy)

    def test_malformed_or_missing_policy_fails(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "policy.json"
            with self.assertRaises(OSError):
                load_policy(path)
            path.write_text("{broken")
            with self.assertRaises(ValueError):
                load_policy(path)

    def test_literal_dots_are_escaped(self):
        policy = {"high_risk": ["package.name"], "pairs": {"pair": ["@scope/*"]}}
        regex = build_regex(policy)
        self.assertIsNotNone(re.fullmatch(regex, "package.name"))
        self.assertIsNone(re.fullmatch(regex, "packageXname"))

    def test_real_workflow_shell_handles_group_members(self):
        text = WORKFLOW.read_text()
        block = text.split('          pkgs="$META_DEPS"', 1)[1].split('          case "$ut"', 1)[0]
        shell = 'set -euo pipefail\npkgs="$1"\nMETA_UPDATE_TYPE=version-update:semver-patch\n' + block + '\nprintf "%s" "$high"\n'
        for names, expected in (("lodash,zod", "0"), ("lodash,vite-plugin-react", "1"),
                                ("react,lodash", "1"), ("@types/node", "1"), ("tauri-utils", "1")):
            with self.subTest(names=names):
                result = subprocess.run(["bash", "-c", shell, "test", names], cwd=ROOT,
                                        capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout, expected)


if __name__ == "__main__":
    unittest.main()
