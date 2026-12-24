#!/usr/bin/env python3
"""Guard: every external GitHub Action in .github/workflows must be pinned
to a full commit SHA (optionally followed by a `# vX` version comment that
Dependabot uses to propose updates). Tag/branch pins (@v5, @stable) let a
compromised tag rewrite turn into code execution inside release jobs that
hold signing secrets — this test keeps new steps from reintroducing them.

Local actions (`./...`) and same-repo reusable workflows are exempt.
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOWS = ROOT / ".github" / "workflows"

USES_RE = re.compile(r"uses:\s*(\S+)")
SHA_RE = re.compile(r"@[0-9a-f]{40}$")


class WorkflowActionPinningTest(unittest.TestCase):
    def test_all_external_actions_are_sha_pinned(self) -> None:
        offenders: list[str] = []
        for path in sorted(WORKFLOWS.glob("*.yml")):
            for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
                match = USES_RE.search(line)
                if not match:
                    continue
                ref = match.group(1)
                if ref.startswith("./"):
                    continue  # local action / same-repo reusable workflow
                if not SHA_RE.search(ref):
                    offenders.append(f"{path.name}:{lineno}: {ref}")
        self.assertEqual(
            offenders,
            [],
            "Unpinned action refs (pin to full SHA + `# vX` comment):\n" + "\n".join(offenders),
        )


if __name__ == "__main__":
    unittest.main()
