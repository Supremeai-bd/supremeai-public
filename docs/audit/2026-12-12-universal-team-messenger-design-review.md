# Universal Messenger: Team Create, Secure Invite Code ও Mini Games — Plan Validation + Technical Design

- **তারিখ:** 2026-12-12 (UTC)
- **ধরন:** Source + live schema metadata যাচাই এবং implementation-ready technical design
- **Scope:** Team create, secure invite code, Universal Inbox integration, team chat sync, turn-based mini games, AI quiz এবং ভবিষ্যৎ team-vs-team
- **Out of scope:** Application code পরিবর্তন, production migration, data mutation, real user row পড়া, live JWT/JWKS অথবা Cloudflare dashboard/WAF verification

## 0. Evidence সীমা ও সততা নোট

- Public checkout: `c58a67c7c7447c45ecd648e042f866bfea88b6ba` (`origin/main`-এর সঙ্গে একই)।
- Core repository যাচাই: `Supremeai-bd/supremeai@f8c25c2903085250788b0b102995702cbad377b3`। Architecture-এ এটিকে “private core” বলা হলেও GitHub API অনুযায়ী যাচাইয়ের সময় এর `isPrivate=false`। অর্থাৎ “private” এখানে logical responsibility; গোপনীয়তার নিশ্চয়তা নয়। কোনো secret, pepper, service key বা sensitive exploit detail কোনো repository/doc-এ যাবে না।
- Connected Supabase-এ একটি মাত্র visible project: `supremeai-sg-prod`; database branch list খালি। `20261127163844_team_members_and_team_chat` ও `20261127163941_team_chat_post_clock_timestamp` উভয়ই applied এবং live function definitions repo-র সঙ্গে মিলেছে।
- Live database-এ শুধু catalog metadata (tables, columns, indexes, constraints, policies, function ACL/definition, migration versions) পড়া হয়েছে। কোনো user/team/message row, count বা secret পড়া হয়নি; কোনো লেখা হয়নি।
- তাই নিচে **VERIFIED-LIVE** মানে catalog configuration যাচাই—আসল `anon`/`authenticated` JWT দিয়ে disposable DB-তে A/B test চালানো নয়। Production-এ destructive/concurrency test চালানো হয়নি।

---

## 1. Executive সিদ্ধান্ত

ফিচারটা করা **যুক্তিসঙ্গত ও মূল্যবান**, তবে পূর্বের পরিকল্পনাটি সরাসরি implementation-এর জন্য প্রস্তুত নয়। মূল ভিত্তি (roster + team room + chat RPC + UI) আছে, কিন্তু production entitlement, atomic seat enforcement, team identity, inbox thread contract এবং sync correctness ঠিক না করে নতুন table যোগ করলে billing bypass, race condition এবং message loss-এর ঝুঁকি থাকবে।

### প্রস্তাবিত সঠিক ক্রম

1. **Phase 0 — Truth & Safety Foundation:** plan/seat SSOT, atomic email invite, first-class team identity, RPC authorization, chat sequence/index, edge abuse guards।
2. **Phase 1 — Team Create + Secure Invite Code:** server-side CSPRNG + keyed digest, create/list/revoke/join/leave, idempotency, audit, EN/BN UI।
3. **Phase 2 — Universal Inbox Thread Integration:** adapter capability extension, reusable thread view, unread state, gap-free sync, single polling owner।
4. **Phase 3 — Deterministic Games:** Tic-tac-toe + Rock-Paper-Scissors, challenge cards, server-authoritative engine, revision/idempotency, weekly leaderboard।
5. **Phase 4 — AI Quiz:** asynchronous validated MCQ generation, curated fallback, cost quota, hidden answers, deterministic scoring।
6. **Phase 5 — Team vs Team:** normalized sides/participants-এর ওপর direct private challenge, roster snapshot, match room ও team result।
7. **Realtime আলাদা spike:** V1-এর release blocker নয়; বিদ্যমান WebSocket bridge সরাসরি reuse করা যাবে না।

### সবচেয়ে জরুরি সংশোধন

| অগ্রাধিকার | যাচাইকৃত বাস্তবতা | ঝুঁকি / প্রভাব | Design সিদ্ধান্ত |
| --- | --- | --- | --- |
| **P0** | Production core সবাইকে `MAX_SEATS = 10` ও `tier: 'Pro'` দেয় (`core .../lib/userTeam.ts:45-47,176-180`)। | Free user 10 seat পায়; Enterprise-ও 10-এ আটকে; public `PLAN_CATALOG` production SSOT নয়। | Verified plan + dynamic `max_seats` SSOT; config unavailable হলে mutation safe-fail/UNKNOWN, কখনো Pro ধরে নেওয়া নয়। |
| **P0** | Email invite আগে roster count করে, পরে PostgREST upsert করে (`userTeam.ts:247-257`)। | Parallel invite/code join seat limit অতিক্রম করতে পারে। | Team row lock + একই DB transaction-এ seat check + insert; email ও code উভয় path একই guard ব্যবহার করবে। |
| **P0** | আলাদা `teams` entity নেই; owner UUID-ই team এবং room কেবল member থাকলে তালিকাভুক্ত হয়। | সত্যিকারের Create Team, নাম/avatar, lifecycle, ownership transfer ও TvT identity দুর্বল। | `teams(id, owner_id UNIQUE, ...)` যোগ; V1-এ one owned team/user, many joined teams; expand/contract migration। |
| **P0** | Core Hono team route-এ route-specific distributed rate limit ও bounded JSON reader নেই (`app.ts:53-96`, `userTeam.ts`)। | Join brute-force, invite spam ও oversized-body resource abuse। | User+IP keyed atomic limiter, security mutation-এ fail-closed policy, route byte caps, risk-based Turnstile (supported web clients)। |
| **P1** | Inbox contract শুধু `list/detail`; reply নেই; panel নিজস্ব `ChannelType` রাখে এবং external sender-কে hard-code করে। | “Adapter + registry-তে এক লাইন” কাজ করবে না; chat single `<pre>` body-তে চলে যাবে। | Thread-capable adapter contract + generic thread renderer; duplicate type বাদ; `GatewaySocialChannel` explicit union। |
| **P1** | Polling cursor কেবল `created_at > lastTimestamp`; incremental query newest 200 নেয়। | Concurrent commit বা >200 backlog-এ message স্থায়ীভাবে বাদ পড়তে পারে; `clock_timestamp()` এই guarantee দেয় না। | Room row lock-এ per-room `team_seq`, oldest-first incremental catch-up, `beforeSeq` history pagination। |
| **P1** | Message rate-limit count-এর জন্য `(sender_id, created_at)` index নেই। | ডেটা বাড়লে প্রতিটি post-এ costly scan/DB pressure। | Composite index + atomic edge limiter; DB count শুধু backstop। |
| **P1** | বিদ্যমান `attachWebSocketBridges` voice/admin broadcast-এর Node bridge; team tables realtime publication-এ নেই। | “নতুন infra লাগবে না” ধারণা ভুল; unauthorized topic বা missing resume হতে পারে। | V1 robust polling; realtime-এর জন্য আলাদা authz + resume + deployment design। |
| **P1** | Membership email match-নির্ভর; `member_user_id/status/accepted_at` নেই। | Email change/recycle-এ দুর্বল binding; explicit acceptance/revocation/leave lifecycle নেই। | Confirmed user-কে immutable `member_user_id`-তে bind; explicit status ও audit। |
| **P2** | Component coverage gate ও production team tests সম্পর্কে ধারণা অতিরঞ্জিত। | UI regression ও core seat/RLS bug CI ধরতে নাও পারে। | Core concurrency tests + disposable Supabase role tests + React interaction/Playwright flows। |

---

## 2. পূর্বের পরিকল্পনার দাবি বনাম যাচাইকৃত ফল

| পূর্বের দাবি | ফল | Evidence / সংশোধন |
| --- | --- | --- |
| Team roster, chat DB, RPC, service ও UI আগে থেকেই আছে। | **সঠিক** | Public migration দুটি, `src/services/teamService.ts`, `UserTeamView.tsx`, `TeamChatPanel.tsx` এবং core `userTeam.ts` যাচাইকৃত। |
| টিম প্রায় অর্ধেক তৈরি; Create Team সহজভাবে যোগ করা যাবে। | **আংশিক** | Roster/chat আছে, কিন্তু `teams` table, create/name/avatar/archive, leave, explicit accept এবং plan-correct entitlement নেই। |
| Production seat limit `PLAN_CATALOG.maxSeats` অনুযায়ী চলে। | **ভুল** | Public Free=1/Pro=10/Enterprise=50 (`src/config/plans.ts:22-46`); production core হার্ডকোডেড 10/Pro দেয়। Core `plans_ssot.py:22-26`-এর dynamic fields-এ `max_seats`-ও নেই। |
| Local `src/server/routes/team.ts` production behavior প্রমাণ করে। | **ভুল** | এটি process-memory `Map`/array (`team.ts:54-68`)। Production web Pages → core Hono → Supabase চলে। Local ও production role/seat semantics আলাদা। |
| Universal Inbox-এ `'team'`, adapter এবং registry-র এক লাইন যথেষ্ট। | **অতিরিক্ত সরলীকরণ** | Panel-এ আলাদা `ChannelType` (`UniversalInboxPanel.tsx:67`), hard-coded `CHANNEL_META`, external detail/composer এবং `GatewaySocialChannel = Exclude<ChannelType,'gmail'>` আছে। `'team'` যোগ করলে social maps-এও type impact পড়বে। |
| Adapter দিয়ে team reply পাঠানো যাবে। | **এখন নয়** | `InboxAdapter`-এ শুধু `isAvailable/list/detail` (`packages/contracts/inbox-adapter.ts:54-59`)। Bridge reply আলাদা exported function এবং panel সরাসরি তা ডাকে (`UniversalInboxPanel.tsx:607-626`)। |
| Team chat ৫ সেকেন্ডে polling করে। | **সঠিক, সীমিত** | `TeamChatPanel.tsx:12,88-107`। Universal Inbox নিজে থেকে team poll করবে না; তার `loadAllChannelMessages` মূলত mount/manual refresh-এ চলে। |
| `clock_timestamp()` polling cursor-কে loss-proof করে। | **ভুল guarantee** | Timestamp সমান হতে পারে, clock পিছাতে পারে এবং দেরিতে commit হওয়া পুরোনো timestamp নতুন cursor-এর পেছনে পড়তে পারে (`20261127163941...sql:38-42`)। |
| `secureRandomToken` সরাসরি invite code-এ reuse করা যাবে। | **Boundary ভুল** | এটি public browser utility (`src/utils/secureRandom.ts`)। Code/Digest অবশ্যই core edge-এ তৈরি হবে; client-এ code generation নয়। |
| `routeRateLimit` join brute-force ঠেকাবে। | **Production-এ যথেষ্ট নয়** | Public Express limiter per-route/per-IP ও process-local (`src/server/routeRateLimit.ts:24-41`)। Core Hono team route এটি চালায় না; user+IP distributed limit দরকার। |
| `recordAudit` pattern সরাসরি ব্যবহার করা যাবে। | **Pattern হিসেবেই** | Public `recordAudit`/`buildDurableAuditRow` Node-side; production core-এ আলাদা durable sink দরকার। Join/revoke/settlement audit transaction-এর সঙ্গে atomic হওয়া ভালো। |
| বিদ্যমান WebSocket bridge reuse করলে নতুন infra লাগবে না। | **ভুল** | `src/server/wsBridge.ts:95-231` Gemini Live ও admin-only broadcaster; team topic ACL/resume নেই, Cloudflare Pages-এ `server.ts` চলে না, live `supabase_realtime` publication-এ team tables নেই। |
| `team_a_owner_id`/`team_b_owner_id` রাখলেই TvT future-proof। | **অপর্যাপ্ত** | 1v1, multiplayer quiz, intra-team এবং TvT—সবক্ষেত্রে normalized `sides` + `participants` প্রয়োজন; match roster snapshot-ও লাগবে। |
| প্রতিটি component test ও V8 coverage CI বাধ্য করে। | **আংশিক ভুল** | `vitest.config.ts:16-30` components বাদ দেয়। `UserTeamView.test.tsx` নেই; core-এ team-এর স্পষ্ট smoke শুধু unauthenticated 401। i18n EN/BN parity অবশ্য বাধ্যতামূলক। |
| Existing `check-i18n` সব hard-coded JSX text ধরে। | **ভুল** | `scripts/check-i18n.mjs` key parity ও raw `=== 'bn'` scan করে; JSX text scan করে না। নতুন UI-তে manually সব copy `t.*`-তে রাখতে হবে। |
| Pages team relay একই থাকবে। | **সঠিক, শর্তসহ** | `functions/api/user/team/[[path]].ts` wildcard `/api/user/team/*` relay করে। তবে relay কেবল auth-header/cookie **উপস্থিতি** দেখে (`edgeHelpers.ts:226-244`); আসল authz core-এ বাধ্যতামূলক। |
| Standard `Idempotency-Key` header সরাসরি পৌঁছাবে। | **এখন নয়** | CORS header-এ থাকলেও Pages → gateway `SEAM_UPSTREAM_ALLOWLIST`-এ নেই (`config/edge-backend-seam-contract.json:19-32`)। V1-এ body-তে `requestId/actionId`, অথবা দুই repo-র seam contract একসাথে update। |
| Team chat “Zero Cloud Scraping” মানে E2EE/private serverless messaging। | **ভুল ব্যাখ্যা** | Messages Supabase-এ plaintext এবং core service-role দিয়ে পড়া হয়। এটি third-party social channel scraping-মুক্ত, কিন্তু end-to-end encrypted নয়। |

---

## 3. বর্তমান Verified Architecture

```mermaid
flowchart LR
    UI[React 19 Web / Tauri Desktop / Android] -->|apiClient + core bearer| Pages[Cloudflare Pages wildcard relay]
    Pages -->|allowlisted headers + body| Edge[Core Hono /api/user/team/*]
    Edge -->|verifyUpstreamSession /auth/me, 60s cache| Auth[Core Auth]
    Edge -->|service-role PostgREST| RPC[Supabase team_* RPC / team_members REST]
    RPC --> DB[(conversations / messages / team_members)]
    Local[Local Express server.ts] -. in-memory root team CRUD .-> Mem[(Process Map / Array)]
```

### 3.1 Live Supabase-এ যা আছে

- `team_members`: `(team_owner_id, email)` unique; role `Developer | Reviewer | Viewer`; `member_user_id`, invite expiry, status বা accepted timestamp নেই।
- `conversations`: `channel_type='team'`, `team_owner_id`, এবং `user_id='team:' || team_owner_id`; প্রতি owner-এ **একটি মাত্র** team room (`conversations_one_team_room`)।
- `messages`: `sender_id` আছে; message plaintext; `(conversation_id, created_at DESC)` index আছে, `(sender_id, created_at)` নেই।
- **VERIFIED-LIVE:** `team_members`-এ RLS enabled, `anon/authenticated` privileges নেই এবং client policy নেই। Team RPC-গুলো `SECURITY DEFINER`, `SET search_path=''` এবং execute কেবল `service_role`-এর।
- **VERIFIED-LIVE:** `conversations/messages` owner RLS `auth.uid()::text = user_id`-নির্ভর; `team:<uuid>` user_id সাধারণ user policy-র সঙ্গে মেলে না। Team read/write তাই RPC-র authorization-এর ওপর নির্ভরশীল।
- **VERIFIED-LIVE:** কোনো `teams`, invite-code, user-profile/handle বা game table নেই; team tables realtime publication-এ নেই।

### 3.2 Implementation-এর আগে existing gaps

1. **Plan dropped at session boundary:** Core `/auth/me` response থেকে `plan` পড়ে guest শনাক্ত করে, কিন্তু `UpstreamSessionVerification` ও cache-এ plan রাখে না (`edgeRuntime.ts:212-235,303-349`)।
2. **RPC defense-in-depth অসম্পূর্ণ:** `team_roster(p_owner)` নিজে caller authorization নেয় না (`migration:66-101`)। বর্তমান edge সবসময় নিজের `userId` পাঠায় বলে এটিকে সরাসরি public IDOR দাবি করা যাবে না; তবে privileged RPC-তে owner check থাকা উচিত।
3. **Owner/member account guard অসম্পূর্ণ:** `team_access` member-এর confirmed email দেখে, কিন্তু owner-এর team existence/confirmed/banned/deleted status দেখে না (`migration:46-63`)। Live `auth.users`-এ `confirmed_at`, `email_confirmed_at`, `banned_until`, `deleted_at` উপলব্ধ।
4. **Role semantics enforce হয় না:** যেকোনো non-null `team_access` role message post করতে পারে; `Viewer` read-only কি না স্পষ্ট নয়। নতুন RBAC চালু করলে behavior-change হিসেবে rollout করতে হবে।
5. **Direct service-role mutation bypass:** Production roster POST/PATCH/DELETE RPC নয়, সরাসরি table REST; তাই DB পর্যায়ে seat/role/self-invite invariant একক জায়গায় নেই।
6. **Local/production drift:** Local `PATCHABLE_ROLES`-এ `Owner` আছে (`src/server/routes/team.ts:12-17`), production ও DB-তে member Owner হতে পারে না। Local ownership ও roster process-memory `Map`/array-তে থাকে (`:54-65,156-161`), তাই restart-এ হারায় এবং DB invariant/atomicity পায় না; `reqEmail` অবশ্য `resolveTierAndMembers()`-এই normalize হয় (`:69-70,111-116`)।
7. **Auth-blind in-flight GET dedup:** `apiClient`-এর `dedupKey`-তে user/auth-generation identity নেই (`src/services/apiClient.ts:208-220`)। দ্রুত account switch-এ পুরোনো account-এর in-flight team GET নতুন caller পেতে পারে। Shared fix-এ non-secret `userId + authGeneration` যোগ ও switch-এ abort/clear, অথবা অন্তর্বর্তী team GET-এ `skipDedup: true` দরকার।
8. **Roster storage ও privacy:** Roster PII persistent `safeStorage`-এ রাখা হয় (`useCustomerStore.ts:449-452`); `resetAccountScopedData` এটি মুছে দেয় (`:777-801`)—এই reset invariant অবশ্যই রাখতে হবে। Invite code কখনো persist করা যাবে না।
9. **“Invitation Sent” copy অসৎ:** Store success toast email পাঠানোর দাবি করে (`useCustomerStore.ts:472`), কিন্তু যাচাইকৃত migration ও production handler-এ কেবল roster row লেখার wiring পাওয়া গেছে—email delivery/receipt-এর প্রমাণ পাওয়া যায়নি। Verified delivery receipt ছাড়া “Sent” বলা যাবে না।
10. **Internal thread-এ AI boundary:** External detail view AI draft/knowledge search/memory extraction চালায় (`UniversalInboxPanel.tsx:471-575`)। Team message স্বয়ংক্রিয়ভাবে RAG/memory/LLM-এ যাবে না; capability ভিত্তিক opt-in দরকার।
11. **Migration runner split-brain এড়াতে হবে:** Public `supabase/migrations`-এর সর্বশেষ `20261209200613` file header ও live migration ledger একই project/version দেখায়; core-এ আলাদা `core/database/migrations` ও Alembic lineageও আছে। V1 team schema একই public Supabase migration lineage-তেই থাকবে, core-এ দ্বিতীয় DDL কপি নয়। Public repo-তে deploy workflow দেখা যায়নি বলে external Supabase integration ও disposable replay maintainer preflight-এ নিশ্চিত করবেন; core versioned RPC capability/contract check করবে।

---

## 4. Code শুরুর আগে Lock করতে হবে এমন Product Decisions

| ID | সিদ্ধান্ত | এই design-এর প্রস্তাব |
| --- | --- | --- |
| **D1 — Team cardinality** | User কয়টি team own করবে? | V1: **১টি owned team/user**, সর্বোচ্চ configured সংখ্যক team-এ join; one general room/team। তবু এখনই `teams.id` আলাদা রাখা হবে যাতে ভবিষ্যতে ownership transfer/multi-owned team-এ data migration সহজ হয়। |
| **D2 — Free plan** | `Free.maxSeats=1` হলে Create Team কি অর্থবহ? | Owner নিজেই 1 seat। Free user অন্যের team-এ **join করতে পারবে**; own team create/invite-এর জন্য `max_seats >= 2` লাগবে। Growth-এর জন্য Free 3-seat trial দিতে চাইলে dynamic plan policy বদলাতে হবে—code-এ গোপন exception নয়। |
| **D3 — RBAC** | Viewer/Reviewer কী পারবে? | Owner: সব management + chat/game; Developer ও Reviewer: chat + intra-team game; Viewer: chat/leaderboard read-only। Invite code/roster/profile শুধু Owner। Viewer-এর বর্তমান post behavior বদলাতে feature flag + release note। |
| **D4 — Error oracle** | Valid code কিন্তু team full হলে কী বলা হবে? | Invalid/expired/revoked/exhausted/full—সবক্ষেত্রে একই `422 INVITE_UNAVAILABLE` ও একই localized বার্তা। `429` rate limit আলাদা; owner নিজের dashboard-এ status দেখবে। |
| **D5 — Email invite** | Email match হলেই access, নাকি explicit accept? | Target: expiring pending invite + explicit accept + `member_user_id` binding। Legacy active member না ভেঙে staged migration; pending legacy invite-এর expiry policy আগে জানাতে হবে। |
| **D6 — AI & privacy** | Team chat AI draft/memory পাবে কি? | V1-এ team thread-এ AI draft, automatic memory extraction ও RAG **off**। আলাদা explicit quiz topic ছাড়া chat content LLM-এ যাবে না। E2EE দাবি করা হবে না। |
| **D7 — Game competition** | Casual নাকি ranked? | V1 casual intra-team points/weekly leaderboard; কোনো অর্থ/পুরস্কার নয়। Ranked TvT পরে anti-farming ও eligibility policy সহ। |
| **D8 — Week/season** | Leaderboard সপ্তাহ কোন timezone-এ? | Backend-এ explicit UTC `period_start`; ভবিষ্যৎ team-level timezone হলে season table-এ snapshot। Display user locale-এ। |

---

## 5. Target Data & Identity Design

> নিচের SQL-গুলো **design sketch**, copy-paste migration নয়। চূড়ান্ত migration-এ online backfill, privilege order, existing consumer inventory এবং rollback পরীক্ষা বাধ্যতামূলক।

### 5.1 First-class `teams` — সংক্ষিপ্ত V1, ভবিষ্যৎ-নিরাপদ identity

```sql
CREATE TABLE public.teams (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id    uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    name        text NOT NULL CHECK (
                    name = btrim(name) AND char_length(name) BETWEEN 2 AND 80
                ),
    handle      text UNIQUE CHECK (
                    handle IS NULL OR handle ~ '^[a-z0-9][a-z0-9-]{2,31}$'
                ),
    avatar_path text, -- arbitrary external URL নয়; approved Storage object path
    status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    archived_at timestamptz
);
```

- `owner_id UNIQUE` V1 cardinality enforce করে; `id` আলাদা থাকায় পরে owner বদলালেও game/invite/room identity স্থির থাকবে।
- Name/label edge-এ Unicode NFC normalize, control/bidi character বাদ এবং length check করবে। Handle lowercase ASCII; reserved names ও impersonation policy প্রযোজ্য।
- **Backward-compatible backfill:** existing `team_owner_id`-গুলোর জন্য `teams.id = team_owner_id` রাখা যায়। ফলে পুরোনো Desktop/Android client-এর `ownerId` নতুন resolver-এও কাজ করে। নতুন team-এ random `teams.id` হবে। Transition API DTO-তে `ownerId` হিসেবে `teams.id` alias দিলে server resolver সেটিকে `(team_id, actual owner_id)`-তে map করবে; random `team_id` সরাসরি legacy `team_access(p_owner, ...)`-এ পাঠানো যাবে না।
- `team_members.team_id` ও `conversations.team_id` nullable column হিসেবে যোগ → backfill → dual-read/write → validation → পরের contract phase-এ legacy `team_owner_id` অপসারণ। `messages` পরিবর্তন করে লাভ নেই, কারণ এটি `conversation_id` ধরেই room-এর সঙ্গে যুক্ত।
- Canonical key-তেও এক general room/team নিশ্চিত করতে online partial unique index যোগ করুন: `UNIQUE(team_id) WHERE channel_type = 'team' AND team_id IS NOT NULL` (TvT match room আলাদা `channel_type`/match scope)। Legacy unique index পাশাপাশি থাকবে; contract phase-এ পুরোনোটি সরাবেন।
- Legacy `conversations_team_owner_chk` ও `user_id='team:<owner>'` সামঞ্জস্যের জন্য transition চলাকালীন রাখুন; সব native client বাইরে যাওয়ার আগে hard cut নয়।

### 5.2 Membership lifecycle

`team_members`-এ প্রস্তাবিত অতিরিক্ত কলাম:

| কলাম | উদ্দেশ্য / invariant |
| --- | --- |
| `team_id uuid REFERENCES teams(id)` | Canonical tenant key। |
| `member_user_id uuid REFERENCES auth.users(id)` | Confirmed account-এর immutable binding; active membership-এ NOT NULL। |
| `status text` | `invited`, `active`, `expired`, `revoked`, `left`। |
| `invited_by uuid` | কে invite করেছে; client থেকে নেওয়া নয়। |
| `accepted_at timestamptz` | Code join বা explicit email accept-এর সময়। |
| `invite_expires_at timestamptz` | Pending email invite seat চিরকাল আটকে রাখতে পারবে না। |
| `source_invite_code_id uuid REFERENCES team_invite_codes(id) ON DELETE SET NULL` | Code-এ join করলে provenance; পরে expired code purge করলেও membership থাকবে। |

Constraints:

- `(team_id, email)` unique থাকবে pending email invite dedupe-এর জন্য; active row-তে normalized email হলো account snapshot, authorization key নয়।
- `(team_id, member_user_id)` partial unique (`WHERE member_user_id IS NOT NULL`) duplicate user membership ঠেকাবে।
- `status='active'` ⇒ `member_user_id IS NOT NULL AND accepted_at IS NOT NULL`।
- Owner আলাদা `teams.owner_id`-এ থাকবে; roster DTO owner + members compose করবে। Owner-কে member হিসেবে আবার insert করা নিষিদ্ধ।
- Existing confirmed email match থেকে একমাত্র unambiguous user-কেই bind করবেন; duplicate/ambiguous account থাকলে অনুমান করে bind না করে migration report-এ রাখুন।
- Seat API তিনটি সংখ্যা আলাদা দেখাবে: `activeMembers`, `pendingInvites`, `seatsUsed = 1 + active + unexpiredPending`।

### 5.3 Secure invite tables

```sql
CREATE TABLE public.team_invite_codes (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    team_id        uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
    created_by     uuid NOT NULL REFERENCES auth.users(id),
    code_digest    bytea NOT NULL UNIQUE,       -- keyed HMAC; plaintext নয়
    digest_version smallint NOT NULL,
    label          text CHECK (char_length(label) <= 80),
    role           text NOT NULL CHECK (role IN ('Developer', 'Reviewer', 'Viewer')),
    max_uses       integer NOT NULL CHECK (max_uses BETWEEN 1 AND 100),
    use_count      integer NOT NULL DEFAULT 0 CHECK (use_count BETWEEN 0 AND max_uses),
    expires_at     timestamptz NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now(),
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days'),
    last_used_at   timestamptz,
    revoked_at     timestamptz,
    revoked_by     uuid REFERENCES auth.users(id)
);

CREATE TABLE public.team_invite_redemptions (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    invite_id      uuid NOT NULL REFERENCES public.team_invite_codes(id) ON DELETE CASCADE,
    team_id        uuid NOT NULL REFERENCES public.teams(id) ON DELETE CASCADE,
    user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    request_id     uuid NOT NULL,
    member_id      uuid REFERENCES public.team_members(id),
    consumed_use   boolean NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (invite_id, user_id),
    UNIQUE (user_id, request_id)
);

CREATE INDEX team_invite_codes_active_idx
    ON public.team_invite_codes (team_id, expires_at DESC)
    WHERE revoked_at IS NULL;
```

- `team_invite_redemptions` valid redemption/no-op-এর durable receipt; একই `requestId` retry একই ফল পাবে। ভিন্ন code-এ একই `(user_id, request_id)` হলে `409 REQUEST_ID_REUSED`।
- Team/code create-এর মতো অন্যান্য mutation-এর জন্য ছোট `team_mutation_receipts(user_id, operation, request_id, request_hash, resource_id, created_at)` রাখা যায়—এতে **plaintext code বা reusable secret response কখনোই নয়**। Code create সফল হলেও response হারালে একই `requestId` দ্বিতীয় code বানাবে না; plaintext পুনরুদ্ধার করা যায় না বলে safe `409 INVITE_SECRET_NOT_RETRIEVABLE` + `inviteId` দেবে, owner সেটি revoke করে নতুন code বানাবে। Team create-এ `UNIQUE(owner_id)` এবং revoke/leave-এর natural idempotencyও এই receipt-এর সঙ্গে মিলবে।
- একটি code এক user একবারই redeem করতে পারবে। Leave/remove-এর পর পুরোনো multi-use code দিয়ে বারবার seat cycling ঠেকাতে নতুন code/invite লাগবে; retry idempotency receipt থেকেই resolve হবে।
- Invalid guess-এর row/audit explosion করা হবে না; সেগুলো atomic rate-limit ও aggregated security metric-এ থাকবে।
- Expired code-এর metadata নীতিমালা অনুযায়ী (যেমন 30–90 দিন পরে) purge; security audit tombstone retention policy অনুসরণ করবে। Redemption receipt কমপক্ষে invite-এর সম্পূর্ণ active/expiry lifetime + retry window পর্যন্ত রাখতে হবে, নাহলে পুরোনো multi-use code আবার redeem হতে পারে। Code purge-এর আগে provenance FK `ON DELETE SET NULL` ও audit retention নিশ্চিত করতে হবে; সাধারণ mutation receipt-এর documented retry-TTL থাকবে।

### 5.4 Gap-free chat sequence ও unread

Timestamp display-এর জন্য ভালো, কিন্তু commit-order cursor নয়। প্রস্তাব:

- `conversations.last_message_seq bigint NOT NULL DEFAULT 0`।
- `messages.team_seq bigint` (শুধু team messages-এ populated), এবং unique `(conversation_id, team_seq) WHERE team_seq IS NOT NULL`।
- Chat retry-এর জন্য nullable `client_request_id uuid` + `request_hash bytea`, এবং unique `(conversation_id, sender_id, client_request_id) WHERE client_request_id IS NOT NULL`। `team_chat_post` room lock-এর **আগে ও পরে** receipt দেখবে; same request+hash হলে পুরোনো message ফেরত দেবে, ভিন্ন body হলে `409 REQUEST_ID_REUSED`। নতুন message-এই কেবল seq বাড়বে।
- `team_chat_post` room row `SELECT ... FOR UPDATE` করে `last_message_seq + 1` বরাদ্দ, message/receipt insert ও room update **একই transaction-এ** করবে। Room lock commit পর্যন্ত ধরে থাকায় `seq=2`, `seq=1` commit-এর আগে দৃশ্যমান হতে পারবে না; rollback হলে sequence update-ও rollback হবে।
- Existing team messages-এ `created_at, id` order-এ batch backfill; large shared `messages` table-এ এক transaction-এ অহেতুক rewrite/lock নয়। Partial index online strategy দরকার। প্রতিটি room-এর জন্য write gate/room lock + high-water mark ছাড়া seq writer চালু নয়: প্রথমে legacy rows ও সেই সময়ের in-flight writes settle/catch-up করে `last_message_seq` বসাতে হবে, তারপর room-কে `seq_ready` করতে হবে; নাহলে backfill ও নতুন insert একই seq নিতে পারে।
- **Initial history:** `beforeSeq`/empty → newest N, response oldest-first + `hasMoreBefore`।
- **Incremental sync:** `afterSeq` → `team_seq > afterSeq ORDER BY team_seq ASC LIMIT N`; অর্থাৎ newest N নয়, **পরবর্তী oldest missing N**। `hasMore=true` হলে client catch-up loop চালাবে—১০০০ backlog-এও gap থাকবে না।
- `messages(sender_id, created_at DESC)` index যোগ করুন; DB 30/min check backstop থাকবে, atomic edge limit primary।
- Unread-এর জন্য `team_room_reads(team_id, user_id, last_read_seq, updated_at)`; unread count `last_message_seq - last_read_seq` নয়, বরং আসল unread/self-message policy অনুযায়ী server computation। V1-এ `COUNT(team_seq > last_read_seq AND sender_id IS DISTINCT FROM user_id)` নিরাপদ; index সীমিত room size-এ পর্যাপ্ত। Client কেবল সফলভাবে sync করে visible/rendered সর্বোচ্চ contiguous seq পাঠাবে—room summary-এর `last_message_seq` অন্ধভাবে read বসানো যাবে না; server cursor monotonic ও room high-water mark-এর বেশি নয় রাখবে।

---

## 6. Secure Invite Code — Cryptography, Transaction ও API

### 6.1 Code ও digest format

1. **Generation কেবল core edge-এ:** Web Crypto `crypto.getRandomValues`; browser-এর `secureRandomToken` trust boundary-তে নয়।
2. **Entropy:** copy-first UX-এ অন্তত 80 bits; প্রস্তাবিত **100 bits = 20 Crockford Base32 characters**। উদাহরণ format: `SAT1-XXXXX-XXXXX-XXXXX-XXXXX` (`1` = digest/format version)।
3. **Canonicalization:** trim, uppercase, separator বাদ; Crockford-এর `O→0`, `I/L→1` mapping শুধু documented decoder-এ। Canonical length/alphabet বাদে কিছু accept নয়।
4. **Keyed digest:** `HMAC-SHA256(secret_pepper_v1, "supremeai:team-invite:v1:" || canonical_code)`। High-entropy token-এ slow bcrypt/Argon2 দরকার নেই; indexed HMAC lookup দ্রুত এবং expensive-hash CPU-exhaustion আক্রমণের সুযোগ এড়ায়।
5. **Pepper:** core secret manager/environment binding-এ; DB-তে নয়। Pepper missing হলে create/join **503 fail-closed**, unsalted fallback নয়। Rotation-এ `SAT2` + `digest_version=2`; সর্বোচ্চ 7-day expiry শেষে পুরোনো pepper অপসারণ।
6. **Plaintext DB-তেও পাঠানোর প্রয়োজন নয়:** Edge digest হিসেবে RPC `team_invite_code_create(..., p_digest, p_version)` বা `team_invite_code_redeem(p_user, p_digest, ...)` ডাকবে। SQL log/PostgREST payload-এ raw code না যাওয়ার আক্রমণপৃষ্ঠ কমে।
7. **One-time reveal:** Create response-এ `Cache-Control: no-store`; plaintext একবারই দেখানো হবে। List endpoint কেবল id/label/hint/role/uses/expiry/status দেবে।
8. **No secret persistence:** Code localStorage, Zustand persisted slice, analytics, error report, request log বা query string-এ নয়। Optional share link হলে URL fragment ব্যবহার ও read-এর সঙ্গে সঙ্গে `history.replaceState` দিয়ে strip; V1 manual copy + optional QR যথেষ্ট।

> Existing `/api/share` token pattern reuse করা যাবে না—সেটি নিজের comment অনুযায়ী unsigned/unencrypted stateless base64url (`core routes/share.ts:7-15`)।

### 6.2 Entitlement ও atomic seat invariant

**Canonical source:**

- Verified `/auth/me` session result/cache-এ server-asserted `plan` সংরক্ষণ করুন।
- Core `plans_ssot.py`-এর `LIMIT_FIELDS` ও Control Plane `plans.catalog` schema-তে `max_seats` যোগ করুন; public DTO-তে `maxSeats` map করুন। Code fallback values এক shared versioned contract থেকে আসবে।
- Enterprise negotiated seats লাগলে audited server-side entitlement override; client-এর `tier/maxSeats` কখনো গ্রহণযোগ্য নয়।
- Catalog/identity unavailable হলে UI `UNKNOWN` এবং create/invite disabled; server mutation safe default Free অথবা policy অনুযায়ী `503`। **Pro fallback নিষিদ্ধ।**

**একই guard সব mutation-এ:**

```text
team_reserve_member(team_id, actor, candidate, effective_seat_limit):
  lock teams row FOR UPDATE                 # একই lock order: team → invite → user-cap → member
  assert team active and caller permitted
  seats = 1 + count(active + unexpired_pending members)
  assert seats < effective_seat_limit
  insert/reactivate member
  write audit event in same transaction
```

- Edge trusted resolver থেকে `effective_seat_limit` RPC-তে যাবে; এটি client-controlled নয়। Strict billing concurrency দরকার হলে entitlement version-ও transaction-এ যাচাই/record হবে।
- Email invite এবং code redemption উভয়ই এটি ডাকবে। Code-এর `max_uses` হলো upper bound, seat reservation নয়; 5-use code থাকলেও শেষ seat আগে পূর্ণ হলে পরের join `INVITE_UNAVAILABLE` পাবে।
- Code create/revoke-ও একই `team → invite` lock order মানবে; active-code cap team lock-এর ভেতরে count+insert করবে। Join/accept-এর 25-team user cap কঠোর রাখতে team/invite lock-এর পরে user-keyed advisory transaction lock নিয়ে active joined-team count করবে; leave/remove-ও একই user lock নেবে, যাতে ভিন্ন team-এ parallel join cap অতিক্রম না করে।
- Plan downgrade-এ existing members স্বয়ংক্রিয়ভাবে বের করা হবে না; নতুন invite/join বন্ধ, owner-কে over-limit state ও grace/removal action দেখানো হবে।
- সব core mutation RPC-তে সরানোর পর এবং অন্য consumer inventory শেষে `team_members/teams/team_invite_codes`-এ direct service-role table DML revoke করে শুধু SECURITY DEFINER RPC রাখা লক্ষ্য। আগে revoke করলে বর্তমান production route ভেঙে যাবে।

### 6.3 Redemption transaction

```mermaid
sequenceDiagram
    participant U as Signed-in User
    participant P as Pages Relay
    participant E as Core Team Route
    participant R as Atomic Rate Limiter
    participant D as Supabase RPC

    U->>P: POST /api/user/team/join {code, requestId}
    P->>E: Bearer + JSON body
    E->>E: Verify core session + UUID; bounded body; normalize code; HMAC digest
    E->>R: consume(userId, clientIp/IPv6-prefix)
    R-->>E: allowed / 429 (+ risk-based captcha policy)
    E->>D: redeem(p_user, p_digest, p_version, p_requestId, p_seat_limit)
    D->>D: active/confirmed user + request receipt check
    D->>D: lookup digest → lock team → lock invite → recheck all states
    D->>D: existing member no-op OR seat check + insert member + redemption + use_count + audit
    D-->>E: joined | alreadyMember | unavailable
    E-->>U: 200 team summary OR identical 422 INVITE_UNAVAILABLE
```

**গুরুত্বপূর্ণ rules:**

- `p_user` কখনো request body থেকে নয়; verified session থেকে। RPC নিজেও `confirmed_at/email_confirmed_at`, `banned_until`, `deleted_at` guard করবে।
- Digest lookup-এর পর team পাওয়া গেলেও lock order সবসময় `team → invite → user-cap → member`; team missing হলে একই unavailable outcome। Receipt-এর early read কোনো lock ধরে রাখবে না।
- Lock নেওয়ার পর `revoked_at`, `expires_at > now()`, `use_count < max_uses`, team status, seat এবং existing membership আবার যাচাই বাধ্যতামূলক।
- Valid code-এ already active member হলে `200 alreadyMember`, `use_count` বাড়বে না; durable request receipt থাকবে। পুরোনো redemption দিয়ে leave/revoke history থাকলে rejoin নীতি D4/D5 অনুযায়ী বন্ধ।
- Expected business outcomes exception/log flooding না করে typed outcome হিসেবে ফেরানো ভালো। Core client-এর কাছে raw PostgREST error message expose করবে না; internal reason শুধু sanitized server metric-এ।

### 6.4 API surface (existing wildcard relay-এর ভেতরেই)

| Method ও path | কাজ | Authorization / idempotency |
| --- | --- | --- |
| `POST /api/user/team/create` | Team profile/create | Confirmed user, one owned team, `max_seats >= 2`, body `requestId`। |
| `GET /api/user/team/mine` | Owned + joined team summaries | Signed-in user; auth-scoped/no shared GET dedup। |
| `PATCH /api/user/team/:teamId/profile` | Name/handle/avatar/archive | Active Owner only। |
| `POST /api/user/team/:teamId/invites` | Code create | Owner; `{label, role, maxUses, expiresInSeconds, requestId}`; one-time code return। |
| `GET /api/user/team/:teamId/invites` | Active + recent codes | Owner only; no plaintext/digest। |
| `DELETE /api/user/team/:teamId/invites/:inviteId` | Revoke | Owner + same-team invite; idempotent। |
| `POST /api/user/team/join` | Code redeem | Confirmed non-guest user; `{code, requestId, captchaToken?}`। |
| `POST /api/user/team/:teamId/leave` | Leave team | Active non-owner member; idempotent; active game consequence নির্ধারিত। |
| `POST /api/user/team/:teamId/invitations/accept` | Email invite accept | Bound/confirmed email user; explicit acceptance phase। |
| `GET /api/user/team/chat/:teamId` | Initial/incremental chat | `beforeSeq` বা `afterSeq&limit`, active member only। |
| `POST /api/user/team/chat/:teamId` | Idempotent message send | Active non-Viewer member; `{text, requestId}`; existing same-key message ফেরত দেয়, নতুন seq একবারই বরাদ্দ। |
| `POST /api/user/team/chat/:teamId/read` | Read cursor | `{lastReadSeq}` monotonic/clamped; client unread count trust নয়। |

- Legacy `GET/POST/PATCH/DELETE /api/user/team*` native client compatibility-এর জন্য থাকবে, কিন্তু ভেতরে একই service/RPC ব্যবহার করবে।
- নতুন POST-এ body `requestId` ব্যবহার করলে Pages seam বদলানো ছাড়াই idempotency পাওয়া যায়। Standard `Idempotency-Key` চাইলে `config/edge-backend-seam-contract.json`, public relay, core mirror ও উভয় tests একসাথে বদলাতে হবে।
- Body caps: join/code management প্রায় 8 KiB, chat 32 KiB (4,000 Unicode characters UTF-8 + envelope ধরে), game action 16 KiB; actual UTF-8 bytes stream করে গুনতে হবে, `Content-Length`-এর ওপরই ভরসা নয়।
- সব sensitive response `Cache-Control: no-store`। Cross-tenant team/member/game read-এ `404` যাতে resource existence leak না হয়। Cookie-based auth সমর্থিত হলে CSRF/SameSite/Origin policy আলাদা যাচাই; CORS authentication নয়।

### 6.5 Abuse controls ও audit

**Initial safe defaults—Control Plane থেকে tunable, code-এ কঠোর upper bounds সহ:**

| Surface | প্রস্তাবিত guard |
| --- | --- |
| Code create | 10/hour/owner + সর্বোচ্চ 10 active code/team; expiry 15 মিনিট–7 দিন (default 24h), max uses 1–100 (default 5)। |
| Join failures | 5/10 min/user + 20/10 min/IP (IPv6 `/56`) + daily account/IP cap; office NAT-এর জন্য user ও IP আলাদা bucket। |
| Join success / hopping | 10/day/user এবং সর্বোচ্চ 25 active joined teams/user—product telemetry দিয়ে পরে সমন্বয়। |
| Risk challenge | Web-এ পরপর 3 failure-এর পর Turnstile; Tauri/Android-এ unsupported embedded captcha-কে hard requirement না বানিয়ে account/IP throttling ও platform-appropriate challenge। |
| Team reads / chat | 120/min/user reads; existing 30/min/user chat backstop + edge token bucket/fixed window। |

- Core-এর Redis atomic helper (`atomic_window_incr`) single-operation TTL semantics দেয়, কিন্তু default failure mode fail-open হতে পারে (`core/cache/rate_limit_atomic.py:93-105`)। Join/code create-এ `raise_on_failure=True`/explicit **fail-closed** policy ছাড়া ব্যবহার নয়। Edge TypeScript runtime Python module সরাসরি পায় না—বিদ্যমান authenticated core limiter endpoint, Cloudflare native binding, বা একই invariants-এর একটি shared edge limiter নির্বাচন করতে হবে। Live `rate_limits` table আছে, কিন্তু team-এর জন্য atomic RPC নেই; non-atomic table count reuse নয়।
- **Audit করবেন:** team create/archive, code create/revoke, successful join/already-member no-op (low detail), email accept, role change, remove/leave, lockout anomaly, game settlement।
- **Audit-এ রাখবেন না:** raw code, digest, bearer token, message body, quiz correct answer বা অপ্রয়োজনীয় full request payload। `requestId`, team/invite/user ID, outcome ও policy version যথেষ্ট।
- Success mutation ও audit একই DB transaction-এ; invalid brute-force প্রতিটি row না লিখে aggregated counter/alert। IP retention ও pseudonymization privacy policy অনুসরণ করবে।

---

## 7. Universal Inbox Integration Design

### 7.1 Contract-এ non-breaking thread capability

`InboxAdapter` message-centric রেখে team-কে জোর করে `body: string`-এ ঢোকানো যাবে না। Proposed contract shape:

```ts
export type ChannelType =
  | 'gmail'
  | 'telegram'
  | 'whatsapp'
  | 'messenger'
  | 'instagram'
  | 'team';

export type ChannelMode = 'cloud-oauth' | 'local-webview' | 'core-api';

// Existing InboxAdapter-এর common অংশ; বর্তমান adapters source-compatible থাকবে।
export interface InboxChannelAdapter {
  readonly channel: ChannelType;
  readonly mode: ChannelMode;
  isAvailable(): Promise<InboxAvailability>;
  list(opts?: InboxListOptions): Promise<InboxItem[]>;
}

export interface InboxAdapter extends InboxChannelAdapter {
  readonly entityKind?: 'message';
  detail(id: string): Promise<InboxItemDetail>;
}

export interface ThreadInboxItem extends InboxItem {
  readonly entityKind: 'thread';
  readonly threadId: string;
  readonly unreadCount: number;
  readonly canSend: boolean;
}

export interface InboxThreadMessage {
  id: string;
  seq: number;
  senderLabel: string;
  mine: boolean;
  createdAt: string;
  kind: 'text' | 'game_challenge' | 'game_result' | 'system';
  text: string;
  gameId?: string;
}

export interface ThreadInboxAdapter extends InboxChannelAdapter {
  readonly entityKind: 'thread';
  readonly capabilities: {
    send: true; // role-নির্ভর প্রকৃত অনুমতি item.canSend
    unread: true;
    aiDraft: false;
    memoryExtraction: false;
  };
  list(opts?: InboxListOptions): Promise<ThreadInboxItem[]>;
  thread(id: string, cursor?: { beforeSeq?: number; afterSeq?: number; limit?: number }): Promise<{
    messages: InboxThreadMessage[];
    latestSeq: number;
    hasMoreBefore: boolean;
    hasMoreAfter: boolean;
  }>;
  send(id: string, input: { text: string; requestId: string }): Promise<InboxThreadMessage>;
  markRead(id: string, lastReadSeq: number): Promise<void>;
}

export type AnyInboxAdapter = InboxAdapter | ThreadInboxAdapter;
```

- Registry `AnyInboxAdapter` ধরবে এবং `isThreadAdapter(a): a is ThreadInboxAdapter` type guard দিয়ে panel generic thread pane বেছে নেবে। আলাদা base রাখায় team adapter-কে অর্থহীন message `detail()` বানাতে হবে না; existing message adapters-এর method signature অপরিবর্তিত। UI channel-specific **fetch** জানবে না; thread protocol জানবে।
- `UniversalInboxPanel.tsx` নিজস্ব union বাদ দিয়ে canonical `ChannelType` import/re-export করবে।
- `GatewaySocialChannel` আর `Exclude<ChannelType,'gmail'>` নয়; স্পষ্ট `'telegram' | 'whatsapp' | 'messenger' | 'instagram'` হবে।
- `TeamInboxAdapter` direct storage token + `GatewayChannelAdapter` ব্যবহার না করে `teamService`/`apiClient` ব্যবহার করবে; ফলে refresh, Tauri native fetch, timeout ও common error handling পাওয়া যাবে।
- `InboxListOptions.cursor` ও `InboxItem.unread` বাস্তবে wire করতে হবে; team summary-তে `unreadCount` যোগ এবং tab badge **item count বনাম unread count** আলাদা করতে হবে।

### 7.2 UI composition ও একক sync owner

- `UnifiedListEntry`-তে `kind: 'thread'` যোগ হবে। **All Chats**-এ প্রতিটি team room একটি entry: team name, last sender display name, last message snippet, timestamp ও unread badge। **Teams** tab-এ শুধু team rooms।
- Teams header-এ **Create Team**, **Join with Code**, এবং owner হলে **Manage / Invite Code** action থাকবে। Empty state-এও এই দুটি primary action দৃশ্যমান থাকবে।
- `TeamChatPanel`-এর ভেতরের room tabs বাদ দিয়ে reusable `TeamConversationView(teamId)` তৈরি হবে। Universal Inbox নির্বাচিত room-কে এটি render করবে; Settings-এর `UserTeamView` roster/code management রাখবে এবং একই conversation capability reuse বা canonical Inbox-এ deep-link করবে—দুটি স্বাধীন polling engine নয়।
- `useTeamChatStore` (বা সমতুল্য একক store) প্রতি `teamId`-তে messages, seq cursor, pagination, send pending ও polling lease রাখবে। Logout/account reset-এ সব in-memory state ও in-flight request abort/clear হবে।
- **Polling:** active visible thread-এ completion-এর পর `setTimeout` (overlapping `setInterval` নয়), normal 5s; error-এ bounded exponential backoff + jitter; `document.hidden`-এ pause; room switch/unmount-এ `AbortController`; post/game action-এর পরে অবিলম্বে sync। Room summary 30s বা ETag/revision change-এ refresh—সব channel 5s-এ poll নয়।
- প্রায় 1,000 concurrent active viewer-এ 5s poll ≈ 200 req/s; তাই single-flight, small delta response, server cache/ETag এবং QPS metric launch-এর আগে মাপতে হবে।
- Team detail-এ Gmail-style mailto/bridge button, external AI Draft বা automatic memory button থাকবে না। Team composer-এ Send চাপলে user-এর সেই message-ই team RPC-তে যাবে।
- `apiClient` GET dedup key-তে raw token বা অপ্রয়োজনীয় browser-side HMAC নয়; verified non-secret `userId` (থাকলে) + monotonically বাড়ানো `authGeneration` যোগ হবে। Login/logout/account switch-এ generation বাড়বে ও পুরোনো inflight request abort/map-clear হবে। এটি না হওয়া পর্যন্ত team GET-এ `skipDedup: true`।
- Roster PII persistent cache এড়িয়ে memory-first রাখা ভালো; existing reset cleanup বজায় রাখুন। Plaintext code শুধু modal state-এ; close-এ clear। Copy ব্যর্থ হলে selectable manual fallback—Tauri/Android clipboard smoke test সহ।
- সব নতুন label/error/game copy `en.ts` ও `bn.ts`-এ; server stable error code পাঠাবে, client localized message বানাবে। Date/number/expiry locale-aware, keyboard/focus trap/ARIA live announcement এবং reduced-motion সমর্থিত হবে।

---

## 8. Mini Games — Server-Authoritative Design

### 8.1 দুই repo-তে দায়িত্ব

- **Public repo:** view-only contracts, board/quiz rendering, animation/accessibility, service call। Client কখনো winner, score, turn, random answer বা full game state পাঠাবে না।
- **Core repo:** deterministic game engine, input schema, per-player redacted view, challenge lifecycle, AI quiz generation/validation, rate limits।
- **Supabase RPC:** tenant/participant check, row lock/CAS, revision, deadline, idempotency, append-only event এবং exactly-once result settlement। Rules engine-এর দ্বিতীয় SQL কপি বানিয়ে drift বাড়ানো উচিত নয়।

### 8.2 `team_a/team_b` কলামের বদলে normalized model

```mermaid
erDiagram
    TEAMS ||--o{ TEAM_GAMES : context
    TEAM_GAMES ||--|{ TEAM_GAME_SIDES : has
    TEAM_GAME_SIDES ||--|{ TEAM_GAME_PARTICIPANTS : snapshots
    TEAM_GAMES ||--o{ TEAM_GAME_EVENTS : appends
    TEAM_GAMES ||--o{ TEAM_GAME_PLAYER_RESULTS : settles_once
```

| Table | গুরুত্বপূর্ণ কলাম / কাজ |
| --- | --- |
| `team_games` | `id`, `context_team_id`, `conversation_id`, `game_type`, `mode` (`intra_team`/`team_vs_team`), `engine_version`, `status` (`preparing`, `challenged`, `active`, `completed`, `declined`, `cancelled`, `expired`), private `state jsonb`, `revision`, `current_participant_id`, `challenge_expires_at`, `turn_deadline_at`, `winner_side`, timestamps। |
| `team_game_sides` | `(game_id, side_index)` PK, `team_id`, match `score`। Intra-team 1v1-এ দুই side-এ একই `team_id`; TvT-তে ভিন্ন; quiz-এ প্রতি player আলাদা side বা team side—engine metadata নির্ধারণ করবে। |
| `team_game_participants` | `(game_id, user_id)` PK, `side_index`, `seat_role`, display snapshot, joined-at। Match শুরুর roster **snapshot**; পরে team roster বদলালে ongoing match না বদলায়। |
| `team_game_events` | `(game_id, seq)` PK, `actor_id`, `action_id`, `request_hash`, `event_type`, private `payload`, `created_at`; `UNIQUE(game_id, actor_id, action_id)`। Replay/audit/idempotency receipt; সরাসরি client SELECT নয়। |
| `team_game_player_results` | `(game_id, user_id)` PK, `team_id`, `period_start`, `outcome`, `points`, `engine_version`, `settled_at`। Leaderboard double-settlement রোধের idempotency anchor। |

- TvT team leaderboard এলে `team_game_side_results(game_id, side_index)` একই settlement transaction-এ যোগ হবে; sides ইতোমধ্যে team-aware।
- `state jsonb` কখনো client DTO নয়। Server `buildGameView(fullState, viewerId)` দিয়ে redacted discriminated union (`TicTacToeView | RpsView | QuizView`) পাঠাবে, সাথে `revision`, `serverNow`, `deadline`।
- সব game table RLS enabled, client privileges নেই; এমনকি service-role direct table DMLও সরানোর লক্ষ্য—শুধু typed RPC surface।

### 8.3 Game API ও atomic move commit

সব route existing `/api/user/team/*` wildcard relay-এর ভেতরে থাকবে; সব mutation body-তে `requestId/actionId`, strict schema এবং session-derived actor থাকবে। কোনো endpoint-ই full `state`, hidden choice বা answer key ফেরত দেবে না।

| Method ও path | কাজ / মূল body | Authorization ও response |
| --- | --- | --- |
| `POST /api/user/team/:teamId/games` | `{requestId, gameType, opponentId?, config}` | Active chat/game-eligible member; canonical pair/team cap check; challenge card + `gameId`। Quiz হলে `preparing`। |
| `GET /api/user/team/games/:gameId` | Query নয়; ছোট snapshot poll | Current active room/match ACL + participant/spectator policy; viewer-redacted discriminated view + `revision/serverNow/deadline`। Removed/banned account পড়তেও পারবে না। |
| `POST /api/user/team/games/:gameId/lifecycle` | `{requestId, expectedRevision, type}`; type = `accept`/`decline`/`cancel`/`resign` | Role-specific participant/challenger check; atomic roster snapshot বা forfeit/terminal settlement। |
| `POST /api/user/team/games/:gameId/actions` | নিচের move/choice/answer envelope | Active snapshot participant; CAS + idempotent receipt + redacted next view। |
| `GET /api/user/team/:teamId/games/leaderboard?periodStart=YYYY-MM-DD` | UTC weekly period | Active team member; settled results থেকে read, কখনো পড়ার সময় points লেখা নয়। |
| `POST /api/user/team/games/:gameId/report` | `{requestId, reasonCode, details?}` | Quiz participant; bounded text, no answer key in client log; moderation queue receipt। |

`POST /api/user/team/games/:gameId/actions` body:

```json
{
  "actionId": "uuid-generated-per-intent",
  "expectedRevision": 7,
  "type": "place_mark",
  "payload": { "cell": 4 }
}
```

1. Core bounded body parse, strict Zod/JSON schema, session ও participant check এবং canonical `request_hash` তৈরি করে।
2. **Engine validate করার আগেই** `(gameId, actor, actionId)` receipt খুঁজবে। পাওয়া গেলে `request_hash` মেলানোর পর accepted result + সাম্প্রতিক redacted view ফেরত দেবে; ফলে response হারিয়ে retry করলে নতুন state-এ “invalid move” হয়ে যাবে না। ভিন্ন payload-এ একই key হলে `409 ACTION_ID_REUSED`।
3. Receipt না থাকলে engine-state RPC দিয়ে full private state পড়ে **core-এর একক pure deterministic engine** action validate করে।
4. Commit RPC canonical `room → game` ক্রমে `FOR UPDATE` নিয়ে lock-এর ভেতরে receipt আবার যাচাই করে (concurrent duplicate request), তারপর room/team relation, participant/status/deadline/current turn ও `expectedRevision` যাচাই করে।
5. একই transaction-এ next private state, `revision+1`, event/receipt, chat result/system reference এবং শেষ move হলে player results লিখবে। Client-supplied score/winner গ্রহণ করা হবে না।
6. Revision conflict-এ core আবার receipt check করে একই `actionId` দিয়ে সর্বোচ্চ 2–3বার fresh state-এ revalidate করতে পারে; turn ইতিমধ্যে বদলে গেলে `409 GAME_STATE_STALE`/`NOT_YOUR_TURN`। Client blind retry loop চালাবে না।
7. Removed/banned user নতুন action করতে পারবে না; ongoing match-এর জন্য forfeit/neutralization rule engine_version-এ সংরক্ষিত থাকবে।

- একাধিক resource ছোঁয়া game transaction-এর lock order `sorted team IDs → conversation room → game → results`। Unlocked pre-read কেবল IDs বের করার জন্য; lock নেওয়ার পরে game-এর team/room/revision আবার মিলিয়ে নিতে হবে। V1-এ **সব mutating action/lazy-timeout** সম্ভাব্য terminal result-এর জন্য আগে থেকেই `room → game` lock নেবে—message লাগবে কি না অনুমান করে `game → room` উল্টো order নয়। কম action-rate-এ এই ছোট serialization নিরাপদ; pure read কোনো row lock নেবে না।

> “সব move server-side validate” অর্থ PL/pgSQL-এই সব লিখতে হবে না। Core TypeScript engine server-side authority; DB RPC concurrency, authorization ও settlement authority। দুই জায়গায় rules duplicate করলে cheat-fix ও version drift কঠিন হয়।

### 8.4 Challenge ও chat card lifecycle

- `messages`-এ bounded `message_kind` ও `game_id` (অথবা সমতুল্য typed metadata) যোগ; message-এ game state নয়, শুধু reference ও neutral fallback text।
- Challenge create RPC context team row lock (ভবিষ্যৎ TvT-তে দুই team UUID sorted order) নিয়ে self-challenge, duplicate active pair ও per-team active game cap **lock-এর ভেতরে** যাচাই করবে; তারপর pending game + participants + chat card message + room seq **একই transaction-এ** লিখবে। Edge-এর pre-check শুধু UX, concurrency guard নয়। Challenge rate limit আলাদা থাকবে।
- States: `challenged → active → completed`; সেই সঙ্গে `declined/cancelled/expired`। Challenger accept-এর আগে cancel, receiver decline/accept; default challenge expiry 15 মিনিট।
- Chat card নিজে `gameId` দিয়ে redacted view নেবে; result card server-settled outcome দেখাবে। Display text raw HTML নয়; game metadata-তে script/URL render নয়।
- **Deadline correctness scheduler-এর ওপর নির্ভর করবে না:** প্রতিটি read/action RPC `now() >= deadline` হলে lock-এর ভেতরে lazy timeout/forfeit settle করবে; client countdown শেষে একবার sync করলেই ফল নির্ধারিত হবে—প্রতি সেকেন্ডে API call নয়। Minute-level pg_cron (`FOR UPDATE SKIP LOCKED`, bounded batch) idle challenge/turn-based cleanup-এর জন্য; দ্রুত quiz round-এর fan-out দরকার হলে core scheduler/Durable Object alarm, minute-cron নয়।

### 8.5 V1 গেমগুলোর সঠিক complexity

**A. Tic-tac-toe — প্রথম vertical slice**

- 2 participant, alternating turn, 9 cells, win/draw, server-chosen বা alternating starter।
- Retry-safe move, resign/timeout/draw, leaderboard settlement। Realtime ছাড়াই সম্পূর্ণ কার্যকর।

**B. Rock-Paper-Scissors — hidden simultaneous round**

- Turn-based নয়; দুজনের choice গোপনে জমা হয়, দুজনের পরে reveal। Best-of-1/3 config engine snapshot-এ।
- Player A choice থাকা অবস্থায় B-এর API view শুধু `opponentCommitted: true` দেখাবে—choice, event payload বা full state নয়।
- Server-কে trust না করার high-stakes competitive model এলে commit-reveal; casual V1-এ service-role-only private state + redaction যথেষ্ট, তবে response/event leak test বাধ্যতামূলক।

**C. AI Quiz — আলাদা Phase 4**

- Move request-এর ভেতর synchronous LLM call নয়। Match `preparing` থাকবে; async generation সফল হলে `challenged/active`, ব্যর্থ হলে curated question bank-এ bounded fallback বা সৎ unavailable state।
- V1 শুধু **single-correct MCQ**, free-text LLM grading নয়। Correct option/answer key private state-এ; round শেষ হওয়ার আগে API/log/analytics-এ নিষিদ্ধ।
- Topic user input length/allowlist/moderation bounded; system prompt-এ tools, team chat, user memory বা secrets নয়। Model output strict JSON schema: এক সঠিক উত্তর, distinct options, explanation, language, source/quality flags; ambiguity/duplicate বাদ।
- প্রতি team/user daily generation quota, cached approved question sets, model/token cost metric, prompt/model version record। “AI-generated” label ও **Report question** action।
- Server per-player option shuffle করে opaque `optionId` দেয়; score = correctness + policy-defined bounded speed bonus, সময় DB timestamp থেকে। Client stopwatch/score গ্রহণ নয়; tie rule deterministic।

**D. Bangla Wordle — V1 নয়**

- Grapheme cluster (`Intl.Segmenter('bn')`), NFC, যুক্তাক্ষর/হসন্ত, accepted-word dictionary, অভিধানের অধিকার ও daily fairness আলাদা কাজ। Turn-based হলেও “ছোট গেম” ধরে নেওয়া ঠিক নয়।

### 8.6 Leaderboard ও anti-farming

- Settlement transaction-এই `team_game_player_results` লিখুন; leaderboard read-এ আবার points increment নয়। Weekly query indexed `team_id + period_start` ব্যবহার করবে।
- Challenge create/accept/action/chat announcement আলাদা rate limits; একই pair/team-এর অস্বাভাবিক rapid rematch, self/alt-account pattern, account age/confirmed/MFA eligibility metric রাখুন।
- Casual V1-এ repeated-match points cap/cooldown যথেষ্ট হতে পারে; ranked TvT-তে separate rating, season, roster eligibility ও anti-collusion policy ছাড়া reward নয়।

---

## 9. Team vs Team (Phase 5) — এখন কী রাখবেন, পরে কী বাদ দেবেন

**এখনই রাখুন:** independent `teams.id`, `team_games.mode`, `team_game_sides.team_id`, roster-snapshot participants, `engine_version`, `period_start`, idempotent side/player results।

**পরে যোগ করুন:**

1. Owner/নির্ধারিত captain-এর direct private challenge—team handle বা single-use match code দিয়ে; public matchmaking আগে নয়।
2. উভয় owner/captain-এর acceptance, প্রতি side-এর min/max roster, challenge expiry, cancellation/forfeit rule।
3. Existing unique general team room TvT match room হিসেবে reuse নয়। Match-specific conversation/participant ACL বা match event channel লাগবে যেখানে দুই team-এর authorized snapshot members পড়তে পারে।
4. Side aggregate scoring, draw/tiebreak, season/team leaderboard, rematch cooldown ও collusion monitoring।
5. Tournament/league/bracket ও monetization সম্পূর্ণ আলাদা bounded context; V1 game table-এ tournament columns জমা রাখার দরকার নেই।

---

## 10. Realtime সিদ্ধান্ত — কেন V1 polling, পরে কী লাগবে

বর্তমান WebSocket bridge reuse করা যাবে না, কারণ:

- `/api/live` voice session এবং `/ws` admin/customer broadcaster আলাদা উদ্দেশ্যের; team/user topic subscription ACL নেই।
- Browser-এর কাছে core JWT আছে, Supabase JWT নয় (`team migration` ও core comment)। Table publication চালু করলেই secure browser subscription পাওয়া যায় না।
- Live catalog-এ team tables `supabase_realtime` publication-এ নেই।
- Cloudflare Pages production-এ local `server.ts` WebSocket server চলে না; disconnect-এর পরে missed-event resume protocol-ও নেই।

**V1:** `team_seq` + `game.revision` polling যথেষ্ট। Sequential delta sync, visibility pause, backoff এবং immediate post-action refresh দিন।

**Realtime spike-এর acceptance:** authenticated topic binding (`userId × teamId × role`), member remove-এ active subscription revoke, short-lived token exchange, redacted event only, reconnect `afterSeq/afterRevision` catch-up, connection/IP/user quotas, cross-platform origin policy এবং measured cost/QPS। সম্ভাব্য বাস্তবায়ন Supabase Realtime Authorization + secure token exchange অথবা core edge Durable Object/WebSocket/SSE—POC ছাড়া আগে থেকে একটি দাবি করা হবে না।

---

## 11. Threat Model ও বাধ্যতামূলক Controls

| Threat | প্রধান control | প্রমাণ / test |
| --- | --- | --- |
| Code brute-force ও status oracle | ≥80–100 bit CSPRNG, HMAC digest, user+IP atomic limits, captcha risk step, identical `422 INVITE_UNAVAILABLE`। | Distributed/concurrent limiter test; invalid/expired/revoked/full response body+status equality। |
| DB dump থেকে offline code cracking | Server-held pepper + keyed digest + high entropy; plaintext SQL/DB-তে নয়। | Schema/log snapshot-এ code অনুপস্থিত; pepper-missing fail-closed test। |
| Seat/maxUses race | Team-first row lock; email+code একই seat guard; invite lock ও conditional count। | 20 parallel joins, mixed email+code, downgrade; seats/maxUses কখনো অতিক্রম নয়। |
| Cross-tenant IDOR / service-role misuse | Session-derived `p_user`, RPC-এ owner/member check, cross-tenant 404, no direct client table grant, পর্যায়ক্রমে service-role DML revoke। | Disposable DB-তে A/B JWT + service-role negative tests। |
| Owner/role/self escalation | Strict member role allowlist; invite code-এর role কখনো `Owner` নয়; owner self-join নিষিদ্ধ; last owner/transfer rule। | Forged role/owner/body tests; local/prod contract parity। |
| Unconfirmed/banned/recycled email | RPC active-account guard; confirmed user-এর `member_user_id` binding; explicit pending/accept/expiry। | Unconfirmed, banned_until, deleted, email-change/recycle lifecycle tests। |
| Retry/double-click/replay | Body `requestId/actionId`, durable receipt, revision CAS, exact-once results। | Same key same response; same key different payload 409; duplicate settlement নয়। |
| Secret/PII leakage | `no-store`, one-time code reveal, no URL query/storage/log, redacted DTO, logout abort/clear, auth-scoped GET dedup। | Browser storage/cache/log inspection এবং দ্রুত account-switch test। |
| Game cheating / hidden-state leak | Core-only engine, redacted per-player view, server clock, participant/turn/deadline DB guard, event privacy। | Property/state-machine tests + every game state-এর serialization snapshot। |
| AI prompt injection / cost / answer leak | Topic isolation, no tools/memory, strict schema, curated fallback, quotas, MCQ deterministic grade। | Malformed/adversarial model output, timeout/cost cap, answer-redaction tests। |
| Body/message/game spam ও DB DoS | Streaming byte caps, user/IP/team quotas, indexed DB backstop, active-game/challenge caps। | Oversized chunked body, retry storm, slow request এবং EXPLAIN/index check (non-prod)। |
| XSS / UI spoofing / unsafe avatar | Plain text বা sanitized render, NFC/control-bidi policy, approved image Storage path/MIME/size; SVG/HTML নয়। | Malicious name/label/content/avatar fixtures। |
| Unauthorized realtime | Topic-level server authz, revocation, resume cursor; no full private state broadcast। | Member removal mid-socket, reconnect forgery ও cross-team subscription test। |

---

## 12. File-by-File Implementation Map

### 12.1 `supremeai-public` — thin UI, contracts ও relay

| পথ | পরিকল্পিত পরিবর্তন |
| --- | --- |
| `packages/contracts/inbox-adapter.ts` | Canonical `ChannelType`, `core-api`, optional thread capability/types; existing exports রাখুন। |
| `packages/contracts/team-games.*` + private `api-schemas/` | Versioned redacted game view/action JSON/TS contract; `verify-cross-repo-contracts.mjs`-এ parity assertion। |
| `src/adapters/inbox/teamAdapter.ts`, `registry.ts` | Thread adapter ও registration + tests। |
| `src/adapters/inbox/gatewayChannelAdapter.ts` | `GatewaySocialChannel` explicit social union; team এখানে ঢুকবে না। |
| `src/components/inbox/UniversalInboxPanel.tsx` | Duplicate type বাদ; `kind:'thread'` list/detail split; capability-aware AI/composer; dynamic localized metadata। |
| `src/components/inbox/TeamConversationView.tsx`, `TeamInboxActions.tsx`, `games/*` | Reusable thread view, Create/Join/Code actions, game cards/boards/leaderboard। |
| `src/components/user/UserTeamView.tsx`, `TeamChatPanel.tsx` | Roster + code management; chat-কে shared capability-তে refactor; async pending/error state ও নতুন test। |
| `src/services/teamService.ts`, `teamGameService.ts` | Typed endpoints, request/action IDs, cursor sync, localized error-code mapping; mock success নয়। |
| `src/stores/useTeamChatStore.ts`, `useCustomerStore.ts` | Single polling owner, reset/abort isolation; auth-scoped team state ও PII minimization। |
| `src/services/apiClient.ts` | Identity/account-generation-aware GET dedup ও reset hook (shared fix + tests)। |
| `src/locales/en.ts`, `src/locales/bn.ts` | সব নতুন copy উভয় ভাষায়; typed parity। |
| `supabase/migrations/<timestamp>_team_*.sql` | Existing live migration lineage-তে expand/backfill/contract, RPC ACL, indexes ও cleanup; একই DDL core-এ duplicate নয়। |
| `functions/api/user/team/[[path]].ts` | Same-prefix endpoints-এর জন্য wildcard যথেষ্ট; নতুন top-level path বানাবেন না। |
| `functions/_lib/edgeHelpers.ts`, `config/edge-backend-seam-contract.json` | শুধু standard idempotency/captcha **header** বাড়ালে; body IDs ব্যবহার করলে seam অপরিবর্তিত। |
| `src/server/routes/team.ts`, `server.ts` | In-memory production-drift অবসান/স্পষ্ট dev-only proxy সিদ্ধান্ত; নতুন feature এখানে duplicate নয়। |

### 12.2 `Supremeai-bd/supremeai` — core authority

| পথ | পরিকল্পিত পরিবর্তন |
| --- | --- |
| `infrastructure/edge-gateway/src/lib/userTeam.ts` | Hardcoded Pro/10 অপসারণ; entitlement resolver; সব mutation RPC; typed outcomes, no-store, bounded body, audit। |
| `.../lib/teamInviteCrypto.ts` | Versioned CSPRNG/Crockford/HMAC + test vectors; pepper fail-closed। |
| `.../lib/teamRateLimit.ts` (বা existing shared edge service) | Atomic user/IP/team buckets, IPv6 `/56`, explicit mutation fail-mode, Retry-After। |
| `.../lib/edgeRuntime.ts` | Verified plan propagation in session result/cache; reusable streaming body-limit/no-store helpers। |
| `.../routes/userTeam.ts`, `.../routes/teamGames.ts` | Explicit route registration, authz, captcha policy ও schemas; wildcard route ordering test। |
| `.../lib/games/*` | Pure deterministic engines, per-viewer redaction, property tests; quiz generation/validation worker। |
| `core/services/plans_ssot.py` + plan config | `max_seats` canonical field, validation, safe fallback ও public DTO parity tests। |
| Versioned DB/RPC contract + deploy smoke | Public migration lineage-এর required RPC signatures/capability version pin; expand migration applied না হলে নতুন flag সৎ `503/unavailable`, core-এ parallel migration নয়। |

**Cross-repo নীতি:** Core business logic public repo-তে নয়; implementation-এর সময় existing cross-repo patch protocol, atomic issue/file declaration এবং দুই পক্ষের contract/CI verification অনুসরণ করতে হবে। Core repo-র বর্তমান public visibility এই logical boundary দুর্বল করার অজুহাত নয়।

---

## 13. Verification ও Test Plan

> বর্তমান visible Supabase project production এবং branch নেই। তাই নিচের DB role/concurrency tests **local ephemeral Supabase/Postgres অথবা অনুমোদিত disposable branch** ছাড়া চালাবেন না।

| স্তর | বাধ্যতামূলক পরীক্ষা |
| --- | --- |
| SQL / RLS / RPC | Fresh DB-তে সব public+core migrations; `PUBLIC/anon/authenticated` execute/select denial; service-role direct DML policy; A/B tenant isolation; unconfirmed/banned/deleted accounts; owner-only roster/code; empty `search_path`। |
| Invite concurrency | একই code-এ 20 parallel redeem (`max_uses=5`), 3-seat team-এ mixed email+code joins, same/different requestId, leave/rejoin, revoke vs join, expiry boundary, plan downgrade, ভিন্ন teams-এ same-user parallel join vs 25-team cap। |
| Chat correctness | দুই concurrent transaction-এ intentional delayed commit; seq order ও visibility; identical display timestamps; concurrent same-requestId send একবারই insert, ভিন্ন body 409; 450+ messages incremental catch-up; older history pagination; monotonic/clamped read cursor। |
| Core unit/integration | Entitlement Free/Pro/Enterprise/unknown/override; body bytes; limiter failure mode; raw DB error redaction; HMAC rotation; audit atomicity; route registration। |
| Game engine | Random valid/invalid action sequences, never double move/winner overwrite, stale revision, replay receipt, hidden RPS choice, timeout/removed player, concurrent challenge vs terminal action/timeout (no deadlock), exactly-once weekly points। |
| AI quiz | Invalid JSON, duplicate options, multiple/no correct answer, prompt-injection topic, provider timeout/cost cap, fallback, option-ID mapping, pre-reveal answer leak। |
| Public unit/component | `teamAdapter.test.ts`, expanded `teamService`/relay tests, `UserTeamView.test.tsx`, `TeamConversationView.test.tsx`, `UniversalInboxPanel.test.tsx`, store race/abort/account-switch tests। |
| E2E | Playwright তিন isolated users: Owner A creates team/code; User B joins/chats/plays; User C cross-tenant/brute-force/removed-member denial; revoke/expiry/copy-once; EN+BN। |
| Native smoke | Tauri Desktop ও Android-এ apiClient session refresh, clipboard/manual code, Enter/IME composition, background/resume sync, older-client legacy ownerId compatibility। |

**Implementation gate commands (Node 24.12+):**

```sh
npm run typecheck
npm run typecheck:edge
npm run lint
npm run contract:verify
npm run test:coverage
npm run build:web
npm run test:e2e
```

Core side-এ তার own Vitest/Pytest, migration test, engine property suite ও deploy smoke চলবে। Coverage সত্য মনে রাখুন: public V8 gate components ধরে না, তাই component interaction ও E2E ঐচ্ছিক বলে বাদ দেওয়া যাবে না।

---

## 14. Migration, Rollout, Compatibility ও Observability

### Expand → Migrate → Contract

1. **Preflight:** existing teams/members/rooms inventory (owner-side safe counts), ambiguous emails, over-limit teams, native client version distribution, সব `team_members` service-role consumers এবং external Supabase deploy integration-এর owner/ledger নিশ্চিতকরণ।
2. **Expand:** `teams`, nullable `team_id`, invite tables, seq columns/indexes, নতুন RPCs; পুরোনো RPC/routes অক্ষত।
3. **Core first:** নতুন entitlement + atomic email invite + dual-read/write deploy; feature flags শুরুতে internal test accounts।
4. **Backfill:** existing owner IDs ধরে teams, memberships ও team-room seq batch-এ; dry-run mismatch report ছাড়া NOT NULL নয়।
5. **Revoke direct DML:** সব mutation RPC-তে গেলে ও tests pass করলে আলাদা migration।
6. **Public UI:** Create/Code → Inbox → Games; server capability response না মিললে control লুকানো/সৎ unavailable, mock নয়।
7. **Contract:** কমপক্ষে প্রয়োজনীয় native release compatibility window ও legacy traffic শূন্য/নিরাপদ হলে পুরোনো columns/signatures অপসারণ। Rollback মানে production-এ নতুন table drop নয়; feature flag off + backward-compatible reader।

### Flags ও operational metrics

- Flags: `team_create_v1`, `team_invite_codes_v1`, `team_inbox_v1`, `team_games_ttt_v1`, `team_games_rps_v1`, `team_ai_quiz_v1`, `team_realtime_experiment`। Emergency global kill switch game settlement-এর historical data মুছবে না।
- Metrics: plan source/unknown count, seat rejection ও **invariant violation=0**, code create/redeem/unavailable/429, redemption latency, polling QPS/bytes/catch-up depth, message lag, game conflict/retry/timeout, settlement duplicates=0, quiz cost/fallback/report rate।
- Logs-এ `requestId`, status class, team/game ID (policy অনুযায়ী pseudonymous), latency ও engine version; raw code, token, message body, hidden choice ও answer key কখনো নয়।
- Cleanup jobs: expired codes/pending email invites/challenges/games, rate-limit rows এবং audit retention; প্রতিটি job bounded batch + idempotent + alert সহ।

---

## 15. সংশোধিত Phasing, Effort ও Acceptance Gates

অনুমানগুলো **১ জন অভিজ্ঞ full-stack engineer-এর person-day range**, architecture-এর সঙ্গে পরিচিতি, code review/CI ও disposable test environment প্রস্তুত ধরে; App Store review বা অজানা production data cleanup অন্তর্ভুক্ত নয়।

| Phase | কাজ | বাস্তবসম্মত অনুমান | Exit gate |
| --- | --- | --- | ---: |
| **0 — Foundation** | Seat SSOT, core plan propagation, atomic email invite, `teams` expand/backfill design, RPC account/owner guards, chat seq/index, edge limits/body caps | **4–7 দিন** | Production-এ আর hardcoded Pro/10 নয়; mixed concurrency seat-safe; disposable A/B tests pass; legacy client অক্ষত। |
| **1 — Create + Invite Code** | Team create/profile, code create/list/revoke/join/leave, HMAC rotation, receipts, audit, EN/BN modal ও errors | **4–6 দিন** | একবার reveal, no secret storage/log, expiry/maxUses/seat/revoke race pass, generic oracle-safe error, native copy flow। |
| **2 — Inbox + Chat Sync** | Thread contract, adapter, generic detail view, unread, single polling store, auth-safe GET dedup, Settings reuse | **5–8 দিন** | All Chats + Teams কাজ করে; 450+ backlog/concurrent commit-এ no gap; কোনো duplicate poll বা automatic AI/RAG leak নেই। |
| **3 — Two deterministic games** | Game schema/RPC, Tic-tac-toe + RPS, challenge cards, deadlines, weekly leaderboard, abuse caps | **7–12 দিন** | Server-only rules/results, hidden state redaction, replay/stale/deadline tests, exactly-once leaderboard। |
| **4 — AI Quiz** | Async MCQ pipeline, schema/moderation/cache/fallback, quotas, quiz UI ও report | **4–7 দিন** | কোনো pre-reveal answer leak নয়; provider failure-এ সৎ fallback; cost cap ও deterministic scoring। |
| **5 — Team vs Team** | Captain/direct challenge, match ACL/room, side results, anti-farming | **7–12 দিন** | দুই real tenant-এর A/B isolation, roster snapshot, draw/forfeit/rematch policy ও team leaderboard। |
| **Realtime (optional)** | POC + token/topic ACL + resume + edge fanout | **2–3 দিন spike; তারপর 5–10 দিন** | Revocation/reconnect/QPS/cost proof; polling fallback অক্ষত। |

**Lean alternative:** D1-এ first-class team/ভবিষ্যৎ ownership একদম বাদ দিলে `team_profiles(team_owner_id PK)` দিয়ে Phase 0–1 কয়েক দিন কমানো যায়। কিন্তু TvT ও Team Create ইতোমধ্যে লক্ষ্য হলে পরে সব FK/RPC বদলানোর চেয়ে এখন ছোট `teams` entity + `owner_id UNIQUE` বেশি বাস্তবসম্মত ও কম অপচয়ের পথ।

### 15.1 Proposed GitHub Issue breakdown

এই audit থেকে **কোনো Issue তৈরি করা হয়নি**। D1–D8 অনুমোদনের পর standard issue form/`create_group_issue.py` দিয়ে নিচের ক্রম ব্যবহার করুন। প্রতিটি issue body-তে `group:step-X`, `seq:Y`, predecessor, নিচের touching-files blast radius, repo-উপযোগী ৩-স্তর verification, বাংলা code-comment নির্দেশ এবং **“গ্রুপ শেষে প্রতি affected repo-তে ১টি unified PR; মাঝপথে আলাদা PR নয়”** notice বাধ্যতামূলক। Cross-repo group হলে public/core PR পরস্পরের contract commit ও deploy order উল্লেখ করবে।

| Group / seq | Issue ও দায়িত্ব | Predecessor | Touching surface | Exit proof |
| --- | --- | --- | --- | --- |
| `step-0 / seq:1` | **Dynamic seat entitlement truth** — Core | নেই | `plans_ssot.py`, plan catalog schema, `edgeRuntime.ts`, `userTeam.ts` + tests | Free/Pro/Enterprise/unknown/override parity; hardcoded Pro/10 অপসারিত। |
| `step-0 / seq:2` | **Team/member/chat expand migration** — Public SQL | `0/1` field contract | নতুন `supabase/migrations/*team_identity*`, `*team_chat_seq*`; disposable SQL tests | `teams/member_user_id`, atomic seat guard, owner/account check, seq+send receipt+indexes; backfill dry-run। |
| `step-0 / seq:3` | **Legacy core team route hardening** — Core | `0/1`, `0/2` | `userTeam.ts`, `routes/userTeam.ts`, edge body/limit/audit helpers | সব mutation RPC, legacy ownerId resolver, cursor/read API, mixed invite+join concurrency ও A/B tests। |
| `step-0 / seq:4` | **Public client isolation ও dev drift** — Public | `0/3` API contract | `teamService.ts`, `apiClient.ts`, `useCustomerStore.ts`, `src/server/routes/team.ts` + tests | Account-switch/abort/reset pass; local route production authority নয়; native legacy client অক্ষত। |
| `step-1 / seq:1` | **Invite code schema + atomic redemption RPC** — Public SQL | `step-0` complete | `*team_invite_codes*`, `*team_mutation_receipts*`, ACL/retention tests | CSPRNG-digest lookup contract, maxUses/seat/user-cap/revoke/expiry races ও oracle-safe outcomes pass। |
| `step-1 / seq:2` | **Create/code/join/leave Core API** — Core | `1/1` | `teamInviteCrypto.ts`, `routes/userTeam.ts`, `lib/userTeam.ts`, limiter/audit | Pepper fail-closed/rotation, bounded body, one-time reveal, receipts ও distributed limits pass। |
| `step-1 / seq:3` | **Create / Join / Manage Team UI** — Public | `1/2` | `UserTeamView.tsx`, `TeamInboxActions.tsx`, services/store, EN/BN dictionaries | Copy-once/revoke/join/leave/error localization; Web/Tauri/Android smoke ও E2E। |
| `step-2 / seq:1` | **Thread contract, adapter ও single sync store** — Public | `1/3` | `inbox-adapter.ts`, `teamAdapter.ts`, `registry.ts`, `useTeamChatStore.ts` | Explicit social union, gap-free catch-up, single-flight/backoff/abort, monotonic read tests। |
| `step-2 / seq:2` | **Universal Inbox thread UI + Settings reuse** — Public | `2/1` | `UniversalInboxPanel.tsx`, `TeamConversationView.tsx`, `TeamChatPanel.tsx`, EN/BN, E2E | All Chats/Teams tabs, unread badge, history, Viewer read-only; কোনো duplicate poll বা auto AI/RAG নয়। |
| `step-3 / seq:1` | **Game persistence/RPC + deterministic engines** — Public SQL + Core paired contract | `step-2` complete, D7/D8 confirmed | Game migration, `core .../lib/games/*`, shared versioned schemas | Normalized sides/snapshot, property tests, room→game CAS/receipts, redaction ও exactly-once settlement। |
| `step-3 / seq:2` | **Tic-tac-toe + RPS API/lifecycle** — Core | `3/1` | `routes/teamGames.ts`, challenge/deadline/leaderboard services | Challenge cap/expiry, lazy timeout, hidden RPS, replay/stale/removed-player tests। |
| `step-3 / seq:3` | **Chat game cards, boards ও leaderboard UI** — Public | `3/2` | `components/inbox/games/*`, `teamGameService.ts`, EN/BN, Playwright | ৩-user match/retry/resign/history E2E; client কখনো score/winner পাঠায় না। |
| `step-4 / seq:1` | **AI Quiz generation + game API** — Public SQL + Core paired contract | `step-3` complete, cost budget approved | Approved-question cache/job migration, quiz worker/validator/quota, redacted quiz API | Adversarial output/timeout/fallback/cost cap, answer-leak suite ও deterministic tie rule। |
| `step-4 / seq:2` | **AI Quiz player UI + report flow** — Public | `4/1` | Quiz components/service, option-ID mapping, EN/BN, report action, E2E | Pre-reveal answer নেই, accessible timer/round sync, fallback/report flow pass। |
| `step-5 / seq:1` | **Direct Team-vs-Team authority + match ACL** — Public SQL + Core paired contract | `step-3` complete; ranked/eligibility policy approved | Match room/participant ACL migration, TvT routes, roster snapshot ও side settlement | দুই tenant-এর captain accept, cross-team ACL, draw/forfeit/rematch/anti-collusion proof। |
| `step-5 / seq:2` | **TvT challenge/match/team leaderboard UI** — Public | `5/1` | TvT challenge/match components, service/contracts, EN/BN, multi-tenant E2E | Private direct challenge, snapshot roster, live/polled score ও polling fallback pass। |

Realtime কোনো V1 group-এর অন্তর্ভুক্ত নয়; আলাদা approved spike-এর POC সফল হলে নতুন group তৈরি হবে। `step-4` বিলম্বিত হলেও `step-5` deterministic TvT দিয়ে যেতে পারে, তবে দুটো একই PR-এ মেশানো যাবে না।

---

## 16. সুপারিশকৃত পরবর্তী পদক্ষেপ

1. **D1–D8 approve করুন**, বিশেষ করে Free team seats, Viewer chat/game permission, generic full-team error এবং email explicit-accept policy।
2. **P0 root fix-কে আলাদা প্রথম atomic work item** দিন: production hardcoded Pro/10 ও non-atomic email seat check কোনো নতুন ফিচারের অপেক্ষায় রাখা উচিত নয়।
3. **Disposable Supabase environment** তৈরি করুন; visible production project-এ RLS/concurrency test নয়।
4. প্রথম implementation vertical slice হিসেবে **Phase 0 + Create Team + একবারের Copy Code + Join + Revoke** সম্পূর্ণ core→DB→UI→tests করুন; তারপর Inbox এবং Games-এ যান।
5. Implementation session-এ §15.1 ও repo-র atomic claim/file declaration অনুসরণ করুন: প্রতি `step-X` সম্পূর্ণ হলে প্রতি affected repo-তে একটি unified PR, মাঝপথে বিচ্ছিন্ন PR নয়; একটি বিশাল “messenger + teams + games” PRও নয়। অনুমোদিত plan/decision summary সংশ্লিষ্ট GitHub Issue-তে রাখুন এবং নীতি অনুযায়ী TelDrive backup নিন।

---

## Appendix A — প্রধান Source Evidence

### Public checkout

- Team schema/RPC: `supabase/migrations/20261127163844_team_members_and_team_chat.sql:8-244`
- Chat timestamp change: `supabase/migrations/20261127163941_team_chat_post_clock_timestamp.sql:8-56`
- Live migration lineage-এর সর্বশেষ local evidence: `supabase/migrations/20261209200613_completion_usage_ledger_privileges.sql:1-9`
- Client team API: `src/services/teamService.ts:7-111`
- Roster + chat UI: `src/components/user/UserTeamView.tsx:33-52,238-325`; `src/components/user/TeamChatPanel.tsx:6-13,61-128`
- Inbox contract/registry/panel: `packages/contracts/inbox-adapter.ts:13-64`; `src/adapters/inbox/registry.ts:16-25`; `src/adapters/inbox/gatewayChannelAdapter.ts:24`; `src/components/inbox/UniversalInboxPanel.tsx:53-130,246-326,607-626,950-1155`
- Local in-memory team route: `src/server/routes/team.ts:54-68,99-164,176-203`
- Pages relay/seam: `functions/api/user/team/[[path]].ts:1-4`; `functions/_lib/edgeHelpers.ts:46-63,226-244,388-397`; `config/edge-backend-seam-contract.json:19-32`
- Plan/client state/i18n/coverage: `src/config/plans.ts:22-58`; `src/services/apiClient.ts:208-220`; `src/stores/useCustomerStore.ts:449-476,777-801`; `scripts/check-i18n.mjs:30-109`; `vitest.config.ts:13-43`

### Core checkout (`f8c25c2903085250788b0b102995702cbad377b3`)

- `infrastructure/edge-gateway/src/lib/userTeam.ts:45-50,131-180,182-292`
- `infrastructure/edge-gateway/src/routes/userTeam.ts:10-25`
- Route registration/proxy: `infrastructure/edge-gateway/src/app.ts:49-96,279-283`; team auth smoke: `infrastructure/edge-gateway/src/app.test.ts:645-666`
- `infrastructure/edge-gateway/src/lib/edgeRuntime.ts:212-350,396-397`
- `core/services/plans_ssot.py:22-26,77-117`
- `core/cache/rate_limit_atomic.py:20-41,93-105`
- Core-এর পৃথক migration guard/lineage: `scripts/ci/migration_contract.py:22-63`, `core/database/migrations/`, `core/alembic_migrations/`
- `infrastructure/edge-gateway/src/routes/share.ts:4-15,54-61`

### যা এখনো প্রমাণিত নয়

- Real `anon/authenticated/service_role` JWT সহ disposable database execution।
- Core `/auth/me`-এর live issuer/audience/JWKS ও plan claim-এর production response।
- Cloudflare account-level WAF/rate-limit rules, Turnstile bindings, Redis provider availability এবং production logs/traces।
- Public `supabase/migrations` প্রয়োগ করে এমন external Supabase GitHub integration/runner-এর বর্তমান configuration—repo workflow-এ পাওয়া যায়নি; live ledger ও file evidence মিলেছে।
- Existing production data-এর row counts, ambiguous emails বা over-limit teams—ইচ্ছাকৃতভাবে কোনো user data পড়া হয়নি।
- এই deliverable docs-only; application test suite চালানো হয়নি এবং কোনো runtime/DB পরিবর্তন করা হয়নি।
