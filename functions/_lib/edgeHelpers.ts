// বাংলা মন্তব্য (#2114): আগের ১,৩৯১-লাইনের edgeHelpers monolith এখন
// `edge/` প্যাকেজে ভাগ + এই barrel। পুরনো পাথ অপরিবর্তিত থাকায় functions/**
// এর importer-গুলো zero-diff (কোনো import বদলানো হয়নি)।
//
// তিনটি জিনিস ইচ্ছাকৃতভাবে এই পাথেই রাখা হয়েছে (guard-pin):
//   ১) `FALLBACK_UPSTREAM_ORIGIN` — hardcoded-host shrink-ratchet
//      (scripts/ci/hardcoded_deployment_config_baseline.json) নতুন ফাইলে
//      হোস্ট দেখলে লাল হয়;
//   ২) `SEAM_UPSTREAM_ALLOWLIST` + ৩) `buildUpstreamForwardHeaders` —
//      cross-repo contract (`contract:verify`) ঠিক এই পাথেই পড়ে।
import { applyCorsHeaders, handleCorsPreflight } from './edge/cors';
import { resolveEdgeGatewayOrigin, resolveUpstreamOrigin } from './edge/http';
import { jsonEdgeResponse, type PagesContext } from './edge/response';
import { authorizeAdminRequest, type AdminAuthorization } from './edge/auth';
import type { UpstreamSessionVerification } from './edge/session';

export const FALLBACK_UPSTREAM_ORIGIN = 'https://supremeai-primary-node-5xso.onrender.com';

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
 * à¦ à¦¿à¦• à¦à¦­à¦¾à¦¬à§‡à¦‡ à¦¸à§à¦Ÿà§à¦¯à¦¾à¦®à§à¦ª à¦•à¦°à§‡); (à§©) Forwarded-Host/Proto à¦¸à§à¦Ÿà§à¦¯à¦¾à¦®à§à¦ª à¦¸à¦¬à¦¸à¦®à¦¯à¦¼ incoming URL à¦¥à§‡à¦•à§‡ â€”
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

// বাংলা মন্তব্য (#2114): নিচেরগুলোই আসল কাজের ঘর — শুধু re-export।
export * from './edge/cors';
export * from './edge/response';
export * from './edge/http';
export * from './edge/auth';
export * from './edge/session';
export * from './edge/mcp';
