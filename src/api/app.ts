/**
 * SupremeAI unified API — একমাত্র রুট-হ্যান্ডলার স্তর (Hono)।
 *
 * WHY THIS FILE EXISTS
 *   একই API দুটো ব্যাকএন্ডে আলাদা করে লেখা ছিল — Express (`server.ts` +
 *   `src/server/routes/`) আর Cloudflare Pages Functions (`functions/api/`)।
 *   এক জায়গায় ফিক্স হলে অন্য জায়গায় থেকে যেত (যেমন PR #91-এ admin auth)।
 *   Hono Web-standard `Request/Response` ব্যবহার করে, তাই এখানে একবার লেখা
 *   হ্যান্ডলার দুই রানটাইমেই চলে:
 *
 *     Cloudflare : functions/_lib/honoAdapter.ts → createApiApp().fetch(request, env)
 *     Node       : src/api/node.ts (mountApiOnExpress) → @hono/node-server
 *
 * CONTRACT
 *   - রুট-গ্রুপ `src/api/routes/*.ts`-এ থাকে; প্রত্যেকটা একটা `Hono` sub-app
 *     ফেরত দেয় যার পাথ পূর্ণ (`/api/...`) — যাতে Express-এ ঠিক ওই পাথগুলোই
 *     mount করা যায় (`listApiPaths`)।
 *   - হ্যান্ডলার কখনো `process.env` সরাসরি পড়বে না — শুধু `readEnv(c, KEY)`।
 *     Cloudflare-এ env আসে `context.env` থেকে, Node-এ `process.env` থেকে।
 *   - রানটাইম-নির্দিষ্ট কাজ (CORS, security header, rate-limit) adapter-এ
 *     থাকে, এখানে না।
 *   - মাইগ্রেশনের অবস্থা: docs/HONO_MIGRATION.md
 */

import { Hono, type Context } from 'hono';
import { createCaptchaConfigRoutes } from './routes/captchaConfig';
import { createInternalAlertsRoutes } from './routes/internalAlerts';
import { createPackagesRoutes } from './routes/packages';
import { createReleasesRoutes } from './routes/releases';
import { createTelemetryRoutes } from './routes/telemetry';
import { createHealthRoutes } from './routes/health';
import { createModelsRoutes } from './routes/models';
import { createPlatformConfigRoutes } from './routes/platformConfig';
import { createShareRoutes } from './routes/share';
import { createI18nRoutes } from './routes/i18n';
import { createResearchRoutes } from './routes/research';
import { createFeedbackRoutes } from './routes/feedback';
import { createPasskeyRoutes } from './routes/passkey';
import { createMcpMemoryRoutes } from './routes/mcpMemory';
import { createMcpModelRegistryRoutes } from './routes/mcpModelRegistry';
import { createChatTitleRoutes } from './routes/chatTitle';
import { createLlmLatencyRoutes, type LlmLatencySnapshot } from './routes/llmLatency';
import { createTtsRoutes, type OpenTtsSocket, type SynthesizeCloudTts } from './routes/tts';
import { createGitOauthRoutes } from './routes/gitOauth';
import { createSyncRoutes, type SyncBackend } from './routes/sync';
import { createMediaRoutes } from './routes/media';
import { createChatRoutes, type ChatBackend } from './routes/chat';
import { createWorkspaceRoutes, type WorkspaceDeps } from './routes/workspace';
import { createBrowserProxyRoutes, type BrowserProxyDeps } from './routes/browserProxy';
import { createBrowserSchedulesRoutes, type BrowserSchedulesDeps } from './routes/browserSchedules';
import { createBrowserLiveRoutes, type BrowserLiveDeps } from './routes/browserLive';
import { createVscodeDeviceAuthRoutes } from './routes/vscodeDeviceAuth';
import {
  createWorkspaceTerminalRoutes,
  type WorkspaceTerminalDeps,
} from './routes/workspaceTerminal';
import { createWorkspaceHomeRelayRoutes } from './routes/workspaceHomeRelay';
import { createAdminIncidentsRoutes, type AdminIncidentsDeps } from './routes/adminIncidents';
import { createAdminControlPlaneRoutes, type ControlPlaneDeps } from './routes/adminControlPlane';
import { createAdminSecurityRoutes, type AdminSecurityDeps } from './routes/adminSecurity';
import { createAdminToolAccessRoutes, type AdminToolAccessDeps } from './routes/adminToolAccess';
import { createAdminAgentRulesRoutes, type AdminAgentRulesDeps } from './routes/adminAgentRules';
import { createAdminCustomersRoutes, type AdminCustomersDeps } from './routes/adminCustomers';
import { createAdminPlatformRoutes, type AdminPlatformDeps } from './routes/adminPlatform';
import { createAdminProvidersRoutes, type AdminProvidersDeps } from './routes/adminProviders';
import { createAdminSystemRoutes, type AdminSystemDeps } from './routes/adminSystem';
import {
  createAdminDbGovernanceRoutes,
  type AdminDbGovernanceDeps,
} from './routes/adminDbGovernance';

/** দুই রানটাইমেই env হলো string ম্যাপ (Cloudflare `context.env` / Node `process.env`)। */
export type ApiBindings = Record<string, string | undefined>;

export interface ApiEnv {
  Bindings: ApiBindings;
}

export type ApiContext = Context<ApiEnv>;

export interface ApiDeps {
  /** টেস্ট বা কাস্টম নেটওয়ার্ক অ্যাডাপ্টারের জন্য ঐচ্ছিক fetch ইমপ্লিমেন্টেশন। */
  fetch?: typeof fetch;
  /** ডিটারমিনিস্টিক টাইমস্ট্যাম্প ইনজেকশন। */
  now?: () => number;
  /** Node-এর মডেল ক্যাটালগ ক্যাশ ফেচার (`/api/models`)। */
  fetchGatewayJson?: (pathAndQuery: string, ttlMs?: number) => Promise<unknown>;
  /** Node সার্ভারে রানটাইম ফিচার-ফ্ল্যাগ ও প্ল্যাটফর্ম কনফিগ স্ন্যাপশট। */
  getPlatformConfig?: () => Record<string, unknown>;
  /**
   * Node-এর in-memory latency সত্য (`/api/llm-gateway/latency`)। দিলে মাপা মোড চলে;
   * না দিলে (Edge) gateway ও MCP tower-এ লাইভ probe হয়।
   */
  getLlmLatencySnapshot?: () => LlmLatencySnapshot;
  /** `/api/tts*`: Node `ws`-ভিত্তিক socket opener; না দিলে Workers fetch-Upgrade। */
  openTtsSocket?: OpenTtsSocket;
  /** `/api/tts`: Node-এর Gemini cloud tier; না দিলে (Edge) free neural tier। */
  synthesizeCloudTts?: SynthesizeCloudTts;
  /**
   * `/api/git/oauth/*`: Node reverse proxy (Render)-এর পেছনে চলে, তাই যাচাই করা
   * `x-forwarded-proto/host` থেকে callback URL বানানো যায়। Edge-এ এটা দেওয়া হয় না —
   * সেখানে client-পাঠানো forwarded header বিশ্বাস করা যায় না, request URL-ই সত্য।
   */
  trustForwardedHost?: boolean;
  /**
   * `/api/(v1/)sync/*`: Node-এর stateful hub (লোকাল vault + Supabase + live SSE fan-out)।
   * না দিলে (Edge) dedicated sync hub relay → `/api/v1/user/preferences` bridge।
   */
  syncBackend?: SyncBackend;
  /**
   * `/api/chat`: Node-এর governance + Gemini inference (GoogleGenAI SDK `src/server/`-এই
   * থাকে — Public-Thin)। না দিলে (Edge) core gateway relay + MoA (পুরোনো `functions/api/chat.ts`)।
   * Node-এ mountApiOnExpress default হিসেবে late-bound `nodeChatBackend` proxy বসায়।
   */
  chatBackend?: ChatBackend;
  /**
   * `/api/workspace/*`: Node-এর session auth + gmail secret + local vault store
   * (install হয় `src/server/workspaceNodeDeps.ts` থেকে — late binding)। না দিলে (Edge)
   * route-এর নিজস্ব default: non-guest bearer যাচাই + core-preferences relay।
   */
  workspace?: WorkspaceDeps;
  /**
   * `/api/workspace/browser-proxy`: Node-এর DNS-aware SSRF + safeFetch (install হয়
   * `src/server/workspaceNodeDeps.ts` থেকে — late binding)। না দিলে (Edge) presence +
   * verifyUpstreamSession + ৪০/মিনিট/IP + `isRestrictedEdgeHost।
   */
  browserProxy?: BrowserProxyDeps;
  /**
   * `/api/workspace/browser-schedules`: Node-এর file store + cron + Gemini SDK (install
   * হয় `src/server/workspaceNodeDeps.ts` থেকে)। না দিলে (Edge) core-preferences relay।
   */
  browserSchedules?: BrowserSchedulesDeps;
  /** Owner-checked session catalog/lifecycle and short-lived live-browser token issuer. */
  browserLive?: BrowserLiveDeps;
  /**
   * `/api/workspace/terminal` + `/files` + `/file` + `/project-run`: Node-এর
   * sandboxed host shell + fs reader + admin runner (install হয়
   * `src/server/workspaceTerminalNode.ts` থেকে)। না দিলে (Edge) edge shell +
   * no-op project gate; files/file → 404।
   */
  terminal?: WorkspaceTerminalDeps;
  /**
   * `/api/admin/incidents` (W5): server.ts L358-এর Express guard Hono-mounted path
   * দেখে না → auth অবশ্যই in-route (getter হিসেবে দিতে হয়, কারণ resolveAuditActor/
   * recordAudit mount-এর পরে define হয় — late binding)। না দিলে auth-less
   * (ইউনিট-হার্নেস আচরণ) + env-ভিত্তিক supabase default।
   */
  adminIncidents?: AdminIncidentsDeps | (() => AdminIncidentsDeps);
  /**
   * `/api/admin/control-plane/{step-up/verify,topology-action,memory/wipe}` (W5):
   * L358 guard ও L566 stepUp MW দুটোই Hono path দেখে না → in-route auth + gate;
   * holder `server/controlPlaneNodeDeps.ts` install করে (registerControlPlaneRoutes
   * থেকে, late binding)। না দিলে auth-less (ইউনিট-হার্নেস)।
   */
  controlPlane?: ControlPlaneDeps | (() => ControlPlaneDeps);
  /**
   * `/api/admin/{security,audit}` + `/api/admin/tool-access/*` (W6): L358 guard
   * Hono path দেখে না → in-route area authenticate + per-mutation
   * `verifyAdminAuthorization`; holder `server/adminSecurityNodeDeps.ts`
   * install করে (server.ts)। না দিলে auth-less (ইউনিট-হার্নেস)।
   */
  adminSecurity?: AdminSecurityDeps | (() => AdminSecurityDeps);
  adminToolAccess?: AdminToolAccessDeps | (() => AdminToolAccessDeps);
  /**
   * `/api/admin/agent-rules/*` (OA-002): L358 guard Hono path দেখে না → in-route
   * authenticate + core forward; holder `server/adminAgentRulesNodeDeps.ts`
   * install করে (server.ts)। না দিলে auth-less (ইউনিট-হার্নেস)।
   */
  adminAgentRules?: AdminAgentRulesDeps | (() => AdminAgentRulesDeps);
  /**
   * `/api/admin/customers` + `/api/admin/{config,overview,feature-flags,
   * models/policy,auth/verify}` (W7): L358 guard Hono path দেখে না →
   * in-route area authenticate; holder `server/adminPlatformNodeDeps.ts`
   * install করে (server.ts)। না দিলে auth-less (ইউনিট-হার্নেস)।
   */
  adminCustomers?: AdminCustomersDeps | (() => AdminCustomersDeps);
  adminPlatform?: AdminPlatformDeps | (() => AdminPlatformDeps);
  /**
   * `/api/admin/providers` + `/api/admin/infisical/*` (W8): L358 guard Hono
   * path দেখে না → in-route area authenticate; holder
   * `server/adminProvidersNodeDeps.ts` install করে (server.ts)। না দিলে
   * auth-less (ইউনিট-হার্নেস)।
   */
  adminProviders?: AdminProvidersDeps | (() => AdminProvidersDeps);
  /**
   * `/api/admin/schema-parity*`, `/api/schema-parity*` ও `/api/admin/llm-gateway*`
   * (W9): L358/L366 guard দুটোই L164 Hono mount-এর পরে → in-route area auth
   * (admin 600, parity 60/মিনিট); holder `server/adminSystemNodeDeps.ts`
   * install করে (server.ts)। না দিলে auth-less (ইউনিট-হার্নেস)।
   */
  adminSystem?: AdminSystemDeps | (() => AdminSystemDeps);
  /**
   * `/api/admin/governance/*` (W10 — admin group শেষ): L358 guard Hono path
   * দেখে না → in-route area authenticate; holder
   * `server/adminDbGovernanceNodeDeps.ts` install করে (server.ts)। না দিলে
   * auth-less (ইউনিট-হার্নেস)।
   */
  adminDbGovernance?: AdminDbGovernanceDeps | (() => AdminDbGovernanceDeps);
  /**
   * Node নিজেই Edge-এর core upstream (`/api/transcribe`, `/api/avatar/analyze-face`) — relay করলে
   * নিজের কাছেই loop হতো, তাই Node সরাসরি লোকাল tier চালায়। Edge-এ (না দিলে) আগে core relay।
   */
  selfIsUpstream?: boolean;
  /** Edge adapter-এর origin allowlist (403); Node আগের মতোই origin যাচাই করে না। */
  isOriginAllowed?: (
    origin: string,
    requestOrigin: string,
    env: Record<string, string | undefined>
  ) => boolean;
}

/** বাংলা মন্তব্য: env থেকে নিরাপদে string মান পড়া — দুই রানটাইমেই একই আচরণ। */
export function readEnv(c: ApiContext, key: string): string | undefined {
  const env = c.env as Record<string, unknown> | undefined;
  const value = env?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function createApiApp(deps: ApiDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.route('/', createCaptchaConfigRoutes(deps));
  app.route('/', createInternalAlertsRoutes(deps));
  app.route('/', createPackagesRoutes(deps));
  app.route('/', createReleasesRoutes(deps));
  app.route('/', createTelemetryRoutes(deps));
  app.route('/', createHealthRoutes());
  app.route('/', createModelsRoutes(deps));
  app.route('/', createPlatformConfigRoutes(deps));
  app.route('/', createShareRoutes(deps));
  app.route('/', createI18nRoutes(deps));
  app.route('/', createResearchRoutes(deps));
  app.route('/', createFeedbackRoutes(deps));
  app.route('/', createPasskeyRoutes(deps));
  app.route('/', createMcpMemoryRoutes(deps));
  app.route('/', createMcpModelRegistryRoutes(deps));
  // W5 admin incidents: L358 guard bypass না হয় তাই auth in-route-এ (createAdminIncidentsRoutes)।
  if (deps.adminIncidents) app.route('/', createAdminIncidentsRoutes(deps.adminIncidents));
  // W5 control-plane: তিনটি লোকাল রাউট — step-up gate ও auth দুটোই in-route।
  if (deps.controlPlane) app.route('/', createAdminControlPlaneRoutes(deps.controlPlane));
  // W6 admin security + tool-access: Node-only (Edge relay-first) — deps না
  // দিলে Edge honoAdapter-এ mountই হয় না।
  if (deps.adminSecurity) app.route('/', createAdminSecurityRoutes(deps.adminSecurity));
  if (deps.adminToolAccess) app.route('/', createAdminToolAccessRoutes(deps.adminToolAccess));
  if (deps.adminAgentRules) app.route('/', createAdminAgentRulesRoutes(deps.adminAgentRules));
  // W7 admin customers + platform: Node-only (Edge relay-first) — deps না
  // দিলে Edge honoAdapter-এ mountই হয় না।
  if (deps.adminCustomers) app.route('/', createAdminCustomersRoutes(deps.adminCustomers));
  if (deps.adminPlatform) app.route('/', createAdminPlatformRoutes(deps.adminPlatform));
  // W8 admin providers + Infisical vault: Node-only (Edge relay-first)।
  if (deps.adminProviders) app.route('/', createAdminProvidersRoutes(deps.adminProviders));
  // W9 admin system (schema parity + LLM gateway): Node-only (Edge relay-first)।
  if (deps.adminSystem) app.route('/', createAdminSystemRoutes(deps.adminSystem));
  // W10 admin DB governance (26 endpoints): Node-only (Edge relay-first)।
  if (deps.adminDbGovernance) app.route('/', createAdminDbGovernanceRoutes(deps.adminDbGovernance));
  app.route('/', createChatTitleRoutes(deps));
  app.route('/', createLlmLatencyRoutes(deps));
  app.route('/', createTtsRoutes(deps));
  app.route('/', createGitOauthRoutes(deps));
  app.route('/', createSyncRoutes(deps));
  app.route('/', createMediaRoutes(deps));
  app.route('/', createChatRoutes(deps));
  app.route('/', createWorkspaceRoutes(deps.workspace));
  app.route('/', createBrowserProxyRoutes(deps.browserProxy));
  app.route('/', createBrowserSchedulesRoutes(deps.browserSchedules));
  app.route('/', createBrowserLiveRoutes(deps.browserLive));
  app.route('/', createVscodeDeviceAuthRoutes());
  app.route('/', createWorkspaceTerminalRoutes(deps.terminal));
  app.route('/', createWorkspaceHomeRelayRoutes());

  return app;
}

/**
 * বাংলা মন্তব্য: Hono অ্যাপে রেজিস্টার করা সব কংক্রিট পাথ (wildcard middleware বাদ)।
 * Express adapter ঠিক এই পাথগুলোতেই Hono mount করে, তাই নতুন রুট যোগ করলে
 * আলাদা তালিকা আপডেট করতে হয় না।
 */
export function listApiPaths(app: Hono<ApiEnv>): string[] {
  const paths = new Set<string>();
  for (const route of app.routes) {
    if (!route.path.includes('*')) paths.add(route.path);
  }
  return [...paths].sort();
}
