#!/usr/bin/env bash
# generated-upkeep (B5) publish lane — extracted from
# .github/workflows/pr-claim-gate.yml ("Reuse one bot branch/PR and publish
# non-forced" step) per #1172 Option 1 (peer: Supremeai-bd/supremeai#2691).
#
# Why the extraction: inside a YAML `run: |` block scalar every line keeps a
# 10-space common indent that YAML strips, but a heredoc terminator that lives
# inside an `if` body (12-space YAML indent) keeps 2 leading spaces after the
# strip. Bash only recognizes a flush-left terminator, so `PY`/`EOF` never
# terminate: the heredoc swallows the rest of the script, the `fi` is lost,
# and every scheduled run dies with
# `line 64: syntax error: unexpected end of file from 'if' command on line 11`.
# In a plain .sh file every terminator is flush-left (bash -n clean) and the
# YAML indentation problem cannot reappear.
#
# Contract (produced by the earlier steps of the generated-upkeep job):
#   /tmp/upkeep.json                              — report of
#     "Detect canonical drift on trusted main": {"status": clean|changed|noop,
#     "content": <sha256-hex>, ...}
#   /tmp/trusted-upkeep/generated_pr_autofix.py   — trusted origin/main extract
#   GH_TOKEN, GITHUB_REPOSITORY                   — runner env (push + gh CLI)
# Run with bash (mapfile / process substitution are bashisms).
set -euo pipefail

FIXED='autofix/generated-upkeep'

# Fail loud on an empty or invalid /tmp/upkeep.json (secondary observation in
# #1172: run 51292892103 consumed an empty report and the old inline
# `if [ "$(python3 -c ...)" = clean ]` silently swallowed the JSONDecodeError,
# taking the publish branch on a guess). Validate first, branch second.
if ! STATUS=$(python3 -c 'import json; print(json.load(open("/tmp/upkeep.json"))["status"])' 2>/dev/null); then
  echo '::error::/tmp/upkeep.json is empty or invalid JSON — "Detect canonical drift" produced no report (see #1172 secondary observation)'
  exit 1
fi
if [ "$STATUS" = clean ]; then
  echo 'Generated artifacts already canonical.'
  exit 0
fi

git reset --hard origin/main
mapfile -t OPEN < <(gh pr list --repo "$GITHUB_REPOSITORY" --head "$FIXED" --state open --json number --jq '.[].number')
[ "${#OPEN[@]}" -le 1 ] || { echo '::error::Multiple upkeep PRs; single-flight repair required'; exit 1; }
BRANCH="$FIXED" PR="${OPEN[0]:-}"

if [ -n "$PR" ]; then
  git fetch origin "$FIXED"
  git checkout -B "$FIXED" "origin/$FIXED"
  PYTHONPATH=/tmp/trusted-upkeep python3 - <<'PY'
import subprocess
from generated_pr_autofix import trusted_sync_paths
files = subprocess.check_output(['git', 'diff', '--name-only', 'origin/main...HEAD'], text=True).splitlines()
assert trusted_sync_paths(files), 'reused upkeep branch modifies tooling/hooks/out-of-allowlist paths'
PY
  git merge --no-edit origin/main
else
  if git ls-remote --exit-code --heads origin "$FIXED" >/dev/null 2>&1; then
    DIGEST=$(python3 -c 'import json;print(json.load(open("/tmp/upkeep.json"))["content"][:12])')
    BRANCH="$FIXED-$DIGEST"
  fi
  git checkout -B "$BRANCH" origin/main
fi

PYTHONPATH=/tmp/trusted-upkeep python3 /tmp/trusted-upkeep/generated_pr_autofix.py --all > /tmp/upkeep.json
# The refreshed report is consumed below — it must stay valid JSON (same rule).
python3 -c 'import json; json.load(open("/tmp/upkeep.json"))'

if git diff --quiet origin/main && [ -z "$(git status --porcelain)" ]; then
  [ -z "$PR" ] || gh pr close "$PR" --repo "$GITHUB_REPOSITORY" --comment 'Main now contains identical canonical output; closing empty upkeep PR.'
  exit 0
fi

CONTENT=$(python3 -c 'import json;print(json.load(open("/tmp/upkeep.json"))["content"])')
SOURCE=$(git rev-parse origin/main)
cat > /tmp/upkeep-body.md <<EOF
<!-- auto-sync-single-flight:v1:kind=generated;source=$GITHUB_REPOSITORY;source_sha=$SOURCE;content=$CONTENT; -->
## Deterministic generated upkeep (B5)
Trusted main generators + Prettier only; path allowlist and fast contract/type gates passed. Tracked operationally in #1009.
## Test Evidence
\`\`\`text
$(cat /tmp/upkeep.json)
\`\`\`
EOF

git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
if [ -n "$(git status --porcelain)" ]; then
  git add -A
  git commit -m 'chore(sync): refresh deterministic generated artifacts'
fi

BRANCH="$BRANCH" python3 - <<'PY'
import base64, os, subprocess
auth = base64.b64encode(f"x-access-token:{os.environ['GH_TOKEN']}".encode()).decode()
env = {**os.environ, 'GIT_CONFIG_COUNT': '1', 'GIT_CONFIG_KEY_0': 'http.https://github.com/.extraheader',
       'GIT_CONFIG_VALUE_0': f"AUTHORIZATION: basic {auth}"}
subprocess.run(['git', 'push', '-u', 'origin', 'HEAD:refs/heads/' + os.environ['BRANCH']], check=True, env=env)
PY

if [ -n "$PR" ]; then
  BODY_JSON=$(python3 -c 'import json;print(json.dumps({"body": open("/tmp/upkeep-body.md", encoding="utf-8").read()}))')
  printf '%s' "$BODY_JSON" | gh api -X PATCH "repos/$GITHUB_REPOSITORY/pulls/$PR" --input - >/dev/null
else
  gh pr create --repo "$GITHUB_REPOSITORY" --base main --head "$BRANCH" --label auto-sync \
    --title 'chore(sync): deterministic generated upkeep' --body-file /tmp/upkeep-body.md
fi
