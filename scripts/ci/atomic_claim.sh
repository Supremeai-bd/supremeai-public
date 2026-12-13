#!/usr/bin/env bash
# Atomic Mutex Claim — supremeai-public port (AGENTS.md Bootstrap step 4)
# ========================================================================
# Source: private Supremeai-bd/supremeai `scripts/ci/atomic_claim.sh` (GAP-01
# Claim-then-Verify pattern), adapted for this repository:
#   • GH_REPO default → Supremeai-bd/supremeai-public (GH_REPO env দিয়ে override)
#   • Claim marker watchdog-সাশ্রয়ী format: <!-- atomic-claim:issue=N,agent=A,ts=EPOCH,ttl=30m -->
#     (issue_lifecycle.py CLAIM regex এই suffix ছাড়া মানে না — ttl বাধ্যতামূলক)
#   • ৩০-মিনিট expiry সতর্কতা: Tower watchdog claim-এর ৩০ মিনিটের মধ্যে linked
#     open PR না পেলে status:unclaimed + no-pr করে দেয় (issue_lifecycle.py TTL)
#   • GSPQ sequence check কেবল তখনই যখন issue_queue_manager.py বিদ্যমান
#     (public repo-তে সেটি নেই — private-only)
#   • private-only steps (graphify blast-radius / wiring atlas / auto_sync) বাদ
#
# Usage:
#   scripts/ci/atomic_claim.sh <issue_number> <agent_name> [flags]
#     --skip-assign            বট/এজেন্ট assignee API পায় না হলে label-based lock
#     --force                  একাধিক active claim থাকলেও এগোনো (সতর্কতাসহ)
#     --status-label <label>   default: status:claimed (public vocabulary)
#     --touching-files "a,b"   claim comment-এ Scope Gate declaration
#     --create-branch          claim-এর পর deterministic branch create/checkout
#
# Exit codes: 0 = claimed (idempotent success included), 1 = race/blocked, 2 = usage

set -euo pipefail

SKIP_ASSIGN=false
FORCE=false
CREATE_BRANCH=false
STATUS_LABEL="status:claimed"
TOUCHING_FILES=""
BRANCH_NAME="${BRANCH_NAME:-}"
POSITIONAL=()
while [ $# -gt 0 ]; do
  case "$1" in
    --skip-assign|--skip-assign=true) SKIP_ASSIGN=true; shift ;;
    --force) FORCE=true; shift ;;
    --create-branch|--create-branch=true) CREATE_BRANCH=true; shift ;;
    --status-label) shift; STATUS_LABEL="${1:-status:claimed}"; shift ;;
    --status-label=*) STATUS_LABEL="${1#*=}"; shift ;;
    --touching-files) shift; TOUCHING_FILES="${1:-}"; shift ;;
    --touching-files=*) TOUCHING_FILES="${1#*=}"; shift ;;
    *) POSITIONAL+=("$1"); shift ;;
  esac
done
ISSUE_NUMBER="${POSITIONAL[0]:-}"
AGENT_NAME="${POSITIONAL[1]:-}"

if [ -z "$ISSUE_NUMBER" ] || [ -z "$AGENT_NAME" ]; then
  cat >&2 <<'EOF'
Usage: scripts/ci/atomic_claim.sh <issue_number> <agent_name> [flags]
  --skip-assign           Label-based lock (assignee API না পাওয়া গেলে)
  --force                 Active-claim নিষেধ উপেক্ষা (সতর্কতাসহ)
  --status-label <label>  default: status:claimed
  --touching-files "a,b"  Scope Gate declaration (claim comment-এ)
  --create-branch         claim-এর পর branch create/checkout
Examples:
  scripts/ci/atomic_claim.sh 588 arena-56498feb --touching-files "server.ts,src/server/routes/auth.ts"
  scripts/ci/atomic_claim.sh 590 agent-3 --skip-assign
EOF
  exit 2
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "ERROR: gh CLI not installed" >&2
  exit 2
fi

: "${GH_TOKEN:=$(gh auth token 2>/dev/null || true)}"
export GH_REPO="${GH_REPO:-Supremeai-bd/supremeai-public}"
: "${GH_TOKEN:?GH_TOKEN required -- run: gh auth login}"

# বাংলা (B5): কোনো label/assignee/comment write-এর আগে read-only runtime+permission+collision gate।
# এটি GET API ব্যবহার করে; #991–#994-এর মতো real probe issue কখনো তৈরি করে না।
python3 scripts/ci/agent_preflight.py \
  --issue "$ISSUE_NUMBER" --agent "$AGENT_NAME" --repo "$GH_REPO" \
  --touching-files "$TOUCHING_FILES" || {
  echo "❌ Agent preflight BLOCKED — claim বা probe issue কোনোটিই লেখা হয়নি।" >&2
  exit 1
}

# বাংলা: এক gh edit-এ add+opposite-remove; retry-তেও একই transition।
update_status_label() {
  local opposite="status:unclaimed"
  if [ "$STATUS_LABEL" = "status:unclaimed" ]; then
    opposite="status:claimed,status:in-progress"
  fi
  gh issue edit "$ISSUE_NUMBER" --add-label "$STATUS_LABEL" --remove-label "$opposite"
}

# ─── Pre-check 1: has-pr থাকলে PR ইতিমধ্যে আছে — duplicate claim নয় ───────
echo "🔍 Pre-checking issue #$ISSUE_NUMBER for existing claim / open PR..."
EXISTING_HAS_PR=$(gh issue view "$ISSUE_NUMBER" --json labels -q '.labels[].name' 2>/dev/null | grep -Fx 'has-pr' || true)
if [ -n "$EXISTING_HAS_PR" ]; then
  echo "❌ Issue #$ISSUE_NUMBER already has 'has-pr' — a PR exists for this issue."
  echo "Duplicate-claim prevention: aborting. আগে open PR দেখে নাও।"
  exit 1
fi

# ─── Pre-check 2: অন্য কোনো open PR কি এই ইস্যু রেফার করছে? ────────────────
# বাংলা: labels পুরনো/ভুল হতে পারে (#587-এর মতো) — তাই label নয়, live PR পড়ি।
OPEN_PR_FOR_ISSUE=$(gh pr list --state open --limit 50 --json number,body,title 2>/dev/null | python3 -c "
import json, sys, re
try:
    prs = json.load(sys.stdin)
except Exception:
    print(''); raise SystemExit
n = '$ISSUE_NUMBER'
pat = re.compile(r'(?i)\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)\s+(?:[\w.-]+/[\w.-]+)?#' + n + r'\b')
hits = [str(p['number']) for p in prs if pat.search((p.get('body') or '') + '\n' + (p.get('title') or '')) or ('#' + n) in (p.get('title') or '')]
print(' '.join(hits))
")
if [ -n "$OPEN_PR_FOR_ISSUE" ]; then
  echo "⚠️  Open PR(s) referencing issue #$ISSUE_NUMBER: $OPEN_PR_FOR_ISSUE"
  echo "Adding missing 'has-pr' label (backfill)..."
  gh issue edit "$ISSUE_NUMBER" --add-label 'has-pr' --remove-label 'no-pr' 2>/dev/null || true
  echo "❌ Duplicate-claim prevention: aborting claim."
  exit 1
fi

# ─── Pre-check 3: GSPQ sequence (কেবল যদি queue manager থাকে) ──────────────
if [ -f scripts/ci/issue_queue_manager.py ]; then
  echo "🚂 Checking sequential integrity for issue #$ISSUE_NUMBER..."
  if ! python3 scripts/ci/issue_queue_manager.py verify-claim --issue "$ISSUE_NUMBER"; then
    echo "❌ Sequential constraint violation — পূর্ববর্তী ইস্যু আগে claim/complete করো।"
    exit 1
  fi
fi

# ─── Pre-check 4: এক agent একটির বেশি active claim (soft, --force দিয়ে যাওয়া) ─
ACTIVE_CLAIMS=$(gh issue list --label "$STATUS_LABEL" --state open --json number,title,comments --limit 50 2>/dev/null || echo '[]')
MY_ACTIVE=$(echo "$ACTIVE_CLAIMS" | python3 -c "
import json, sys
try:
    issues = json.load(sys.stdin)
except Exception:
    print(''); raise SystemExit
me = '''$AGENT_NAME'''
def mine(c: str) -> bool:
    # বাংলা: শুধু আসল claim evidence — watchdog marker (expiry/release marker নয়)
    # বা claim comment-এর 'Agent:' লাইন। কেবল @mention হলে false-positive নয়।
    if 'atomic-claim:issue=' in c and f',agent={me},' in c:
        return True
    return ('Atomic Claim' in c) and (f'**Agent:** \`{me}\`' in c)
hits = []
for i in issues:
    for c in i.get('comments') or []:
        if mine(c.get('body') or ''):
            hits.append(f\"#{i['number']}: {(i.get('title') or '')[:60]}\")
            break
print('\n'.join(hits))
")
if [ -n "$MY_ACTIVE" ] && [ "$FORCE" != "true" ]; then
  echo "⚠️  You already have $STATUS_LABEL on these issues:"
  echo "$MY_ACTIVE" | sed 's/^/    /'
  echo "❌ Claim blocked. সম্পন্ন/release করে আয়, অথবা প্রয়োজনে --force।"
  exit 1
fi

EXISTING_ASSIGNEES=$(gh issue view "$ISSUE_NUMBER" --json assignees -q '.assignees[].login' 2>/dev/null || echo "")

# ─── Idempotency / race pre-check ────────────────────────────────────────
if [ "$SKIP_ASSIGN" = "true" ]; then
  EXISTING_LABELS=$(gh issue view "$ISSUE_NUMBER" --json labels -q '.labels[].name' 2>/dev/null || echo "")
  if echo "$EXISTING_LABELS" | grep -qFx "$STATUS_LABEL"; then
    EXISTING_COMMENTS=$(gh issue view "$ISSUE_NUMBER" --json comments -q '.comments[].body' 2>/dev/null || echo "")
    if echo "$EXISTING_COMMENTS" | grep -q "Atomic Claim.*$AGENT_NAME"; then
      update_status_label || exit 1
      echo "✅ Issue #$ISSUE_NUMBER already claimed by me ($AGENT_NAME) — idempotent success"
      exit 0
    fi
    echo "❌ Issue #$ISSUE_NUMBER already has '$STATUS_LABEL' (claimed by another agent) — race lost."
    exit 1
  fi
else
  if [ -n "$EXISTING_ASSIGNEES" ]; then
    if echo "$EXISTING_ASSIGNEES" | grep -qFx "$AGENT_NAME"; then
      update_status_label 2>/dev/null || exit 1
      echo "✅ Issue #$ISSUE_NUMBER already assigned to me ($AGENT_NAME) — idempotent success"
      exit 0
    fi
    echo "❌ Issue #$ISSUE_NUMBER already has assignee(s):"
    echo "$EXISTING_ASSIGNEES" | sed 's/^/  - /'
    echo "Claim failed — race lost."
    exit 1
  fi
fi

# ─── STEP 1: CLAIM (optimistic) ──────────────────────────────────────────
if [ "$SKIP_ASSIGN" = "true" ]; then
  echo "🎯 Bot mode (--skip-assign): assignee step বাদ, label-ই lock"
else
  echo "🎯 Claiming issue #$ISSUE_NUMBER as $AGENT_NAME..."
  gh issue edit "$ISSUE_NUMBER" --add-assignee "$AGENT_NAME" 2>&1 | sed 's/^/  /' || {
    echo "❌ Claim command failed"
    exit 1
  }
fi

# ─── STEP 2: VERIFY (Compare-And-Swap) ───────────────────────────────────
if [ "$SKIP_ASSIGN" != "true" ]; then
  echo "🔍 Verifying claim (CAS)..."
  sleep 1
  ASSIGNEES_JSON=$(gh issue view "$ISSUE_NUMBER" --json assignees)
  ASSIGNEE_COUNT=$(echo "$ASSIGNEES_JSON" | python3 -c "import json,sys;d=json.load(sys.stdin);print(len(d.get('assignees',[])))")
  FIRST_ASSIGNEE=$(echo "$ASSIGNEES_JSON" | python3 -c "import json,sys;d=json.load(sys.stdin);a=d.get('assignees',[]);print(a[0]['login'] if a else '')")
  echo "  assignees=$ASSIGNEE_COUNT first=$FIRST_ASSIGNEE"
  if [ "$FIRST_ASSIGNEE" != "$AGENT_NAME" ]; then
    echo "❌ Lost the race — first assignee is '$FIRST_ASSIGNEE', not me."
    gh issue edit "$ISSUE_NUMBER" --remove-assignee "$AGENT_NAME" 2>/dev/null || true
    exit 1
  fi
  if [ "$ASSIGNEE_COUNT" -gt 1 ]; then
    echo "⚠️ Multiple assignees ($ASSIGNEE_COUNT) — removing others (I claimed first)"
    OTHERS=$(echo "$ASSIGNEES_JSON" | python3 -c "
import json, sys
d = json.load(sys.stdin)
for a in d.get('assignees', []):
    if a['login'] != '''$AGENT_NAME''':
        print(a['login'])
")
    for other in $OTHERS; do
      gh issue edit "$ISSUE_NUMBER" --remove-assignee "$other" 2>/dev/null || true
    done
  fi
fi

# ─── STEP 3: LOCK — বিপরীত status একই transition-এ ───────────────────────
echo "🔒 Updating status label '$STATUS_LABEL'..."
update_status_label 2>&1 | sed 's/^/  /' || {
  echo "❌ Status label transition ব্যর্থ — claim সফল বলা যাবে না।"
  exit 1
}

# ─── STEP 3.5: POST-VERIFY (TOCTOU) ──────────────────────────────────────
echo "🔎 Post-verify: re-reading issue state..."
sleep 1
FINAL_JSON=$(gh issue view "$ISSUE_NUMBER" --json assignees,labels,title 2>/dev/null || echo "{}")
if [ "$SKIP_ASSIGN" != "true" ]; then
  ME_STILL=$(echo "$FINAL_JSON" | python3 -c "
import json, sys
d = json.load(sys.stdin)
print('yes' if any(a.get('login') == '''$AGENT_NAME''' for a in d.get('assignees', [])) else 'no')
")
  if [ "$ME_STILL" != "yes" ]; then
    echo "❌ Post-verify FAILED: evicted from assignees — releasing lock."
    gh issue edit "$ISSUE_NUMBER" --remove-label "$STATUS_LABEL" 2>/dev/null || true
    exit 1
  fi
fi
FINAL_HAS_LABEL=$(echo "$FINAL_JSON" | python3 -c "
import json, sys
d = json.load(sys.stdin)
print('yes' if any(l.get('name') == '''$STATUS_LABEL''' for l in d.get('labels', [])) else 'no')
")
if [ "$FINAL_HAS_LABEL" != "yes" ]; then
  echo "⚠️ status label missing after add — retrying once..."
  update_status_label 2>/dev/null || exit 1
fi
echo "  ✅ Post-verify passed"

# ─── STEP 4: Claim comment — watchdog marker + Touching files + expiry ───
CLAIM_EPOCH=$(date -u +%s)
CLAIM_TIME=$(date -u +'%Y-%m-%dT%H:%M:%SZ')

if [ -n "$TOUCHING_FILES" ]; then
  TF_SECTION="**Touching files:**
$(echo "$TOUCHING_FILES" | tr ',' '\n' | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//' | grep -v '^$' | sed 's/^/- \`/; s/$/\`/')"
else
  TF_SECTION="**Touching files:** _(ঘোষণা করো — --touching-files flag বা পরের কমেন্টে 'Touching files:' লাইন)_"
fi

if [ -n "${BRANCH_NAME:-}" ] && [[ "$BRANCH_NAME" != *"$ISSUE_NUMBER"* ]]; then
  echo "❌ BRANCH NAME VIOLATION: '$BRANCH_NAME' must contain issue number '$ISSUE_NUMBER'"
  gh issue edit "$ISSUE_NUMBER" --remove-label "$STATUS_LABEL" 2>/dev/null || true
  exit 1
fi

CLAIM_COMMENT="<!-- atomic-claim:issue=$ISSUE_NUMBER,agent=$AGENT_NAME,ts=$CLAIM_EPOCH,ttl=30m -->
🎯 **Atomic Claim — #$ISSUE_NUMBER**

- **Agent:** \`$AGENT_NAME\`
- **Claimed at:** $CLAIM_TIME
- **Branch:** \`${BRANCH_NAME:-not-yet-created}\`
- **Method:** Claim-then-Verify (CAS) + has-pr guard — \`scripts/ci/atomic_claim.sh\`

$TF_SECTION

⚠️ **৩০-মিনিট expiry নিয়ম:** এই claim-এর ৩০ মিনিটের মধ্যে এই ইস্যুতে linked **open PR** না খুললে Tower watchdog (\`issue_lifecycle.py\`) claim release করে \`status:unclaimed\` + \`no-pr\` করে দেয়। PR body-তে আলাদা লাইনে \`Fixes #$ISSUE_NUMBER\` রাখো — watchdog ও GitHub দুজনেই সেটাই link হিসেবে চেনে। PR খোলার সাথে সাথে \`has-pr\` লেবেল দাও (বা pr-claim-sync workflow স্বয়ংক্রিয়ভাবে দেবে)।"

gh issue comment "$ISSUE_NUMBER" --body "$CLAIM_COMMENT" 2>&1 | sed 's/^/  /' || true

# ─── STEP 5: optional branch ─────────────────────────────────────────────
if [ "$CREATE_BRANCH" = "true" ]; then
  if [ -z "${BRANCH_NAME:-}" ]; then
    SAFE_SLUG=$(echo "$ISSUE_NUMBER" | sed 's/[^0-9]//g')
    BRANCH_NAME="agent/${ISSUE_NUMBER}-${SAFE_SLUG}-work"
  fi
  echo "🌿 Creating/checking out branch: $BRANCH_NAME"
  if git rev-parse --verify "$BRANCH_NAME" >/dev/null 2>&1; then
    git checkout "$BRANCH_NAME"
  else
    git checkout -b "$BRANCH_NAME"
  fi
fi

echo "📌 REMINDER: PR খোলার সাথে সাথে:"
echo "   gh issue edit $ISSUE_NUMBER --add-label 'has-pr' --remove-label 'no-pr'"
echo "   PR body-তে আলাদা লাইনে 'Fixes #$ISSUE_NUMBER' রাখো (watchdog link-recognition)।"
echo "✅ Atomic claim successful — issue #$ISSUE_NUMBER owned by $AGENT_NAME (expires in 30m without PR)"
exit 0
