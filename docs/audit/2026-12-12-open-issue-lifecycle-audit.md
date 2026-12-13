# Open-Issue Lifecycle Audit & Verified Closure Queue

**Session date:** 2026-12-12  
**Audit status:** analysis complete; **GitHub close permission blocked**  
**Repository scope:** `Supremeai-bd/supremeai` and `Supremeai-bd/supremeai-public`  
**Verified source snapshots:** Core `cdc7afdbd259ad0469901c59844b64b78d62f9f7`; Public `8e9a8ad3a0f071f03f289aaa50afef0ec08714df`

## 1. Executive result

- Inventoried **112 open issue records**: 55 Core + 57 Public (four open Core PRs excluded from the issue count).
- Deduplicated cross-repo mirrors into **57 canonical items**: 55 open pairs plus Public #953 and #836 whose Core peers are already closed.
- Read **667 comments** and **3,720 timeline events** across all 112 records (224/224 collection calls, zero errors), then checked merged PR intent, follow-up PRs, reopen history, acceptance text and current `main`.
- **9 mirrored pairs (18 issue records)** are verified complete and ready to close as `completed`.
- **Public #836 (1 issue record)** is a stale mirror of verified-recovered Core #1971 and is ready to close as `completed`.
- **4 accidental probe pairs (8 issue records)** have explicit author cleanup notes and are ready to close as `not_planned`; canonical #2255 / Public #995 stays open.
- **43 canonical items remain genuinely open** after the proposed cleanup: 42 mirrored pairs plus Public #953.

| Measure | Audit start | After authorized cleanup |
|---|---:|---:|
| Core open issues | 55 | 42 |
| Public open issues | 57 | 43 |
| Total open issue records | 112 | 85 |
| Canonical open work items | 57 | 43 |

## 2. Mutation blocker — no issue was closed

The first authorized close attempt on Core #2197 failed through both supported GitHub paths:

- `gh issue close 2197 ... --reason completed` → `Resource not accessible by integration`.
- REST `PATCH /repos/Supremeai-bd/supremeai/issues/2197` with `state=closed`, `state_reason=completed` → **HTTP 403**, `Resource not accessible by integration`.

Read-back confirmed **#2197 remains OPEN with 2 original comments**; the failed command posted no partial comment. No other close/comment mutation was attempted. The Arena GitHub connection must be reconnected/refreshed with **Issues: write** permission before executing this queue. Do not treat this report as proof that closures occurred.

## 3. Verification performed

- **Core focused suites:** 53/53 PASS (agent-execute contract, swarm-auth contract, public-mirror sync); 10/10 PASS (mirror/tool-name drift helpers); 39/39 PASS (standalone consumer + chat-completion extraction).
- **Core runtime/structure smoke:** `import core.main` PASS; standalone documented import identity PASS; 52 flattened routes, 48 `APIRoute`s and 48 OpenAPI operations.
- **Public gates on `8e9a8ad`:** `npm run typecheck` PASS; `npm run typecheck:edge` PASS; `npm run lint:structure` PASS.
- **Public focused Vitest:** 33/33 PASS across Workspace Dock/browser response, `edgeHelpers`, prompt-library safeguards and customer-plugin gating.
- **Public current-main CI/deploy:** run [49042628057](https://github.com/Supremeai-bd/supremeai-public/actions/runs/49042628057) succeeded on `8e9a8ad`, including `1/4 Build & Deploy Web Studio` and Playwright E2E.
- External production-browser inspection was not independently available from the sandbox; deployment evidence above is reported precisely as GitHub Actions deployment/E2E evidence.

## 4. Ready to close as `completed` — 9 mirrored pairs

Close the Core canonical issue with an evidence comment and let cross-repo `closed` synchronization close its Public peer; verify both states afterwards.

| Canonical Core | Public mirror | Verified completion evidence |
|---|---|---|
| [#2197](https://github.com/Supremeai-bd/supremeai/issues/2197) | [#974](https://github.com/Supremeai-bd/supremeai-public/issues/974) | A–L 12/12 merged: #2198, #2200, #2209/#2210, #2214, #2215; follow-up #2218 also merged and stale registry paths are gone. |
| [#2220](https://github.com/Supremeai-bd/supremeai/issues/2220) | [#981](https://github.com/Supremeai-bd/supremeai-public/issues/981) | Phases 0–4b landed through #2222/#2223/#2224/#2228/#2229/#2231; audit #2232 merged. Current workflow triggers match the documented design; 3 unchecked boxes contain landed-PR notes. |
| [#2161](https://github.com/Supremeai-bd/supremeai/issues/2161) | [#952](https://github.com/Supremeai-bd/supremeai-public/issues/952) | PR #2188 (`3837a48`) blocks placeholder false-success; current source/tests retain `unsupported` / `NOT executed` behavior; focused Core contracts PASS. |
| [#2163](https://github.com/Supremeai-bd/supremeai/issues/2163) | [#954](https://github.com/Supremeai-bd/supremeai-public/issues/954) | PR #2189 (`7eb5ee2`) binds authenticated principal, tenant context and owned sessions; current source/tests retain all AC 1–3; focused Core contracts PASS. |
| [#2114](https://github.com/Supremeai-bd/supremeai/issues/2114) | [#915](https://github.com/Supremeai-bd/supremeai-public/issues/915) | PR #2216 (`80fd1f0`) and Public #980 landed. Core/Public edge files are byte-identical; barrel 264 L, edge modules 48–302 L; edge typecheck and tests PASS. |
| [#2107](https://github.com/Supremeai-bd/supremeai/issues/2107) | [#908](https://github.com/Supremeai-bd/supremeai-public/issues/908) | PRs #2212/#2217 and Public #980 landed; consumed patch removed. Five Public tabs are now 27/15/32/23/15 L; typecheck, structure gate and Dock tests PASS. |
| [#2081](https://github.com/Supremeai-bd/supremeai/issues/2081) | [#893](https://github.com/Supremeai-bd/supremeai-public/issues/893) | PR #2202 (`cca364d`) landed the `chat_completion` package/facade; current extraction suite 19/19 PASS and Core boot smoke PASS. |
| [#2078](https://github.com/Supremeai-bd/supremeai/issues/2078) | [#891](https://github.com/Supremeai-bd/supremeai-public/issues/891) | PR #2183 (`9fe764f`) landed the D1 split; current root is 270 L + 7 siblings; documented import identity, 52 flattened routes / 48 API routes / 48 OpenAPI operations and consumer tests PASS. |
| [#1928](https://github.com/Supremeai-bd/supremeai/issues/1928) | [#814](https://github.com/Supremeai-bd/supremeai-public/issues/814) | Public UI safeguards and mixed-item tests restored; Core #2048 stale-push guard present. Mirror suite 26/26 and focused Public tests 10/10 PASS; current Public build/deploy + E2E run 49042628057 succeeded. |

### Recovered canonical issue with stale Public mirror

| Public record to close | Canonical state and evidence |
|---|---|
| [#836](https://github.com/Supremeai-bd/supremeai-public/issues/836) | Core #1971 is already `closed/completed`. Deep-audit run [48513947268](https://github.com/Supremeai-bd/supremeai/actions/runs/48513947268) recorded a verified re-probe PASS and automatic recovery close at 2026-12-10T09:24:01Z. The bot-originated close did not relay to Public; close only stale Public #836 as `completed`. |

**Important counterexample:** do **not** apply the same mirror-only rule to Public #953. Core #2162 closed after server-side PR #2194, but the required Public-side acceptance is still absent from Public `main`; #953 must remain open.

## 5. Ready to close as `not_planned` — 4 accidental probe pairs

Each Core issue contains an explicit author note saying it was accidentally created during WAF debugging, has no work of its own, should be closed `not_planned`, and that **#2255** is the correct issue.

| Accidental Core artifact | Public mirror | Disposition |
|---|---|---|
| [#2251](https://github.com/Supremeai-bd/supremeai/issues/2251) | [#994](https://github.com/Supremeai-bd/supremeai-public/issues/994) | Close `not_planned`; retain canonical [#2255](https://github.com/Supremeai-bd/supremeai/issues/2255) / [#995](https://github.com/Supremeai-bd/supremeai-public/issues/995). |
| [#2252](https://github.com/Supremeai-bd/supremeai/issues/2252) | [#992](https://github.com/Supremeai-bd/supremeai-public/issues/992) | Close `not_planned`; retain canonical [#2255](https://github.com/Supremeai-bd/supremeai/issues/2255) / [#995](https://github.com/Supremeai-bd/supremeai-public/issues/995). |
| [#2253](https://github.com/Supremeai-bd/supremeai/issues/2253) | [#991](https://github.com/Supremeai-bd/supremeai-public/issues/991) | Close `not_planned`; retain canonical [#2255](https://github.com/Supremeai-bd/supremeai/issues/2255) / [#995](https://github.com/Supremeai-bd/supremeai-public/issues/995). |
| [#2254](https://github.com/Supremeai-bd/supremeai/issues/2254) | [#993](https://github.com/Supremeai-bd/supremeai-public/issues/993) | Close `not_planned`; retain canonical [#2255](https://github.com/Supremeai-bd/supremeai/issues/2255) / [#995](https://github.com/Supremeai-bd/supremeai-public/issues/995). |

## 6. Retained open canonical items — 42 mirrored pairs

| Core | Public | Item | Why it stays open |
|---|---|---|---|
| [#2257](https://github.com/Supremeai-bd/supremeai/issues/2257) | [#996](https://github.com/Supremeai-bd/supremeai-public/issues/996) | Master Plan: Four-Client Public Architecture, Fixed-Branch Sync ও Ephemeral-CI Migration (Phase 0–8) | New Phase 0–8 umbrella tracker; 0/58 boxes and runtime/governance gates remain. |
| [#2255](https://github.com/Supremeai-bd/supremeai/issues/2255) | [#995](https://github.com/Supremeai-bd/supremeai-public/issues/995) | feat(observability): gen_ai.* স্প্যান-অ্যাট্রিবিউট ম্যাপিং লেয়ার — #1938 evaluation-এর বাস্তবায়ন-স্লাইস | Canonical observability implementation slice; open with no merged implementation yet. |
| [#2230](https://github.com/Supremeai-bd/supremeai/issues/2230) | [#985](https://github.com/Supremeai-bd/supremeai-public/issues/985) | plan(codebase): DRY ও hardening — চূড়ান্ত ফেজ-ভিত্তিক execution plan (#2226, #2227) | Active DRY/hardening plan (2/21 boxes); remaining phases and open PR #2256. |
| [#2227](https://github.com/Supremeai-bd/supremeai/issues/2227) | [#984](https://github.com/Supremeai-bd/supremeai-public/issues/984) | Audit: DRY findings ও security দাবিগুলো দুই main-এ যাচাই | Active verification input to #2226/#2230; all security/DRY claims are not yet dispositioned. |
| [#2226](https://github.com/Supremeai-bd/supremeai/issues/2226) | [#983](https://github.com/Supremeai-bd/supremeai-public/issues/983) | docs(audit): DRY/ডুপ্লিকেশন অডিট — দুই রিপোর্টের মার্জড ও যাচাইকৃত তালিকা (৭৪ আইটেম) | 74-item audit ledger, explicitly not one atomic task; per-item implementation/disposition continues under #2230. |
| [#2205](https://github.com/Supremeai-bd/supremeai/issues/2205) | [#976](https://github.com/Supremeai-bd/supremeai-public/issues/976) | [platform-agent] 0 platform check(s) failing — 2026-12-12 10:55 UTC | Title is stale (“0 failing”); latest sweep comment reports Render `deploy[primary]` = `update_failed`. |
| [#2199](https://github.com/Supremeai-bd/supremeai/issues/2199) | [#975](https://github.com/Supremeai-bd/supremeai-public/issues/975) | chore(arch): R1-b — move core/ root files into real packages, batch by batch (~10, import-path + reachability green each time) | R1-b is partial: five batches landed, but flat-module migration and 0/7 completion boxes remain. |
| [#2186](https://github.com/Supremeai-bd/supremeai/issues/2186) | [#972](https://github.com/Supremeai-bd/supremeai-public/issues/972) | chore(triage): bundled small fixes — shield assertion, issue-lifecycle, dead-code provenance, eval-cost, trace interop (consolidates #2167 #2119 #2120 #1935 #1938) | Bundle incomplete: #2119/#2120 content landed via #2233, but #1938 implementation is now open #2255. |
| [#2180](https://github.com/Supremeai-bd/supremeai/issues/2180) | [#970](https://github.com/Supremeai-bd/supremeai-public/issues/970) | EPIC PY-R1: Python layout consolidation — one import name, one place per module (161 flat core files · 98 duplicate basenames · 14 cycles) | Active Python-layout epic; R1-b and remaining layout/cycle goals are unfinished. |
| [#2166](https://github.com/Supremeai-bd/supremeai/issues/2166) | [#957](https://github.com/Supremeai-bd/supremeai-public/issues/957) | fix(gateway-tools): [Step-1.1] Align Gateway auto-tool loop (SUPREMEAI_AUTO_TOOLS) behavior, Studio normal chat tests, and SSOT docs | Step-1 gateway auto-tool loop / Studio normalization has no linked merged implementation; 0/6. |
| [#2165](https://github.com/Supremeai-bd/supremeai/issues/2165) | [#956](https://github.com/Supremeai-bd/supremeai-public/issues/956) | feat(runtime-receipts): [Step-1.1] Implement unified capability semantics and verified execution receipt lifecycle across Core, Edge, and Gateway | Unified capability semantics / verified execution receipts have no linked merged implementation; 0/6. |
| [#2164](https://github.com/Supremeai-bd/supremeai/issues/2164) | [#955](https://github.com/Supremeai-bd/supremeai-public/issues/955) | fix(edge-limits): [Step-1.1] Enforce studio-runtime-spec.json input caps and per-identity rate limit on Edge agent route | Edge input-cap and per-identity rate-limit slice has no linked merged implementation; 0/6. |
| [#2111](https://github.com/Supremeai-bd/supremeai/issues/2111) | [#909](https://github.com/Supremeai-bd/supremeai-public/issues/909) | B3 split: single-importer pack — phpPreviewRuntime 1,574 + SupremeVideoEngine 1,470 + GraphLeafInspector 1,428 | B3 single-importer split has no linked implementation; 0/2. |
| [#2108](https://github.com/Supremeai-bd/supremeai/issues/2108) | [#907](https://github.com/Supremeai-bd/supremeai-public/issues/907) | B1 split: useWorkspaceStore.ts 1,846 L (16 importers) → workspaceStore slices + facade | B1 `useWorkspaceStore` split has no linked implementation; 0/2. |
| [#2106](https://github.com/Supremeai-bd/supremeai/issues/2106) | [#904](https://github.com/Supremeai-bd/supremeai-public/issues/904) | A2 split: useChatStore.ts 2,624 L (15 importers) → chatStore slices + facade | Public #964/#969 explicitly keep parent open; message/streaming/session/selectors/final facade work remains. |
| [#2105](https://github.com/Supremeai-bd/supremeai/issues/2105) | [#906](https://github.com/Supremeai-bd/supremeai-public/issues/906) | A4 split: useLiveVoiceSession.ts 1,581 L (13 importers) → voice session package + facade | A4 live-voice-session split has no linked implementation; 0/2. |
| [#2103](https://github.com/Supremeai-bd/supremeai/issues/2103) | [#902](https://github.com/Supremeai-bd/supremeai-public/issues/902) | EPIC TS-R2: public repo refactoring wave — 13-track split/shrink/SSOT plan (audit @ 60179d4, v2.5.0) | TS-R2 parent epic still has partial and outstanding decomposition tracks. |
| [#2102](https://github.com/Supremeai-bd/supremeai/issues/2102) | [#903](https://github.com/Supremeai-bd/supremeai-public/issues/903) | A1 split: adminGraphModel.ts 3,170 L → graphModel package (layout/selection/metrics/serialization) | Public #964/#969 explicitly keep parent open; Level-1/2 extraction, facade and ratchet work remain. |
| [#2094](https://github.com/Supremeai-bd/supremeai/issues/2094) | [#897](https://github.com/Supremeai-bd/supremeai-public/issues/897) | ci(queue): smart merge-queue — deterministic base-refresh reuse narrowing, approval-wait ও push-waste কমানো (মাপা ডেটা সহ) | Item C (#2207) and F landed; latest status explicitly leaves A/B/D/E open and admin-owned. |
| [#2073](https://github.com/Supremeai-bd/supremeai/issues/2073) | [#885](https://github.com/Supremeai-bd/supremeai-public/issues/885) | B1 shrink: dead-code wave — refresh #1969's 252 candidates + execute small delete batches | Dead-code wave is still active; residual pool and #2230 C1 cleanup remain. |
| [#2069](https://github.com/Supremeai-bd/supremeai/issues/2069) | [#881](https://github.com/Supremeai-bd/supremeai-public/issues/881) | epic(codebase-health): one owner per decision, fewer lines, better-shaped files — consolidates #2063 + #2064 + #2066 into parallel-safe sub-issues | Codebase-health epic still owns multiple open residual/sub-issue tracks. |
| [#2068](https://github.com/Supremeai-bd/supremeai/issues/2068) | [#880](https://github.com/Supremeai-bd/supremeai-public/issues/880) | audit(architecture): supremeai-public monoliths — verified split plan, shrink pools & LOC ratchet | Public monolith split/shrink plan remains at 0/5 with no completion evidence. |
| [#2060](https://github.com/Supremeai-bd/supremeai/issues/2060) | [#875](https://github.com/Supremeai-bd/supremeai-public/issues/875) | feat(admin): manage stable MCP agent identities | PR #2086 delivered the control-plane API only; dashboard UI remains explicitly separate. |
| [#2049](https://github.com/Supremeai-bd/supremeai/issues/2049) | [#869](https://github.com/Supremeai-bd/supremeai-public/issues/869) | ci(agents): canonical, exclusive, AI-sequenced label system — one SSOT for issue/PR labels | PR #2149 explicitly says it does not complete #2049; `atomic_claim.sh` and other acceptance residuals remain. |
| [#1998](https://github.com/Supremeai-bd/supremeai/issues/1998) | [#852](https://github.com/Supremeai-bd/supremeai-public/issues/852) | browser: Live Remote Browser ধাপ ২ — অ্যান্টি-বট/পারসিস্টেন্ট প্রোফাইল + HITL Take-Control + হোস্টিং সিদ্ধান্ত + WebRTC আপগ্রেড | Core server slices landed (#2014/#2085), but Public #916 leaves saved profiles/Set-of-Marks to #852; desktop-node/UI follow-ups remain. |
| [#1992](https://github.com/Supremeai-bd/supremeai/issues/1992) | [#847](https://github.com/Supremeai-bd/supremeai-public/issues/847) | edge: Cloudflare Workers AI-তে chat/title + intent/analyze হালকা কল — প্রোভাইডার ক্রেডিট বাঁচানো (দৈনিক ফ্রি কোটা) | Workers AI light-call offload remains unclaimed with no linked implementation. |
| [#1991](https://github.com/Supremeai-bd/supremeai/issues/1991) | [#846](https://github.com/Supremeai-bd/supremeai-public/issues/846) | observability: Grafana Cloud Free-তে বিদ্যমান otel_facade এক্সপোর্ট + এজেন্ট/LLM স্প্যান (Langfuse-আগে OTel-first) | Grafana/OTLP export slice remains unclaimed with no linked implementation. |
| [#1988](https://github.com/Supremeai-bd/supremeai/issues/1988) | [#843](https://github.com/Supremeai-bd/supremeai-public/issues/843) | ops: Better Stack ফ্রি আপটাইম মনিটরিং + পাবলিক স্ট্যাটাস পেজ + ntfy পুশ (কোনো কার্ড/গুগল নয়) | Uptime/status/push operations roadmap remains 0/5. |
| [#1969](https://github.com/Supremeai-bd/supremeai/issues/1969) | [#838](https://github.com/Supremeai-bd/supremeai-public/issues/838) | [Graph Audit] 11 import cycles, 3 layer violations, 252 dead-code candidates | Latest cycle delivery documents 14 residual cycles and deferred mega-SCCs; dead-code work is delegated to #2073. |
| [#1942](https://github.com/Supremeai-bd/supremeai/issues/1942) | [#824](https://github.com/Supremeai-bd/supremeai-public/issues/824) | audit(architecture): Single Shared Capability & Full-Surface Wiring — Deep Codebase Audit | Full-surface architecture audit remains partially delegated; provider/zero-cost/verifier wiring and Step-1 children remain. |
| [#1939](https://github.com/Supremeai-bd/supremeai/issues/1939) | [#841](https://github.com/Supremeai-bd/supremeai-public/issues/841) | audit: complete per-PR semantic diff review against current codebase (both repos) | Per-PR semantic diff review remains 0/7 with no completion evidence. |
| [#1872](https://github.com/Supremeai-bd/supremeai/issues/1872) | [#793](https://github.com/Supremeai-bd/supremeai-public/issues/793) | টেস্ট-ইনফ্রা রোডম্যাপ: seam-contract, diff-mutation, flaky-quarantine, canary-alert, importtime-ratchet — ৭ প্রস্তাবের অডিট ও অগ্রাধিকার (Phase 0–6) | Roadmap phases landed via #1882/#1919, but the required Phase-1 worker.fetch → in-process gateway ASGI smoke is still mocked; explicit keep-open verdict. |
| [#1860](https://github.com/Supremeai-bd/supremeai/issues/1860) | [#785](https://github.com/Supremeai-bd/supremeai-public/issues/785) | auto rank / auto-PR / auto-merge pipeline: rank-gap window, wake-vacuum, stale reconcile — অবশিষ্ট জ্যাম-কারণ (Task 7) | Later wake-vacuum fix #2171 merged, but the documented owner squash-commit-message / batch-merge policy and full race acceptance remain unresolved. |
| [#1774](https://github.com/Supremeai-bd/supremeai/issues/1774) | [#743](https://github.com/Supremeai-bd/supremeai-public/issues/743) | audit: top-AI parity — পাবলিক চ্যাট-পাইপলাইন ও ব্যাকএন্ড brain-এর code-verified gap map (ChatGPT/Claude/Gemini তুলনা) | Top-AI parity map requires per-finding end-to-end verification; prior recheck explicitly says keep open. |
| [#1754](https://github.com/Supremeai-bd/supremeai/issues/1754) | [#736](https://github.com/Supremeai-bd/supremeai-public/issues/736) | audit: system-wide recheck — 11 verified defects fixed (PR #1751), remaining defect list ও modern-AI capability map | Defect fixes merged, but product capability/wiring/evaluation scope remains; prior recheck explicitly says keep open. |
| [#1718](https://github.com/Supremeai-bd/supremeai/issues/1718) | [#721](https://github.com/Supremeai-bd/supremeai-public/issues/721) | 🚨 [PIPELINE-FAILURE-REGISTER] লাইভ pipeline-ব্যর্থতা বোর্ড — auto-maintained | Standing auto-maintained pipeline-failure register with reopen history; not a one-shot completed work item. |
| [#1544](https://github.com/Supremeai-bd/supremeai/issues/1544) | [#581](https://github.com/Supremeai-bd/supremeai-public/issues/581) | feat(memory,devices): add memory distillation & cross-device session handoff | Memory distillation exists, but PC/Web/Mobile session handoff is not proven end-to-end; prior recheck says keep open. |
| [#1543](https://github.com/Supremeai-bd/supremeai/issues/1543) | [#582](https://github.com/Supremeai-bd/supremeai-public/issues/582) | refactor(edge-gateway): finish Hono route migration & DataSourceBadge wiring | Merged `Closes` PR #769 was followed by two reopens; remaining Hono-adapter/DataSourceBadge scope is documented. |
| [#1506](https://github.com/Supremeai-bd/supremeai/issues/1506) | [#563](https://github.com/Supremeai-bd/supremeai-public/issues/563) | Free-tier dual-axis waste audit: overuse + idle resources (2026-12-03) | Latest live free-tier recheck still has idle/overuse findings and unmet A/B acceptance. |
| [#1502](https://github.com/Supremeai-bd/supremeai/issues/1502) | [#560](https://github.com/Supremeai-bd/supremeai-public/issues/560) | ops(finops): 54% of Render free-tier builds rebuild unchanged images — over-broad watch_paths; quota guard never consulted before deploy | Deploy-before-build quota preflight and remaining parity/savings acceptance are still incomplete. |
| [#1424](https://github.com/Supremeai-bd/supremeai/issues/1424) | [#512](https://github.com/Supremeai-bd/supremeai-public/issues/512) | [UI/UX Audit] Studio accessibility, বাংলা typography ও mobile/theme polish — verified canonical tracker | Canonical UI/UX parent; bounded merged slices explicitly keep it open for remaining measured accessibility/typography/mobile/theme acceptance. |
| [#966](https://github.com/Supremeai-bd/supremeai/issues/966) | [#425](https://github.com/Supremeai-bd/supremeai-public/issues/425) | 📋 Owner Action Queue — admin-only status edits (agents append tasks here) | Owner Action Queue is a standing board with 33 unchecked admin actions. |

### Additional Public-only open canonical item

| Public | Item | Why it stays open |
|---|---|---|
| [#953](https://github.com/Supremeai-bd/supremeai-public/issues/953) | Public MCP trusted-host policy follow-up (mirror of Core #2162) | Core peer #2162 is closed after its server-side slice, but the Public-side trusted-host policy/helper and regression acceptance are not present on Public `8e9a8ad`. Keep #953 open as the remaining canonical implementation surface. |

## 7. Closure safety rules applied

- A merged `Closes`/`Fixes` link is necessary evidence only when the acceptance still matches; #1543 was retained because it has two subsequent reopens and documented residual scope.
- `Refs`/timeline links were treated as partial intent and promoted only after independent acceptance/current-source verification.
- Titles, age, unchecked/checked metadata alone and closed-peer state alone were never treated as completion proof.
- Standing boards (#966, #1718), active epics/ledgers, unclaimed tasks and ambiguous/superseded work were not closed for queue reduction.
- Before executing after reconnect, re-read every target state and latest comment; close only records still OPEN with unchanged completion evidence, then verify each Public mirror and `state_reason`.
