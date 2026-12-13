# SupremeAI ↔ supremeai-public: Multi-Client Canonical Folder, Fixed-Branch PR Sync ও Clean-History পরিকল্পনা (v2.2)

**তারিখ:** 2026-12-12; **v2.2 Private-Core/ephemeral-CI extension:** 2026-12-13  
**ধরন:** Owner-updated architecture decision + measured comparison + phased migration plan; কোনো code/sync/deploy পরিবর্তন করা হয়নি।  
**v2.1 owner refinement:** Studio sync-এ fixed bot-owned rolling branches + normalized 3-way tree diff + auto PR to `main`; Public human PR স্বাভাবিকভাবে merge হয়, আর production deploy/release composed parity gate পেরিয়ে যায়। আগের v2 shadow-PR/close-as-landed protocol বাতিল।  
**v2.2 owner refinement:** নতুন **Phase 2**-এ Private Core + truly ephemeral one-job self-hosted engineering CI, trust-separated pools, org-wide hosted-budget circuit breaker এবং long-term **<2,000 SLE billable min/month**; পুরোনো Phase 2–7 যথাক্রমে Phase 3–8। v2.1 transport/tree protocol ও stable slice IDs `4A–4G` অপরিবর্তিত।  
**Distribution:** Internal planning draft; canonical implementation ADR Private `docs/architecture/`-এ থাকবে, Public-এ sanitized contributor/sync contract যাবে।  
**Public working branch (অপরিবর্তিত):** `arena/b846c30d-supremeai-public` @ `c58a67c7c7447c45ecd648e042f866bfea88b6ba`  
**Read-only Public baseline:** `8e9a8ad3a0f071f03f289aaa50afef0ec08714df`  
**Private baseline:** initial `531042a0aa0bdb3e77dd48c3ac8c8f37393a9937`; v2.1 freshness `e263cab1f3920ba1f4f6a60a02f665acd3aaacb1`; **v2.2 CI freshness:** `cdc7afdbd259ad0469901c59844b64b78d62f9f7` (Private `public-mirror/` এখনো 173 files, Public-এর সঙ্গে 173/173 identical; 1,397-file baseline অপরিবর্তিত)  
**Current visibility (2026-12-13 evidence):** `supremeai` ও `supremeai-public` **উভয়ই Public**। নিচের “Private” শব্দটি target role; Phase 2 exit-এর আগে `supremeai` Public-ই থাকবে।

---

## 1. Owner-এর সিদ্ধান্ত ও চূড়ান্ত সুপারিশ

| প্রশ্ন | Owner-এর সিদ্ধান্ত | v2.1-এর বাস্তব অর্থ |
|---|---|---|
| **1. Public scope** | **Web + APK + EXE + VSIX থাকা better** | Public হবে **4-target Thin Client monorepo**। একই shared UI/WebView, Tauri Android/Windows shell ও Public VSIX থাকবে; Core/business/admin control থাকবে না |
| **2. Merge/sync flow** | **কোনো `main`-এ direct push নয়; fixed sync branch থেকে auto PR** | Studio-এর জন্য Public `mirror/private-to-public` ও Private `mirror/public-to-private`—এই দুই fixed rolling branch থাকবে। দুই repo-তেই human PR protected gates দিয়ে merge হতে পারে; synced tree বদলালে orchestrator অন্য repo-র একই rolling PR open/update করে। Raw branch-to-branch push/merge বা cross-repo Git-history import নিষিদ্ধ |
| **3. Folder path** | `public-mirror/` রেখে পরে `apps/studio-public/` rename **OK** | Migration-এ existing engine/docs ধরে `public-mirror/`; stability-এর পরে tiny mechanical rename PR |
| **4. Git history** | **History-সহ core-free হওয়া better** | Core extraction শেষে sanitized **clean-history Public cutover**; শুধু HEAD clean রাখা final answer নয় |
| **5. Other lanes** | `.patches` দরকার নেই; issue mirror আলাদা plan; Knowledge Share **Public → Private one-way folder** | Studio `.patches` retire; issue semantics separate ADR পর্যন্ত freeze; `knowledge-share/**` → `knowledge-inbox/public/**` pull-only PR lane |
| **6. Rule 9 / 100k** | Iron rule নয়; প্রয়োজন বুঝে বদলানো যাবে | Semantic PR-এ 100k default থাকবে; verified mechanical sync/snapshot PR-এর জন্য আলাদা size class—সব PR-কে unlimited করা হবে না |
| **7. Private Core + CI runtime** | **Full engineering CI ephemeral self-hosted; Private GitHub-hosted <2,000 SLE/month** | Current `supremeai` Public থাকবে যতক্ষণ disposable one-job Linux capacity, trust lanes, Private governance/security parity এবং 1,500-SLE hard circuit ready না; automatic hosted fallback বা Public runner-এ Core CI নয় |

> **আপনার #5-এর শেষ `then`-এর পরের অংশটি** বিদ্যমান Rule 14 flow অনুযায়ী ধরা হয়েছে: Public packet → Private one-way quarantine folder → hygiene/schema validation → `pending_verification` stage → authorized reviewer promotion। Auto-promote হবে না।

### 1.1 কোনটা better?

**Approved v2.1 direction বর্তমান অবস্থা এবং v2-এর shadow-PR bridge—দুটির চেয়েই ভালো:** Private checkout-এ Core, Gateway, schemas এবং চারটি client-এর source পাশাপাশি থাকবে; একটি atomic Private PR-এ backend + contract + Web/APK/EXE/VSIX পরিবর্তন ও tests যাচাই করা যাবে। Public contributor-রাও সব thin clients ও builds দেখতে/চালাতে পারবে।

তবে সফলতার সাতটি শর্ত:

1. **Client ≠ trusted backend:** Web, Android, Windows ও VSIX সবই untrusted/thin; প্রতিটি authoritative decision Private Gateway/Core-এ।
2. **PR-only two-way + fixed rolling transport:** Team-এর routine SSOT Private folder; তবু Public human PR-ও Public checks pass করে স্বাভাবিকভাবে Public `main`-এ merge হতে পারে। প্রতিটি merged folder change normalized 3-way diff দিয়ে অন্য repo-র fixed branch/PR-এ যায়—কোনো দিকেই direct `main` write নয়।
3. **Git sync optimistic; production conservative:** Public বা Private `main` সাময়িকভাবে এগিয়ে থাকলে preview চলবে, কিন্তু composed parity ও backend attestation ছাড়া production Pages, signed release বা update manifest বদলাবে না।
4. **দুইটি disjoint tree, একটি Public root:** Studio tree two-way; Knowledge tree one-way। তাই parity check হবে **composed tree parity**, পুরোনো naive `folder == root` check নয়।
5. **Artifacts repository নয়:** `.apk`, `.exe`, `.msi`, `.vsix` Git/sync folder-এ commit হবে না; CI-এ build/sign/attest হয়ে GitHub Releases/Pages/Marketplace-এ যাবে।
6. **History purge শেষে একটি audited cutover:** Path-based `filter-repo` দিয়ে আগেভাগে history বদলানো নিরাপদ নয়—কারণ retained UI/shared files-এর পুরোনো version-এও core code থাকতে পারে।
7. **Compute ও visibility একসঙ্গে gate:** ~2,000 minutes/day historical demand-কে ~2,000 SLE/month allowance-এ বসাতে runtime-only tuning যথেষ্ট নয়; সম্পূর্ণ engineering CI disposable self-hosted workers-এ যাবে, hosted usage org-wide pace/breaker-এ থাকবে, আর Private plan/security controls হারানো যাবে না।

---

## 2. বর্তমান অবস্থা — measured baseline

### 2.1 Repository ও sync পরিমাপ

| পরিমাপ / mechanism | বর্তমান অবস্থা | তাৎপর্য |
|---|---|---|
| Current repository visibility | `supremeai` ও `supremeai-public` **উভয়ই Public** | Public CI free হলেও Core exposed; runtime shortfall solve না করে Private flip করলে CI বন্ধ/ব্যয়বহুল—Phase 2 নতুন gate |
| Actions historical reconstruction | **1,537.0 raw hosted actual (`1,536.97`; rounded-row sum `1,536.9`) → 3,105 projected Private SLE/day** (completed work) | daily demand Free `$12 ≈ 2,000 SLE/month`-এর **~46.6×**; self-hosted + rounding/churn reduction + circuit আবশ্যক |
| Public `origin/main` | **1,397 tracked files / 15.74 MiB** | এখনো full-stack + multi-client monorepo |
| Studio candidate tree | Public root minus `knowledge-share/` = **1,297 files / 15.503 MiB** | v2.1 two-way Studio tree-এর exact initial size |
| AI Knowledge packet tree | `knowledge-share/` = **100 files / 252,344 bytes (0.241 MiB)** | v2.1-এর আলাদা one-way data tree |
| Private `public-mirror/` | **173 files / ~1.5 MiB**; Public-এর সঙ্গে **173/173 byte-identical** | Studio tree পূর্ণ করতে **1,124 files** যোগ লাগবে |
| Private Knowledge mirror | Dedicated folder নেই; collector Public GitHub API পড়ে | নতুন `knowledge-inbox/public/`-এ **100 files** আসবে; মোট নতুন Private files = **1,224** |
| বর্তমান `MIRROR_SCOPE` | `packages/**`, `functions/**`, `docs/**`, `.github/**`, `examples/**` + root `*.md` (`public_mirror_sync.py:58-69`) | `src/`, `src-tauri/`, VSIX, public assets, package/build config Private mirror-এ নেই |
| Patch lane | Rule 10 `.patches/public` / `.patches/private`; pending `dedup-shared-modules.patch` | Owner সিদ্ধান্তে Studio-এর জন্য retire হবে |
| Issue/comment lane | `cross-repo-issue-sync.yml`; একই workflow-এর `notify-private-main-push` code mirror-ও trigger করে | Issue plan আলাদা; শুধু code-dispatch coupling আলাদা করতে হবে |
| Knowledge collector | `collect_public_knowledge.py`: GitHub API অথবা `--from-dir`; 64 KB/file, 50 files/run, hygiene + canonical SHA dedupe | §6.8-এর cursor/size fixes-এর পরে existing `collect_from_dir()` নতুন mirror consume করবে |
| Existing sync safety | 3-way sync base, `--require-base`, held paths, content equality, LFS handling, mass-delete refusal, serialized non-cancelling job | পুরোনো `#861` overwrite শিক্ষা বজায় রাখতে হবে |
| Existing rolling PR transport | `BRANCH`: Private `mirror/public-to-private`, Public `mirror/private-to-public`; `commit_and_pr()` একই open PR reuse করে (`public_mirror_sync.py:112,314-330`) | v2.1-এর fixed branches **নতুন উদ্ভাবন নয়**; পুরো scope, composed parity, destination-main parenting ও bare `push -f` → serialized `--force-with-lease` upgrade দরকার |

### 2.2 Multi-client source reality: থাকবে, কিন্তু হুবহু সব নয়

**ভালো reuse already আছে:**

- Web, Windows EXE ও Android APK একই React/Vite frontend ও Tauri project ব্যবহার করে।
- `scripts/sync-versions.mjs` root, Tauri/Cargo ও VSIX versions এবং copied contracts মেলায়।
- Existing `unified-pipeline.yml` Web deploy, Windows installer, signed Android APK ও VSIX package তৈরি করে।
- VSIX-এ `context.secrets` (`SecretStorage`) ব্যবহার শুরু হয়েছে।

**কিন্তু thin-client boundary violations/gaps আছে:**

- `src-tauri/src/lib.rs` owner `admin_login`, `admin_verify_totp`, `admin_dashboard`, `admin_logout` expose করে; `admin.rs` internal Core/Gateway admin endpoints ও privileged session ধারণ করে। এগুলো Public user desktop shell-এর অংশ নয়।
- `src-tauri/src/tray_tunnel.rs` opt-in Home-IP Tunnel node চালায়; user-consent/socket adapter থাকতে পারে, কিন্তু node admission, relay credential ও control policy Private হতে হবে।
- Tauri `auth.rs`/`feedback.rs`-এ direct Supabase references এবং `lib.rs`-এ chat/model/proxy runtime আছে—business authority ও direct DB ownership বের করা দরকার।
- Public VSIX-এ internal `towerUrl`, `mcp_bridge.ts`, `dispatchTask`, `viewRunway` ও autonomy `emergencyStop` আছে। এগুলো existing Private `vscode/` ops client-এর surface, public coding assistant VSIX-এর নয়।
- VSIX sign-in বর্তমানে token `context.secrets.store(...)`-এর **পাশাপাশি আবার global `supremeai.apiKey` setting-এও লেখে** (`extension.ts:259-265`)। SecretStorage-ই একমাত্র token store হতে হবে এবং legacy plaintext setting migrate+delete করতে হবে।
- Tauri CSP-এ broad remote `connect-src`/script origins আছে; production thin client-এ explicit origin allowlist চাইবে।

### 2.3 Release assurance gap

- Android workflow-তে stable keystore preflight এবং APK v1/v2/v3 signing + verify আছে; verification-only build ephemeral certificate ব্যবহার করে এবং publish থেকে আটকায়—ভালো control।
- পরীক্ষিত workflow-তে **Windows Authenticode signing-এর evidence নেই**; `tauri.conf.json`-এ updater endpoint থাকলেও `bundle.createUpdaterArtifacts: false`। অর্থাৎ EXE রাখার সিদ্ধান্তের সঙ্গে signed installer + signed updater manifest gap close না করলে production updater story অসম্পূর্ণ থাকবে।
- VSIX package তৈরি হয়; Marketplace publish আলাদা protected credential/release decision।
- চার target-এর জন্য SHA-256 checksums, SBOM, build provenance/attestation এবং atomic `latest-release.json` publication explicit release gates হওয়া উচিত।
- v2.1-এ Public `main` সাময়িকভাবে Private-এর চেয়ে এগিয়ে থাকতে পারে। Cloudflare Pages-এর direct Git integration `main` push-এ automatic **production** deploy চালু থাকলে সেটি cutover blocker: preview-only রেখে production deploy gated workflow/deploy hook-এ আনতে হবে।

### 2.4 Build/import coupling

Read-only archive-এর local import scan (`src/main.tsx` থেকে relative + `@/` static/literal-dynamic closure; type imports-ও conservativeভাবে included):

- Browser/shared-Tauri entry থেকে **452 local TS/JS/JSON modules** reachable; `src/server/**`, `src/api/**`, `src/evals/**`, `functions/**` **0**।
- তবু closure-এ **62 `src/utils` + 51 `src/services` + 14 `src/shared` + 5 `packages/contracts` modules** আছে—যেমন `adaptiveRouteScorer`, `cooldownRegistry`, `cronMatcher`, admin services, persona system prompts/model suggestions ও sync `last_write_wins` policy। **শুধু Node server মুছলেই clients core-free হবে না।**
- `src/shared/honoWorkspaceCommon.ts` backend `ApiEnv` ও Functions helper নেয়; `src/api/routes/tts.ts` UI hook type নেয়; `src/api/routes/i18n.ts` UI dictionary + Supabase + LLM translation policy মেশায়।
- `package.json` React/Vite/Tauri-এর সঙ্গে Express/Hono/`ws`/eval scripts রাখে; `npm run dev` = `tsx server.ts`; Tauri `beforeDevCommand` সেই command-ই ডাকে; `tsconfig.json` `server.ts` include করে।
- `vite.config.ts` provider SDK ও `chatAgentLoop`/workspace runtime chunks বানায়—browser/local sandbox feature বনাম Private orchestration আলাদা করতে হবে।

### 2.5 কেন W9-এর পুরোনো full copy ফেরত দেওয়া উত্তর নয়

W9-এর আগে mirror ছিল **1,212 files / 18 MB**, যার `src/` **761 files / ~11 MB**; Private monorepo সেটি consume করত না। Stale push Public `#840` revert করেছিল (`#861`), পরের pull সেটি Private-এ এনেছিল (`#2041`)। W9 scope কমিয়ে 156 files/1.3 MB করেছিল (`mirror_registry.json:70-89,227-242`)।

v2.1-এ folder passive backup নয়: **এটিই চার client maintain, build ও Core-সহ atomic PR-এর actual workspace**। তবু existing 3-way protection (`public_mirror_sync.py:11-16,249-263`) ও PR-only landing ছাড়া পুরোনো blind copy ফেরত আনা যাবে না।

### 2.6 CI/runtime ও Private-feature baseline (v2.2 addition)

Read-only measurement-এর পূর্ণ পদ্ধতি, job tables ও assumptions: [`2026-12-13-unified-pipeline-runtime-reduction-runbook.md`](./2026-12-13-unified-pipeline-runtime-reduction-runbook.md)। Migration-critical facts:

- **#2231/#2232 already landed:** unified `pull_request` trigger এখন queue-controlled `workflow_dispatch`; Security Scan/main-push reporting ও no-op waste পরিষ্কার। Mixed historical `pull_request = 883 SLE`-কে landed saving বলা যাবে না।
- **Post-#2231 churn:** fixed 5.2375-hour cohort-এ 86 runs / 107 attempts, 74 dispatch, 31 cancelled, 23 failure, 10/10 main-push failure; full-battery success run elapsed p50/p90 **5.47m/5.98m** (n=11)। Open **#2235 retention dedupe**, execution dispatch dedupe নয়।
- **Resolver coupling:** PR-mode `ALLOW_LOCAL_CI=false`; Render quota unknown হওয়ায় Priority 2 dormant ও Priority 4 unreachable; `verify-pr` hosted tier string দাবি করে। Local PowerShell battery বনাম hosted Linux battery duplicate এবং local failure পুরো cloud rerun করে।
- **Persistent Kiri:** reusable `_work`, passwordless sudo ও persistent process সহ personal runner; truly ephemeral pool নয় এবং PR/Public-origin code বা production credential-এর জন্য অনুপযুক্ত।
- **Private visibility parity:** Free Private-এ protected branch/Ruleset/CODEOWNERS review ও Environments পাওয়া যায় না; CodeQL/code scanning ও native secret scanning Private-এ আলাদা Code Security/Secret Protection entitlement চায়। Team Private-এও native Environment required-reviewer সীমাবদ্ধতা আছে। **Actions compute solve করলেই এই blockers solve হয় না।**

---

## 3. Current vs Naive Mirror vs Approved v2.1

| বিষয় | বর্তমান: partial mirror + patches | শুধু পুরোনো full mirror / raw branch sync | **Approved v2.1: fixed rolling PR branches + parity-gated deploy** |
|---|---|---|---|
| Core + সব clients এক checkout | নেই | source আছে, active consumer নেই | **আছে; atomic Core + 4-client PR** |
| Public targets | Web/APK/EXE/VSIX + backend/DB/evals | একই mixed tree | **Web/APK/EXE/VSIX thin source + justified scaffolding + K packets only** |
| Native/VSIX reuse | আছে, কিন্তু privileged surfaces mixed | অপরিবর্তিত mixed | **Shared UI reuse; privileged ops surfaces Private client-এ split** |
| `main` writes | Human merges + multiple automation lanes | race-prone dual authority | **কোনো bot বা human direct `main` push নয়; সব change protected PR gates দিয়ে** |
| Studio code transport | Partial-scope fixed mirror branches + `.patches` + twins + queues | Raw branch copy/push history leak ও overwrite ঝুঁকি তৈরি করে | **দুই fixed rolling branch + normalized 3-way tree diff + auto PR; `.patches` শূন্য** |
| Public contributor PR | Patch/bridge coordination | Private landing-এর আগে Public merge হলে race | **Public checks-এর পরে স্বাভাবিক `main` merge; পরে Private rolling PR—original PR-এর Merged badge থাকে** |
| Knowledge packets | Public files → API collector | Studio mirror-এ হলে wrong-way overwrite risk | **আলাদা Public → Private one-way quarantine folder** |
| Parity invariant | Scoped file comparison | `folder == root` | **Composed root = Studio tree + Knowledge tree** |
| CI/runtime/releases | Public hosted-এ এক pipeline-এ 4 targets + unrelated sync/ops; persistent Kiri limited trusted-main lane | `main` push মানেই deploy; Private করলে historical hosted demand budget-এর বহুগুণ | **Private full engineering CI = one-job ephemeral isolated pools + <2,000 SLE/month breaker; Public thin CI Public-hosted; parity + attestation-gated production/release** |
| Public history | সব পুরোনো core refs থাকে | থাকে | **Final clean-history cutover; old repo quarantined/retired** |
| Maintenance verdict | বহু lane ও drift | passive copy/history leak/race | **সেরা long-term fit: কম transport code ও স্বাভাবিক contributor UX; production parity gate বাধ্যতামূলক** |

### 3.1 কেন v2-এর বদলে fixed rolling-branch model?

| সম্ভাব্য protocol | Verdict |
|---|---|
| **v2 Private shadow-PR bridge:** original Public PR খোলা রেখে Private-এ land → export → original close | Merge ordering কঠোর, কিন্তু অতিরিক্ত state/attribution machinery, `STALE_HEAD` ও contributor UX জটিল—**v2.1-এ বাতিল** |
| **Raw two-way branch push/auto-merge** | দেখতে সহজ, কিন্তু Private commit objects/history Public-এ যেতে পারে এবং dual-`main` last-writer-wins হতে পারে—**নিষিদ্ধ** |
| **v2.1 fixed branches + projected tree diff + auto PR + production parity gate** | Existing engine reuse, স্থায়ী একই PR, normal Public Merged badge, disjoint 3-way convergence—**chosen** |

Fixed branch এখানে **transport/PR head মাত্র**, দ্বিতীয় SSOT নয়। Branch-এর SHA বা commit ancestry দুই repo-র মধ্যে মেলানোর চেষ্টা করা হবে না; মেলানো হবে normalized `S`, `K` ও composed root tree।

---

## 4. Target ownership architecture

### 4.1 Physical layout

Transition-এ existing `public-mirror/` reuse করুন; stability-এর পরে owner-approved `apps/studio-public/` rename হবে। Knowledge কখনো Studio folder-এর ভেতরে রাখা হবে না।

```text
supremeai/  (PRIVATE — full engineering SSOT)
├── core/                              # existing business/AI/RAG/billing/authz/tools
├── gateway/                           # existing canonical client API + ownership enforcement
├── infrastructure/
│   ├── edge-gateway/                # existing Private Worker runtime/policies
│   └── ci-ephemeral/                # proposed scale-set broker, signed images, VM/network policy; replaces persistent ci-runner
├── api-schemas/                       # existing public + internal schema SSOT
│   └── gateway.openapi.yaml           # allowlisted public client wire source
├── vscode/                            # existing Private ops IDE: Tower/runway/kill-switch
├── apps/
│   ├── ops-desktop/                   # proposed Private owner-admin desktop surface
│   └── studio-public/                 # future rename target — NEVER concurrent with public-mirror/
├── knowledge-inbox/
│   └── public/                        # READ-ONLY QUARANTINE MIRROR of Public knowledge-share/
├── scripts/ops/                       # serialized rolling sync + composed parity/deploy-gate tooling
└── public-mirror/                     # TRANSITION NAME: canonical 4-client source tree
    ├── src/                           # shared React UI + thin API clients; Web/EXE/APK
    ├── src-tauri/                     # thin Windows + Android native shell only
    ├── packages/
    │   ├── vscode-extension/          # Public user coding/chat VSIX only
    │   └── contracts/                 # generated public-safe DTOs/display catalogs
    ├── functions/                     # minimal stateless Pages relay/header adapters
    ├── public/ assets/ locales/ e2e/  # UX + client tests
    ├── scripts/                       # client build/version/contract/release checks only
    ├── package*.json Cargo/Gradle/VSIX configs
    └── .github/workflows/             # slim 3-pipeline CI; preview + parity-gated production; no Core secrets
```

**Public root-এর composition:**

```text
supremeai-public/
├── [exact projection of Private public-mirror/**]      # Lane S: two-way, PR-only
└── knowledge-share/                                    # Lane K: ONE-WAY into Private
    └── *.json                                          # exact projection of knowledge-inbox/public/
```

### 4.2 Import ও module boundary

- `public-mirror/**` standalone Public repo root হিসেবে build হয়; parent `../../core`, `gateway`, `infrastructure`, Private `vscode` বা Private `api-schemas` runtime import করতে পারবে না।
- Public-safe shared wire types `api-schemas/**` → `public-mirror/{src/generated,packages/contracts,packages/vscode-extension/src/contracts}/**`-এ generate হবে। Hand-maintained contract twins নয়।
- Private `apps/ops-desktop/` বা `vscode/` public UI/packages consume করতে পারে, Public tree Private ops code consume করতে পারে না।
- `knowledge-inbox/public/**` machine-written quarantine mirror; human agent, runtime recall বা reviewer সরাসরি সেখানে edit করবে না। Processing receipts ও immutable candidate rows এর বাইরে থাকবে।
- দুই synced tree-তেই nested `.git`, gitlink/submodule ও symlink `0` (বর্তমানেও `0`)। ভবিষ্যতের exception-এ আলাদা ADR ও traversal-safe proof লাগবে।
- Sync job `GIT_LFS_SKIP_SMUDGE=1`-এ pointer parity দেখবে; build job আলাদা `git lfs pull` করবে। Release binaries LFS/Git tree-এ যাবে না।

### 4.3 Client-এ কী থাকবে, কী থাকবে না

| Client | Public-এ allowed thin responsibility | Private-এ সরাতে হবে / enforce করতে হবে |
|---|---|---|
| **Web** | React UI, theme/i18n/a11y, forms/optimistic UX, typed API/SSE client, PWA shell, thin Pages relay | Session/token signing, entitlement, wallet, provider/model policy, RAG/agent execution, admin control, SQL/RLS |
| **Windows EXE** | একই shared UI; window/tray, OAuth deep link, reviewed OS vault adapter, signed updater client, user-initiated local preview | `admin.rs` owner control, internal Core endpoints, authoritative chat/routing/proxy policy, privileged tunnel control |
| **Android APK** | একই shared UI/Tauri mobile shell, platform UI/deep links, signed package/update UX | EXE-এর সব server-side authority + mobile Keystore/release signing secrets |
| **Public VSIX** | Chat/ask-selection, inline completion client, local diff preview/apply, user preferences sync, `SecretStorage` auth | `towerUrl`, `mcp_bridge`, federation health/runway, task dispatch to engineering control plane, autonomy `emergencyStop`, authoritative routing/limits |

**Client-side checks UX ও defense-in-depth; কখনো authority নয়।** যেকোনো modified APK/EXE/VSIX/browser DevTools client-ও Gateway/Core-এর same authz, tenant, quota ও billing enforcement pass করতে হবে।

### 4.4 Design code ছাড়া unavoidable Public files — explicit justification

| Public artifact | কেন দরকার | Boundary |
|---|---|---|
| Root `package*.json`, TS/Vite/Vitest/Playwright/ESLint configs, `version.json` | চার target-এর shared UI, lockfile, typecheck ও reproducible build | Express/Hono business server, eval ও private ops scripts বাদ; name `@supremeai/public-clients` |
| `src-tauri/Cargo.*`, `tauri.conf.json`, capabilities, Gradle wrapper/config, generated ACL schemas | EXE/APK compile, least-privilege Tauri IPC ও Android build | Owner-admin commands/capabilities, internal origins, signing private keys ও binaries নয় |
| `packages/vscode-extension/{package*.json,tsconfig.json,media,.vscodeignore}` | VSIX compile/package ও Marketplace metadata | Privileged Tower commands ও plaintext token setting নয় |
| `public/_headers`, SPA/PWA manifests, CSP/updater public keys | Hosting, browser/native security ও update verification | Private keys, wildcard internal proxy বা unnecessary remote script execution নয় |
| Generated DTOs / allowlisted `packages/contracts/**` | চার client-এর wire type/schema drift শূন্য করা | `api-schemas/**` থেকে generated; executable routing/authz/billing/conflict authority নয় |
| Thin `functions/**` | Browser same-origin relay/header boundary | Fixed upstream allowlist, bounded stateless forwarding; authz/provider/DB/durable state নয় |
| Existing 3-pipeline `.github/workflows/**` + client scripts | Public PR verification, Pages deploy ও signed Releases | Private Core/DB/sync App key নয়; release signing secrets শুধু protected `release` Environment-এ |
| Public docs/LICENSE/sanitized `.env.example` | Build/contribute/security reporting/legal use | Internal runbook, service IDs, cluster topology, incident detail বা credentials নয় |
| `knowledge-share/*.json` | Rule 14-এর public agent learning input | শুধু Lane K data; executable code/runtime truth নয়; 64 KB cap + hygiene/schema gate |

**বর্তমান 8টি `packages/contracts/` blanket-approved নয়:**

- `themes.json` থাকতে পারে; `inbox-adapter.ts` ও `webhook-ingest.schema.json` pure transport হলে generated contract হবে।
- `models.json`-এর display copy থাকবে, tier/routing/enablement authority Private; `roles.json`-এর UI prompts/badges থাকবে, `systemInstruction`/`suggestedModel` Private।
- `sync-protocol.json`-এর UI timing/envelope metadata থাকতে পারে, authoritative conflict resolution Private; `studio-runtime-spec.json` থেকে internal Render/service IDs ও provider quota/control metadata বাদ যাবে।
- `ci-parity-twins.json` generated-source verification দিয়ে replace/retire হবে। VSIX-এর চার copied JSON একই generator-এর output হবে, manual twin নয়।

---

## 5. সম্পূর্ণ 1,397-file disposition (mutually exclusive)

“Mixed” row-তে path দেখে delete নয়; import/consumer যাচাই করে Private `config/ci/public-client-disposition.json`-এ owner ও target phase লেখা হবে।

| বর্তমান Public bucket | Files | v2.1 target |
|---|---:|---|
| `src/components/` | 310 | **Keep** shared client UI; privileged admin screens Private ops app বা server-driven safe summary |
| `src/assets/`, `src/hooks/`, `src/locales/`, `public/`, `index.html`, `src/{App.tsx,main.tsx,index.css,vite-env.d.ts}` | 57 | **Keep** all-client UX surface |
| `src/services/` | 83 | **Thin typed Gateway clients**; business/provider/auth/billing decisions Core-এ |
| `src/stores/` | 32 | **UI/draft state only**; authoritative wallet/authz/durable state Private |
| `src/utils/`, `src/shared/`, `src/config/`, `src/constants/`, `src/data/` | 210 | **Mixed audit**; pure client helpers থাকবে, routing/security/execution/backend policy Private |
| `src/adapters/`, `src/bridge/`, `src/sync/`, `src/types/`, `src/contracts*`, `src/generated/`, `src/test/` | 21 | **Thin/generated/test portions only** |
| `server.ts`, `src/server/`, `src/api/` | 185 | **Move/retire** into existing Core/Gateway/Private Edge; duplicate Node runtime delete |
| `functions/` | 91 | **Minimal Pages relay/header only**; বাকি Private Edge/Gateway |
| `supabase/` | 21 | **Private single migration owner**; Public-এ generated types/approved checksum only |
| `src/evals/` | 22 | **Private** quality/eval harness |
| `src-tauri/` | 95 | **Keep EXE/APK thin shell**; owner admin/control logic Private `apps/ops-desktop/`; tunnel split review |
| `packages/vscode-extension/` | 33 | **Keep Public VSIX thin coding client**; Tower/runway/kill-switch existing Private `vscode/` |
| `packages/contracts/` | 8 | §4.4 অনুযায়ী **keep / split / move / generated replace** |
| `knowledge-share/` | 100 | **Studio tree-এর বাইরে**; Public root-এ থাকবে এবং **Lane K one-way** → `knowledge-inbox/public/` |
| `scripts/` | 56 | Client build/version/test/release checks **Keep**; server/ops/private sync/knowledge staging scripts **Private** |
| `examples/` | 7 | Public-safe client SDK examples **Keep**, না হলে Private docs/SDK repo |
| `docs/` + root `*.md` | 14 + 8 | Public 4-client build/contribute/security docs **Keep**; internal Core/ops docs **Private** |
| `.github/` | 12 | Slim 4-client 3-pipeline, CODEOWNERS/security **Keep**; issue workflow separate plan পর্যন্ত frozen; `.patches`/old mirror jobs **Retire** |
| `.patches/` | 3 | **Retire/delete after queue drain** |
| `e2e/` | 4 | **Keep** client/mock E2E; authenticated staging multi-hop Private root-এ |
| Remaining root/hooks/config/deploy (`LICENSE`, dotfiles, manifests, `config/`, `deploy/`, metadata) | 25 | §4.4 allowlist অনুযায়ী **split**; internal admin redirect/private Python tooling **Move** |
| **মোট Public root** | **1,397** | **S = 1,297 Studio files (two-way) + K = 100 packet files (one-way)** |

---

## 6. Sync protocols — fixed rolling branches, normalized tree diff ও parity-gated production

### 6.1 Chosen landing policy: উভয় repo-তেই protected PR, কোনো direct `main` write নয়

**v2.1 semantics:** `public-mirror/**` team-এর routine engineering SSOT; একই সঙ্গে Public contributor-রা Public repo-তেই স্বাভাবিক PR খুলবেন এবং Public checks/CODEOWNERS pass করলে সেই PR Public `main`-এ **Merged** হবে। Merge-এর পরে immutable merged `main` SHA থেকে Private inbound rolling PR তৈরি হবে। Private-এও সব change protected PR দিয়েই আসবে—bot বা human কেউ direct `main` push করবে না।

```text
PRIVATE-ORIGINATED CHANGE:
Private human PR (Core + schemas + public-mirror/** as needed)
   → Private protected checks / merge queue → Private main
   → normalized 3-way Studio tree diff
   → update PUBLIC branch mirror/private-to-public
   → open/reuse PUBLIC auto-sync PR → Public protected gates → Public main

PUBLIC-ORIGINATED CHANGE:
Public human PR
   → Public boundary/client checks + CODEOWNERS → Public main (normal Merged PR)
   → normalized 3-way Studio tree diff at merged PUBLIC_MAIN_SHA
   → update PRIVATE branch mirror/public-to-private
   → open/reuse PRIVATE auto-sync PR + attribution receipt
   → Private quarantine/contract/client gates → Private main
   → composed tree parity returns; reverse export is a tree-equal no-op
```

**v2 থেকে যা সরানো হলো:** Private shadow-PR landing train, original Public PR “close as landed” machinery, contributor head-এর `STALE_HEAD` state, এবং original PR close করার আগে export-attainment proof। Public PR নিজেই merged source record; Private rolling PR-এর receipt merged Public SHA(s), source PR(s), tree ID ও `Co-authored-by` trailers ধরে রাখবে।

**যা বাদ যায়নি:** PR-only branch protection, disjoint S/K ownership, 3-way sync base, untrusted-code quarantine, boundary/secret scans, backend attestation, N-1 wire compatibility এবং production parity gate।

### 6.2 Fixed branch contract, history isolation ও credentials

| Lane / direction | Destination repo-এর fixed bot branch | PR target | একমাত্র writable projection |
|---|---|---|---|
| **S outbound:** Private → Public | Public: `mirror/private-to-public` | Public `main` | Public root-এর Studio allowlist `S`; `knowledge-share/**` untouched |
| **S inbound:** Public → Private | Private: `mirror/public-to-private` | Private `main` | Private `public-mirror/**` মাত্র |
| **K inbound:** Public → Private | Private: `mirror/public-knowledge-to-private` | Private `main` | Private `knowledge-inbox/public/**` মাত্র; কখনো reverse নয় |

প্রথম দুই branch বর্তমান `public_mirror_sync.py:112`-এই আছে। তৃতীটি disjoint Lane K-এর জন্য আলাদা রাখা হবে, যাতে packet PR কখনো Studio app PR-এর সঙ্গে মিশে build/deploy policy না বদলায়। অর্থাৎ **bidirectional Studio protocol-এর দুই fixed branch; one-way Knowledge-এর নিজস্ব একটি fixed branch**।

- তিনটিই **bot-owned rolling PR head**: Repository Rulesets-এ শুধু dedicated GitHub App write পাবে; human push, branch deletion ও fixed-branch hand-edit নিষিদ্ধ। এদের PR-এ configured human/CODEOWNERS review চলবে; প্রতিটি head update-এ required checks নতুন করে চলবে এবং stale approvals dismiss হবে।
- প্রতিটি **net-delta** run branch-টিকে **সেই repo-র latest `origin/main`** থেকে rebuild করে একটি deterministic squashed delta commit দেবে, তারপর open PR reuse করবে বা `main` base-এ নতুন PR খুলবে। এতে আগের merged sync commits PR diff-এ জমা থাকবে না; tree-equal run কোনো empty commit/PR তৈরি করবে না।
- বর্তমান bare `git push -f` (`public_mirror_sync.py:322`) বাদ যাবে। প্রথম branch creation normal push; পরবর্তী update হবে serialized lock + পূর্বে পড়া remote OID দিয়ে explicit `--force-with-lease=refs/heads/<branch>:<expected-oid>`। OID mismatch মানে unexpected writer/race—job fail-closed থামবে, আবার blind force করবে না।
- **Raw cross-repo branch fetch/push নিষিদ্ধ।** Public clone-এ Private remote থাকবে না। Outbound export শুধু scanned/allowlisted `S` blobs ও modes দিয়ে Public Git tree তৈরি করবে; Public commit-এর parent অবশ্যই Public `main` SHA হবে—কখনো Private commit নয়। Private SHA শুধু text provenance receipt-এ থাকবে, Git parent হিসেবে নয়।
- Existing Public `commit_and_pr(..., pathspec=".")` পুরো working tree stage করার pattern retain করা যাবে না। Tree API অথবা exact Studio root allowlist দিয়ে commit তৈরি করতে হবে এবং Public base-এর `K` tree অপরিবর্তিত রাখতে হবে।
- Rule 8 মেনে নতুন চতুর্থ pipeline নয়: existing Private Main CI/CD-এর **একটি orchestrator** Lane S (উভয় দিক) ও Lane K চালাবে; locks `studio-public-sync` ও `public-knowledge-inbound`, উভয়ে `cancel-in-progress: false`। Production parity/release job-এর আলাদা deploy lock থাকবে।
- Public workflows শুধু Public checks, isolated preview এবং parity-attested deploy/release চালাবে। Public-এ cross-repo PAT/App private key থাকবে না; দুই repo-তে installed fine-grained App-এর signed webhook বা Private poller trigger দেবে।
- Dedicated App-এর scope: প্রয়োজনীয় repo-তে least-privilege `contents`, `pull_requests`, `checks`, `metadata` এবং Public-এ gated `deployments` write; `.github/**` sync-এর workflow-file update capability আলাদা audit/test। Admin, Ruleset/Environment bypass বা secret-read নয়।
- Legacy issue-sync credential আলাদা issue ADR পর্যন্ত আলাদা; `notify-private-main-push` code-dispatch সরানোর পরে তার privilege বাড়ানো নয়, scope কমানোর backlog থাকবে।

### 6.3 Trigger ও normalized 3-way tree-diff algorithm

**Triggers:**

1. Private `main` merge-এ `public-mirror/**` বা তার generated public contract input বদলালে Lane S evaluation;
2. Public `main` merge-এ Studio allowlist (`Public root − knowledge-share/**`) বদলালে Lane S evaluation;
3. Public `main` merge-এ `knowledge-share/**` বদলালে শুধু Lane K evaluation;
4. fixed sync branch-এর bot push আবার trigger করবে না; tree equality primary loop guard এবং `SKIP_TAG` defense-in-depth;
5. Missed webhook/closed stale PR ধরতে nightly full-tree reconcile ও authenticated manual `workflow_dispatch`—সবসময় `--require-base`।

**Raw `git diff privateBranch publicBranch` করা যাবে না**, কারণ দুই branch-এর root layout ও ancestry আলাদা। বরং প্রতিবার pinned source/destination `main` SHAs ও durable last-acknowledged sync base পড়ে normalized Git tree/blob/mode comparison হবে:

```text
S_private = tree(PRIVATE_MAIN_SHA:public-mirror)
S_public  = Studio projection(tree(PUBLIC_MAIN_SHA^{tree}))
K_public  = tree(PUBLIC_MAIN_SHA:knowledge-share)
K_private = tree(PRIVATE_MAIN_SHA:knowledge-inbox/public)

For each normalized Studio path p (or Knowledge path for Lane K):
  source-only change since acknowledged base  → copy/update/delete in destination rolling PR
  destination-only change since base          → preserve here; opposite rolling PR carries it
  both changed to identical blob + mode       → already converged; no-op
  both changed differently / delete-vs-edit   → HELD + CONFLICT_BLOCKED; never choose a winner
```

- Comparison-এ exact relative path, Git blob ID/bytes, executable mode (`100644`/`100755`) এবং LFS pointer identity অন্তর্ভুক্ত; mtime বা commit count নয়। Symlink/gitlink/submodule/binary release artifact fail-closedভাবে reject হবে।
- `MIRROR_SCOPE` পুরোনো partial patterns থেকে বাড়িয়ে সম্পূর্ণ approved Studio tree `S` হবে; technical ignore দিয়ে unowned Public source লুকানো যাবে না। কেবল documented generated/build outputs Git-এর বাইরে থাকবে।
- SHAs আলাদা হলেও projected trees সমান হলে `no-op`। Open rolling PR-এ নতুন merged source changes coalesce হবে; branch সবসময় একই, এবং open PR থাকলে নতুন PR নয়। Opposite merge/revert-এর কারণে open PR-এর net diff `0` হলে bot empty commit না করে সেটি tree-equal/superseded receipt দিয়ে close করবে, fixed branch delete করবে না। PR body/receipt-এ source SHA/range, base SHAs, touched/deleted/held counts, expected tree IDs ও source PR/authors থাকবে।
- Sync-base checkpoint শুধু expected destination PR merge verify করার পরে advance হবে—branch push বা PR open দেখে নয়। Opposite disjoint PRs in-flight থাকলে **per-path acknowledged base** আলাদা থাকতে পারে; held/conflicted path-এর base silently advance হবে না। সব path converge হলে Steady-state `IN_SYNC` pair `(PRIVATE_MAIN_SHA, PUBLIC_MAIN_SHA, composed_tree)` durable receipt হবে।

### 6.4 Outbound Lane S — Private `main` → Public rolling PR

1. Private PR-এ Core/Gateway/schemas/clients যাচাই ও merge হলে orchestrator `PRIVATE_MAIN_SHA:public-mirror` নিয়ে উপরের 3-way plan চালায়।
2. শুধু source-side Studio delta Public fixed branch-এ বসে; Public base-এর `knowledge-share/**` এবং opposite-direction-only edits অপরিবর্তিত থাকে। একই Public auto-sync PR open/update হয়।
3. Backend/public contract বদলালে PR `WAITING_FOR_BACKEND`: Private Gateway/Edge/Core release attestation, expected contract version, N-1 compatibility ও staging health pass না হলে merge নয়। পুরোনো Public production client N-1 backend-এ কাজ করতে থাকে।
4. Public affected-target CI, boundary/secret/canary scan, native/VSIX CODEOWNERS এবং expected-next-root receipt pass হলেই protected PR/queue merge হয়।
5. PR merge-এর পরে Pages **preview** ও client test artifacts চলতে পারে; production §6.7-এর gate ছাড়া নয়। Installer/VSIX binaries শুধু versioned release train-এ তৈরি হয়—প্রতিটি CSS sync-এ signed release নয়।
6. Public-এ আগে থেকেই একই blobs এসে থাকলে reverse/echo work tree-equal `no-op`।

### 6.5 Inbound Lane S — merged Public `main` → Private rolling PR

1. Public contributor PR Public branch protection, thin-client boundary, affected client tests ও CODEOWNERS pass করে স্বাভাবিকভাবে merge হয়। Orchestrator এবার moving contributor head নয়, **immutable merged `PUBLIC_MAIN_SHA`** পিন করে।
2. একাধিক Public merge দ্রুত এলে একই `mirror/public-to-private` PR-এ cumulative, non-conflicting Studio delta coalesce হয়; receipt সব source SHAs/PRs ও remaining authors তালিকাভুক্ত করে।
3. Public code Private same-repo branch-এ এলেও untrusted থাকে: `permissions: contents: read`, `id-token: none`, empty secrets, isolated runner/cache/network egress। Public fork/sync commit কখনো Private trusted context পায় না।
4. Parent/private import, generated hand-edit, secret, Core business logic, binary artifact, privileged native command বা unapproved workflow change থাকলে Private PR fail-honest check পায়। Public check পাস করাকে Private approval ধরা হবে না।
5. Human review-এর পরেই protected Environment থেকে ephemeral **staging-only** credentials দিয়ে multi-hop contract tests; production/Private repo secrets নয়।
6. Private PR merge হলে opposing pending delta না থাকলে composed parity পুনরুদ্ধার হয়; Public-এ ফিরতি export `no-op`। Original Public PR merged অবস্থায়ই থাকে—bot সেটি close/reopen করে না।
7. Public PR preview-তেও production signing/DB/Core secret নিষিদ্ধ। কেউ ভুল করে ক্ষতিকর code Public `main`-এ merge করলে production পুরোনো known-good pair-এ থাকে এবং §9.2-এর Public revert/incident flow চলে।

### 6.6 Composed tree parity — একমাত্র Public root invariant

Knowledge আলাদা folder হওয়ায় `private:public-mirror == public-root` সম্পূর্ণ সত্য নয়। Pinned merged-main pair-এর সঠিক invariant:

```text
S = git tree of  PRIVATE_SHA:public-mirror
K = git tree of  PRIVATE_SHA:knowledge-inbox/public
P = git tree of  PUBLIC_SHA^{tree}

assert S has NO top-level "knowledge-share" entry
E = git mktree(all root entries of S + ["040000 tree K\tknowledge-share"])
assert E == P
```

`scripts/ops/check_public_composed_parity.py` এই deterministic assembly করবে—কোনো metadata file synced tree-তে রাখবে না। Empty K হলে Git empty-directory semantics অনুযায়ী `knowledge-share` entry omit হবে, যদি Public-এও সেটি অনুপস্থিত থাকে। এটি missing/extra/changed/mode-changed Studio file, unowned Public root file, Knowledge drift এবং S/K overlap ধরবে।

**PR gate বনাম production gate আলাদা:**

- S outbound PR-এ Studio projection expected `S` এবং Public base-এর `K` byte-identical হতে হবে;
- S inbound PR-এ Private `public-mirror` expected projected Studio tree এবং Private `K` অপরিবর্তিত থাকতে হবে;
- K PR-এ `K` expected tree এবং Studio paths অপরিবর্তিত থাকতে হবে;
- একটি lane-এর linked PR pending থাকলে অন্য lane-কে deadlock করা যাবে না: PR নিজের `E_next`/scoped expected tree যাচাই করবে, আর সব linked PR merge-এর পরেই merged-main `E == P` আশা করা হবে;
- Public-ahead বা Private-ahead অবস্থায় source PR merge করা **allowed**, কিন্তু new production promotion **blocked**। এটিই v2 shadow-PR bridge ছাড়া convergence সম্ভব করে।

Per-lane sync states: `IN_SYNC`, `EXPORT_PENDING`, `IMPORT_PENDING`, `WAITING_FOR_BACKEND`, `CONFLICT_BLOCKED`, `PAUSED`, `UNKNOWN`; collector-এর আলাদা data state `MUTATION_HELD` থাকতে পারে। `EXPORT_PENDING` ও `IMPORT_PENDING` disjoint edits-এর জন্য একই সঙ্গে সত্য হতে পারে। Linked PR + expected tree থাকলে সাময়িক difference incident নয়; **Unknown/held কখনো green নয়**। Nightly reconcile merged-main pair-কে steady-state receipt-এর সঙ্গে মেলাবে।

### 6.7 Production deploy ও release parity gate — v2.1-এর বাধ্যতামূলক safety rail

> **Git sync optimistic; production deployment conservative।** `main`-এ merge সম্পন্ন হওয়া মানেই production-ready নয়।

`READY_FOR_PRODUCTION(PRIVATE_SHA, PUBLIC_SHA)` শুধু তখনই true, যখন:

1. দুই pinned merged-main SHA-তে `compose(S,K) == P` এবং উভয় lane `IN_SYNC`—কোনো unprocessed diff, held path, conflict বা unknown state নেই;
2. Public candidate-এর প্রয়োজনীয় Private Gateway/Edge/Core release attestation, contract version ও staging multi-hop health আছে;
3. Affected four-client checks, boundary/secret/artifact scans ও required CODEOWNERS সব এই exact Public SHA-তে green;
4. Release হলে APK/EXE/updater/VSIX signing, SBOM, checksums ও provenance gates green।

**Enforcement:**

- Cloudflare Pages direct Git integration-এর **automatic production deployment on `main` push বন্ধ** করতে হবে; preview deployment থাকতে পারে। Production শুধু existing Main CI/CD-এর gated deploy hook/workflow pinned `(PRIVATE_SHA, PUBLIC_SHA, root_tree)` দিয়ে তৈরি করবে।
- Version tag, signed EXE/APK/VSIX release publish এবং `latest-release.json`/`latest-desktop.json` switch-ও একই parity-attested pair থেকে হবে। Arbitrary Public `main` head থেকে production release tag/manifest publish নিষিদ্ধ।
- Deploy lock-এর ভেতরে Private orchestrator আবার দুই `main` head ও tree IDs পড়বে। Authorization-এর আগে head বদলে গেলে পুরোনো receipt দিয়ে deploy নয়: নতুন pinned pair-এ checks/parity re-run, অথবা বর্তমান known-good production অপরিবর্তিত রাখা। Authorization-এর পরে workflow moving `main` নয়, verified immutable pair-ই deploy করবে; একই Environment-এর concurrency lock newer deploy-কে serialize করবে।
- **Cross-repo receipt বিনিময়, Private credential ছাড়া:** Private orchestrator dedicated App দিয়ে exact `PUBLIC_SHA`-তে একটি single-use GitHub Deployment ও `public-composed-parity` check তৈরি করবে; payload-এ `PRIVATE_SHA`, `S/K/P/E` tree IDs, backend release, issue/expiry time ও nonce থাকবে। Public production workflow শুধু Public GitHub metadata পড়ে expected App ID, deployment ID/creator, exact head/root tree, fresh unused nonce এবং protected Environment/workflow binding verify করবে। শুধু matching check-name বা user-supplied `workflow_dispatch` input গ্রহণ করা যাবে না।
- Public-ahead, Private-ahead, `WAITING_FOR_BACKEND`, `CONFLICT_BLOCKED` বা unreconciled K drift-এ production আগের known-good release-এ থাকে। K mirror parity অপেক্ষা করতে পারে, কিন্তু Knowledge candidate-এর reviewer promotion app deploy-এর prerequisite নয়; K-only merge নিজে app build/deploy trigger করে না।
- Nightly smoke প্রমাণ করবে যে manually triggered production job-ও parity bypass করতে পারে না; break-glass deploy owner-approved separate incident policy ছাড়া সম্ভব নয়।

### 6.8 Lane K — Public Knowledge → Private one-way quarantine

**Mapping:** `supremeai-public:knowledge-share/**` → `supremeai:knowledge-inbox/public/**`। কোনো reverse mapping, Private edit export বা Private-triggered Public deletion নেই।

1. Agent/contributor Public-এ flat `knowledge-share/<slug>.json` PR খোলে; Public JSON schema + hygiene gate pass করে PR স্বাভাবিকভাবে merge হয়। Knowledge-only merge Web/native build বা deploy trigger করবে না।
2. Merged Public SHA-তে K tree diff হলে orchestrator Private fixed branch `mirror/public-knowledge-to-private` থেকে `knowledge-inbox/public/**` update-এর rolling PR open/update করে; Private CI validation চালায়, auto-stage বা auto-promote করে না।
3. Private PR merge-এর পরে owner-চালিত command:

   ```bash
   python3 scripts/ci/collect_public_knowledge.py \
     --repo Supremeai-bd/supremeai-public \
     --from-dir knowledge-inbox/public --stage
   ```

4. Valid packet canonical `record_sha256` দিয়ে dedupe হয়ে কেবল `ai_decision_candidates.pending_verification`-এ যায়; authorized reviewer-ই promote করেন। Packet-এর instruction/runtime recall-কে instruction বলে ধরা নিষিদ্ধ—এটি untrusted candidate data।
5. Private mirror read-only। Local edit দেখা দিলে parity red; correction Public PR → Lane K দিয়েই আসবে। Public file delete হলে expected-delete receipt সহ mirror delete হতে পারে, কিন্তু ইতিমধ্যে staged immutable candidate/audit row মোছে না।

**বর্তমান collector-এর দুইটি gap cutover blocker:**

- **50-file starvation:** `collect_from_github()` ও `collect_from_dir()` উভয়ই sorted files-এ `[:MAX_FILES_PER_RUN]` (`50`) করে। বর্তমান 100 files-এ প্রথম 50 stage হওয়ার পরে একই first-50 বারবার বেছে নিলে বাকি 50 কখনো পৌঁছাতে নাও পারে। Persistent cursor অথবা dedupe-এর **আগে সব discovered SHAs বের করে তারপরে unprocessed cap** প্রয়োগ করুন; run summary `COMPLETE` বনাম `PARTIAL(backlog=N)` সৎভাবে দেখাবে।
- **Size-check asymmetry:** বর্তমান 100 packets-এর সর্বোচ্চ size **7,703 bytes** হলেও GitHub path 64 KB cap enforce করে এবং `collect_from_dir()` সরাসরি `read_text()` করে। Lane K sync guard এবং local collector—দুই স্তরেই একই 64 KB, UTF-8, flat `.json`, file-count ও symlink/executable rejection test যোগ করুন।

**Mutation rule:** ইতিমধ্যে staged path-এর blob বদলালে default `MUTATION_HELD`; silently দ্বিতীয় competing candidate তৈরি নয়। Correction-এ versioned packet/explicit supersession ও reviewer decision লাগবে। বর্তমান source-এর `MAX_FILE_BYTES`, hygiene guard, canonical SHA ও fail-closed dedupe reuse হবে।

### 6.9 Race, rolling update, conflict ও deletion

- Existing `--require-base`, 3-way base, content equality, LFS pointer ও mass-delete protections রাখুন। Scope redesign-এর আগে pull-এর filtered-source বনাম unfiltered-destination delete/retention regression test বাধ্যতামূলক।
- Lane S-এর উভয় দিক একই non-cancelling `studio-public-sync` lock-এ evaluate হবে। দুই repo-র opposite-direction rolling PR একই সময়ে খোলা থাকলে প্রতিটি শুধু নিজের source-side delta বহন করবে; কোনোটিই অন্য দিকের unmerged destination-only edit revert করবে না। একটি PR merge হলে অপর rolling PR latest destination `main` থেকে lease-protected rebuild ও expected-tree re-check পাবে।
- Active merge queue-তে থাকা rolling PR-এর head force-update করা যাবে না; orchestrator queue outcome অপেক্ষা করে পরবর্তী delta নেবে। Open PR update হলে stale review dismiss ও নতুন head-এর সব required check বাধ্যতামূলক।
- **Default `batch_hours=0`:** প্রতিটি net merged-main tree diff-এই একই fixed branch-এর rolling PR স্বয়ংক্রিয়ভাবে open/update হবে; serialized job একই সময়ের changes coalesce করবে। Measured Rank-1 queue overload হলে existing 6-hour deferral কেবল optional throughput throttle হিসেবে চালু করা যাবে—detection/receipt নয়, শুধু নতুন idle PR-এর opening delay; correctness/parity এর ওপর নির্ভর করে না এবং security/bugfix ও nightly sweep throttle skip করে।
- কোনো `held-path`/`no-base`/same-file conflict থাকলে সংশ্লিষ্ট sync PR `CONFLICT_BLOCKED`, `sync-conflict` label ও exact paths পায় এবং merge/production দুটোই block হয়। Bot last-writer-wins, “theirs/ours” বা auto-generated semantic resolution করবে না।
- Human resolution **fixed sync branch hand-edit করে নয়**: preferredভাবে Private `public-mirror/**`-এ একটি reviewed resolution PR উভয় divergent source SHA ও intended final blob/tree উল্লেখ করে merge হবে। Merge-এর পরে verified resolution receipt শুধু তালিকাভুক্ত conflicted paths-এর acknowledged base final tree-তে সেট করবে; receipt ছাড়া 3-way guard আগের HELD state-ই রাখবে। তারপর normal outbound PR Public-কে converge করবে। Emergency Public break-glass fix হলে Public revert/resolution PR → pause/lease rebuild → Private inbound reconciliation PR ও একই explicit-resolution receipt; parity recover-এর আগে production/export resume নয়।
- Studio ও Knowledge path sets disjoint; একটি lane কখনো অন্য lane-এর file delete/copy করবে না। Partial app+store বা shared UI+native contract production publish নিষিদ্ধ।
- >50% deletion-এর জন্য standing `--allow-mass-delete` নয়; প্রতিটি extraction/history migration wave-এ expected paths + count + owner approval receipt।

---

## 7. Governance, CI, build ও release পরিকল্পনা

### 7.1 AGENTS ও mirror-registry updates

একই owner-approved ADR-এ নিচের rules lock-step বদলাবে:

1. **Rule 10:** `.patches` transport বাদ; `public-mirror/**` হবে canonical Public-safe Web/Android/Windows/VSIX client tree। Public human PR Public gates পেরিয়ে স্বাভাবিকভাবে Public `main`-এ merge হবে; merged tree পরে `mirror/public-to-private` rolling PR-এ Private verification পাবে। কোনো core/private import/secret/internal control policy Public folder-এ নয়।
2. **Rule 8 (3-Pipeline Law):** PR Gate, Train Gate, Main CI/CD—এই তিনটি থাকবে। Fixed-branch sync, CIIntent/planner ও composed-parity production gate Main CI/CD-এর reusable serialized jobs; আলাদা workflow sprawl বা চতুর্থ pipeline নয়। Phase 2-এর scale-set broker runner capacity/control primitive, নতুন product pipeline বা merge authority নয়।
3. **Rule 9 (size policy flexible):** 100k থাকবে semantic/agent-authored PR-এর default। নতুন `mechanical-mirror` class-এ deterministic generator/importer, pinned source SHA, expected file/byte counts ও tree ID, zero hand-edit এবং full CI/secret proof থাকলে owner-configured snapshot size cap প্রযোজ্য। Initial receipt: **S 1,297 files / 16,256,534 bytes; K 100 files / 252,344 bytes**। এটি semantic PR-কে unlimited করে না।
4. **Rule 12 + 16:** Existing Core/Gateway/schema capability reuse; দ্বিতীয় defensive business implementation বা স্থায়ী legacy flag নয়। Deploy-এর জন্য time-boxed Private N-1 wire compatibility থাকতে পারে; vertical cutover-এ Public legacy hard-delete।
5. **Rule 14:** Public packet path `knowledge-share/*.json` থাকবে, কিন্তু Private consumption এখন `knowledge-inbox/public/**` mirror → `collect_from_dir` → `pending_verification` → reviewer promotion। GitHub API polling transport বাদ যাবে।
6. **Private root বনাম scoped AGENTS:** Private root monorepo policy; `public-mirror/AGENTS.md` Public 4-client contributor policy—whole-file manual twins নয়।
7. **Registry/tripwires:** W9 tests ADR-linked নতুন contract-এ update; দুই mapping (`studio_clients: bidirectional-fixed-branch-pr`, `public_knowledge: pull-only-fixed-branch-pr`) + তিনটি exact branch name + composed parity + `production_gate: composed-parity-and-backend-attestation`। Blanket mirror secret/test exemption বাদ; generated/build outputs-ই একমাত্র scoped ignore।
8. **Branch/deploy Rulesets:** দুই `main` direct-push-free; তিন fixed sync branch শুধু App-writable; rolling head update-এ stale approval dismiss ও fresh checks; Public human PR allowed; Cloudflare production Environment শুধু parity-attested workflow/deploy hook গ্রহণ করবে।

### 7.2 `.patches` ও Issue mirror-এর সীমা

**Studio `.patches`:** cutover-এর আগে pending `dedup-shared-modules.patch` ও open patch/mirror PR land/close/supersede; Phase 4-এ write triggers off; Phase 7-এ scripts/config hard-delete। অন্য কোনো consumer আছে কি না inventory করে শুধু Studio coupling সরানো হবে।

**Issue mirror:** Owner-এর নির্দেশনায় আলাদা plan। এখন:

- issue/label/comment sync semantics, IDs, reconciliation ও credentials এই ADR-এ redesign করা হবে না;
- শুধু `cross-repo-issue-sync.yml`-এর `notify-private-main-push` job-এর **code-mirror dispatch coupling** নতুন orchestrator-এ সরবে; issue events নিজের existing path-এ চলবে;
- fresh-repository history cutover repo ID বদলাতে পারে বলে **Phase 8-এর আগে issue-mirror migration/compatibility plan বাধ্যতামূলক**।

### 7.3 Path-scoped 3-pipeline CI matrix

| Changed paths | PR Gate (দ্রুত) | Train / Main / Release-এ বাড়তি gate |
|---|---|---|
| Shared `src/**`, UI config | Boundary, lint/strict TS, unit, Web build, mock Playwright | Real SW offline/update smoke; Tauri WebView `build:app`; affected Android/Windows compile |
| `src-tauri/**` | Cargo fmt/check/clippy/tests, IPC capability/boundary scan | Windows NSIS/MSI compile + Android unsigned/debug APK; release-এ signed EXE/APK + native smoke |
| `packages/vscode-extension/**` | VSIX strict compile, unit, `.vsix` package, SecretStorage/permissions tests | VS Code integration smoke; release-এ checksum/provenance ও optional protected Marketplace publish |
| `functions/**`, `api-schemas/**`, generated contracts | Relay allowlist + regeneration diff `0` + affected client compile | Private staging Browser/Tauri/VSIX → Edge → Gateway → Core multi-hop; backend attestation |
| Core/Gateway/Edge + clients একই PR | সংশ্লিষ্ট backend authz/tenant/RLS + সব affected client lanes | `WAITING_FOR_BACKEND` → Public rolling PR → composed parity + attestation → preview/production verification |
| `knowledge-share/**` only | Flat JSON/schema/64 KB/hygiene/duplicate/mutation guard | Lane K Private PR + collector dry-run/backlog check; **সব app build/deploy skip** |
| Workflows/sync/signing/release config | Schema/permissions/pinning/CODEOWNERS owner review; bot-only branches ও no-cross-repo-parent test | Lease-mismatch refusal, Private-object isolation, Cloudflare direct-production-off ও protected `release` Environment dry-run; untrusted PR-এ secret নয় |

Private ও Public YAML-এ verification logic নকল না করে `public-mirror/scripts/verify-clients.*` একই entrypoint ব্যবহার করবে; Private wrapper `working-directory: public-mirror` সেট করবে। Phase 1 candidate folder ও isolated dry-run checkout-এ `npm ci --ignore-scripts` এবং explicit Private hook config ব্যবহার করতে হবে, যাতে Public `postinstall` Private root `core.hooksPath` না বদলায়।

**Runner binding (Phase 2):** Private side-এর সব engineering/client-contract verification T1/T2/T3 one-job self-hosted Linux pools-এ চলে; Public side T0 Public-hosted runners-এ। Public-origin `mirror/public-to-private` PR same-repo branch হলেও সবসময় **T2 untrusted**। Private production/signing T5 আলাদা trusted host বা budgeted hosted release runner-এ; Public product signing Public protected release path-এ, কখনো shared Kiri worker-এ নয়।

### 7.4 Four-target build, signing ও deploy contract

| Target | Build/deploy source | Release/rollback requirement |
|---|---|---|
| **Web** | যেকোনো protected Public `main` PR → isolated Pages preview; parity-attested pair → gated production | Backend attestation; CSP/bundle scan; known-good Pages deployment redeploy; Private Gateway N-1 compatibility |
| **Android APK** | Parity-attested Public SHA + protected version tag / release train | Existing stable keystore + v1/v2/v3 sign/verify; protected Environment; monotonic `versionCode`—downgrade install নয়, backend N-1 বা roll-forward fix |
| **Windows EXE/MSI** | একই parity-attested `dist` + Windows runner + release train | Authenticode certificate + Tauri updater signing key/artifacts; current `createUpdaterArtifacts:false` gap close না হলে updater off; rollback সাধারণত signed roll-forward |
| **Public VSIX** | Parity-attested extension lockfile → compile/test/package → release train | SecretStorage-only auth; SHA-256/provenance; optional Marketplace protected token; previous compatible VSIX re-release/roll-forward |

**সব target-এর common release rules:**

- প্রতিটি production deploy/release receipt-এ একই pinned `(PRIVATE_SHA, PUBLIC_SHA, composed_root_tree)` থাকবে; §6.7-এর `READY_FOR_PRODUCTION` false হলে source build/test চললেও production promote, signing publish বা update-manifest switch নয়।
- `.apk/.exe/.msi/.vsix` tracked tree-এ নয়; ephemeral CI artifacts → checksums → SBOM → GitHub build provenance attestation → draft Release।
- সব required targets pass ও version/contract parity না হলে draft publish বা `latest-release.json`/`latest-desktop.json` switch নয়—atomic release pointer update।
- Android keystore, Windows Authenticode/updater keys, VSIX Marketplace token ও Cloudflare credential protected `release` Environment-এ; fork/PR-এ unavailable। এগুলো Public product release credentials, Private Core/DB/sync credentials নয়।
- Cloudflare Pages direct Git integration preview-only থাকবে; `main` push-এর automatic production deployment ও ungated release-tag publish cutover-এর আগেই বন্ধ/gated করতে হবে।
- Windows certificate procurement/rotation lead time Phase 0 থেকে শুরু করুন।
- Artifact-এর ভেতরেও scan: built JS source/bundle, unpacked VSIX এবং APK/EXE strings/config-এ secret, internal service IDs ও private topology allowed নয়।

---

## 8. Phased migration — reversible order

Rough single-team envelope: architecture + 4-client extraction/stabilization **~9–14 সপ্তাহ**, clean-history cutover ও issue coordination **আরও ~1–3 সপ্তাহ**; মোট **~10–17 সপ্তাহ**। v2.1 transport ও v2.2 Phase 2-এর platform track বেশিরভাগ Phase 1/3-এর সঙ্গে parallel চলে বলে conservative envelope অপরিবর্তিত; একই engineer-কে runner + governance/security rehearsal সম্পূর্ণ serial করতে হলে implementation start-এর আগে schedule re-baseline করতে হবে, scope/gate কমানো যাবে না। Signing certificate, GitHub plan/security entitlement ও separate issue-plan lead time schedule বদলাতে পারে; file-level sizing-ই final baseline।

### Phase 0 — Locked decisions, safety ও separate-plan charter (2–3 কর্মদিবস)

1. 6টি মৌলিক সিদ্ধান্ত + v2.1 fixed rolling-branch/production-gate refinement + v2.2 Private-Core/ephemeral-CI refinement-এর ADR approve করুন; exact তিন branch name ও Rule 9 mechanical class সহ §7.1 governance draft প্রস্তুত করুন।
2. Public `8e9a8ad3` ও তখনকার latest Private main, Cloudflare/Gateway/Edge/Core releases, signing-key fingerprints ও update-channel state রেকর্ড করুন।
3. Open Public/Private mirror ও `.patches` PR-এর `land / close / supersede` inventory; external contributors, Rulesets, GitHub Apps, Pages ও Release Environments audit।
4. **এখনই** full-history secret scan করে live/exposed credentials rotate করুন—ভবিষ্যতের history purge-কে secret rotation-এর বিকল্প ভাববেন না।
5. আলাদা **Issue Mirror ADR charter** খুলুন: repo-ID preservation/migration, IDs/comments/labels, credentials, cutover freeze ও rollback। Phase 8-এর ওপর নির্ভর করবে।
6. Windows signing/updater gap-এর owner ও certificate procurement শুরু করুন।
7. Cloudflare Pages preview/production integration, release-tag triggers ও update-manifest publishers map করুন; direct `main` production deploy থাকলে disable/gate plan ও last-known-good rollback owner নির্ধারণ করুন।
8. Phase 2-এর জন্য current GitHub plan/entitlements, Code Security/Secret Protection Path A বনাম compensated Path B, Kiri hardware/benchmark, secondary disposable capacity ও monthly `B_infra` TCO cap-এর owners ঠিক করুন; 7-day CI telemetry ও 1,500-SLE circuit charter approve করুন।

**Exit:** ADR + fixed branch/deploy owners + rollback IDs + issue-plan owner প্রস্তুত; patch queue drain plan, production-gate cutover checklist ও secret rotation backlog, CI/billing/security/platform owners ও runner-TCO envelope জানা।

### Phase 1 — দুটি disjoint canonical trees তৈরি, কোনো outbound cutover নয় (4–6 কর্মদিবস)

1. Existing sync engine extend করে pinned Public SHA থেকে:
   - `public-mirror/`-এ missing **1,124 Studio files** যোগ করে **S = 1,297 files** করুন; existing 173 unchanged;
   - নতুন `knowledge-inbox/public/`-এ **K = 100 files / 252,344 bytes** আনুন।
2. Rule 9-এর mechanical import receipt-এ expected file/byte counts, modes, LFS pointers ও দুই source tree IDs লিখুন; `.git`, `dist`, `node_modules`, native outputs বা release binaries নয়।
3. Candidate folder-এ `MIGRATION_CANDIDATE` status CI metadata-তে রাখুন, synced file-এ নয়। Private `working-directory` থেকে Web, Tauri compile, Android baseline, VSIX test/package ও contracts চালান।
4. Private `config/ci/public-client-disposition.json` ও initial boundary exceptions (owner/slice/expiry) তৈরি করুন—এগুলো Public-এ export হয় না।
5. প্রথম দিন থেকেই `composed(S,K) == Public root` gate এবং pull-filter/delete/retention tests চালান।

**Exit:** Private checkout-এই চার client-এর বর্তমান baseline reproducible; composed parity exact; Public-এ কোনো outbound write/delete হয়নি।

### Phase 2 — Private Core + truly ephemeral self-hosted CI ও `<2,000 SLE/month` cutover (2–4 সপ্তাহ build; দুই billing-cycle observation পরের phases-এর সঙ্গে overlap)

**কেন এই phase আগে:** Phase 1-এর পরে চার client-সহ canonical engineering checkout Private candidate-এ প্রস্তুত, কিন্তু বর্তমান `supremeai` বাস্তবে এখনো Public এবং তার historical CI demand included Private compute-এর চেয়ে কয়েকগুণ বড়। Runtime tuning শেষ না হওয়া পর্যন্ত অথবা persistent personal Kiri-কে ভরসা ধরে visibility বদলালে CI থামবে বা বড় bill আসবে। তাই folder protocol বাস্তবায়নের আগে compute, trust boundary ও Private plan/security parity close করতে হবে।

**Entry:** Phase 1 exit green; separate measured runbook [`2026-12-13-unified-pipeline-runtime-reduction-runbook.md`](./2026-12-13-unified-pipeline-runtime-reduction-runbook.md)-এর R0 security split ও settled baseline শুরু হয়েছে; owner-এর GitHub plan/security path ও infrastructure-TCO owner নির্ধারিত।

#### Phase 2.1 — Locked compute target ও measured demand

- **Current reality:** evidence cut `2026-12-13T02:23:10Z`-এ `supremeai` ও `supremeai-public` উভয়ই Public। `supremeai` তখন **Public-ই থাকবে** যতক্ষণ Phase 2.2–2.8-এর preflight pass না করছে। Private visibility পুরোনো Public clones/forks/caches প্রত্যাহার করে না এবং `supremeai-public`-এর mixed tree/history পরিষ্কার করে না; Phase 5–8 ও secret rotation তখনো বাধ্যতামূলক।
- **Frozen 24h completed-work reconstruction:** **1,537.0 raw actual hosted Linux min (`1,536.97`) → 3,105 projected Private standard-Linux-equivalent (SLE) min/day** (+5.6 self-hosted actual min)। Workflow-ভিত্তিক one-decimal rows যোগ করলে `1,536.9` দেখায়; non-Unified raw হলো `224.4000`, rounded-row sum `224.3`—এটি display rounding, আলাদা workload নয়। একই 30-day run-rate হলে **93,150 SLE/month ≈ $558.90 gross compute-equivalent**, Free `$12` included compute-এর পরে ~$546.90 overage—invoice/forecast নয়, historical sensitivity। Unified-ই **1,312.6 actual → 2,514 SLE**; non-unified **224.4 raw (224.3 rounded-row sum) → 591 SLE**।
- **Per-job rounding:** প্রতিটি hosted job attempt আলাদাভাবে whole minute-এ ceil হয়। Unified-এর 1,916 nonzero hosted attempts-এর 1,551টি ≤60s। Queue controller **44.5→188**, issue relay **5.4→89**, সব standalone warning-summary মিলে **57.5 actual→189 SLE/day**।
- **Post-#2231 short cohort (steady-state নয়):** 5.2375 ঘণ্টায় 86 runs / 107 attempts, 74 dispatch, 31 cancelled, 23 failure; full-battery success run elapsed p50/p90 **5.47m/5.98m** (n=11)। Same-PR/same-head 11 repeat records-এর **157 SLE** investigation upper bound; guaranteed saving নয়।
- **Capacity anchor:** **25.71 actual runner-hours/day** = 24h-এ 1.07 অথবা 8h active window-এ 3.21 average busy runners। Billing SLE capacity নয়; pool actual execution + burst queue দিয়ে size হবে।

```text
executed = started_at exists AND conclusion != skipped (unfinished jobs use reservations)
nominal_minutes = 0 if not executed; else max(1, ceil(observed_seconds / 60))
breaker_minutes = nominal_minutes + 1 if observed_seconds is an exact positive multiple of 60
SLE(job_attempt) = breaker_minutes × SKU_rate / $0.006
Linux slim $0.002 = 0.3333×; Linux x64 $0.006 = 1×; Linux ARM $0.005 = 0.8333×;
Windows $0.010 = 1.6667×; macOS $0.062 = 10.3333×; unknown/larger SKU = actual rate, fail-closed.
Public standard hosted jobs and self-hosted jobs consume $0 GitHub-hosted compute.
Executed job with a 0s API timestamp delta still reserves 1 minute; exact positive 60s/120s…
API deltas reserve +1 SKU minute in the hard circuit until billing reconciliation.
```

API timestamps second-resolution; frozen Unified-এর 10টি exact-minute boundary job-এর কারণে nominal `3,105 SLE/day`-এর precision envelope **3,095–3,115**, conservative circuit reconstruction **3,115 SLE**। Invoice-equivalence নয়। Included compute dollar-denominated এবং একই billing account-এর অন্য Private repositories/eligible cloud sandbox compute-এর সঙ্গে shared; artifacts/cache/custom images-এর storage আলাদা। Team/Enterprise-এর বেশি included compute থাকলেও **owner-এর internal ceiling <2,000 SLE/month অপরিবর্তিত**। `ubuntu-slim` কেবল unprivileged ≤15m microjob-এর জন্য; Docker-in-Docker/sudo/heavy CI নয়।

**TCO honesty:** “Self-hosted `$0`” মানে কেবল GitHub runner charge শূন্য। Phase 0/2 receipt-এ আলাদা `B_infra` অনুমোদন করুন:

```text
Monthly_TCO = GitHub plan + optional Code/Secret Security licenses
            + GitHub hosted/storage overage + secondary cloud VM/container cost
            + Kiri electricity + hardware amortization + log/cache/backup storage.
```

#### Phase 2.2 — Private governance ও security-feature parity gate (visibility blocker)

| Control | Free organization Private reality | Required Phase 2 resolution |
|---|---|---|
| Protected branch/Rulesets, required PR reviews, CODEOWNERS review | Public Free-এর এই controls Private Free-এ পাওয়া যায় না | **Free Private cutover নিষিদ্ধ**; real Private test repo-তে Team-equivalent বা higher entitlement API/UI দিয়ে প্রমাণ |
| Environments, environment secrets, deployment branch rules | Private Free-এ environments configure করা যায় না; Public→Private করলে existing protection/secrets ignored হয় | Eligible plan + migration rehearsal; `0 ignored protection rule` verify |
| Native Environment required reviewers/wait timer/admin-no-bypass/custom rules | Official plan matrix অনুযায়ী Free/Pro/Team-এ Public-only সীমাবদ্ধতা আছে | Native exact parity চাইলে eligible Enterprise; নইলে external non-bypassable-at-cloud deploy authorizer + residual-risk ADR |
| CodeQL/code scanning, CodeQL CLI ও SARIF alert upload | Private-এ GitHub Code Security license ছাড়া unavailable; self-hosting CodeQL license bypass নয় | **Path A** license অথবা **Path B** approved OSS gate + explicit CodeQL/security-UI gap acceptance; `osv-full upload-sarif:true` আগেই migrate/license |
| Secret scanning + push protection | Private-এ Secret Protection ছাড়া native coverage নেই | Path A Secret Protection অথবা Path B Gitleaks/master shield + server/org controls যেগুলো available + documented native gap |

**Separate subscription/license budget (2026-12-13 official list prices; tax/discount/AI Credits বাদ):** Team **$4/user/month**, Enterprise Cloud **$21/user/month**; add-on **Code Security $30/active licensed committer/month**, **Secret Protection $19/active licensed committer/month**। সুতরাং `U` seats ও একই `C` committers-এর জন্য Team + both add-ons = **`$4U + $49C`/month** (উদাহরণ `U=C=2`: **$106/month**), Actions/storage ও `B_infra` আলাদা। Active-committer 90-day unique-user rules প্রযোজ্য; purchase-এর আগে org pricing calculator/API receipt নিন। Sources: [GitHub pricing](https://github.com/pricing), [Security plans](https://github.com/security/plans), [GHAS billing](https://docs.github.com/en/billing/concepts/product-billing/github-advanced-security)। Path B-তে এই add-on দুটি না কিনলে owner-এর written OSS/non-parity residual-risk ADR বাধ্যতামূলক।

**Owner-এর দুটি বাস্তবায়নযোগ্য পথ:**

1. **Path A — native parity:** প্রয়োজনীয় Team/Enterprise governance + Code Security + Secret Protection; Private Environment required reviewers mandatory হলে সেই entitlement-সহ tier। Subscription ও active-committer licenses Actions compute budget থেকে আলাদা; compute target তবু <2,000 SLE।
2. **Path B — cost-contained compensated parity:** Private PR/Ruleset/CODEOWNERS/Environment basics-এর জন্য অন্তত Team-equivalent; external deployment approval/OIDC authorizer; pinned **Gitleaks + Semgrep + Bandit + Trivy + OSV + Zizmor + dependency/workflow guards** self-hosted blocking checks ও signed artifacts। এটি CodeQL semantic parity বা native GitHub push-protection/Security-tab-এর হুবহু বিকল্প নয়—written owner residual-risk acceptance ছাড়া চালু নয়। Exact parity প্রয়োজন হলে Path A।

কোনো পথ ready না হলে temporary Public hold; Core/AI source বা artifacts Public CI/client repo-তে পাঠিয়ে free hosted compute নেওয়া নিষিদ্ধ।

#### Phase 2.3 — Chosen runner topology: persistent broker, কোনো persistent worker নয়

**Single/small-team reference:** dedicated wiped Linux Kiri + official **GitHub Actions Runner Scale Set Client** + KVM-backed disposable microVM provider (implementation ADR-এ Firecracker/Cloud Hypervisor/Kata-class selection)। Kubernetes আগে থেকে চালু ও expertise থাকলে trusted container-safe jobs-এর জন্য **ARC Autoscaling Runner Sets** supported equivalent; untrusted PR-এর জন্য সাধারণ pod/container-কেই hard isolation boundary ধরা যাবে না।

```text
GitHub scale-set queue / signed metadata
              │
              ▼
Persistent tiny broker/listener (NOT a registered runner; repo allowlist + policy + budget)
   ├── T1/T2 PR job ──► fresh unprivileged microVM ──► 1 job ──► deregister + VM/disk/net destroy
   ├── T3 main job  ──► fresh trusted-test microVM ─► 1 job ──► destroy (no production secret)
   ├── T4 control   ──► fresh pinned-main VM + single-purpose App token ──► destroy
   └── T5 release   ──► SEPARATE trusted physical/on-demand host + OIDC authorizer
                            (interim: budgeted GitHub-hosted release runner, NEVER PR-capable Kiri)
Secondary disposable VM capacity ──► outage/overflow only ──► otherwise WAITING_FOR_RUNNER
                                                              └─ owner-only budgeted hosted break-glass
```

- JIT configuration অথবা `--ephemeral --disableupdate`; GitHub-এর one-job assignment + automatic deregistration, তারপর broker-এর guaranteed VM/disk destruction ও orphan-registration reconciler। শুধু `--ephemeral` লিখে পুরোনো container/host `_work` retain করা যাবে না।
- প্রতিটি VM immutable digest-pinned Ubuntu 24.04 image-এর copy-on-write disk; runner user unprivileged, **passwordless sudo `0`**। apt/tool changes image PR-এ। VM-এর নিজস্ব kernel-এর ভেতরে Docker/Testcontainers চলতে পারে; **host `/var/run/docker.sock` mount `0`**।
- Prewarmed VM থাকলে সেটি unregistered ও token-less; assignment-এর পরেই JIT credential। Idle scale-to-zero।
- Runner `_diag`, timings, security receipt destroy-এর আগে external redacted store-এ; #2235 log retention মুছলেও minimal billing/runtime ledger থাকবে।

#### Phase 2.4 — Trust lanes ও Public/Public-origin boundary

| Lane | Workload | Runner / token / permission | Hard boundary |
|---|---|---|---|
| **T0 Public** | `supremeai-public` Web/APK/EXE/VSIX, contracts, Knowledge PRs ও Public releases | শুধু GitHub-hosted Public runners / আলাদা Public product release trust | **Private self-hosted runner Public repo-তে attach `0`**; Core/AI workflow, artifact, cache বা Private App credential Public runner-এ `0` |
| **T1 Private same-repo PR** | Human/Dependabot/bot branch; branch location trust নয় | `ci-pr-isolated-v1`; one-job VM; `contents:read`, `id-token:none`, `persist-credentials:false` | Repo/org/Environment secrets `0`; write/merge/status authority `0`; mock/in-VM services only |
| **T2 Fork / Public-origin inbound** | Private fork PR এবং `mirror/public-to-private` PR | **Dedicated untrusted host/cloud microVM pool**; maintainer run approval; stricter egress/time/quota | T1 + shared writable main cache `0`, staging/prod network `0`; privileged `pull_request_target`/`workflow_run`-এ untrusted checkout `0` |
| **T3 Trusted Private `main`** | Protected merged `main`, schedule; manual কেবল exact `main` + owner | `ci-main-v1`; workflow pinned `main` SHA-তে; fresh VM | Staging OIDC কেবল approved reusable workflow/authorizer; production credential `0`; arbitrary manual branch T1/T2 হিসেবে treat |
| **T4 Control / sync / landing** | PR metadata, CIIntent, Lane S/K, required-check relay, verified merge | `ci-control-v1`; **শুধু pinned `main` scripts**; one-job VM; per-job single-purpose App token | PR code checkout/execute `0`; non-cancelling `studio-public-sync`, `public-knowledge-inbound`, landing/deploy locks; `secrets: inherit` বাদ |
| **T5 Deploy / signing / release** | `READY_FOR_PRODUCTION(PRIVATE_SHA,PUBLIC_SHA)` + backend/release attestations | **Separate trusted physical/on-demand release host**; short-lived OIDC | PR-capable host share `0`; single-use nonce, exact workflow/tree/SHA verification; dedicated host না আসা পর্যন্ত budgeted hosted T5 |

Broker `workflow_job` label বা webhook payload-কে একা বিশ্বাস করবে না: immutable `repository_id`, `repository_visibility=private`, event, workflow/workflow_sha, head/base, PR head repo, source receipt ও approval GitHub API দিয়ে revalidate করবে। Org runner group-এর repository allowlist **শুধু `Supremeai-bd/supremeai`**; Public installation `0`।

#### Phase 2.5 — Current PR-to-hosted routing-এর বাধ্যতামূলক refactor

বর্তমান `resolve_execution_tier.py`-এ unknown Render quota early return করে, Priority 2 dormant ও Priority 4 unreachable; PR-mode dispatch-এ `ALLOW_LOCAL_CI=false`, heavy tests hosted `render-heavy-gate-fallback`, এবং `verify-pr` string-level `github-ubuntu-render-backend` দাবি করে। Local PowerShell battery আলাদা; local failure পুরো `force_cloud` rerun করে।

একই coordinated PR series-এ:

1. Nominal four-tier selection বদলে typed `ExecutionPlan {lane, tested_sha, base_sha, workflow_sha, image_digest, trust_class, budget_class}` করুন; target `EPHEMERAL_PRIMARY → OPTIONAL_EPHEMERAL_SECONDARY → WAITING_FOR_RUNNER`। Routine job-এ automatic `ubuntu-latest` fallback নেই।
2. চারটি duplicate heavy pathকে একটি `_ci-verify-linux.yml`-এ একীভূত করুন; PR/main একই bash, lock, uv, coverage, budgeted pytest, annotations ও shard contract। `verify-pr` runner-name নয়, signed plan + সব required shard verdict + trust class verify করবে।
3. `RUNNER_LOST/VM_BOOT_FAILED/GITHUB_5XX` transient class-এ শুধু failed shard সর্বোচ্চ 1 retry; assertion/CodeQL/governance failure deterministic—cloud rerun `0`। Synchronous hosted `RENDER_WAIT=1` waiter বাদ; async signed callback বা self-hosted bounded poll।
4. `CIIntentKey=(repo_id,pr,head_sha,base_sha,workflow_sha,policy_version)` lease/idempotency সব wake/update/recovery writer-এ; 10–20s event coalescing, latest-head pre-dispatch check, monotonic generation যাতে পুরোনো run নতুনটিকে cancel না করে। #2235 হলো retention dedupe, এই execution dedupe নয়।
5. সম্পূর্ণ PR secret split করুন: `sync-deployment-config-check` offline PR বনাম pinned-main live `RENDER_API_KEY`; heavy lanes-এর `MCP_TOWER_AUTH_TOKEN` PR mock/in-VM বনাম T3 integration; governance gate-এর DB/Supabase URLs সরিয়ে offline/mock; `guardian-preflight` ও `ai-pr-review`-এর Infisical/service-role/LLM credentials pinned-main trusted services-এ; mirror/ops/CD-এর `secrets: inherit` ও App/PAT pools explicit T4/T5 identities-এ। PR tested revision-এর কোনো script live secret পাবে না।
6. Trusted planner/harness immutable `github.sha` ও broker-signed Plan JSON ব্যবহার করবে; PR-controlled CI harness/CodeQL config নিজে authority mint করতে পারবে না। CodeQL আলাদা `T1S/ci-pr-security-v1` one-job VM-এ শুধু `security-events:write` পাবে, pinned base config/query pack ও no arbitrary PR autobuild সহ।

Illustrative static self-hosted routing (hosted break-glass আলাদা owner-only workflow; fallback `runs-on` expression দিয়ে bypass নয়):

```yaml
permissions: { contents: read, id-token: none }
jobs:
  battery:
    runs-on:
      group: supremeai-private
      labels: [supremeai-ephemeral, ci-heavy-v1]
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 # current v5 pin
        with:
          ref: ${{ needs.plan.outputs.tested_sha }}
          persist-credentials: false
      - run: python scripts/ci/verify_plan_and_run.py --shard battery
```

#### Phase 2.6 — Isolation, OIDC, secrets ও cache contract

- **Host:** Kiri personal workstation নয়; allowlisted config backup-এর পরে wipe/dedicated Linux reinstall, Secure Boot/patched KVM, non-root broker, `/dev/kvm` কেবল broker group, personal SSH/browser/wallet/files `0`, UPS + auto power-on। পুরোনো runner registration revoke এবং পুরোনো host-এ আসা credentials rotate/review।
- **Network:** CI VLAN/namespace থেকে host LAN/NAS/router/personal host, cloud metadata `169.254.169.254`, link-local ও অন্যান্য workers deny; egress proxy-তে GitHub-required endpoints, pinned package registries ও explicit test endpoints। Private-IP redirect/DNS rebinding block। T2-এ default-deny narrowest allowlist।
- **Secrets:** Broker App private key TPM/OS secret store-এ, worker image/env-এ নয়। Test workers-এ existing 4-way App private-key pool/PAT, Render/MCP token, DB/Supabase service-role/URLs, Infisical export বা LLM provider keys `0`। T4-এ প্রতিটি job-এর জন্য একটি least-privilege single-purpose installation token; DB backup, sync, AI review, Guardian live probe, deploy, signing আলাদা identities। Recursive caller→reusable→step secret-flow guard + synthetic canary exfiltration test PR cutover-এর gate।
- **OIDC + authorizer:** Cloud role condition-এ immutable owner/repo IDs, private visibility, audience, environment, ref, `job_workflow_ref` এবং supported হলে `job_workflow_sha`/`runner_environment`। OIDC JWT composed parity বোঝে না; external authorizer দুই `main` heads, `S/K/P/E`, backend release, protected checks/reviews, exact workflow digest, unused nonce ও expiry re-read করার পরে ≤5–10m credential/signature দেয়। Public workflow-এর জন্য v2.1 single-use Deployment + `public-composed-parity` receipt অপরিবর্তিত।
- **Cache:** Untrusted PR main-এর writable cache পায় না। Read-only content-addressed wheel/npm/OCI mirror; key `(os,arch,image_digest,lock_sha,toolchain)`, per-job disposable writes। `_work`, `.git`, `.env`, token, credential বা cross-trust CodeQL DB cache `0`। Cache/artifact GB, hit rate ও storage bill আলাদা monitor।
- **Required checks ও reuse receipts:** Exact contexts `Tier 1: Cheap fatal syntax & workflow checks`, `PR Verification`, `PR Landing Decision` stable; dispatch bridge live head/generation recheck-এর পরেই post করে, absent/skipped ≠ pass। `verify-pr`, landing/failure/cancel/recovery/CD/summary `needs` ও `pr_recovery_gate.py` tests একই atomic update। Exact **`verified-tree-<tree>`** artifact prefix retain হলেও T4-only broker-signed payload + trusted landing run/conclusion + workflow/image/policy/head/base/tree/digest verify ছাড়া main skip নয়; invalid/missing ⇒ full CI। Job consolidation-এ 7 দিন dual-write, stale-review dismissal ও fresh checks; zero-gate window নয়।

#### Phase 2.7 — Pool sizing, autoscaling ও availability

**Initial general CI pool: 4 slots**, তারপর measured tuning:

- Hardware floor benchmark gate: **8 allocatable modern x86_64 cores/threads, 32 GB RAM, 250 GB NVMe, KVM**, host/controller reserve সহ; 4 × **2 vCPU / 7 GB RAM / 40 GB CoW scratch**। CodeQL/Playwright OOM হলে 8 GB/slot বা 3 heavy + 1 light; 12–16 cores/64 GB preferred। Actual Kiri `lscpu`, RAM, disk latency ও `/dev/kvm` আগে মাপুন।
- Historical 8h-active demand 25.71/32 = **~80% slot busy**; 24h spread হলে ~27%। Average p95 guarantee নয়। Initial global max 4; burst-এ 1 slot main/control reserve, PR max3 যতক্ষণ reserved slot idle <60s।
- Scale triggers: queued jobs + oldest queue age + lane priority; warm-image worker-ready p95 **≤45s**, optional unregistered prewarm-এ ≤25s; job queue p95 initial **≤90s**।
- 7 দিনে busy-hour utilization >70% **এবং** queue p95 >90s হলে secondary disposable VM/host সহ 6–8 slots; <25% এবং queue <30s হলে shrink। T2 untrusted pool আলাদা trust domain-এ থাকে; T5 এই 4-slot general pool-এর অংশ নয়।
- Secondary provider-এর জন্য hard monthly `B_infra` ও max-instance/TTL kill switch; idle cloud VM leak nightly reconciler। Render CI tier তখনই রাখা যাবে যখন authoritative quota + real isolated execution + signed receipt আছে; নইলে dormant code retire।
- Power/ISP/Kiri outage-এ queued checks honest `WAITING_FOR_RUNNER`; automated unlimited GitHub-hosted fallback নয়। Production/merge urgency হলে owner grant + incident + expiry + reservation সহ hosted break-glass। Windows/macOS Private CI self-hosted না হলে তাদের 1.6667×/10.3333× SLE budget-এ ধরতে হবে; Public four-client builds Public hosted-এ থাকে।

#### Phase 2.8 — Org-wide hosted budget telemetry ও automatic circuit breaker

**Monthly envelope (সব Private repositories ও eligible shared compute):**

| Bucket | SLE/month cap |
|---|---:|
| SupremeAI routine Private CI (target `0`; tiny hosted canary only) | **100** |
| Retained hosted T5 CD/release/signing until dedicated T5 host | **350** |
| Auxiliary Private lanes until self-hosted migration | **250** |
| Other Private repositories / eligible sandbox compute | **200** |
| Owner-approved break-glass reserve | **300** |
| **Planned operating envelope** | **≤1,200** |
| Unexpected buffer before breaker | **300** |
| **Hard admission circuit** | **1,500** |
| **Untouched reserve below 2,000** | **500 (25%)** |

1. **Leading ledger:** 5 মিনিট/webhook-এ প্রতিটি Private repo, প্রতিটি run attempt ও paginated job API (`attempts/{n}/jobs?filter=all`) থেকে unique `(repo_id,run_id,attempt,job_id)` SLE; rerun double-count নয়, old attempt drop নয়। Public/self-hosted `0`; unknown hosted SKU fail-closed। Executed `0s` job = 1m; exact positive 60s/120s… timestamp delta-এর জন্য reconciled billing না আসা পর্যন্ত +1 SKU minute conservative uncertainty reserve।
2. **Reservations:** hosted admission-এর আগে `timeout_minutes × SKU_factor` reserve; completion-এ actual release। Routine hosted `runs-on` queue-এ আগে থেকে রাখা যাবে না যাতে broker bypass হয়—শুধু separate budgeted break-glass workflow।
3. **Reconciliation:** 6-ঘণ্টা/daily enhanced billing usage API + monthly CSV; shared sandbox/other products reconcile। `/timing` নতুন SSOT নয়। Coverage-matched ledger বনাম billing drift >25 SLE/3% alert, >100 SLE হলে hosted admission fail-closed।
4. **Pace + thresholds:** planned pace ≈40 SLE/day (30d); `<800 GREEN`, `800 NOTICE`, `1,000 YELLOW` (advisory hosted off), `1,200 ORANGE` (required grant ≤25 SLE), `1,350 RED`, **`≥1,500 OPEN`**, telemetry >15m stale with uncertainty বা >100 drift-এও `OPEN`। Running state-mutating deploy mid-write cancel নয়; নতুন admission থামে। Recovery <1,350 for 30m + fresh reconciliation + incident receipt।
5. **Outer guard:** `hosted_runner_budget_guard.py` সব workflow/reusable caller-এ hosted labels/dynamic bypass/`secrets: inherit`/OIDC scope scan; allowlist-বহির্ভূত runtime hosted job দেখলে `RED` + alert। Billing-account spending limit/budget-stop where supported configure ও semantics verify করুন; internal breaker-এর বিকল্প নয়।
6. **Runtime reduction still required:** standalone summaries terminal steps-এ (~189 historical SLE/day mechanism), dynamic CodeQL language matrix before runner allocation, compatible Tier-1 consolidation, prebuilt signed images/uv/shallow fetch, main no-op path flags, queue consolidation এবং self-hosted 4-shard nightly full-suite (coverage/JUnit/ratchet exact union; target ≤15m)। Detailed ranges/assumptions companion runbook-এর §5; ranges additive নয়।

#### Phase 2.9 — Cutover order, outage drill, rollback ও exit

1. **P2.0 Measure & repair:** #2231/#2232-settled 7-day baseline; 10/10 main Mesh-parity failure root cause; Phase 2.5-এর সম্পূর্ণ PR secret split + exposure rotation review; #2220/#2235 coordination।
2. **P2.1 Entitlement rehearsal:** Disposable **Private test repository**-তে Path A/B, Rulesets/CODEOWNERS, Environments/authorizer, CodeQL/OSS/SARIF/secret gates, OIDC ও budget API verify; existing Public Environment rules Private-এ ignored হচ্ছে কি না test।
3. **P2.2 Preflight exposure lock:** Outbound export allowlist + Private-object canary; Public repo-তে Core-capable PAT/App key `0`; current legacy sync/webhooks কেবল Public-safe projection পায়। Full-history secret review/rotation—visibility flip rotation নয়।
4. **P2.3 Runner build:** Kiri revoke/wipe/reinstall, signed images, Scale Set Client/microVM বা approved ARC boundary, VLAN/egress, secondary VM, external logs। 500-job soak + 50 adversarial jobs + 20 forced VM-loss jobs; residue/orphan/cross-lane `0`।
5. **P2.4 Shadow/canary:** Non-authoritative shadow timing → trusted `main` 3 days → selected same-repo PR 3 days → Public-origin/fork adversarial canary → 100% engineering CI। পুরোনো persistent Kiri standby fallback নয়; deregister/decommission receipt।
6. **P2.5 Freeze & visibility flip:** Open PRs/forks, Apps/webhooks, GitHub/Cloudflare Pages, Render, Releases/updater URLs, artifacts/caches, backup/rollback IDs inventory; public-fork contributor traffic `supremeai-public`-এ redirect plan; last-known-good production/update manifests fixed ও reachable; short freeze; exact Private SHA-তে checks green; owner go/no-go-তে শুধু `supremeai` Private। `supremeai-public` Public থাকে।
7. **P2.6 Post-flip proof:** Same SHA-তে required checks fresh; T0–T5/T1S routing, disposable-repo Public-origin→T2 adversarial fixture, existing Public-safe export canary, production missing-parity refusal/authorizer, security scans, DB backup, log retention ও OIDC claims test। **Live fixed-branch Lane S/K ও normal Public PR→rolling-PR proof এই phase-এ দাবি নয়—Phase 3 dry-run ও Phase 4 canary-তে হবে।** 14-day heightened monitoring।
8. **P2.7 Long-term sign-off:** প্রতি month reconcile; **দুটি consecutive complete billing cycles <2,000 SLE**, target ≤1,500 এবং normal plan ≤1,200; zero unexplained breaker bypass। Temporary flags/old resolver tiers/Render waiters/PowerShell duplicate battery owner/expiry সহ পরবর্তী PR-এ hard-delete।

**Rollback / outage:** Workflow refactor atomic revert বা ≤14-day migration switch; previous signed image digest; runner compromise-এ runner group/App/OIDC revoke + host quarantine/wipe + secondary capacity; budget stale হলে `OPEN` রেখে ledger repair; deploy incident-এ known-good parity-attested redeploy। **Private Core-এর outage বা CI rollback হিসেবে `supremeai`-কে আবার Public করা নিষিদ্ধ।** Public history-cutover rollback-এর মতো exposure বাড়িয়ে rollback নয়; queue/fix-forward/bounded hosted break-glass ব্যবহার করুন।

**Exit (visibility gate):** Chosen Path A/B-এর সব governance/security checks real Private test repo-তে green; ≥99.5% routine engineering hosted attempts দূরীকৃত **এবং** automatic hosted fallback `0`; 4-slot p95 queue ≤90s ও full-battery wall p90 ≤6.8m initial gate; production secrets PR-capable host-এ `0`; 1,500-SLE breaker chaos test pass; Public runner-এ Private runner/Core `0`।  
**Exit (steady-state, later phases-এর সঙ্গে observe):** দুই complete billing cycles <2,000 SLE (target ≤1,500), full engineering CI self-hosted, 0 unexplained parity/security/budget drift।

### Phase 3 — Governance, boundary guard ও dry-run rolling lanes (5–8 কর্মদিবস)

**Dependency / overlap:** Phase 2-এর **visibility flip** এই phase শুরুর precondition; disposable-repo lane fixtures ও sync-code development আগে parallel চলতে পারে। Phase 2-এর দুই billing-cycle observation পরের phases-এর সঙ্গে চলতে পারে, কিন্তু §9.1 final steady-state sign-off observation শেষ না হওয়া পর্যন্ত সম্পূর্ণ হবে না।

1. §7.1 rules/registry/W9 tests আপডেট করুন এবং `MIRROR_SCOPE` পুরো Studio `S`-তে expand করুন। Live snapshots-এ উভয় দিকের sync **dry-run receipts** চালান; disposable test repos-এ real fixed-branch PR open/update/merge/lease rehearsal করুন। Phase 4 পর্যন্ত live পুরোনো lane ও existing Rule 10 edit policy অপরিবর্তিত।
2. Lane K-এর fixed branch one-way PR আগেই চালু করা যাবে, কারণ এটি quarantine data; local mirror থেকে collector **validate-only** চালাবে, credential staging owner-controlled থাকবে।
3. Collector-এর 50-file starvation ও local 64 KB asymmetry ঠিক করে isolated fake-staging harness-এ 100-packet fixture চালিয়ে cumulative `100 discovered = staged + already_staged + rejected + explicit_backlog` প্রমাণ করুন; production dry-run-এ DB write `0`, silent truncation `0`।
4. Boundary guard: parent/private import, secret/SQL/service-role/internal topology, privileged Tauri/VSIX registrations, plaintext token writes, generated edits, binary artifacts, symlinks/gitlinks ও workflow permission changes। Existing legacy catalogued report-only; নতুন exception `0`।
5. GitHub App/poller, bot-only branch Rulesets, destination-main-only parenting, `--force-with-lease` OID-mismatch refusal, merged-main source receipts, Phase 2-এর T2 quarantine runner/cache/network, CODEOWNERS ও composed parity dashboard চালু করুন। `.patches` queue drain করুন।
6. Cloudflare Pages preview-only ও gated production workflow dry-run করুন: Public-ahead, Private-ahead, K-pending, conflict ও missing-attestation fixtures-এ production refusal এবং tree-equal pair-এ pinned deploy প্রমাণ করুন।

**Exit:** 7 দিন dry-run composed parity; test repos-এ একই rolling PR reuse ও stale-review reset সফল; K-এর 100-packet dry-run সম্পূর্ণ ও idempotent; secret/private-import/history leak `0`; production-gate negative tests pass; সব legacy core/ops entry-এর removal slice নির্ধারিত।

### Phase 4 — Fixed-branch PR-only cutover ও 4-client canary (4–6 কর্মদিবস)

1. **Precondition: Phase 2 visibility gate green।** Short freeze-এ queues drain, final composed parity ও rollback verify করে `CANONICAL=PRIVATE`, `SYNC_MODEL=FIXED_ROLLING_PR_V2_1`, `PUBLIC_HUMAN_PR=ALLOWED` করুন। উভয় `main` protected human PR ও fixed-branch sync PR গ্রহণ করবে; কোনো direct push নয়।
2. প্রথম cutover PR-এ synced Rule 10, Public-side thin boundary wrapper ও `notify-private-main-push` code-dispatch separation export করুন; issue/comment semantics অপরিবর্তিত।
3. Low-risk canary: (ক) Private shared CSS/i18n → Public rolling PR; (খ) VSIX display copy; (গ) একটি real Public PR স্বাভাবিক **Merged** → Private rolling PR → parity → reverse `no-op`; (ঘ) parity-attested Pages production canary।
4. Adversarial fixtures: simultaneous disjoint `main` merges, concurrent same-file edits, rename+edit, lease OID mismatch, active-merge-queue head update refusal, cross-repo parent/Private-object canary, missed webhook + nightly recovery, symlink/gitlink/binary rejection, LFS pointer, extra Public root file, K/S overlap, fake-secret exfiltration, >50% delete manifest, Public-ahead/Private-ahead/K-pending production refusal, backend deploy failure, Pages failure এবং unsigned release refusal।
5. Studio `.patches` ও পুরোনো mirror/Rank-1 duplicate write triggers off করুন; Cloudflare-এর direct `main` production path বন্ধ থাকা verify করুন।

**Exit:** উভয় দিকেই শুধু fixed-branch/protected PR; original Public PR merged থাকে ও duplicate export হয় না; drift-এর সময় production known-good থাকে, parity-তে canary deploy হয়; conflict কখনো auto-merge নয়; 4-target affected builds pass; rollback drill সফল।

### Phase 5 — Vertical Core/authority extraction (প্রতি slice ~4–8 কর্মদিবস)

প্রতিটি slice:

1. Existing Private Gateway/Core capability reuse/extend + authz/tenant/limits tests;
2. `api-schemas/**` → সব affected clients-এর generated DTOs;
3. একই atomic Private PR-এ clients নতুন contract-এ switch এবং legacy Public implementation hard-delete—দ্বিতীয় business fallback নয়;
4. Private staging multi-hop + export dry-run → merge → backend attestation → Public rolling PR/Pages preview → composed parity gate → affected production/client smoke → observe;
5. Public deletion normal outbound rolling PR-এ আসবে; preview আগে চলতে পারলেও production §6.7 gate-এর অপেক্ষা করবে; এক release window পরে Private N-1 route/schema retire।

**Stable work-package IDs:** নিচের `4A–4G` পরিচিত migration slice IDs—Phase renumber-এর পরেও receipt/issue/test references না ভেঙে ইচ্ছাকৃতভাবে `4A–4G`ই থাকবে।

| Slice | Extraction / client impact |
|---|---|
| **4A. Build/type seams** | `dev:web` + client-only TS project; Tauri `beforeDevCommand` Vite-এ যায়; `ApiEnv`/voice types generated; backend-only shared helpers Private; Functions relay import guard; VSIX generated contracts এক source থেকে |
| **4B. Studio Knowledge/RAG product** | User Knowledge/RAG ownership, retrieval wiring ও tenant isolation—এটি Rule 14 AI packet `knowledge-share/` lane **নয়** |
| **4C. Wallet/checkout** | Plans, checkout, ledger/credits, pending semantics ও billing alerts সব client-এ এক Gateway truth |
| **4D. BYOK/provider/persona/routing** | Vault/probe, model/tier authority, `adaptiveRouteScorer`, persona system instructions; Web/Tauri/VSIX direct provider/routing paths বাদ |
| **4E. Identity/API keys/client secrets** | এক issuer/verifier/scopes; Tauri direct Supabase auth/data বাদ; VSIX SecretStorage-only, legacy global `apiKey` migrate+delete; OAuth redirect allowlists |
| **4F. Admin/ops/native split** | Web owner controls Private Admin; Tauri `admin_*` → Private `apps/ops-desktop/`; VSIX Tower/runway/dispatch/kill-switch → existing Private `vscode/`; tunnel consent/transport বনাম Private admission/credential policy split |
| **4G. Residual shared/runtime code** | Remaining cron/cooldown/sync conflict authority ও business utils/stores/services; sandboxed user-local preview থাকতে পারে, Private orchestration নয়; শেষে `server.ts` + `src/server/**` + `src/api/**` delete |

**Phase 5 final exit (stable slices 4A–4G):** 185-file Node/API duplicate `0`; non-thin Functions `0`; Public browser/native/VSIX graphs-এ authoritative core `0`; privileged IPC/commands Public manifests থেকে `0`।

### Phase 6 — Four-client hardening ও non-client cleanup (1–2 সপ্তাহ; Phase 5-এর শেষ অংশের সঙ্গে overlap সম্ভব)

1. `src/evals/**`, `supabase/**`, internal admin redirect, private ops/release tooling ও internal docs Private ownership-এ সরান; public-safe client examples/scripts retain করুন।
2. Tauri production CSP/capability least privilege, updater signing/artifacts, Windows Authenticode, Android release signing Environment, VSIX integration/SecretStorage tests সম্পূর্ণ করুন।
3. Parity-attested pinned pair থেকে Four-target SBOM/checksums/attestation এবং atomic release manifests staging-এ dry-run করুন; previous-version → new-version upgrade tests (Web SW, APK, EXE updater, VSIX) চালান।
4. Public root allowlist final করুন: S-এর 100% entries four-client approved, K-এর 100% flat valid packets; **0 active core exception**।

**Exit:** একটি real draft release চারটি target-এর signed/verified output দেয়; binaries Git-এ `0`; Public root-এ unowned file `0`।

### Phase 7 — Stabilization, dead-lane delete ও approved rename (1 সপ্তাহ)

1. 7 দিন sync lag, Public-ahead/Private-ahead duration, rolling-PR churn, lease conflict, blocked-production correctness ও release health observe করুন।
2. নিষ্ক্রিয় `.patches` code/config, পুরোনো mirror queues ও dead duplicate guards hard-delete করুন।
3. Owner-approved `public-mirror/` → `apps/studio-public/` একটি tiny mechanical PR-এ rename করুন; 21 documentation links, sync mapping, CODEOWNERS, CI working directories ও composed parity একসঙ্গে update করুন। Rename-এর সময় business code change নয়।
4. Quarterly rolling-export/inbound, 3-way conflict, lease-mismatch, Private-history canary, parity-deploy refusal, credential-revoke ও release rollback drill নির্ধারণ করুন।

**Exit:** দুই fixed branch-এর একটি Studio two-way PR lane + আলাদা fixed branch-এর একটি Knowledge one-way PR lane; অন্য code transport `0`; 0 unexplained parity drift; 0 ungated production promotion।

### Phase 8 — Clean-history Public cutover (1–3 সপ্তাহ planning + scheduled maintenance; Issue plan-এর পরে)

**Recommended default: fresh sanitized-history repository, existing Public name-এ final swap।** Private monorepo-তে পুরোনো engineering history নিরাপদ থাকবে; Public-এ audited genesis commit থেকে নতুন history শুরু হবে।

**কেন শুধু in-place path-filter নয়:**

- `src/services`, `src/utils`, `packages/contracts`, manifests বা workflows-এর পুরোনো version-এ core code থাকতে পারে—path retain করলে সেই blobs-ও retain হয়;
- open PR refs (`refs/pull/*`), cached diffs, tags, Actions artifacts ও forks সাধারণ branch force-push দিয়ে সম্পূর্ণ মুছে না;
- পুরোনো Releases/Pages deployments/VSIX packages-এ compiled client-core code থাকতে পারে।

**Runbook gates:**

1. Phase 5–7-এর `0 core exception` + source/build/artifact/history scans green; Issue Mirror ADR-এর repo-ID/issue-number migration বা compatibility solution ready।
2. Audited exact `(S,K)` snapshot থেকে clean genesis repo তৈরি; sanitized public docs/attribution রাখুন, internal migration notes নয়। Open human PRs original branches/attribution দিয়ে recreate—স্থায়ী `.patches` lane ফেরত নয়। পুরোনো bot branch history copy না করে genesis parity-এর পরে bot নিজে fixed branches recreate করবে।
3. `main` ও bot-only fixed-branch Rulesets, stale-review dismissal, CODEOWNERS, GitHub Apps, protected Environments, Pages preview/production separation, signing keys ও parity-gated release workflows migrate/verify করুন। Same Android/updater signing identities রাখুন যাতে installed clients update পায়।
4. শুধু sanitized current Releases ও update manifests recreate করুন; পুরোনো core-bearing Release assets, Pages previews/deployments, Marketplace/VSIX versions ও retained CI artifacts retire/delete/unpublish plan-এ অন্তর্ভুক্ত করুন।
5. Maintenance freeze → final parity → old repo private quarantine/rename → clean repo-কে `supremeai-public` নাম দিন → Pages/update URLs/issues/Apps smoke test। Retention period শেষে old repo/delete refs policy execute; প্রয়োজনে GitHub Support দিয়ে cached/PR refs purge।
6. Lane S/K App installation, তিন fixed branch ও sync-base receipts নতুন repo ID/genesis SHA-তে **explicit reseed** করুন—আগে composed tree equality ছাড়া `--allow-seed` বা base-less pull নয়। প্রথম post-reseed run অবশ্যই tree-equal `no-op` এবং production parity green প্রমাণ করবে।
7. Forks/clones/বাইরে download হওয়া copies প্রত্যাহার করা সম্ভব নয়—এই সীমা ADR-তে লিখুন; কোনো historical secret পাওয়া গেলে অবশ্যই rotate করতে হবে।

**Alternative (repo ID অপরিবর্তিত রাখা একান্ত বাধ্যতামূলক হলে):** in-place clean-genesis replacement + all branches/tags rewrite + open PR recreation + GitHub Support purge; এটি issue links ধরে রাখে, কিন্তু cached/fork/artifact residuals বেশি থাকায় residual-risk acceptance চাইবে।

**Exit:** Canonical Public repo-র reachable Git history, refs ও retained official artifacts-এ extracted core `0`; issue mirror ও four-target update channels healthy; sync reseeded এবং composed parity green।

---

## 9. Verification, observability ও rollback

### 9.1 Mandatory steady-state gates

| Gate | Pass condition |
|---|---|
| Composed parity | Current pinned merged-main pair-এ `mktree(S + knowledge-share→K) == PUBLIC_ROOT_TREE`; S/K overlap `0`; unowned root file `0`; linked merges শেষে উভয় lane `IN_SYNC` |
| Fixed-branch isolation | Exact 3 bot-only branches; direct `main` push `0`; destination-only commit parents `100%`; Public repo-তে Private objects/history canary `0`; bare force-push `0`; lease mismatch fail-closed |
| Production parity gate | Cloudflare direct `main` production off; Public-ahead/Private-ahead/K-pending/conflict/unknown/manual-bypass fixtures `100%` refused; pinned pair recheck ও stale-approval reset pass |
| Lane S boundary | Four-client allowlist 100%; parent/private import `0`; generated hand-edit `0`; symlink/gitlink/binary artifact `0` |
| Native/VSIX privilege | Public owner-admin IPC `0`; Tower/runway/kill-switch `0`; plaintext token settings `0`; capabilities/CSP/origins approved |
| Secret scan | Source + Git history (cutover-এ) + built JS + unpacked VSIX/APK/EXE config/strings: `0` unapproved findings |
| Contract parity | `api-schemas` → Web/Tauri/VSIX generated outputs diff `0`; Private N-1 compatibility tests green |
| Client quality | Web unit/build/Playwright + real SW smoke; Rust tests/clippy; Android/Windows build+smoke; VSIX compile/tests/package/integration |
| Staging multi-hop | Web + representative Tauri/VSIX → Pages/Edge → Gateway → Core authz/tenant/PII/billing/limits tests |
| Release assurance | APK signature verified; EXE Authenticode + updater signature verified; VSIX checksum; SBOM/provenance; atomic release manifests |
| Lane K safety | JSON/schema/UTF-8/64 KB/hygiene pass; 100-file no-starvation test; `pending_verification` only; auto-promote `0`; backlog honest |
| Private compute budget | Org-wide leading ledger + billing reconciliation; normal plan ≤1,200 SLE/month, hard admission circuit 1,500, untouched headroom 500; **দুই complete cycles <2,000 SLE**; automatic hosted fallback `0` |
| Ephemeral runner isolation | Registered persistent worker `0`; one job/JIT + automatic deregistration + verified VM/disk destruction; residue/orphan/cross-lane assignment `0`; Public repo runner attachment `0` |
| Trust/OIDC lane binding | T0–T5 fixtures `100%` correctly routed; PR/Public-origin `id-token`/secrets `0`; T5 separate trusted host বা budgeted hosted isolation; replayed nonce/wrong tree/workflow `100%` refused |
| Private feature parity | Real Private test repo-তে Rulesets/CODEOWNERS/Environments/authorizer ও Path A/B security gates green; ignored Environment rule `0`, silent CodeQL/SARIF/secret-scan degradation `0` |
| CI runtime SLO | Full-battery initial wall p50/p90 ≤5.8m/6.8m, queue p95 ≤90s; optimized full PR target p50/p90 ≤4.5m/5.8m; sharded nightly coverage/JUnit/ratchet union exact |
| Operational health | Per-lane lag, Public/Private-ahead age, rolling-PR update count, lease/queue failure, pending/conflict count, runner queue/image digest, hosted SLE pace/breaker state, last verified S/K/P trees, deploy parity receipt ও release failure alertable |
| Clean-history exit | Reachable public refs/official retained artifacts-এ forbidden paths/content `0`; old repo inaccessible/quarantined per retention plan |

### 9.2 Rollback

**Sync incident:**

1. সংশ্লিষ্ট lane `PAUSED`; scheduled lease-protected rolling updates pause এবং কোনো blind force push নয়। Unmerged bad sync PR close; merged হলে revert PR + composed parity re-run। Verified `main` ও durable base থেকে rolling branch rebuild করার পরেই resume।
2. Conflict §6.9-এর reviewed human resolution PR-এ reconcile; sync branch hand-edit, base-less pull বা `--overwrite` নয়।
3. Web last-known-good parity-attested Pages deployment redeploy 5–15 মিনিট target; installer/VSIX-এ backend N-1 রেখে previous compatible release pointer বা signed roll-forward।

**Public-origin bad merge:** Public `main`-এ ভুল/ক্ষতিকর human PR merge হলেও production আগের known-good pair-এ থাকে। Private inbound PR quarantine/close করুন; source বা public preview-এর জন্যও code বিপজ্জনক হলে অবিলম্বে Public **revert PR** merge করুন। Bot `main` rewrite করবে না; নতুন merged Public SHA থেকে inbound delta rebuild ও parity re-run হবে।

**Backend/extraction regression:** Private Gateway/Core stable release + N-1 contract; DB expand/backfill/contract, destructive drop অন্তত এক release window পরে। Public `main`-এ deleted business engine ফিরিয়ে আনা standing rollback নয়।

**Lane K bad packet:** staging/promotion pause, candidate row quarantine/reject (audit tombstone), Public correction/delete PR → one-way mirror update। Public-এ Private থেকে কোনো rollback push নয়। কোনো packet ভুলভাবে promoted হলে verified memory revoke + recall regression test।

**Runner/budget/Private-visibility incident:** Runner compromise-এ runner group + App + OIDC revoke, host quarantine/wipe, secondary disposable capacity; power/ISP outage-এ honest `WAITING_FOR_RUNNER`, তারপর secondary বা owner-approved budgeted break-glass—automatic hosted fallback বা persistent Kiri reattach নয়। Budget telemetry stale/drifted হলে circuit `OPEN` রেখে reconcile। Workflow/image regression-এ atomic revert/previous signed digest। **Private Core CI বা deploy outage rollback হিসেবে `supremeai`-কে আবার Public করা নিষিদ্ধ**; production known-good রেখে fix-forward করুন।

**History-cutover incident:** Freeze-এর আগে/সময় Pages ও App wiring পুরোনো stable deployment-এ ফেরানো যায়, কিন্তু **পুরোনো core-bearing public history পুনঃপ্রকাশ করে rollback নয়**। Clean repo রেখে sync/release wiring fix-forward; old repo retention শেষ না হওয়া পর্যন্ত private quarantine।

---

## 10. Trade-offs — কী সহজ হবে, কী থাকবে

### সহজ হবে

- Core + shared UI + EXE/APK/VSIX একই Private PR-এ maintain;
- `.patches`, manual contract twins ও দ্বিতীয় Node backend বাদ;
- Public contributors চারটি client-এর source ও release provenance দেখতে পারবেন এবং তাঁদের original PR স্বাভাবিক **Merged** badge পাবে—shadow PR বা “close as landed” নয়;
- Existing দুই rolling branch reuse করা যাবে; `STALE_HEAD`, cross-repo original-PR attribution bridge ও export-attainment state বাদ;
- Knowledge ingestion deterministic local folder + existing one-way fixed-branch safety pipeline পাবে;
- একটি composed-tree invariant দুই Public surfaces-এর সব file/mode/delete ধরবে;
- Final Public repo current tree **এবং** reachable canonical history দুই দিক থেকেই clean হবে।

### যে ব্যয় থাকবে

- Public `main` সাময়িকভাবে এগিয়ে থাকতে পারে—তাই 3-way conflict handling, bot-only branch Rulesets/leases এবং দুই repo-র merged-main receipts observe করতে হবে;
- Code sync ও production/release deploy ইচ্ছাকৃতভাবে আলাদা—Cloudflare direct production বন্ধ রেখে composed parity, backend attestation ও N-1 contracts enforce করতে হবে;
- ভুল Public merge source/preview-এ সাময়িকভাবে থাকলে দ্রুত Public revert PR লাগতে পারে; production isolation এই ব্যয়ের বিনিময়ে নিরাপত্তা দেয়;
- চার target-এর CI minute, signing keys/certificates, updater manifests ও upgrade tests maintain করতে হবে;
- Persistent Kiri-এর বদলে scale-set broker, signed VM images, KVM/network isolation, UPS/secondary disposable capacity ও external log/billing ledger operate করতে হবে; GitHub `$0` self-hosted compute মানে zero hardware/electricity/cloud TCO নয়;
- Private PR-only governance ও security parity-এর জন্য Team/Enterprise এবং optional Code/Secret Security subscription আলাদা হতে পারে; Path B নিলে external deploy authorizer ও OSS-scanner residual-risk ownership স্থায়ী থাকে;
- Public VSIX/Tauri থেকে ops features সরালে internal users-কে Private ops clients ব্যবহার করতে হবে;
- Clean-history cutover-এ issue/release/repo-ID migration এবং external fork limitations স্বীকার করতে হবে।

**Net:** Web-only করার চেয়ে চার thin client রাখা এই codebase-এর জন্য বেশি practical—existing shared UI ও unified releases নষ্ট হয় না। v2.1 transport-কে v2-এর চেয়ে ছোট ও contributor-friendly করে; জটিলতা কমে shadow PR ও duplicate business logic-এ, আর প্রয়োজনীয় discipline স্থানান্তরিত হয় 3-way convergence ও parity-gated multi-target release assurance-এ।

---

## 11. Locked scope ও আলাদা follow-up plans

এই ADR-এ owner-এর 6টি মৌলিক সিদ্ধান্ত locked: **4-client Public**, **PR-only**, **delayed folder rename**, **history-সহ purge**, **no `.patches` + separate issue plan + one-way K folder**, এবং **flexible Rule 9 mechanical class**। সঙ্গে locked: **v2.1 sync refinement** (দুই fixed Studio rolling branch + normalized 3-way tree diff + auto PR, normal Public merge, composed-parity production/release) এবং **v2.2 runtime/Private-Core refinement** (নতুন Phase 2, full engineering CI truly ephemeral self-hosted, trust-separated T0–T5 lanes, no automatic hosted fallback, org-wide 1,500-SLE circuit এবং long-term **<2,000 SLE/month**)। Raw branch-to-branch sync ও v2 shadow-PR bridge বাতিল।

Linked implementation documents:

1. **Runtime & Private CI Runbook (এই revision-এ যোগ হয়েছে):** [`2026-12-13-unified-pipeline-runtime-reduction-runbook.md`](./2026-12-13-unified-pipeline-runtime-reduction-runbook.md)—measured baseline, per-lever assumptions, YAML/refactor sequence, runner/budget tests ও staged rollback।
2. **Issue/Label/Comment Mirror Plan (এখনো আলাদা প্রয়োজন):** SSOT, direction, identity mapping, token/App scope, repo-ID strategy, history cutover ও rollback।
3. **Clean-History & Official-Artifact Cutover Runbook (এখনো আলাদা প্রয়োজন):** exact maintenance checklist, Support request, release/Pages/Marketplace retirement, signing continuity ও reseed receipts।
4. **Phase 2 Private Parity & Runner ADR receipts:** Path A বনাম Path B, actual org entitlement proof, Kiri/secondary hardware ও `B_infra`, hypervisor/ARC choice, OIDC authorizer threat model ও residual-risk sign-off।

Folder/sync architecture-এর owner decision সম্পূর্ণ; **Phase 2 visibility flip-এর আগে** GitHub plan/security path, deployment-approval parity, infrastructure TCO ও secondary-capacity decisions explicitly approve করতে হবে। Phase 0–4 implementation-এর আগে operational owners, bot-branch Rulesets, ephemeral runner/budget controls, Cloudflare production-gate cutover, calendar windows ও credentials/certificate readiness নিশ্চিত করতে হবে।

---

## 12. Whole-project audit-এর সঙ্গে সংযোগ

চূড়ান্ত audit-এর প্রকৃত finding IDs এই plan-এর প্রয়োজনীয়তা সমর্থন করে:

- **P2-07:** Public-Thin rule সত্ত্বেও multi-runtime business logic ও local/deployed drift—canonical thin clients + legacy Node hard-cut-এর সরাসরি ভিত্তি।
- **P1-03 + P1-01/P1-02:** Billing runtime divergence, broken UI-issued keys, false-success Edge utilities ও BYOK storage ত্রুটি—এক owner-এর durable authenticated lifecycle দরকার।
- **P1-06 + P1-07:** Studio Knowledge/RAG tenant isolation ও product wiring—কেবল file move নয়, ownership/retrieval fix আগে।
- **P1-04 + P1-08:** Synthetic admin telemetry ও unenforced agent limits/direct provider call—verifiable Private admin/cost/execution authority দরকার।
- **P1-05 + P2-06:** Gateway ephemeral SQLite ও migration ownership drift—durable store, এক Private migration owner ও restore tests প্রয়োজন।
- **P2-05 + P2-08:** Non-mocked multi-hop E2E ও real Service Worker/browser verification gaps—শুধু mirror parity যথেষ্ট নয়।
- **P1-09:** Red main/Render `update_failed` ও stale Core parity—`WAITING_FOR_BACKEND` attestation এবং drift-এর সময় production parity refusal বাধ্যতামূলক।
- **v2.2 measured CI extension:** Frozen 24h completed-work reconstruction **1,537.0 raw hosted actual (`1,536.97`; rounded-row sum `1,536.9`) → 3,105 projected Private SLE/day**, post-#2231 dispatch/cancel churn, persistent Kiri ও hosted-tier hardcoding—নতুন Phase 2-এর ephemeral pool, idempotent planner, budget breaker ও production trust separation-এর ভিত্তি।

পূর্ণ audit: `docs/audit/2026-12-12-whole-project-reality-security-audit.md`।

---

## 13. Final ownership contract

> **Private Core/Gateway owns truth and enforcement; `apps/studio-public/` (transitionally `public-mirror/`) owns all four thin clients; `knowledge-inbox/public/` is a read-only one-way candidate mirror. Studio sync uses only Public `mirror/private-to-public` and Private `mirror/public-to-private`; Knowledge uses only Private `mirror/public-knowledge-to-private`. Automation compares normalized 3-way trees, opens/updates protected PRs, never pushes either `main`, and never transfers Private commit ancestry to Public. Human Public PRs merge normally; production Pages, signed releases and update manifests promote only for a composed-parity-verified, backend-attested `(PRIVATE_SHA, PUBLIC_SHA)` pair. Private engineering CI runs on repository-restricted, one-job ephemeral self-hosted workers with T0–T5 isolation and an org-wide hard hosted-budget circuit; long-term GitHub-hosted Private usage stays below 2,000 SLE minutes/month, and no Private runner or Core/AI workload ever crosses onto Public runners.**

