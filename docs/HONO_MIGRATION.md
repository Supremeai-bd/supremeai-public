# এক ব্যাকএন্ড — Hono মাইগ্রেশন (অডিট-প্ল্যান ২.১, সপ্তাহ ৩–৪)

## সমস্যা

একই API দুই জায়গায় আলাদা করে লেখা ছিল:

| স্তর | কোথায় | আকার |
|---|---|---|
| Express (Node: লোকাল, ডেস্কটপ, Android WebView) | `server.ts` + `src/server/routes/**` | ~১৬k লাইন |
| Cloudflare Pages Functions ("Edge API mirror") | `functions/api/**` | ~৮k লাইন |

এক জায়গায় নিরাপত্তা ফিক্স হলে অন্যটায় থেকে যেত। PR #91-এ admin auth দুই জায়গায় আলাদা করে ঠিক করতে হয়েছিল। এটা Creed-এর "Single source of logic" নিয়ম ভাঙে।

## সমাধান

```
src/api/app.ts            ← একমাত্র রুট রেজিস্ট্রি (Hono)
src/api/routes/*.ts       ← রুট-গ্রুপ (Web-standard Request/Response)
functions/_lib/honoAdapter.ts → Cloudflare: createApiApp().fetch(request, env) + CORS
src/api/node.ts           → Node: Express-এ mount (@hono/node-server)
```

নিয়মগুলো:

1. **হ্যান্ডলার রানটাইম-নিরপেক্ষ।** `process.env`, `express`, `fs` বা `node:*` চলবে না। env পড়তে হবে `readEnv(c, 'KEY')` দিয়ে, আর নেটওয়ার্কের জন্য `fetch` (টেস্টে `deps.fetch` দিয়ে বদলানো যায়)।
2. **পাথ পূর্ণ লিখতে হবে** (`/api/...`)। Express adapter `listApiPaths()` দিয়ে ঠিক এই পাথগুলোই mount করে, তাই আলাদা কোনো তালিকা রাখতে হয় না।
3. **রানটাইম-নির্দিষ্ট কাজ adapter-এ থাকে:**
   - Edge-এর CORS থাকে `honoAdapter`-এ।
   - Edge-এর security header থাকে `functions/_middleware.ts`-এ।
   - Node-এর security header, metrics আর rate-limit `server.ts`-এর middleware-এ থাকে। Hono mount হয় এগুলোর পরে, `express.json()`-এর **আগে**।
   - ⚠️ (#591 অডিট) body-না-পড়া guard — `/api` write-flood limiter (#588) — অবশ্যই `mountApiOnExpress`-এর **আগে** রাখতে হবে; আগে এটা পরে ছিল, ফলে Hono-তে সরানো সব POST রুট Node-এ এই সুরক্ষা ছাড়াই চলত। Node-এর WAF IP-blocklist `mountApiOnExpress({ isBlocked })` দিয়ে প্রতিটি Hono পাথে প্রয়োগ হয় (403)। রুট-নির্দিষ্ট Express `routeRateLimit` Hono-তে সরানোর সময় এই global limiter-ই তার জায়গা নেয় — কড়া সীমা দরকার হলে PR-এ লিখে আলাদা guard যোগ করো।
4. **দুই কপির আচরণ আলাদা হলে কড়াটা রাখতে হবে**, আর সেটা PR-এ লিখে দিতে হবে।

## একটা রুট-গ্রুপ সরানোর ধাপ

1. Express আর Edge দুই কপি পাশাপাশি পড়ো। আচরণের পার্থক্যগুলো লিখে রাখো।
2. `src/api/routes/<group>.ts`-এ `create<Group>Routes(deps)` বানাও, আর `app.ts`-এ `app.route('/', …)` যোগ করো।
3. `src/api/app.test.ts`-এ `app.request(...)` দিয়ে টেস্ট লেখো। নেটওয়ার্ক চলবে না, শুধু `deps.fetch` ব্যবহার করবে।
4. Edge-এর পুরনো ফাইলের পুরো লেখা মুছে এক লাইন রাখো:
   `export { onRequestViaHono as onRequest } from '../../_lib/honoAdapter';`
5. Express-এর পুরনো হ্যান্ডলার মুছে দাও। `register…` কল থেকেও সরাও।
6. যাচাই করো:
   - `tsc` (`tsconfig.json` + `tsconfig.edge.json`)
   - `npm test`
   - `npx tsx server.ts` চালিয়ে curl
   - `npx wrangler pages dev <dir>` চালিয়ে curl
   - `node scripts/check-server-budget.mjs --lower`

## অবস্থা

> হালনাগাদ ২০২৬-১২-০৪ (#591): Edge-এর লাইন সংখ্যা আবার মাপা হয়েছে। চিহ্নের মানে:
> - ✅ = এক Hono কপি দুই রানটাইমে চলে।
> - ↪ = Edge কপি মুছে প্রাইভেট `supremeai-core-edge`-এ relay করা হয়েছে (W-সিরিজ hard-cut, thin-public)। এখানে আর দুটো স্বাধীন কপি নেই। শুধু Node-এর লোকাল কপি বাকি আছে।
> - ⏳ = দুই কপিই এখনো আছে।

| রুট | Edge ফাইল (লাইন) | Express কপি | অবস্থা |
|---|---|---|---|
| `GET /api/releases/latest` | ২০৪ → ২ | `routes/releases.ts` (২০০, মুছে ফেলা) | ✅ Hono |
| `POST /api/telemetry/client-error` | ৭৩ → ২ | `routes/telemetry.ts`-এর অংশ | ✅ Hono (Edge-এর ৮ KB সীমা, 413 আর 405 এখন Node-এও আছে) |
| `GET /api/health` | ৩৭ → ২ | `routes/telemetry.ts`-এর health অংশ সরানো | ✅ Hono; version package.json থেকে; providerReadiness, no-store, HEAD ও 405 |
| `GET /api/models` | ২৯ → ২ | `routes/telemetry.ts`-এ শুধু Node catalog cache | ✅ Hono; Node-এর shared cache helper injected (billing-ও ব্যবহার করে); Edge-এ স্থানীয় canonical catalog |
| `GET /api/auth/captcha-config` | ৩১ → ১ | আগে শুধু Edge-এ | ✅ Hono (`routes/captchaConfig.ts`); এখন Node ও Edge উভয় রানটাইমে একীভূত |
| `GET /api/platform/config` | ৪০ → ১ | `routes/admin/platform.ts`-এর অংশ সরানো | ✅ Hono (`routes/platformConfig.ts`); Node-এ লাইভ `getPlatformConfig` ইনজেকশন, Edge-এ ক্যানোনিকাল পলিসি + প্ল্যান ক্যাটালগ |
| `/api/llm-gateway/latency` (+ `/api/v1/…`) | ১৩৯ → ১ | `routes/llmLatency.ts` (মুছে ফেলা) | ✅ Hono (`routes/llmLatency.ts`); একীভূত probe সিদ্ধান্ত: Node `getLlmLatencySnapshot` ইনজেক্ট করে (আসল ট্রাফিক টালি, `live-measured`), Edge-এ ইনজেকশন নেই তাই gateway ও MCP tower `/health` probe (`live-probe`); এক schema, no-store, HEAD, অন্য method-এ 405 (আগে Edge POST-এও 200 দিত); `server.ts` ৬১৭ → ৬১৩ |
| `/api/share/generate`, `/api/share/artifact`, `/api/share/:id` | ১৪১ → ৪ | আগে শুধু Edge-এ | ✅ Hono; Node-এও চলে; no-store, 1 MiB actual-byte limit, malformed input 400/404, HEAD ও 405 |
| `/api/i18n/:lang` | ১২৮ → ২ | আগে শুধু Edge-এ | ✅ Hono (`routes/i18n.ts`); বাংলা ও আঞ্চলিক ডায়ালেক্ট লোক্যালাইজেশন Node ও Edge উভয় রানটাইমে |
| `/api/feedback` | ৯৬ → ২ | `routes/feedback.ts` (মুছে ফেলা) | ✅ Hono (`routes/feedback.ts`); বাউন্ডেড স্টোর + অ্যাডমিন অডিট ট্রেইল, `server.ts` বাজেট ৬৫১ → ৬৪৬ |
| `/api/research/deep`, `/api/research/history`, `/api/research/:id` | ২৯৫ → ৫ | `edgeParityRoutes` | ✅ Hono (`routes/research.ts`); মাল্টি-হপ ইঞ্জিন + বাউন্ডেড ৫০-সেশন হিস্ট্রি ক্যাশ |
| `/api/auth/passkey/*` | ২ (`[[path]].ts`) | Hono অটো-মাউন্ট | ✅ Hono (`routes/passkey.ts`); স্ট্যাটলেস HMAC চ্যালেঞ্জ, WebCrypto P-256/RS256 + Supabase `user_passkeys` |
| `/api/mcp/memory`, `/api/user/mcp-sync/*` | ২ (`[[path]].ts`) | Hono অটো-মাউন্ট | ✅ Hono (`routes/mcpMemory.ts`); Streamable HTTP Remote MCP + Cross-AI মেমরি লাইভ সিঙ্ক (`#208`) |
| `/api/admin/mcp-models`, `/api/admin/mcp-models/:id` | `admin/[[path]].ts` ডেলিগেট | Hono অটো-মাউন্ট | ✅ Hono (`routes/mcpModelRegistry.ts`); Supabase `mcp_model_registry` DB-backed Admin CRUD |
| `/api/tts`, `/api/tts/edge` | ৫৩০ → ২ | `routes/tts.ts` (মুছে ফেলা) | ✅ Hono (`routes/tts.ts`); রানটাইম-নির্দিষ্ট অংশ inject: Node `ws` socket + Gemini cloud tier (`src/server/ttsNodeDeps.ts`), Edge fetch-Upgrade ডিফল্ট + adapter-এর origin allowlist (403)। কড়া নিয়ম দুই রানটাইমে: IP-প্রতি ৩০/মিনিট (আগে Node ৬০), 32 KiB (413), MP3 chunk 4.5s, 405, no-store। Key না থাকলে Node-এও free neural tier (আগে 503); configured cloud ব্যর্থ হলে 502। Fallback-এ `audioBase64` এখন পূর্ণ অডিও (আগে Edge-এ প্রথম chunk), engine নাম `edge-ws`/`free-bilingual-mp3` এক, Tauri `voice` param Node-এও। ভাষা-হেল্পার runtime-neutral `src/shared/speechText.ts`-এ এক কপি; `server.ts` ৬১৩ → ৬১১ |
| `POST /api/chat/title` | ১০৩ → ১ | `routes/media.ts`-এর অংশ (মুছে ফেলা) | ✅ Hono (`routes/chatTitle.ts`); Node-এর কড়া ভ্যালিডেশন (400) ও sanitizer + Edge-এর thin core-gateway LLM relay — Node আর public রিপো থেকে সরাসরি Gemini SDK কল করে না; 64 KiB body সীমা (413), 4s LLM deadline, deterministic heuristic fallback, no-store, 405 |
| `/api/intent/analyze`, `/api/transcribe`, `/api/avatar/analyze-face` | ৪০৩ → ৩ | `routes/media.ts` (মুছে ফেলা; `/api/agent/execute` সরাসরি `server.ts`-এ) | ✅ Hono (`routes/media.ts`) — avatar: Edge-এ core relay (শুধু canonical `faceFound`) → Gemini Vision REST, Node-এর কড়া যাচাই (image/* MIME) ও head-only prompt + schema, সব ব্যর্থতায় `{fallback:true, faceFound:false}`; intent: Gemini REST (SDK নয়) → core gateway → `heuristic`, নতুন dashboardAction schema (Node-এর পুরোনো enum-এ ১০টা action ছিল না), ```json fence সহনশীল; transcribe: Edge-এ core relay → shared STT cascade, Node-এ (`selfIsUpstream`, নিজেই upstream — transcribe ও avatar দুটোতেই) সরাসরি cascade; দুই রানটাইমে ৬০/মিনিট/IP/endpoint, 413, 405, no-store, `latencyMs`; Node maintenance 503 `getPlatformConfig` দিয়ে |
| `/api/chat` | ২০৮ → ১ | `routes/stream.ts` (মুছে ফেলা; governance + Gemini অংশ `src/server/chatNodeBackend.ts`-এ) | ✅ Hono (`routes/chat.ts`) — শেয়ার্ড HTTP contract: ১৫ MiB (413), ৬০/মিনিট/IP, 405 + `Allow: POST`, no-store, body যাচাই (empty messages 400 পুরোনো বার্তাসহ); Node: `registerStreamRoutes` late-bound `nodeChatBackend` বসায় (syncHub-এর মতো; server.ts অক্ষত ৬০২) — পুরোনো Express handler হুবহু (maintenance/quota/model-policy/multimodal/RAG/token accounting, Gemini SDK, MoA critic, offline fallback) Web `Response`/`ReadableStream`-এ; WAF mount-স্তরে `isBlocked`; Edge: `functions/api/chat.ts` এক-লাইনের re-export, `chatBackend` নেই তাই core relay + MoA অক্ষত (১৮s + critic ১২s)। ইচ্ছাকৃত drift: SSE শুধু `stream === true` (পুরোনো Node ডিফল্ট `true` ছিল, Edge সবসময় JSON — তিন ক্লায়েন্টই JSON পাঠায়/প্রত্যাশা করে); ভ্যালিডেটর এখন `stream` টাইপও যাচাই করে |
| `/api/api-keys/*`, `/api/user/team/*` | ২৬৩ → ৪ + ৪ (W2/W3 relay) | `routes/team.ts` (Node লোকাল) | ↪ Edge কপি মুছে `supremeai-core-edge`-এ relay (hard-cut)। Node-এ লোকাল কপি আছে। পরের ধাপ Hono port নয়, বরং Node-ও relay করবে কি না (thin-public সিদ্ধান্ত) |
| `/api/auth/totp/*`, `/api/auth/verify-2fa` | ৪৮৭ → ৪৬ + ৪৪ (W6 relay) | `routes/authTotp.ts` (Node লোকাল) | ↪ Edge `supremeai-core-edge`-এ relay; Node লোকাল কপি নিরাপত্তা-সংবেদনশীল, তাই আলাদা PR |
| `/api/git/oauth/*` | ৩৪৯ → ১ | `routes/gitOauth.ts` (মুছে ফেলা) | ✅ Hono (`routes/gitOauth.ts`); state দুই রানটাইমেই stateless HttpOnly cookie (আগে Node-এ in-memory Map — একাধিক instance/restart-এ callback ভাঙত); scope Node-এর superset (`repo read:user` / `api read_user`), অকনফিগারড 501 (আগে Edge 400), callback ত্রুটিতে 400; প্রতি IP ৬০/মিনিট, 405, অজানা পাথ 404, no-store, token exchange 10s, popup `Referrer-Policy: no-referrer`; base URL: `APP_URL` → Node-এ যাচাই করা forwarded host (`trustForwardedHost`) → request origin; পুরোনো Express কপি ও `server.ts`-এর import/কল মুছে ফেলা হয়েছে |
| `/api/v1/sync/*` (+ `/api/sync/*` alias) | ৩৬৪ → ২ | `routes/sync.ts` (মুছে ফেলা; stateful অংশ `src/server/syncHub.ts`) | ✅ Hono (`routes/sync.ts`); store inject হয় `SyncBackend` দিয়ে — Node: hub (লোকাল vault + Supabase + live SSE fan-out, 25s heartbeat), `registerPreferencesRoutes` late-bound `nodeSyncBackend`-এ বসায় (না বসলে 503); Edge: dedicated hub relay → preferences bridge (snapshot stream + `retry: 15000`)। ঠিক হওয়া drift: domain যাচাই contract থেকে (Node-এ `voice_avatar` 400 পেত), stream device/platform `X-SupremeAI-*` header থেকে (Node-এ নিজের পরিবর্তন নিজের কাছে echo হতো), token শুধু header-এ (Node `?token=` নিত)। দুই রানটাইমে: ২৪০/মিনিট/IP, 15 MiB (413), zod 400, 405, JSON no-store; `server.ts` অপরিবর্তিত |
| `/api/workspace/gmail-session`, `/api/workspace/browser-vault` | ৪৫৬ → ২ | `routes/workspace/{gmailSession,browserVault}.ts` (মুছে ফেলা) | ✅ Hono (`routes/workspace.ts`) — সুপারসেট contract: gmail Edge-এর সমৃদ্ধ JSON (`persistenceConfigured`/`memory-only`) ক্যাননিকাল, secret Node-এ env+tmpfile (ইনজেক্ট) ও Edge-এ `readEnv` চেইন, isHttps দুই runtime-এ header-ভিত্তিক; vault identity+store inject (Node: `resolveAuthenticatedEmail` + owner-keyed Map — cross-owner 403, missing 404; Edge: non-guest bearer + core-preferences relay), validation/redaction এক কপি; auth guard (`requireAuthMiddleware` অ্যাডাপ্টার) ও ৬০০/মিনিট/IP দুই runtime-এ, late-bound `installWorkspaceNodeDeps` (server.ts ৬০২ → ৫৯৭, budget কড়া)। ইচ্ছাকৃত drift: GET `?domain=` `.includes()` (Node exact ছিল না), DELETE-এ id বাধ্যতামূলক (Edge no-op ছিল না), POST response-এ `entries` (Node-এ ছিল না), Edge-এ নতুন rate limit |
| `/api/workspace/browser-proxy`, `/api/workspace/browser-schedules` | ১,৭৮৭ → ২ | `routes/workspace/{browserProxy,browserSchedules}.ts` (মুছে ফেলা) | ✅ Hono (`routes/browserProxy.ts` + `routes/browserSchedules.ts`) — সুপারসেট contract: proxy-তে Edge auth chain (presence + verifyUpstreamSession + ৪০/মিনিট/IP) default, Node no-op inject (mount-এর আগের workspace middleware চালায়); SSRF inject (Edge: local-denylist + `isRestrictedEdgeHost`, Node: DNS-aware `resolveAndCheckProxyTarget`); fetch inject (Edge `safeEdgeFetch`, Node `safeFetchWithRedirectCheck` + ১৪s signal); strictest header merge, 405 দুই runtime-এ, local base inject (Edge core-origin, Node `127.0.0.1:PORT`)। schedules-এ store inject (Edge: core-preferences relay + probe + Gemini REST/LLM fallback; Node: file map + owner + ৩০s cron + Gemini SDK), validations strictest (domain+vaultEntryId, enums, hijack 403, SSRF 400, random id suffix), run response Edge-shape superset; late-bound `installWorkspaceNodeDeps` (server.ts ৫৯৭ → ৫৯১, budget কড়া)। ইচ্ছাকৃত drift: Edge create normalized record (raw spread ছিল), Edge PATCH whitelist (merge-all ছিল), Node 401 বার্তা Edge-এর সমৃদ্ধ রূপ, GET `?domain=` `.includes()` (Node exact ছিল), DELETE-এ id বাধ্যতামূলক (Edge 405 ছিল) |
| `/api/workspace/terminal`, `/api/workspace/project-run` (+ `/files`, `/file`) | ৭৬১ → ২ | `routes/workspace/terminal.ts` (৫২৬, ৪ হ্যান্ডলার) + Edge `functions/api/workspace/{terminal,project-run}.ts` (১৮৯+৪৬) | ✅ Hono (`routes/workspaceTerminal.ts` + `server/workspaceTerminalNode.ts`) — superset contract: HTTP skeleton এখানে (OPTIONS→204, 405 `{error,exitCode:1}`, Edge auth presence default / Node no-op inject, empty command 400); `runShellCommand` inject (Edge: edge shell help/pwd/whoami/date/echo/health-upstream/ping + ১২৬ fallback; Node: sandboxed host shell — isProtectedWorkspaceFile + realpath root-containment + execFile allowlist ls/node/npm/git/tsc + meta-char ১২৬); `files`/`file` শুধু Node (fs walk ≤৩ depth/১২০ cap + path guards) — Edge-এ deps নেই → JSON 404 (আগেও ছিল না; drift); `runProject` inject (Edge: সবসময় `supported:false` gate, কখনো execute নয়; Node: `ALLOW_UNSANDBOXED_PROJECT_RUN` flag + admin identity — workspace guard-এর WeakMap-captured `authIdentity`, দ্বিতীয় token verify ছাড়াই + stdin-pipe runner ৫১২KB/১৫s/২৫৬KB cap)। পুরনো test (৪৫৯ লাইন) git-rename ≥৫০% সহ `src/api/workspaceTerminal.test.ts`-এ (২৫ টেস্ট); coverage-এর জন্য control-plane fallback + home-relay enqueue + auth catch-arrow নতুন টেস্ট (functions/api ৪০.৯% → ৫৬.৮%) |
| `/api/agent/execute` | ৫৬১ → ৬ (W5 relay) | `routes/agentExecute.ts` (Node লোকাল) | ↪ Edge relay; Node লোকাল কপি (WAF + virtual buffer) থাকছে |
| `/api/mcp-tower/*` | ১৮০ → ২১ (W2 relay) | `routes/mcpTowerRoutes.ts` (Node লোকাল) | ↪ Edge-এ public read-only সাব-পাথ gateway-তে, বাকিগুলো admin relay-তে |
| `/api/admin/*`, `/api/admin/control-plane/*` | ১,১৬৭ | `routes/admin/**`, `controlPlaneRouter.ts` | ⏳ সবার শেষে (সবচেয়ে বড়) |
| `/api/*` (catch-all) | ১৯৯ | — | থাকবে। যেসব রুট এখনো সরানো হয়নি, সেগুলো Render gateway-তে proxy করে |

সব রুট সরানো শেষ হলে:
- `functions/api/**`-এর এক লাইনের ফাইলগুলোর বদলে একটাই `functions/api/[[path]].ts` থাকবে, যেটা Hono-কে কল করবে। যে রুট Hono-তে মিলবে না, সেটা gateway-তে proxy হবে।
- Node-এ Express বাদ দিয়ে `@hono/node-server`-এর `serve()` আর Vite middleware ব্যবহার করা হবে।

## Share contract ও সীমা

- Conversation/artifact link stateless base64url: encrypted, signed, expiring বা revocable নয়। URL যার কাছে যাবে সে payload পড়তে/বদলাতে পারে; secret/token শেয়ার করা যাবে না। এই migration কোনো private-sharing প্রতিশ্রুতি দেয় না।
- Generated URL, Unicode payload, mode ও defaults রাখা হয়েছে। Node-এ একই endpoint নতুনভাবে পাওয়া যায়।
- ইচ্ছাকৃত hardening: malformed JSON/ভুল field type-এ 400; POST body actual UTF-8 bytes-এ 1 MiB অতিক্রমে 413 (Content-Length মিথ্যা হলেও); malformed token-এ 404; অন্য method-এ 405; GET থেকে HEAD-এ body বাদ। Artifact-এর আগের সব method-এ 200 আচরণ রাখা হয়নি।
- Edge CORS এখন adapter-এ env.ALLOWED_ORIGINS-সহ চলে। Conversation ও code response no-store; token payload-এর id/status server-এর response metadata override করে না।

### Stored conversation sharing: চিহ্নিত অবশিষ্ট gap

`core/api/routes/share.py`-এর authenticated DB-backed sharing (`conversation_id`, expiry/revoke) এই stateless contract নয়। Studio shareService একই id request পাঠালেও Edge আগে blank conversation তৈরি করত এবং client failure-এ fake `/share/id` বানাত। এখন unsupported stored-id request-এ 400 ও invalid/missing backend response-এ error caller-এ যায়; mock mode-এর explicit demo আচরণ অপরিবর্তিত। Stored-share proxy/UI viewer wiring এবং auth/expiry/revoke E2E আলাদা কাজ; এই PR-কে পূর্ণ share UI fix বলা যাবে না।

### Stored-share access hardening — target review pending

`.patches/private/stored-share-access.patch` মূল repo `75bda24`-এর `core/api/routes/share.py` এবং নতুন regression test-এর Rule 10 review payload। Cache-hit-এর আগে প্রতিবার live share row/public/expiry যাচাই হয়; অন্য worker-এ revoke/private হলে পরের read-এ cached content আর ফেরে না। Message cache-এর ৩০ মিনিট TTL রাখা, কিন্তু LRU সর্বোচ্চ ৫০০ entry; TTL hit-এ অসীমভাবে বাড়ে না। Public read-এ no-store, cache conversation identity বদলালে miss, DB failure-এ fail-closed। Production JWT/DB integration বা full-app boot প্রমাণ নয়।

মূল repo-তে payload apply/CI/merge/deploy প্রমাণ না আসা পর্যন্ত এই নিরাপত্তা fix landed বা stored-share UI enabled ধরে নেওয়া যাবে না। Reverse-sync apply step এখনও skipped দেখা গেছে; credential/config workflow operator review বাকি। Sandbox full-app `import main` missing uvicorn-এ blocked; focused real FastAPI router boot ও lifecycle tests সফল। নতুন UI/proxy চালু করা হয়নি, কোনো live DB write/delete চালানো হয়নি।
