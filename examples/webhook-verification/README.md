# SupremeAI Webhook Verification & Inbound Stealth Ingest (`K2.1` / `K2.2`)

Zero-dependency Python 3 reference verifier and producer demo for [`packages/contracts/webhook-ingest.schema.json`](../../packages/contracts/webhook-ingest.schema.json).

## Files

- **`verify.py`** — Constant-time `X-SupremeAI-Signature: sha256=<hex>` verifier over raw HTTP request bytes + strict validator for `webhook-ingest.schema.json`.
- **`ingest_demo.py`** — Producer example posting an event to `POST /v1/webhooks/ingest` with `Authorization: Bearer $SUPREMEAI_API_KEY` and optional `X-SupremeAI-Signature`.

## Quick Verification (Zero Network)

```bash
python3 examples/webhook-verification/verify.py --self-test
python3 examples/webhook-verification/ingest_demo.py --dry-run
```

## Live Inbound Stealth Ingest

```bash
export SUPREMEAI_CORE_URL="https://supremeai-studio.pages.dev"
export SUPREMEAI_API_KEY="sk-supreme-..."
export WEBHOOK_INGEST_SECRET="whsec_..." # optional when gateway enforces HMAC

python3 examples/webhook-verification/ingest_demo.py \
  --event "deploy.completed" \
  --service "acme-release-bot" \
  --severity "success" \
  --message "Production deployment v2.5.0 finished with 0 warnings" \
  --dedupe-key "acme-deploy-v2.5.0"
```

### Stealth Consumption Rules

1. **Unified Key**: Authenticate with `Authorization: Bearer $SUPREMEAI_API_KEY` (never embed `SUPREMEAI_API_KEY` in browser `VITE_*` variables).
2. **Raw-Byte HMAC**: When `WEBHOOK_INGEST_SECRET` is configured, sign the exact UTF-8 byte buffer sent on the wire (`X-SupremeAI-Signature: sha256=<hex>`). Re-serializing JSON invalidates the digest.
3. **Quiet Context Injection**: Accepted events do **not** fire noisy chat/channel pings. They are deduplicated (`dedupeKey`), stored for admin audit (`/api/admin/alerts`), and summarized into the SupremeAI assistant's context window when relevant.
