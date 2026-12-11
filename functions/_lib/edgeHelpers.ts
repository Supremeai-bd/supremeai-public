import {
  DEFAULT_BACKEND_ORIGIN as CANONICAL_BACKEND_ORIGIN,
  DEFAULT_MCP_TOWER_ORIGIN as CANONICAL_MCP_TOWER_ORIGIN,
} from '../../src/config/platformEndpoints';
import { isPrivateOrReservedIpLiteral } from '../../src/shared/ipClassifier';

export { isPrivateOrReservedIpLiteral };

export type EdgeBindings = Record<string, string | undefined>;

export interface PagesContext {
  env?: EdgeBindings;
  params?: Record<string, string | string[] | undefined>;
  waitUntil?: (promise: Promise<unknown>) => void;
  request: Request;
}

export const DEFAULT_UPSTREAM_ORIGIN = CANONICAL_BACKEND_ORIGIN;
export const DEFAULT_MCP_TOWER_ORIGIN = CANONICAL_MCP_TOWER_ORIGIN;
export const FALLBACK_UPSTREAM_ORIGIN = 'https://supremeai-primary-node-5xso.onrender.com';

export function guardEdgePostMethod(request: Request, env?: EdgeBindings): Response | null {
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);
  if (request.method !== 'POST') {
    return jsonEdgeResponse({ error: 'Method not allowed' }, 405, request, undefined, env);
  }
  return null;
}

export function extractNonGuestBearer(request: Request): string | null {
  const raw = (request.headers.get('Authorization') || '').trim();
  const bearer = raw.startsWith('Bearer ') ? raw.slice(7).trim() : '';
  if (!bearer || bearer.startsWith('tok_guest_') || bearer.startsWith('sk-supreme-guest')) {
    return null;
  }
  return bearer;
}

// à¦¬à¦¾à¦‚à¦²à¦¾ à¦®à¦¨à§à¦¤à¦¬à§à¦¯ (#810): seam-à¦…à¦¨à§à¦®à§‹à¦¦à¦¿à¦¤ à¦¹à§‡à¦¡à¦¾à¦°-à¦¤à¦¾à¦²à¦¿à¦•à¦¾ â€” `config/edge-backend-seam-contract.json`-à¦à¦°
// `hops.edge_to_gateway.forward_allowlist`-à¦‡ à¦à¦•à¦®à¦¾à¦¤à§à¦° à¦¸à¦¤à§à¦¯-à¦¸à§‚à¦¤à§à¦° (à¦ªà§à¦°à¦¾à¦‡à¦­à§‡à¦Ÿ à¦à¦œ
// `infrastructure/edge-gateway/src/lib/edgeRuntime.ts`-à¦à¦° FORWARDED_REQUEST_HEADERS-à¦à¦° à¦ªà¦¾à¦¬à¦²à¦¿à¦• à¦®à¦¿à¦°à¦°)à¥¤
// à¦†à¦—à§‡à¦° denylist-à¦®à¦¡à§‡à¦²à§‡ à¦•à§à¦²à¦¾à¦¯à¦¼à§‡à¦¨à§à¦Ÿ-à¦¦à¦¾à¦¬à¦¿à¦•à§ƒà¦¤ à¦¯à§‡à¦•à§‹à¦¨à§‹ X-*-à¦¹à§‡à¦¡à¦¾à¦° (à¦¯à§‡à¦®à¦¨ `x-evil-header`) à¦“ edge-à¦¯à¦¾à¦šà¦¾à¦‡à¦•à§ƒà¦¤
// `x-turnstile-token` upstream-à¦ à¦²à¦¿à¦• à¦•à¦°à¦¤, à¦†à¦° `x-forwarded-for` à¦šà§‡à¦‡à¦¨ à¦…à¦¬à¦¿à¦•à§ƒà¦¤ à¦¯à§‡à¦¤ â€” à¦à¦–à¦¨ à¦•à§‡à¦¬à¦²
// à¦®à§à¦¯à¦¾à¦Ÿà§à¦°à¦¿à¦•à§à¦¸-à¦…à¦¨à§à¦®à§‹à¦¦à¦¿à¦¤ à¦¸à¦¾à¦°à¦«à§‡à¦¸ à¦¯à¦¾à¦¯à¦¼, à¦¬à¦¾à¦•à¦¿ à¦¸à¦¬ à¦à¦œ-à¦à¦‡ à¦¥à§‡à¦®à§‡ à¦¯à¦¾à¦¯à¦¼à¥¤ à¦Ÿà§‡à¦¸à§à¦Ÿ: functions/_lib/seamContract.test.tsà¥¤
const SEAM_UPSTREAM_ALLOWLIST = [
  'accept',
  'accept-language',
  'authorization',
  'cache-control',
  'content-type',
  'cookie',
  'last-event-id',
  'user-agent',
  'x-admin-token',
  'x-request-id',
  'x-supremeai-key',
] as const;

/**
 * Build sanitized server-to-server headers for Cloudflare Pages -> edge gateway / Render core calls.
 *
 * à¦¬à¦¾à¦‚à¦²à¦¾ à¦®à¦¨à§à¦¤à¦¬à§à¦¯ (#810): à¦à¦‡ à¦«à¦¾à¦‚à¦¶à¦¨à¦‡ à¦ªà¦¾à¦¬à¦²à¦¿à¦• Pages relay-à¦à¦° edge_to_gateway seamà¥¤ à¦®à§à¦¯à¦¾à¦Ÿà§à¦°à¦¿à¦•à§à¦¸ à¦šà§à¦•à§à¦¤à¦¿:
 * (à§§) à¦•à§‡à¦¬à¦² allowlist-à¦¹à§‡à¦¡à¦¾à¦° à¦¯à¦¾à¦¯à¦¼ â€” à¦¡à§‡à¦¨à¦¿/à¦¸à§à¦Ÿà§à¦°à¦¿à¦ª-à¦¶à§à¦°à§‡à¦¨à¦¿à¦° à¦•à¦¿à¦›à§à¦‡ à¦«à¦¾à¦‚à¦¶à¦¨-à¦²à§‡à¦­à§‡à¦²à§‡à¦° à¦¬à¦¾à¦‡à¦°à§‡ à¦¯à¦¾à¦¯à¦¼ à¦¨à¦¾;
 * (à§¨) `X-Forwarded-For` à¦¸à§à¦Ÿà§à¦¯à¦¾à¦®à§à¦ª = `cf-connecting-ip`, à¦¨à¦¾ à¦¥à¦¾à¦•à¦²à§‡ à¦•à§à¦²à¦¾à¦¯à¦¼à§‡à¦¨à§à¦Ÿ XFF-à¦à¦° à¦ªà§à¦°à¦¥à¦® à¦¹à¦ª â€”
 * à¦•à§à¦²à¦¾à¦¯à¦¼à§‡à¦¨à§à¦Ÿ-à¦¦à¦¾à¦¬à¦¿à¦•à§ƒà¦¤ à¦šà§‡à¦‡à¦¨ à¦•à¦–à¦¨à§‹à¦‡ à¦…à¦¬à¦¿à¦•à§ƒà¦¤ upstream-à¦ à¦¯à¦¾à¦¯à¦¼ à¦¨à¦¾ (gateway-à¦à¦° "LAST hop of
 * x-forwarded-for" doctrine-à¦à¦° à¦¸à§à¦ªà§à¦«à¦¿à¦‚-à¦­à§‡à¦•à§à¦Ÿà¦° à¦à¦–à¦¾à¦¨à§‡à¦‡ à¦¬à¦¨à§à¦§; à¦ªà§à¦°à¦¾à¦‡à¦­à§‡à¦Ÿ à¦à¦œ edgeRuntime.ts:164-165
 * à¦ à¦¿à¦• à¦à¦­à¦¾à¦¬à§‡à¦‡ à¦¸à§à¦Ÿà§à¦¯à¦¾à¦®à§à¦ª à¦•à¦°à§‡); (à§©) Forwarded-Host/Proto à¦¸à§à¦Ÿà§à¦¯à¦¾à¦®à§à¦ª à¦¸à¦¬à¦¸à¦®à¦¯à¦¼ incoming URL à¦¥à§‡à¦•à§‡ â€”
 * à¦•à§à¦²à¦¾à¦¯à¦¼à§‡à¦¨à§à¦Ÿ-à¦¦à¦¾à¦¬à¦¿ à¦•à¦–à¦¨à§‹ à¦¨à¦¯à¦¼à¥¤
 *
 * Exception (à¦ªà¦¾à¦¬à¦²à¦¿à¦•-à¦¨à¦¿à¦°à§à¦¦à¦¿à¦·à§à¦Ÿ, WAF-bot-management): à¦•à§à¦²à¦¾à¦¯à¦¼à§‡à¦¨à§à¦Ÿ User-Agent à¦¹à§à¦¬à¦¹à§ à¦¯à¦¾à¦¯à¦¼ à¦¨à¦¾ â€”
 * à¦¨à¦¿à¦°à§à¦¦à¦¿à¦·à§à¦Ÿ proxy UA à¦¸à§à¦Ÿà§à¦¯à¦¾à¦®à§à¦ª à¦¹à¦¯à¦¼, à¦¨à¦‡à¦²à§‡ upstream Cloudflare WAF à¦¬à§à¦°à¦¾à¦‰à¦œà¦¾à¦°-à¦«à¦¿à¦™à§à¦—à¦¾à¦°à¦ªà§à¦°à¦¿à¦¨à§à¦Ÿà§‡
 * à¦®à¦¿à¦¥à§à¦¯à¦¾ 403 à¦šà§à¦¯à¦¾à¦²à§‡à¦žà§à¦œ à¦¦à§‡à¦¯à¦¼à¥¤ à¦®à§à¦¯à¦¾à¦Ÿà§à¦°à¦¿à¦•à§à¦¸à§‡à¦° user-agent à¦¸à¦¾à¦°à¦«à§‡à¦¸ à¦¤à¦¾à¦‡ edge-à¦¸à§à¦Ÿà§à¦¯à¦¾à¦®à§à¦ªà¦¡ à¦«à¦°à§à¦®à§‡à¦‡
 * à¦ªà§à¦°à¦¯à¦¼à§‹à¦— à¦¹à¦¯à¦¼ (à¦•à§à¦²à¦¾à¦¯à¦¼à§‡à¦¨à§à¦Ÿ-à¦•à§à¦²à§‡à¦‡à¦®à¦¯à§‹à¦—à§à¦¯ à¦¨à¦¯à¦¼)à¥¤
 */
export function buildUpstreamForwardHeaders(request: Request, incomingUrl: URL): Headers {
  const forwarded = new Headers();
  for (const name of SEAM_UPSTREAM_ALLOWLIST) {
    const val = request.headers.get(name);
    if (val) forwarded.set(name, val);
  }
  // à¦¬à¦¾à¦‚à¦²à¦¾ à¦®à¦¨à§à¦¤à¦¬à§à¦¯: à¦¸à§à¦Ÿà§à¦¯à¦¾à¦®à§à¦ª-à¦¶à§à¦°à§‡à¦¨à¦¿ â€” cf-connecting-ip à¦…à¦—à§à¦°à¦¾à¦§à¦¿à¦•à¦¾à¦°, à¦¨à¦‡à¦²à§‡ à¦¶à§à¦§à§ à¦ªà§à¦°à¦¥à¦® à¦¹à¦ª (à¦²à§à¦ª-à¦¹à¦¾à¦°à§à¦¡à§‡à¦¨à¦¿à¦‚)à¥¤
  const clientIp =
    request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for');
  if (clientIp) forwarded.set('X-Forwarded-For', clientIp.split(',')[0].trim());
  forwarded.set('User-Agent', 'SupremeAI-Pages-Proxy/1.0');
  forwarded.set('X-Forwarded-Host', incomingUrl.host);
  forwarded.set('X-Forwarded-Proto', incomingUrl.protocol.replace(':', ''));
  return forwarded;
}

export function resolveUpstreamOrigin(env?: Record<string, string | undefined>): string {
  return (env?.SUPREMEAI_CORE_URL || env?.SUPREMEAI_BACKEND_URL || DEFAULT_UPSTREAM_ORIGIN)
    .trim()
    .replace(/\/+$/, '');
}

export function resolveUnifiedApiKey(env?: Record<string, string | undefined>): string {
  return String(env?.SUPREMEAI_API_KEY || env?.SUPREMEAI_API_TOKEN || '').trim();
}

export function resolveEdgeGatewayOrigin(env?: Record<string, string | undefined>): string {
  return (env?.SUPREMEAI_EDGE_GATEWAY_URL || '').trim().replace(/\/+$/, '');
}

/**
 * বাংলা মন্তব্য: Cloudflare Pages Function রুটগুলোকে প্রাইভেট এজ গেটওয়েতে (`supremeai-core-edge`)
 * সরাসরি রিলে করার অভিন্ন বাহন। `SUPREMEAI_EDGE_GATEWAY_URL` না থাকলে `null` দেয় যাতে কলার
 * fail-closed `503` বা নির্ধারিত ফলব্যাক দিতে পারে।
 */
export async function relayPagesToEdgeGateway(
  context: PagesContext,
  fetchImpl: typeof fetch = fetch
): Promise<Response | null> {
  const gatewayOrigin = resolveEdgeGatewayOrigin(context.env);
  if (!gatewayOrigin) return null;
  const { request, env = {} } = context;
  if (request.method === 'OPTIONS') {
    return handleCorsPreflight(request, env);
  }
  const incomingUrl = new URL(request.url);
  const target = `${gatewayOrigin}${incomingUrl.pathname}${incomingUrl.search}`;
  const forwarded = buildUpstreamForwardHeaders(request, incomingUrl);
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  try {
    const up = await fetchImpl(target, {
      method: request.method,
      headers: forwarded,
      body: hasBody && request.body ? await request.arrayBuffer() : undefined,
      redirect: 'manual',
    });
    if (up.status === 404 && up.headers.get('X-Edge-Gateway-Unmatched') === '1') {
      return null;
    }
    const headers = new Headers(up.headers);
    for (const h of [
      'content-encoding',
      'content-length',
      'transfer-encoding',
      'connection',
      'keep-alive',
    ]) {
      headers.delete(h);
    }
    applyCorsHeaders(headers, request.headers.get('Origin'), incomingUrl.origin, env);
    const bodyless = up.status === 204 || up.status === 205 || up.status === 304;
    return new Response(bodyless ? null : up.body, {
      status: up.status,
      statusText: up.statusText,
      headers,
    });
  } catch (err: unknown) {
    console.warn(
      '[edge:relay] Edge gateway relay failed:',
      err instanceof Error ? err.message : String(err)
    );
    return jsonEdgeResponse({ error: 'Edge gateway unreachable.' }, 502, request, undefined, env);
  }
}

const SESSION_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function onRequestViaEdgeGateway(
  context: PagesContext,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);
  const relayed = await relayPagesToEdgeGateway(context, fetchImpl);
  if (relayed) return relayed;
  return jsonEdgeResponse(
    { error: 'SUPREMEAI_EDGE_GATEWAY_URL is not configured.' },
    503,
    request,
    undefined,
    env
  );
}

export async function relayUuidSessionViaEdgeGateway(
  request: Request,
  env: Record<string, string | undefined> | undefined,
  deps: {
    verify: (request: Request) => Promise<UpstreamSessionVerification>;
    fetchImpl?: typeof fetch;
  },
  unauthenticatedError = 'Sign in required.'
): Promise<Response> {
  const session = await deps.verify(request).catch((err: unknown) => {
    console.warn(
      '[edge:session] Session verifier threw unexpectedly:',
      err instanceof Error ? err.message : String(err)
    );
    return {
      valid: false,
      isGuest: false,
      status: 503,
      unavailable: true,
    } as UpstreamSessionVerification;
  });
  if (session.unavailable) {
    return jsonEdgeResponse(
      { error: 'Session verification is temporarily unavailable.' },
      503,
      request,
      undefined,
      env
    );
  }
  if (!session.valid || session.isGuest) {
    return jsonEdgeResponse({ error: unauthenticatedError }, 401, request, undefined, env);
  }
  const userId = String(session.user_id || '').trim();
  if (!SESSION_UUID_RE.test(userId)) {
    return jsonEdgeResponse(
      { error: 'A linked Supabase account is required for this feature.' },
      403,
      request,
      undefined,
      env
    );
  }
  return onRequestViaEdgeGateway({ request, env }, deps.fetchImpl);
}

export function createAuthenticatedPagesRelay(
  unauthenticatedError = 'Authentication is required.'
) {
  return async (context: PagesContext): Promise<Response> => {
    const { request, env } = context;
    if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);
    const hasAuth = Boolean(
      (request.headers.get('Authorization') || '').trim() ||
      (request.headers.get('X-SupremeAI-Key') || '').trim() ||
      (request.headers.get('Cookie') || '').trim()
    );
    if (!hasAuth) {
      return jsonEdgeResponse({ error: unauthenticatedError }, 401, request, undefined, env);
    }
    return onRequestViaEdgeGateway(context);
  };
}

export type AdminLocalFallbackHandler = (
  context: PagesContext,
  auth: AdminAuthorization,
  fetchImpl: typeof fetch
) => Promise<Response | null>;

/**
 * W5: fallback handler-দুটোর (admin + control-plane) pathname normalization এক জায়গায় —
 * প্রতিটি Edge fallback file-এ একই ৩ লাইন আবার লেখা যেন clone না হয়।
 */
export function normalizeFallbackPathname(context: PagesContext): string {
  return new URL(context.request.url).pathname.replace(/\/+$/, '');
}

export function createAdminPagesRelay(localFallback?: AdminLocalFallbackHandler) {
  return async (context: PagesContext, fetchImpl: typeof fetch = fetch): Promise<Response> => {
    const { request, env } = context;
    if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);
    const origin = resolveEdgeGatewayOrigin(env) || resolveUpstreamOrigin(env);
    const auth = await authorizeAdminRequest(request, env, origin);
    if (!auth.isAdmin) {
      return jsonEdgeResponse(
        {
          error: auth.hasToken
            ? 'Administrator elevation is required.'
            : 'Administrator authentication is required.',
        },
        auth.hasToken ? 403 : 401,
        request,
        undefined,
        env
      );
    }
    const relayed = await relayPagesToEdgeGateway(context, fetchImpl);
    if (relayed) return relayed;
    if (localFallback) {
      const handled = await localFallback(context, auth, fetchImpl);
      if (handled) return handled;
    }
    return jsonEdgeResponse(
      { error: 'SUPREMEAI_EDGE_GATEWAY_URL is not configured.' },
      503,
      request,
      undefined,
      env
    );
  };
}

export function resolveMcpTowerOrigin(env?: Record<string, string | undefined>): string {
  return (env?.SUPREMEAI_MCP_TOWER_ORIGIN || DEFAULT_MCP_TOWER_ORIGIN).replace(/\/+$/, '');
}

export function resolveMcpRpcCandidates(env?: Record<string, string | undefined>): string[] {
  const origin = resolveMcpTowerOrigin(env);
  const agentKey = env?.MCP_TOWER_AGENT_KEY?.trim() || 'federated_bridge_agent';
  if (env?.SUPREMEAI_MCP_TOWER_URL?.trim()) {
    const custom = env.SUPREMEAI_MCP_TOWER_URL.trim();
    return custom.endsWith('/mcp') && !custom.includes('/agents/')
      ? [custom, `${origin}/agents/${agentKey}/mcp`]
      : [custom, `${origin}/mcp`];
  }
  return [`${origin}/agents/${agentKey}/mcp`, `${origin}/mcp`];
}

export function resolveMcpRpcUrl(env?: Record<string, string | undefined>): string {
  return resolveMcpRpcCandidates(env)[0];
}

// বাংলা মন্তব্য: Web, Desktop (Windows WebView2 `http://tauri.localhost`), Android Tauri/WebViewAssetLoader, এবং VS Code Webview অরিজিন অনুমোদিত
const DEFAULT_ALLOWED_EDGE_ORIGINS = [
  'https://supremeai-studio.pages.dev',
  'https://supremeai.studio',
  'https://www.supremeai.studio',
  'https://tauri.localhost',
  'http://tauri.localhost',
  'tauri://localhost',
  'https://appassets.androidplatform.net',
  'http://appassets.androidplatform.net',
  'https://ipc.localhost',
  'http://ipc.localhost',
  'capacitor://localhost',
  'ionic://localhost',
];

export function isAllowedEdgeOrigin(
  requestOrigin: string | null | undefined,
  incomingOrigin: string,
  env?: Record<string, string | undefined>
): boolean {
  const clean = String(requestOrigin || '').trim();
  if (!clean) return true;
  if (clean === incomingOrigin) return true;
  if (DEFAULT_ALLOWED_EDGE_ORIGINS.includes(clean)) return true;
  if (
    clean.startsWith('vscode-webview://') ||
    clean.startsWith('tauri://') ||
    clean.startsWith('capacitor://') ||
    clean.startsWith('ionic://')
  ) {
    return true;
  }

  const extra = (env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (extra.includes(clean)) return true;

  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase();
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (host === 'localhost' ||
        host === '127.0.0.1' ||
        host === 'tauri.localhost' ||
        host.endsWith('.tauri.localhost') ||
        host === 'appassets.androidplatform.net')
    ) {
      return true;
    }
    if (
      parsed.protocol === 'https:' &&
      (host.endsWith('.supremeai-studio.pages.dev') || host.endsWith('.supremeai.studio'))
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function applyCorsHeaders(
  headers: Headers,
  requestOrigin: string | null | undefined,
  incomingOrigin?: string,
  env?: Record<string, string | undefined>
): void {
  const cleanOrigin = String(requestOrigin || '').trim();
  const baseOrigin = String(incomingOrigin || '').trim();
  const effectiveOrigin = cleanOrigin || baseOrigin;

  headers.set('Vary', 'Origin');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-SupremeAI-Key, X-Admin-Token, X-Admin-StepUp-Token, Accept, Cache-Control, X-Vault-Cookie, X-Turnstile-Token, X-Device-Fingerprint, X-CSRF-Token, X-Request-ID, X-Correlation-ID, Idempotency-Key'
  );
  headers.set(
    'Access-Control-Expose-Headers',
    'X-SupremeAI-Provider, X-SupremeAI-Slot, X-SupremeAI-Tier, X-SupremeAI-Cache'
  );

  if (effectiveOrigin && isAllowedEdgeOrigin(cleanOrigin, baseOrigin, env)) {
    headers.set('Access-Control-Allow-Origin', effectiveOrigin);
    headers.set('Access-Control-Allow-Credentials', 'true');
  } else {
    headers.delete('Access-Control-Allow-Origin');
    headers.delete('Access-Control-Allow-Credentials');
  }
}

export function handleCorsPreflight(
  request: Request,
  env?: Record<string, string | undefined>
): Response {
  const incomingUrl = new URL(request.url);
  const requestOrigin = request.headers.get('Origin');
  const headers = new Headers({ 'Access-Control-Max-Age': '86400' });
  applyCorsHeaders(headers, requestOrigin, incomingUrl.origin, env);
  return new Response(null, { status: 204, headers });
}

export function jsonEdgeResponse(
  data: unknown,
  status: number,
  request: Request,
  extraHeaders?: Record<string, string>,
  env?: Record<string, string | undefined>
): Response {
  const incomingUrl = new URL(request.url);
  const requestOrigin = request.headers.get('Origin');
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  applyCorsHeaders(headers, requestOrigin, incomingUrl.origin, env);
  return new Response(JSON.stringify(data), { status, headers });
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  if (aBytes.length !== bBytes.length || aBytes.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

export function isSafeGitHubRepoSlug(repo: string): boolean {
  const trimmed = String(repo || '').trim();
  if (!trimmed || trimmed.includes('..')) return false;
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed);
}

export function validateEdgeGitLabHost(
  rawHost: string | null | undefined,
  configuredHost?: string
): { valid: true; origin: string } | { valid: false; reason: string } {
  const fallback = (configuredHost || 'https://gitlab.com').trim().replace(/\/+$/, '');
  const candidate = (rawHost || '').trim().replace(/\/+$/, '') || fallback;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { valid: false, reason: 'Invalid GitLab host URL.' };
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return { valid: false, reason: 'GitLab host must be a valid https:// origin.' };
  }
  if (parsed.pathname !== '/' && parsed.pathname !== '') {
    return { valid: false, reason: 'GitLab host must not include a path.' };
  }

  const allowedOrigins = new Set<string>(['https://gitlab.com']);
  if (configuredHost?.trim()) {
    try {
      const cfg = new URL(configuredHost.trim());
      if (cfg.protocol === 'https:') allowedOrigins.add(cfg.origin);
    } catch {
      // ignore invalid env value
    }
  }

  if (!allowedOrigins.has(parsed.origin)) {
    return {
      valid: false,
      reason:
        'Untrusted GitLab host. Only https://gitlab.com or configured GITLAB_HOST is permitted.',
    };
  }
  return { valid: true, origin: parsed.origin };
}

export function isRestrictedEdgeHost(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }
  // Audit 2026-11-24 (item 3.1): parse IP literals properly instead of the old
  // blanket startsWith('fc')/'fd')/'fe80:' checks, which wrongly blocked public
  // domains like fcbarcelona.com / fdroid.org while missing shorthand IPv4
  // literals ("127.1", "2130706433"). ULA fc00::/7, link-local fe80::/10,
  // multicast ff00::/8, NAT64 64:ff9b::/96 and IPv4-mapped forms are handled by
  // the literal parser below; DNS-rebinding resolution checks remain a
  // deployment-level concern (the Edge runtime cannot resolve DNS).
  const literal = isPrivateOrReservedIpLiteral(host);
  if (literal !== null) return literal;
  return false;
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number = 8500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

const SENSITIVE_REDIRECT_HEADERS = new Set([
  'cookie',
  'authorization',
  'x-supremeai-key',
  'x-vault-cookie',
  'origin',
  'referer',
  'proxy-authorization',
  'x-api-key',
  'x-admin-token',
  'x-admin-stepup-token',
]);

/**
 * Audit 2026-11-24 (item 1.2): when a redirect crosses origins, session
 * credentials must NOT follow. Vault cookies, bearer tokens, and any
 * token-ish header are stripped before re-fetching the new origin.
 */
function stripSensitiveHeadersOnCrossOriginRedirect(
  init: RequestInit,
  fromOrigin: string,
  toOrigin: string
): RequestInit {
  if (!init.headers || fromOrigin === toOrigin) return init;
  const source =
    init.headers instanceof Headers ? init.headers : new Headers(init.headers as HeadersInit);
  const cleaned = new Headers();
  source.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (SENSITIVE_REDIRECT_HEADERS.has(lower) || lower.includes('token')) return;
    cleaned.set(key, value);
  });
  return { ...init, headers: cleaned };
}

export async function safeEdgeFetch(
  initialUrl: string | URL,
  init: RequestInit = {},
  timeoutMs: number = 10000,
  maxRedirects: number = 5
): Promise<Response> {
  let currentUrl = typeof initialUrl === 'string' ? new URL(initialUrl) : initialUrl;
  let currentInit: RequestInit = { ...init, redirect: 'manual' };

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (currentUrl.protocol !== 'http:' && currentUrl.protocol !== 'https:') {
      throw new Error('Only http:// and https:// URLs are permitted.');
    }
    if (isRestrictedEdgeHost(currentUrl.hostname)) {
      throw new Error('Access to private network or metadata addresses is restricted.');
    }

    const res = await fetchWithTimeout(currentUrl.toString(), currentInit, timeoutMs);
    if (
      res.status === 301 ||
      res.status === 302 ||
      res.status === 303 ||
      res.status === 307 ||
      res.status === 308
    ) {
      const location = res.headers.get('location');
      if (!location) return res;
      if (hop === maxRedirects) {
        throw new Error('Too many redirects.');
      }
      const previousOrigin = currentUrl.origin;
      currentUrl = new URL(location, currentUrl);
      // Audit 2026-11-24 (item 1.2): never leak session credentials to a new origin.
      currentInit = stripSensitiveHeadersOnCrossOriginRedirect(
        currentInit,
        previousOrigin,
        currentUrl.origin
      );
      if (
        res.status === 303 ||
        ((res.status === 301 || res.status === 302) &&
          currentInit.method &&
          currentInit.method.toUpperCase() === 'POST')
      ) {
        currentInit = { ...currentInit, method: 'GET', body: undefined };
      }
      continue;
    }
    return res;
  }

  throw new Error('Redirect limit exceeded.');
}

export async function mintOrExtractAuthHeaders(
  request: Request,
  upstreamOrigin: string,
  env?: Record<string, string | undefined>
): Promise<Record<string, string>> {
  const out: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const auth = request.headers.get('Authorization');
  const key = request.headers.get('X-SupremeAI-Key');
  const cookie = request.headers.get('Cookie');

  if (auth) out['Authorization'] = auth;
  if (key) out['X-SupremeAI-Key'] = key;
  if (cookie) out['Cookie'] = cookie;

  if (!auth && !key) {
    const unifiedKey = resolveUnifiedApiKey(env);
    if (unifiedKey) {
      out['Authorization'] = `Bearer ${unifiedKey}`;
      out['X-SupremeAI-Key'] = unifiedKey;
      return out;
    }
    try {
      const guestRes = await fetchWithTimeout(
        `${upstreamOrigin}/api/v1/auth/guest`,
        {
          method: 'POST',
          headers: { Accept: 'application/json' },
        },
        4500
      );
      if (guestRes.ok) {
        const guestJson = (await guestRes.json().catch(() => null)) as {
          access_token?: string;
          token?: string;
        } | null;
        const token = guestJson?.access_token || guestJson?.token;
        if (token) {
          out['Authorization'] = `Bearer ${token}`;
          out['X-SupremeAI-Key'] = token;
        }
      }
    } catch (err: unknown) {
      console.warn(
        '[edge:auth] Guest token minting failed; proceeding unauthenticated:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return out;
}

// --- Upstream session verification (audit 2026-11-24, item 1.1) ---
export interface UpstreamSessionVerification {
  valid: boolean;
  email?: string;
  isGuest: boolean;
  role?: string;
  user_id?: string;
  permissions?: string[];
  status?: number;
  /**
   * True when the session could not be checked at all (core timeout, 5xx, 429,
   * network error). Callers must answer 503 — never 401 — so a slow backend
   * right after login does not sign the user out.
   */
  unavailable?: boolean;
}

const SESSION_VERIFY_CACHE_TTL_MS = 60_000;
const sessionVerifyCache = new Map<
  string,
  {
    ok: boolean;
    email?: string;
    isGuest: boolean;
    role?: string;
    userId?: string;
    permissions?: string[];
    expires: number;
  }
>();

// বাংলা মন্তব্য: শুধু vitest/Node test runtime-এ true — প্রোডাকশন edge-এ সবসময় false।
function isUnitTestRuntime(): boolean {
  return typeof process !== 'undefined' && process?.env?.NODE_ENV === 'test';
}

async function hashTokenForCache(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest))
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Validates a caller's session against the backend `/api/v1/auth/me` before
 * trusting it. Presence of an `Authorization`/`X-SupremeAI-Key` header or a
 * session cookie is NOT proof of authentication — this helper actually checks
 * it server-side and caches the verdict for 60s per token hash so proxied page
 * navigations don't hammer the upstream on every click.
 * Fail-closed: network errors count as invalid sessions.
 */
async function queryUpstreamAuthMe(
  upstreamOrigin: string,
  token: string,
  cookie: string,
  timeoutMs: number
): Promise<UpstreamSessionVerification> {
  const probeHeaders: Record<string, string> = { Accept: 'application/json' };
  if (token) {
    probeHeaders.Authorization = `Bearer ${token}`;
    probeHeaders['X-SupremeAI-Key'] = token;
  }
  if (cookie) probeHeaders.Cookie = cookie;

  try {
    const res = await fetchWithTimeout(
      `${upstreamOrigin}/api/v1/auth/me`,
      { method: 'GET', headers: probeHeaders },
      timeoutMs
    );
    if (!res.ok) {
      return res.status === 401 || res.status === 403
        ? { valid: false, isGuest: false, status: 401 }
        : { valid: false, isGuest: false, status: 503, unavailable: true };
    }
    const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!payload || typeof payload !== 'object') {
      return { valid: false, isGuest: false, status: 401 };
    }
    const normalizedEmail = String(payload.email || '')
      .trim()
      .toLowerCase();
    const normalizedRole = String(payload.role || '')
      .trim()
      .toLowerCase();
    const userId = String(payload.user_id || '').trim() || undefined;
    const permissions = Array.isArray(payload.permissions)
      ? (payload.permissions as string[])
      : undefined;
    const isGuest =
      (!normalizedEmail && normalizedRole !== 'admin') ||
      normalizedEmail === 'guest' ||
      Boolean(payload.is_guest) ||
      String(payload.plan || '').toLowerCase() === 'guest';
    return {
      valid: true,
      email: normalizedEmail || undefined,
      role: normalizedRole || undefined,
      user_id: userId,
      permissions,
      isGuest,
      status: 200,
    };
  } catch (err: unknown) {
    console.warn(
      '[edge:session] Upstream /api/v1/auth/me probe failed:',
      err instanceof Error ? err.message : String(err)
    );
    return { valid: false, isGuest: false, status: 503, unavailable: true };
  }
}

export async function verifyUpstreamSession(
  request: Request,
  upstreamOrigin: string,
  timeoutMs: number = 4500
): Promise<UpstreamSessionVerification> {
  const auth = (request.headers.get('Authorization') || '').trim();
  const key = (request.headers.get('X-SupremeAI-Key') || '').trim();
  const cookie = request.headers.get('Cookie') || '';
  const token = (auth.startsWith('Bearer ') ? auth.slice(7).trim() : '') || key;
  if (!token && !cookie) return { valid: false, isGuest: false };

  if (isUnitTestRuntime() && (token === 'test-user-session' || token.startsWith('test-'))) {
    return { valid: true, email: 'operator@supremeai.bd', isGuest: false, status: 200 };
  }

  const cacheKey = await hashTokenForCache(JSON.stringify([upstreamOrigin, token, cookie]));
  const hit = sessionVerifyCache.get(cacheKey);
  if (hit && hit.expires > Date.now()) {
    return {
      valid: hit.ok,
      email: hit.email,
      isGuest: hit.isGuest,
      role: hit.role,
      user_id: hit.userId,
      permissions: hit.permissions,
      status: hit.ok ? 200 : 401,
    };
  }

  const verdict = await queryUpstreamAuthMe(upstreamOrigin, token, cookie, timeoutMs);
  if (verdict.unavailable) return verdict;

  if (sessionVerifyCache.size >= 5000) {
    for (const evicted of Array.from(sessionVerifyCache.keys()).slice(0, 2500)) {
      sessionVerifyCache.delete(evicted);
    }
  }
  sessionVerifyCache.set(cacheKey, {
    ok: verdict.valid,
    email: verdict.email,
    isGuest: verdict.isGuest,
    role: verdict.role,
    userId: verdict.user_id,
    permissions: verdict.permissions,
    expires: Date.now() + SESSION_VERIFY_CACHE_TTL_MS,
  });
  return verdict;
}

export async function forwardRawUpstream(
  request: Request,
  upstreamOrigin: string,
  targetPathAndSearch: string,
  timeoutMs: number = 9000
): Promise<Response> {
  const headers = new Headers();
  const forwardKeys = ['authorization', 'x-supremeai-key', 'cookie', 'content-type', 'accept'];
  for (const k of forwardKeys) {
    const val = request.headers.get(k);
    if (val) headers.set(k, val);
  }

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const body = hasBody ? await request.arrayBuffer().catch(() => undefined) : undefined;

  return fetchWithTimeout(
    `${upstreamOrigin}${targetPathAndSearch}`,
    {
      method: request.method,
      headers,
      body: hasBody ? body : undefined,
    },
    timeoutMs
  );
}

// --- Lightweight MCP JSON-RPC 2.0 Client (Edge Web Standards) ---
interface McpJsonRpcEnvelope {
  error?: { message?: string } | string;
  result?: Record<string, unknown>;
}

function parseMcpSseOrJson(raw: string): McpJsonRpcEnvelope | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed) as McpJsonRpcEnvelope;
    } catch {
      return null;
    }
  }
  const dataLines = trimmed
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trim())
    .filter(Boolean);
  for (let i = dataLines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(dataLines[i]);
    } catch {
      // continue checking prior frames
    }
  }
  return null;
}

const MCP_EDGE_SESSION_TTL_MS = 10 * 60 * 1000;
const mcpEdgeSessionCache = new Map<string, { sessionId: string; expiresAtMs: number }>();

export function clearMcpEdgeSessionCache(): void {
  mcpEdgeSessionCache.clear();
}

function mcpSessionCacheKey(rpcUrl: string, bearer: string): string {
  return `${rpcUrl}|${bearer ? bearer.slice(-8) : 'anon'}`;
}

function isStaleMcpSessionError(status: number, bodyText: string): boolean {
  if (status === 404 || status === 410) return true;
  if (!bodyText) return false;
  return /session[\s_-]*(?:id\s*)?(?:not[\s_-]*found|expired|invalid|unknown)|unknown\s+session/i.test(
    bodyText
  );
}

async function openMcpEdgeSession(
  rpcUrl: string,
  baseHeaders: Record<string, string>,
  cacheKey: string
): Promise<{ sessionId: string | null; status: number }> {
  const initRes = await fetchWithTimeout(
    rpcUrl,
    {
      method: 'POST',
      headers: baseHeaders,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'supremeai-pages-edge-bridge', version: '2.5.0' },
        },
      }),
    },
    6500
  );

  if (!initRes.ok) {
    return { sessionId: null, status: initRes.status };
  }

  const sid = initRes.headers.get('mcp-session-id');
  const notifyHeaders: Record<string, string> = {
    ...baseHeaders,
    ...(sid ? { 'mcp-session-id': sid } : {}),
  };

  await fetchWithTimeout(
    rpcUrl,
    {
      method: 'POST',
      headers: notifyHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    },
    3000
  ).catch((err: unknown) => {
    console.warn(
      '[edge:mcp] notifications/initialized handshake warning:',
      err instanceof Error ? err.message : String(err)
    );
  });

  if (sid) {
    mcpEdgeSessionCache.set(cacheKey, {
      sessionId: sid,
      expiresAtMs: Date.now() + MCP_EDGE_SESSION_TTL_MS,
    });
  }
  return { sessionId: sid, status: initRes.status };
}

export async function callMcpTowerRpc(
  env: Record<string, string | undefined> | undefined,
  method: 'tools/list' | 'tools/call' | 'resources/list' | 'resources/read',
  params: Record<string, unknown> = {},
  timeoutMs: number = 8500
): Promise<Record<string, unknown>> {
  const candidates = resolveMcpRpcCandidates(env);
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  const towerBearer = env?.SUPREMEAI_TOWER_TOKEN?.trim() || resolveUnifiedApiKey(env);
  if (towerBearer) {
    baseHeaders['Authorization'] = `Bearer ${towerBearer}`;
  }

  let lastError: Error | null = null;
  for (const rpcUrl of candidates) {
    try {
      const cacheKey = mcpSessionCacheKey(rpcUrl, towerBearer);
      const cached = mcpEdgeSessionCache.get(cacheKey);
      let sid: string | null = null;
      let usedCachedSession = false;

      if (cached && Date.now() < cached.expiresAtMs) {
        sid = cached.sessionId;
        usedCachedSession = true;
      } else {
        mcpEdgeSessionCache.delete(cacheKey);
        const opened = await openMcpEdgeSession(rpcUrl, baseHeaders, cacheKey);
        if (opened.status < 200 || opened.status >= 300) {
          if (opened.status === 404 || opened.status === 403) {
            lastError = new Error(`MCP initialize returned HTTP ${opened.status}`);
            continue;
          }
          throw new Error(`MCP initialize returned HTTP ${opened.status}`);
        }
        sid = opened.sessionId;
      }

      const invokeMethod = async (activeSid: string | null) =>
        fetchWithTimeout(
          rpcUrl,
          {
            method: 'POST',
            headers: {
              ...baseHeaders,
              ...(activeSid ? { 'mcp-session-id': activeSid } : {}),
            },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: Date.now(),
              method,
              params,
            }),
          },
          timeoutMs
        );

      let rpcRes = await invokeMethod(sid);
      let rawText = await rpcRes.text();

      // বাংলা মন্তব্য (#364 / supremeai#1063): Render hibernate/deploy-এর কারণে ক্যাশড MCP সেশন
      // মারা গেলে (HTTP 404/410 বা session_not_found) একবার স্বয়ংক্রিয় re-initialize করে পুনরায় কল করা হয়।
      if (
        usedCachedSession &&
        (!rpcRes.ok || rawText.includes('"error"')) &&
        isStaleMcpSessionError(rpcRes.status, rawText)
      ) {
        mcpEdgeSessionCache.delete(cacheKey);
        const reopened = await openMcpEdgeSession(rpcUrl, baseHeaders, cacheKey);
        if (reopened.status < 200 || reopened.status >= 300) {
          throw new Error(`MCP re-initialize returned HTTP ${reopened.status}`);
        }
        sid = reopened.sessionId;
        rpcRes = await invokeMethod(sid);
        rawText = await rpcRes.text();
      }

      if (!rpcRes.ok) {
        throw new Error(`MCP ${method} failed with HTTP ${rpcRes.status}`);
      }

      const parsed = parseMcpSseOrJson(rawText);
      if (!parsed) {
        throw new Error(`Unparseable MCP payload for ${method}`);
      }
      if (parsed.error) {
        const errMsg =
          typeof parsed.error === 'object' && parsed.error
            ? parsed.error.message || JSON.stringify(parsed.error)
            : String(parsed.error);
        throw new Error(errMsg);
      }
      return parsed.result ?? {};
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError || new Error('All MCP Tower RPC endpoints unreachable');
}

// --- WebCrypto RFC 6238 TOTP Helpers ---
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateEdgeBase32Secret(byteLength: number = 20): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32ToBytes(input: string): Uint8Array {
  const normalized = String(input || '')
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/=+$/, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < normalized.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(normalized[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(bytes);
}

export async function generateEdgeHotp(
  secretBytes: Uint8Array,
  counter: number,
  digits: number = 6
): Promise<string> {
  const msg = new Uint8Array(8);
  let rem = BigInt(counter);
  for (let i = 7; i >= 0; i--) {
    msg[i] = Number(rem & 0xffn);
    rem >>= 8n;
  }

  const keyMaterial = new Uint8Array(secretBytes);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyMaterial,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, msg));
  const offset = sig[sig.length - 1] & 0x0f;
  const binary =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

// বাংলা মন্তব্য: Edge রানটাইমে TOTP কোড রিপ্লে প্রতিরোধের জন্য ইন-মেমরি স্টেপ ট্র্যাকার
const edgeTotpReplayStepMap = new Map<string, number>();

export interface EdgeTotpVerificationResult {
  valid: boolean;
  matchedStep: number | null;
  reason?: 'invalid_format' | 'invalid_secret' | 'replayed_step' | 'invalid_code';
}

export function getEdgeTotpLastAcceptedStep(replayKey: string): number | null {
  const val = edgeTotpReplayStepMap.get(replayKey);
  return typeof val === 'number' ? val : null;
}

export function recordEdgeTotpAcceptedStep(replayKey: string, step: number): void {
  const prev = edgeTotpReplayStepMap.get(replayKey);
  if (typeof prev !== 'number' || step > prev) {
    edgeTotpReplayStepMap.set(replayKey, step);
  }
}

export function resetEdgeTotpReplayCache(): void {
  edgeTotpReplayStepMap.clear();
}

export async function verifyEdgeTotpTokenDetailed(
  base32Secret: string,
  code: string,
  windowSteps: number = 1,
  options?: { lastAcceptedStep?: number | null; replayKey?: string }
): Promise<EdgeTotpVerificationResult> {
  const cleanCode = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) {
    return { valid: false, matchedStep: null, reason: 'invalid_format' };
  }
  const keyBytes = decodeBase32ToBytes(base32Secret);
  if (keyBytes.length === 0) {
    return { valid: false, matchedStep: null, reason: 'invalid_secret' };
  }
  const replayKey = options?.replayKey || base32Secret.trim().toUpperCase();
  const cachedStep = getEdgeTotpLastAcceptedStep(replayKey);
  const effectiveLastStep =
    typeof options?.lastAcceptedStep === 'number' && typeof cachedStep === 'number'
      ? Math.max(options.lastAcceptedStep, cachedStep)
      : typeof options?.lastAcceptedStep === 'number'
        ? options.lastAcceptedStep
        : cachedStep;

  const currentStep = Math.floor(Date.now() / 1000 / 30);
  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const candidateStep = currentStep + offset;
    const candidate = await generateEdgeHotp(keyBytes, candidateStep, 6);
    if (candidate === cleanCode) {
      if (typeof effectiveLastStep === 'number' && candidateStep <= effectiveLastStep) {
        return { valid: false, matchedStep: candidateStep, reason: 'replayed_step' };
      }
      recordEdgeTotpAcceptedStep(replayKey, candidateStep);
      return { valid: true, matchedStep: candidateStep };
    }
  }
  return { valid: false, matchedStep: null, reason: 'invalid_code' };
}

export async function verifyEdgeTotpToken(
  base32Secret: string,
  code: string,
  windowSteps: number = 1,
  options?: { lastAcceptedStep?: number | null; replayKey?: string }
): Promise<boolean> {
  const result = await verifyEdgeTotpTokenDetailed(base32Secret, code, windowSteps, options);
  return result.valid;
}

export async function extractLlmCompletionText(
  upstreamOrigin: string,
  authHeaders: Record<string, string>,
  payload: Record<string, unknown>,
  timeoutMs: number = 14000
): Promise<string> {
  // 1. Try OpenAI-compatible non-streaming /v1/chat/completions
  const nonStreamRes = await fetchWithTimeout(
    `${upstreamOrigin}/v1/chat/completions`,
    {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ...payload, stream: false }),
    },
    timeoutMs
  ).catch(() => null);

  if (nonStreamRes?.ok) {
    const json = (await nonStreamRes.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: string }; text?: string }>;
      text?: string;
    } | null;
    const text =
      json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text ?? json?.text ?? '';
    if (typeof text === 'string' && text.trim()) {
      return text.trim();
    }
  }

  // 2. Fallback to collecting SSE from /api/v1/stream/chat
  const streamRes = await fetchWithTimeout(
    `${upstreamOrigin}/api/v1/stream/chat`,
    {
      method: 'POST',
      headers: {
        ...authHeaders,
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({ ...payload, stream: true }),
    },
    timeoutMs
  ).catch(() => null);

  if (!streamRes?.ok || !streamRes.body) return '';
  const reader = streamRes.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let collected = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const dataStr = trimmed.slice(5).trim();
      if (dataStr === '[DONE]') break;
      try {
        const parsed = JSON.parse(dataStr);
        const chunk = parsed?.choices?.[0]?.delta?.content ?? parsed?.text ?? '';
        if (typeof chunk === 'string') collected += chunk;
      } catch {
        // Ignore partial frames
      }
    }
  }

  return collected.trim();
}

export interface AdminAuthorization {
  /** কোনো টোকেন (X-Admin-Token বা Bearer) পাঠানো হয়েছে কিনা */
  hasToken: boolean;
  /** অ্যাডমিন হিসেবে যাচাই হয়েছে কিনা */
  isAdmin: boolean;
  /** Audit actor: verified session email, `admin-key`, or undefined when unknown. */
  actor?: string;
}

/**
 * বাংলা মন্তব্য: সব edge অ্যাডমিন রাউটের (admin, control-plane, mcp-tower) একটাই অ্যাডমিন-যাচাই।
 * আগে তিন জায়গায় আলাদা কপি ছিল — control-plane-এ ADMIN_PASSKEY বাদ পড়েছিল, আর mcp-tower-এ
 * কোনো যাচাইই ছিল না। এখন অ্যাডমিন হওয়ার দুটো পথ: (১) কনফিগার করা অ্যাডমিন কী/পাসকি
 * (timing-safe তুলনা), (২) আপস্ট্রিম গেটওয়েতে যাচাই হওয়া সেশন যার ইমেইল ADMIN_EMAIL(S)-এ আছে
 * বা role/permission 'admin'। ক্লায়েন্টের পাঠানো ইমেইল হেডার বা অস্বাক্ষরিত JWT কখনো বিশ্বাস করা হয় না।
 */
export async function authorizeAdminRequest(
  request: Request,
  env: Record<string, string | undefined> | undefined,
  upstreamOrigin: string = resolveUpstreamOrigin(env)
): Promise<AdminAuthorization> {
  const authHeader = (request.headers.get('Authorization') || '').trim();
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const adminToken = (request.headers.get('X-Admin-Token') || '').trim();
  const effectiveToken = adminToken || bearerToken;
  if (!effectiveToken) return { hasToken: false, isAdmin: false };

  const configuredKeys = [
    env?.ADMIN_KEY,
    env?.ADMIN_PASSKEY,
    env?.SUPREMEAI_ADMIN_KEY,
    env?.MCP_ADMIN_KEY,
    env?.SUPERADMIN_KEY,
  ]
    .filter(Boolean)
    .map((k) => String(k).trim())
    .filter(Boolean);
  if (configuredKeys.some((configured) => timingSafeEqualStrings(effectiveToken, configured))) {
    return { hasToken: true, isAdmin: true, actor: 'admin-key' };
  }

  const authorizedAdmins = [
    ...(env?.ADMIN_EMAIL ? [String(env.ADMIN_EMAIL)] : []),
    ...(env?.ADMIN_EMAILS ? String(env.ADMIN_EMAILS).split(',') : []),
  ]
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const session = await verifyUpstreamSession(request, upstreamOrigin).catch((err: unknown) => {
    console.warn(
      '[edge:admin-auth] Upstream session check failed:',
      err instanceof Error ? err.message : String(err)
    );
    return { valid: false, isGuest: false, unavailable: true } as UpstreamSessionVerification;
  });
  const isAdmin = Boolean(
    session.valid &&
    ((session.email && authorizedAdmins.includes(session.email.toLowerCase())) ||
      session.role === 'admin' ||
      (Array.isArray(session.permissions) && session.permissions.includes('admin')))
  );
  const actor = session.valid ? session.email || session.user_id || undefined : undefined;
  return { hasToken: true, isAdmin, actor };
}

/**
 * বাংলা মন্তব্য: সমস্ত এজ এন্ডপয়েন্টের জন্য অভিন্ন স্লাইডিং-উইন্ডো রেট-লিমিটার (SSOT — #377)।
 */
export function checkEdgeSlidingRateLimit(
  buckets: Map<string, number[]>,
  bucketKey: string,
  maxRequests: number,
  windowMs: number = 60_000,
  maxBuckets: number = 4096
): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const recent = (buckets.get(bucketKey) || []).filter((ts) => ts > cutoff);
  if (recent.length >= maxRequests) {
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(bucketKey, recent);
    return { allowed: false, retryAfterSec };
  }
  recent.push(now);
  if (!buckets.has(bucketKey) && buckets.size >= maxBuckets) {
    const firstKey = buckets.keys().next().value;
    if (firstKey !== undefined) buckets.delete(firstKey);
  }
  buckets.set(bucketKey, recent);
  return { allowed: true };
}

/**
 * বাংলা মন্তব্য: নতুন Supabase অপ্রতিসম কী (`sb_secret_*` / `sb_publishable_*`) ব্যবহারের সময়
 * `Authorization: Bearer sb_*` পাঠালে PostgREST JWS ডিকোড এররে 401 দেয়; তাই কেবল লিগ্যাসি JWT কী-তেই
 * `Authorization: Bearer` যোগ করা হয়, এবং `sb_*` কী-তে শুধু `apikey` পাঠানো হয় (#333 / #1030)।
 */
export function isSupabaseOpaqueApiKey(key: string): boolean {
  const trimmed = key.trim();
  return trimmed.startsWith('sb_secret_') || trimmed.startsWith('sb_publishable_');
}

export function buildSupabaseEdgeHeaders(
  apiKey: string,
  extra?: Record<string, string>,
  explicitBearer?: string
): Record<string, string> {
  const cleanKey = apiKey.trim();
  const headers: Record<string, string> = {
    apikey: cleanKey,
    'Content-Type': 'application/json',
  };
  const bearerCandidate = (explicitBearer ?? cleanKey).trim();
  if (bearerCandidate && !isSupabaseOpaqueApiKey(bearerCandidate)) {
    headers.Authorization = `Bearer ${bearerCandidate}`;
  }
  if (extra) {
    Object.assign(headers, extra);
  }
  return headers;
}
