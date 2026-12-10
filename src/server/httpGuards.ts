/**
 * বাংলা মন্তব্য: server.ts থেকে হুবহু সরানো HTTP গার্ড (SERVER_TS_SPLIT_PLAN, আইটেম ৫)।
 * কোনো closure নির্ভরতা নেই — তাই startServer()-এর বাইরে মডিউল-লেভেলে রাখা নিরাপদ।
 *  - isHttpsRequest: HSTS + secure কুকির জন্য
 *  - safeFetchWithRedirectCheck: SSRF-রোধী আউটবাউন্ড fetch (প্রতিটা redirect hop-এ DNS/IP যাচাই)
 *  - createRateLimiter: per-IP sliding-window rate limiter
 */
import type { NextFunction, Request, Response } from 'express';
import { resolveAndCheckProxyTarget } from '../shared/serverSecurity';

// বাংলা মন্তব্য (#620): forwarded-header evidence কেবল নিজের ভেতরের (loopback/private)
// proxy peer থেকে এলেই গ্রহণযোগ্য — সরাসরি পাবলিক client `X-Forwarded-Proto: https`
// দিয়ে HSTS/Secure-cookie সিদ্ধান্ত বদলাতে পারবে না। Origin/Referer কখনোই transport
// প্রমাণ নয় (পাতার origin = যেকোনো ব্রাউজার ক্লায়েন্ট বানাতে পারে) — সে শাখা বাদ।
const isTrustedProxyPeer = (raw: string | undefined): boolean => {
  const ip = normalizeClientIp(raw);
  if (!ip) return false;
  if (ip === '::1' || ip === '127.0.0.1') return true;
  // IPv4 private / link-local / CGNAT / loopback range
  if (/^10\./.test(ip)) return true;
  if (/^192\.168\./.test(ip)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  if (/^169\.254\./.test(ip)) return true;
  if (/^127\./.test(ip)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(ip)) return true;
  // IPv6 ULA (fc00::/7) ও link-local (fe80::/10)
  if (/^f[cd][0-9a-f]{2}:/i.test(ip)) return true;
  if (/^fe[89ab][0-9a-f]:/i.test(ip)) return true;
  return false;
};

// প্রথম comma-token হিসেবে নেওয়া হয় ('https, http' → 'http' নয়, 'https'); exact match।
const firstHeaderToken = (value: string | undefined): string =>
  String(value || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

// Forwarded header-এর প্রথম element-এ proto=https কিনা (exact, substring নয়)।
const forwardedProtoIsHttps = (value: string | undefined): boolean => {
  const firstElement = String(value || '')
    .split(',')[0]
    .toLowerCase();
  return /(?:^|;)\s*proto=https\s*(?:;|$)/.test(firstElement.trim());
};

export const isHttpsRequest = (req: Request): boolean => {
  const socket = req.socket as { encrypted?: boolean; remoteAddress?: string } | undefined;
  // 1) direct TLS socket — অকাট্য প্রমাণ
  if (socket?.encrypted === true) return true;
  // 2) Express trust-proxy hop-validated req.secure (TRUST_PROXY_HOPS config)
  if (req.secure === true) return true;
  // 3) শুধু নির্ভরযোগ্য (loopback/private) proxy peer থেকে আসা forwarded header
  if (!isTrustedProxyPeer(socket?.remoteAddress)) return false;
  if (firstHeaderToken(req.header('x-forwarded-proto')) === 'https') return true;
  if (forwardedProtoIsHttps(req.header('forwarded'))) return true;
  return false;
};

const SENSITIVE_REDIRECT_HEADERS = new Set([
  'authorization',
  'cookie',
  'cookie2',
  'origin',
  'referer',
  'proxy-authorization',
  'x-supremeai-key',
  'x-supremeai-webhook-secret',
  'x-vault-cookie',
  'x-api-key',
  'x-admin-token',
  'x-admin-stepup-token',
]);

/** বাংলা মন্তব্য: ভিন্ন origin-এ session credential ও token-জাতীয় header পাঠানো হয় না। */
function stripSensitiveHeadersOnCrossOriginRedirect(
  init: RequestInit,
  fromOrigin: string,
  toOrigin: string
): RequestInit {
  if (!init.headers || fromOrigin === toOrigin) return init;
  const source = new Headers(init.headers);
  const cleaned = new Headers();
  source.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (SENSITIVE_REDIRECT_HEADERS.has(lower) || lower.includes('token')) return;
    cleaned.set(key, value);
  });
  return { ...init, headers: cleaned };
}

// SSRF-hardened outbound fetch helper: validates hostname + resolved DNS IPs on initial request and every redirect hop
export const safeFetchWithRedirectCheck = async (
  initialUrl: string | URL,
  init: RequestInit = {},
  isLocalRelative = false,
  maxRedirects = 5,
  beforeRequest?: (target: URL) => Promise<void>
): Promise<globalThis.Response> => {
  let currentUrl = typeof initialUrl === 'string' ? new URL(initialUrl) : initialUrl;
  let currentLocal = isLocalRelative;
  let currentInit: RequestInit = { ...init, redirect: 'manual' };

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const check = await resolveAndCheckProxyTarget(currentUrl, currentLocal);
    if (check.restricted) {
      throw new Error(check.reason || 'Blocked outbound request to restricted or private target.');
    }
    await beforeRequest?.(currentUrl);

    const response = await fetch(currentUrl.toString(), currentInit);
    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers.get('location');
      if (!location) return response;
      if (hop === maxRedirects) {
        throw new Error('Too many redirects from upstream target.');
      }
      const previousOrigin = currentUrl.origin;
      const nextUrl = new URL(location, currentUrl);
      currentInit = stripSensitiveHeadersOnCrossOriginRedirect(
        currentInit,
        previousOrigin,
        nextUrl.origin
      );
      currentLocal =
        currentLocal && nextUrl.origin === previousOrigin && nextUrl.pathname.startsWith('/');
      currentUrl = nextUrl;
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) &&
          currentInit.method &&
          currentInit.method.toUpperCase() === 'POST')
      ) {
        currentInit = { ...currentInit, method: 'GET', body: undefined };
      }
      continue;
    }
    return response;
  }

  throw new Error('Redirect limit exceeded.');
};

// বাংলা মন্তব্য: trust-proxy হপ-সংখ্যার একক সোর্স (P0 #587 ফাইন্ডিং #4)।
// Edge (Render/Cloudflare) মোট কতটা ingress proxy যোগ করে, ঠিক সেই সংখ্যা TRUST_PROXY_HOPS env-এ
// দিতে হয়। Express হপ-কাউন্ট সকেট-পাশ (ডানদিক) থেকে গোনে, তাই সীমার ভেতরে থাকলে
// attacker-সন্নিবেশিত বাম-পাশের XFF এন্ট্রি কখনো req.ip হতে পারে না (spoof-প্রতিরোধ)।
// অবৈধ/অনুপস্থিত মানে নিরাপদ ডিফল্ট 1; সীমা 0–5 পূর্ণসংখ্যা — অতিরিক্ত বড় হপ মানেই spoof জানালা।
export const resolveTrustProxyHops = (raw: string | undefined): number => {
  const text = (raw ?? '').trim() || '1';
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 5 || Math.floor(parsed) !== parsed) {
    return 1;
  }
  return parsed;
};

// বাংলা মন্তব্য: ক্লায়েন্ট-আইপি normalize-এর একক সোর্স — IPv6-mapped '::ffff:' প্রিফিক্স ছাঁটা
// হয় যাতে rate-limit বাকেট, WAF ban-match ও federation proxy-র XFF সব জায়গায় একই রূপে
// তুলনা হয় (P0 #587 ফাইন্ডিং #4)।
export const normalizeClientIp = (raw: string | undefined): string => {
  const ip = String(raw || '').trim();
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
};

// Zero-dependency in-memory sliding-window rate limiter (per client IP).
// Each call owns its own bucket map, exactly like the inline version did.
export function createRateLimiter() {
  const rateBuckets = new Map<string, number[]>();
  const makeRateLimit = (windowMs: number, max: number) => {
    return (req: Request, res: Response, next: NextFunction) => {
      // বাংলা মন্তব্য: req.ip এখন trust-proxy-যাচাইকৃত; normalizeClientIp দিয়ে IPv6-mapped
      // প্রিফিক্স ছাঁটা হয় যাতে ::ffff:1.2.3.4 ও 1.2.3.4 একই বাকেটে পড়ে।
      const ip = normalizeClientIp(req.ip || req.socket?.remoteAddress || 'unknown');
      const bucketKey = `${req.baseUrl || req.path}:${ip}`;
      const now = Date.now();
      const hits = (rateBuckets.get(bucketKey) || []).filter((t) => now - t < windowMs);
      if (hits.length >= max) {
        res.status(429).json({ error: 'Too many requests. Please slow down and retry shortly.' });
        return;
      }
      hits.push(now);
      rateBuckets.set(bucketKey, hits);
      if (rateBuckets.size > 10000) {
        for (const [k, v] of rateBuckets) {
          if (v.length === 0 || now - v[v.length - 1] > windowMs) rateBuckets.delete(k);
        }
      }
      next();
    };
  };
  return makeRateLimit;
}

// express-rate-limit factory (recognised by CodeQL); re-exported so server.ts keeps one import.
export { routeRateLimit } from './routeRateLimit';
