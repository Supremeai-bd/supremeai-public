#!/usr/bin/env python3
"""Zero-dependency HMAC-SHA256 & Inbound Envelope Verifier for SupremeAI Webhooks.

Covers:
  - Inbound Stealth Ingest contract (`packages/contracts/webhook-ingest.schema.json`, K2.1/K2.2)
  - Raw-byte `X-SupremeAI-Signature: sha256=<64-hex>` signing & constant-time verification

Run self-tests:
  python3 examples/webhook-verification/verify.py --self-test
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import re
import sys
from pathlib import Path
from typing import Any

SIGNATURE_HEADER = "X-SupremeAI-Signature"
SIGNATURE_SCHEME = "sha256="
HEX_DIGEST_RE = re.compile(r"^[0-9a-f]{64}$")
EVENT_NAME_RE = re.compile(r"^[a-z][a-z0-9._-]{2,63}$")
SERVICE_ID_RE = re.compile(r"^[a-z][a-z0-9-]{1,63}$")
RFC3339_UTC_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$")
VALID_SEVERITIES = frozenset({"info", "success", "warning", "error"})
PERMITTED_ENVELOPE_KEYS = frozenset(
    {"event", "service", "severity", "message", "link", "timestamp", "dedupeKey", "context"}
)

CONTRACT_SCHEMA_PATH = (
    Path(__file__).resolve().parents[2] / "packages" / "contracts" / "webhook-ingest.schema.json"
)


def compute_signature(raw_body: bytes, secret: str) -> str:
    """Compute `sha256=<hex>` HMAC-SHA256 over exact raw request bytes."""
    if not isinstance(raw_body, (bytes, bytearray)):
        raise TypeError("raw_body must be raw bytes, not str or dict")
    if not secret:
        raise ValueError("secret must be non-empty")
    mac = hmac.new(secret.encode("utf-8"), bytes(raw_body), hashlib.sha256).hexdigest()
    return f"{SIGNATURE_SCHEME}{mac}"


def verify_signature(raw_body: bytes, secret: str, header_value: str | None) -> bool:
    """Fail-closed constant-time verification over raw HTTP request bytes."""
    if not secret or not header_value or not isinstance(raw_body, (bytes, bytearray)):
        return False
    if not header_value.startswith(SIGNATURE_SCHEME):
        return False
    candidate_hex = header_value[len(SIGNATURE_SCHEME) :]
    if not HEX_DIGEST_RE.match(candidate_hex):
        return False
    expected = compute_signature(bytes(raw_body), secret)
    return hmac.compare_digest(header_value, expected)


def validate_ingest_envelope(payload: Any) -> tuple[bool, str]:
    """Validate an inbound event dict against `packages/contracts/webhook-ingest.schema.json`."""
    if not isinstance(payload, dict):
        return False, "Payload must be a JSON object."

    unexpected = set(payload.keys()) - PERMITTED_ENVELOPE_KEYS
    if unexpected:
        return False, f"Unsupported top-level properties: {sorted(unexpected)}"

    event = payload.get("event")
    if not isinstance(event, str) or not EVENT_NAME_RE.match(event):
        return False, "Field 'event' must match ^[a-z][a-z0-9._-]{2,63}$."
    if event.startswith("supremeai."):
        return False, "Prefix 'supremeai.' is reserved for platform-emitted events."

    service = payload.get("service")
    if not isinstance(service, str) or not SERVICE_ID_RE.match(service):
        return False, "Field 'service' must match ^[a-z][a-z0-9-]{1,63}$."

    severity = payload.get("severity")
    if not isinstance(severity, str) or severity not in VALID_SEVERITIES:
        return False, "Field 'severity' must be one of info, success, warning, error."

    message = payload.get("message")
    if not isinstance(message, str) or not (1 <= len(message) <= 2000):
        return False, "Field 'message' must be a non-empty string up to 2000 chars."

    timestamp = payload.get("timestamp")
    if not isinstance(timestamp, str) or not RFC3339_UTC_RE.match(timestamp):
        return False, "Field 'timestamp' must be an RFC 3339 / ISO 8601 timestamp."

    if "link" in payload:
        link = payload["link"]
        if not isinstance(link, str) or not link.startswith("https://") or len(link) > 2048:
            return False, "Optional 'link' must be an https:// URI up to 2048 chars."

    if "dedupeKey" in payload:
        dedupe = payload["dedupeKey"]
        if not isinstance(dedupe, str) or len(dedupe) > 200:
            return False, "Optional 'dedupeKey' must be a string up to 200 chars."

    if "context" in payload:
        ctx = payload["context"]
        if not isinstance(ctx, dict) or len(ctx) > 24:
            return False, "Optional 'context' must be a flat object with at most 24 keys."
        for k, v in ctx.items():
            if isinstance(v, bool) or isinstance(v, (int, float)):
                continue
            if isinstance(v, str) and len(v) <= 500:
                continue
            return False, f"Context value for {k!r} must be scalar (bool, number, or string <= 500 chars)."

    return True, "ok"


def run_self_test() -> int:
    if not CONTRACT_SCHEMA_PATH.is_file():
        print(f"FAIL: missing schema file at {CONTRACT_SCHEMA_PATH}", file=sys.stderr)
        return 1

    schema = json.loads(CONTRACT_SCHEMA_PATH.read_text(encoding="utf-8"))
    examples = schema.get("examples") or []
    if not examples:
        print("FAIL: webhook-ingest.schema.json contains no examples", file=sys.stderr)
        return 1

    secret = "whsec_test_stealth_ingest_secret_2026"
    for idx, sample in enumerate(examples):
        ok, reason = validate_ingest_envelope(sample)
        if not ok:
            print(f"FAIL: schema example #{idx} rejected: {reason}", file=sys.stderr)
            return 1
        raw = json.dumps(sample, separators=(",", ":")).encode("utf-8")
        sig = compute_signature(raw, secret)
        if not verify_signature(raw, secret, sig):
            print(f"FAIL: round-trip signature verification failed on example #{idx}", file=sys.stderr)
            return 1
        # Whitespace re-serialization changes raw bytes -> must fail closed!
        pretty_raw = json.dumps(sample, indent=2).encode("utf-8")
        if verify_signature(pretty_raw, secret, sig):
            print("FAIL: re-serialized JSON bytes falsely matched raw signature", file=sys.stderr)
            return 1

    valid_raw = b'{"event":"ci.failure","service":"acme-ci","severity":"error","message":"build failed","timestamp":"2026-11-30T12:00:00Z"}'
    valid_sig = compute_signature(valid_raw, secret)

    negative_sig_cases = [
        ("empty secret", valid_raw, "", valid_sig),
        ("missing header", valid_raw, secret, None),
        ("wrong prefix", valid_raw, secret, valid_sig.replace("sha256=", "sha512=")),
        ("uppercase hex", valid_raw, secret, "sha256=" + valid_sig[7:].upper()),
        ("tampered body", valid_raw + b" ", secret, valid_sig),
    ]
    for label, body, sec, hdr in negative_sig_cases:
        if verify_signature(body, sec, hdr):
            print(f"FAIL: negative signature case {label!r} unexpectedly passed", file=sys.stderr)
            return 1

    reserved_event = {
        "event": "supremeai.internal",
        "service": "acme-bot",
        "severity": "info",
        "message": "reserved namespace attempt",
        "timestamp": "2026-11-30T12:00:00Z",
    }
    ok, _ = validate_ingest_envelope(reserved_event)
    if ok:
        print("FAIL: reserved 'supremeai.' event prefix was not rejected", file=sys.stderr)
        return 1

    nested_ctx = {
        "event": "deploy.done",
        "service": "acme-bot",
        "severity": "success",
        "message": "deployed",
        "timestamp": "2026-11-30T12:00:00Z",
        "context": {"nested": {"bad": True}},
    }
    ok, _ = validate_ingest_envelope(nested_ctx)
    if ok:
        print("FAIL: nested object in 'context' was not rejected", file=sys.stderr)
        return 1

    print(
        f"[webhook-verify] PASS: {len(examples)} schema examples + {len(negative_sig_cases) + 2} fail-closed checks green."
    )
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify SupremeAI webhook signatures and ingest envelopes.")
    parser.add_argument("--self-test", action="store_true", help="Run hermetic verification suite.")
    args = parser.parse_args()
    if args.self_test or len(sys.argv) == 1:
        return run_self_test()
    return 0


if __name__ == "__main__":
    sys.exit(main())
