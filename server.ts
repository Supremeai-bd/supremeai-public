import express, { NextFunction, Request, Response } from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import dotenv from 'dotenv';
import { secureRandomToken } from './src/utils/secureRandom';
import { attachWebSocketBridges } from './src/server/wsBridge';
import { registerControlPlaneRoutes } from './src/server/controlPlaneRouter';
import { registerMcpTowerRoutes } from './src/server/routes/mcpTowerRoutes';
import { registerEdgeParityRoutes } from './src/server/routes/edgeParityRoutes';
import { installAdminSecurityNodeDeps } from './src/server/adminSecurityNodeDeps';
import { installAdminAgentRulesNodeDeps } from './src/server/adminAgentRulesNodeDeps';
import {
  installAdminCustomersNodeDeps,
  installAdminPlatformNodeDeps,
} from './src/server/adminPlatformNodeDeps';
import { installAdminProvidersNodeDeps } from './src/server/adminProvidersNodeDeps';
import { installAdminSystemNodeDeps } from './src/server/adminSystemNodeDeps';
import { installAdminDbGovernanceNodeDeps } from './src/server/adminDbGovernanceNodeDeps';
import { installWorkspaceTerminalNodeDeps } from './src/server/workspaceTerminalNode';
import { installWorkspaceNodeDeps } from './src/server/workspaceNodeDeps';
import { installAdminIncidentsNodeDeps } from './src/server/adminIncidentsNodeDeps';
import { registerConversationsRoutes } from './src/server/routes/conversations';
import { registerProjectsRoutes } from './src/server/routes/projects';
import { registerTeamRoutes } from './src/server/routes/team';
import { registerAuthTotpRoutes } from './src/server/routes/authTotp';
import { registerBillingRoutes } from './src/server/routes/billing';
import { registerAgentExecuteRoutes } from './src/server/routes/agentExecute';
import { registerAuthRoutes } from './src/server/routes/auth';
import { mountApiOnExpress } from './src/api/node';
import { createGatewayCatalogFetcher } from './src/server/routes/telemetry';
import { registerStreamRoutes } from './src/server/routes/stream';
import { registerGraphRoutes } from './src/server/routes/graph';
import { createGeminiCloudTts, openNodeTtsSocket } from './src/server/ttsNodeDeps';
import { registerPreferencesRoutes } from './src/server/routes/preferences';
import { CANONICAL_SERVER_MODELS } from './src/shared/platformCatalog';
import { registerKnowledgeRoutes } from './src/server/routes/knowledge';
import {
  getRealGatewayTrafficSummary,
  recordHttpRequestMetric,
} from './src/server/mcpHealthCollector';
import {
  resolveReasoningEffort,
  resolveServerAutoModel,
  resolveUpstreamGeminiModel,
  isUnmappedBrandEngine,
  extractTextFromMessageContent,
  messageHasVisionOrAttachment,
  messageHasActualImage,
  buildGeminiPartsFromMessage,
  buildGeminiGenerateConfig,
  collectGroundingSourcesAndUsage,
  countImagesInMessages,
  executeFreeVisionCascade,
} from './src/server/geminiVision';
import { buildDurableAuditRow } from './src/server/auditPayload';
import { createResolveAuditActor } from './src/server/auditActor';
import {
  createRateLimiter,
  isHttpsRequest,
  resolveTrustProxyHops,
  shouldSendHsts,
  routeRateLimit,
  safeFetchWithRedirectCheck,
} from './src/server/httpGuards';
import { createMcpClusterServices } from './src/server/mcpClusterServices';
import {
  buildInfisicalVaultKeys as buildProviderVaultKeys,
  createInfisicalExtraVaultKeys,
  createProviderMesh,
  maskServerSecret,
  PROVIDER_DISPLAY_NAMES,
  PROVIDER_KEY_ENV,
  probeProviderUpstream,
  testLlmCompletion,
} from './src/server/providerRegistry';
import { registerFederationProxy } from './src/server/federationProxy';
import {
  createAuditSeed,
  createBlockedIpsSeed,
  createPlatformConfig,
  createRuntimeFeatureFlags,
  getClientIp,
  loadDurablePlatformState,
  TIER_RANK,
  verifyGatewaySchema,
  type BlockedIpEntry,
  type ServerAuditRecord,
} from './src/server/platformState';
import { supabaseRestRequest } from './src/server/supabaseRest';
import { createSupabaseUsageSink } from './src/server/supabaseUsageSink';
import {
  createCustomerDirectorySeed,
  createServerIdentityManager,
  type ServerCustomerRecord,
  type ServerUser,
} from './src/server/userDirectory';
import { mountFrontend, registerErrorHandler } from './src/server/frontendServing';
import { installProcessFailureHandlers, startServerLifecycle } from './src/server/serverLifecycle';
import { classifyVisionHttpError } from './src/shared/visionRouting';
import { detectBengaliOrBanglish } from './src/utils/speechUtils';
import { resolveBackendOrigin } from './src/server/backendOrigin';
import { BASELINE_SECURITY_HEADERS, HSTS_HEADER_VALUE } from './src/shared/securityHeaders';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// বাংলা মন্তব্য: package.json পড়তে ব্যর্থ হলে stale default version নয় —
// startup fail-fast, যাতে ভুল version-এর সাথে সার্ভার কখনো বুট না হয়।
const APP_VERSION = (() => {
  let pkg: { version?: string };
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')) as {
      version?: string;
    };
  } catch (err) {
    throw new Error(
      `Cannot read package.json for APP_VERSION: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err }
    );
  }
  const version = String(pkg.version || '').trim();
  if (!version) throw new Error('package.json is missing a "version" field — refusing to start.');
  return version;
})();

const portArgIndex = process.argv.indexOf('--port');
const portEqArg = process.argv.find((arg) => arg.startsWith('--port='));
const PORT =
  portArgIndex !== -1
    ? Number(process.argv[portArgIndex + 1]) || Number(process.env.PORT) || 3000
    : portEqArg
      ? Number(portEqArg.split('=')[1]) || Number(process.env.PORT) || 3000
      : Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';
const SUPPORTED_MODELS = CANONICAL_SERVER_MODELS;
const apiKey = process.env.GEMINI_API_KEY || '';

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  // বাংলা মন্তব্য: P0 #587 ফাইন্ডিং #4 — trust proxy এখন TRUST_PROXY_HOPS env দিয়ে explicit
  // ও সীমাবদ্ধ (ডিফল্ট 1)। Express হপ-কাউন্ট সকেট-পাশ থেকে গোনে, তাই edge যত ingress proxy
  // যোগ করে ঠিক সেই সংখ্যা দিলে attacker-সন্নিবেশিত XFF এন্ট্রি কখনো req.ip হতে পারে না।
  app.set('trust proxy', resolveTrustProxyHops(process.env.TRUST_PROXY_HOPS));

  app.use((req: Request, res: Response, next: NextFunction) => {
    // বাংলা মন্তব্য: baseline হেডার এখন shared policy থেকে (Pages/_headers-এর সাথে parity) —
    // আগে এখানে X-Frame-Options/COOP ছিলই না, Node-served পথ clickjacking-এর কাছে খোলা ছিল।
    // CSP এখানে নয়: HTML ডকুমেন্টে nonce-সহ CSP frontendServing দেয় (API/HTML-popup পথ ভাঙবে না)।
    for (const [name, value] of Object.entries(BASELINE_SECURITY_HEADERS)) {
      res.setHeader(name, value);
    }
    if (shouldSendHsts(req, isProduction)) {
      res.setHeader('Strict-Transport-Security', HSTS_HEADER_VALUE);
    }
    next();
  });

  app.use('/api', (req, res, next) => {
    if (req.path.includes('/stream') || req.path === '/health') {
      next();
      return;
    }
    const start = Date.now();
    res.on('finish', () => {
      recordHttpRequestMetric(Date.now() - start, res.statusCode >= 500);
    });
    next();
  });

  const makeRateLimit = createRateLimiter();
  // বাংলা মন্তব্য: P1 #588 #7 + #591 — Hono mount ও express.json-এর আগে write-method flood প্রতিরোধ (GET/SSE অক্ষত)।
  const bodyWriteLimiter = makeRateLimit(60_000, 60);
  app.use('/api', (req, res, next) =>
    req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS'
      ? next()
      : bodyWriteLimiter(req, res, next)
  );
  // Unified Hono API (src/api, shared with Edge) — after the write limiter + WAF, before express.json() (raw body intact)
  mountApiOnExpress(app, {
    fetchGatewayJson: (p, t) => fetchGatewayJson(p, t),
    getPlatformConfig: () => ({ ...platformConfig, featureFlags: runtimeFeatureFlags }),
    isBlocked: (req) => isIpBlocked(req),
    openTtsSocket: openNodeTtsSocket,
    synthesizeCloudTts: createGeminiCloudTts(),
    getLlmLatencySnapshot: () => ({
      providerMesh,
      displayNames: PROVIDER_DISPLAY_NAMES,
      traffic: getRealGatewayTrafficSummary(),
    }),
  });
  app.use(express.json({ limit: '15mb' }));
  app.use(['/api/chat', '/api/v1/chat', '/api/v1/stream/chat'], makeRateLimit(60_000, 60));
  app.use(
    [
      '/api/auth/login',
      '/api/v1/auth/login',
      '/api/auth/verify-2fa',
      '/api/auth/totp',
      '/api/admin/auth/verify',
    ],
    makeRateLimit(60_000, 10)
  );
  app.use('/api/mcp-tower', makeRateLimit(60_000, 30));

  // বাংলা মন্তব্য: default origin হার্ডকোড নয় — contracts SSOT (resolveBackendOrigin) থেকে;
  // SUPREMEAI_CORE_URL থাকলে সেটাই অগ্রাধিকার, নইলে SUPREMEAI_BACKEND_URL → SSOT default।
  const GATEWAY_BASE = (process.env.SUPREMEAI_CORE_URL?.trim() || resolveBackendOrigin()).replace(
    /\/+$/,
    ''
  );
  const fetchGatewayJson = createGatewayCatalogFetcher(GATEWAY_BASE);

  const mcpClusterServices = createMcpClusterServices();

  let runtimeFeatureFlags: Record<string, boolean> = createRuntimeFeatureFlags();
  const platformConfig = createPlatformConfig();
  const auditRecords: ServerAuditRecord[] = createAuditSeed(isProduction);
  const blockedIps: BlockedIpEntry[] = createBlockedIpsSeed(isProduction);
  let usersDb: ServerUser[] = [];
  let customerDirectory: ServerCustomerRecord[] = createCustomerDirectorySeed(isProduction);

  // বাংলা মন্তব্য: P0 #587 ফাইন্ডিং #2 — durable write ব্যর্থতা আর নীরবে চাপা পড়বে না।
  // কাউন্টার + লগ রাখা হলো যাতে audit_logs/platform_settings লেখা পড়ে যাওয়া অবিলম্বে
  // ধরা পড়ে (startup-এ verifyGatewaySchema কেবল স্কিমা-ড্রিফট ধরে, runtime ড্রপ নয়)।
  const durableWriteFailures = { auditLogs: 0, platformSettings: 0 };

  const isIpBlocked = (req: Request): boolean => {
    const clientIp = getClientIp(req);
    return blockedIps.some((entry) => entry.ip === clientIp);
  };

  const identity = createServerIdentityManager({
    getUsersDb: () => usersDb,
    getCustomerDirectory: () => customerDirectory,
    isHttpsRequest,
  });
  const {
    sessionsReady,
    activeAdminSessions,
    activeAuthSessions,
    activeRefreshTokens,
    upstreamTokenAdminCache,
    revokeLocalSessionToken,
    signLocalSessionToken,
    verifyLocalSessionToken,
    issueLocalRefreshToken,
    resolveRbacUserProfile,
    buildSafeAuthUser,
    setRefreshTokenCookie,
    setAdminSessionCookie,
    verifyBearerIdentity,
    resolveAuthenticatedEmail,
    getRequestUserEmail,
    verifyAdminAuthorization,
    requireAdminMiddleware,
    requireAuthMiddleware,
  } = identity;

  const resolveAuditActor = createResolveAuditActor({
    verifySessionToken: verifyLocalSessionToken,
    activeAuthSessions,
    activeAdminSessions,
    getUsersDb: () => usersDb,
  });

  const recordAudit = (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: Request
  ) => {
    const entry = {
      id: `audit_${Date.now()}_${secureRandomToken(4)}`,
      timestamp: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
      actor: actor || resolveAuditActor(req),
      action,
      resource,
      details,
      ipAddress: req ? getClientIp(req) : '127.0.0.1',
    };
    auditRecords.unshift(entry);
    if (auditRecords.length > 200) auditRecords.length = 200;
    // বাংলা মন্তব্য: durable audit write ব্যর্থ হলে কাউন্টার বাড়ে + লগ হয় — silent drop নয়।
    void supabaseRestRequest('audit_logs', 'POST', [buildDurableAuditRow(entry)]).catch(
      (error: unknown) => {
        durableWriteFailures.auditLogs += 1;
        console.error(
          `[durable] audit_logs write failed (#${durableWriteFailures.auditLogs}) — durable audit trail dropped an entry (actor=${String(entry.actor).replace(/[\r\n]/g, ' ')}, action=${String(entry.action).replace(/[\r\n]/g, ' ')}). ` +
            `Cause: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    );
  };
  installAdminIncidentsNodeDeps({ guard: requireAdminMiddleware, resolveAuditActor, recordAudit });

  registerMcpTowerRoutes(app, {
    mcpClusterServices,
    resolveAuditActor,
    recordAudit,
    verifyAdminAuthorization,
  });

  const persistPlatformState = () => {
    void supabaseRestRequest(
      'platform_settings',
      'POST',
      [
        {
          id: 'global',
          value: { blockedIps, runtimeFeatureFlags, platformConfig },
          updated_at: new Date().toISOString(),
        },
      ],
      'resolution=merge-duplicates,return=minimal'
    ).catch((error: unknown) => {
      // বাংলা মন্তব্য: platform_settings লেখা ব্যর্থ হলে IP-ban/ফ্ল্যাগ/কনফিগ restart-এ হারায় —
      // তাই কাউন্টার + লগ বাধ্যতামূলক (P0 #587 ফাইন্ডিং #2)।
      durableWriteFailures.platformSettings += 1;
      console.error(
        `[durable] platform_settings write failed (#${durableWriteFailures.platformSettings}) — blocked-IP/feature-flag/platform-config drift may be lost on restart. ` +
          `Cause: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  };
  await loadDurablePlatformState({
    blockedIps,
    runtimeFeatureFlags,
    platformConfig,
    auditRecords,
  });
  void verifyGatewaySchema();

  let providerMesh = createProviderMesh();
  let infisicalExtraVaultKeys = createInfisicalExtraVaultKeys(isProduction);
  const buildInfisicalVaultKeys = () =>
    buildProviderVaultKeys(providerMesh, infisicalExtraVaultKeys);

  registerAuthRoutes(app, {
    get customerDirectory() {
      return customerDirectory;
    },
    get usersDb() {
      return usersDb;
    },
    activeAuthSessions,
    activeAdminSessions,
    activeRefreshTokens,
    upstreamTokenAdminCache,
    revokeSessionToken: revokeLocalSessionToken,
    isIpBlocked,
    platformConfig,
    buildSafeAuthUser: (u, c) => buildSafeAuthUser(u, c),
    signLocalSessionToken: (p) => signLocalSessionToken(p),
    verifyLocalSessionToken,
    issueLocalRefreshToken,
    setRefreshTokenCookie,
    setAdminSessionCookie,
    resolveRbacUserProfile,
    recordAudit,
  });

  registerAuthTotpRoutes(app, {
    activeAuthSessions,
    activeAdminSessions,
    get customerDirectory() {
      return customerDirectory;
    },
    get usersDb() {
      return usersDb;
    },
    verifyLocalSessionToken,
    resolveRbacUserProfile,
    recordAudit,
  });

  // Mandatory RBAC authentication & rate limit on `/api/admin`, `/api/v1/admin`, and `/api/schema-parity`
  app.use(
    ['/api/admin', '/api/v1/admin'],
    routeRateLimit(600, { scope: 'area' }),
    requireAdminMiddleware
  );
  app.use('/api/schema-parity', routeRateLimit(60, { scope: 'area' }), requireAdminMiddleware);

  // prettier-ignore
  installAdminPlatformNodeDeps({
    guard: requireAdminMiddleware, platformConfig,
    get runtimeFeatureFlags() { return runtimeFeatureFlags; }, set runtimeFeatureFlags(v) { runtimeFeatureFlags = v; },
    customerDirectory, blockedIps, auditRecords, SUPPORTED_MODELS, activeAdminSessions,
    signLocalSessionToken: (payload, ttlMs) => signLocalSessionToken(payload as Parameters<typeof signLocalSessionToken>[0], ttlMs),
    persistPlatformState, resolveAuditActor, recordAudit,
  });

  // prettier-ignore
  installAdminCustomersNodeDeps({
    guard: requireAdminMiddleware, get customerDirectory() { return customerDirectory; }, set customerDirectory(v) { customerDirectory = v; },
    get usersDb() { return usersDb; }, set usersDb(v) { usersDb = v; },
    resolveAuditActor, recordAudit,
  });

  // prettier-ignore
  installAdminSecurityNodeDeps({
    guard: requireAdminMiddleware, blockedIps, auditRecords, persistPlatformState, resolveAuditActor, recordAudit, verifyAdminAuthorization,
  });

  // OA-002 agent-rules: in-route guard + core forward (SUPREMEAI_CORE_URL/SUPREMEAI_API_TOKEN)।
  // prettier-ignore
  installAdminAgentRulesNodeDeps(requireAdminMiddleware, resolveAuditActor, recordAudit);

  registerKnowledgeRoutes(app, {
    isProduction,
    resolveAuthenticatedEmail,
  });

  // prettier-ignore
  installAdminProvidersNodeDeps({
    guard: requireAdminMiddleware, get providerMesh() { return providerMesh; }, set providerMesh(v) { providerMesh = v; },
    get infisicalExtraVaultKeys() { return infisicalExtraVaultKeys; }, set infisicalExtraVaultKeys(v) { infisicalExtraVaultKeys = v; },
    PROVIDER_KEY_ENV, PROVIDER_DISPLAY_NAMES, maskServerSecret, probeProviderUpstream, testLlmCompletion, buildInfisicalVaultKeys,
    resolveAuditActor, recordAudit,
  });

  registerBillingRoutes(app, {
    get customerDirectory() {
      return customerDirectory;
    },
    get usersDb() {
      return usersDb;
    },
    fetchGatewayJson,
    getRequestUserEmail,
    resolveAuthenticatedEmail,
    verifyAdminAuthorization,
    verifyBearerIdentity,
    recordAudit,
    resolveAuditActor,
  });

  registerProjectsRoutes(app, {
    get customerDirectory() {
      return customerDirectory;
    },
    resolveAuthenticatedEmail,
  });

  registerTeamRoutes(app, {
    get customerDirectory() {
      return customerDirectory;
    },
    get usersDb() {
      return usersDb;
    },
    resolveAuthenticatedEmail,
  });

  registerPreferencesRoutes(app, {
    getRequestUserEmail,
    verifyLocalSessionToken,
    get usersDb() {
      return usersDb;
    },
    activeAuthSessions,
    supabaseRestRequest,
  });

  // prettier-ignore
  installAdminSystemNodeDeps({ guard: requireAdminMiddleware, resolveAuditActor, recordAudit });
  // prettier-ignore
  installAdminDbGovernanceNodeDeps({ guard: requireAdminMiddleware, resolveAuditActor, recordAudit });

  // Edge ↔ Node Parity Routes (/api/pool/*, /api/user/memories*, /api/research/*, & Supabase /api/admin/*)
  registerEdgeParityRoutes(app, {
    verifyBearerIdentity,
    resolveAuditActor,
    recordAudit,
  });

  registerStreamRoutes(app, {
    isIpBlocked,
    platformConfig,
    get customerDirectory() {
      return customerDirectory;
    },
    get runtimeFeatureFlags() {
      return runtimeFeatureFlags;
    },
    SUPPORTED_MODELS,
    TIER_RANK,
    verifyBearerIdentity,
    verifyAdminAuthorization,
    resolveServerAutoModel,
    resolveUpstreamGeminiModel,
    // বাংলা মন্তব্য (G2): brand→engine mapping না থাকলে fail closed — নিচের দুটো
    // একই module থেকে আসে, তাই production ctx-ও সৎ 503 SSE দেয় (নীরব fallback নয়)।
    isUnmappedBrandEngine,
    buildGeminiPartsFromMessage,
    buildGeminiGenerateConfig,
    collectGroundingSourcesAndUsage,
    executeFreeVisionCascade,
    extractTextFromMessageContent,
    messageHasActualImage,
    messageHasVisionOrAttachment,
    countImagesInMessages,
    resolveReasoningEffort,
    detectBengaliOrBanglish,
    classifyVisionHttpError,
    // বাংলা মন্তব্য: credentials না থাকলে sink = null; থাকলে PostgREST insert fire-and-forget।
    usageSink: createSupabaseUsageSink(),
  });

  app.use('/api/workspace', routeRateLimit(600, { scope: 'area' }), requireAuthMiddleware);
  // W3: terminal + files/file + project-run এখন shared Hono route — Node deps
  // (sandboxed shell, fs reader/walker, admin stdin-pipe runner) install হয়।
  installWorkspaceTerminalNodeDeps({
    mcpClusterServices: () => mcpClusterServices,
    PORT: () => PORT,
    apiKey: () => apiKey,
    // W3.5 auth-fix: mount L161 হওয়ায় Express guard (L522) এই পাথে কখনো চলে না।
    requireAuthMiddleware,
  });

  // বাংলা মন্তব্য: gmail-session, browser-vault, browser-proxy ও browser-schedules এখন
  // শেয়ার্ড Hono route — এখান থেকে Node deps (auth guard, gmail secret, vault store,
  // proxy SSRF/fetch, schedules file-store + cron) install হয় (mount-এর পরে, listen-এর আগে)।
  installWorkspaceNodeDeps({
    requireAuthMiddleware,
    resolveAuthenticatedEmail,
    get PORT() {
      return PORT;
    },
    get APP_VERSION() {
      return APP_VERSION;
    },
    safeFetchWithRedirectCheck,
  });

  registerGraphRoutes(app, {
    get mcpClusterServices() {
      return mcpClusterServices;
    },
  });

  registerAgentExecuteRoutes(app, {
    isIpBlocked,
    resolveAuthenticatedEmail,
    safeFetchWithRedirectCheck,
  });

  registerConversationsRoutes(app, {
    resolveAuthenticatedEmail,
  });

  registerControlPlaneRoutes(app, { recordAudit, isIpBlocked, requireAdminMiddleware });

  // Federation `/api/*` catch-all proxy — must stay last for /api
  registerFederationProxy(app, { gatewayBase: GATEWAY_BASE });

  const viteServerPromise = mountFrontend(app, { isProduction, rootDir: __dirname });
  registerErrorHandler(app, isProduction);

  const server = http.createServer(app);
  attachWebSocketBridges(server, {
    isProduction,
    blockedIps,
    platformConfig,
    getClientIp: (req) => getClientIp(req as unknown as Request),
    verifyBearerIdentity,
  });

  // বাংলা মন্তব্য: Redis session hydration শেষ না হওয়া পর্যন্ত listen নয় —
  // নইলে restart-এর পর প্রথম বৈধ session গুলো ভুলভাবে reject হতো।
  await sessionsReady;

  startServerLifecycle(server, { port: PORT, viteServerPromise });
}

installProcessFailureHandlers();

startServer().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
