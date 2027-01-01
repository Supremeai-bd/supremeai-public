#!/usr/bin/env bash
# Generated-upkeep publish step (B5), extracted from pr-claim-gate.yml (#1172):
# YAML block indentation left heredoc terminators (PY/EOF) space-indented so
# they never matched, swallowing the rest of the script and failing every
# scheduled run at EOF. Plain .sh keeps terminators flush-left. The workflow
# executes the trusted-main copy from /tmp/trusted-upkeep (same pattern as
# generated_pr_autofix.py).
set -euo pipefail
FIXED='autofix/generated-upkeep'
# Fail with a clear gate message (not a bare JSONDecodeError traceback) when
# the autofix step left /tmp/upkeep.json missing/empty/non-JSON.
read_upkeep() {
  python3 -c 'import json,sys
try:
    print(json.load(open("/tmp/upkeep.json")).get(sys.argv[1], ""))
except Exception:
    sys.exit(1)' "$1"
}
UPKEEP_STATUS=$(read_upkeep status) || { echo '::error::/tmp/upkeep.json missing or invalid JSON (autofix detect step produced no parseable result)'; exit 1; }
if [ "$UPKEEP_STATUS" = clean ]; then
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
    DIGEST=$(read_upkeep content | cut -c1-12)
    BRANCH="$FIXED-$DIGEST"
  fi
  git checkout -B "$BRANCH" origin/main
fi
PYTHONPATH=/tmp/trusted-upkeep python3 /tmp/trusted-upkeep/generated_pr_autofix.py --all > /tmp/upkeep.json
if git diff --quiet origin/main && [ -z "$(git status --porcelain)" ]; then
  [ -z "$PR" ] || gh pr close "$PR" --repo "$GITHUB_REPOSITORY" --comment 'Main now contains identical canonical output; closing empty upkeep PR.'
  exit 0
fi
CONTENT=$(read_upkeep content)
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
     'GIT_CONFIG_VALUE_0': f'AUTHORIZATION: basic {auth}'}
subprocess.run(['git', 'push', '-u', 'origin', 'HEAD:refs/heads/' + os.environ['BRANCH']], check=True, env=env)
PY
if [ -n "$PR" ]; then
  BODY_JSON=$(python3 -c 'import json;print(json.dumps({"body": open("/tmp/upkeep-body.md", encoding="utf-8").read()}))')
  printf '%s' "$BODY_JSON" | gh api -X PATCH "repos/$GITHUB_REPOSITORY/pulls/$PR" --input - >/dev/null
else
  gh pr create --repo "$GITHUB_REPOSITORY" --base main --head "$BRANCH" --label auto-sync \
    --title 'chore(sync): deterministic generated upkeep' --body-file /tmp/upkeep-body.md
fi

