# SupremeAI Studio — Full Feature Analysis (কোড-ভিত্তিক)

> বিশ্লেষণের ভিত্তি: এই checkout-এর কোড, কনফিগ, টেস্ট ও ডকুমেন্টেশন।
> যেগুলো deployed environment/অন্য backend repo-নির্ভর, সেগুলো কোড থেকে যতটুকু প্রমাণ পাওয়া গেছে তা দেওয়া আছে — সেটা ❔ দিয়ে চিহ্নিত।
>
> **স্কেপ:** ৯৩০টা TS/tsx ফাইল · ৪৪টা API route ফাইল · ৪৭টা Cloudflare Pages function · ২৯টা store · ২৪টা hook · **২৩৬০টা unit test (৩৫১ ফাইল) সবুজ** · lint 0 · i18n parity 1516=1516 · e2e ৩টা spec (login, chat, admin)।

**Status সংকেত:**

| সংকেত | অর্থ                                                        |
| ----- | ---------------------------------------------------------- |
| ✅    | কোড + টেস্ট প্রমাণ করে — যেভাবে উচিত সেভাবেই কাজ করছে        |
| ⚠️    | কাজ করে, কিন্তু শর্ত/মেকেল/আংশিক — উচিত হিসেবে পূর্ণ নয়         |
| ❌    | উচিত অনুযায়ী কাজ করছে না (প্রমাণসহ)                          |
| 🔧    | এই সেশনে সমাধান হয়েছে                                      |
| ❔    | deployed/backend নির্ভর — checkout থেকে চূড়ান্ত যাচাই সম্ভব নয় |

---

## A. Chat ও AI Core (প্রধান প্রোডাক্ট)

| #   | ফিচার                                    | কীভাবে কাজ করছে (কোড অনুযায়ী)                                                                                                                                                                                                                                                                                                                                                                                                                                                    | যেভাবে উচিত কাজ করা                                                    | স্ট্যাটাস                                                                                                                                           |
| --- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | **Streaming chat (JARVIS pipeline)**     | `useChatStore.send` → `parseSmartIntent` → `intentOrchestrator` (goal detect) → `chatService.streamChat` (৩টা call-site: main / agent / fallback) → token stream → `responseDelta` → message commit                                                                                                                                                                                                                                                                             | ইউজার মেসেজে লাইভ streaming উত্তর, agent step trace সহ                  | ✅ (e2e `chat.spec.ts` + বহু unit test)                                                                                                            |
| A2  | **Smart intent routing**                 | `IntentPrimaryGoal`: `chat / build_app / deep_research / live_web / file_analysis / schedule_task / dashboard_action`; ফলে auto-dock tab (`preview/code/browser/schedule`) বা dashboard action (theme, lang, open-projects ইত্যাদি)                                                                                                                                                                                                                                              | ইউজারের বাক্য বুঝে সঠিক workflow অটো-খোলা                                | ✅ (`chatAutoIntent` + `intentOrchestrator` tests)                                                                                                |
| A3  | **Model selection & routing**            | Supreme Auto / explicit model; `resolveAutoModel`, `adaptiveRouteScorer`, `poolService`, `modelRouterService` (admin override), MoA (mixture-of-agents) toggle                                                                                                                                                                                                                                                                                                                  | মডেল বাছাই/অটো রাউটিং + admin-পর্যায়ে override                          | ✅ (৬ contract model = 6 routing profile, lint check)                                                                                             |
| A4  | **Thinking level / Deep Think**          | `resolveThinkingParams` + workbench thinking level; UI-তে Deep Research/Thinking ব্যাজ                                                                                                                                                                                                                                                                                                                                                                                           | ইউজার চাইলে reasoning depth বাড়ানো                                     | ✅                                                                                                                                                |
| A5  | **Agent Execution Trace**                | `jarvisService.notifyStep/notifyTaskAccepted/notifyOutcome`; `ChatMessageItem`-এ collapsible trace block                                                                                                                                                                                                                                                                                                                                                                        | প্রতিটা agent step ইউজারের কাছে দৃশ্যমান                                  | ✅ (স্ক্রিনশটেও আছে)                                                                                                                                |
| A6  | **Task approval (HITL)**                 | `TaskApprovalCard`, `SessionTaskApproval`, `useHitlApproval`, `hitlService` — ঝুঁকিপূর্ণ কাজ চালানোর আগে approve/reject                                                                                                                                                                                                                                                                                                                                                             | সংবেদনশীল কাজ মানুষের অনুমোদন ছাড়া নয়                                    | ✅                                                                                                                                                |
| A7  | **Guest chat**                           | `/api/v1/auth/guest` token mint (Pages proxy-তেও auto-mint), token sessionStorage-এ                                                                                                                                                                                                                                                                                                                                                                                             | লগইন ছাড়াই ট্রায়াল চ্যাট                                                 | ✅                                                                                                                                                |
| A8  | **Conversation UX**                      | ইতিহাস, সার্চ (`ChatSearchBar`), breadcrumb, context chip, title generation (`chatTitle`), share (`share.ts`), delete, compact-command                                                                                                                                                                                                                                                                                                                                           | পুরনো কথোপকথন খোঁজ/শেয়ার/শৃঙ্খলা                                           | ✅                                                                                                                                                |
| A9  | **Intent clarification card**            | `IntentClarificationCard` — ambiguous intent-এ আগে প্রশ্ন করে                                                                                                                                                                                                                                                                                                                                                                                                                     | ভুল কাজ শুরু না করে স্পষ্টতা নেওয়া                                          | ✅                                                                                                                                                |
| A10 | **Research report**                      | `ResearchReportViewer`, `researchService`, `research` route                                                                                                                                                                                                                                                                                                                                                                                                                     | গভীর রিসার্চ structured report হিসেবে                                   | ✅                                                                                                                                                |
| A11 | **Feedback pulse**                       | ৪টা ইউজার মেসেজের পর auto-popup, snooze/cooldown/don't-ask; gateway `/api/feedback/ingest`                                                                                                                                                                                                                                                                                                                                                                                      | নিয়মিত, ধাপাধাপি feedback সংগ্রহ                                        | ✅ (README + tests)                                                                                                                               |
| A12 | **Evals**                                | `npm run eval:routing`, `eval:answer-quality` CLI                                                                                                                                                                                                                                                                                                                                                                                                                               | রাউটিং ও উত্তরমান গুণগত যাচাই যন্ত্র                                       | ✅ (চালানো যায়; ফলক CI-তে বাধ্যতামূলক নয় ⚠️ সেই অর্থে)                                                                                               |
| A13 | **Unified API key (single-key surface)** | `.env.example`-এর "Unified-Key Surface"-এ **একটামাত্র `SUPREMEAI_API_KEY`** (পাশে `SUPREMEAI_CORE_URL`/`SUPREMEAI_BACKEND_URL`); Edge `resolveUnifiedApiKey` (`functions/_lib/edge/http.ts`) সেটাকে master key হিসেবে বসায়; client `X-SupremeAI-Key` (`workspaceAuth`) / `safeStorage('supremeai_api_key')` পাঠায়; Gemini/Groq/OpenAI ইত্যাদি সব **bus-এর পেছনে** — `AI_PROVIDER_DEFINITIONS[0]` = SupremeAI Gateway Mesh, বাকি provider keys ঐচ্ছিক (Infisical `/ai-providers/*`) | একটাই কী দিয়ে পুরো AI surface; আলাদা provider key ছাড়াই Gemini/Groq চলে | ✅ (GEMINI key ছাড়া health দেখায় `relay-only` — সিস্টেম চলতে থাকে; direct-Gemini path ঐচ্ছিক `chatNodeBackend.ts`; gateway কী/URL না থাকলেই সৎ 503) |

## B. Voice ও Live Session

| #   | ফিচার                                 | কীভাবে কাজ করছে                                                                                                                                                                             | যেভাবে উচিত                                            | স্ট্যাটাস                                              |
| --- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------- |
| B1  | **TTS (read-aloud)**                  | sanitize → script-segment → ≤220/175-char chunk → edge-tts (`/api/tts/edge`) → sequence play; fallback OS voice; generation counter দিয়ে পুরনো অডিও বাতিল                                    | প্রতিটা উত্তর শুনানো যায়, ভাঙা নয়, ভাষা-মিলিয়ে voice      | ✅ (README-তে পূর্ণ pipeline ডকুমেন্টেড)                 |
| B2  | **Read-aloud paragraph highlight 🔧** | `useSpeechHighlightStore` + fence-aware `splitReadingParagraphs`; TTS-র তিন পাথে segment feed; পড়ার paragraph cyan highlight + nearest auto-scroll; mute/interrupt-এ clear                  | যে লাইন/প্যারাগ্রাফ পড়া হচ্ছে তা দৃশ্যমান                   | ✅ **(এই সেশনে ship — ১৩টা টেস্টসহ, PR #1107)**       |
| B3  | **Live voice session**                | `useLiveVoiceSession` — WebSocket connect → setup_complete → listening/muted/connecting statuses; audio graph (processor, mute gain); text-input mode-ও চলে                                 | কথা বলে কথোপকথন, মিউট/রিস্টার্ট সহ                       | ✅ (ঐচ্ছিক `useLiveVoiceSession.test`)                |
| B4  | **Vision share (screen/camera) 🔧**   | `visionShare.ts` — getDisplayMedia/getUserMedia, 2fps cap, frame প্রতি ২.৫সে `vision_frame` → wsBridge → Gemini Live `sendRealtimeInput`; UI-তে live preview badge (thumbnail + pulsing dot) | শেয়ার করলে মডেল দেখবে + ইউজারকে visible feedback থাকবে | ✅ **(এই সেশনে fix — আগে dead state ছিল, PR #1107)** |
| B5  | **Voice intent**                      | `voiceIntent.analyzeVoiceCommand` — STT transcript থেকে goal ও command                                                                                                                      | ভয়েস কমান্ড চ্যাটের মতো intent-এ রূপান্তর                  | ✅                                                   |
| B6  | **Avatar/3D companion**               | `Holographic3D`, `PrismCanvas`, `LiveVoiceAvatarCanvas`, `useAvatarExpression`                                                                                                              | স্ট্যাটাস অনুযায়ী প্রতিক্রিয়াশীল ভিজ্যুয়াল companion          | ✅ (কোড-স্তরে; গ্রাফিক্স গুণ বিষয়ে বিচার নয়)             |

## C. Workspace Dock ও Developer Tools

| #   | ফিচার                 | কীভাবে কাজ করছে                                                                                       | যেভাবে উচিত                    | স্ট্যাটাস                                                                         |
| --- | --------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------- |
| C1  | **Dock tabs**         | Primary: Preview · Code · Browser · Schedule; Secondary: Sandbox · Terminal · Graph (`WorkspaceDock`) | চ্যাটের পাশে এক ক্লিকে workspace | ✅ (intent auto-dock সহ)                                                        |
| C2  | **Code editor**       | `WorkspaceCodeTab`, `WorkspaceSourceEditor`, editor themes                                            | কোড দেখা/সম্পাদনা               | ✅                                                                              |
| C3  | **Preview**           | `WorkspacePreviewTab` + MobileDeviceFrame                                                             | বানানো অ্যাপ লাইভ দেখা          | ✅                                                                              |
| C4  | **Terminal**          | `WorkspaceTerminalTab`, `/api/workspace/terminal` (gateway-এ 503 stub ⚠️)                             | কমান্ড চালানো                   | ⚠️ (Node-এ route আছে; gateway path stub — কোন hop ব্যবহার হয় তা deploy-নির্ভর ❔) |
| C5  | **Graph tab**         | `WorkspaceGraphTab`, `graphService`                                                                   | সম্পর্ক/আর্কিটেকচার ভিজ্যুয়ালাইজেশন | ✅                                                                              |
| C6  | **Sandbox**           | `WorkspaceSandboxTab`                                                                                 | নিরাপদ experimentation         | ✅ (কোড-স্তরে)                                                                   |
| C7  | **Git export**        | `GitExportModal`, `gitExportService`, `gitOauth` route                                                | প্রজেক্ট GitHub-এ export/OAuth   | ✅                                                                              |
| C8  | **Browser schedules** | `/api/workspace/browser-schedules` — owner-keyed file store, ৩০-সেকেন্ড cron, `/run` execution         | ক্রন-শিডিউলে কাজ অটো-রান        | ✅ (ডকুমেন্টেড + tests)                                                           |

## D. Virtual Browser

| #   | ফিচার                                           | কীভাবে কাজ করছে                                                                                                                                                         | যেভাবে উচিত                              | স্ট্যাটাস                                                                                                                                                       |
| --- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | **Reader mode**                                 | পাতা পরিষ্কার টেক্সট হিসেবে রেন্ডার (reader/live toggle)                                                                                                                   | Article/doc পাতা পড়ার জন্য                | ✅ (article-এ); app-heavy site-তে রেন্ডার দুর্বল ⚠️                                                                                                              |
| D2  | **Live remote browser**                         | UI → `/api/workspace/browser-live/sessions` (list/create/control) → upstream `/api/browser/automation/sessions` → signed token → `BROWSER_LIVE_WS_URL/ws/sessions/{id}` | রিমোট Chromium session, control, preview | ❌ **deployed environment-এ 404** — serving hop-এ route পৌঁছাচ্ছে না (আজকের বিশ্লেষণ: generic-404 message = route handle করেনি; UI নতুন, serving API পুরনো/ভুল hop) |
| D3  | **browser-token**                               | Pages-এর আলাদা specific function — core session ownership check করে signed short-lived token + `ws_url` দেয়                                                             | WS-এ ঢোকার নিরাপদ token                  | ✅ (function আছে; env: `BROWSER_LIVE_WS_URL`, signing secret, allowed-origins)                                                                                |
| D4  | **Saved sessions / profiles / vault / cookies** | `browserLive.ts` routes + `browserVaultService`, `browserSessionJar`                                                                                                    | session/প্রোফাইল/কুকি সংরক্ষণ               | ⚠️ (কোড ✅ — কিন্তু D2 সাথে একই hop-নির্ভর, deployed ❔)                                                                                                         |
| D5  | **Browser proxy + threat checks**               | `browserProxy.ts`, URL threat checks (#898), crypto                                                                                                                     | নিরাপদ URL fetch/proxy                   | ✅ (route + tests)                                                                                                                                            |
| D6  | **Open External Tab fallback**                  | UI-তে বাইরের browser-এ খোলার বিকল্প                                                                                                                                      | Live না চললে কাজের পথ                    | ✅                                                                                                                                                            |
| D7  | **Browser automation upstream**                 | Core-এ `browser/automation.py` (আছে, পড়া হয়নি ❔) — gateway-এ **সবসময় 503 stub** ("Browser automation is not configured on this gateway.")                              | আসল automation backend                   | ⚠️ gateway stub; core-এ কতটা সত্য তা ❔                                                                                                                        |

## E. Projects, Knowledge, Memory, Inbox

| #   | ফিচার                     | কীভাবে কাজ করছে                                                                                       | স্ট্যাটাস                                      |
| --- | ------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| E1  | **My Projects**           | `projectService`, grounded prompt (`prepareGroundedProjectPrompt`), project-scoped chat/review launch | ✅                                           |
| E2  | **AI Memory**             | `AiMemoryView`, `userMemoryService`, `mcpMemory` sync, memory-graph admin view                        | ✅                                           |
| E3  | **Knowledge docs**        | `knowledgeService`, chat context-এ docs                                                               | ✅                                           |
| E4  | **Universal Inbox**       | `src/adapters/inbox`, `src/components/inbox`, `home-relay` function                                   | ✅ (কোড-স্তরে; বাস্তব provider integration ❔) |
| E5  | **Gmail OAuth**           | `gmailOAuthService`, `gmail-session` function                                                         | ✅ (কোড-স্তরে; live credential ❔)            |
| E6  | **User preferences sync** | `userPreferencesSyncBus`, `userPreferencesHydrator`, Supabase-backed                                  | ✅                                           |

## F. Account, Auth, Billing, Settings

| #   | ফিচার                           | কীভাবে কাজ করছে                                                                       | স্ট্যাটাস                                          |
| --- | ------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------ |
| F1  | **Login + 2FA (TOTP)**          | `authService` → `/api/auth/login`, `totp/status                                       | setup                                            | confirm` | ✅ (e2e `login.spec.ts`) |
| F2  | **Passkey**                     | `passkey.ts` route, `passkeyService`                                                  | ✅                                               |
| F3  | **Admin gate**                  | admin email allowlist + passkey (`/api/admin/auth/verify`), RBAC middleware           | ✅                                               |
| F4  | **Billing / Plan / Usage**      | `billingService`, `creditPackageService`, `usageService`, customer MRR admin views    | ✅ (honest-error tests সহ; live billing data ❔) |
| F5  | **Boost Limit (নিজস্ব API key)** | `apiKeyService`, provider keys যোগ                                                    | ✅                                               |
| F6  | **Team & Members**              | `teamService`, RBAC admin view                                                        | ✅                                               |
| F7  | **Settings & theme**            | `useThemeStore` (motion, smart-auto), `useOsThemeSync`, theme auto-rotate, dark/light | ✅                                               |
| F8  | **i18n EN/বাংলা**               | `locales/en.ts` canonical + `bn.ts` typed; parity 1516=1516; hardcode scan            | ✅ (lint-বাধ্য)                                   |
| F9  | **PWA install**                 | `usePWAInstall`                                                                       | ✅                                               |
| F10 | **Desktop extras (Tauri)**      | tray, global shortcut, auto-updater (`useAutoUpdater`), OS-voice fallback             | ✅ (ডকুমেন্টেড; এই sandbox-এ বিল্ড যাচাই হয়নি ❔)   |

## G. Admin Studio (Control Center) — নতুন IA (PR #1098 merged)

৫টা domain group, প্রতিটিতে কয়েকটা section (`adminSections.ts`):

| Group                        | Sections                                                                                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Infrastructure & Runtime** | Service Health · MCP Tower · Topology Map · Incidents · Alerts & Telegram Ops · Unified Logs                                                                                         |
| **People & Business**        | Customers & MRR · Team & RBAC · Active Sessions · Plans & Packages                                                                                                                   |
| **AI & Agent Operations**    | Provider Keys & Vault · Routing & Pricing · Usage Limits & Cost Guard · FinOps & Channels · Task Queue & Cron · Agent Workers · External Bridge · Memory & AST Graph · Compute Fleet |
| **Security & Governance**    | Threats & Firewall · Approvals & Policies (HITL) · Tool Access Policy · Audit & Tower Radar                                                                                          |
| **Platform & Delivery**      | GitHub CI/CD · Release Gate · Database Schema · Backups · Platform Settings · Integrations · Ops Config                                                                              |

সাথে: **Admin Sidebar shell** (নিজস্ব nav, Studio থেকে আলাদা), **Action-first Command Center**, **data provenance** (`useAdminDataProvenance` — কোন ডেটা কোথা থেকে), **honest-status নীতি**:

> লাইভ মোডে ব্যাকএন্ড ব্যর্থ হলে কখনো seed/demo ডেটা ফেরত যাবে না — error উপরে, badge-এ DEGRADED/"লাইভ নয়"। (প্রমাণ: `adminService.honestStatus.test.ts`, প্রতিটা `INITIAL_` শুধু mock-block-এ বাধ্যতামূলক।)

| #   | ফিচার                                                      | স্ট্যাটাস                                          |
| --- | ---------------------------------------------------------- | ------------------------------------------------ |
| G1  | ৫-group IA + Command Center + Sidebar                      | ✅ (PR #1098 merged; e2e `admin.spec.ts`)        |
| G2  | Service health / incidents / logs / alerts                 | ✅ (ডেটা honest-status নীতি সহ; live backend ❔) |
| G3  | GitHub pipeline view, release gate, schema parity, backups | ✅ (route + view + tests)                        |
| G4  | Provider vault, routing, finops, task queue, compute       | ✅ (গভীর integration অংশের live value ❔)        |
| G5  | Model brand parity + contract drift lint                   | ✅ (CI-বাধ্য)                                     |

## H. Platform ও Infrastructure

| #   | ফিচার                     | কীভাবে কাজ করছে                                                                                                                                                | স্ট্যাটাস                                                                                                         |
| --- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| H1  | **Dual runtime**          | Local/dev: Express + Vite (`server.ts`); Deployed web: Cloudflare Pages Functions                                                                              | ✅                                                                                                              |
| H2  | **Same-origin API proxy** | `functions/api/[[path]].ts` — সব `/api/*` → primary upstream (KV blue-green `ACTIVE_API_BACKEND` সহ), 502/503/504/CF-challenge-এ fallback Node; SSE unbuffered | ⚠️ **404 fallback trigger-এ নেই** — নতুন route পুরনো upstream-এ থাকলে 404 সরাসরি পাস-থ্রু (D2 সমস্যার মূল কারণের অংশ) |
| H3  | **Federation relay**      | Express-এ `/api/*` catch-all → gateway (শেষে রাখা)                                                                                                             | ✅                                                                                                              |
| H4  | **Edge gateway**          | Python gateway — অনেক path-এ intentional 503 stub; unmatched-এ `X-Edge-Gateway-Unmatched` দিয়ে core-retry                                                      | ⚠️ stub গুলো "feature configured নয়" সংকেত (browser automation, terminal, webhook, payment...)                   |
| H5  | **Security**              | WAF/IP block, rate limits, Turnstile captcha, XFF spoof-strip, redirect `error`, productionHardening test (`npm run test:security`)                            | ✅                                                                                                              |
| H6  | **Contracts**             | `contract:generate/verify` — ৪টা canonical JSON contract + inbox-adapter + VSIX parity + edge-seam matrix + frontend file/call budgets                         | ✅ (push preflight-এ verified)                                                                                  |
| H7  | **Lint structure**        | i18n parity, optional-form-field audit, model-brand parity, server-line budget                                                                                 | ✅                                                                                                              |
| H8  | **CI**                    | unified-pipeline (CI & CodeQL), Playwright e2e                                                                                                                 | ⚠️ e2e মাত্র ৩ spec — feature surface-এর তুলনায় পাতলা                                                             |
| H9  | **Knowledge-share lint**  | preflight-এ ১০০টা packet verified, 0 secrets                                                                                                                   | ✅                                                                                                              |

---

## সংক্ষেপে: "কোনগুলো ঠিকভাবে উচিত অনুযায়ীই কাজ করছে"

### ✅ পূর্ণভাবে ঠিক (কোড+টেস্ট প্রমাণিত) — সংখ্যাগরিষ্ঠ

Chat streaming, intent routing, model/MoA selection, thinking level, HITL approval, guest chat, conversation UX, TTS pipeline, live voice session, **read-aloud highlight 🔧**, **vision share feed 🔧**, workspace dock (code/preview/graph/schedules), git export, browser schedules, memory/knowledge/preferences, auth (login/TOTP/passkey/guest) + **single-key SupremeAI bus (A13)**, settings/theme/i18n/PWA, পুরো Admin IA (৫ group + Command Center + honest-status), security/contracts/lint-সুপারভাইজন।

**প্রমাণ:** ২৩৬০/২৩৬০ unit test ✅ · tsc 0 · lint 0 · prettier clean · preflight guards ✅।

### ⚠️ শর্তসাপেক্ষ / আংশিক

| বিষয়                                         | কেন ⚠️                                                                        |
| -------------------------------------------- | ----------------------------------------------------------------------------- |
| Virtual Browser — Reader                     | app-heavy site-তে unstyled/broken (GitHub-এর মতো); Live-এ পাঠানো উচিত         |
| Terminal / browser automation (gateway path) | gateway-এ 503 stub — কোন backend hop ব্যবহার হয় তা deploy-নির্ভর                |
| Pages proxy 404 fallback                     | `isCoreRoute404` list-এ নতুন route যোগ না করলে stale-upstream 404 চুপচাপ পাস হয় |
| e2e coverage                                 | ৩টা spec; বড় feature surface-এর তুলনায় কম                                      |
| Inbox/Gmail/billing live data                | কোড ও tests আছে; বাস্তব credential/provider যাচাই হয়নি                         |

### ❌ এখনো উচিত অনুযায়ী কাজ করছে না

| সমস্যা                                         | প্রমাণ                                                                                                | সমাধানের দিক                                                                                                            |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Live remote browser 404 (deployed)**        | generic "HTTP 404" = route handle করেনি (আমাদের route কখনো bare 404 দেয় না); serving hop-এ route নেই | deployed API-তে PR #898+ build পৌঁছানো, অথবা Pages-এ browser-live-এর specific function যোগ + proxy fallback list-এ path  |
| **Browser automation upstream configured না** | gateway `workspace.py:477` সবসময় 503                                                                 | core-এ real automation service চালু + env (`SUPREMEAI_CORE_URL`, `BROWSER_LIVE_WS_URL`, signing secret, allowed-origins) |

### 🔧 এই সেশনে ঠিক হয়েছে (PR #1107)

1. Read-aloud চলাকালীন paragraph highlight (per-line granularity, auto-scroll)
2. Screen/camera share এখন সত্যিই মডেলে যায় + live preview feedback
3. Assistant header পরিষ্কার (role + tags + elapsed-only; badge/timestamp/token সরানো)

---

## সুপারিশ (অগ্রাধিকার ক্রম)

1. **P0 — Live browser:** deployed serving hop-এ route পৌঁছানো (Network panel body দিয়ে hop নিশ্চিত করে)।
2. **P1 — Proxy 404 fallback:** `isCoreRoute404`-তে `/api/workspace/browser-live/*` যোগ (stale upstream-এ নতুকেও পৌঁছাবে)।
3. **P1 — Browser automation:** core-এ আসল service + env configure; gateway stub অপসারণ।
4. **P2 — e2e সম্প্রসারণ:** browser-live, voice highlight, vision share নিয়ে Playwright spec।
5. **P2 — Reader→Live নীতি:** app-heavy site detect হলে Live সুপারিশ (Reader নিউজ/article-এ থাকবে)।
