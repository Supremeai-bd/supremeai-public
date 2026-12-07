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
} from '../../shared/browserProxyHtml';
import { createSlidingWindowRateLimiter, extractClientIp } from '../../shared/requestGuard';
import { isRestrictedProxyTarget } from '../../shared/serverSecurity';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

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
  /** upstream fetch — Node: `safeFetchWithRedirectCheck` (+signal, isLocalRelative)। */
  fetchUpstream?: (
    url: URL,
    init: RequestInit,
    opts: { isLocalRelative: boolean; timeoutMs: number }
  ) => Promise<Response>;
  /** local-relative base — Edge: core backend origin; Node: `http://127.0.0.1:${PORT}`। */
  localBaseOrigin?: (c: ApiContext) => string;
  /** postMessage parent origin — Edge: `Origin || incoming.origin`; Node: host-inference। */
  parentOriginOf?: (request: Request) => string;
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
  mode?: 'navigate' | 'rpc';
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
  const session = await verifyUpstreamSession(request, upstreamOrigin);
  if (session.unavailable) {
    return new Response(
      JSON.stringify({
        error: 'Session check is temporarily unavailable. Please retry.',
        code: 'session_check_unavailable',
      }),
      { status: 503, headers: jsonHeaders }
    );
  }
  if (!session.valid) {
    return new Response(
      JSON.stringify({
        error: 'Session could not be verified. Sign in again to use the workspace browser proxy.',
        code: 'session_unverified',
      }),
      { status: 401, headers: jsonHeaders }
    );
  }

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
  opts: { isLocalRelative: boolean; timeoutMs: number }
): Promise<Response> {
  void opts.isLocalRelative;
  return safeEdgeFetch(url, init, opts.timeoutMs);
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
  const localBaseOrigin =
    deps.localBaseOrigin ??
    ((c: ApiContext): string =>
      resolveUpstreamOrigin((c.env ?? {}) as Record<string, string | undefined>));

  const path = '/api/workspace/browser-proxy';

  app.all(path, async (c) => {
    const request = c.req.raw;
    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204, { Allow: 'GET, POST', ...NO_STORE });
    }
    if (c.req.method !== 'GET' && c.req.method !== 'POST') {
      return c.json({ error: 'Method not allowed' }, 405, { Allow: 'GET, POST', ...NO_STORE });
    }

    const denied = await authenticate(c);
    if (denied) return denied;

    const incomingUrl = new URL(request.url);
    let payload: ProxyRequestPayload = {
      url: (incomingUrl.searchParams.get('url') || '').trim(),
      method: 'GET',
      mode: 'navigate',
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
        mode: parsedBody.mode === 'rpc' ? 'rpc' : 'navigate',
      };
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

    const displayUrl = isLocalRelative ? `${parsed.pathname}${parsed.search}` : parsed.toString();
    const startTime = Date.now();
    const upstreamMethod = payload.method || 'GET';
    const isRpc = payload.mode === 'rpc';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);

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
          : 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9,bn;q=0.8',
        'Cache-Control': 'max-age=0',
        'Sec-Ch-Ua': '"Chromium";v="134", "Not:A-Brand";v="24", "Google Chrome";v="134"',
        'Sec-Ch-Ua-Mobile': '?0',
        'Sec-Ch-Ua-Platform': '"Windows"',
        'Sec-Fetch-Dest': isRpc ? 'empty' : 'document',
        'Sec-Fetch-Mode': isRpc ? 'cors' : 'navigate',
        'Sec-Fetch-Site': upstreamMethod !== 'GET' || isRpc ? 'same-origin' : 'none',
        ...(isRpc ? {} : { 'Sec-Fetch-User': '?1', 'Upgrade-Insecure-Requests': '1' }),
      };

      if (upstreamMethod !== 'GET' || isRpc) {
        upstreamHeaders.Origin = parsed.origin;
        upstreamHeaders.Referer = `${parsed.origin}/`;
      }

      // strictest header merge (পুরোনো Node): name regex + proto-pollution block + hop-by-hop।
      const headerMap = new Map<string, string>(Object.entries(upstreamHeaders));
      for (const [key, val] of Object.entries(payload.headers ?? {})) {
        const lower = key.toLowerCase();
        if (
          /^[A-Za-z0-9-]+$/.test(key) &&
          lower !== '__proto__' &&
          lower !== 'constructor' &&
          lower !== 'prototype' &&
          lower !== 'host' &&
          lower !== 'cookie' &&
          lower !== 'content-length' &&
          lower !== 'origin' &&
          lower !== 'referer'
        ) {
          headerMap.set(key, String(val));
        }
      }
      const mergedUpstreamHeaders: Record<string, string> = Object.fromEntries(headerMap);

      if (
        payload.contentType &&
        !mergedUpstreamHeaders['Content-Type'] &&
        !mergedUpstreamHeaders['content-type']
      ) {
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
        { isLocalRelative, timeoutMs: 14000 }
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
          { isLocalRelative: false, timeoutMs: 10000 }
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
          { isLocalRelative: false, timeoutMs: 10000 }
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
      const contentType = response.headers.get('content-type') || 'text/html';
      const capturedCookieHeader = extractCapturedCookieHeader(response.headers);
      const rawBody = await response.text();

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
      const {
        title,
        html: cleanHtml,
        extractedLinks,
        textPreview,
      } = processProxiedHtml(rawBody, finalUrl, finalHostname, parentOrigin);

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
