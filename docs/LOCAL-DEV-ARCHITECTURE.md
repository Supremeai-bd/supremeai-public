# Local Dev & Security Architecture

This guide maps the moving pieces of **SupremeAI Studio** (`supremeai-public`) so contributors can run, debug, and test every surface locally with parity to CI and production.

## Runtime Layers

| Surface                                              | Entry Point                       | Local Command                                                           |
| ---------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------- |
| Web UI (React 19 + Vite 6)                           | `index.html`, `src/main.tsx`      | `npm run dev`                                                           |
| Studio Server (Express 5 + Hono adapter + WS bridge) | `server.ts`, `src/server/*`       | `npm run dev:server` (or `tsx server.ts`)                               |
| Cloudflare Pages Functions (Edge Hono parity)        | `functions/*`, `src/api/routes/*` | `node scripts/build-cloudflare-functions.mjs`                           |
| Tauri Desktop App (Rust + WebView)                   | `src-tauri/src/*`                 | `npx tauri dev` (requires Rust toolchain)                               |
| VS Code Extension                                    | `packages/vscode-extension/*`     | `cd packages/vscode-extension && npm ci && npm run compile && npm test` |

## Node & Python Parity

- Node.js version: **24** (`.nvmrc` and all GitHub Actions workflows use `node-version: '24'`).
- Python CI scripts: `python3 -m unittest discover -s scripts/ci -p 'test_*.py'`.
- Separate package lock: `packages/vscode-extension` manages its own `node_modules`; install and test it independently before changing `packages/vscode-extension/src/*`.

## Key Security Environment Variables

| Variable                                 | Purpose                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_KEY_SIGNING_SECRET`                 | Preferred HMAC-SHA256 secret used by `src/api/routes/browserProxyCrypto.ts` to mint and verify short-lived signed browser asset-proxy tokens (`pat1.<exp>.<sig>`, 15-minute TTL) so raw Bearer tokens are never embedded inside proxied HTML. Falls back to `SUPREMEAI_MASTER_KEY`, then `SESSION_SECRET`. |
| `REDIS_URL`                              | When configured, `PersistentSessionMap` (`src/server/redisStore.ts`) persists active auth sessions, admin sessions, refresh tokens, and **revoked session token hashes** (`supremeai:revoked_tok:`) across server restarts/instances. Hydration uses cursor-based `SCAN` rather than blocking `KEYS`.      |
| `TRUST_PROXY_HOPS`                       | Controls `resolveWsClientIp` in `src/server/wsBridge.ts`: `0` ignores `X-Forwarded-For` and uses the socket address; a positive integer `N` picks the `N`-th hop from the right. When unset, legacy first-hop behavior is preserved for backwards compatibility.                                           |
| `WS_REQUIRE_ORIGIN`                      | When set to `'true'` in production, WebSocket upgrade requests without an `Origin` header are rejected (`isAllowedWsOrigin`).                                                                                                                                                                              |
| `GITHUB_TOKEN` / `GITHUB_READONLY_TOKEN` | Server-side fallback tokens on `projects` routes are strictly scoped to trusted org repositories (`Supremeai-bd`). Caller-supplied `x-github-token` is always required to fork repositories (`POST /api/v1/projects/fork`).                                                                                |
| `TAURI_SIGNING_PRIVATE_KEY`              | Required in CI Secrets before enabling `bundle.createUpdaterArtifacts: true` in `src-tauri/tauri.conf.json`. Leave `false` until signing keys are provisioned.                                                                                                                                             |

## Browser Vault Encryption Modes

`src/services/browserVaultService.ts` encrypts saved browser sessions/credentials with WebCrypto AES-256-GCM:

- **Default mode:** Random 256-bit key stored in `safeStorage` (`BROWSER_VAULT_KEY_STORAGE`).
- **Opt-in passphrase mode:** Call `enableVaultPassphrase(passphrase)` to derive a non-extractable memory-only key via PBKDF2-SHA256 (`210,000` iterations, random 16-byte salt), re-encrypt existing entries, store only KDF metadata (`BROWSER_VAULT_KDF_META_STORAGE`), and delete the raw stored key. Call `lockVault()` to clear memory and `unlockVaultWithPassphrase(passphrase)` to restore access.

## Pre-PR Verification Checklist

```bash
npm run typecheck
npm run typecheck:edge
npm run test:security
node scripts/check-i18n.mjs
node scripts/check-server-budget.mjs
node scripts/verify-cross-repo-contracts.mjs
python3 -m unittest discover -s scripts/ci -p 'test_*.py'
npx vitest run
```
