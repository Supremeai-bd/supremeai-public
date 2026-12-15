/**
 * Browser proxy route — `/api/workspace/browser-proxy`
 * (docs/HONO_MIGRATION.md; Issue #582। W2: browser-proxy + browser-schedules।)
 *
 * WHY
 *   দুই runtime-এ দুই স্বাধীন কপি ছিল (~400+500 লাইন) এবং contract আলাদা হয়ে গিয়েছিল:
 *   - Node (`src/server/routes/workspace/browserProxy.ts`): শুধু `requireAuthMiddleware`
 *     (server.ts L524), 405, `resolveAndCheckProxyTarget` (DNS-aware SSRF),
 *     `safeFetchWithRedirectCheck` + `http://127.0.0.1:${PORT}` local base।
 *   - Edge (Pages ফাইল): header/cookie presence + `verifyUpstreamSession` + ৪০/মিনিট/IP
 *     limiter, `isRestrictedEdgeHost` (Edge DNS পারে না), `safeEdgeFetch`,
 *     core backend origin local base, per-response CORS।
 *
 * সিদ্ধান্ত (superset contract + injected Node deps)
 *   - HTTP স্তর এখানে: OPTIONS → 204 + Allow; GET/POST ছাড়া সব → 405 (আগে Edge-এ
 *     ছিল না — client শুধু GET/POST পাঠায়); POST JSON parse fail → 400; no-store।
 *   - `deps.authenticate` — Edge default: presence → verifyUpstreamSession (503/401 codes)
 *     → ৪০/মিনিট/IP (429); Node: `requireAuthMiddleware` adapter (W3.5 — mount L161
 *     Express guard L522-এর আগে বসে, তাই guard রাউটের ভেতরেই চালাতে হয়)।
 *   - `deps.checkTarget` / `checkRedirectTarget` — Edge default: local-path denylist +
 *     `isRestrictedEdgeHost`; Node: `resolveAndCheckProxyTarget`/`isRestrictedProxyTarget`
 *     (DNS rebinding ধরে, কারণ Node DNS resolve করতে পারে)। প্রোটোকল এখন দুই runtime-এ
 *     400 (আগে Edge 400, Node 403 দিত — client http(s) ছাড়া পাঠায় না)।
 *   - `deps.fetchUpstream` — Edge default: `safeEdgeFetch(timeoutMs)`; Node:
 *     `safeFetchWithRedirectCheck` (+14s AbortSignal)। fb/wiki fallback ও ১৪s timer
 *     দুই runtime-এ একই shared কোডে।
 *   - `deps.localBaseOrigin` — Edge: core backend origin; Node: `http://127.0.0.1:${PORT}`।
 *   - header merge এখন strictest (Node-এর regex + proto-pollution block সহ); cookie
 *     সবসময় forward (Node-এর `!restricted` re-check ছিল dead code — সেখানে আগেই return);
 *     finalHostname safe fallback (Edge আগে throw করে 502 দিত)।
 *   - CORS response-level: Edge-এ honoAdapter পুরো response-এ apply করে (পুরোনো
 *     per-response কাজ এখানে নয়)।
 */
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ApiContext, ApiEnv } from '../app';
import {
  isRestrictedEdgeHost,
  resolveUpstreamOrigin,
  safeEdgeFetch,
  verifyUpstreamSession,
} from '../../../functions/_lib/edgeHelpers';
import {
  buildJsonViewerHtml,
  buildTextViewerHtml,
  extractCapturedCookieHeader,
  processProxiedHtml,
  rewriteCssUrlTokens,
} from '../../shared/browserProxyHtml';
import { createSlidingWindowRateLimiter, extractClientIp } from '../../shared/requestGuard';
import { isRestrictedProxyTarget } from '../../shared/serverSecurity';
import {
  assertNotKnownThreatUrl,
  checkKnownThreatSafe,
  KnownThreatUrlError,
} from '../../shared/urlThreatFeed';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const MAX_PROXY_BODY_BYTES = 5 * 1024 * 1024;
const MAX_CSS_BODY_BYTES = 2 * 1024 * 1024;
const ASSET_TOKEN_PREFIX = 'pat1.';
const ASSET_TOKEN_TTL_SEC = 15 * 60;

const ALLOWED_PROXY_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

const BLOCKED_ASSET_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/xml',
  'application/xml',
  'text/xml-external-parsed-entity',
  'application/xml-external-parsed-entity',
]);

const BLOCKED_UPSTREAM_HEADERS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'host',
  'cookie',
  'content-length',
  'origin',
  'referer',
  'authorization',
  'proxy-authorization',
  'x-forwarded-for',
  'x-real-ip',
  'cf-connecting-ip',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'te',
  'upgrade',
]);

class ProxyBodyTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Upstream response exceeded the ${Math.round(maxBytes / (1024 * 1024))}MB limit.`);
    this.name = 'ProxyBodyTooLargeError';
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/** Mints a short-lived opaque asset-proxy token so raw bearer tokens are never put in HTML. */
export async function mintSignedAssetToken(secret: string, nowMs = Date.now()): Promise<string> {
  const expSec = Math.floor(nowMs / 1000) + ASSET_TOKEN_TTL_SEC;
  const payload = `${ASSET_TOKEN_PREFIX}${expSec}`;
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(sig))}`;
}

/** Verifies a signed asset token (constant-time HMAC + expiry check). */
export async function verifySignedAssetToken(
  secret: string,
  token: string,
  nowMs = Date.now()
): Promise<boolean> {
  if (!secret || !token.startsWith(ASSET_TOKEN_PREFIX)) return false;
  const rest = token.slice(ASSET_TOKEN_PREFIX.length);
  const dot = rest.indexOf('.');
  if (dot <= 0) return false;
  const expRaw = rest.slice(0, dot);
  const sigRaw = rest.slice(dot + 1);
  if (!/^\d+$/.test(expRaw)) return false;
  const expSec = Number(expRaw);
  if (!Number.isSafeInteger(expSec) || expSec <= Math.floor(nowMs / 1000)) return false;
  const sigBytes = fromBase64Url(sigRaw);
  if (!sigBytes) return false;
  try {
    const key = await importHmacKey(secret);
    const payload = `${ASSET_TOKEN_PREFIX}${expRaw}`;
    return await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes as Uint8Array<ArrayBuffer>,
      new TextEncoder().encode(payload)
    );
  } catch {
    return false;
  }
}

function resolveEdgeAssetSecret(env: Record<string, string | undefined>): string {
  return (
    env.API_KEY_SIGNING_SECRET?.trim() ||
    env.SUPREMEAI_MASTER_KEY?.trim() ||
    env.SESSION_SECRET?.trim() ||
    ''
  );
}

/** Reads at most maxBytes of text from a Response stream without unbounded buffering. */
async function readBoundedResponseText(response: Response, maxBytes: number): Promise<string> {
  const declaredLen = Number(response.headers.get('content-length') || '');
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    throw new ProxyBodyTooLargeError(maxBytes);
  }
  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new ProxyBodyTooLargeError(maxBytes);
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ProxyBodyTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

export interface ProxyTargetCheck {
  restricted: boolean;
  reason?: string;
}

export interface BrowserProxyDeps {
  /**
   * Node: install `requireAuthMiddleware` adapter দেয় (W3.5 — mount L161 Express
   * guard L522-এর আগে বসে, তাই বাইরের guard কখনো ছোঁয় না)। টেস্ট pass-through
   * দেয়। না দিলে (Edge) presence + verifyUpstreamSession + ৪০/মিনিট/IP চলে
   * (পুরনো Pages ফাইলের মতো)।
   */
  authenticate?: (c: ApiContext) => Promise<Response | null>;
  /** pre-proxy SSRF — Node: `resolveAndCheckProxyTarget` (DNS-aware)। */
  checkTarget?: (parsed: URL, isLocalRelative: boolean) => Promise<ProxyTargetCheck>;
  /** post-redirect SSRF — Node: `isRestrictedProxyTarget`। */
  checkRedirectTarget?: (finalUrl: URL) => ProxyTargetCheck;
  /** URLhaus/OpenPhish/PhishTank-এর normalized exact URL/host lookup; feed outage হলে fail-open। */
  isKnownThreatUrl?: (url: string | URL) => Promise<boolean>;
  /** upstream fetch — Node: `safeFetchWithRedirectCheck` (+signal, isLocalRelative)। */
  fetchUpstream?: (
    url: URL,
    init: RequestInit,
    opts: {
      isLocalRelative: boolean;
      timeoutMs: number;
      beforeRequest: (target: URL, isLocalRelative: boolean) => Promise<void>;
    }
  ) => Promise<Response>;
  /** local-relative base — Edge: core backend origin; Node: `http://127.0.0.1:${PORT}`। */
  localBaseOrigin?: (c: ApiContext) => string;
  /** postMessage parent origin — Edge: `Origin || incoming.origin`; Node: host-inference। */
  parentOriginOf?: (request: Request) => string;
  /**
   * বাংলা মন্তব্য (root-cause fix 2026-12-07): asset subresource GET (img/script/link)
   * কোনো auth header বহন করে না — navigate-রিকোয়েস্টের টোকেন `at` query-তে সই হয়ে
   * আসে। default: `at` (বা asset request-এর নিজের Cookie) দিয়ে verifyUpstreamSession
   * (ভেতরেই 60s/token-hash ক্যাশড)। Test runtime-এ `test-*` টোকেন সরাসরি valid।
   */
  authenticateAsset?: (c: ApiContext, atToken: string) => Promise<Response | null>;
  /** Mints a short-lived asset query token so raw bearer tokens are not embedded in HTML. */
  issueAssetToken?: (c: ApiContext, rawToken: string) => Promise<string | null>;
}

/** Audit 2026-11-24 (item 1.1): proxy renders arbitrary pages → session + abuse budget। */
const proxyRateLimit = createSlidingWindowRateLimiter({
  maxEvents: 40,
  windowMs: 60_000,
  maxTrackedKeys: 4000,
});

interface ProxyRequestPayload {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  contentType?: string;
  cookie?: string;
  mode?: 'navigate' | 'rpc' | 'asset' | 'sse' | 'check';
}

/** Upstream session যাচাই করে ব্যর্থ হলে 503/401 JSON রেসপন্স ফেরত দেয়। */
async function verifySessionOrError(
  probeRequest: Request,
  upstreamOrigin: string,
  headers: HeadersInit,
  unverifiedMessage: string
): Promise<Response | null> {
  const session = await verifyUpstreamSession(probeRequest, upstreamOrigin);
  if (session.unavailable) {
    return new Response(
      JSON.stringify({
        error: 'Session check is temporarily unavailable. Please retry.',
        code: 'session_check_unavailable',
      }),
      { status: 503, headers }
    );
  }
  if (!session.valid) {
    return new Response(
      JSON.stringify({
        error: unverifiedMessage,
        code: 'session_unverified',
      }),
      { status: 401, headers }
    );
  }
  return null;
}

/** Edge default auth — presence → upstream session verify → per-IP abuse budget। */
async function defaultEdgeAuthenticate(c: ApiContext): Promise<Response | null> {
  const request = c.req.raw;
  const env = (c.env ?? {}) as Record<string, string | undefined>;
  const jsonHeaders = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });

  const authHeader = (request.headers.get('Authorization') || '').trim();
  const keyHeader = (request.headers.get('X-SupremeAI-Key') || '').trim();
  const cookieHeader = request.headers.get('Cookie') || '';
  const hasSessionAuth =
    authHeader.startsWith('Bearer ') ||
    Boolean(keyHeader) ||
    cookieHeader.includes('supremeai_admin_session=') ||
    cookieHeader.includes('supremeai_refresh_token=');
  if (!hasSessionAuth) {
    return new Response(
      JSON.stringify({ error: 'Authentication is required to use the workspace browser proxy.' }),
      { status: 401, headers: jsonHeaders }
    );
  }

  // বাংলা মন্তব্য: default host শুধু edgeHelpers-এ (src/ এ hardcoded onrender URL নিষিদ্ধ — audit gate)।
  const upstreamOrigin = resolveUpstreamOrigin(env);
  const authError = await verifySessionOrError(
    request,
    upstreamOrigin,
    jsonHeaders,
    'Session could not be verified. Sign in again to use the workspace browser proxy.'
  );
  if (authError) return authError;

  const clientIp = extractClientIp(request.headers);
  const limit = proxyRateLimit(clientIp);
  if (!limit.allowed) {
    return new Response(
      JSON.stringify({
        error: 'Browser proxy rate limit reached. Please wait before retrying.',
        retryAfterSec: limit.retryAfterSec,
      }),
      {
        status: 429,
        headers: {
          ...Object.fromEntries(jsonHeaders.entries()),
          'Retry-After': String(limit.retryAfterSec),
        },
      }
    );
  }
  return null;
}

/**
 * বাংলা মন্তব্য: একটি পেজের শত অ্যাসেট একসাথে আসে — navigate-লিমিটারের চেয়ে
 * ঢিলেঢালা বাজেট, তবে আলাদা key-স্পেসে (navigate ফেলে যায় না)।
 */
const assetRateLimit = createSlidingWindowRateLimiter({
  maxEvents: 300,
  windowMs: 60_000,
  maxTrackedKeys: 4000,
});

/** Edge default asset auth — `at` query টোকেন (বা Cookie) দিয়ে upstream session verify। */
async function defaultEdgeAuthenticateAsset(
  c: ApiContext,
  atToken: string
): Promise<Response | null> {
  const request = c.req.raw;
  const env = (c.env ?? {}) as Record<string, string | undefined>;
  const jsonHeaders = { 'Content-Type': 'application/json; charset=utf-8' } as const;

  const clientIp = extractClientIp(request.headers);
  const limit = assetRateLimit(clientIp);
  if (!limit.allowed) {
    return new Response(
      JSON.stringify({
        error: 'Browser proxy asset rate limit reached. Please wait before retrying.',
        retryAfterSec: limit.retryAfterSec,
      }),
      {
        status: 429,
        headers: { ...jsonHeaders, 'Retry-After': String(limit.retryAfterSec) },
      }
    );
  }

  // Signed opaque `pat1.` tokens are verified locally (fail-closed) without leaking bearer creds.
  if (atToken.startsWith(ASSET_TOKEN_PREFIX)) {
    const secret = resolveEdgeAssetSecret(env);
    const valid = await verifySignedAssetToken(secret, atToken);
    if (!valid) {
      return new Response(
        JSON.stringify({
          error: 'Asset authentication token is invalid or expired.',
          code: 'asset_token_invalid',
        }),
        { status: 401, headers: jsonHeaders }
      );
    }
    return null;
  }

  // বাংলা মন্তব্য: img/script/link রিকোয়েস্ট auth header বহন করে না — navigate
  // হাতে `at` টোকেন সই করে দেয়; না থাকলে asset request-এর নিজের Cookie চেষ্টা হয়।
  const cookieHeader = request.headers.get('Cookie') || '';
  if (!atToken && !cookieHeader) {
    return new Response(JSON.stringify({ error: 'Asset authentication token is required.' }), {
      status: 401,
      headers: jsonHeaders,
    });
  }
  const probe = new Request(request.url, {
    headers: {
      ...(atToken ? { Authorization: `Bearer ${atToken}`, 'X-SupremeAI-Key': atToken } : {}),
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
  });
  return verifySessionOrError(
    probe,
    resolveUpstreamOrigin(env),
    jsonHeaders,
    'Session could not be verified for asset loading.'
  );
}

/** Edge default pre-proxy SSRF — local denylist + Edge host classification (DNS নেই)। */
async function defaultEdgeCheckTarget(
  parsed: URL,
  isLocalRelative: boolean
): Promise<ProxyTargetCheck> {
  if (isLocalRelative) {
    // একই denylist + একই reason `isRestrictedProxyTarget`-এর local branch-এও আছে (jscpd-সচেতন)।
    return isRestrictedProxyTarget(parsed, true);
  }
  if (isRestrictedEdgeHost(parsed.hostname)) {
    return {
      restricted: true,
      reason: 'Access to private network / metadata addresses is restricted.',
    };
  }
  return { restricted: false };
}

/** Edge default post-redirect SSRF। */
function defaultEdgeCheckRedirectTarget(finalUrl: URL): ProxyTargetCheck {
  if (isRestrictedEdgeHost(finalUrl.hostname)) {
    return {
      restricted: true,
      reason: 'Access to private network / metadata addresses after redirect is restricted.',
    };
  }
  return { restricted: false };
}

/** Edge default upstream fetch — `safeEdgeFetch` (নিজস্ব timeout + redirect/manual SSRF re-check)। */
async function defaultEdgeFetchUpstream(
  url: URL,
  init: RequestInit,
  opts: {
    isLocalRelative: boolean;
    timeoutMs: number;
    beforeRequest: (target: URL, isLocalRelative: boolean) => Promise<void>;
  }
): Promise<Response> {
  return safeEdgeFetch(url, init, opts.timeoutMs, 5, (target) =>
    opts.beforeRequest(target, opts.isLocalRelative && target.origin === url.origin)
  );
}

export function createBrowserProxyRoutes(deps: BrowserProxyDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  const authenticate = deps.authenticate ?? defaultEdgeAuthenticate;
  const checkTarget = deps.checkTarget ?? defaultEdgeCheckTarget;
  const checkRedirectTarget = deps.checkRedirectTarget ?? defaultEdgeCheckRedirectTarget;
  const fetchUpstream = deps.fetchUpstream ?? defaultEdgeFetchUpstream;
  const parentOriginOf =
    deps.parentOriginOf ??
    ((request: Request): string =>
      (request.headers.get('Origin') || '').trim() || new URL(request.url).origin);
  const authenticateAsset = deps.authenticateAsset ?? defaultEdgeAuthenticateAsset;
  const issueAssetToken =
    deps.issueAssetToken ??
    (async (c: ApiContext, rawToken: string): Promise<string | null> => {
      if (!rawToken) return null;
      const secret = resolveEdgeAssetSecret((c.env ?? {}) as Record<string, string | undefined>);
      if (!secret) return null;
      return mintSignedAssetToken(secret);
    });
  const localBaseOrigin =
    deps.localBaseOrigin ??
    ((c: ApiContext): string =>
      resolveUpstreamOrigin((c.env ?? {}) as Record<string, string | undefined>));
  const isKnownThreatUrl = deps.isKnownThreatUrl ?? checkKnownThreatSafe;
  const assertTargetAllowed = (target: URL, isLocalRelative: boolean): Promise<void> =>
    assertNotKnownThreatUrl(target, isLocalRelative, isKnownThreatUrl);

  const path = '/api/workspace/browser-proxy';

  app.all(path, async (c) => {
    const request = c.req.raw;
    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204, { Allow: 'GET, POST', ...NO_STORE });
    }
    if (c.req.method !== 'GET' && c.req.method !== 'POST') {
      return c.json({ error: 'Method not allowed' }, 405, { Allow: 'GET, POST', ...NO_STORE });
    }

    const incomingUrl = new URL(request.url);
    const queryMode = (incomingUrl.searchParams.get('mode') || '').trim();
    const atToken = (incomingUrl.searchParams.get('at') || '').trim();
    const isAssetMode = queryMode === 'asset';
    const isSseQuery = queryMode === 'sse';
    const isThreatCheckQuery = queryMode === 'check';

    const denied = isAssetMode ? await authenticateAsset(c, atToken) : await authenticate(c);
    if (denied) return denied;

    let payload: ProxyRequestPayload = {
      url: (incomingUrl.searchParams.get('url') || '').trim(),
      method: 'GET',
      mode: isAssetMode ? 'asset' : isSseQuery ? 'sse' : isThreatCheckQuery ? 'check' : 'navigate',
    };

    if (c.req.method === 'POST') {
      let parsedBody: Partial<ProxyRequestPayload>;
      try {
        parsedBody = (await c.req.json()) as Partial<ProxyRequestPayload>;
      } catch {
        return c.json({ error: 'Invalid JSON request payload.' }, 400, NO_STORE);
      }
      payload = {
        url:
          typeof parsedBody.url === 'string' && parsedBody.url.trim()
            ? parsedBody.url.trim()
            : (incomingUrl.searchParams.get('url') || '').trim(),
        method:
          typeof parsedBody.method === 'string' && parsedBody.method.trim()
            ? parsedBody.method.trim().toUpperCase()
            : 'POST',
        headers:
          parsedBody.headers && typeof parsedBody.headers === 'object' ? parsedBody.headers : {},
        body: typeof parsedBody.body === 'string' ? parsedBody.body : undefined,
        contentType:
          typeof parsedBody.contentType === 'string' ? parsedBody.contentType : undefined,
        cookie: typeof parsedBody.cookie === 'string' ? parsedBody.cookie.trim() : '',
        mode:
          parsedBody.mode === 'rpc'
            ? 'rpc'
            : parsedBody.mode === 'sse'
              ? 'sse'
              : parsedBody.mode === 'check'
                ? 'check'
                : 'navigate',
      };
      if (parsedBody.mode === 'asset') {
        return c.json({ error: 'Asset mode is GET-only.' }, 400, NO_STORE);
      }
    }

    const rawTarget = payload.url;
    if (!rawTarget) {
      return c.json({ error: 'URL query parameter is required.' }, 400, NO_STORE);
    }

    const isLocalRelative = rawTarget.startsWith('/') && !rawTarget.startsWith('//');
    let parsed: URL;
    try {
      if (isLocalRelative) {
        parsed = new URL(rawTarget, localBaseOrigin(c));
      } else if (rawTarget.startsWith('//')) {
        parsed = new URL(`https:${rawTarget}`);
      } else {
        parsed = new URL(
          rawTarget.startsWith('http://') || rawTarget.startsWith('https://')
            ? rawTarget
            : `https://${rawTarget}`
        );
      }
    } catch {
      return c.json({ error: 'Invalid URL format.' }, 400, NO_STORE);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return c.json({ error: 'Only http:// and https:// protocols are supported.' }, 400, NO_STORE);
    }

    const proxyRestriction = await checkTarget(parsed, isLocalRelative);
    if (proxyRestriction.restricted) {
      return c.json(
        {
          error:
            proxyRestriction.reason ||
            'Access to restricted or private network addresses is denied.',
        },
        403,
        NO_STORE
      );
    }
    try {
      await assertTargetAllowed(parsed, isLocalRelative);
    } catch (error) {
      if (error instanceof KnownThreatUrlError) {
        return c.json({ error: error.message, code: error.code }, 403, NO_STORE);
      }
      throw error;
    }

    const displayUrl = isLocalRelative ? `${parsed.pathname}${parsed.search}` : parsed.toString();
    if (payload.mode === 'check') {
      return c.json({ ok: true, url: displayUrl }, 200, NO_STORE);
    }
    const startTime = Date.now();
    const upstreamMethod = (payload.method || 'GET').toUpperCase();
    if (!ALLOWED_PROXY_METHODS.has(upstreamMethod)) {
      return c.json({ error: `Unsupported HTTP method: ${upstreamMethod}` }, 400, NO_STORE);
    }
    const isRpc = payload.mode === 'rpc';
    const isAsset = payload.mode === 'asset';
    // বাংলা মন্তব্য (#1841): SSE স্ট্রিম মোড — সংযোগ দীর্ঘ-জীবী; হেডার-টাইমআউট বাড়ানো হয়
    const isSse = payload.mode === 'sse';
    const requestTimeoutMs = isSse ? 120_000 : 14_000;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), requestTimeoutMs);

    try {
      const vaultCookieHeader = (
        payload.cookie ||
        request.headers.get('X-Vault-Cookie') ||
        ''
      ).trim();

      const upstreamHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
        Accept: isRpc
          ? 'application/json, text/plain, */*'
          : isAsset
            ? '*/*'
            : isSse
              ? 'text/event-stream'
              : 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9,bn;q=0.8',
        'Cache-Control': 'max-age=0',
        'Sec-Ch-Ua': '"Chromium";v="134", "Not:A-Brand";v="24", "Google Chrome";v="134"',
        'Sec-Ch-Ua-Mobile': '?0',
        'Sec-Ch-Ua-Platform': '"Windows"',
        'Sec-Fetch-Dest': isRpc || isSse ? 'empty' : 'document',
        'Sec-Fetch-Mode': isRpc || isSse ? 'cors' : 'navigate',
        'Sec-Fetch-Site': upstreamMethod !== 'GET' || isRpc || isSse ? 'same-origin' : 'none',
        ...(isRpc || isSse ? {} : { 'Sec-Fetch-User': '?1', 'Upgrade-Insecure-Requests': '1' }),
      };

      if (upstreamMethod !== 'GET' || isRpc || isSse) {
        upstreamHeaders.Origin = parsed.origin;
        upstreamHeaders.Referer = `${parsed.origin}/`;
      }

      // strictest header merge (পুরোনো Node): name regex + proto-pollution block + hop-by-hop/auth block।
      const headerMap = new Map<string, string>(Object.entries(upstreamHeaders));
      let hasExplicitContentType = false;
      for (const [key, val] of Object.entries(payload.headers ?? {})) {
        const lower = key.toLowerCase();
        if (/^[A-Za-z0-9-]+$/.test(key) && !BLOCKED_UPSTREAM_HEADERS.has(lower)) {
          headerMap.set(key, String(val));
          if (lower === 'content-type') hasExplicitContentType = true;
        }
      }
      const mergedUpstreamHeaders: Record<string, string> = Object.fromEntries(headerMap);

      if (payload.contentType && !hasExplicitContentType) {
        mergedUpstreamHeaders['Content-Type'] = payload.contentType;
      }

      if (vaultCookieHeader) {
        mergedUpstreamHeaders.Cookie = vaultCookieHeader;
      }

      const canHaveBody = upstreamMethod !== 'GET' && upstreamMethod !== 'HEAD';
      let response = await fetchUpstream(
        parsed,
        {
          method: upstreamMethod,
          signal: controller.signal,
          headers: mergedUpstreamHeaders,
          body: canHaveBody && payload.body !== undefined ? payload.body : undefined,
        },
        // বাংলা মন্তব্য (#1841): SSE-র জন্য দীর্ঘ timeout — স্ট্রিম হেডার দ্রুত আসে,
        // বডি streaming শেষ পর্যন্ত চলে (No Infinite Stalls: ১২০ সেকেন্ড ক্যাপ)
        {
          isLocalRelative,
          timeoutMs: requestTimeoutMs,
          beforeRequest: (target, targetIsLocalRelative) =>
            assertTargetAllowed(target, targetIsLocalRelative),
        }
      );

      // Fallback for strict desktop WAF / Meta edges that return 400/403 from edge PoPs
      if (
        upstreamMethod === 'GET' &&
        (response.status === 400 || response.status === 403) &&
        /(?:^|\.)(?:fb\.com|facebook\.com)$/i.test(parsed.hostname) &&
        !/^m\.facebook\.com$/i.test(parsed.hostname)
      ) {
        const mobileUrl = new URL(parsed.toString());
        mobileUrl.hostname = 'm.facebook.com';
        const mobileHeaders: Record<string, string> = {
          ...upstreamHeaders,
          'User-Agent':
            'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36',
          'Sec-Ch-Ua-Mobile': '?1',
          'Sec-Ch-Ua-Platform': '"Android"',
        };
        const retryRes = await fetchUpstream(
          mobileUrl,
          {
            signal: controller.signal,
            headers: mobileHeaders,
          },
          {
            isLocalRelative: false,
            timeoutMs: 10000,
            beforeRequest: (target) => assertTargetAllowed(target, false),
          }
        ).catch(() => null);
        if (retryRes && retryRes.ok) {
          response = retryRes;
        }
      }

      // Fallback for Wikimedia / Wikipedia datacenter IP filtering using compliant Api-User-Agent
      if (
        upstreamMethod === 'GET' &&
        (response.status === 403 || response.status === 429) &&
        /(?:^|\.)(?:wikipedia\.org|wikimedia\.org|wiktionary\.org)$/i.test(parsed.hostname)
      ) {
        const wikiHeaders: Record<string, string> = {
          ...upstreamHeaders,
          'User-Agent': 'SupremeAI-Studio-Browser/1.0 (https://supremeai-studio.pages.dev)',
          'Api-User-Agent': 'SupremeAI-Studio-Browser/1.0 (https://supremeai-studio.pages.dev)',
        };
        const wikiRetry = await fetchUpstream(
          parsed,
          {
            signal: controller.signal,
            headers: wikiHeaders,
          },
          {
            isLocalRelative: false,
            timeoutMs: 10000,
            beforeRequest: (target) => assertTargetAllowed(target, false),
          }
        ).catch(() => null);
        if (wikiRetry && wikiRetry.ok) {
          response = wikiRetry;
        }
      }
      clearTimeout(timer);

      const latencyMs = Date.now() - startTime;
      const finalUrl = !isLocalRelative && response.url ? response.url : parsed.toString();
      if (!isLocalRelative) {
        let finalParsed: URL;
        try {
          finalParsed = new URL(finalUrl);
        } catch {
          return c.json({ error: 'Invalid redirect target URL.' }, 403, NO_STORE);
        }
        const postRedirectCheck = checkRedirectTarget(finalParsed);
        if (postRedirectCheck.restricted) {
          return c.json(
            {
              error:
                postRedirectCheck.reason ||
                'Access to restricted or private network addresses after redirect is denied.',
            },
            403,
            NO_STORE
          );
        }
      }
      const finalDisplayUrl = isLocalRelative ? displayUrl : finalUrl;
      const finalHostname = (() => {
        try {
          return new URL(finalUrl).hostname;
        } catch {
          return parsed.hostname;
        }
      })();
      if (isSse) {
        // বাংলা মন্তব্য (#1841): SSE streaming passthrough — upstream বডি বাফার না করে
        // সরাসরি স্ট্রিম করা হয় (asset মোডের মতোই Response(body) প্যাটার্ন); ব্যর্থতা
        // হলে সৎ JSON envelope যাতে shim fail-closed হয়, অন্ধ reconnect নয়।
        const upstreamType = response.headers.get('content-type') || 'text/event-stream';
        if (!response.ok || !response.body) {
          const errText = await response.text().catch(() => '');
          return c.json(
            {
              error: `SSE upstream failed (${response.status})`,
              status: response.status,
              url: displayUrl,
              ...(errText ? { detail: errText.slice(0, 2000) } : {}),
            },
            (response.status >= 400 && response.status < 600
              ? response.status
              : 502) as ContentfulStatusCode,
            NO_STORE
          );
        }
        return new Response(response.body, {
          status: 200,
          headers: {
            'Content-Type': upstreamType.includes('event-stream')
              ? upstreamType
              : 'text/event-stream',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
            'X-Accel-Buffering': 'no',
          },
        });
      }

      if (isAsset) {
        // বাংলা মন্তব্য (root-cause fix 2026-12-07): asset subresource রেসপন্সে
        // CORP/CSP/XFO/set-cookie ফেলে দিয়ে CORS খুলে দেওয়া হয়, যাতে opaque-origin
        // srcdoc iframe-ও অ্যাসেট লোড করতে পারে (CORP-ব্লক = ভাঙা পেজের রুট-কজ)।
        const upstreamType = response.headers.get('content-type') || '';
        const baseMime = upstreamType.split(';', 1)[0]?.trim().toLowerCase() || '';
        if (BLOCKED_ASSET_MIMES.has(baseMime)) {
          return c.json(
            { error: `Refused active-document MIME type in asset mode: ${baseMime}` },
            415,
            {
              ...NO_STORE,
              'X-Content-Type-Options': 'nosniff',
              'Content-Security-Policy': "default-src 'none'; sandbox",
            }
          );
        }
        const assetAuthQuery = atToken ? `&at=${encodeURIComponent(atToken)}` : '';
        // বাংলা মন্তব্য: `private` ব্রাউজার-ক্যাশ — shared/CDN ক্যাশে সেশন-স্কোপড
        // কন্টেন্ট জমা হয় না, আবার একই পেজের পুনরায় লোড দ্রুত হয়।
        const permissiveHeaders: Record<string, string> = {
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          'Cache-Control': 'private, max-age=300',
          'X-Content-Type-Options': 'nosniff',
          'X-SupremeAI-Asset': 'browser-proxy',
        };
        const etagVal = response.headers.get('etag');
        if (etagVal) permissiveHeaders['ETag'] = etagVal;
        if (baseMime === 'text/css') {
          const cssText = await readBoundedResponseText(response, MAX_CSS_BODY_BYTES);
          return c.body(rewriteCssUrlTokens(cssText, finalUrl, assetAuthQuery), 200, {
            ...permissiveHeaders,
            'Content-Type': 'text/css; charset=utf-8',
          });
        }
        return new Response(response.body, {
          status: response.status,
          headers: {
            ...permissiveHeaders,
            ...(upstreamType ? { 'Content-Type': upstreamType } : {}),
          },
        });
      }

      const contentType = response.headers.get('content-type') || 'text/html';
      const capturedCookieHeader = extractCapturedCookieHeader(response.headers);
      const rawBody = await readBoundedResponseText(response, MAX_PROXY_BODY_BYTES);

      if (isRpc) {
        const rpcHeaders: Record<string, string> = {};
        response.headers.forEach((v, k) => {
          const lower = k.toLowerCase();
          if (
            lower !== 'set-cookie' &&
            lower !== 'content-encoding' &&
            lower !== 'content-length' &&
            lower !== 'transfer-encoding'
          ) {
            rpcHeaders[k] = v;
          }
        });
        return c.json(
          {
            ok: response.ok,
            status: response.status,
            statusText: response.statusText,
            finalUrl: finalDisplayUrl,
            latencyMs,
            headers: rpcHeaders,
            body: rawBody.slice(0, 1_500_000),
            ...(capturedCookieHeader ? { capturedCookieHeader } : {}),
          },
          200,
          NO_STORE
        );
      }

      const headerSummary: Record<string, string> = {};
      ['content-type', 'cache-control', 'server', 'x-powered-by', 'date'].forEach((h) => {
        const val = response.headers.get(h);
        if (val) headerSummary[h] = val;
      });

      if (contentType.includes('application/json')) {
        const pretty = (() => {
          try {
            return JSON.stringify(JSON.parse(rawBody), null, 2);
          } catch {
            return rawBody;
          }
        })();
        const jsonHtml = buildJsonViewerHtml(pretty);
        return c.json(
          {
            url: finalDisplayUrl,
            title: `JSON Response · ${isLocalRelative ? finalDisplayUrl : finalHostname}`,
            statusCode: response.status,
            latencyMs,
            contentType,
            headers: headerSummary,
            rawSource: pretty.slice(0, 60000),
            html: jsonHtml,
            extractedLinks: [],
            textPreview: pretty.slice(0, 800),
            ...(capturedCookieHeader ? { capturedCookieHeader } : {}),
          },
          200,
          NO_STORE
        );
      }

      const isHtmlLike =
        contentType.includes('text/html') ||
        contentType.includes('application/xhtml') ||
        /<(?:!doctype|html|head|body)\b/i.test(rawBody.slice(0, 1024));

      if (!isHtmlLike) {
        const textHtml = buildTextViewerHtml(rawBody);
        return c.json(
          {
            url: finalDisplayUrl,
            title: `${finalHostname} (${contentType.split(';')[0]})`,
            statusCode: response.status,
            latencyMs,
            contentType,
            headers: headerSummary,
            rawSource: rawBody.slice(0, 60000),
            html: textHtml,
            extractedLinks: [],
            textPreview: rawBody.slice(0, 800),
            ...(capturedCookieHeader ? { capturedCookieHeader } : {}),
          },
          200,
          NO_STORE
        );
      }

      // বাংলা মন্তব্য: postMessage targetOrigin প্যারেন্ট অরিজিনে লক (দুই runtime-এ একই যুক্তি)
      const parentOrigin = parentOriginOf(request);
      // Mint a short-lived signed `pat1.` token so raw session credentials never leak into HTML.
      const navToken =
        (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim() ||
        (request.headers.get('x-supremeai-key') || '').trim();
      const signedAssetToken = navToken ? await issueAssetToken(c, navToken) : null;
      const assetAuthQuery = signedAssetToken ? `&at=${encodeURIComponent(signedAssetToken)}` : '';
      const {
        title,
        html: cleanHtml,
        extractedLinks,
        textPreview,
      } = processProxiedHtml(rawBody, finalUrl, finalHostname, parentOrigin, assetAuthQuery);

      return c.json(
        {
          url: finalDisplayUrl,
          title: title || finalDisplayUrl,
          statusCode: response.status,
          latencyMs,
          contentType,
          headers: headerSummary,
          rawSource: rawBody.slice(0, 60000),
          html: cleanHtml,
          extractedLinks,
          textPreview,
          ...(capturedCookieHeader ? { capturedCookieHeader } : {}),
        },
        200,
        NO_STORE
      );
    } catch (err: unknown) {
      if (err instanceof KnownThreatUrlError) {
        return c.json({ error: err.message, code: err.code }, 403, NO_STORE);
      }
      const msg = err instanceof Error ? err.message : 'Network error fetching URL';
      return c.json(
        { error: `Could not load ${displayUrl}: ${msg}`, url: displayUrl },
        502 as ContentfulStatusCode,
        NO_STORE
      );
    } finally {
      clearTimeout(timer);
    }
  });

  return app;
}
