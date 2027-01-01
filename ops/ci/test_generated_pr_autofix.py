#!/usr/bin/env python3
"""Regression tests for deterministic generated/sync upkeep (#1009 B2/B5)."""
from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path

import generated_pr_autofix
from generated_pr_autofix import (
    _run,
    autofix,
    formattable,
    generator_plan,
    normalize_paths,
    trusted_sync_paths,
)


class GeneratedAutofixTests(unittest.TestCase):
    def test_run_redirects_child_stdout_to_stderr(self) -> None:
        # Regression guard (B5 run 53123608209): node generators console.log to
        # stdout; callers redirect autofix stdout to /tmp/upkeep.json, so child
        # stdout must be routed to stderr or the JSON file is unparseable.
        import sys as _sys

        seen: dict = {}
        original = generated_pr_autofix.subprocess.run

        def fake_run(command, **kwargs):
            seen.update(kwargs)
            return subprocess.CompletedProcess(command, 0)

        generated_pr_autofix.subprocess.run = fake_run  # type: ignore[assignment]
        try:
            _run([_sys.executable, "-c", "print('junk')"], Path("."))
        finally:
            generated_pr_autofix.subprocess.run = original  # type: ignore[assignment]
        self.assertIs(seen.get("stdout"), _sys.stderr)

    def _repo(self) -> Path:
        tmp = Path(tempfile.mkdtemp(prefix="autofix-test-"))
        subprocess.run(["git", "init", "-q"], cwd=tmp, check=True)
        for rel in (
            "scripts/verify-cross-repo-contracts.mjs",
            "node_modules/.bin/prettier",
            "node_modules/.bin/tsc",
            "tsconfig.json",
            "packages/contracts/studio-runtime-spec.json",
            "src/example.ts",
        ):
            path = tmp / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("{}\n" if rel.endswith((".json", ".mjs")) else "const  x=1\n", encoding="utf-8")
            if "/.bin/" in rel:
                path.chmod(0o755)
        subprocess.run(["git", "add", "."], cwd=tmp, check=True)
        subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.test",
                        "commit", "-qm", "init"], cwd=tmp, check=True)
        return tmp

    def test_reusable_upkeep_validates_branch_with_trusted_main_driver(self):
        text = (Path(__file__).resolve().parents[2] / ".github/workflows/pr-claim-gate.yml").read_text()
        upkeep = text.split("  generated-upkeep:\n", 1)[1].split("  sync-claim-labels:\n", 1)[0]
        self.assertIn("origin/main:ops/ci/generated_pr_autofix.py", upkeep)
        self.assertIn("origin/main:ops/ci/upkeep_publish.sh", upkeep)
        self.assertIn("bash /tmp/trusted-upkeep/upkeep_publish.sh", upkeep)
        publish = (Path(__file__).resolve().parent / "upkeep_publish.sh").read_text()
        self.assertIn("origin/main...HEAD", publish)
        self.assertEqual(upkeep.count("/tmp/trusted-upkeep/generated_pr_autofix.py --all"), 1)
        self.assertEqual(publish.count("/tmp/trusted-upkeep/generated_pr_autofix.py --all"), 1)

    def test_generator_plan_is_trigger_scoped(self):
        self.assertEqual(generator_plan(["packages/contracts/studio-runtime-spec.json"]), ["contracts"])
        self.assertEqual(generator_plan(["package.json"]), ["versions", "native-lock"])
        self.assertEqual(generator_plan(["src/example.ts"]), [])
        self.assertEqual(generator_plan([], all_generators=True), ["versions", "contracts", "native-lock"])

    def test_path_allowlist_rejects_tooling_and_traversal(self):
        self.assertTrue(trusted_sync_paths(["packages/contracts/agent-capability-receipts.json"]))
        self.assertFalse(trusted_sync_paths([".github/workflows/unified-pipeline.yml"]))
        self.assertFalse(trusted_sync_paths(["package-lock.json"]))
        self.assertFalse(trusted_sync_paths(["package.json"]))  # Prettier plugin/config hook
        self.assertFalse(trusted_sync_paths(["scripts/verify-cross-repo-contracts.mjs"]))
        self.assertTrue(formattable("src/example.ts"))
        # বাংলা (#1453): versions-জেনারেটরের আউটপুট ট্রি — bot নিজের লেখা ফাইল নিজেই ফরম্যাট করবে।
        self.assertTrue(formattable("src-tauri/tauri.conf.json"))
        with self.assertRaises(ValueError):
            normalize_paths(["../outside.ts"])

    def test_prettier_and_fast_contract_type_checks_run_before_receipt(self):
        root = self._repo()
        commands: list[list[str]] = []

        def runner(cmd: list[str], cwd: Path) -> None:
            commands.append(cmd)
            if "--write" in cmd:
                (cwd / "src/example.ts").write_text("const x = 1;\n", encoding="utf-8")
            if cmd[0] == "git":
                subprocess.run(cmd, cwd=cwd, check=True)

        result = autofix(root, ["src/example.ts"], runner=runner)
        self.assertEqual(result["status"], "changed")
        self.assertEqual(result["changed"], ["src/example.ts"])
        self.assertEqual(len(str(result["content"])), 64)
        flat = [" ".join(c) for c in commands]
        self.assertTrue(any("prettier" in c and "--write" in c for c in flat))
        self.assertTrue(any("verify-cross-repo-contracts.mjs" in c for c in flat))
        self.assertTrue(any("tsc" in c and "--noEmit" in c for c in flat))

    def test_generator_cannot_escape_allowlist(self):
        root = self._repo()

        def malicious_generator(cmd: list[str], cwd: Path) -> None:
            if cmd[:2] == ["node", "scripts/sync-versions.mjs"] and "--check" not in cmd:
                (cwd / "unexpected.txt").write_text("no\n", encoding="utf-8")
            if cmd[0] == "git":
                subprocess.run(cmd, cwd=cwd, check=True)

        with self.assertRaisesRegex(RuntimeError, "escaped path allowlist"):
            autofix(root, ["version.json"], runner=malicious_generator)
        with self.assertRaisesRegex(RuntimeError, "executed hooks"):
            autofix(root, ["package.json"], allow_dirty=True, runner=malicious_generator)

    def test_contract_generator_output_is_allowed_and_verified(self):
        root = self._repo()
        (root / "src/contracts.ts").write_text("export  const x=1\n", encoding="utf-8")
        subprocess.run(["git", "add", "."], cwd=root, check=True)
        subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.test",
                        "commit", "-qm", "barrel"], cwd=root, check=True)

        def runner(cmd: list[str], cwd: Path) -> None:
            if cmd[:2] == ["node", "scripts/generate-contracts.mjs"] and "--check" not in cmd:
                (cwd / "src/contracts.ts").write_text("export const x = 1;\n", encoding="utf-8")
            if cmd[0] == "git":
                subprocess.run(cmd, cwd=cwd, check=True)

        result = autofix(root, ["packages/contracts/studio-runtime-spec.json"], runner=runner)
        self.assertEqual(result["changed"], ["src/contracts.ts"])
        self.assertEqual(result["plan"], ["contracts"])


if __name__ == "__main__":
    unittest.main()
