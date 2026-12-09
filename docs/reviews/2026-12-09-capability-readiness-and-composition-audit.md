# Capability Readiness & Composition Audit — 2026-12-09

**Status:** Phase-0 static inventory (documented, code-verified). **Not** a production-readiness attestation, **not** a benchmark result, **not** a fine-tuning plan approval.
**Scope:** `Supremeai-bd/supremeai-public` @ `arena/54ee2884` (branch of `main` @ `90e0b2e`).
**Method:** read-only static inspection of the code paths named below, plus the tests that exercise them. Every claim here names the file and line-level construct it came from. Anything unverified is marked **unverified**.

This document exists to stop the gap between _what the product says it does_ and _what the code actually does_ from being invisible. It was produced after two fake-success bugs (#839) were found in the control plane, on the hypothesis that the same class of defect would appear in the model/orchestration layer. It does.

---

## 1. Claim vs. verified fact

| #   | What the UI / contract implies                                                                                                                                                                         | What the code does                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Verdict                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| C1  | Six models (`supreme-spark`, `-core`, `-reason`, `-deep`, `supremeai-web`, `supremeai-api`) with different capability profiles: latency Ultra-Fast→Deep-Compute, reasoning High→Extreme, context 1M→2M | `src/server/geminiVision.ts:195-200` — `resolveUpstreamGeminiModel()` **ignores both arguments and returns the literal `'gemini-2.5-pro'`**. Every chat request, whichever brand is selected, is served by the same upstream engine.                                                                                                                                                                                                                                                | **Contradicted** — branding is not routing                             |
| C2  | `reasoningCapability: Extreme` / `contextTokens: 2,000,000` per model                                                                                                                                  | Those strings live in `packages/contracts/models.json` and are rendered as-is (`src/shared/platformCatalog.ts:81-93`). No runtime check reads them; no capability gate consults them before advertising a model.                                                                                                                                                                                                                                                                    | **Unverified** — decorative metadata, not a capability registry        |
| C3  | "Auto" routing picks the cheapest adequate model for the task                                                                                                                                          | `resolveServerAutoModel()` (`src/server/geminiVision.ts:150-193`) is a **keyword regex over the last user message** (architecture→reason, project→deep, latest→web, else core, fallback spark). It never consults price, quota, health, latency or circuit state.                                                                                                                                                                                                                   | **Partially true** — it does vary the _label_, not the engine (see C1) |
| C4  | A reply comes from an AI model                                                                                                                                                                         | **Fixed** in this change. Previously, with `GEMINI_API_KEY` absent or left as `MY_GEMINI_API_KEY`, `src/server/chatNodeBackend.ts` synthesised a markdown "Architectural Insight" that said _"SupremeAI Studio has processed your request through the `${model}` pipeline"_, echoed the user's prompt back, streamed it word-by-word over SSE, and returned HTTP 200 with `servedModel: <brand>`. No model ran.                                                                     | **Was fabricated** — now honest 503 `provider_not_configured`          |
| C5  | Cost-aware routing with budget caps                                                                                                                                                                    | `src/services/adaptiveRouteScorer.ts` implements latency/failure/quota scoring over relay lanes — real logic, well covered by tests. But it scores _relay lanes_, not models, and is not consulted by `chatNodeBackend`'s model choice. `src/services/modelRouterService.ts` is an admin override UI (read/write `/api/admin/model-router`), also not in the chat path.                                                                                                             | **Exists, not wired** to the chat path                                 |
| C6  | Tool loop (`web_search`, `open_url`, 12 agent tools) available to chat                                                                                                                                 | **Corrected after deeper tracing — worse than first reported.** `AGENT_TOOL_NAMES` (12 tools) and `wrapUntrustedWebContent()` exist only as _declarations_ in `src/generated/studioContracts.ts` / `src/shared/agentToolContracts.ts`. A repo-wide search finds **no executor, dispatcher or handler for any of those 12 names** outside the generated file. `src/server/routes/stream.ts:207` only _passes through_ `tool_calls` deltas from a remote gateway; it never runs them. | **Declared, not implemented** — see §2 gap G3                          |
| C7  | Provider health / fallback chain                                                                                                                                                                       | `/api/admin/model-router` on the edge returns rows from Supabase `mcp_model_registry` (`src/server/routes/edgeParityRoutes.ts:277-281`) — a registry listing, not a health probe. There is a real vision cascade with cooldown/classified errors (`src/shared/visionRouting.ts`), but no equivalent for text chat.                                                                                                                                                                  | **Split** — vision has one, chat does not                              |

### Why C4 mattered most

The fabricated answer is worse than an error, because it is _indistinguishable from success_:

- it arrives over a normal `200` with a plausible `routeMeta.servedModel`;
- it is model-shaped prose with headings and a code block;
- it quotes the user's own words back, so it looks responsive;
- nothing in the UI says the engine was missing.

A user cannot audit this, and neither can a benchmark — which is exactly why a "70% of tasks work" intuition must be measured, not assumed. `src/server/routes/stream.test.ts` previously asserted this behaviour (`toContain('SupremeAI Studio Intelligence Engine')`), so the test suite protected the illusion. That is the same failure mode as #839: **tests that encode the bug**.

---

## 2. Request-to-execution map (text chat)

```
Browser chatService.streamChat
  └─ /api/v1/stream/chat ──────────────► src/server/routes/stream.ts
       │                                   • forwards gateway SSE, passes tool_calls through
       │                                   • NO model choice, NO tool execution
       └─ fallback: /api/chat ───────────► src/server/chatNodeBackend.ts
                                            • quota ✓  tier/model policy ✓  multimodal flag ✓
                                            • resolveServerAutoModel (regex) → brand label
                                            • resolveUpstreamGeminiModel → ALWAYS gemini-2.5-pro
                                            • GoogleGenAI(apiKey) → generateContent / stream
                                            • optional MoA critic (also gemini-2.5-pro)
                                            • no provider: was fabricated text → now 503
```

Gaps, in priority order:

- **G1 — Fabricated answer on missing provider.** Fixed in this change. Route test now asserts `503` + `errorCode:'provider_not_configured'` and asserts the fake payload is _absent_.
- **G2 — Six brands, one engine.** `resolveUpstreamGeminiModel` is the single point where this is decided. Until it actually maps brand→engine, every capability claim in `models.json` (`contextTokens`, `reasoningCapability`, `latencyRating`) is unbacked. **This is the highest-value next fix**, and it is a _routing_ fix — not a fine-tuning fix.
- **G3 — The 12 agent tools have no implementation in this repo. ✅ Now recorded accurately.**
  Correction to the first pass of this document, which said tools "exist" on a separate surface.
  They do not: the names are generated contract constants, and no code in this repository handles
  them. `stream.ts` forwards `tool_calls` from a remote gateway, so tool execution (if any)
  happens **outside this repo** and is therefore **unverified from here**. Consequence for the
  capability plan: any "70% of tasks" estimate that assumes tool use is measuring a path this
  repo cannot observe. Do not build a tool executor blindly — first establish whether the private
  gateway owns tools; if it does, this repo's job is only the typed contract + receipt handling.

- **G4 — No text-chat provider health. ✅ FIXED.** `classifyChatError()` distinguishes rate-limit / expired-credentials / retired-engine / safety-refusal / timeout / overload, maps each to a truthful HTTP status (no blanket 500), marks whether retrying is worthwhile, and sanitizes provider text so secrets cannot leak. `ChatEngineCooldownRegistry` records failures so a broken engine is skipped instead of retried blindly.
- **G5 — No cost/telemetry on the chat path.** `tokenUsage` is returned when the provider supplies it, but nothing classifies, prices or caps it per request. The adaptive scorer exists but scores relay lanes only.
- **G6 — `servedModel` is the brand, not the engine.** `chatNodeBackend:466` emits `servedModel: validatedModel`. The truthful value is the upstream engine. Fixing G2 also fixes this display.

---

## 3. Phase-0 deliverables — status

| Deliverable                      | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Model & capability inventory** | §1 table above. Provider auth/quota/pricing columns: **unverified** (requires live config + billing access, not available in this sandbox).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Request-to-execution map**     | §2. Text path fully traced; MCP agent surface only partly.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Quality baseline**             | **Routing half done, answer quality not.** `src/evals/routing` now holds 7 labelled splits (249 cases) and `npm run eval:routing`. The generalisation figure is **66.7% (24/36) on held-out-v7** (run once, never tuned) and **69.2% (27/39) on held-out-v8** (partial holdout); the dev/tuned splits read 100% and are upper bounds, not evidence (see `src/evals/routing/BASELINE.md`). This measures _tier selection_ only. **Answer correctness, hallucination, latency and cost are still unmeasured**, so the "~70%/~80% of tasks" figures remain **hypotheses with no denominator** — a routing benchmark is not that denominator. |
| **Budget sheet**                 | **Arithmetic done, inputs absent.** `src/evals/budget` computes cost/revenue/margin from token counts, but every price is a seed value (`verified: false`) and there is no usage ledger, so **no production dollar figure exists**. Unknown prices return `null`, never 0; a partially measured set returns a `null` total and names the missing line (`BUDGET.md`). The console's gross-margin percentage — previously derived from those seed prices with `                                                                                                                                                                             |     | 0` fallbacks — now shows "—". Cheapest real step: one ledger row per completion (model, input/output tokens, tenant, timestamp). |
| **Data readiness**               | **Checked; one real gap.** See `src/evals/data/DATA_READINESS.md`. No fine-tuning corpus exists in this repo (the largest risk is absent). But there is no consent record distinguishing "stored to answer you" from "used for training", and `source_quote` keeps verbatim email/chat lines with no redaction. Separately: the `learning_data` and `ai_memory` prune targets point at tables **no migration in this repo creates** — the API now reports `tablePresent: false` for them so a zero count is not read as "retention handled".                                                                                              |
| **Gap-to-solution decision**     | §4, for the three gaps that are decidable today.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

---

## 4. Gap → cheapest effective solution (not fine-tuning)

| Gap                      | Cheapest correct fix                                                                                                                                                                                 | Why not fine-tuning                                                             |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| G2 brand≠engine          | Make `resolveUpstreamGeminiModel` a real mapping table (brand → engine + declared capabilities), and make it _fail closed_ for brands with no mapping. Then `servedModel` reports what actually ran. | Fine-tuning cannot make six different engines out of one. This is a wiring bug. |
| G4 no chat health        | Reuse the vision pattern: classify HTTP errors, cooldown map, fail-closed to a truthful "unavailable" instead of 500.                                                                                | Availability is infrastructure, not learned behaviour.                          |
| G6 misleading provenance | Emit engine + brand in `routeMeta` (`servedModel` = engine, `requestedBrand` = brand). One-line change once G2 lands.                                                                                | Provenance is data, not capability.                                             |

**Do not** start a fine-tune while G2 is open: any measured improvement would be confounded by the fact that the "model" label never influenced which engine answered.

---

## 5. What this document does not claim

- It does not claim any capability score, pass rate, or parity with ChatGPT/Gemini. No held-out evaluation has been run.
- It does not claim the six brands are worthless — the _labels_ drive prompt/thinking-budget config (`buildGeminiGenerateConfig`), so they are not pure decoration. But they do **not** select different engines, and `models.json` presents them as if they did.
- It does not claim the adaptive scorer is dead code — it is real, tested logic in the relay path; it simply is not on the chat model path.
- It does not approve a production rollout, a fine-tune run, or a spend increase.

## 6. Next three actions (in order)

1. ~~**G2**~~ — ✅ done: real brand→engine mapping, fail closed on unmapped brands, `servedModel` = engine, contract tests for the six-brand/one-engine state. Follow-up: derive `models.json` from the routing profiles.
2. **G1 follow-through** — verify the honest 503 renders correctly in each entrypoint (browser chat, VS Code gateway, schedule evaluation) and that no caller string-matches the old fake text.
3. ~~**G4**~~ — ✅ done: `chatErrorRouting.ts` (classify + sanitize + cooldown), wired into the `/api/chat` catch path, 15 unit tests + a route test proving the classified status reaches the client.

---

## 7. Fabricated-metric sweep (same class, other surfaces)

After G1/G2/G4 the "plausible number that no measurement produced" pattern was
hunted across admin telemetry. Four more instances, all fixed:

| Surface                       | Fabrication                                                                                 | Now                                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `adminProviders` (3 sites)    | `p95LatencyMs = avg × 1.45 / 1.5 / 1.55`                                                    | the measured observation, no scaling; `AdminProviderKeysView` shows `—` instead of a `?? latency × 1.45` fallback |
| `llmLatency` gateway row      | `successRate: … : 100` with **zero** samples                                                | `null` + `provenance: 'unmeasured'`                                                                               |
| `llmLatency` probe row        | `offline ? 0 : 100` off a single health probe                                               | `0` when offline (measured), otherwise `null`                                                                     |
| `llmLatency` `edge-proxy` row | hardcoded `httpStatus: 200`, `successRate: 100` for a row where no upstream request happens | `successRate: null`, `sampleCount: 0`, `provenance: 'unmeasured'`                                                 |

The type is now `successRate: number | null`, so consumers cannot ignore the
distinction. Two had to be fixed as a consequence: `ProviderRadar` rendered
`Number(null)` as `0.0%`, and `AdminLlmGatewayView` averaged nulls as `0`,
silently dragging the fleet average down; it now averages only measured
providers and renders `—` when none are measured.

Regression tests assert the absent value explicitly (`toBeNull()`), and two
pre-existing tests that had encoded the fabrication were corrected — including
one titled _"eliminates fabricated sample counts"_ that still demanded
`successRate === 100`.

### Correction log

- §1 row C6 originally said the 12 agent tools "exist on a separate surface".
  Deeper tracing found **no executor anywhere in this repo**; the row and gap
  G3 were corrected rather than left as the tidier claim.

---

## 8. Implementation follow-up (2026-12-09)

The audit above is a snapshot at the base commit in its header. Follow-up work in the active
branch adds implementation without retroactively changing that original observation:

- **G5 telemetry — code implemented, production persistence still unproven.** Node inference
  paths now write one correlated row per attempted provider call, with `request_id`, 1-based
  `attempt_index`, and `attempt_kind` (completion, vision candidate, MoA critic, or webhook
  relay). The vision cascade's failed candidates and webhook-to-local fallback are represented
  separately; a remote gateway proxy remains excluded to prevent duplicate billing. The
  migration and PostgREST sink have tests. The migration was applied to the connected
  `supremeai-sg-prod` project as `20261209200441_completion_usage_ledger` and
  `20261209200613_completion_usage_ledger_privileges`; post-apply checks confirmed the table,
  retention function, `pg_cron` schedule (`23 3 * * *`), and both migration-history entries. An
  ACL audit caught Supabase default grants that had given `service_role` DELETE/TRUNCATE and
  optional app/CI roles table access. The follow-up migration reduced `service_role` to INSERT
  and removed those optional-role table grants; post-fix privilege checks passed. A
  transaction-scoped `SET LOCAL ROLE service_role` insert smoke test passed and was rolled back,
  with zero residual rows confirmed. A second rollback-only test ran under `SET LOCAL ROLE
service_role`, inserted one synthetic 91-day-old row, called `prune_completion_usage(90)`, asserted
  exactly one row was removed, reset the role to verify the marker was gone, and rolled back with zero
  residual rows. The retention function's SQL behavior is exercised, but scheduled
  `pg_cron` execution and the live PostgREST HTTP adapter remain unverified; do not quote durable
  usage totals yet.
- **Answer-quality denominator — harness implemented, model result still not measured.**
  `src/evals/answerQuality/held-out-v1.json` contains 64 sealed deterministic tasks and the
  runner rejects incomplete runs rather than reporting a smaller denominator. The no-input
  CLI reports `status: unmeasured` and `taskSuccessRate: null`. The suite covers arithmetic,
  structured extraction, normalization, and explicit-rule application only; open-ended answer
  quality, hallucinations, human agreement, latency, and cost remain unmeasured. No model has
  been run on this held-out set, so the ~70%/~80% roadmap numbers remain hypotheses.
- **Prices — still blocked on evidence.** `pricing.json` remains unverified; a provider invoice
  or published rate card is required before marking any cost as real.
