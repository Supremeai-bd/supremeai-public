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

// বাংলা মন্তব্য (#1472): এটি Pages relay-এর শেষ-অবলম্বন failover লক্ষ্য (`api/[[path]].ts` প্রাইমারি
// 5xx/কোর-রুট 404-এ এখানে যায়)। আগে এটি `supremeai-primary-node-5xso` ছিল — সেই Render সার্ভিস
// suspended (`x-render-routing: suspend`), ফলে failover-পথ মৃত ছিল। Worker-এর #3234-এর সাথে
// সামঞ্জস্যে লাইভ `supremeai-api-green`-এ নেওয়া হয়েছে; টেস্ট এই হোস্টটি pin করে।
export const FALLBACK_UPSTREAM_ORIGIN = 'https://supremeai-api-green.onrender.com';

// বাংলা মন্তব্য (#810): seam-অনুমোদিত হেডার-তালিকা — `config/edge-backend-seam-contract.json`-এর
// `hops.edge_to_gateway.forward_allowlist`-ই একমাত্র সত্য-সূত্র (প্রাইভেট এজ
// `infrastructure/edge-gateway/src/lib/edgeRuntime.ts`-এর FORWARDED_REQUEST_HEADERS-এর পাবলিক মিরর)।
// আগের denylist-মডেলে ক্লায়েন্ট-দাবিকৃত যেকোনো X-*-হেডার (যেমন `x-evil-header`) ও edge-যাচাইকৃত
// `x-turnstile-token` upstream-এ লিক করত, আর `x-forwarded-for` চেইন অবিকৃত যেত — এখন কেবল
// ম্যাট্রিক্স-অনুমোদিত সারফেস যায়, বাকি সব এজ-এই থেমে যায়। টেস্ট: functions/_lib/seamContract.test.ts।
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
 * বাংলা মন্তব্য (#810): এই ফাংশনই পাবলিক Pages relay-এর edge_to_gateway seam। ম্যাট্রিক্স চুক্তি:
 * (১) কেবল allowlist-হেডার যায় — ডেনি/স্ট্রিপ-শ্রেনির কিছুই ফাংশন-লেভেলের বাইরে যায় না;
 * (২) `X-Forwarded-For` স্ট্যাম্প = `cf-connecting-ip`, না থাকলে ক্লায়েন্ট XFF-এর প্রথম হপ —
 * ক্লায়েন্ট-দাবিকৃত চেইন কখনোই অবিকৃত upstream-এ যায় না (gateway-এর "LAST hop of
 * x-forwarded-for" doctrine-এর স্পুফিং-ভেক্টর এখানেই বন্ধ; প্রাইভেট এজ edgeRuntime.ts:164-165
 * ঠিক এভাবেই স্ট্যাম্প করে); (৩) Forwarded-Host/Proto স্ট্যাম্প সবসময় incoming URL থেকে —
 * ক্লায়েন্ট-দাবি কখনো নয়।
 *
 * Exception (পাবলিক-নির্দিষ্ট, WAF-bot-management): ক্লায়েন্ট User-Agent হুবহু যায় না —
 * নির্দিষ্ট proxy UA স্ট্যাম্প হয়, নইলে upstream Cloudflare WAF ব্রাউজার-ফিঙ্গারপ্রিন্টে
 * মিথ্যা 403 চ্যালেঞ্জ দেয়। ম্যাট্রিক্সের user-agent সারফেস তাই edge-স্ট্যাম্পড ফর্মেই
 * প্রয়োগ হয় (ক্লায়েন্ট-ক্লেইমযোগ্য নয়)।
 */
export function buildUpstreamForwardHeaders(request: Request, incomingUrl: URL): Headers {
  const forwarded = new Headers();
  for (const name of SEAM_UPSTREAM_ALLOWLIST) {
    const val = request.headers.get(name);
    if (val) forwarded.set(name, val);
  }
  // বাংলা মন্তব্য: স্ট্যাম্প-শ্রেনি — cf-connecting-ip অগ্রাধিকার, নইলে শুধু প্রথম হপ (লুপ-হার্ডেনিং)।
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
