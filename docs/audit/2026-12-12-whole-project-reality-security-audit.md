# SupremeAI সম্পূর্ণ প্রকল্পের Reality, Security, Durability ও Verification Audit

**তারিখ:** 2026-12-12 (UTC; live release শেষবার পুনঃপঠন ~23:26 UTC)  
**Public branch:** `arena/b846c30d-supremeai-public`  
**Public audit base / live Studio:** `c58a67c7c7447c45ecd648e042f866bfea88b6ba` (`v2.5.0`)  
**Private monorepo audit base:** `17036e68c3be6b4d26d534429724dd4fc851ee16`  
**Auditের সময় private `origin/main`:** `e9dc807beeffeb3a79efc121dba935b370b0cc0a` — base-এর পরের দুটি commit আলাদাভাবে পর্যালোচনা করা হয়েছে  
**ধরন:** read-only measured audit + isolated local repro; কোনো production write/mutation নয়

> **প্রথম সিদ্ধান্ত:** বর্তমান প্রমাণে **কোনো unconditional live P0 নিশ্চিত হয়নি**। তবে **৯টি confirmed P1** এবং **১টি configuration-conditional P1** আছে। সবচেয়ে বড় সমস্যা একটি মাত্র “হ্যাক” নয়; বরং একই feature-এর Public Studio, Cloudflare Pages/Edge, Render Gateway, Render Core ও local Express—ভিন্ন ভিন্ন implementation, ভিন্ন contract এবং ভিন্ন durability মডেল। কিছু সবুজ test ও healthy endpoint সত্যিকারের execution, persistence বা deployment freshness প্রমাণ করে না।

---

## 0. Executive summary

### 0.1 Severity ও evidence-এর অর্থ

| শ্রেণি | এই রিপোর্টে অর্থ |
|---|---|
| **P0** | unauthenticated বা সরাসরি remote compromise, broad secret/data exposure, অথবা অবিলম্বে পুরো platform-এর অকেজো/অক্ষতিগ্রস্ত হওয়ার নিশ্চিত প্রমাণ |
| **P1** | authenticated tenant-isolation ভাঙন, credential/payment/entitlement integrity ভাঙন, প্রধান feature-এর নিশ্চিত contract failure, persistent data loss, material cost-amplification, অথবা production rollout/recovery ব্যর্থতা |
| **P2** | সীমাবদ্ধ security hardening ঘাটতি, misleading completion/receipt, incomplete secondary capability, test/observability blind spot, schema/release governance drift |
| **P3** | dead code, cycle, maintainability, lint/docs/encoding ও hygiene |

Evidence tag:

- **[LIVE-READ]**: public non-sensitive `version/health/release` response বা GitHub/Supabase read-only metadata।
- **[REPRO]**: production স্পর্শ না করে local real handler/store/verifier চালানো হয়েছে; fake client/upstream/DB boundary স্পষ্ট।
- **[SOURCE]**: exact HEAD/live-SHA code ও route topology থেকে নিশ্চিত; production request পাঠিয়ে mutation করা হয়নি।
- **[CONDITIONAL]**: exploit/failure নির্দিষ্ট deployment key, env বা runtime selection-এর ওপর নির্ভর করে।
- **[UNVERIFIED]**: artifact/config unavailable—এটিকে pass বা fail কোনোটিই ধরা হয়নি।

### 0.2 Priority register

| ID | Severity | Surface | সিদ্ধান্ত | প্রমাণ ও live সীমা |
|---|---|---|---|---|
| **P1-01** | P1 | Gateway + Public API Keys | UI-তে তৈরি `sk-<uuid>` Gateway authentication গ্রহণ করে না; response-shape mismatch-এ record save হওয়ার পর client throw করে | **[REPRO]** generated key rejected, signed/env controls accepted; Public repro-তে `res.key.slice is not a function` |
| **P1-02** | P1 | Private Edge API Keys + BYOK | upstream ব্যর্থ হলেও list-empty/revoke/delete/PATCH HTTP 200 success; probe key না দেখে `/health` দেখে; Gateway provider secret ও generated key plaintext JSON-এ রাখে | **[REPRO][SOURCE]** standard private-Edge binding-এ প্রযোজ্য; live Edge worker SHA প্রকাশ্যে attested নয় |
| **P1-03** | P1 | Billing / Top-up | default Pages chain-এ top-up Gateway 503 → Core 422-তে ব্যর্থ; কিন্তু Core 200 `pending` বা Node direct-topup `pending` পেলে client স্থানীয় token credit ও paid success দেখায় | **[SOURCE]** তিন runtime-এর ফল আলাদা; “আজ default Pages-এ টাকা credit হয়ে যাচ্ছে” দাবি করা হচ্ছে না |
| **P1-04** | P1 | Admin Health Monitor | Edge handler নির্দিষ্ট uptime/CPU/RSS/RAM, matching history ও zero traffic তৈরি করে; তিনটি single-shot probe-এর maximum latency-কে `p95` বলে | **[SOURCE]** HEAD ও Render release repo SHA-এর blob মেলে; deployed Cloudflare worker artifact SHA **[UNVERIFIED]** |
| **P1-05** | P1 | Gateway durability | free/hibernating Render service-এ persistent disk ছাড়া default `/tmp/.../gateway_state.db`; Knowledge, Webhooks, API-key records, Projects ও app settings local SQLite-নির্ভর | **[LIVE-READ][SOURCE]** hibernate build ID ও সাম্প্রতিক restart পাওয়া গেছে; Supabase-backed canonical preferences একই ঝুঁকির নয় |
| **P1-06** | P1 | Core direct Knowledge + RAG | process-global document list ও process-global replaceable BM25 corpus; authenticated User B, User A-এর metadata/canary পায় ও মুছতে/overwrite করতে পারে | **[REPRO]** mounted Core app-এ নিশ্চিত; **Gateway-owned Studio Knowledge store একই store নয়** |
| **P1-07** | P1 | Studio Knowledge / RAG product | সক্রিয় management UI ও `addKnowledgeDoc` caller নেই; `open_knowledge` AI Memory খোলে; PATCH/search/Scribe ভাঙা; Chat পূর্ণ retrieval না করে ছোট `contentPreview` prompt-এ দেয় | **[SOURCE]** Public → Gateway/Core route-owner matrix দিয়ে নিশ্চিত |
| **P1-08** | P1 | Autonomous Agent (`#2164`) | SSOT limits declare করা থাকলেও Edge declared 12-file cap-এর বদলে 20 নেয়; per-file/prompt caps ও 10 executions/5 min enforce করে না, turn-count আলাদা; direct Gemini call Gateway limiter এড়ায় | **[SOURCE]** client truncation security boundary নয়; hostile direct request অত্যন্ত বড়/costly request পাঠাতে পারে |
| **P1-09** | P1 | Core CI/CD & recovery | সাম্প্রতিক ছয়টি Unified main run লাল; সর্বশেষ run-এর exact failure Render Core `update_failed` → `Mesh parity not_live — core`; manual recovery প্রয়োজন | **[LIVE-READ]** Core healthy কিন্তু পুরোনো SHA; Gateway-এর `gateway/` tree অবশ্য path-current |
| **P1-C01** | Conditional P1 | Core Preferences + Onboarding | route token যাচাই করলেও caller-এর `sub`-এর সঙ্গে `user_id` bind করে না; service-role primary key হলে DB BOLA, anon key হলে RLS fail-closed—কিন্তু Onboarding local fallback আলাদা ঝুঁকি রাখে | **[REPRO][LIVE-READ][CONDITIONAL]** live key role অজানা; production-এ কোনো cross-user write চালানো হয়নি; canonical Gateway preferences আলাদা ও owner-bound |

### 0.3 যা ভালো অবস্থায় আছে

- Public Studio live HEAD-এর সঙ্গে মেলে; `v2.5.0`, healthy, `relay-only`।
- Public typecheck, structural/i18n/model/budget guards, contract/version checks, production build, security smoke **7/7**, **331 files / 2,218 Vitest tests**, এবং local desktop+mobile Playwright **26/26** pass।
- Production dependency audit-এ **0 vulnerabilities**; full audit-এর ৪টি moderate finding dev-only।
- Core Edge typecheck, **16 files / 233 tests**, এবং import-linter **4 kept / 0 broken** pass।
- Supabase-এর **185টি public table-এই RLS enabled**; 108টি policy-less granted table fail closed। পরীক্ষা করা 29টি `SECURITY DEFINER` function-এ `search_path` pinned; client-callable dangerous dynamic-TRUNCATE RPC পাওয়া যায়নি।
- Canonical **Gateway** preferences verified identity থেকে `user_id` নেয়, response owner যাচাই করে এবং patch post-condition confirm করে (`preference_routes.py:30-58`, `preference_store.py:87-138`)।
- Explicit logout `resetAccountScopedData()` ও `resetAccountSessions()` চালায় (`useAuthStore.ts:383-407`); পুরোনো account-এর Knowledge/invoice/project cache মুছে যায় (`useCustomerStore.ts:777-802`)। API keys বর্তমানে browser localStorage-এ লেখা হয় না।
- `#2162` MCP host-trust fix HEAD history-তে আছে (`a19e20cb`, PR `#2194`); পুরোনো unqualified “live Edge token leak” দাবিটি বর্তমান প্রমাণে বহাল নয়।
- নতুন `web_scraper` removal একটি live SSRF exploit-এর প্রমাণ নয়: PR `#2241` নিশ্চিত করেছে catalog/manifest entry-এর কোনো executor ছিল না; সক্রিয় scraper routes SSRF-সুরক্ষিত অন্য implementation ব্যবহার করে।

---

## 1. Scope, provenance ও কোন SHA-এর কথা বলা হচ্ছে

### 1.1 পরীক্ষার আওতা

1. **Public repo:** React UI, Zustand stores, services/sync/PWA, local Express/Hono/Node routes, Cloudflare Pages Functions, contracts, migrations mirror, VS Code extension, Python examples, Tauri/Rust manifests, E2E ও CI workflows।
2. **Private monorepo:** Core FastAPI app/router registry, RAG/Knowledge/Preferences/Onboarding/Billing, Render Gateway auth/storage/preferences/compat/chat tool loop, Cloudflare Edge worker, Render blueprint, skills ও CI/CD/nightly guards।
3. **Live read-only:** Studio `version.json` ও `/api/health`; Core ও Gateway `/release` + liveness; GitHub runs/issues/PRs; Supabase schema/RLS/grants/functions/auth/service metadata।
4. **ইচ্ছাকৃতভাবে বাদ:** production user rows পড়া, login/session তৈরি করা, knowledge/preferences/RAG/onboarding mutation, payment/API-key/credential write, webhook delivery, এবং কোনো secret value ব্যবহার, workspace/report-এ সংরক্ষণ বা echo করা।

**Citation path convention:** Cross-repo ambiguity এড়াতে গুরুত্বপূর্ণ প্রথম citation-এ full path দেওয়া হয়েছে। Public shorthand-এ `use*Store.ts` → `src/stores/`, `*Service.ts` → `src/services/`, `clientFaceDetection.ts` → `src/utils/`, `ControlCenterHealthMonitorView.tsx` → `src/components/admin/`, `edgeHelpers.ts` → `functions/_lib/`। Private shorthand-এ Gateway modules → `gateway/service/`, Core modules → `core/`, এবং Edge `agentExecute/controlPlane/edgeUtilityRoutes` → `infrastructure/edge-gateway/src/routes/`, `agentLocalTools/agentToolContracts/mcpHostPolicy/edgeRuntime/sharedTypes` → `infrastructure/edge-gateway/src/lib/`।

`docs/audit/2026-12-12-universal-team-messenger-design-review.md` পৃথক completed deliverable; এই audit-এ সেটি পরিবর্তন করা হয়নি।

### 1.2 HEAD বনাম deployed provenance

| Component | Audited source | Live observation | সঠিক ব্যাখ্যা |
|---|---|---|---|
| **Cloudflare Pages Studio** | `c58a67c7c744…` | `version.json` → `2.5.0`, commit `c58a67c7c744`, built `2026-12-12T17:51:01.165Z`; `/api/health` healthy, 7 models, `relay-only` | Source ও live bundle একই। Public main run [`49005965750`](https://github.com/Supremeai-bd/supremeai-public/actions/runs/49005965750) success। |
| **Private monorepo HEAD** | `17036e68c3be…` | — | Edge, Gateway, Core ও deploy config-এর প্রধান audit base। |
| **Private `origin/main` (+2)** | `c1cbdf18…`, `e9dc807b…` | — | Shared-module patch/queue recovery এবং executor-বিহীন unsafe dynamic skill hard-cut (`#2241`) আলাদাভাবে পড়া হয়েছে; base audit-এর P1 ফল বদলায় না। |
| **Render Core** | live-SHA blobs-ও তুলনা করা | [`/release`](https://supremeai-primary-node-5xso.onrender.com/release) → `a3d083a49adbe5e9268a645813e6836635a8f538`, DB `registered`; started `23:26:10Z`, hibernate build | Audited HEAD-এর **ancestor**, 22 repo commits পেছনে। `a3d083a4..17036e68`-এ `core/` মাত্রায় **37 files, +178/−1385** diff; প্রকৃত code lag আছে। Relevant audited Knowledge/RAG/Preference/Billing blobs মেলে। |
| **Render Gateway** | live-SHA blobs-ও তুলনা করা | [`/release`](https://supremeai-api-ulw0.onrender.com/release) → `8f8b50599f0d6cd48103d03259cffd2d7c746c7c`, gateway `registered`; `/healthz` healthy, `chat_ready:true`; started `22:52:23.883Z`, hibernate build | 18 repo commits পেছনে হলেও `8f8b5059..17036e68`-এ **`gateway/` diff 0**। তাই এটিকে “18 commits পুরোনো Gateway code” বলা ভুল; selective deployment-এ owned tree path-current। |
| **Private Cloudflare Edge worker** | `17036e68…` source | public release-SHA endpoint নেই | Render Core/Gateway-এর repo SHA দিয়ে worker-এর deployed artifact অনুমান করা যায় না। Edge findings source-নিশ্চিত; live artifact parity **[UNVERIFIED]**। |
| **Supabase** | live catalog/RLS/policy/grant/function queries | health API-এর ৮টি item-ই `ACTIVE_HEALTHY`; 0 Supabase Edge Functions; 45 migration ledger rows | Realtime item-এর `healthy:true` সত্ত্বেও metadata-তে `db_connected:false`, `replication_connected:false`; তাই health boolean-কেই replication readiness ধরা যাবে না। কোনো secret field সংরক্ষণ বা user-data query নয়। |

> **Live timestamp-এর তাৎপর্য:** Core ও Gateway-এর `build_id`-তে `hibernate` রয়েছে এবং দুটি service-ই audit চলাকালীন সাম্প্রতিক start timestamp দেখিয়েছে। Hibernate/wake হওয়া মানেই data মুছে গেছে—এমন নয়; কিন্তু free ephemeral container + local `/tmp` SQLite + restart হলে durability-এর প্রমাণ নেই, বরং P1-05-এর deployment model-কে সামঞ্জস্যপূর্ণ প্রমাণ দেয়।

### 1.3 Private HEAD-এর পরের দুটি commit-এর সিদ্ধান্ত

- `c1cbdf18` / PR `#2239`: public-এ যাওয়ার জন্য pure shared-module patch এবং queue/CI recovery। এটি এই রিপোর্টের public `c58a67c` base-এ নেই; তাই public HEAD-এর duplicated helper গুলো এখনও পরবর্তী sync candidate।
- `e9dc807b` / PR `#2241`: `skills.dynamic.web_scraper:run` catalog/manifest-এ নিবন্ধিত ছিল, direct `httpx.get` করত এবং SSRF gate ছিল না; কিন্তু **executor ছিল না**। রুট package আগে import হলে module load হতে পারত, তাই ভবিষ্যৎ executor যুক্ত হলেই ঝুঁকি সক্রিয় হতো। এটিকে **latent unsafe orphan hard-cut** হিসেবে ভালো সিদ্ধান্ত ধরা হয়েছে, **live exploitable SSRF** হিসেবে নয়। Live alternative scrapers per-hop SSRF guard ব্যবহার করে।

---

## 2. বর্তমান production topology ও route ownership

```mermaid
flowchart TD
    Client[React Web / Tauri / VSIX] --> Pages[Cloudflare Pages Functions]
    Pages -->|dedicated agent + API-key relay; SUPREMEAI_EDGE_GATEWAY_URL থাকলে| Edge[Private Cloudflare Edge worker]
    Pages -->|wildcard /api/*| Upstream{EDGE_GATEWAY_URL configured?}
    Upstream -->|yes| Edge
    Upstream -->|no| GW[Render Gateway : supremeai-api]
    Edge -->|upstream proxy / direct agent Gemini / utility handlers| GW
    Pages -->|502 / 503 / 504 বা নির্দিষ্ট unmatched/Core 404| Core[Render Core : primary-node]
    GW -->|verified uid + service role / RPC + post-condition| SB[(Supabase canonical preferences / sync / governed data)]
    GW -->|user_knowledge / webhooks / api_keys / projects / settings| Tmp[(Local SQLite /tmp/supremeai_data/gateway_state.db)]
    Core -->|primary Supabase key; no caller JWT forwarding| SB
    Core --> Globals[Process-global Knowledge list + RAG corpus]
    Node[Local/alternative Express server.ts] --> NodeMem[(Process Maps / JSON files; ভিন্ন billing & auth semantics)]
```

### 2.1 কেন route-owner না দেখলে ভুল severity হয়

একই pathname সব service-এ এক জায়গায় শেষ হয় না:

| Client call | Default owner | Core-এ যায় কি? | ফল |
|---|---|---|---|
| `GET/POST /api/v1/user/preferences` | Gateway `preference_routes.py` | না, Gateway সফল হলে | Verified caller identity + Supabase post-condition; Core-এর query `user_id` route-এর BOLA এখানে প্রযোজ্য নয়। |
| `GET/POST/DELETE /api/user/knowledge` | Gateway `compat/workspace.py:40-60` | না | Owner-scoped SQLite metadata; Core global `_USER_KNOWLEDGE_DOCS` নয়। |
| `PATCH /api/user/knowledge/:id` | Gateway-এর path-এ method নেই | 405 fallback নয় | Grounding toggle contract ভাঙা। |
| `POST /api/v1/knowledge/search` | Gateway-এ route নেই | Knowledge এই route-এর Core-404 fallback list-এ নেই | 404; Core `/api/knowledge/search` আলাদা route। |
| `POST /api/v1/knowledge/ask-scribe` | Gateway `compat/workspace.py:80-82` | 501-এ fallback হয় না | Core-এর Scribe implementation থাকলেও Gateway 501 shadow করে। |
| `POST /api/billing/add-funds` | প্রথমে Gateway → 503 | হ্যাঁ, Pages 503 fallback | Core JSON body না নিয়ে query `amount` চাইলে 422; Pages 422 রেখে দেয়। |
| `POST /api/agent/execute` | Public 6-line authenticated relay → private Edge | direct Gemini loop, Gateway chat limiter নয় | Public file আলাদা হওয়া সত্ত্বেও local duplicate agent engine নয়; W5 thin relay। |
| `/api/api-keys/*` | Public dedicated relay → private Edge utility handler | Edge upstream হিসেবে Gateway ডাকে | Edge-এর synthetic 200 fallback সত্যিকারের Gateway mutation মাস্ক করতে পারে। |

Public `resolveUpstreamOrigin()` default Render Gateway (`edgeHelpers.ts:92-96`), `resolveEdgeGatewayOrigin()` ঐচ্ছিক private Cloudflare worker (`:102-104`), এবং `FALLBACK_UPSTREAM_ORIGIN` Render Core (`:21`)। Private Edge-এর `DEFAULT_UPSTREAM_ORIGIN`-ও Render Gateway (`edgeRuntime.ts:21,48-51`)। এই নামগুলোর পার্থক্য রিপোর্টের সব live-scope সিদ্ধান্তের ভিত্তি।

---

## 3. যা সত্যিই চালানো ও যাচাই করা হয়েছে

### 3.1 Public verification

| পরীক্ষা | ফল | সীমা / মন্তব্য |
|---|---:|---|
| `npm ci`, root + Edge TypeScript | PASS | source পরিবর্তন ছাড়া |
| structure/i18n/optional-form/model parity/server budget | PASS | `npm run lint:structure` |
| cross-repo contract + version `2.5.0` | PASS | generated contract verification |
| production hardening smoke | **7/7 PASS** | `tsx --test src/shared/productionHardening.test.ts` |
| production build | PASS | `vite build`; PWA generated |
| Vitest bounded run + V8 coverage | **331 files / 2,218 tests PASS** | default-worker `npm test` local 240s timeout করায় bounded workers; test failure নয় |
| Playwright local packaged Chromium | **26/26 PASS (59.9s)** | Desktop Chrome + Pixel 7, প্রতিটি 13 cases; সব `/api/*` mocked, service worker blocked |
| Public CI E2E | PASS | run `49005965750`, E2E job `150734644095`; pinned Chromium |
| `npm audit --omit=dev` | **0** | production dependency tree |
| full `npm audit` | **4 moderate** | dev-only chain; production runtime finding নয় |
| strict ESLint | **1 error** | শুধু unused `React` at `src/App.tsx:1` |
| VS Code extension compile + custom test | PASS | 7 grouped extension/platform-sync checks pass; VSIX CI build-ও pass |
| Python examples | PASS | MCP client `unittest` 2/2; SDK mock harness 15/15 |
| standalone sync/lock Node tests | **2 files / 9 tests PASS** | `sync-ui-source.test.ts` 4/4 (mocked fetch); `sync-versions.test.mjs` 5/5 (temporary dirs/snapshot only) |
| Rust/Desktop/Android | PARTIAL / NOT BUILT LOCALLY | Public CI-এ Rust/JavaScript CodeQL ও `cargo-audit` pass; Windows/Android installer jobs এই push-এ **skipped**; sandbox-এ `cargo`/`rustc` নেই |

**338-file reconciliation:** tracked `*.{test,spec}.*` inventory-এর **338টি** ফাইলের হিসাব হলো **331 Vitest + 3 Playwright specs + 1 VSIX custom test + 1 production-hardening Node test + 2 standalone Node script tests = 338**। প্রতিটির উপযুক্ত runner চালানো হয়েছে এবং সব pass করেছে; কোনো inventoried Public test file অচালিত রাখা হয়নি।

Coverage summary:

| Metric | Coverage |
|---|---:|
| Statements | **69.25%** (`17,949 / 25,918`) |
| Branches | **59.06%** (`14,451 / 24,465`) |
| Functions | **67.74%** (`2,753 / 4,064`) |
| Lines | **71.40%** (`16,705 / 23,396`) |

গুরুত্বপূর্ণ blind spot: `vitest.config.ts:16-30` বড় React components coverage থেকে বাদ দেয়। Statements coverage-এ `useChatStore` **45.46%**, `useAuthStore` **36.27%**, `useCustomerStore` **36.52%**, `useControlCenterStore` **22.35%**, `useAdminHealthStore` **6.81%**, `useFederationStore` **0%**, এবং `clientFaceDetection.ts` **1.72%**। `coverage-summary.json` থেকে সব `src/stores/*` মিলিয়ে aggregate statements **47.41%**। তাই 2,218 সবুজ test মানে UI orchestration ও admin truthfulness পুরোপুরি প্রমাণিত নয়।

Playwright-এর প্রথম দুই local চেষ্টায় 26টি launch error এসেছিল—প্রথমে pinned Chromium 1255 অনুপস্থিত, পরে packaged Chromium-এর `libnspr4.so` loader path। npm-hosted `@sparticuz/chromium@158.0.1` ও তার bundled libraries `/tmp`-তে দিয়ে একই tests **26/26 pass** করেছে। এটি product regression নয়; তবে packaged browser **158**, Playwright 1.65.2-এর pinned browser **159.0.8154.6**—তাই exact CI browser parity নয়, অতিরিক্ত local evidence।

### 3.2 Private Core / Gateway / Edge verification

| পরীক্ষা | ফল | সীমা |
|---|---:|---|
| Edge `npm ci` + TypeScript | PASS | `infrastructure/edge-gateway` |
| Edge Vitest | **16 files / 233 tests PASS** | TLS warning log থাকলেও suite green |
| `lint-imports` | **4 kept / 0 broken** | 1,925 files, 3,405 dependencies |
| targeted P0 Python tests | **26 passed / 1 failed at import** | host Python **3.11.2**, Core target 3.12 নয়; failure `ModuleNotFoundError: cachetools`, assertion regression নয় |
| local `hollow_read_guard.py` | `CLEAN`; 3 relative probes `UNREADABLE` | nightly `--probe live` run-এর সমতুল্য নয় |
| Core cross-user isolated mounted-app repro | PASS (defect reproduced) | Knowledge/RAG real process state; Preferences/Onboarding fake DB boundary |
| Edge + Public API-key repro | PASS (defects reproduced) | mock upstream/client; fake credentials |
| Gateway generated-key auth repro | PASS (defect reproduced) | real create handler seam + real `_verify_client_auth`; signed/env positive controls |

Python 3.12 install দুইবার TLS `UnknownIssuer`/EOF-এ ব্যর্থ হয়েছে; certificate verification বন্ধ করা হয়নি এবং dependency chase চালানো হয়নি। ফলে **সম্পূর্ণ Core Python suite pass বলা হচ্ছে না**। Repro-এর তৈরি `core/supreme_memory.db` মুছে clone আবার clean করা হয়েছে।

### 3.3 CI/CD ও scheduled signals

- **Public HEAD:** সবুজ Web deploy, E2E, VSIX, CodeQL ও Rust audit। Desktop/Android artifacts এই push-এ তৈরি হয়নি—release tag/manual arm-এর জন্য নির্ধারিত।
- **Private Unified main:** পরপর ছয়টি inspected run—`49033242961`, `49033746619`, [`49034783503`](https://github.com/Supremeai-bd/supremeai/actions/runs/49034783503), `49035341040` (audited `17036e68`), `49037431286`, [`49038222338`](https://github.com/Supremeai-bd/supremeai/actions/runs/49038222338) (`e9dc807b`)—failure। সর্বশেষ exact annotations:
  - `Deploy and verify Render (core)` → `Post-merge deploy or canary failed for core on commit e9dc807b…`;
  - `Mesh parity gate` → `Mesh parity not_live — core (latest deploy status='update_failed')`;
  - recovery → `No distinct verified last-known-good target; manual recovery required.`
- **Nightly run [`48965700052`](https://github.com/Supremeai-bd/supremeai/actions/runs/48965700052):** চারটি failed arm—Redis quota monitor (exit 3), Guard Roster (`hollow_read_guard.py`), offline lifecycle contracts, এবং Live Production Smoke (fail-closed)। শেষ দুটির blob-log download sandbox egress-এ EOF হওয়ায় exact failing probe/root line সংগ্রহ করা যায়নি। Live Smoke-এর design একটি `SKIP/UNVERIFIED`-কেও fail করে; তাই শুধু red job দেখে production down বলা যাবে না—আমাদের public liveness/release reads সফল।

---

## 4. Confirmed P1 findings — বিস্তারিত

### P1-01 — UI-তে তৈরি SupremeAI API key authentication-এই কাজ করে না; creation orphan হয়

**সিদ্ধান্ত:** **Confirmed P1 [REPRO][SOURCE]**  
**প্রভাবিত:** Render Gateway `compat/workspace.py`, Gateway auth/keygen, Public `apiKeyService.ts` ও `useCustomerStore`।

**Evidence chain:**

1. Gateway create handler `sk-${uuid.uuid4().hex}` তৈরি করে, পুরো record `user_api_keys`-এ save করে এবং `{ "key": rec }` ফেরত দেয় (`gateway/service/compat/workspace.py:132-139`)।
2. Gateway `_verify_client_auth` কেবল (ক) signed `sk-supreme-...` via `keygen.verify_key`, বা (খ) `SUPREMEAI_API_KEY`, `SUPREMEAI_API_KEYS`, `SUPERADMIN_KEY` গ্রহণ করে (`auth_verification.py:268-318`)। `keygen.py:38-110` HMAC-signed আলাদা format তৈরি/যাচাই করে।
3. পুরো monorepo-তে `user_api_keys`-এর production references কেবল list/create storage; কোনো authentication lookup, hash verification বা UI scope-enforcement consumer নেই।
4. Public `createApiKey()` flat DTO আশা করে এবং `res.key.slice(0, 12)` চালায় (`src/services/apiKeyService.ts:39-82`)। Gateway-এর `res.key` string নয়, object; তাই backend save সম্পন্ন হওয়ার পর client throw করে।
5. Public store নতুন record সফলভাবে parse না হলে catch-এ “Key Creation Failed” দেখায়; server-এ অদৃশ্য/orphan record থেকে যায়।

**Isolated executable results:**

- Public service repro: `createError = "res.key.slice is not a function"`; list-এ generated `key` ও provider `secret` ফেরত আসে; `keyPrefix`/`createdAt` mapping-ও মেলে না।
- Gateway real verifier repro:
  - `record_saved_before_client_parse = true`
  - `generated_key_accepted_by_gateway_auth = false`
  - `signed_control_accepted = true`
  - `env_control_accepted = true`

অর্থাৎ “format অদ্ভুত তাই হয়তো অন্য জায়গায় চলে” অনুমান নয়—একই Gateway verifier-এ positive controls pass করে, UI-issued key fail করে। UI-তে নির্বাচিত `chat:write`, `models:read`, `knowledge:read`, `agents:invoke` scopes-ও কেবল JSON metadata হিসেবে জমা হয়; এই record-এর authorization consumer নেই।

**Remediation / acceptance gate:**

- একটি মাত্র private issuer নির্বাচন করুন: হয় `keygen`-এর owner-bound signed key + expiry/revocation registry, অথবা DB-backed **SHA-256/HMAC hash-only** key table। Plaintext reusable key list endpoint-এ রাখা যাবে না।
- Create DTO এক করুন: `{ id, name, keyPrefix, createdAt, scopes, oneTimeSecret }`; raw secret শুধু creation response-এ একবার।
- Scope server-side enforce করুন; name/rate-limit/expiry/revocation durable হতে হবে।
- বাধ্যতামূলক mounted-chain test: **UI payload → Pages relay → Edge → Gateway create → one-time key দিয়ে authenticated call → allowed/denied scope → revoke → 401**।
- Migration-এর আগে feature-flag/honest `503` দিন; ভাঙা key তৈরি করে orphan জমানো বন্ধ করুন।

---

### P1-02 — Edge API-key utility failures-কে success বানায়; probe ভুয়া; BYOK secrets plaintext ও unused

**সিদ্ধান্ত:** **Confirmed P1 [REPRO][SOURCE]**  
**Live qualifier:** Public dedicated route private Edge-এ relay করে; worker URL না থাকলে fail-closed 503। Live worker SHA attested নয়, তাই finding current source behavior-এর।

**প্রমাণ (`infrastructure/edge-gateway/src/routes/edgeUtilityRoutes.ts:123-214`):**

- Base list upstream ব্যর্থ/নন-2xx হলে `{ keys: [] }`, HTTP **200** (`:130-149`)—backend outage-কে “আপনার কোনো key নেই” বলে।
- `/:id/probe` key বা provider endpoint যাচাই না করে `${upstreamOrigin}/health` GET করে এবং `Key <id> verified` বলে (`:157-173`)। Fake ID দিয়েও HTTP 200/`success:true` reproduce হয়েছে।
- Upstream failure-এর পর revoke `{success:true,status:'revoked'}`, DELETE `{success:true}`, PATCH `{success:true,key:{...}}`—সব HTTP **200** (`:183-211`)।
- PATCH fallback কেবল changed fields echo করে। Public store সেই partial item দিয়ে পুরো পুরোনো item replace করলে unmodified `name`, provider, permissions ইত্যাদি হারায়।
- Gateway `list_user_store` পুরো `data_json` ফেরত দেয় (`storage.py:1049-1056`); create body-তে provider `secret` এবং generated `key` দুটোই থাকে (`workspace.py:126-139`)। কোনো envelope encryption/hash/masked projection এই path-এ নেই।

**BYOK reality:** Personal/onboarding provider keys chat model-routing-এ পৌঁছায় না; inference global settings/env/provider slots ব্যবহার করে। ফলে UI “আপনার key যুক্ত ও healthy” দেখালেও সেটি request serving-এ ব্যবহৃত হওয়ার প্রমাণ নেই। Core `/pool` encrypted user-contributed pool আলাদা surface; এই personal BYOK record-এর সঙ্গে এক নয়।

**Positive boundary:** Public `apiKeys` বর্তমানে memory-only; `API_KEYS_KEY` legacy cleanup ছাড়া write path নেই এবং logout-এ clear হয়। “API keys localStorage-এ জমা হচ্ছে” দাবি করা হচ্ছে না।

**Remediation / acceptance gate:**

- Upstream error status/provenance সংরক্ষণ করুন; GET failure `502/503`, missing mutation `404/502`—কখনো synthetic 200 নয়।
- Probe আসল key/provider endpoint-এ minimal authenticated call করুক; কোনো secret log/analytics-এ যাবে না। Unsupported probe হলে `501/503`।
- BYOK Supabase vault/encrypted column-এ রাখুন; list DTO কেবল `secretMasked` ও metadata দেবে। Plaintext SQLite records migrate+purge করুন।
- Client partial PATCH-কে existing item-এর সঙ্গে merge করবে বা server সম্পূর্ণ authoritative DTO দেবে।
- Test: upstream 500/timeout-এ UI কখনো success/empty state দেখায় না; provider key দিয়ে আসল routed inference-এ selected key provenance দেখা যায়।

---

### P1-03 — Billing তিন runtime-এ তিন সত্য বলে; default top-up ভাঙা, client pending-কেও credit করে

**সিদ্ধান্ত:** **Confirmed P1 [SOURCE]**; production payment mutation করা হয়নি।

#### A. বর্তমান default Cloudflare Pages path: credit হয় না, top-up ব্যর্থ হয়

1. Public JSON POST করে: `{ amount, tokens }` → `/api/billing/add-funds` (`billingService.ts:60-67`)।
2. Gateway সৎভাবে **503** দেয়: `Payment checkout is not configured on this gateway` (`compat/workspace.py:174-184`)।
3. Pages catch-all 502/503/504 পেলে Core fallback ডাকে (`functions/api/[[path]].ts:128-142`)।
4. Core handler scalar query parameter `amount: float` চায়, body model নয় (`core/api/routes/billing_api.py:218-224`)। JSON-only POST তাই **422**।
5. Pages fallback response 400/401/422 হলে সেটিকেই retain করে (`[[path]].ts:135-141`); `apiClient` error throw করে এবং store catch-এ “Top-Up Failed” দেখায়।

**সুতরাং বর্তমান default flow-তে “payment ছাড়া credit mint হচ্ছে” দাবি সঠিক নয়; নিশ্চিত সমস্যা হলো top-up সম্পূর্ণ unavailable।**

#### B. Core endpoint 200 দিলে latent paid/entitlement bug সক্রিয় হয়

Core যদি সঠিক query `amount` পায়, তখন সে:

- random `checkout_id` তৈরি করে;
- কোনো checkout DB/Stripe session persist না করে;
- Origin/Referer থেকে `${base}/pay/{uuid}?amount=...` বানায়;
- `{ "status": "pending", ... }` HTTP 200 ফেরত দেয় (`billing_api.py:251-272`)।

Repository-তে এই `/pay/{id}` implementation নেই। Public অথচ `success: Boolean(res?.success ?? true)` ধরে (`billingService.ts:68-72`), missing `success`-কে true বানায়, `invoice` না থাকলে **paid fallback invoice** তৈরি করে (`:44-55`), এবং `topUpTokens()` `res.success` বা `invoice.status` পরীক্ষা না করেই `monthlyTokensLimit += addedTokens`, localStorage invoice/settings write ও `Tokens Recharged` toast করে (`useCustomerStore.ts:531-552`)। শুধু Core-এর body/query mismatch ঠিক করলে, client ঠিক না করলে এই integrity bug সামনে আসবে।

#### C. Local/alternative Express runtime-এ bug এখনই reachable configuration-এ আছে

`ALLOW_DIRECT_BILLING_TOPUP=true` হলে verified non-admin:

- `pending` invoice পায়;
- server wallet balance অপরিবর্তিত থাকে;
- তবু response `{ success: true, invoice, balance_usd }` পায় (`src/server/routes/billing.ts:177-233`)।

Public client সেই `pending` response-এও local token limit বাড়িয়ে recharge success দেখায়। Admin path wallet credit করে, কিন্তু সেই wallet-ও process-local `Map`, durable ledger নয়। Default env flag বন্ধ থাকলে non-admin 403 পায়—সেটি নিরাপদ branch।

**Remediation / acceptance gate:**

- Billing-এর একমাত্র canonical owner private Core/Gateway হবে; Public ও local Express আলাদা entitlement তৈরি করবে না।
- Shared schema-তে `amount` body নাকি query, currency, idempotency key, checkout ID, expiresAt ও provider session ID নির্ধারণ করুন।
- Browser `monthlyTokensLimit` authoritative entitlement নয়। **শুধু verified payment-provider webhook**, signature + event-ID uniqueness + transaction-এর মাধ্যমে server wallet/entitlement credit হবে।
- `pending`, `failed`, missing `success`, `success:false`—কোনোটিতেই UI credit/success দেখাবে না; pending checkout-এ আলাদা UI state।
- Checkout URL allowlisted server config থেকে আসবে, arbitrary Origin/Referer থেকে নয়; `/pay` না থাকলে আসল provider hosted URL অথবা honest 503।
- Contract tests: Pages→Gateway→Core chain, Node mode (যদি থাকে), duplicate webhook, replay, pending return, failed return, restart durability।

---

### P1-04 — Admin Health Monitor synthetic host KPI ও ভুল `p95`-কে live telemetry হিসেবে দেখায়

**সিদ্ধান্ত:** **Confirmed P1 [SOURCE]**  
**Live artifact qualifier:** Code HEAD ও `a3d083a4` repo blob-এ একই; Cloudflare worker-এর actual deployed SHA **[UNVERIFIED]**।

`infrastructure/edge-gateway/src/routes/controlPlane.ts:100-168` (HEAD; live repo SHA-তেও matching):

- `uptimeSec: 3600`
- `cpuCores: 2`, `cpuPercent: 5`, `loadAvg1m: 0.12`
- `processRssMb: 64`, `processHeapUsedMb: 38`
- `totalMemMb: 1024`, `freeMemMb: 832`, `systemMemUsedPct: 19`
- একই 5% CPU/19% RAM/64 MB দিয়ে একটি `hostHistory` sample
- `totalRequests: 0`, `rpm: 0`, `errorRatePercent: 0`, empty traffic history
- তিনটি single probe-এর `maxLatencyMs`-কে `summary.p95LatencyMs`

Response-এ `provenance: 'live-gateway'` এবং `sweepCompletions: 1`। UI সরাসরি CPU, RSS এবং “P95 … across N services” প্রদর্শন করে (`ControlCenterHealthMonitorView.tsx:369,384,403,512-612,728,747`)।

এটি real remote service latency probe-এর অংশকে মিথ্যা বলছে না; সমস্যা হলো **Cloudflare isolate-এর অজানা host/process/traffic metrics জালিয়ে live KPI বানানো** এবং এক sample-এর maximum-কে percentile বলা। Operator capacity, incident ও SLO সিদ্ধান্ত ভুল হতে পারে।

Public E2E test-এর নাম “flags unavailable live data instead of showing fake numbers” হলেও সেটি mocked scenario পরীক্ষা করে; এই Edge constants ধরে না।

**Remediation / acceptance gate:**

- Worker-এ measurable নয় এমন field `null`/omitted + `provenance:'unavailable'` দিন; UI `— (unavailable on workerd)` দেখাবে।
- Real host KPI দরকার হলে Render/host metrics API বা telemetry collector থেকে provenance-সহ আনুন; workerd নিজের জন্য কেবল supported isolate metrics দিন।
- `p95` timestamped latency window থেকে হিসাব করুন; sample < প্রয়োজনীয় সংখ্যা হলে `null`, `max` আলাদা label।
- Traffic metrics ingest না থাকলে zero নয়, `unknown`।
- Contract test literal fabricated constants এবং single-shot sweep-এর `p95 === max(probeLatencies)` reject করবে; Health view-এর unavailable-state E2E যোগ করুন।

---

### P1-05 — Gateway user stores hibernating free Render instance-এর ephemeral SQLite-এ

**সিদ্ধান্ত:** **Declared deployment architecture-এ Confirmed P1 [LIVE-READ][SOURCE]**। Out-of-band Render dashboard/Infisical override **[UNVERIFIED]**; historical data loss প্রমাণিত বলা হচ্ছে না।

**প্রমাণ:**

- `gateway/service/storage.py:27-32`: `SUPREMEAI_DATA_DIR` না থাকলে `tempfile.gettempdir()/supremeai_data`, DB `gateway_state.db`।
- `render.yaml:3-17` ও live Gateway SHA-এর একই blueprint: `name: supremeai-api`, `plan: free`, `autoDeploy:false`; কোনো `disk:` বা `SUPREMEAI_DATA_DIR` override নেই।
- Live `/release` build ID-তে `hibernate`; Gateway start `2026-12-12T22:52:23.883Z` এবং পাঠকালে sampled uptime `2022.581s`।
- `user_knowledge`, `user_webhooks`, `user_api_keys`, `user_projects` owner-scoped SQLite tables (`storage.py:183-213,1004-1112`)। `app_settings`-ও SQLite, এবং getter/setter failure-এ process `_MEM_FALLBACK`-এ চলে যায় (`:1119-1160`)।

**Impact:** restart/redeploy/hibernate replacement-এ এই records হারানোর ঝুঁকি; multi-instance হলে worker-ভেদে inconsistent state; app setting ব্যর্থতা memory fallback-এ গিয়ে restart-এ নিঃশব্দে সরে যেতে পারে। API keys ও Knowledge নিজে নিজে ভাঙা হলেও webhooks/projects/settings-এর জন্য এটি স্বাধীন durability ঘাটতি।

**সীমা:** Registered users-এর canonical preferences/sync Supabase-backed (`preference_store.py`, `sync_hub.py`)। সমস্ত Supabase rows বা প্রতিটি chat message এই SQLite finding-এর আওতায় বলা হচ্ছে না; chat-এর প্রতিটি mirror আলাদা migration/durability test প্রয়োজন। Owner-collision checks ও user-scoped SQL ভালো—সমস্যা authorization নয়, storage durability।

**Remediation / acceptance gate:**

- এই user stores Supabase/Postgres-এ স্থানান্তর করুন; service-side owner binding + RLS + transactional upsert + `persisted:true` post-condition দিন। Free single-instance SQLite-কে production source of truth রাখবেন না।
- SQLite কেবল explicit local dev mode-এ; production boot-এ ephemeral path হলে fail-fast বা গভীর `persisted:false` status।
- `app_settings` failure-এ silent memory success বন্ধ করুন।
- Automated kill/wake/redeploy drill: record create → instance replacement → read back → checksum/count equal; backup restore ও migration rollback-ও পরীক্ষা করুন।

---

### P1-06 — Core direct Knowledge ও RAG process-global; cross-user read/delete/canary ও corpus overwrite

**সিদ্ধান্ত:** **Confirmed Core-service P1 [REPRO][SOURCE]**  
**গুরুত্বপূর্ণ topology সীমা:** এটি Render Core-এর direct API; Public Studio default `/api/user/knowledge` Gateway-এর owner-scoped SQLite store ব্যবহার করে। দুই store-কে এক বলা যাবে না।

#### Knowledge CRUD

`core/api/routes/knowledge.py:359-408` module-level `_USER_KNOWLEDGE_DOCS` চারটি demo document দিয়ে শুরু হয়। Handlers (`:428-483`):

- কোনো token-derived owner/tenant parameter নেয় না;
- GET পুরো global list দেয়;
- POST global list-এ insert করে, পূর্ণ document নয়—metadata/default `contentPreview`;
- PATCH/DELETE ID দিয়ে যেকোনো caller-এর জন্য global item বদলায়/মুছে দেয়।

Global AuthMiddleware tokenless non-public request আটকায়, কিন্তু valid User B token User A-এর item থেকে আলাদা করা হয় না। Mounted local app repro-তে User A document তৈরির পর **User B সেটি list-এ দেখেছে এবং DELETE করেছে**।

Route registry-এ `knowledge`-এর prefix `/api` (`core/api/routers.py:284`), আর decorators-এ নিজেই `/api/...` ও `/api/v1/...` আছে। ফলে mounted paths:

- `/api/api/user/knowledge`
- `/api/api/v1/user/knowledge`

Live-SHA source থেকে locally generated OpenAPI এবং mounted-app repro—দুটোই এটি নিশ্চিত করে; conventional `/api/user/knowledge` Core app-এ **404**। Prefixless unit tests registry overlap ধরতে পারেনি।

#### RAG

`core/api/routes/hybrid_search.py:11-47` একটি `global_retriever = HybridRetriever(...)` ব্যবহার করে। `HybridRetriever.index_documents()` পুরো `self.documents` ও BM25 index replace করে (`core/rag/hybrid_retriever.py:9-20`)। Tenant/user key, durable vector store বা per-owner ACL নেই।

Repro-তে:

- User A একটি canary index করে;
- User B `/api/v1/rag/hybrid-search` থেকে সেই canary পায়;
- যেকোনো authenticated caller নতুন `documents` পাঠিয়ে worker-এর আগের পুরো corpus প্রতিস্থাপন করতে পারে।

আরও:

- Requester নিজে `dense_results` পাঠাতে পারে; server নিজে tenant vector query চালায় না।
- Dense results না থাকলে output BM25 sparse results-ই (`hybrid_retriever.py:62-85`); এটি graceful fallback হতে পারে, কিন্তু comment-এর “সর্বোচ্চ ৪১% সঠিক উত্তর নিশ্চিত” (`:2`) দাবির কোনো measured benchmark এই audit-এ পাওয়া যায়নি।

**Live scope:** Relevant files live Core SHA থেকে audited HEAD-এ unchanged, global auth protects anonymous calls, এবং repro production-এ চালানো হয়নি। কোনো বাস্তব user document পড়া/মোছা হয়নি—শুধু isolated fake canary ব্যবহৃত।

**Remediation / acceptance gate:**

- Route path থেকে embedded `/api` সরিয়ে registry-এর একমাত্র prefix নিন; OpenAPI route uniqueness/prefix guard যোগ করুন।
- Demo documents production list থেকে hard-cut করুন।
- `(tenant_id, owner_id, document_id)` keyed durable store + explicit `Depends(get_current_user_token)` subject binding; delete/update-এ ownership post-condition।
- RAG corpus per-tenant durable namespace-এ রাখুন; indexing job authenticated owner/tenant থেকে key নেবে; shared singleton mutable corpus বন্ধ করুন।
- Dense retrieval server-side trusted vector store থেকে আসবে; client `dense_results` debug-only schema।
- Mounted-app দুই-user tests: list/read/update/delete/index/search—প্রতিটিতে B, A-এর data পায় না এবং A-এর corpus B-এর indexing-এ বদলায় না।

---

### P1-07 — Studio Knowledge “semantic RAG” নয়: UI disconnected, verbs/search ভাঙা, grounding কেবল preview

**সিদ্ধান্ত:** **Confirmed P1 product/contract failure [SOURCE]**

একাধিক স্তর একসঙ্গে feature-টিকে অসম্পূর্ণ করেছে:

1. **সক্রিয় management UI নেই:** `SUBVIEW_TITLES`-এ 44 subview (35 admin + 9 user) আছে, Knowledge নেই (`src/config/navigationTabs.ts:44-89`)। `WorkspaceTab` union-এও Knowledge নেই (`useWorkspaceStore.ts:34-49`)।
2. `src/components/user/knowledge/FileProcessingPreviewModal.tsx` (346 lines) কোথাও import হয় না। Production code-এ `addKnowledgeDoc()`-এর caller নেই; শুধু store definition (`useCustomerStore.ts:405-421`)। `WorkspaceTipBar` নিজেও unused—`AppGlobalModals` কেবল `WorkspaceMicroSurvey` import করে।
3. Natural-language `open_knowledge` action **AI Memory** খোলে (`executeAppDashboardAction.ts:114-116`), uploaded Knowledge নয়।
4. Login-এ App তবু `fetchKnowledgeDocs()` চালায় (`App.tsx:351-367`)। Gateway GET/POST/DELETE owner-scoped raw record করে, কিন্তু কোনো chunk/embedding/vector index তৈরি করে না (`workspace.py:40-77`)।
5. Public service-এর বাকি calls (`knowledgeService.ts:39-93`):
   - `PATCH /api/user/knowledge/:id` → Gateway-এ PATCH নেই → **405**;
   - `POST /api/v1/knowledge/search` → Gateway route নেই ও Core fallback-এর অনুমোদিত 404 list-এ নেই → **404**; Core-এর আলাদা `/api/knowledge/search` skill-manifest substring search;
   - `seedDocument()` → শুধু raw records + count, semantic index নয়;
   - `ask()` → Gateway **501**; Core-এর governed Scribe থাকলেও Gateway 501 shadow করে।
6. Store `addKnowledgeDoc()` (`knowledgeService.createDoc()` ডাকে) সফল হলে বলে **“Document Indexed … ready for semantic grounding”** (`useCustomerStore.ts:405-413`), অথচ কোনো semantic indexing হয়নি।
7. Chat (`useChatStore.ts:1005-1021`) local smart-intent বা active flag দিয়ে document বেছে `[GROUNDING DOCUMENT] title + contentPreview` prompt-এ যোগ করে। Dead modal preview-কে 320 chars-এ কাটত (`FileProcessingPreviewModal.tsx:136`)। পূর্ণ document retrieval, chunk citation বা server vector search নয়। Gateway `/seed`-এর `{title,content}` record-এ `contentPreview`/`isGroundingActive` না থাকলে এই grounding selector-ও সেটি ঠিকমতো পায় না।

**Remediation — স্পষ্ট wire-or-cut সিদ্ধান্ত:**

- **যদি Knowledge v1 product requirement হয়:** private Core-এ canonical tenant-scoped ingestion/search তৈরি করুন; Public thin UI থেকে file upload → text extraction → durable full text/chunks → embeddings → tenant search → cited chat context যুক্ত করুন। Gateway legacy raw CRUD retire/proxy করুন; `open_knowledge` আসল view খুলুক; toast শুধু confirmed index completion-এ।
- **যদি এখন scope-এ না থাকে:** AGENTS-এর hard-cut নীতি অনুযায়ী dead modal, orphan store/service actions, misleading dashboard action ও `knowledge:read` scope claim সরান; AI Memory-এর সঙ্গে Knowledge গুলিয়ে নয়।
- Acceptance E2E: 2 users, 2 dissimilar documents, toggle off/on, restart persistence, exact cited retrieval, negative cross-tenant retrieval, unsupported file/error state।

---

### P1-08 — Agent runtime SSOT limits enforce করে না; direct Gemini cost boundary অনুপস্থিত (`#2164`)

**সিদ্ধান্ত:** **Confirmed P1 [SOURCE]**; issue [`#2164`](https://github.com/Supremeai-bd/supremeai/issues/2164) বর্তমানেও open।

Public `packages/contracts/studio-runtime-spec.json:144-155` (private-এর identical `public-mirror/...` copy-সহ) এবং private `infrastructure/edge-gateway/src/lib/agentToolContracts.ts:15-35` ঘোষণা করে:

- max 5 tool iterations;
- max 12 workspace files;
- max 6,000 chars/file;
- max 8,000 prompt chars;
- max 8 recent turns;
- max 10 executions / identity / 5 minutes।

Private Edge (`agentExecute.ts`):

- `MAX_ITERATIONS` loop-এ ব্যবহার করে (`:640`);
- কিন্তু `rawPrompt`-এর কোনো 8,000-char cap নেই (`:270-273`);
- declared 12-এর বদলে `.slice(0, 20)` files নেয় এবং per-file content cap নেই (`:286-295`);
- recent turns মাত্র শেষ 4টি নেয় (`:297-305`)—এটি SSOT 8-এর চেয়ে কঠোর, তাই bypass নয়, কিন্তু contract drift;
- read/search tool full accepted workspace content ব্যবহার করতে পারে; request-level byte cap নেই;
- `AGENT_EXECUTIONS_PER_5MIN`-এর runtime consumer নেই; Edge-এ agent rate limiter নেই;
- সরাসরি Gemini `generateContent` ডাকে (`:640-667`), তাই Gateway-এর chat/tool-loop limiter এই execution-এ আসে না।

Public client নিজের ভালো request-এ 12 files/6,000 chars ও 4 turns পাঠায় (`useChatStore.ts:1239-1251`)—এটা UX truncation, security control নয়। Authenticated direct caller client এড়িয়ে অত্যন্ত বড় prompt/files এবং পুনরাবৃত্ত costly Gemini calls পাঠাতে পারে। Public `functions/api/agent/execute.ts` কেবল authenticated thin relay; সেখানেও limit/rate guard নেই।

**Live qualifier:** Private Edge worker artifact SHA অজানা; Public route URL binding না থাকলে 503। Current source-এর enforcement gap নিশ্চিত।

**Remediation / acceptance gate:**

- `agentToolContracts.ts` constants দিয়ে একটি shared `validateAndNormalizeAgentRequest()` runtime-এ call করুন; import/generation check-ই যথেষ্ট নয়।
- Oversize prompt/file/count → explicit 413/422; recent-turn policy 8 নাকি 4—একটি contract চূড়ান্ত করে UI/Node/Edge এক করুন।
- Verified user + IP-এ durable distributed limiter (Upstash/KV/D1) 10/5min; concurrency cap ও provider cost budget যোগ করুন।
- Tests client bypass করে raw hostile payloads পাঠাবে এবং 11th call-এ 429, file 13-এ declared rejection/truncation contract, >6k/8k limits, এবং exact prompt bytes যাচাই করবে।

---

### P1-09 — সাম্প্রতিক main runs লাল; সর্বশেষ Render Core deploy `update_failed` ও red mesh parity

**সিদ্ধান্ত:** **Confirmed operational P1 [LIVE-READ]**

Core `/health/live` ও `/release` healthy হলেও সেটি পুরোনো `a3d083a4…` চালাচ্ছে। সাম্প্রতিক ছয়টি Unified main run ব্যর্থ হয়েছে; সর্বশেষ inspected run (`49038222338`)-এর terminal failure কোনো unit-test regression নয়—তার exact failed jobs ও annotations হলো:

1. `CD Deploy Mesh / Deploy and verify Render (core)` → `Trigger and poll the exact source revision` failure, latest deploy status `update_failed`;
2. `CD Deploy Mesh / Mesh parity gate` → `not_live — core`;
3. rollback recovery distinct verified last-known-good target না পেয়ে manual recovery চায়।

`autoDeploy:false` ইচ্ছাকৃত selective deployment; সেটিই ত্রুটি নয়। ত্রুটি হলো GitHub Actions-এর selective deploy নিজেই সফল হচ্ছে না এবং parity gate লাল থাকছে। এর ফলে:

- Core fixes production-এ পৌঁছাচ্ছে না;
- green liveness operator-কে “release current” ভ্রম দিতে পারে;
- পরবর্তী migration/backward-compatibility window বড় হচ্ছে;
- rollback automation নিজে recovery target প্রমাণ করতে পারছে না।

Gateway-এর জন্য একই অভিযোগ নয়: live SHA থেকে audited HEAD-এ `gateway/` tree unchanged; parity failure Core-কে নির্দেশ করে।

**Remediation / acceptance gate:**

- Render dashboard/API deploy event logs দিয়ে `update_failed` root cause উদ্ধার করুন—sandbox থেকে provider-private log পাওয়া যায়নি এবং কোনো retry/mutation করা হয়নি।
- Exact SHA deploy বা verified LKG restore করুন; parity gate bypass/force-green করবেন না।
- Post-deploy gate `/release.commit == expected path-SHA`, `/health/ready`, schema compatibility, authenticated critical smoke—সব পাসের পরেই সবুজ।
- Release artifact-এ DB migration version ও schema checksum যুক্ত করুন; expand → deploy → backfill → contract ক্রম রাখুন।
- Last-known-good registry প্রতিটি verified successful deploy-এ immutableভাবে লিখুন; release age/parity drift alert করুন।

---

## 5. Configuration-conditional P1

### P1-C01 — Core Preferences/Onboarding caller-subject binding নেই; RLS শুধু key configuration অনুযায়ী রক্ষা করে

**সিদ্ধান্ত:** **Handler-level defect নিশ্চিত [REPRO][SOURCE]; live DB bypass [CONDITIONAL]—unconditional live P0 নয়।**

#### Code facts

- Core Preferences router authentication dependency নেয় (`core/api/routes/preferences.py:15-19`), কিন্তু GET ও POST handler token payload গ্রহণ না করে `user_id: str = Query(default="default")` ব্যবহার করে (`:77-96,122-124,194-200`)।
- Onboarding payload-এ caller-supplied `user_id`; status/reset path-এও arbitrary `user_id` (`onboarding.py:30-38,102-128,155-200`)। Caller token-এর `sub`-এর সঙ্গে মিল নেই।
- Core `db.client` একবার global key দিয়ে তৈরি হয় এবং caller JWT forward করে না (`database/supabase_client.py:55-66,83-100`)। `config_fields.py:125` primary `supabase_key` হিসেবে `SUPABASE_KEY`, **`SUPABASE_SERVICE_ROLE_KEY`**, বা `SUPABASE_ANON_KEY`—তিনটিই গ্রহণ করে।

#### Live Supabase facts

`public.user_preferences`:

- RLS **enabled**;
- authenticated-only SELECT/INSERT/UPDATE/DELETE policies, প্রতিটি `user_id = auth.uid()::text` owner scope-এ;
- table role grants আলাদাভাবে বিস্তৃত (least-privilege সমস্যা নিচে P2-06)।

#### তিনটি বাস্তব ফলাফল আলাদা করতে হবে

1. **Core Preferences + anon/publishable primary key:** caller JWT forward না হওয়ায় PostgREST owner `authenticated` policy পূরণ করে না; DB operations fail closed (denied/handler error)। এটি availability defect, live cross-user DB read/write নয়।
2. **Core Preferences + service-role primary key:** service role RLS bypass করে; এখন arbitrary `?user_id=` অন্য account-এর row select/upsert করতে পারে। Fake-DB mounted repro-তে User B caller হিসেবে `user-a` ফেরত এসেছে; এটি missing owner binding প্রমাণ করে, production RLS bypass-এর সরাসরি প্রমাণ নয়—live key role পড়া হয়নি।
3. **Core Onboarding:** anon key দিলেও পুরো handler নিরাপদ নয়:
   - DB save ব্যর্থ হলে `_save_user_preferences()` local `data/user_prefs/<user_id>.json` লেখে (`onboarding.py:78-99`);
   - provider `/models` validation pass করলে `${payload.user_id}:${provider}_api_key` credential store-এ লেখার চেষ্টা করে (`:49-61,122-130`); অজানা/unsupported provider-কেও `_validate_api_key()` `True` ধরে (`:51-52`);
   - reset DB exception ধরেও `{"status":"reset"}` ফেরত দেয় (`:186-200`)।

   তাই RLS database row রক্ষা করলেও Onboarding-এর local/credential side effects ও false success থেকে যায়। Production Render filesystem/credential backend configuration পড়া হয়নি; কোনো valid key বা production write ব্যবহার করা হয়নি। ব্যক্তিগত provider key-এর inference consumer-ও পাওয়া যায়নি।

#### Canonical Studio preferences আলাদা

Studio-এর সাধারণ preferences Gateway `preference_routes.py:30-58`-এ যায়, `_extract_user_id(request)` ব্যবহার করে। `preference_store.py` client `user_id` strip করে, returned row-এর owner মেলায়, RPC patch-এর পর desired values confirm করে এবং configured cloud failure-এ local success দেয় না। Private Edge TOTP/sync-এর default upstream-ও Render Gateway। তাই Core-এর এই defect-কে **সমগ্র Studio preferences store BOLA** বলা ভুল; এটি Core direct/fallback/API surface-এর conditional ঝুঁকি।

**জরুরি remediation:**

- অবিলম্বে private deployment config-এ Core-এর primary key **role** নির্ণয় করুন (secret value নয়); service-role primary key থাকলে owner binding deploy না করা পর্যন্ত affected routes বন্ধ/সীমিত করুন।
- GET/POST/reset/status/complete সবখানে `user_id = verified_token["sub"]`; path/body user_id সরান। Support/admin override আলাদা step-up permission ও audit চাইবে।
- Production-এ Onboarding-এর local JSON fallback বন্ধ করুন; DB failure honest 503/rollback; credential write ও preference write এক transactional/outbox state machine-এ আনুন।
- Service client ব্যবহার করলেও application-level owner binding বাধ্যতামূলক; বিকল্পভাবে caller-JWT scoped PostgREST client।
- Real staging Supabase-এ দুই-user integration tests চালান—fake DB যথেষ্ট নয়: anon config fail-closed, এবং service-role config-এও User B যেন User A-র data পড়তে/লিখতে/reset করতে না পারে।

---

## 6. P2 findings — সত্যতা, hardening ও assurance

### P2-01 — Agent “completed/done” execution receipt নয় (`#2165`)

**সিদ্ধান্ত:** **Open, confirmed P2 [SOURCE]** ([`#2165`](https://github.com/Supremeai-bd/supremeai/issues/2165))।

- `pendingVerification` শুধু types-এ আছে (`src/shared/agentTypes.ts:149`, private `sharedTypes.ts:178`); runtime producer/Studio consumer নেই।
- Edge client-dispatched `open_browser`/`update_project` queue করার পরও, কোনো unapproved action না থাকলে response `status:'completed'` (`agentExecute.ts:729-749`)। Approved ID পাঠানো হলেও client-side execution তখনও শেষ হয়নি। Prompt rule মডেলকে সৎ থাকতে বলে, কিন্তু response envelope নিজে post-condition প্রমাণ করে না।
- `save_memory` action/step-এ `Saved ...` ও `status:'done'` (`agentLocalTools.ts:346-363`), অথচ client `void userMemoryService.saveAutoLearnedMemory(...)` fire-and-forget (`useChatStore.ts:1321-1325`)। Failure-ও step done থেকে যায়।
- `approvedActionIds` predictable action IDs-এর Set (`agentExecute.ts:729-732`); signed server receipt নয়। বর্তমান Studio approval card local execution gate হিসেবে কাজ করে—এই finding কোনো প্রমাণিত approval bypass দাবি করে না।

**Fix:** action lifecycle `proposed → approved → dispatched → client/server acknowledged → verified/failed`, per-action opaque receipt, idempotency, verification hints; `queued` ও `verified` আলাদা status; memory save await/read-back; Studio receipt renderer ও failure tests।

### P2-02 — Default auto-tools বনাম opt-in docs এবং Studio-alias test gap (`#2166`)

**সিদ্ধান্ত:** **Auto-tool loop ভাঙা নয়; documentation/regression gap P2** ([`#2166`](https://github.com/Supremeai-bd/supremeai/issues/2166))।

- `chat_completion/core.py:249-250` explicit `execute_tools` ছাড়াও auto-mode-এ deep/factual প্রশ্নে `should_run_tool_loop(body)` চালায়। `chat_tool_loop.py:156+` bounded allowlisted R0 `web_search`/`open_url` নিয়ন্ত্রণ করে।
- Studio `/api/v1/stream/chat` alias (`openai_parity_routes.py:172-192`) OpenAI body তৈরি করে একই chat engine-এ যায়; তাই capability Studio-তে পৌঁছায়।
- ঘাটতি: auto-tool tests মূলত `/v1/chat/completions` কেন্দ্রিক; alias-এর malformed/schema/stream tests আছে, কিন্তু auto-tool parity case নেই। `docs/CAPABILITY_REALITY_MATRIX.md:28` শুধু **“opt-in `execute_tools:true`”** লিখে default auto-mode বাদ দেয়।

**Fix:** একই parametrized factual/deep + opt-out + untrusted-content + cap test `/v1/chat/completions`, `/v1/stream/chat`, `/api/v1/stream/chat`-এ চালান; matrix-এ default trigger ও kill-switch লিখুন।

### P2-03 — Approved browser MCP call-এ canonical Bearer token; client-side trust re-check নেই

`useChatStore.ts:689-712` approval-এর পর `fetch(action.payload.serverUrl)` করে এবং `supremeai_access_token`-কে `Authorization: Bearer` হিসেবে পাঠায়। Client সেখানে trusted-host policy পুনর্মূল্যায়ন করে না এবং response body parse/verify না করে শুধু HTTP status দেখায়।

**কেন live token leak P0 বলা হচ্ছে না:** Current private Edge `invoke_mcp_tool` stage/read করার আগে `mcpHostPolicy.ts`-এর HTTPS + restricted-host + `*.mcp.supremeai.ai`/env allowlist প্রয়োগ করে (`a19e20cb`, PR `#2194`, `#2162`)। Public agent route thin relay, নিজের arbitrary-host tool নয়। তাই untrusted action তৈরি হওয়ার বর্তমান source path প্রমাণিত নয়; deployed Edge SHA অজানা।

**Defense-in-depth fix:** MCP call browser থেকে canonical token সহ সরাসরি না পাঠিয়ে server-mediated scoped credential exchange করুন; অন্তত `mcpHostPolicy`-এর একই pure trust evaluator approval-এর সময় আবার চালান, URL pinning/rebinding policy রাখুন, এবং MCP-specific audience/short-lived token দিন।

### P2-04 — Plugins ও outbound Webhooks capability নয়, metadata/preferences state

- **Plugins:** `togglePlugin`/`addCustomPlugin` localStorage + preferences sync করে (`useCustomerStore.ts:658-685`; `src/sync/unifiedSyncCoordinator.ts:312-313`), কিন্তু production UI caller বা tool executor নেই; store comment-ও স্বীকার করে `isEnabled` কোনো code পড়ে না (`:182-188`)। Enabled plugin মানে সক্রিয় tool নয়।
- **Webhooks:** Gateway CRUD owner-scoped JSON করে (`workspace.py:96-117`), কিন্তু `/:id/test` সৎ **503** (`:119-122`) এবং এই `user_webhooks` store-এর outbound dispatcher/durable delivery consumer পাওয়া যায়নি। CRUD থাকা delivery guarantee নয়।
- **Projects/build ও অন্যান্য admin cards:** routed UI এবং CRUD থাকা আসল external execution proof নয়; প্রতিটি surface-এর জন্য একই provenance/receipt rule প্রয়োগ করা উচিত।

**Fix:** wire-or-cut। Plugin না চললে catalog/toggle hard-cut; webhook দরকার হলে signed outbound queue, retry/backoff, delivery log, secret rotation ও replay tests; UI-তে `configured`, `tested`, `delivering` আলাদা করুন।

### P2-05 — E2E/coverage ও nightly green-সংকেতের সীমা

- Public 26 Playwright cases সব `/api/*` mock করে এবং service worker block করে (`playwright.config.ts`, `e2e/fixtures.ts`)। এগুলো login/chat/admin **UI state machine** ভালোভাবে যাচাই করে; Pages → Edge → Gateway → Core → Supabase আসল contract, cold start, CORS, SSE proxy বা PWA offline যাচাই করে না।
- সেই কারণে mocked “no fake numbers” test pass করলেও P1-04 থেকে যায়; generated-key ও billing cross-runtime mismatch-ও unit suites আটকায়নি।
- Core targeted test-এর prefixless Knowledge calls double-prefix mask করেছে; route tests পুরো real `app_builder` mount + OpenAPI দিয়ে চলা দরকার।
- Nightly-এর চার red arm এবং fail-closed `UNVERIFIED != PASS` doctrine ভালো; তবে logs artifact-এ durableভাবে পাওয়া ও সহজে পড়ার মতো machine-readable summary প্রয়োজন। Blob log EOF-এর কারণে এই audit দুটি exact probe বিচার করতে পারেনি।

**Fix:** isolated staging stack-এ কমপক্ষে একটি non-mocked contract lane: real Pages preview/edge → staging Gateway/Core → dedicated test Supabase project, two-user auth, SSE, billing webhook fixture, API-key lifecycle, Knowledge isolation, restart persistence, এবং আলাদা real-SW offline navigation test।

### P2-06 — Database least privilege ও migration ownership drift

**RLS/ACL measured state:**

- 185 public tables-এ RLS enabled।
- 173 tables-এ anon/authenticated-এর অতিরিক্ত বিস্তৃত privileges (কিছুতে `TRIGGER`/`TRUNCATE`-সহ) আছে। 108টি policy-less granted table বর্তমানে RLS-এর কারণে fail closed। PostgREST সরাসরি TRUNCATE endpoint দেয় না এবং dangerous client-callable definer RPC পাওয়া যায়নি—তাই এটি **বর্তমান broad data exposure নয়**, কিন্তু future policy/RPC/SQL injection ভুলের blast radius বড়।
- 29 examined `SECURITY DEFINER` functions-এ `search_path` pinned—ভালো control।

**Migration ledger:**

| শ্রেণি | সংখ্যা |
|---|---:|
| Remote ledger rows | **45** |
| Public migration files | **21** |
| Exact matches | **13** |
| Same name, different version/content lineage | **4** |
| Other local-only public files | **4** |
| Remote-only migrations | **28** |

এটি মানেই live DB ভাঙা নয়; live app অনেকক্ষেত্র ledger-এর সঙ্গে এগিয়ে থাকতে পারে। সমস্যা হলো দুই repo-র migration source of truth অস্পষ্ট এবং public files দিয়ে fresh/DR environment পুনর্গঠনের প্রমাণ নেই। Applied same-name migration হাতে বদলানো বা remote-only blindly replay করা উভয়ই বিপজ্জনক।

**Auth configuration read (secret values excluded):** email signup enabled, email auto-confirm off, password minimum 12, TOTP enroll/verify ও refresh-token rotation enabled। Supabase-native CAPTCHA, HIBP password check, WebAuthn/passkey এবং session inactivity/timebox limits (`0`) disabled। App-layer Turnstile ও Gateway passkey endpoints আলাদা controls—তাই “কোনো CAPTCHA/passkey code নেই” বলা যাবে না; risk-based policy ও live readiness আলাদাভাবে যাচাই করুন।

**Fix:**

- Private Core-কে একমাত্র migration owner করুন; public-এ immutable schema manifest/checksum + generated types রাখুন, independent migration lineage নয়।
- Applied version অপরিবর্তনীয়; four version mismatches ledger checksum দিয়ে reconcile করুন, production-এ সরাসরি rewrite নয়।
- Fresh ephemeral Postgres restore test + drift diff CI; expand/backfill/contract deployment।
- `anon`/`authenticated` থেকে অপ্রয়োজনীয় table grants, বিশেষত `TRUNCATE`/`TRIGGER`, staged `REVOKE` করুন; backend-only tables-এ client roles-এর grant 0।
- Turnstile/HIBP/session timeout/WebAuthn-এর threat-model সিদ্ধান্ত নথিভুক্ত করুন; app-layer gate bypass না হয় এমন server-side negative tests রাখুন।

### P2-07 — Public-Thin লক্ষ্য ও বহু-runtime business logic-এর দ্বন্দ্ব

AGENTS-এর Public-Thin/Core-Private rule সত্ত্বেও public repo-তে বড় Express/Hono server, admin/auth/workspace/billing implementations রয়েছে। Production Pages-এ `server.ts` চলে না, কিন্তু `npm run dev/start` ও tests সেই আলাদা semantics চালায়। ফলাফল:

- Node billing `pending` বনাম Gateway 503 বনাম Core `pending checkout`;
- process-local wallets/preferences/team stores বনাম Supabase-backed production;
- public test green হলেও deployed path আলাদা;
- একই contract একাধিক জায়গায় maintain করতে গিয়ে drift।

**Fix:** supported runtime matrix ঘোষণা করুন। Public production/local উভয় জায়গায় thin relay + shared pure UI contracts; core/admin/auth/billing/RAG business logic private Core-এ স্থানান্তর করে public Node copies পর্যায়ক্রমে hard-cut করুন। Migration interim হলে Node server-কে একই Gateway contract-এর client করুন, আলাদা in-memory source of truth নয়।

### P2-08 — PWA precache ও browser runtime verification ঝুঁকি

Build output:

- Workbox `generateSW`, **285 entries / 14,813.72 KiB raw precache** (measured build estimate ~**6.60 MiB gzip**);
- `globPatterns: **/*.{js,css,html,ico,png,svg,jpg,woff,woff2}` এবং per-file limit 5 MiB (`vite.config.ts:185-187`);
- `devOptions.enabled: true` (`:219-221`);
- একটি chunk 600 KiB-এর বেশি (`vendor-three` 609.31 KiB raw); broad first install mobile bandwidth/storage-এ ব্যয়বহুল;
- Playwright SW block করে, তাই real offline/update/navigation fallback behavior **[UNVERIFIED]**।

Face detection build warning-এর exact উৎস: `@tensorflow-models/face-landmarks-detection` bundle-এর `FaceMesh` named import, কিন্তু `@mediapipe/face_mesh/face_mesh.js`-এ matching export নেই। Public source-এর `SupportedModels.MediaPipeFaceMesh` model identifier (`clientFaceDetection.ts:42-49,111`); সরাসরি unused MediaPipe import নয় এবং TFJS runtime ব্যবহৃত হয়। তবু package-chain warning অপরিহার্য এবং face module coverage মাত্র 1.72%; browser smoke নেই।

**Fix:** app shell + route-on-demand precache budget, large media/runtime chunks exclude + runtime cache quota, dev SW explicit opt-in, real Chromium offline/update test, এবং compatible TFJS/MediaPipe version pin বা verified lazy backend import সহ camera face-detection smoke।

---

## 7. P3 — architecture size, cycles, dead code ও documentation hygiene

### 7.1 TypeScript graph (heuristic, পরিমাপসহ)

- Runtime TS/TSX graph: **623 files, 1,926 static value edges**।
- `src/main.tsx` থেকে **428** client files reachable; `server.ts` + Pages entries যোগ করলে **603** reachable।
- Type-only imports, variable dynamic imports, standalone CLI/test entries এবং assets graph-এর স্বাভাবিক false positives; 11 unresolved non-code asset/CSS imports।
- 20 raw “all-entry unreachable” candidate manually filter করা হয়েছে:
  - `bn.ts` dynamic locale, type-only DTOs, `eval:*` CLIs, test harnesses **dead নয়**;
  - প্রকৃত orphan production candidates: `src/utils/commandWall.ts` (**485 lines**, শুধু test import), `FileProcessingPreviewModal.tsx` (**346 lines**, zero refs), unused `WorkspaceTipBar`, plugin actions without consumers, এবং দুইটি 1-line compatibility re-export barrel (`shared/agentToolContracts.ts`, `shared/controlPlaneShared.ts`) যাদের runtime consumer নেই।

Multi-file SCC sizes: **8, 5, 3, 2, 2**।

| SCC | জড়িত code | ঝুঁকি |
|---|---|---|
| 8 | `src/api/app.ts` ↔ 7 route modules | Composition root-কে route modules import করে; route registration/type contracts আলাদা module-এ নিন |
| 5 | preferences hydrator ↔ app-preferences/auth/chat stores ↔ i18n | Auth/logout/hydration ordering ও lazy circular initialization ঝুঁকি; one-way event/port boundary দরকার |
| 3 | `browserOcr` / `imageAttachmentUtils` / `imageVisualAnalysis` | shared pure types/low-level image helpers আলাদা করুন |
| 2 | `browserVaultService` ↔ `useWorkspaceStore` | service → store এবং store → service উভয় দিকের dependency |
| 2 | `phpPreviewRuntime` ↔ `projectBundler` | runtime registry callback/port দিয়ে cycle ভাঙুন |

বড় hotspots: Public `adminGraphModel.ts` **2,535 lines**, `useChatStore.ts` **2,498**; private `gateway/service/app.py` **1,935**, `gateway/main.py` **1,542**। Private repo-তে মোট **4,619 tracked files**। আকার নিজে bug নয়, কিন্তু orchestration/authz/status truth এক জায়গায় জমা হলে exact drift ধরা কঠিন হয়।

### 7.2 Docs, lint ও encoding

- `vitest.config.ts:18-19` এখনও লেখে Playwright নেই / `#585` খোলা, অথচ 3 specs/26 cases আছে এবং CI+local pass।
- `README.md:73-149` generated Architecture Gap Map পুরোনো revision-এর wiring ধরে রেখেছে; wire-or-cut পরিবর্তনের পর generator দিয়ে refresh এবং বর্তমান route-owner matrix-এর সঙ্গে মিলিয়ে নেওয়া দরকার।
- `src/App.tsx:1` unused React strict lint fail করায়।
- UTF-8 mojibake comments দৃশ্যমান: যেমন `functions/_lib/edgeHelpers.ts:40-75`, private `core/api/routers.py:547-548`। Runtime bug নয়, তবে Bengali SSOT documentation পড়া/পার্স করা কঠিন।
- `HybridRetriever`-এর “সর্বোচ্চ ৪১% … নিশ্চিত” comment-এর জন্য এই audit-এ কোনো measured benchmark পাওয়া যায়নি; metric না থাকলে guarantee সরান।

---

## 8. Feature reality matrix — এক নজরে

| Capability | বর্তমান সত্য | Audit verdict |
|---|---|---|
| Web Chat / SSE | Public Studio `/api/v1/stream/chat` alias ব্যবহার করে; Gateway healthy/chat_ready; mocked desktop+mobile flows pass | **ভিত্তি সক্রিয়**, কিন্তু real authenticated multi-hop chat mutation এই audit-এ চালানো হয়নি |
| Auth / session / TOTP | signup/TOTP/refresh rotation enabled; public login/Turnstile UI E2E pass; admin deep-link guards pass | **ভালো baseline**; Supabase-native কিছু hardening disabled, live login করা হয়নি |
| Preferences / Cross-device sync | Canonical Gateway verified-uid Supabase store + post-condition; logout clears account state | **মজবুত অংশ**; Core-এর legacy Preferences route আলাদা conditional defect |
| Knowledge / Semantic RAG | UI absent/misrouted; Gateway raw metadata; PATCH 405/search 404/Scribe 501; Chat preview prompt; Core direct global store/RAG | **P1-06 + P1-07** |
| User API Keys | UI-issued key auth-rejected + orphan create; Edge false success; BYOK plaintext/unconsumed | **P1-01 + P1-02** |
| Billing / Top-up | Default 503→422 unavailable; pending-as-credit client/Node bug; Core checkout non-persisted | **P1-03** |
| Agent Executor | Real Gemini tool loop + HITL card; trusted MCP host fix HEAD-এ; limits/rate bypass এবং receipt gap | **P1-08 + P2-01** |
| Chat auto-tools | Bounded R0 loop Studio alias পর্যন্ত পৌঁছায়; docs opt-in-only ও alias auto-test নেই | **P2-02** |
| Personal MCP | Personal gateway surfaces আছে; browser approval token sink re-check নেই | **P2-03**, proven live leak নয় |
| Plugins | Preferences/local state; active UI/executor নেই | **P2-04 / hard-cut candidate** |
| Outbound Webhooks | Owner CRUD; test 503; delivery engine নেই | **P2-04** |
| Admin Console | 35 admin subview entries routed; role/deep-link/Safety Gate E2E pass | **সক্রিয় UI**, কিন্তু store coverage কম এবং Health KPI P1-04 |
| Health Monitor | availability probes real হতে পারে; host/traffic/p95 synthetic | **P1-04** |
| VS Code Extension | compile, contract/auth/sync fallback custom tests ও CI VSIX build pass | **যাচাইকৃত source/build**, editor-host interactive test নয় |
| Desktop / Android | shared source + manifests; CI CodeQL/cargo-audit; push installers skipped | **[UNVERIFIED] artifact build এই base-এ** |
| PWA | SW ও 285-entry precache generated | **Build pass**, real offline/update **[UNVERIFIED]**; bundle P2-08 |
| Team Messenger | পৃথক design review ও existing team surfaces | পূর্বের dated report `2026-12-12-universal-team-messenger-design-review.md` দেখুন; অপরিবর্তিত |

---

## 9. False-positive / rejected claims register

এই তালিকাটি ইচ্ছাকৃত: যেসব আকর্ষণীয় অভিযোগ প্রমাণের পর্যায়ে টিকেনি, সেগুলো যেন পরে আবার live P0/P1 হয়ে না ফিরে।

| প্রাথমিক সম্ভাব্য দাবি | চূড়ান্ত সিদ্ধান্ত | কারণ |
|---|---|---|
| “Supabase `user_preferences` এখন unconditional live P0 BOLA” | **প্রত্যাখ্যাত; P1-C01 conditional** | RLS + 4 owner policies আছে; caller JWT না গেলে anon key fail closed; service-role key হলে BOLA; live key role অজানা |
| “Canonical Studio preferences একই Core BOLA-এর শিকার” | **প্রত্যাখ্যাত** | Studio default Gateway verified-uid store + owner/post-condition checks ব্যবহার করে |
| “Core global Knowledge repro মানেই Studio users-এর Gateway documents leak” | **প্রত্যাখ্যাত** | Studio `/api/user/knowledge` Gateway owner-scoped SQLite; Core route আলাদা direct service defect |
| “আজ default Pages top-up payment ছাড়াই paid credit দিচ্ছে” | **প্রত্যাখ্যাত** | Gateway 503 → Core 422-তে আগেই ব্যর্থ; তবে Node/ভবিষ্যৎ Core 200 `pending` path-এ client bug নিশ্চিত |
| “Gateway 18 commits পেছনে, তাই 18 commits code stale” | **প্রত্যাখ্যাত** | `gateway/` tree diff 0; selective path deployment-এ path-current |
| “Healthy Core মানে latest release deployed” | **প্রত্যাখ্যাত** | Live `a3d083a4`; 37 Core files পেছনে; Render `update_failed` ও parity red |
| “`e9dc807b` removal প্রমাণ করে live scraper SSRF exploit আছে” | **প্রত্যাখ্যাত** | PR `#2241`: dynamic skill-এর executor ছিল না; live scraper routes guarded alternatives |
| “পুরোনো `#2162` Edge arbitrary-host MCP token leak এখনও HEAD-এ আছে” | **প্রত্যাখ্যাত** | `a19e20cb`/PR `#2194` fail-closed trusted-host policy যোগ করেছে; browser sink defense-in-depth P2-03 |
| “Public আলাদা `functions/api/agent/execute.ts` নিজে duplicate Gemini engine চালায়” | **প্রত্যাখ্যাত** | File 6-line authenticated relay; private Edge-ই engine |
| “173 broad-grant tables public-এ পড়া/খালি করা যায়” | **প্রমাণিত নয়** | RLS enabled; 108 policy-less fail closed; PostgREST direct TRUNCATE নয়; dangerous client RPC নেই। Least privilege P2-06 |
| “26 local Playwright errors product regression” | **প্রত্যাখ্যাত** | Browser binary/shared-library loader; packaged Chromium-এ 26/26 pass |
| “Local `hollow_read_guard.py` CLEAN মানে nightly live probe pass” | **প্রত্যাখ্যাত** | Local run live probe নয়; nightly Guard Roster আলাদাভাবে red |
| “Stripe webhook GET generic failure key/security proof” | **প্রত্যাখ্যাত** | Method/generic route response security signal নয়; কোনো signature bypass test বা secret inference করা হয়নি |
| “Shared browser explicit logout-এর পর Knowledge cache থেকে যায়” | **প্রত্যাখ্যাত** | `logout()` → `resetAccountScopedData()` Knowledge ও অন্যান্য account caches মুছে দেয় |
| “Supabase health-এর 8/8 healthy মানেই Realtime replication connected” | **প্রত্যাখ্যাত** | `realtime` item healthy হলেও metadata `db_connected:false`, `replication_connected:false`; readiness আলাদা probe চাই |

---

## 10. অগ্রাধিকারভিত্তিক remediation plan ও merge gates

### ধাপ 0 — প্রথম ২৪ ঘণ্টা: ক্ষতি ও ভুল সিগন্যাল থামান

| Owner | কাজ | শেষ হওয়ার প্রমাণ |
|---|---|---|
| SRE / Core | Render Core `update_failed` উদ্ধার; verified LKG বা exact SHA deploy; parity gate স্বাভাবিক | `/release.commit` expected, ready probe, rollback target recorded; পরপর 2 main runs green |
| Gateway / DB | ephemeral user stores-এর বর্তমান export/backup; Supabase migration চালু; production `/tmp` write honest flag/fail-fast | kill/wake/redeploy-এর পর records identical; backup restore checksum pass |
| Edge / Public | P1-01/P1-02/P1-03 fix না হওয়া পর্যন্ত broken key creation ও top-up-এ honest unavailable state | upstream failure-এ কোনো synthetic success/paid/empty নয় |
| Edge / Admin | P1-04 constants ও false p95 সরিয়ে unavailable provenance | worker payload-এ অজানা KPI `null`; UI unavailable E2E pass |
| Core Security | Core primary Supabase key role audit; P1-C01 owner binding hotfix | service-role হলেও mounted 2-user staging test cross-user denied |

### ধাপ 1 — সপ্তাহ ১: canonical contracts ও tenant safety

1. **API keys:** এক issuer, hash/one-time secret, scope enforcement, real probe, encrypted BYOK vault, full lifecycle E2E।
2. **Billing:** এক private checkout owner; verified webhook ledger/idempotency; client entitlement authority সরান; pending/failed/replay tests।
3. **Core Knowledge/RAG:** tenant-keyed durable stores, prefix guard, demo data hard-cut, per-tenant corpus, mounted 2-user suite।
4. **Core Preferences/Onboarding:** token-subject binding everywhere, production local fallback বন্ধ, real staging RLS/service-role matrix।
5. **Agent `#2164/#2165`:** shared runtime validator + distributed limiter + receipt lifecycle + honest queued/verified states।
6. **Studio Knowledge:** product owner wire-or-cut সিদ্ধান্ত; অর্ধেক semantic claim রাখা যাবে না।

### ধাপ 2 — সপ্তাহ ২–৪: assurance ও সরলীকরণ

- Real non-mocked staging E2E lane + dedicated PWA SW lane + auto-tool Studio alias parity (`#2166`)।
- Migration single ownership/checksum ledger, least-privilege SQL, fresh DB restore CI।
- Public Node business logic private Core-এ স্থানান্তর/hard-cut; orphan Knowledge/plugin/command-wall code সিদ্ধান্ত অনুযায়ী অপসারণ।
- Top two SCCs ভাঙা; `useChatStore` ও Gateway app orchestration আলাদা pure services/controllers-এ ভাগ; coverage gate auth/customer/control-center stores-এ বাড়ানো।
- PWA precache budget, native release-tag artifact verification, generated README gap map/Vitest comment/UTF-8/lint cleanup।

### 10.1 সব PR-এর জন্য কাটা-যায় না এমন truth gates

1. **2xx ≠ success:** response envelope-এর explicit state + durable post-condition প্রয়োজন।
2. **Healthy ≠ current:** `/release.commit`, schema version ও path-expected SHA আলাদা gate।
3. **Client validation ≠ security:** একই hostile payload direct API-তে পাঠিয়ে server limit/authz test।
4. **Unit mock ≠ cross-repo contract:** অন্তত একটি mounted/staging real chain test প্রতিটি money/credential/tenant boundary-তে।
5. **Persist call ≠ durability:** restart/redeploy + read-back + owner/scope confirmation।
6. **RLS ≠ handler authorization:** service-role client হলে application owner binding আবশ্যক; anon fallback-এর side effects-ও পরীক্ষা।
7. **Queued ≠ completed:** action receipt-এর `queued/acknowledged/verified/failed` আলাদা।
8. **Orphan ≠ capability:** runtime importer/executor না থাকলে wire-or-cut; manifest বা type declaration-কে feature proof ধরা নিষেধ।

---

## 11. Reproducibility ও audit limitations

### 11.1 স্থানীয় repro-এর ধরন

| Repro | Real component | Fake/isolated boundary | যা প্রমাণ করে | যা প্রমাণ করে না |
|---|---|---|---|---|
| Core cross-user mounted app | Core router registry, Knowledge list, HybridRetriever, Preferences/Onboarding handlers | test tokens, fake DB for preferences/onboarding, synthetic canary | route double-prefix, cross-user process state, missing subject binding | production RLS bypass, real user-data exposure |
| Edge API-key harness | real bundled Edge utility handler | mock upstream/client, fake key ID | HTTP 200 false success, `/health` probe, empty-list masking | deployed worker version, production key rows |
| Public API-key service harness | real Public service bundled | Gateway-shaped mock response | nested response `.slice` throw, plaintext fields accepted/mismapped | live browser interaction |
| Gateway generated-key verifier | real Gateway create handler seam + `_verify_client_auth` + `keygen` | in-memory storage seam, local fake env secrets | record saved, generated key rejected, signed/env controls accepted | production API call/rotation status |
| Playwright | built Public `dist/`, desktop/mobile Chromium | all `/api/*` mocks, SW blocked | UI login/chat/admin state flows | real backend contracts, PWA offline, native wrappers |

Ephemeral logs/harnesses `/tmp/supremeai-project-audit/`-এ রাখা হয়েছিল এবং generated binaries/credentials Git-এ যুক্ত করা হয়নি। Report-এ কোনো live secret, token, user row বা credential payload নেই।

### 11.2 সীমাবদ্ধতা

- সম্পূর্ণ private Python test battery চালানো যায়নি: host Python 3.11.2, `cachetools` import gap, Python 3.12 TLS install failure।
- Cloudflare private Edge worker-এর deployed commit/version attestation নেই।
- Render provider-private deploy event/log পড়া যায়নি; শুধু public release ও GitHub annotations দেখা গেছে।
- Production authenticated flows ইচ্ছাকৃতভাবে চালানো হয়নি; তাই live exploit নয়, exact code + live-SHA parity + isolated repro-কে আলাদা চিহ্নিত করা হয়েছে।
- Desktop/Android installers এই main push-এ তৈরি হয়নি এবং sandbox-এ Rust toolchain নেই।
- Nightly দুটি failed job-এর full blob log egress EOF-এর কারণে পড়া যায়নি; annotations-এর বাইরে root cause অনুমান করা হয়নি।
- TypeScript size/dead-code graph heuristic; manually verified candidates-ই কেবল cleanup প্রস্তাবে অন্তর্ভুক্ত।

---

## 12. চূড়ান্ত মূল্যায়ন

SupremeAI-এর ভিত্তিতে উল্লেখযোগ্য engineering discipline দেখা যায়: RLS সব table-এ আছে, pinned `search_path`, Gateway owner-confirmed preferences, account-scoped logout cleanup, HMAC signed-key controls, SSRF-safe live scrapers, bounded R0 tools, fail-closed nightly doctrine, import boundaries এবং উল্লেখযোগ্য unit/E2E পরীক্ষা। সমস্যা হলো এই ভালো controls **সব runtime ও সব route-এ সমানভাবে প্রযোজ্য নয়**, আর কিছু legacy/alternate path সেগুলোকে পাশ কাটিয়ে ভুল সফলতা তৈরি করে।

এই মুহূর্তে release-এর আগে সবচেয়ে জরুরি পাঁচটি কাজ:

1. **Render Core deploy/recovery সারান এবং release parity সবুজ করুন।**
2. **API-key lifecycle ও Billing-এর ভুয়া/ভাঙা success বন্ধ করে এক canonical private contract-এ আনুন।**
3. **Gateway ephemeral user stores durable Postgres/Supabase-এ সরান।**
4. **Core direct Knowledge/RAG isolation এবং service-role configuration-এর ওপর নির্ভরশীল Preferences/Onboarding binding ঠিক করুন।**
5. **Admin telemetry ও Agent/Knowledge-এর ভাষা বাস্তব execution-এর সঙ্গে মেলান—যা `queued`, `unknown`, `unavailable` বা `not implemented`, তা স্পষ্টভাবে তাই দেখান।**

এই পাঁচটি গ্রুপ বন্ধ না হওয়া পর্যন্ত প্রকল্পটিকে “সবুজ test-সহ পুরোপুরি production-verified autonomous platform” বলা যাবে না; তবে উপরের measured ক্রম অনুসরণ করলে আর্কিটেকচার ধ্বংস না করে লক্ষ্যমাত্রার Public-Thin / Core-Private, durable এবং fail-honest অবস্থায় পৌঁছানো বাস্তবসম্মত।

