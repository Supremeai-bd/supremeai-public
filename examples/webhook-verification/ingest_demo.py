#!/usr/bin/env python3
"""Inbound Stealth Webhook Ingest Producer Demo (`POST /v1/webhooks/ingest`, K2.2).

Demonstrates sending an event conforming to `packages/contracts/webhook-ingest.schema.json`
using the unified `SUPREMEAI_API_KEY` credential and optional `X-SupremeAI-Signature`
HMAC-SHA256 header over raw UTF-8 request bytes.

Stealth Consumption Contract:
  Accepted events never trigger noisy chat/channel push pings. Instead, the gateway
  persists them into `alert_events` (deduplicated via `dedupeKey`) and quietly folds
  concise context into the SupremeAI assistant's conversation state when relevant.

Usage:
  # Hermetic dry-run (validates schema + raw-byte HMAC signature without network I/O):
  python3 examples/webhook-verification/ingest_demo.py --dry-run

  # Live send to SupremeAI Edge Gateway:
  SUPREMEAI_CORE_URL="https://supremeai-studio.pages.dev" \\
  SUPREMEAI_API_KEY="sk-supreme-..." \\
  WEBHOOK_INGEST_SECRET="whsec_..." \\
  python3 examples/webhook-verification/ingest_demo.py \\
    --event "ci.build.completed" \\
    --service "public-studio-ci" \\
    --severity "success" \\
    --message "Web Studio + Cloudflare Pages Functions bundle verified cleanly"
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from verify import (  # noqa: E402
    SIGNATURE_HEADER,
    compute_signature,
    validate_ingest_envelope,
    verify_signature,
)


def resolve_ingest_endpoint(explicit_url: str = "") -> str:
    base = (
        explicit_url.strip()
        or os.environ.get("SUPREMEAI_EDGE_GATEWAY_URL", "").strip()
        or os.environ.get("SUPREMEAI_CORE_URL", "").strip()
        or "https://supremeai-studio.pages.dev"
    ).rstrip("/")
    if base.endswith("/v1/webhooks/ingest"):
        return base
    return f"{base}/v1/webhooks/ingest"


def build_ingest_request(
    envelope: dict[str, Any],
    api_key: str,
    hmac_secret: str = "",
    endpoint: str = "",
) -> tuple[str, bytes, dict[str, str]]:
    ok, reason = validate_ingest_envelope(envelope)
    if not ok:
        raise ValueError(f"Envelope failed contract validation: {reason}")
    if not api_key.strip():
        raise ValueError("SUPREMEAI_API_KEY is required for /v1/webhooks/ingest")

    raw_bytes = json.dumps(envelope, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    headers: dict[str, str] = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Authorization": f"Bearer {api_key.strip()}",
    }
    if hmac_secret.strip():
        headers[SIGNATURE_HEADER] = compute_signature(raw_bytes, hmac_secret.strip())

    return resolve_ingest_endpoint(endpoint), raw_bytes, headers


def main() -> int:
    parser = argparse.ArgumentParser(description="Send or dry-run an inbound stealth webhook event.")
    parser.add_argument("--event", default="ci.verify.completed", help="Dot/kebab event identifier")
    parser.add_argument("--service", default="supremeai-public-demo", help="Kebab-case producer service id")
    parser.add_argument("--severity", default="success", choices=["info", "success", "warning", "error"])
    parser.add_argument(
        "--message",
        default="Inbound stealth webhook demo verified envelope and HMAC signature.",
    )
    parser.add_argument("--link", default="https://github.com/Supremeai-bd/supremeai-public")
    parser.add_argument("--dedupe-key", default="demo-ci-verify-2026-11-30")
    parser.add_argument("--endpoint", default="", help="Override gateway base URL or /v1/webhooks/ingest URL")
    parser.add_argument("--dry-run", action="store_true", help="Validate & sign locally without HTTP POST")
    args = parser.parse_args()

    now_iso = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    envelope: dict[str, Any] = {
        "event": args.event,
        "service": args.service,
        "severity": args.severity,
        "message": args.message,
        "link": args.link,
        "timestamp": now_iso,
        "dedupeKey": args.dedupe_key,
        "context": {
            "repo": "Supremeai-bd/supremeai-public",
            "stealth": True,
        },
    }

    api_key = os.environ.get("SUPREMEAI_API_KEY", "").strip()
    hmac_secret = os.environ.get("WEBHOOK_INGEST_SECRET", "").strip()

    if args.dry_run:
        demo_key = api_key or "sk-supreme-dry-run-placeholder"
        demo_secret = hmac_secret or "whsec_dry_run_placeholder"
        url, raw_bytes, headers = build_ingest_request(
            envelope, api_key=demo_key, hmac_secret=demo_secret, endpoint=args.endpoint
        )
        if not verify_signature(raw_bytes, demo_secret, headers.get(SIGNATURE_HEADER)):
            print("FAIL: dry-run signature verification failed", file=sys.stderr)
            return 1
        print(f"[ingest-demo] DRY-RUN PASS -> POST {url} ({len(raw_bytes)} bytes, stealth=true)")
        return 0

    if not api_key:
        print("Error: set SUPREMEAI_API_KEY (or pass --dry-run for local verification).", file=sys.stderr)
        return 1

    url, raw_bytes, headers = build_ingest_request(
        envelope, api_key=api_key, hmac_secret=hmac_secret, endpoint=args.endpoint
    )
    req = urllib.request.Request(url, data=raw_bytes, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            print(f"[ingest-demo] HTTP {resp.status}: {body}")
            return 0 if 200 <= resp.status < 300 else 1
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        print(f"[ingest-demo] HTTP {exc.code} error: {err_body}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
