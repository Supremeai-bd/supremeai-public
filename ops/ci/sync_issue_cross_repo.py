#!/usr/bin/env python3
"""
ops/ci/sync_issue_cross_repo.py — Real-time Cross-Repo Issue & Label Sync + 4-Layer Duplicate Guard.

বাংলা মন্তব্য:
  ইস্যু #310 (পিয়ার: Supremeai-bd/supremeai#1071) অনুসারে দুই রেপোর (`Supremeai-bd/supremeai` SSOT
  এবং `Supremeai-bd/supremeai-public` মিরর) মধ্যে রিয়েল-টাইম ইস্যু সিঙ্ক, প্রায়োরিটি/স্ট্যাটাস লেবেল সিঙ্ক,
  ক্রস-ভিজিবিলিটি সিক্রেট স্যানিটাইজেশন, দ্বিভাষিক (বাংলা+ইংরেজি) ডুপ্লিকেট শনাক্তকরণ (similarity > 0.86),
  এবং পরমাণবিক ক্রস-রেপো ক্লেইম যাচাই (409 Conflict) বাস্তবায়ন করে।
  সম্পূর্ণ লেবেল মিরর (টার্গেটে না থাকলে লেবেল তৈরি), রিয়েল-টাইম labeled/unlabeled ডেল্টা,
  issue_comment (created/edited/deleted) সিঙ্ক এবং পেজিনেটেড ১০০% ইউনিয়ন ব্যাকফিল (--reconcile --limit 0)।
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from typing import Any, Callable

from issue_label_policy import POLICY as LABEL_POLICY, normalize_labels, validate_new_labels

SSOT_REPO = "Supremeai-bd/supremeai"
PUBLIC_REPO = "Supremeai-bd/supremeai-public"
MIRROR_LABEL = "cross-repo-mirror"
DUPLICATE_LABEL = "possible-duplicate"
DUPLICATE_SIMILARITY_THRESHOLD = 0.86
# বাংলা: প্রতি-রেপো লোকাল লেবেল — কখনো অন্য রেপোতে ভ্রমণ করে না।
LOCAL_ONLY_LABELS = frozenset({MIRROR_LABEL, DUPLICATE_LABEL})
LOCAL_ONLY_LABEL_PREFIXES = ("queue:", "hold:")
ACTIVE_CLAIM_LABELS = frozenset({"status:claimed", "status:in-progress"})
LOCAL_COMMENT_MARKER = "<!-- cross-repo-local -->"
# বাংলা (supremeai#1464): রিয়েল-টাইমে শুধু এই action-গুলোই issue state (open/closed) বহন করে।
STATE_EVENT_ACTIONS = frozenset({"closed", "reopened"})
# বাংলা (supremeai#1464): Tower bridge-এর ক্ষণস্থায়ী work order — একই batch-এর sibling-রা পরস্পরের
# "duplicate" নয়; duplicate-তুলনায় এদের ধরা হয় না।
BRIDGE_WORK_ORDER_PREFIX = "🌉 Bridge Work Order"
BRIDGE_QUEUE_LABEL = "bridge:queued"
MAX_PAGES = 50

PRIORITY_LABELS = frozenset(
    {
        "P0-critical",
        "P1-high",
        "P2-medium",
        "P3-low",
        "medium",
        "low",
        "risk:major",
        "risk:minor",
    }
)

TITLE_PRIORITY_MAP = {
    "P0": "P0-critical",
    "P1": "P1-high",
    "P2": "medium",
    "P3": "low",
}

SECRET_PATTERNS = [
    r"ghp_[A-Za-z0-9]{16,}",
    r"ghs_[A-Za-z0-9]{16,}",
    r"github_pat_[A-Za-z0-9_]{16,}",
    r"sk-[A-Za-z0-9_-]{16,}",
    r"ak-[A-Za-z0-9_-]{16,}",
    r"as-[A-Za-z0-9_-]{16,}",
    r"cfk_[A-Za-z0-9_-]{16,}",
    r"cfut_[A-Za-z0-9_-]{16,}",
    r"sbp_[A-Za-z0-9]{16,}",
    r"sb_secret_[A-Za-z0-9_-]{12,}",
    r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}",
    r"Bearer\s+[A-Za-z0-9_\-\.]{16,}",
]

SYNC_MARKER_RE = re.compile(
    r"<!--\s*cross-repo-sync:pair=(?P<pair>[0-9a-f]{12}),src=(?P<src>[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+#\d+)(?:,peer=(?P<peer>[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+#\d+))?\s*-->"
)
PEER_HEADER_RE = re.compile(
    r"Peer:\s*`?(?P<repo>[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)#(?P<num>\d+)`?"
)
COMMENT_MARKER_RE = re.compile(
    r"<!--\s*cross-repo-comment:src=(?P<src>[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+#\d+/c\d+)\s*-->"
)
CLAIM_COMMENT_RE = re.compile(
    r"(?:<!--\s*claim-marker:agent=(?P<marker_agent>[^\s,>]+)|claimed[_ -]?by[:=]\s*`?(?P<plain_agent>[A-Za-z0-9_.-]+)`?)",
    re.IGNORECASE,
)

ApiFn = Callable[[str, str, dict[str, Any] | None], tuple[int, Any]]


def resolve_peer_repo(repo: str) -> str:
    clean = repo.strip()
    if clean.lower() == SSOT_REPO.lower():
        return PUBLIC_REPO
    if clean.lower() == PUBLIC_REPO.lower():
        return SSOT_REPO
    return os.environ.get("PEER_REPO", SSOT_REPO).strip()


def compute_pair_id(repo_a: str, num_a: int, repo_b: str, num_b: int) -> str:
    """ক্রম-নিরপেক্ষ ১২-ক্যারেক্টার হেক্স পেয়ার হ্যাশ — যেকোনো দিক থেকে একই মান দেয়।"""
    endpoints = sorted(
        [
            f"{repo_a.strip().lower()}#{int(num_a)}",
            f"{repo_b.strip().lower()}#{int(num_b)}",
        ]
    )
    digest = hashlib.sha256("|".join(endpoints).encode("utf-8")).hexdigest()
    return digest[:12]


def format_sync_marker(
    pair_id: str,
    src_repo: str,
    src_num: int,
    peer_repo: str | None = None,
    peer_num: int | None = None,
) -> str:
    base = f"pair={pair_id},src={src_repo}#{int(src_num)}"
    if peer_repo and peer_num is not None:
        base += f",peer={peer_repo}#{int(peer_num)}"
    return f"<!-- cross-repo-sync:{base} -->"


def parse_sync_marker(body: str | None) -> dict[str, Any] | None:
    if not body:
        return None
    match = SYNC_MARKER_RE.search(body)
    if not match:
        return None
    src_raw = match.group("src")
    src_repo, src_num_str = src_raw.split("#", 1)
    peer_raw = match.group("peer")
    peer_repo = None
    peer_num = None
    if peer_raw and "#" in peer_raw:
        peer_repo, peer_num_str = peer_raw.split("#", 1)
        peer_num = int(peer_num_str)
    return {
        "pair": match.group("pair"),
        "src_repo": src_repo,
        "src_num": int(src_num_str),
        "peer_repo": peer_repo,
        "peer_num": peer_num,
    }


def strip_sync_marker(body: str | None) -> str:
    if not body:
        return ""
    cleaned = SYNC_MARKER_RE.sub("", body)
    return cleaned.lstrip("\r\n")


def upsert_sync_marker(body: str | None, marker: str) -> str:
    core = strip_sync_marker(body)
    if not core:
        return marker
    return f"{marker}\n\n{core}"


def sanitize_cross_repo_text(text: str | None) -> str:
    if not text:
        return ""
    sanitized = text
    for pattern in SECRET_PATTERNS:
        sanitized = re.sub(pattern, "[REDACTED_SECRET]", sanitized)
    return sanitized


def is_synced_plane_label(label: str) -> bool:
    """বাংলা: লোকাল-অনলি (mirror/duplicate/queue:/hold:) ছাড়া সব লেবেলই সিঙ্ক হয়।"""
    clean = label.strip()
    if not clean or clean in LOCAL_ONLY_LABELS:
        return False
    return not clean.startswith(LOCAL_ONLY_LABEL_PREFIXES)


def infer_title_priority_label(title: str | None) -> str | None:
    if not title:
        return None
    match = re.search(r"\[(P[0-3])\]", title, re.IGNORECASE)
    if not match:
        return None
    return TITLE_PRIORITY_MAP.get(match.group(1).upper())


def compute_desired_labels(
    source_labels: list[str],
    target_existing_labels: list[str],
    title: str | None = None,
    add_mirror_label: bool = True,
    label_delta: tuple[str, str] | None = None,
    normalize_aliases: bool = True,
    replace_synced: bool = False,
) -> list[str]:
    """বাংলা: লেবেল মিরর নীতি।

    * label_delta=("add"|"remove", name): রিয়েল-টাইম labeled/unlabeled — শুধু ঐ লেবেলটি যোগ/বাদ;
      ইকো-ইভেন্ট নো-অপ হয় বলে লুপ/রেস-জনিত লেবেল হারানো অসম্ভব।
    * অন্যথায় সাধারণ লেবেলের ইউনিয়ন; active/inactive ও has-pr/no-pr দ্বন্দ্ব রাখা হয় না।
    """
    # বাংলা: known aliases semantic নামে তুলনা হয়; alias-unlabeled event যেন
    # এখনও source-এ থাকা canonical type মুছে না দেয়। Queue/risk/priority untouched।
    # বাংলা: status/priority delta-তে অপ্রাসঙ্গিক human migration নয়; replay
    # একই ফল দেয়, release event দ্বিতীয়বার এসে classification বদলায় না।
    type_event = label_delta is None or label_delta[1].strip().lower() in (
        set(LABEL_POLICY['aliases']) | set(LABEL_POLICY['human']['type'])
    )
    normalize_aliases = normalize_aliases and type_event and not bool(
        (set(source_labels) | set(target_existing_labels)) & set(LABEL_POLICY['protected_labels'])
    )
    if normalize_aliases:
        source_labels = normalize_labels(source_labels)
        target_existing_labels = normalize_labels(target_existing_labels)
        if label_delta is not None:
            op, name = label_delta
            label_delta = (op, normalize_labels([name])[0]) if name.strip() else None
    combined = set(target_existing_labels) - {MIRROR_LABEL}
    if replace_synced:
        # বাংলা (B3): burst-এর পরে live source-ই synced-plane SSOT; local/protected label থাকে।
        # Active claim/has-pr lock stale replay-তে হারায় না—atomic lifecycle নিজেই সেটি ছাড়ে।
        locks = combined & (set(ACTIVE_CLAIM_LABELS) | {"has-pr"})
        combined = {lbl for lbl in combined if not is_synced_plane_label(lbl)} | locks
    if label_delta is not None:
        op, name = label_delta
        # বাংলা: delayed event নয়, সদ্য-পড়া source snapshot সত্য — **সব** লেবেলের জন্য (supremeai#1472)।
        # আগে শুধু claim/has-pr-এ এই চেক ছিল; অন্য লেবেলের (যেমন `bridge:queued`) বিলম্বিত add/remove
        # দুই repo-র মধ্যে একে অপরকে কেটে অনন্ত labeled/unlabeled দোল তৈরি করত (৭২ মিনিটে ২০৩ ইভেন্ট)।
        # source এখনও যে অবস্থায় আছে শুধু সেদিকেই ডেল্টা প্রয়োগ → দুই পাশ একই অবস্থায় মিলিত হয়।
        stale_event = (op == "add" and name not in source_labels) or (op == "remove" and name in source_labels)
        if is_synced_plane_label(name) and not stale_event:
            if op == "add":
                # বাংলা (#1383): explicit transition-এ বিপরীত label একই payload-তে বাদ।
                if name == "status:unclaimed":
                    combined -= ACTIVE_CLAIM_LABELS
                elif name in ACTIVE_CLAIM_LABELS:
                    combined.discard("status:unclaimed")
                elif name in {"has-pr", "no-pr"}:
                    combined.discard("no-pr" if name == "has-pr" else "has-pr")
                combined.add(name)
            elif op == "remove":
                combined.discard(name)
    else:
        synced_from_source = [lbl for lbl in source_labels if is_synced_plane_label(lbl)]
        if not any(lbl in PRIORITY_LABELS for lbl in synced_from_source + list(combined)):
            inferred = infer_title_priority_label(title)
            if inferred:
                synced_from_source.append(inferred)
        combined |= set(synced_from_source)
    # বাংলা: full union/পুরোনো দ্বন্দ্বে active claim ও has-pr রাখি—stale mirror দিয়ে lock হারানো নয়।
    if combined & ACTIVE_CLAIM_LABELS:
        combined.discard("status:unclaimed")
    if "has-pr" in combined:
        combined.discard("no-pr")
    if add_mirror_label or MIRROR_LABEL in target_existing_labels:
        combined.add(MIRROR_LABEL)
    return sorted(combined)


def _feature_counter(title: str, body: str) -> Counter[str]:
    snippet = f"{title.strip()}\n{strip_sync_marker(body)[:500]}".lower()
    snippet = re.sub(r"https?://\S+", " ", snippet)
    snippet = re.sub(r"[`*_>#\[\](){}|—–:;,.!?/\\-]+", " ", snippet)
    collapsed = re.sub(r"\s+", " ", snippet).strip()
    counts: Counter[str] = Counter()
    for token in collapsed.split(" "):
        if len(token) >= 2:
            counts[f"w:{token}"] += 2
    compact = collapsed.replace(" ", "")
    for idx in range(max(0, len(compact) - 2)):
        counts[f"g:{compact[idx : idx + 3]}"] += 1
    return counts


def compute_issue_similarity(
    title_a: str, body_a: str, title_b: str, body_b: str
) -> float:
    vec_a = _feature_counter(title_a, body_a)
    vec_b = _feature_counter(title_b, body_b)
    if not vec_a or not vec_b:
        return 0.0
    dot = sum(val * vec_b.get(key, 0) for key, val in vec_a.items())
    norm_a = math.sqrt(sum(val * val for val in vec_a.values()))
    norm_b = math.sqrt(sum(val * val for val in vec_b.values()))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def extract_priority_bucket(title: str, labels: list[str]) -> str:
    for lbl in labels:
        if lbl in ("P0-critical",):
            return "P0"
        if lbl in ("P1-high", "risk:major"):
            return "P1"
        if lbl in ("P2-medium", "medium", "risk:minor"):
            return "P2"
        if lbl in ("P3-low", "low"):
            return "P3"
    inferred = infer_title_priority_label(title)
    if inferred == "P0-critical":
        return "P0"
    if inferred == "P1-high":
        return "P1"
    if inferred == "medium":
        return "P2"
    if inferred == "low":
        return "P3"
    return "UNSPECIFIED"


def get_github_token(url: str = "") -> str:
    # Bangla (pollution fix): repo-scoped token — org-level PAT ব্যবহার করলে
    # রাইট অ্যাকশনের ইভেন্টে GITHUB_TOKEN-এর মতো no-run guarantee নেই → echo run
    # তৈরি হয়। ঘরোয়া URL হলে GITHUB_TOKEN (workflow env), অন্যথায় org PAT।
    own_repo = os.environ.get("OWN_REPO", "").strip()
    repo_token = os.environ.get("GITHUB_TOKEN", "").strip()
    if (
        own_repo
        and repo_token
        and url
        and f"api.github.com/repos/{own_repo}/" in url
    ):
        return repo_token
    for key in (
        "ORG_SYNC_TOKEN",
        "ORGANIZATION_SYNC_TOKEN",
        "SELF_HEAL_PAT",
        "OPEN_SYNC_PAT",
        "SYNC_PAT",
        "GH_TOKEN",
        "GITHUB_TOKEN",
    ):
        val = os.environ.get(key, "").strip()
        if val:
            return val
    return ""


def gh_api_request(
    url: str, method: str = "GET", data: dict[str, Any] | None = None
) -> tuple[int, Any]:
    token = get_github_token()
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "SupremeAI-CrossRepoIssueSync/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    payload = json.dumps(data).encode("utf-8") if data is not None else None
    if payload is not None:
        headers["Content-Type"] = "application/json"

    # বাংলা মন্তব্য (2026-12-31): একটানা ক্ষণস্থায়ী 5xx/429-এ ছোট পুনরায়-চেষ্টা —
    # লাইভ রসিদ: "Failed creating mirror ... (HTTP 500: {'error': ''})" এক GitHub
    # সার্ভার-পার্শ্ব ঝাঁকুনিতে পুরো mirror-sync রান লাল হয়েছিল; পরের রান নিজেই সবুজ।
    # POST-লেখার ক্ষেত্রে ইতিমধ্যে-তৈরি (201/422) উত্তরের ভূতুড়া-ডুপ্লিকেট এড়তে
    # 429 হলে Retry-After সম্মান, 5xx-এ ২ বার সর্বোচ্চ প্রতীক্ষা-সহ পুনঃপ্রচেষ্টা।
    import time as _time

    attempts, delay = 3, 2.0
    last_status, last_body = 500, {"error": "unreachable"}
    for attempt in range(attempts):
        req = urllib.request.Request(url, data=payload, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            err_raw = exc.read().decode("utf-8", errors="replace")
            try:
                last_status, last_body = exc.code, json.loads(err_raw)
            except Exception:
                last_status, last_body = exc.code, {"error": err_raw}
            transient = exc.code in (429, 500, 502, 503, 504)
            if not transient or attempt + 1 >= attempts:
                return last_status, last_body
            retry_after = exc.headers.get("Retry-After") if exc.headers else None
            try:
                delay = max(delay, float(retry_after)) if retry_after else delay
            except (TypeError, ValueError):
                pass
        except Exception as exc:
            last_status, last_body = 500, {"error": str(exc)}
            if attempt + 1 >= attempts:
                return last_status, last_body
        print(
            f"::warning::gh_api_request transient {last_status} on {method} {url} — "
            f"retry {attempt + 2}/{attempts} in {delay:.0f}s"
        )
        _time.sleep(delay)
    return last_status, last_body


def _extract_label_names(issue: dict[str, Any]) -> list[str]:
    out: list[str] = []
    for item in issue.get("labels") or []:
        if isinstance(item, dict) and item.get("name"):
            out.append(str(item["name"]))
        elif isinstance(item, str):
            out.append(item)
    return out


def paginate(url: str, api_fn: ApiFn = gh_api_request, per_page: int = 100) -> list[Any]:
    """বাংলা: GitHub list-endpoint পেজিনেশন (প্রথম ১০০-তে থেমে গেলে পুরোনো পেয়ার হারিয়ে ডুপ্লিকেট হত)।"""
    sep = "&" if "?" in url else "?"
    out: list[Any] = []
    for page in range(1, MAX_PAGES + 1):
        status, payload = api_fn(f"{url}{sep}per_page={per_page}&page={page}", "GET", None)
        if status != 200 or not isinstance(payload, list):
            raise RuntimeError(f"Failed listing {url} (HTTP {status}): {payload}")
        out.extend(payload)
        if len(payload) < per_page:
            break
    return out


def list_repo_issues(
    repo: str,
    state: str = "all",
    per_page: int = 100,
    max_pages: int = 25,
    api_fn: ApiFn = gh_api_request,
) -> list[dict[str, Any]]:
    """
    বাংলা মন্তব্য: GitHub `/issues` এন্ডপয়েন্ট ইস্যু ও PR একসাথে ফেরত দেয়; তাই ১০০+ আইটেমের রিপোতে
    কেবল প্রথম পেজ নিলে পুরোনো SSOT ইস্যু হারিয়ে গিয়ে পিং-পং ডুপ্লিকেট তৈরি হতো। এখন সব পেজ সংগ্রহ করা হয়।
    """
    collected: list[dict[str, Any]] = []
    seen_numbers: set[int] = set()
    page_size = max(1, min(int(per_page), 100))
    for page in range(1, max(1, int(max_pages)) + 1):
        page_suffix = f"&page={page}" if page > 1 else ""
        url = f"https://api.github.com/repos/{repo}/issues?state={state}&per_page={page_size}{page_suffix}"
        status, payload = api_fn(url, "GET", None)
        if status != 200 or not isinstance(payload, list):
            raise RuntimeError(f"Failed listing issues for {repo} page {page} (HTTP {status}): {payload}")
        for item in payload:
            if not isinstance(item, dict) or "pull_request" in item:
                continue
            num = int(item.get("number") or 0)
            if num and num not in seen_numbers:
                seen_numbers.add(num)
                collected.append(item)
        if len(payload) < page_size:
            break
    return collected


def extract_body_peer_numbers(body: str | None, peer_repo: str) -> list[int]:
    """বাংলা মন্তব্য: বডির `Peer: repo#num` হেডার থেকে আসল SSOT পিয়ার নম্বর নিষ্কাশন করে।"""
    if not body:
        return []
    out: list[int] = []
    target = peer_repo.strip().lower()
    for match in PEER_HEADER_RE.finditer(body):
        if match.group("repo").strip().lower() == target:
            num = int(match.group("num"))
            if num not in out:
                out.append(num)
    return out


def _fetch_or_lookup_peer(
    peer_repo: str,
    peer_num: int,
    by_number: dict[int, dict[str, Any]],
    api_fn: ApiFn | None,
) -> dict[str, Any] | None:
    if peer_num in by_number:
        return by_number[peer_num]
    if api_fn is None:
        return None
    status, fetched = api_fn(
        f"https://api.github.com/repos/{peer_repo}/issues/{int(peer_num)}",
        "GET",
        None,
    )
    if status == 200 and isinstance(fetched, dict) and "pull_request" not in fetched:
        by_number[int(peer_num)] = fetched
        return fetched
    return None


def _get_issue(repo: str, number: int, api_fn: ApiFn) -> dict[str, Any] | None:
    status, payload = api_fn(f"https://api.github.com/repos/{repo}/issues/{int(number)}", "GET", None)
    if status != 200 or not isinstance(payload, dict) or "pull_request" in payload:
        return None
    return payload


def _is_peer_bound_to_other_issue(
    candidate: dict[str, Any], source_repo: str, src_num: int
) -> bool:
    """বাংলা: পিয়ার ইস্যুর মার্কার যদি ইতিমধ্যে সোর্স রেপোর অন্য কোনো ইস্যু নম্বরের সাথে বাঁধা থাকে,
    তবে পুরোনো পিং-পং ডুপ্লিকেট ইস্যু যেন সেই ক্যানোনিকাল পেয়ারটি হাইজ্যাক বা পুনরায় ওপেন না করে।"""
    if not source_repo:
        return False
    body = str(candidate.get("body") or "")
    if int(src_num) in extract_body_peer_numbers(body, source_repo):
        return False
    cand_marker = parse_sync_marker(body)
    if not cand_marker:
        return False
    src_lower = source_repo.strip().lower()
    if (
        cand_marker.get("src_repo")
        and cand_marker["src_repo"].strip().lower() == src_lower
        and int(cand_marker["src_num"]) != int(src_num)
    ):
        return True
    if (
        cand_marker.get("peer_repo")
        and cand_marker["peer_repo"].strip().lower() == src_lower
        and cand_marker.get("peer_num") is not None
        and int(cand_marker["peer_num"]) != int(src_num)
    ):
        return True
    return False


def lookup_peer_by_marker(
    source_issue: dict[str, Any],
    peer_repo: str,
    api_fn: ApiFn,
    source_repo: str = "",
) -> dict[str, Any] | None:
    """বাংলা: `Peer:` হেডার/মার্কারে ঘোষিত পিয়ার নম্বর সরাসরি GET — লিস্ট-সীমা ছাড়াই নিশ্চিত মিল।

    find_peer_issue-এর অগ্রাধিকার-নিয়ম (হেডার > মার্কার, SSOT-এ non-mirror) হুবহু মানে; খালি লিস্ট
    দেওয়ায় কেবল ঘোষিত নম্বরই যাচাই হয় (পূর্ণ লিস্টিং fallback কলারের দায়িত্ব)।
    """
    if not parse_sync_marker(source_issue.get("body")) and not extract_body_peer_numbers(
        source_issue.get("body"), peer_repo
    ):
        return None
    return find_peer_issue(source_repo, source_issue, peer_repo, [], api_fn=api_fn)


def ensure_labels_exist(
    target_repo: str,
    wanted: list[str],
    source_issue: dict[str, Any],
    api_fn: ApiFn = gh_api_request,
    cache: dict[str, set[str]] | None = None,
    normalize_aliases: bool = True,
) -> list[str]:
    """বাংলা: টার্গেট রেপোতে না থাকা লেবেল আগে সোর্সের রং/বিবরণসহ তৈরি করে; তৈরি হওয়া নাম ফেরত দেয়।"""
    store = cache if cache is not None else {}
    if target_repo not in store:
        names = paginate(f"https://api.github.com/repos/{target_repo}/labels", api_fn)
        store[target_repo] = {str(x.get("name")) for x in names if isinstance(x, dict)}
    existing_lower = {n.lower() for n in store[target_repo]}
    meta = {
        str(x.get("name")): x
        for x in source_issue.get("labels") or []
        if isinstance(x, dict) and x.get("name")
    }
    # বাংলা: fresh source-এ থাকা legacy machine contracts grandfathered।
    # Known aliases কখনো target definition হিসেবে আবার তৈরি হয় না।
    if normalize_aliases:
        wanted = validate_new_labels(wanted, set(store[target_repo]) | set(meta))
    created: list[str] = []
    for name in wanted:
        if name.lower() in existing_lower:
            continue
        info = meta.get(name, {})
        default_color = LABEL_POLICY['canonical_color'] if name in {n for values in LABEL_POLICY['human'].values() for n in values} else "ededed"
        payload = {"name": name, "color": str(info.get("color") or default_color)}
        if info.get("description"):
            payload["description"] = str(info["description"])[:100]
        status, _ = api_fn(f"https://api.github.com/repos/{target_repo}/labels", "POST", payload)
        if status == 422:
            # বাংলা: invalid definition-ও 422; verified duplicate ছাড়া সফলতা নয়।
            actual = paginate(f"https://api.github.com/repos/{target_repo}/labels", api_fn)
            if name.lower() not in {str(row.get("name", "")).lower() for row in actual if isinstance(row, dict)}:
                raise RuntimeError(f"Unverified label-creation race for {name!r} in {target_repo}")
        if status in (200, 201, 422):
            store[target_repo].add(name)
            existing_lower.add(name.lower())
            created.append(name)
        else:
            raise RuntimeError(f"Failed creating label {name!r} in {target_repo} (HTTP {status})")
    return created


def format_comment_marker(repo: str, issue_number: int, comment_id: int) -> str:
    return f"<!-- cross-repo-comment:src={repo}#{int(issue_number)}/c{int(comment_id)} -->"


def is_mirror_exempt_comment(body: str | None) -> bool:
    """বাংলা: মিরর-কমেন্ট (লুপ প্রতিরোধ), ক্লেইম-মার্কার (দুই রেপোতে আলাদাভাবে লেখা) ও লোকাল বট-নোট সিঙ্ক হয় না।"""
    text = str(body or "")
    return bool(COMMENT_MARKER_RE.search(text)) or "claim-marker:" in text or LOCAL_COMMENT_MARKER in text


def _mirror_comment_body(source_repo: str, issue_number: int, comment: dict[str, Any]) -> str:
    author = str((comment.get("user") or {}).get("login") or "unknown")
    marker = format_comment_marker(source_repo, issue_number, int(comment["id"]))
    core = sanitize_cross_repo_text(str(comment.get("body") or ""))
    return f"{marker}\n> 💬 **@{author}** — `{source_repo}#{issue_number}`\n\n{core}".rstrip()


def _index_mirror_comments(peer_comments: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for item in peer_comments:
        match = COMMENT_MARKER_RE.search(str(item.get("body") or ""))
        if match:
            out[match.group("src")] = item
    return out


def sync_comment(
    source_repo: str,
    issue_number: int,
    comment_id: int,
    action: str,
    peer_repo: str | None = None,
    dry_run: bool = False,
    api_fn: ApiFn = gh_api_request,
) -> dict[str, Any]:
    """বাংলা: একটি issue_comment ইভেন্ট (created/edited/deleted) পিয়ার ইস্যুতে প্রতিফলিত করে।"""
    resolved_peer = peer_repo or resolve_peer_repo(source_repo)
    source_issue = _get_issue(source_repo, issue_number, api_fn)
    if source_issue is None:
        return {"action": "skipped", "reason": "not_an_issue"}
    peer_issue = lookup_peer_by_marker(
        source_issue, resolved_peer, api_fn, source_repo=source_repo
    )
    if peer_issue is None:
        if action == "deleted":
            return {"action": "skipped", "reason": "unpaired"}
        res = sync_single_issue(source_repo, issue_number, peer_repo=resolved_peer, dry_run=dry_run,
                                detect_duplicates=False, api_fn=api_fn)
        if dry_run or "peer" not in res:
            return {"action": "would_pair_then_sync", "issue": res}
        return {"action": "paired_with_comments", "issue": res}  # নতুন পেয়ারে সব কমেন্ট ব্যাকফিল হয়েছে
    peer_num = int(peer_issue["number"])
    src_ref = f"{source_repo}#{int(issue_number)}/c{int(comment_id)}"
    peer_comments = paginate(
        f"https://api.github.com/repos/{resolved_peer}/issues/{peer_num}/comments", api_fn
    )
    existing = _index_mirror_comments(peer_comments).get(src_ref)
    base = f"https://api.github.com/repos/{resolved_peer}/issues/comments"
    if action == "deleted":
        if existing is None:
            return {"action": "noop", "ref": src_ref}
        if not dry_run:
            api_fn(f"{base}/{int(existing['id'])}", "DELETE", None)
        return {"action": "deleted", "ref": src_ref}
    status, comment = api_fn(
        f"https://api.github.com/repos/{source_repo}/issues/comments/{int(comment_id)}", "GET", None
    )
    if status != 200 or not isinstance(comment, dict):
        return {"action": "skipped", "reason": f"comment_unreadable_{status}"}
    if is_mirror_exempt_comment(comment.get("body")):
        return {"action": "skipped", "reason": "mirror_or_local_comment"}
    body = _mirror_comment_body(source_repo, issue_number, comment)
    if existing is not None:
        if str(existing.get("body") or "").strip() == body.strip():
            return {"action": "noop", "ref": src_ref}
        if not dry_run:
            api_fn(f"{base}/{int(existing['id'])}", "PATCH", {"body": body})
        return {"action": "updated", "ref": src_ref}
    if not dry_run:
        api_fn(
            f"https://api.github.com/repos/{resolved_peer}/issues/{peer_num}/comments",
            "POST",
            {"body": body},
        )
    return {"action": "created", "ref": src_ref}


def comment_parity_errors(
    source_repo: str,
    issue_number: int,
    src_comments: list[dict[str, Any]],
    peer_comments: list[dict[str, Any]],
) -> list[str]:
    """Current-state contract: প্রতিটি source comment-এর ঠিক একটি সঠিক mirror, orphan নয়।"""
    expected: dict[str, str] = {}
    for comment in src_comments:
        if isinstance(comment, dict) and comment.get("id") is not None and not is_mirror_exempt_comment(comment.get("body")):
            ref = f"{source_repo}#{int(issue_number)}/c{int(comment['id'])}"
            expected[ref] = _mirror_comment_body(source_repo, issue_number, comment).strip()
    actual: dict[str, list[dict[str, Any]]] = {}
    for comment in peer_comments:
        match = COMMENT_MARKER_RE.search(str(comment.get("body") or ""))
        if match:
            actual.setdefault(match.group("src"), []).append(comment)
    prefix = f"{source_repo}#{int(issue_number)}/c"
    errors = [f"missing:{ref}" for ref in expected if ref not in actual]
    errors += [f"body_mismatch:{ref}" for ref, body in expected.items()
               if ref in actual and str(actual[ref][0].get("body") or "").strip() != body]
    errors += [f"duplicate:{ref}" for ref, items in actual.items()
               if ref.startswith(prefix + "") and len(items) != 1]
    errors += [f"orphan:{ref}" for ref in actual if ref.startswith(prefix) and ref not in expected]
    return errors


def reconcile_comments(
    source_repo: str,
    issue_number: int,
    peer_repo: str,
    peer_num: int,
    dry_run: bool = False,
    api_fn: ApiFn = gh_api_request,
) -> dict[str, int]:
    """বাংলা (B3): debounced run event snapshot নয়, live create/edit/delete set reconcile করে।

    Source order-এ missing comment তৈরি হয়; edited mirror PATCH এবং deleted source-এর
    machine-owned orphan DELETE হয়। Peer-এর নিজের মন্তব্য বা অন্য issue-এর mirror ছোঁয় না।
    """
    src_comments = [c for c in paginate(
        f"https://api.github.com/repos/{source_repo}/issues/{int(issue_number)}/comments", api_fn
    ) if isinstance(c, dict)]
    peer_comments = [c for c in paginate(
        f"https://api.github.com/repos/{peer_repo}/issues/{int(peer_num)}/comments", api_fn
    ) if isinstance(c, dict)]
    src_comments.sort(key=lambda c: (str(c.get("created_at") or ""), int(c.get("id") or 0)))
    prefix = f"{source_repo}#{int(issue_number)}/c"
    mirrored: dict[str, list[dict[str, Any]]] = {}
    for item in peer_comments:
        match = COMMENT_MARKER_RE.search(str(item.get("body") or ""))
        if match and match.group("src").startswith(prefix):
            mirrored.setdefault(match.group("src"), []).append(item)
    live_refs: set[str] = set()
    counts = {"created": 0, "updated": 0, "deleted": 0}
    base = f"https://api.github.com/repos/{peer_repo}/issues/comments"
    for comment in src_comments:
        if comment.get("id") is None or is_mirror_exempt_comment(comment.get("body")):
            continue
        ref = f"{prefix}{int(comment['id'])}"
        live_refs.add(ref)
        body = _mirror_comment_body(source_repo, issue_number, comment)
        matches = mirrored.get(ref, [])
        if not matches:
            if not dry_run:
                status, _ = api_fn(
                    f"https://api.github.com/repos/{peer_repo}/issues/{int(peer_num)}/comments",
                    "POST", {"body": body},
                )
                if status not in (200, 201):
                    raise RuntimeError(f"Comment mirror create failed for {ref} (HTTP {status})")
            counts["created"] += 1
        else:
            if str(matches[0].get("body") or "").strip() != body.strip():
                if not dry_run:
                    status, _ = api_fn(f"{base}/{int(matches[0]['id'])}", "PATCH", {"body": body})
                    if status != 200:
                        raise RuntimeError(f"Comment mirror update failed for {ref} (HTTP {status})")
                counts["updated"] += 1
            # একই source marker-এর historical duplicate-ও deterministicভাবে একটিতে নামানো হয়।
            for duplicate in matches[1:]:
                if not dry_run:
                    api_fn(f"{base}/{int(duplicate['id'])}", "DELETE", None)
                counts["deleted"] += 1
    for ref, matches in mirrored.items():
        if ref in live_refs:
            continue
        for orphan in matches:
            if not dry_run:
                status, _ = api_fn(f"{base}/{int(orphan['id'])}", "DELETE", None)
                if status not in (200, 204):
                    raise RuntimeError(f"Orphan comment delete failed for {ref} (HTTP {status})")
            counts["deleted"] += 1
    if not dry_run and any(counts.values()):
        fresh_src = paginate(
            f"https://api.github.com/repos/{source_repo}/issues/{int(issue_number)}/comments", api_fn
        )
        fresh_peer = paginate(
            f"https://api.github.com/repos/{peer_repo}/issues/{int(peer_num)}/comments", api_fn
        )
        errors = comment_parity_errors(source_repo, issue_number, fresh_src, fresh_peer)
        if errors:
            raise RuntimeError("Comment parity verification failed: " + ",".join(errors[:10]))
    return counts


def backfill_comments(
    source_repo: str,
    issue_number: int,
    peer_repo: str,
    peer_num: int,
    dry_run: bool = False,
    api_fn: ApiFn = gh_api_request,
) -> int:
    """Backward-compatible created-count wrapper around full current-state reconciliation."""
    return reconcile_comments(source_repo, issue_number, peer_repo, peer_num, dry_run, api_fn)["created"]


def find_peer_issue(
    source_repo: str,
    source_issue: dict[str, Any],
    peer_repo: str,
    peer_issues: list[dict[str, Any]],
    api_fn: ApiFn | None = None,
) -> dict[str, Any] | None:
    src_num = int(source_issue["number"])
    body_text = str(source_issue.get("body") or "")
    by_number: dict[int, dict[str, Any]] = {
        int(item["number"]): item for item in peer_issues if item.get("number")
    }

    declared_nums: list[int] = []
    # পাবলিক মিরর থেকে SSOT-এ সিঙ্কের সময় `Peer: Supremeai-bd/supremeai#N` হেডারকে সর্বোচ্চ অগ্রাধিকার দেওয়া হয়,
    # যাতে পুরোনো পিং-পং মিররের পরিবর্তে আসল ক্যানোনিকাল SSOT ইস্যুর সাথে সংযোগ পুনরুদ্ধার হয়।
    for header_num in extract_body_peer_numbers(body_text, peer_repo):
        if header_num not in declared_nums:
            declared_nums.append(header_num)

    src_marker = parse_sync_marker(body_text)
    if src_marker:
        if (
            src_marker.get("src_repo")
            and src_marker["src_repo"].lower() == peer_repo.lower()
            and src_marker.get("src_num")
        ):
            n = int(src_marker["src_num"])
            if n not in declared_nums:
                declared_nums.append(n)
        if (
            src_marker.get("peer_repo")
            and src_marker["peer_repo"].lower() == peer_repo.lower()
            and src_marker.get("peer_num")
        ):
            n = int(src_marker["peer_num"])
            if n not in declared_nums:
                declared_nums.append(n)

    resolved_candidates: list[dict[str, Any]] = []
    for num in declared_nums:
        cand = _fetch_or_lookup_peer(peer_repo, num, by_number, api_fn)
        if cand is not None and not _is_peer_bound_to_other_issue(cand, source_repo, src_num):
            resolved_candidates.append(cand)

    if resolved_candidates:
        if peer_repo.lower() == SSOT_REPO.lower():
            for cand in resolved_candidates:
                if MIRROR_LABEL not in _extract_label_names(cand):
                    return cand
        return resolved_candidates[0]

    for candidate in peer_issues:
        if _is_peer_bound_to_other_issue(candidate, source_repo, src_num):
            continue
        cand_marker = parse_sync_marker(candidate.get("body"))
        if not cand_marker:
            continue
        if (
            cand_marker["src_repo"].lower() == source_repo.lower()
            and int(cand_marker["src_num"]) == src_num
        ):
            return candidate
        if (
            cand_marker.get("peer_repo")
            and cand_marker["peer_repo"].lower() == source_repo.lower()
            and int(cand_marker["peer_num"]) == src_num
        ):
            return candidate
        expected_pair = compute_pair_id(
            source_repo, src_num, peer_repo, int(candidate["number"])
        )
        if cand_marker["pair"] == expected_pair:
            return candidate
    return None


def extract_active_claimant(
    issue: dict[str, Any], comments: list[dict[str, Any]]
) -> str | None:
    labels = _extract_label_names(issue)
    assignees = issue.get("assignees") or []
    if assignees and isinstance(assignees[0], dict) and assignees[0].get("login"):
        return str(assignees[0]["login"])

    claimed_agent: str | None = None
    for comment in comments:
        body = str(comment.get("body") or "")
        if "<!-- claim-release" in body or "status:unclaimed" in body:
            claimed_agent = None
            continue
        match = CLAIM_COMMENT_RE.search(body)
        if match:
            claimed_agent = match.group("marker_agent") or match.group("plain_agent")

    if claimed_agent:
        return claimed_agent
    for lbl in labels:
        if lbl.startswith("status:claimed"):
            parts = lbl.split(":", 2)
            return parts[2] if len(parts) == 3 else "claimed-agent"
    return None


def check_or_claim_atomic(
    repo: str,
    issue_number: int,
    agent_id: str,
    apply_claim: bool = False,
    api_fn: ApiFn = gh_api_request,
) -> tuple[int, dict[str, Any]]:
    """দ্বি-রেপো পরমাণবিক ক্লেইম যাচাই — অন্য এজেন্টের সক্রিয় ক্লেইম থাকলে 409 Conflict।"""
    peer_repo = resolve_peer_repo(repo)
    status, issue = api_fn(
        f"https://api.github.com/repos/{repo}/issues/{issue_number}", "GET", None
    )
    if status != 200 or not isinstance(issue, dict):
        return status, {"error": f"Unable to fetch {repo}#{issue_number}", "detail": issue}

    _, local_comments = api_fn(
        f"https://api.github.com/repos/{repo}/issues/{issue_number}/comments?per_page=100",
        "GET",
        None,
    )
    local_claimant = extract_active_claimant(
        issue, local_comments if isinstance(local_comments, list) else []
    )
    if local_claimant and local_claimant != agent_id:
        return 409, {
            "conflict": True,
            "repo": repo,
            "issue": issue_number,
            "claimedBy": local_claimant,
            "message": f"Conflict: {repo}#{issue_number} is already claimed by {local_claimant}.",
        }

    peer_issues = list_repo_issues(peer_repo, state="open", api_fn=api_fn)
    peer_issue = find_peer_issue(repo, issue, peer_repo, peer_issues, api_fn=api_fn)
    peer_claimant: str | None = None
    if peer_issue:
        peer_num = int(peer_issue["number"])
        _, peer_comments = api_fn(
            f"https://api.github.com/repos/{peer_repo}/issues/{peer_num}/comments?per_page=100",
            "GET",
            None,
        )
        peer_claimant = extract_active_claimant(
            peer_issue, peer_comments if isinstance(peer_comments, list) else []
        )
        if peer_claimant and peer_claimant != agent_id:
            return 409, {
                "conflict": True,
                "repo": peer_repo,
                "issue": peer_num,
                "claimedBy": peer_claimant,
                "message": (
                    f"Conflict: peer issue {peer_repo}#{peer_num} is already claimed by "
                    f"{peer_claimant}."
                ),
            }

    if apply_claim:
        claim_body = f"<!-- claim-marker:agent={agent_id} -->\nClaimed atomically by `{agent_id}`."
        for target_repo, target_obj in [(repo, issue)] + (
            [(peer_repo, peer_issue)] if peer_issue else []
        ):
            t_num = int(target_obj["number"])
            existing_labels = [
                lbl
                for lbl in _extract_label_names(target_obj)
                if not lbl.startswith("status:")
            ]
            existing_labels.append("status:claimed")
            api_fn(
                f"https://api.github.com/repos/{target_repo}/issues/{t_num}",
                "PATCH",
                {"labels": sorted(set(existing_labels))},
            )
            api_fn(
                f"https://api.github.com/repos/{target_repo}/issues/{t_num}/comments",
                "POST",
                {"body": claim_body},
            )

    return 200, {
        "conflict": False,
        "repo": repo,
        "issue": issue_number,
        "peerRepo": peer_repo if peer_issue else None,
        "peerIssue": int(peer_issue["number"]) if peer_issue else None,
        "claimedBy": agent_id if apply_claim else (local_claimant or peer_claimant),
    }


def search_cross_repo_issues(
    query: str,
    repos: list[str] | None = None,
    api_fn: ApiFn = gh_api_request,
) -> list[dict[str, Any]]:
    target_repos = repos or [SSOT_REPO, PUBLIC_REPO]
    needle = query.strip().lower()
    results: list[dict[str, Any]] = []
    for repo in target_repos:
        for issue in list_repo_issues(repo, state="open", api_fn=api_fn):
            title = str(issue.get("title") or "")
            body = str(issue.get("body") or "")
            if needle and needle not in title.lower() and needle not in body.lower():
                sim = compute_issue_similarity(query, "", title, body)
                if sim < 0.35:
                    continue
            labels = _extract_label_names(issue)
            results.append(
                {
                    "repo": repo,
                    "number": int(issue["number"]),
                    "title": title,
                    "state": str(issue.get("state") or "open"),
                    "priority": extract_priority_bucket(title, labels),
                    "claimedBy": extract_active_claimant(issue, []),
                    "url": str(issue.get("html_url") or ""),
                }
            )
    return results


def _build_mirrored_body(
    marker: str, source_repo: str, source_num: int, sanitized_core_body: str
) -> str:
    header_note = (
        f"> 🔗 **Cross-Repo Synced Issue** — Peer: `{source_repo}#{source_num}`\n"
    )
    if sanitized_core_body.startswith("> 🔗 **Cross-Repo Synced Issue**"):
        return f"{marker}\n\n{sanitized_core_body}"
    return f"{marker}\n\n{header_note}\n{sanitized_core_body}".rstrip()


def is_bridge_work_order(title: str | None, labels: list[str] | None = None) -> bool:
    """বাংলা: Tower bridge work order (শিরোনাম-প্রিফিক্স বা `bridge:queued` লেবেল)।"""
    return str(title or "").strip().startswith(BRIDGE_WORK_ORDER_PREFIX) or BRIDGE_QUEUE_LABEL in set(labels or [])


def state_patch_allowed(
    peer_state: str, src_state: str, *, backfill: bool = False, event_action: str | None = None
) -> bool:
    """বাংলা (supremeai#1464): peer-এর state source-এ মেলানো যাবে কি না।

    * backfill (--reconcile): বন্ধ peer কখনো পুনরায় খোলা নয় (আগের নীতি)।
    * event_action অজানা (ম্যানুয়াল/লিগ্যাসি কলার) বা `closed`/`reopened`: source-এর তাজা state-ই সত্য।
    * অন্য রিয়েল-টাইম ইভেন্ট (labeled/edited/opened/comment ইত্যাদি): শুধু বন্ধ করা যায়, **কখনো reopen নয়** —
      নইলে peer-এর পুরনো queued ইভেন্ট সদ্য-বন্ধ issue আবার খুলে দেয় (close↔reopen ping-pong;
      ২০২৬-১২-০৩-এ supremeai#1451 ছয় মিনিটে পাঁচবার)।
    """
    if peer_state == src_state:
        return False
    if backfill:
        return not (peer_state == "closed" and src_state == "open")
    if not event_action or event_action in STATE_EVENT_ACTIONS:
        return True
    return src_state == "closed"


def detect_and_flag_duplicates(
    source_repo: str,
    source_issue: dict[str, Any],
    peer_repo: str,
    peer_issues: list[dict[str, Any]],
    exclude_peer_num: int | None = None,
    dry_run: bool = False,
    api_fn: ApiFn = gh_api_request,
) -> list[dict[str, Any]]:
    src_num = int(source_issue["number"])
    src_title = str(source_issue.get("title") or "")
    src_body = str(source_issue.get("body") or "")
    src_labels = _extract_label_names(source_issue)
    src_prio = extract_priority_bucket(src_title, src_labels)

    matches: list[dict[str, Any]] = []
    if is_bridge_work_order(src_title, src_labels):
        return matches  # বাংলা (#1464): work order-এর duplicate-তুলনা নয় — sibling spam বন্ধ
    for cand in peer_issues:
        cand_num = int(cand["number"])
        if exclude_peer_num is not None and cand_num == exclude_peer_num:
            continue
        if str(cand.get("state") or "open") != "open":
            continue
        cand_title = str(cand.get("title") or "")
        cand_body = str(cand.get("body") or "")
        cand_labels = _extract_label_names(cand)
        if is_bridge_work_order(cand_title, cand_labels):
            continue
        cand_prio = extract_priority_bucket(cand_title, cand_labels)
        if (
            src_prio != "UNSPECIFIED"
            and cand_prio != "UNSPECIFIED"
            and src_prio != cand_prio
        ):
            continue
        sim = compute_issue_similarity(src_title, src_body, cand_title, cand_body)
        if sim >= DUPLICATE_SIMILARITY_THRESHOLD:
            matches.append({"repo": peer_repo, "number": cand_num, "similarity": round(sim, 4)})
            if not dry_run and DUPLICATE_LABEL not in src_labels:
                api_fn(
                    f"https://api.github.com/repos/{source_repo}/issues/{src_num}",
                    "PATCH",
                    {"labels": sorted(set(src_labels) | {DUPLICATE_LABEL})},
                )
                api_fn(
                    f"https://api.github.com/repos/{source_repo}/issues/{src_num}/comments",
                    "POST",
                    {
                        "body": (
                            f"{LOCAL_COMMENT_MARKER}\n"
                            f"⚠️ সম্ভাব্য ডুপ্লিকেট — `{source_repo}#{src_num}` ↔ "
                            f"`{peer_repo}#{cand_num}` (similarity `{sim:.2f}`)"
                        )
                    },
                )
    return matches


def sync_single_issue(
    source_repo: str,
    issue_number: int,
    peer_repo: str | None = None,
    dry_run: bool = False,
    verify_honest: bool = False,
    detect_duplicates: bool = True,
    api_fn: ApiFn = gh_api_request,
    label_delta: tuple[str, str] | None = None,
    peer_issues: list[dict[str, Any]] | None = None,
    label_cache: dict[str, set[str]] | None = None,
    backfill: bool = False,
    event_action: str | None = None,
) -> dict[str, Any]:
    resolved_peer = peer_repo or resolve_peer_repo(source_repo)
    # বাংলা (supremeai#1464): duplicate-স্ক্যান (পুরো peer ইস্যু-তালিকা) শুধু নতুন ইস্যু `opened`-এ;
    # label/edit/close ইভেন্টে প্রতি রানে শত শত ইস্যু টানা shared PAT-এর API কোটা খেয়ে ফেলত।
    if event_action and event_action != "opened":
        detect_duplicates = False
    label_cache = label_cache if label_cache is not None else {}
    status, source_issue = api_fn(
        f"https://api.github.com/repos/{source_repo}/issues/{issue_number}", "GET", None
    )
    if status != 200 or not isinstance(source_issue, dict):
        raise RuntimeError(
            f"Unable to load source issue {source_repo}#{issue_number} (HTTP {status}): {source_issue}"
        )
    if "pull_request" in source_issue:
        return {"skipped": True, "reason": "pull_request"}

    existing_peer = lookup_peer_by_marker(
        source_issue, resolved_peer, api_fn, source_repo=source_repo
    )
    if existing_peer is None or detect_duplicates:
        if peer_issues is None:
            peer_issues = list_repo_issues(resolved_peer, state="all", api_fn=api_fn)
        if existing_peer is None:
            existing_peer = find_peer_issue(
                source_repo, source_issue, resolved_peer, peer_issues, api_fn=api_fn
            )
    peer_issues = peer_issues or []
    comments_backfilled = 0
    comments_reconciled = {"created": 0, "updated": 0, "deleted": 0}
    if event_action == "reconcile-current" and source_issue.get("updated_at"):
        # বাংলা: debounce-এর মাঝখানে immediate state/edit এলে stale batch কিছু overwrite করবে না।
        latest_status, latest_source = api_fn(
            f"https://api.github.com/repos/{source_repo}/issues/{issue_number}", "GET", None
        )
        if latest_status != 200 or not isinstance(latest_source, dict):
            raise RuntimeError(f"Current-state precondition unreadable (HTTP {latest_status})")
        if latest_source.get("updated_at") != source_issue.get("updated_at"):
            return {"action": "superseded", "source": f"{source_repo}#{issue_number}",
                    "reason": "source_changed_during_reconcile"}

    src_title = sanitize_cross_repo_text(str(source_issue.get("title") or "").strip())
    raw_core_body = strip_sync_marker(str(source_issue.get("body") or ""))
    sanitized_core_body = sanitize_cross_repo_text(raw_core_body)
    src_labels = _extract_label_names(source_issue)
    # বাংলা: owner queue/auto-ledger/alert-এর type metadata migration নয়।
    protected_labels = {"type:ledger", "type:platform-alert"} | set(ACTIVE_CLAIM_LABELS)
    normalize_aliases = not (
        (source_repo.lower(), issue_number) in {(SSOT_REPO.lower(), 966), (PUBLIC_REPO.lower(), 425)}
        or bool(set(src_labels) & protected_labels)
        or bool(set(_extract_label_names(existing_peer or {})) & protected_labels)
    )
    src_state = str(source_issue.get("state") or "open")
    src_state_reason = source_issue.get("state_reason")

    action_taken = "noop"
    if existing_peer is None:
        if src_state != "open":
            return {
                "action": "skipped_closed_unmirrored",
                "source": f"{source_repo}#{issue_number}",
            }
        # বাংলা মন্তব্য: ইতিমধ্যে `cross-repo-mirror` লেবেলযুক্ত মিরর/অরফান পিং-পং ইস্যু (যেমন SSOT#1179 যা
        # ইতিমধ্যে ক্যানোনিকাল পেয়ারে বাঁধা PUBLIC#351-কে নির্দেশ করে) থেকে কখনোই নতুন ডুপ্লিকেট তৈরি করা যাবে না।
        src_body_raw = str(source_issue.get("body") or "")
        if MIRROR_LABEL in src_labels and (
            extract_body_peer_numbers(src_body_raw, resolved_peer)
            or parse_sync_marker(src_body_raw) is not None
        ):
            return {
                "action": "skipped_unresolvable_mirror_origin",
                "source": f"{source_repo}#{issue_number}",
            }
        provisional_labels = compute_desired_labels(
            src_labels, [], title=src_title, add_mirror_label=True, normalize_aliases=normalize_aliases
        )
        if dry_run:
            return {
                "action": "would_create",
                "source": f"{source_repo}#{issue_number}",
                "peer_repo": resolved_peer,
                "labels": provisional_labels,
            }
        ensure_labels_exist(resolved_peer, provisional_labels, source_issue, api_fn, label_cache, normalize_aliases=normalize_aliases)
        placeholder_pair = hashlib.sha256(
            f"{source_repo.lower()}#{issue_number}".encode("utf-8")
        ).hexdigest()[:12]
        initial_marker = format_sync_marker(placeholder_pair, source_repo, issue_number)
        initial_body = _build_mirrored_body(
            initial_marker, source_repo, issue_number, sanitized_core_body
        )
        c_status, created = api_fn(
            f"https://api.github.com/repos/{resolved_peer}/issues",
            "POST",
            {
                "title": src_title,
                "body": initial_body,
                "labels": provisional_labels,
            },
        )
        if c_status not in (200, 201) or not isinstance(created, dict):
            raise RuntimeError(
                f"Failed creating mirror in {resolved_peer} (HTTP {c_status}): {created}"
            )
        peer_num = int(created["number"])
        peer_issues.append(created)
        pair_id = compute_pair_id(source_repo, issue_number, resolved_peer, peer_num)
        final_peer_marker = format_sync_marker(
            pair_id, source_repo, issue_number, resolved_peer, peer_num
        )
        final_peer_body = _build_mirrored_body(
            final_peer_marker, source_repo, issue_number, sanitized_core_body
        )
        api_fn(
            f"https://api.github.com/repos/{resolved_peer}/issues/{peer_num}",
            "PATCH",
            {"body": final_peer_body},
        )
        src_marker = format_sync_marker(
            pair_id, source_repo, issue_number, resolved_peer, peer_num
        )
        updated_src_body = upsert_sync_marker(str(source_issue.get("body") or ""), src_marker)
        if updated_src_body != str(source_issue.get("body") or ""):
            api_fn(
                f"https://api.github.com/repos/{source_repo}/issues/{issue_number}",
                "PATCH",
                {"body": updated_src_body},
            )
        if MIRROR_LABEL not in src_labels:
            # বাংলা: additive POST (PUT নয়) — সমান্তরাল labeled ইভেন্টের লেবেল মুছে যায় না; ইকো-রাউন্ড-ট্রিপও লাগে না।
            ensure_labels_exist(source_repo, [MIRROR_LABEL], source_issue, api_fn, label_cache)
            api_fn(
                f"https://api.github.com/repos/{source_repo}/issues/{issue_number}/labels",
                "POST",
                {"labels": [MIRROR_LABEL]},
            )
        comments_backfilled = backfill_comments(
            source_repo, issue_number, resolved_peer, peer_num, api_fn=api_fn
        )
        action_taken = "created"
    else:
        peer_num = int(existing_peer["number"])
        pair_id = compute_pair_id(source_repo, issue_number, resolved_peer, peer_num)
        peer_existing_labels = _extract_label_names(existing_peer)
        desired_labels = compute_desired_labels(
            src_labels,
            peer_existing_labels,
            normalize_aliases=normalize_aliases,
            title=src_title,
            add_mirror_label=True,
            label_delta=label_delta,
            replace_synced=event_action == "reconcile-current",
        )
        existing_peer_marker = parse_sync_marker(existing_peer.get("body"))
        if resolved_peer.lower() == SSOT_REPO.lower() and MIRROR_LABEL not in peer_existing_labels:
            origin_repo = resolved_peer
            origin_num = peer_num
        else:
            origin_repo = (
                existing_peer_marker["src_repo"] if existing_peer_marker else source_repo
            )
            origin_num = (
                int(existing_peer_marker["src_num"]) if existing_peer_marker else issue_number
            )
        peer_partner_repo = (
            resolved_peer
            if origin_repo.lower() == source_repo.lower()
            else source_repo
        )
        peer_partner_num = (
            peer_num
            if origin_repo.lower() == source_repo.lower()
            else issue_number
        )
        desired_marker = format_sync_marker(
            pair_id, origin_repo, origin_num, peer_partner_repo, peer_partner_num
        )

        # বাংলা মন্তব্য: সোর্স ইস্যুর নিজস্ব sync marker যদি পুরোনো পিং-পং নম্বরে আটকে থাকে, তাও মেরামত করো।
        repaired_src_body = upsert_sync_marker(str(source_issue.get("body") or ""), desired_marker)
        if repaired_src_body.strip() != str(source_issue.get("body") or "").strip() and not dry_run:
            api_fn(
                f"https://api.github.com/repos/{source_repo}/issues/{issue_number}",
                "PATCH",
                {"body": repaired_src_body},
            )
            if action_taken == "noop":
                action_taken = "repaired_source_marker"

        # Preserve peer's body layout when only labels/state changed, or update body if content changed
        peer_current_body = str(existing_peer.get("body") or "")
        if existing_peer_marker and origin_repo.lower() == resolved_peer.lower():
            desired_body = upsert_sync_marker(peer_current_body, desired_marker)
        else:
            desired_body = _build_mirrored_body(
                desired_marker, source_repo, issue_number, sanitized_core_body
            )

        patch_payload: dict[str, Any] = {}
        if str(existing_peer.get("title") or "").strip() != src_title:
            patch_payload["title"] = src_title
        if peer_current_body.strip() != desired_body.strip():
            patch_payload["body"] = desired_body
        if sorted(peer_existing_labels) != desired_labels:
            patch_payload["labels"] = desired_labels
            if not dry_run:
                ensure_labels_exist(resolved_peer, desired_labels, source_issue, api_fn, label_cache, normalize_aliases=normalize_aliases)
        peer_state = str(existing_peer.get("state") or "open")
        # বাংলা: ব্যাচ ব্যাকফিলে (--reconcile) ইতিমধ্যে বন্ধ থাকা পিয়ারকে কখনোই পুনরায় ওপেন করা হবে না;
        # কেবল রিয়েল-টাইম `reopened` ইভেন্টেই বন্ধ পিয়ার পুনরায় খোলা বৈধ।
        if state_patch_allowed(peer_state, src_state, backfill=backfill, event_action=event_action):
            patch_payload["state"] = src_state
            if src_state_reason:
                patch_payload["state_reason"] = src_state_reason

        if patch_payload and not dry_run:
            p_status, patched = api_fn(
                f"https://api.github.com/repos/{resolved_peer}/issues/{peer_num}",
                "PATCH",
                patch_payload,
            )
            if p_status != 200:
                raise RuntimeError(
                    f"Failed updating peer {resolved_peer}#{peer_num} (HTTP {p_status}): {patched}"
                )
            action_taken = "updated"
        elif patch_payload and dry_run:
            action_taken = "would_update"
        if backfill:
            comments_reconciled = reconcile_comments(
                source_repo, issue_number, resolved_peer, peer_num, dry_run=dry_run, api_fn=api_fn
            )
            comments_backfilled = comments_reconciled["created"]

    duplicates: list[dict[str, Any]] = []
    if detect_duplicates and src_state == "open":
        duplicates = detect_and_flag_duplicates(
            source_repo,
            source_issue,
            resolved_peer,
            peer_issues,
            exclude_peer_num=peer_num,
            dry_run=dry_run,
            api_fn=api_fn,
        )

    if verify_honest and not dry_run:
        v_status, verified_peer = api_fn(
            f"https://api.github.com/repos/{resolved_peer}/issues/{peer_num}", "GET", None
        )
        if v_status != 200 or not isinstance(verified_peer, dict):
            raise RuntimeError(
                f"Fail-honest verification failed: peer {resolved_peer}#{peer_num} unreadable."
            )
        verified_marker = parse_sync_marker(verified_peer.get("body"))
        if not verified_marker or verified_marker["pair"] != pair_id:
            raise RuntimeError(
                f"Fail-honest verification failed: {resolved_peer}#{peer_num} missing pair={pair_id}."
            )

    return {
        "action": action_taken,
        "pair_id": pair_id,
        "source": f"{source_repo}#{issue_number}",
        "peer": f"{resolved_peer}#{peer_num}",
        "duplicates": duplicates,
        "comments_backfilled": comments_backfilled,
        "comments_reconciled": comments_reconciled,
    }


def reconcile_repos(
    ssot_repo: str = SSOT_REPO,
    mirror_repo: str = PUBLIC_REPO,
    limit: int = 0,
    dry_run: bool = False,
    api_fn: ApiFn = gh_api_request,
) -> list[dict[str, Any]]:
    """বাংলা: ১০০% ইউনিয়ন ব্যাকফিল — দুই রেপোর সব ওপেন ইস্যু (limit=0 মানে সব) পেয়ার, লেবেল ও কমেন্টসহ।"""
    summary: list[dict[str, Any]] = []
    label_cache: dict[str, set[str]] = {}
    for repo, peer in ((ssot_repo, mirror_repo), (mirror_repo, ssot_repo)):
        open_issues = list_repo_issues(repo, state="open", api_fn=api_fn)
        peer_cache = list_repo_issues(peer, state="all", api_fn=api_fn)
        for item in open_issues[:limit] if limit > 0 else open_issues:
            try:
                res = sync_single_issue(
                    source_repo=repo,
                    issue_number=int(item["number"]),
                    peer_repo=peer,
                    dry_run=dry_run,
                    verify_honest=not dry_run,
                    detect_duplicates=False,
                    api_fn=api_fn,
                    peer_issues=peer_cache,
                    label_cache=label_cache,
                    backfill=True,
                )
            except RuntimeError as exc:  # বাংলা: একটি ইস্যুর ব্যর্থতায় পুরো ব্যাকফিল থামবে না, তবে লুকানোও হবে না
                res = {"action": "error", "source": f"{repo}#{item['number']}", "error": str(exc)[:300]}
            summary.append(res)
    return summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Real-time cross-repo issue + label sync + multi-agent duplicate guard."
    )
    parser.add_argument("--source-repo", default=os.environ.get("GITHUB_REPOSITORY", PUBLIC_REPO))
    parser.add_argument("--peer-repo", default="")
    parser.add_argument("--issue-number", type=int, default=0)
    parser.add_argument("--reconcile", action="store_true")
    parser.add_argument("--limit", type=int, default=0, help="0 = সব ওপেন ইস্যু (১০০%% ইউনিয়ন)")
    parser.add_argument("--label", default="", help="labeled/unlabeled ইভেন্টের লেবেল নাম")
    parser.add_argument("--label-action", choices=["", "labeled", "unlabeled"], default="")
    parser.add_argument("--event-action", default="",
                        help="রিয়েল-টাইম issues ইভেন্টের action (opened/closed/reopened/labeled …) — state ও duplicate নীতি")
    parser.add_argument("--reconcile-current", action="store_true",
                        help="Debounced burst: live issue + সম্পূর্ণ comment create/edit/delete reconcile")
    parser.add_argument("--comment-id", type=int, default=0)
    parser.add_argument("--comment-action", choices=["", "created", "edited", "deleted"], default="")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--verify", action="store_true", help="Fail-honest peer verification")
    parser.add_argument("--search", default="", help="Cross-repo pre-create search query")
    parser.add_argument("--check-claim", type=int, default=0, help="Check cross-repo claim status")
    parser.add_argument("--claim", type=int, default=0, help="Atomically claim across both repos")
    parser.add_argument("--agent-id", default=os.environ.get("AGENT_ID", "arena-agent"))
    args = parser.parse_args(argv)

    if args.search:
        matches = search_cross_repo_issues(args.search)
        print(json.dumps(matches, ensure_ascii=False, indent=2))
        return 0

    if args.check_claim or args.claim:
        target_num = args.claim or args.check_claim
        code, payload = check_or_claim_atomic(
            args.source_repo,
            target_num,
            agent_id=args.agent_id,
            apply_claim=bool(args.claim),
        )
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0 if code == 200 else 4

    if args.reconcile:
        results = reconcile_repos(limit=args.limit, dry_run=args.dry_run)
        errors = [r for r in results if r.get("action") == "error"]
        print(json.dumps({"reconciled": len(results), "errors": len(errors), "results": results}, ensure_ascii=False))
        return 1 if errors else 0

    if args.issue_number <= 0:
        parser.error("Provide --issue-number, --reconcile, --search, or --claim/--check-claim.")

    if args.comment_id and args.comment_action:
        result = sync_comment(
            args.source_repo,
            args.issue_number,
            args.comment_id,
            args.comment_action,
            peer_repo=args.peer_repo or None,
            dry_run=args.dry_run,
        )
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0

    result = sync_single_issue(
        source_repo=args.source_repo,
        issue_number=args.issue_number,
        peer_repo=args.peer_repo or None,
        dry_run=args.dry_run,
        verify_honest=args.verify,
        label_delta=(
            ("add" if args.label_action == "labeled" else "remove", args.label)
            if args.label and args.label_action
            else None
        ),
        event_action=("reconcile-current" if args.reconcile_current else args.event_action or None),
        backfill=args.reconcile_current,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
