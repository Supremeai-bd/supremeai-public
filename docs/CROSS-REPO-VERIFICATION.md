# Cross-Repo Contract & Schema Verification

Automated schema and contract verification between **`Supremeai-bd/supremeai-public`** (`packages/contracts/`) and **`Supremeai-bd/supremeai`** (`api-schemas/`) is active on every pull request via `scripts/verify-cross-repo-contracts.mjs` and `scripts/smart-pr-guard.mjs`.

## What Is Verified Automatically

1. **Canonical Contract Integrity (`packages/contracts/`):**
   - `models.json` — unique model IDs, display names, and `schemaVersion`.
   - `roles.json` — system persona IDs, titles, and non-empty `systemInstruction` prompts.
   - `themes.json` — theme catalog IDs and rendering configuration.
   - `sync-protocol.json` — real-time sync protocol envelope specification.
   - `inbox-adapter.ts` — exported TypeScript interfaces (`ChannelType`, `InboxItem`, `InboxAdapter`).
2. **4-Platform Embedded Parity (`packages/vscode-extension/src/contracts/`):**
   - Byte/JSON equivalence between root `packages/contracts/*.json` and the embedded VS Code Extension contracts (`npm run version:sync`).
3. **Cross-Repo Private `api-schemas/` Compatibility:**
   - When `PRIVATE_API_SCHEMAS_DIR` or a sibling `../supremeai/api-schemas/` checkout is present (local multi-repo workspace or CI cross-repo sync job), every JSON contract's `schemaVersion` is verified against `packages/contracts/`.

## Commands

```bash
# Run contract & cross-repo schema check standalone
npm run contract:verify

# Sync canonical contracts + versions across Web, Tauri, Cargo, Android, and VSIX
npm run version:sync

# Check cross-repo schema parity against an explicit private repo path
PRIVATE_API_SCHEMAS_DIR=/path/to/supremeai/api-schemas npm run contract:verify
```
