#!/usr/bin/env python3
"""Fail-closed GitHub Actions SHA-pinning checker.

Usage:
  python3 ops/ci/check_actions_pinning.py --check [files...]
  python3 ops/ci/check_actions_pinning.py [files...]

`--check` ছাড়া কোনো file না দিলে `.github/workflows/*.yml|yaml` scan হয়।
Findings থাকলে exit 1 (আগের advisory আচরণ — সবসময় exit 0 — #1192 review-তে
false-sense-of-security হিসেবে চিহ্নিত হয়েছিল; `_fast-preflight.yml` এটাকে
blocking gate হিসেবে ডাকে, তাই এখন সত্যিকারের gate)।

Pinned মানে: `uses: owner/repo@<full 40-char commit SHA>` (এর পরে comment
থাকতে পারে)। Local path (`./...`) অনুমোদিত। Tag (`@v5`), branch (`@main`,
`@stable`) — সবই unpinned।
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

USES_RE = re.compile(r"^\s*-?\s*uses:\s*(\S+)")
PINNED_RE = re.compile(r"^[^@\s]+@[0-9a-f]{40}$")


def is_pinned(target: str) -> bool:
    if target.startswith("./"):
        return True
    if target.startswith("docker://"):
        return "@sha256:" in target
    return bool(PINNED_RE.match(target))


def find_unpinned(filepaths: list[str]) -> list[str]:
    findings: list[str] = []
    for filepath in filepaths:
        if not filepath.endswith((".yml", ".yaml")):
            continue
        with open(filepath, encoding="utf-8") as f:
            for line_num, line in enumerate(f, 1):
                m = USES_RE.match(line)
                if m and not is_pinned(m.group(1)):
                    findings.append(f"{filepath}:{line_num}: {line.strip()}")
    return findings


def default_workflow_files() -> list[str]:
    flows = sorted(Path(".github/workflows").glob("*.yml"))
    flows += sorted(Path(".github/workflows").glob("*.yaml"))
    return [str(p) for p in flows]


def main(argv: list[str] | None = None) -> int:
    if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    args = list(sys.argv[1:] if argv is None else argv)
    # `--check` শুধু explicit mode marker — file path হিসেবে গোনা হয় না
    # (আগের ভার্সনে `--check` filename হিসেবে skip হয়ে পুরো check-ই no-op ছিল)।
    paths = [a for a in args if a != "--check"]
    if not paths:
        paths = default_workflow_files()
    if not paths:
        print("[FAIL] [actions-pin-checker] No workflow files found to check.", file=sys.stderr)
        return 2

    try:
        findings = find_unpinned(paths)
    except OSError as exc:
        print(f"[FAIL] [actions-pin-checker] Cannot read workflow file: {exc}", file=sys.stderr)
        return 2

    for item in findings:
        print(f"[FAIL] [actions-pin-checker] Unpinned action in {item}")
        print("   Trap #95: Supply Chain Attack via Unpinned Action. Always use a full SHA.")

    if findings:
        print(
            f"\nFix: Replace tag/branch refs with exact commit SHAs "
            f"({len(findings)} unpinned use(s))."
        )
        return 1

    print(f"[OK] [actions-pin-checker] All actions SHA-pinned ({len(paths)} file(s) checked).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
