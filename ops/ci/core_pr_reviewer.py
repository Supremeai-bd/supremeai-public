"""core_pr_reviewer.py — advisory AI review for core-repo PRs (public runner).

Plan (Private-Core / Free-Compute, Phase 1): core stays private; a ~10s
lightweight dispatcher in core sends ``repository_dispatch`` to this repo;
this script runs on public's free minutes, reads the PR diff from the
runtime-checked-out core tree, asks an LLM for a short review, and posts
the verdict back to core as a **commit status** (Lane B). It never commits,
never writes core code, and needs no core secrets: only the public repo's
already-configured LLM keys (GROQ / GEMINI) and CORE_READ_PAT for the
status POST.

Safety: posture is always *advisory*. Missing keys, missing diff, or API
failure produce an honest ``neutral``/``error`` status — never a silent
pass. Payload stays small: the diff is capped (~24k chars) which is the
same truncation the Supabase-bound lane applies.

Usage (called from core-ci-runner.yml):
  python3 ops/ci/core_pr_reviewer.py \
      --core-dir "$RUNNER_TEMP/core" --pr-number 123 --sha abc...
Env: GROQ_API_KEY / GEMINI_API_KEY (public repo secrets), CORE_READ_PAT.
Exit 0 always except usage errors (advisory contract, like core's
ai_pr_review continue-on-error job).
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import urllib.request

CORE_REPO = "Supremeai-bd/supremeai"
MAX_DIFF_CHARS = 24000
MAX_REVIEW_CHARS = 1200


def _post_status(token: str, sha: str, state: str, description: str, target_url: str) -> None:
    body = json.dumps({
        "state": state,
        "context": "core-pr/ai-review (advisory)",
        "description": description[:140],
        "target_url": target_url,
    }).encode()
    req = urllib.request.Request(
        f"https://api.github.com/repos/{CORE_REPO}/statuses/{sha}",
        data=body, method="POST",
        headers={"Authorization": f"Bearer {token}",
                 "Accept": "application/vnd.github+json",
                 "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 - fixed GitHub API host
        resp.read()


def _git_diff(core_dir: str) -> str:
    """PR diff vs merge-base with main, capped. Empty on any failure."""
    try:
        base = subprocess.run(
            ["git", "-C", core_dir, "merge-base", "origin/main", "HEAD"],
            capture_output=True, text=True, timeout=60, check=False,
        ).stdout.strip()
        ref = base or "origin/main"
        out = subprocess.run(
            ["git", "-C", core_dir, "diff", f"{ref}..HEAD"],
            capture_output=True, text=True, timeout=120, check=False,
        )
        return (out.stdout or "")[:MAX_DIFF_CHARS]
    except Exception:  # noqa: BLE001 - advisory lane: never crash the gate
        return ""


def _changed_files(core_dir: str) -> list[str]:
    try:
        base = subprocess.run(
            ["git", "-C", core_dir, "merge-base", "origin/main", "HEAD"],
            capture_output=True, text=True, timeout=60, check=False,
        ).stdout.strip()
        out = subprocess.run(
            ["git", "-C", core_dir, "diff", "--name-only", f"{base or 'origin/main'}..HEAD"],
            capture_output=True, text=True, timeout=60, check=False,
        )
        return [ln for ln in (out.stdout or "").splitlines() if ln][:200]
    except Exception:  # noqa: BLE001
        return []


def _llm_review(diff: str, files: list[str]) -> str:
    prompt = (
        "You are a senior reviewer. Review this PR diff briefly: risks, "
        "bugs, security issues. Output <=150 words, plain text, no markdown "
        "tables. Changed files: " + ", ".join(files[:30]) + "\n\nDIFF:\n" + diff
    )
    groq = os.environ.get("GROQ_API_KEY", "").strip()
    if groq:
        payload = json.dumps({
            "model": os.environ.get("GROQ_MODEL", "llama-3.3-70b-versatile"),
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.2, "max_tokens": 400,
        }).encode()
        req = urllib.request.Request(
            "https://api.groq.com/openai/v1/chat/completions",
            data=payload, method="POST",
            headers={"Authorization": f"Bearer {groq}", "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=90) as resp:  # noqa: S310 - fixed API host
            data = json.loads(resp.read().decode())
        return data["choices"][0]["message"]["content"].strip()
    gemini = os.environ.get("GEMINI_API_KEY", "").strip()
    if gemini:
        payload = json.dumps({
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.2, "maxOutputTokens": 400},
        }).encode()
        req = urllib.request.Request(
            "https://generativelanguage.googleapis.com/v1beta/models/"
            "gemini-2.0-flash:generateContent?key=" + gemini,
            data=payload, method="POST",
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=90) as resp:  # noqa: S310 - fixed API host
            data = json.loads(resp.read().decode())
        return data["candidates"][0]["content"]["parts"][0]["text"].strip()
    raise RuntimeError("no LLM key configured (GROQ_API_KEY/GEMINI_API_KEY)")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--core-dir", required=True, help="Runtime checkout of Supremeai-bd/supremeai")
    ap.add_argument("--pr-number", required=True)
    ap.add_argument("--sha", required=True)
    ap.add_argument("--target-url", default="")
    args = ap.parse_args(argv)

    token = os.environ.get("CORE_READ_PAT", "").strip()
    summary = os.environ.get("GITHUB_STEP_SUMMARY", "")

    def emit(state: str, desc: str, body: str = "") -> None:
        text = f"core PR #{args.pr_number} AI review: {desc}"
        print(text)
        if summary:
            with open(summary, "a", encoding="utf-8") as fh:
                fh.write(f"## core-pr/ai-review\n\n{text}\n\n{body}\n")
        if token:
            try:
                _post_status(token, args.sha, state, text, args.target_url)
            except Exception as exc:  # noqa: BLE001 - advisory; log honestly
                print(f"status post failed: {exc}", file=sys.stderr)

    try:
        files = _changed_files(args.core_dir)
        diff = _git_diff(args.core_dir)
        if not diff:
            emit("neutral", "no diff available (advisory skip)")
            return 0
        review = _llm_review(diff, files)
        emit("success", review[:140].replace("\n", " "), review[:MAX_REVIEW_CHARS])
        return 0
    except Exception as exc:  # noqa: BLE001
        emit("error", f"review unavailable: {exc}"[:140])
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
