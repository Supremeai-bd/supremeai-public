#!/usr/bin/env python3
"""AGENTS.md Claim / Scope / Collision Gate — public-repo implementation.

বাংলা মন্তব্য: AGENTS-এর gate টেবিল (rows: Claim Gate, Scope Gate, Collision Gate)
"CI (pr.yml)" বলে enforce করত, কিন্তু pr.yml কোথাও নেই — এই script সেই তিনটি gate
stdlib + REST (token) দিয়ে চালায়; `.github/workflows/pr-claim-gate.yml` এটাকে PR
events-এ কল করে।

Gate semantics (label-lie tolerant — #587-এর ধরনের stale label ভুল fail দেবে না):
  * Claim Gate   — PR-এর referenced OPEN issue-এ claim evidence আছে কিনা:
                   assignee | status:claimed/in-progress | claim marker/comment,
                   expiry/release marker-এর recency দিয়ে সত্য নির্ণয়।
                   Mirror issues (cross-repo-sync src= অন্য রো) ও bridge workorder
                   বাদ — claim তখন canonical পাশে বলবৎ (issue_lifecycle একইভাবে skip করে)।
  * Scope Gate   — claim comment-এর 'Touching files:' declaration-এর বাইরের ফাইল
                   PR-এ বদলালে FAIL (declaration না থাকলে note, fail নয়)।
  * Collision Gate — অন্য যেকোনো open PR-এর changed files-এর সাথে overlap থাকলে FAIL।

Exit: 0 = সব PASS, 1 = যেকোনো gate FAIL, 2 = usage/config error।
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

DEFAULT_REPO = "Supremeai-bd/supremeai-public"

# GitHub-recognised closing keyword যেকোনো জায়গায় (mid-line "Fixes #588 — ..." ধরে)
_REF_RE = re.compile(
    r"(?i)\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)\s+"
    r"(?:https://github\.com/([\w.-]+/[\w.-]+)/(?:issues|pull)/(\d+)"
    r"|([\w.-]+/[\w.-]+)?#(\d+))"
)

_CLAIM_MARKER_RE = re.compile(r"atomic-claim:issue=(\d+),agent=([\w.:-]+),ts=([^,\s]+)(?:,ttl=\d+m)?")
_EXPIRY_MARKER_RE = re.compile(r"atomic-claim-(?:expiry|release):issue=(\d+)")

MANAGED_STATUS = {"status:claimed", "status:in-progress", "status:unclaimed"}
LABEL_LIE_OK = MANAGED_STATUS  # label alone never blocks (recency decides)


def strip_noise(body: str) -> str:
    """বাংলা: code fence + HTML comment বাদ — reference extraction-এর আগে।"""
    text = re.sub(r"```.*?```", "", body, flags=re.S)
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    return text


def extract_issue_refs(body: str, repo: str = DEFAULT_REPO) -> set[int]:
    """PR/issue body থেকে same-repo issue numbers (closing-keyword form)।"""
    refs: set[int] = set()
    for m in _REF_RE.finditer(strip_noise(body or "")):
        if m.group(2):  # absolute URL form
            if m.group(1).lower() != repo.lower():
                continue
            refs.add(int(m.group(2)))
        else:
            if m.group(3) and m.group(3).lower() != repo.lower():
                continue
            refs.add(int(m.group(4)))
    return refs


def _label_names(issue: dict[str, Any]) -> set[str]:
    return {(_l["name"] if isinstance(_l, dict) else str(_l)) for _l in issue.get("labels", [])}


def is_mirror_issue(issue: dict[str, Any], repo: str = DEFAULT_REPO) -> bool:
    """cross-repo mirror copy? (src= অন্য রো → claim canonical পাশে বলবৎ)।"""
    m = re.search(r"cross-repo-sync:pair=[^,]+,src=([\w.-]+/[\w.-]+)#\d+", issue.get("body") or "")
    if not m:
        return False
    # src নিজের repo হলে এটাই canonical (public#588-এর মতো); অন্য রো হলে mirror copy
    return m.group(1).lower() != repo.lower()


BRIDGE_WORK_ORDER_PREFIX = "🌉 Bridge Work Order"
BRIDGE_QUEUE_LABEL = "bridge:queued"


def is_bridge_workorder(issue: dict[str, Any]) -> bool:
    """Tower bridge work order (label/title parity with sync_issue_cross_repo + legacy body markers)."""
    title = str(issue.get("title") or "").strip()
    if title.startswith(BRIDGE_WORK_ORDER_PREFIX) or BRIDGE_QUEUE_LABEL in _label_names(issue):
        return True
    b = issue.get("body") or ""
    return ("bridge-work-order" in b) or bool(re.search(r"workorder:", b, re.I))


def claim_evidence(issue: dict[str, Any], comments: list[dict[str, Any]]) -> tuple[bool, str]:
    """Label-lie tolerant claim判定: assignee > status label > marker recency।"""
    labels = _label_names(issue)
    assignees = [a.get("login", "") for a in issue.get("assignees", [])]
    if assignees:
        return True, f"assignee={','.join(assignees)}"
    if labels & {"status:claimed", "status:in-progress"}:
        return True, "label:" + ",".join(sorted(labels & {"status:claimed", "status:in-progress"}))

    latest_claim = ""
    latest_expiry = ""
    claim_how = ""
    for c in comments:
        b = c.get("body") or ""
        ts = c.get("created_at") or ""
        if _CLAIM_MARKER_RE.search(b) or (
            ("atomic-claim" in b or "Atomic Claim" in b or "lease:" in b)
            and "atomic-claim-expiry" not in b
            and "atomic-claim-release" not in b
            and "Claim expired" not in b
        ):
            if ts >= latest_claim:
                latest_claim = ts
                claim_how = "claim comment/marker"
        if _EXPIRY_MARKER_RE.search(b) or "Claim expired" in b or "atomic-claim-expiry" in b:
            if ts >= latest_expiry:
                latest_expiry = ts

    if latest_claim and latest_claim >= latest_expiry:
        return True, f"{claim_how} (newest, {latest_claim})"
    if latest_expiry:
        return False, f"claim released/expired at {latest_expiry} — re-claim first"
    return False, "no assignee, no status:claimed, no claim comment"


def parse_touching_files(comments: list[dict[str, Any]]) -> set[str]:
    """claim comment-এর 'Touching files:' declaration (শেষটাই কর্তৃকপ্রাপ্ত)।"""
    declared: set[str] = set()
    for c in comments:
        body = c.get("body") or ""
        if "touching files" not in body.lower():
            continue
        found: set[str] = set()
        lines = body.splitlines()
        i = 0
        while i < len(lines):
            line = lines[i]
            if "touching files" in line.lower():
                after = line.split(":", 1)[1] if ":" in line else ""
                after = after.replace("*", "").strip()
                if after:
                    for part in re.split(r"[,\n]", after):
                        part = part.strip().strip("`").strip()
                        if part and not part.startswith("_"):
                            found.add(part)
                # পরবর্তী bullet লাইনগুলো (- `path`)
                j = i + 1
                while j < len(lines) and lines[j].strip().startswith("-"):
                    m = re.search(r"`([^`]+)`", lines[j])
                    if m:
                        found.add(m.group(1).strip())
                    j += 1
                i = j
                continue
            i += 1
        if found:
            declared = found  # শেষ declaration জয়ী
    return declared


def scope_violations(declared: set[str], changed: list[str]) -> list[str]:
    """declared ছাড়া ফাইল PR-এ বদলালে violation (dir prefix চলবে)।"""
    if not declared:
        return []
    viol: list[str] = []
    for f in changed:
        norm = f.lstrip("./")
        ok = False
        for d in declared:
            d = d.strip().lstrip("./")
            if not d:
                continue
            if norm == d or norm.startswith(d.rstrip("/") + "/"):
                ok = True
                break
        if not ok:
            viol.append(norm)
    return viol


def collision_overlaps(
    own_files: list[str], other_prs: dict[int, list[str]]
) -> dict[int, list[str]]:
    own = {f.lstrip("./") for f in own_files}
    out: dict[int, list[str]] = {}
    for num, files in other_prs.items():
        inter = sorted(own & {f.lstrip("./") for f in files})
        if inter:
            out[num] = inter
    return out


# ── Trusted sync single-flight (Public #1009 B2) ─────────────────────────

_SYNC_MARKER_RE = re.compile(
    r"<!--\s*auto-sync-single-flight:v1:kind=(?P<kind>patch|mirror|generated);"
    r"source=(?P<source>[\w.-]+/[\w.-]+);source_sha=(?P<sha>[0-9a-fA-F]{7,64}|-);"
    r"content=(?P<content>[0-9a-f]{16,64});\s*-->"
)
_MIRROR_TITLE_RE = re.compile(
    r"^chore\(mirror\): sync from (?P<source>[\w.-]+/[\w.-]+)@(?P<sha>[0-9a-fA-F]{7,64}) \[skip-mirror-sync\]$"
)
_SYNC_RANK = {"generated": 1, "mirror": 2, "patch": 3}


def trusted_sync_identity(pr: dict[str, Any], repo: str = DEFAULT_REPO) -> dict[str, str] | None:
    """শুধু machine contract + bot-owned ref + auto-sync label; human PR এতে আসে না।

    #1003/#1004-era PAT PR-এর author human login হলেও exact legacy branch/title/body
    contract ছাড়া গ্রহণ করা হয় না। Identity ছাড়াও content proof বাধ্যতামূলক।
    """
    if "auto-sync" not in _label_names(pr):
        return None
    head = pr.get("head") or {}
    if (head.get("repo") or {}).get("full_name") != repo:
        return None
    branch = str(head.get("ref") or "")
    title = str(pr.get("title") or "").strip()
    body = str(pr.get("body") or "")
    marker = _SYNC_MARKER_RE.search(body)
    if marker:
        expected = {"patch": "sync/", "mirror": "mirror/", "generated": "autofix/"}[marker.group("kind")]
        if not branch.startswith(expected):
            return None
        return {"kind": marker.group("kind"), "source": marker.group("source"),
                "source_sha": marker.group("sha").lower(), "content": marker.group("content")}
    mirror = _MIRROR_TITLE_RE.match(title)
    if branch == "mirror/private-to-public" and mirror and "Automated bi-directional mirror sync" in body:
        return {"kind": "mirror", "source": mirror.group("source"),
                "source_sha": mirror.group("sha").lower(), "content": "legacy-mirror"}
    if (re.fullmatch(r"sync/patch-[0-9a-f]{24}", branch)
            and title == f"chore(sync): automated cross-repo patch from {body.split('`')[1] if '`' in body else ''}"
            and body.startswith("## Automated Cross-Repo Patch Synchronization\n")):
        return {"kind": "patch", "source": body.split("`")[1], "source_sha": "-",
                "content": branch.removeprefix("sync/patch-")}
    return None


def _changed_manifest(repo: str, pr: dict[str, Any]) -> dict[str, str] | None:
    """Changed file → head blob SHA; >30 files/unreadable metadata = fail closed।"""
    files = api_paged(repo, f"/repos/{repo}/pulls/{int(pr['number'])}/files")
    head = str((pr.get("head") or {}).get("sha") or "")
    if not files or len(files) > 30 or not re.fullmatch(r"[0-9a-fA-F]{40}", head):
        return None
    out: dict[str, str] = {}
    for item in files:
        path = str(item.get("filename") or "")
        if not path or path.startswith("/") or ".." in path.split("/"):
            return None
        if item.get("status") == "removed":
            out[path] = "removed"
            continue
        meta = api(repo, "GET", f"/repos/{repo}/contents/{urllib.parse.quote(path)}?ref={head}")
        if not isinstance(meta, dict) or not meta.get("sha"):
            return None
        out[path] = str(meta["sha"])
    return out


def is_dependabot_lockfile_pair(
    left: dict[str, Any], right: dict[str, Any], overlapping_files: list[str]
) -> bool:
    """দুটি Dependabot PR কেবল manifest/lockfile-এ ওভারল্যাপ করলে কৃত্রিম Collision FAIL নয়।

    কেন: `.github/dependabot.yml` আলাদা গ্রুপের জন্য সমান্তরাল PR খোলে (`safe-patch`,
    `safe-minor`, `vite-toolchain`)। একটি মার্জ হলে GitHub/Dependabot বাকিগুলো স্বয়ংক্রিয়ভাবে
    রিবেস করে, তাই এখানে কৃত্রিমভাবে `Claim · Scope · Collision Gate` লাল করার কোনো কারণ নেই।
    """
    dependabot_lock_manifests = {
        "package.json",
        "package-lock.json",
        "npm-shrinkwrap.json",
        "src-tauri/Cargo.toml",
        "src-tauri/Cargo.lock",
        "packages/vscode-extension/package.json",
        "packages/vscode-extension/package-lock.json",
        "packages/contracts/package.json",
        "packages/contracts/package-lock.json",
    }
    for candidate in (left, right):
        login = ((candidate.get("user") or {}).get("login") or "").lower()
        branch = str((candidate.get("head") or {}).get("ref") or "")
        if login != "dependabot[bot]" or not branch.startswith("dependabot/"):
            return False
    return bool(overlapping_files) and set(overlapping_files).issubset(dependabot_lock_manifests)


def equivalent_sync_prs(
    repo: str,
    left: dict[str, Any],
    right: dict[str, Any],
    manifests: dict[int, dict[str, str] | None] | None = None,
) -> tuple[bool, str]:
    """Arbitrary close নয়: same base + exact complete file set + identical head blobs।"""
    if not trusted_sync_identity(left, repo) or not trusted_sync_identity(right, repo):
        return False, "not_trusted_sync_pair"
    if ((left.get("base") or {}).get("ref") != "main"
            or (left.get("base") or {}).get("sha") != (right.get("base") or {}).get("sha")):
        return False, "base_mismatch"
    manifests = manifests if manifests is not None else {}
    lm = manifests.get(left["number"]) if left["number"] in manifests else _changed_manifest(repo, left)
    rm = manifests.get(right["number"]) if right["number"] in manifests else _changed_manifest(repo, right)
    if manifests is not None:
        manifests[left["number"]], manifests[right["number"]] = lm, rm
    if not lm or not rm:
        return False, "manifest_unavailable"
    if lm != rm:
        return False, "head_content_differs"
    digest = hashlib.sha256(json.dumps(lm, sort_keys=True).encode()).hexdigest()
    return True, digest


def _sync_winner(prs: list[dict[str, Any]], repo: str) -> dict[str, Any]:
    """Patch lifecycle > mirror > generated; একই kind-এ নতুন PR পুরোনোটিকে supersede করে।"""
    return max(prs, key=lambda p: (_SYNC_RANK[trusted_sync_identity(p, repo)["kind"]], int(p["number"])))  # type: ignore[index]


def run_single_flight(pr_number: int, repo: str, apply: bool = False) -> int:
    current = api(repo, "GET", f"/repos/{repo}/pulls/{pr_number}")
    if not isinstance(current, dict) or current.get("state") != "open":
        print(json.dumps({"status": "noop", "reason": "not_open"}))
        return 0
    if not trusted_sync_identity(current, repo):
        print(json.dumps({"status": "noop", "reason": "not_trusted_sync_pr"}))
        return 0
    manifests: dict[int, dict[str, str] | None] = {}
    peers = []
    for other in api_paged(repo, f"/repos/{repo}/pulls?state=open"):
        if other.get("number") == pr_number or not trusted_sync_identity(other, repo):
            continue
        same, _ = equivalent_sync_prs(repo, current, other, manifests)
        if same:
            peers.append(other)
    if not peers:
        print(json.dumps({"status": "noop", "reason": "no_identical_sync_peer"}))
        return 0
    group = [current, *peers]
    winner = _sync_winner(group, repo)
    _, digest = equivalent_sync_prs(repo, current, peers[0], manifests)
    losers = [p for p in group if p["number"] != winner["number"]]
    receipt = f"auto-sync-superseded:winner={winner['number']},content={digest[:16]}"
    for loser in losers:
        number = int(loser["number"])
        print(json.dumps({"status": "would_close" if not apply else "closing",
                          "pr": number, "winner": winner["number"], "content_sha256": digest}))
        if not apply:
            continue
        fresh = api(repo, "GET", f"/repos/{repo}/pulls/{number}")
        if not fresh or fresh.get("state") != "open":
            continue
        # Close-এর ঠিক আগে base/head/content পুনরায় পড়ি; concurrent edit হলে কিছু বন্ধ করি না।
        if (fresh.get("head") or {}).get("sha") != (loser.get("head") or {}).get("sha"):
            print(f"::notice::PR #{number} head changed; refusing stale supersession")
            continue
        same, _ = equivalent_sync_prs(repo, fresh, winner)
        if not same:
            print(f"::notice::PR #{number} content proof changed; kept open")
            continue
        comments = api_paged(repo, f"/repos/{repo}/issues/{number}/comments")
        if not any(receipt in str(c.get("body") or "") for c in comments):
            api(repo, "POST", f"/repos/{repo}/issues/{number}/comments", {"body": (
                f"<!-- {receipt} -->\n"
                f"🔁 **Single-flight sync:** এই PR ও #{winner['number']}-এর base, সম্পূর্ণ file set "
                f"এবং প্রতিটি head blob হুবহু এক (`sha256:{digest[:16]}…`)। "
                f"Patch/mirror lifecycle winner **#{winner['number']}**; তাই শুধু এই duplicate bot PR বন্ধ।"
            )})
        api(repo, "PATCH", f"/repos/{repo}/pulls/{number}", {"state": "closed"})
    return 0


# ── Verification Gate (AGENTS: Test Evidence ছাড়া PR BLOCK) ──────────────


def is_exempt_from_evidence(pr: dict[str, Any]) -> bool:
    """bot/auto-sync PR-তে Test Evidence থাকে না — exempt (row-এর বিপরীত লাল এড়াতে)।"""
    author = ((pr.get("user") or {}).get("login") or "").lower()
    title = pr.get("title") or ""
    body = pr.get("body") or ""
    if author.endswith("[bot]") or author in {"github-actions", "dependabot"}:
        return True
    if "cross-repo-sync:pair=" in body or "auto-sync" in title.lower():
        return True
    if title.startswith(("chore(sync)", "chore(deps)", "fix(sync)", "chore(mirror):")):
        return True
    return False


def verification_gate(body: str) -> str | None:
    """'## Test Evidence' heading + code fence না থাকলে failure reason।"""
    text = body or ""
    idx = text.find("## Test Evidence")
    if idx < 0:
        return (
            "Verification Gate FAIL: PR body-তে '## Test Evidence' সেকশন নেই — "
            "`ops/ci/capture_test_evidence.sh` চালিয়ে output বসাও।"
        )
    if "```" not in text[idx:]:
        return (
            "Verification Gate FAIL: '## Test Evidence'-এর পরে code fence "
            "(টেস্ট লগ/কমান্ড আউটপুট) নেই।"
        )
    return None


# ── Discovery Disclosure Gate (AGENTS: discovery-marker + bug/vuln combo) ─

_DISCOVERY_MARKER = re.compile(
    # বাংলা: শেষে \b দেব না — মাত্রা (Mn category) \w নয়, তাই \b মিলবে না।
    r"(?i)(?:\b(?:discovered|discover|found|finding)\b|পাওয়া\s*গেছে|আবিষ্কার(?:\s*করা|গেছে)?)"
)
_DISCOVERY_SEVERITY = re.compile(
    r"(?i)\b(bug|vulnerability|vuln|root[\s-]?cause|CVE-\d{4}-\d+)\b"
)
_DISCOVERY_REF = re.compile(r"(?i)discovery\s*issue\s*:?\s*#\d+")


def discovery_gate(body: str) -> str | None:
    """এক লাইনে marker+severity combo থাকলে 'Discovery issue: #N' রেফারেন্স বাধ্যতামূলক।

    Conservative: পুরো body নয়, একই লাইনে দুটো থাকলেই (bilingual prose-তে
    'found' + 'bug' আলাদা বাক্যে থাকলে false-positive নয়)।
    """
    text = body or ""
    if _DISCOVERY_REF.search(text):
        return None
    for line in text.splitlines():
        if _DISCOVERY_MARKER.search(line) and _DISCOVERY_SEVERITY.search(line):
            return (
                "Discovery Disclosure Gate FAIL: এক লাইনে discovery-marker + "
                "bug/vulnerability/root-cause আছে কিন্তু 'Discovery issue: #N' "
                "রেফারেন্স নেই — আলাদা discovery issue খুলে reference দাও "
                "(নয়তো wordingটা neutral করো)।"
            )
    return None


# ── Self-Merge Gate (AGENTS: নিজের PR নিজে merge → signal) ──────────────


OWNER_EXEMPT_LOGINS = frozenset({"paykaribazaronline"})


def self_merge_violation(pr: dict[str, Any]) -> str | None:
    """closed+merged PR-এ merged_by == author হলে reason (repo owner exempt)।"""
    if pr.get("state") != "closed" or not pr.get("merged"):
        return None
    author = ((pr.get("user") or {}).get("login") or "").lower()
    if author in OWNER_EXEMPT_LOGINS:
        return None
    merger = ((pr.get("merged_by") or {}).get("login") or "").lower()
    if author and merger and author == merger:
        return (
            f"Self-Merge Gate: PR #{pr.get('number')} author `{author}` নিজেই merge করেছে — "
            "AGENTS Self-Merge Gate অনুযায়ী দ্বিতীয় দৃষ্টি/approve ছাড়া merge নিষিদ্ধ।"
        )
    return None


# ── REST helpers (issue_lifecycle.py-এর মতো urllib; gh CLI নয়) ──────────


def _token() -> str:
    tok = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""
    if not tok:
        print("ERROR: GH_TOKEN/GITHUB_TOKEN not set", file=sys.stderr)
        raise SystemExit(2)
    return tok


def api(repo: str, method: str, path: str, payload: dict[str, Any] | None = None) -> Any:
    url = f"https://api.github.com{path}"
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {_token()}",
            "Accept": "application/vnd.github+json",
            "User-Agent": "supremeai-pr-claim-gate",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise


def api_paged(repo: str, path: str, per_page: int = 100, max_pages: int = 10) -> list[Any]:
    sep = "&" if "?" in path else "?"
    out: list[Any] = []
    for page in range(1, max_pages + 1):
        chunk = api(repo, "GET", f"{path}{sep}per_page={per_page}&page={page}")
        if not isinstance(chunk, list) or not chunk:
            break
        out.extend(chunk)
        if len(chunk) < per_page:
            break
    return out


def run_gate(pr_number: int, repo: str) -> int:
    pr = api(repo, "GET", f"/repos/{repo}/pulls/{pr_number}")
    if not pr:
        print(f"ERROR: PR #{pr_number} not found in {repo}", file=sys.stderr)
        return 2
    if pr.get("state") != "open":
        print(f"PR #{pr_number} is {pr.get('state')} — gate skipped.")
        return 0
    if (pr.get("head", {}).get("repo") or {}).get("full_name") != repo:
        print("Fork PR — token scope limited; gate skipped (advisory).")
        return 0

    body = pr.get("body") or ""
    refs = sorted(extract_issue_refs(body, repo))
    changed = [f["filename"] for f in api_paged(repo, f"/repos/{repo}/pulls/{pr_number}/files")]

    problems: list[str] = []
    notes: list[str] = []
    declared: set[str] = set()

    if not refs:
        notes.append("no linked-issue references in PR body — Claim/Scope gates n/a")
    for num in refs:
        issue = api(repo, "GET", f"/repos/{repo}/issues/{num}")
        if not issue:
            notes.append(f"#{num}: not found — skipped")
            continue
        if "pull_request" in issue:
            notes.append(f"#{num} is a PR — skipped")
            continue
        if issue.get("state") != "open":
            notes.append(f"#{num} closed — skipped")
            continue
        if is_bridge_workorder(issue):
            notes.append(f"#{num} bridge workorder — claim lives in workorder, skipped")
            continue
        if is_mirror_issue(issue, repo):
            notes.append(f"#{num} cross-repo mirror — claim enforced canonical-side, skipped")
            continue
        if "type:ledger" in _label_names(issue):
            notes.append(f"#{num} type:ledger — skipped")
            continue

        comments = api_paged(repo, f"/repos/{repo}/issues/{num}/comments")
        ok, why = claim_evidence(issue, comments)
        if ok:
            notes.append(f"#{num}: claim OK ({why})")
        else:
            # বাংলা মন্তব্য (owner-approved 2026-12-24): Claim Gate এখন advisory/warning-only,
            # PR ব্লক করবে না।
            notes.append(
                f"⚠ [advisory] Claim Gate WARN #{num}: {why} — "
                f"আগে claim করো (`ops/ci/atomic_claim.sh {num} <agent>`), তারপর PR।"
            )
        d = parse_touching_files(comments)
        if d:
            declared |= d
        else:
            notes.append(f"#{num}: no 'Touching files:' declaration — Scope Gate skipped for it")

    if declared:
        viol = scope_violations(declared, changed)
        if viol:
            problems.append(
                "Scope Gate FAIL: claim-এর 'Touching files:' ছাড়া ফাইল বদলানো হয়েছে: "
                + ", ".join(viol)
                + " — claim comment-এ declare করো বা scope সংকুচিত করো।"
            )
        else:
            notes.append(f"Scope Gate OK ({len(changed)} files within declaration)")
    elif refs:
        notes.append("Scope Gate: no declaration found anywhere — skipped (advisory)")

    # Collision Gate — human/agent overlap সবসময় ব্লক; শুধু content-proven sync pair single-flight।
    others: dict[int, list[str]] = {}
    open_by_number: dict[int, dict[str, Any]] = {}
    for opr in api_paged(repo, f"/repos/{repo}/pulls?state=open"):
        on = opr.get("number")
        if not on or on == pr_number:
            continue
        open_by_number[int(on)] = opr
        files = [f["filename"] for f in api_paged(repo, f"/repos/{repo}/pulls/{on}/files")]
        others[on] = files
    overlaps = collision_overlaps(changed, others)
    sync_manifests: dict[int, dict[str, str] | None] = {}
    for on, files in sorted(overlaps.items()):
        other = open_by_number[on]
        same, proof = equivalent_sync_prs(repo, pr, other, sync_manifests)
        if same:
            notes.append(f"Collision Gate: PR #{on} identical trusted sync content ({proof[:12]}) — single-flight lane")
            continue
        if is_dependabot_lockfile_pair(pr, other, files):
            notes.append(f"Collision Gate: PR #{on} parallel Dependabot manifest/lockfile update — auto-rebased by Dependabot")
            continue
        draft = " (draft)" if other.get("draft") else ""
        shown = ", ".join(files[:6]) + ("…" if len(files) > 6 else "")
        problems.append(f"Collision Gate FAIL: PR #{on}{draft} এর সাথে overlap: {shown}")
    if not overlaps:
        notes.append(f"Collision Gate OK (checked {len(others)} other open PR(s))")

    # Verification Gate (Test Evidence) — advisory warning (CI নিজেই টেস্ট যাচাই করে)
    # বাংলা মন্তব্য: PR body-তে '## Test Evidence' না থাকলে হার্ড-ব্লক না করে advisory warning দেখানো হবে,
    # কারণ প্রকৃত টেস্ট ভেরিফিকেশন GitHub Actions CI নিজেই চালায়।
    if is_exempt_from_evidence(pr):
        notes.append("Verification Gate: bot/auto-sync PR — evidence exempt")
    else:
        v = verification_gate(body)
        if v:
            notes.append(f"⚠ [advisory] {v}")
        else:
            notes.append("Verification Gate OK ('## Test Evidence' + fence present)")

    # Discovery Disclosure Gate
    d = discovery_gate(body)
    if d:
        problems.append(d)
    else:
        notes.append("Discovery Disclosure Gate OK (no undislosed discovery-marker combo)")

    print(f"## PR Claim/Scope/Collision/Verification Gate — PR #{pr_number}")
    for n in notes:
        print(f"  · {n}")
    if problems:
        print()
        for p in problems:
            print(f"  ✗ {p}")
        print(f"\nGATE FAILED ({len(problems)} problem(s))")
        return 1
    print("\nGATE PASSED")
    return 0


def run_self_merge_check(pr_number: int, repo: str) -> int:
    """Self-Merge Gate: closed+merged event-এ author==merger হলে FAIL + comment।"""
    pr = api(repo, "GET", f"/repos/{repo}/pulls/{pr_number}")
    if not pr:
        print(f"ERROR: PR #{pr_number} not found", file=sys.stderr)
        return 2
    reason = self_merge_violation(pr)
    if not reason:
        print(f"PR #{pr_number}: no self-merge (state={pr.get('state')}) — OK")
        return 0
    print(reason)
    try:
        api(
            repo,
            "POST",
            f"/repos/{repo}/issues/{pr_number}/comments",
            {
                "body": (
                    f"⚠️ {reason}\n\n"
                    "> AGENTS gate table (Self-Merge): নিজের PR নিজে approve/merge করা ব্লক। "
                    "এটি একটি post-merge signal — ভবিষ্যতে merge অন্য collaborator/queue দিয়ে হবে।"
                )
            },
        )
    except Exception as exc:  # comment ব্যর্থ gate result বদলাবে না
        print(f"(comment failed: {exc})", file=sys.stderr)
    return 1


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="AGENTS PR gates (claim/scope/collision/verification/discovery/self-merge)")
    ap.add_argument("--pr", type=int, required=True, help="PR number")
    ap.add_argument("--repo", default=os.environ.get("GITHUB_REPOSITORY") or DEFAULT_REPO)
    ap.add_argument(
        "--self-merge",
        action="store_true",
        help="closed-event Self-Merge Gate mode (default: open-PR gates)",
    )
    ap.add_argument("--sync-single-flight", action="store_true",
                    help="Content-proven trusted sync PR supersession (dry-run unless --apply)")
    ap.add_argument("--apply", action="store_true", help="Apply single-flight close + receipt")
    args = ap.parse_args(argv)
    if args.sync_single_flight:
        return run_single_flight(args.pr, args.repo, apply=args.apply)
    if args.self_merge:
        return run_self_merge_check(args.pr, args.repo)
    return run_gate(args.pr, args.repo)


if __name__ == "__main__":
    sys.exit(main())
