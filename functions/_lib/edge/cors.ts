// বাংলা মন্তব্য (#2114): edgeHelpers.ts ভাঙার অংশ — CORS header নীতি
// (allowed-origin তালিকা, preflight ও response header apply) এখন আলাদা মডিউল।
// পুরনো পাথের importer-রা এখনও `../edgeHelpers` (barrel) থেকেই পায় — zero-diff।

// বাংলা মন্তব্য (#2226 A7): origin/header ম্যাট্রিক্স এখন canonical contract
// `packages/contracts/network-policy.json` থেকে — private edge ও wsBridge একই JSON পড়ে।
import networkPolicy from '../../../packages/contracts/network-policy.json';

const DEFAULT_ALLOWED_EDGE_ORIGINS: readonly string[] = networkPolicy.cors.allowedOrigins;
const CORS_ORIGIN_PREFIXES: readonly string[] = networkPolicy.cors.originPrefixes;
const CORS_LOCAL_HTTP_HOSTS: readonly string[] = networkPolicy.cors.localHttpHosts;
const CORS_LOCAL_HTTP_SUFFIXES: readonly string[] = networkPolicy.cors.localHttpSuffixes;
const CORS_TRUSTED_SUFFIXES: readonly string[] = networkPolicy.cors.trustedSuffixes;

export function isAllowedEdgeOrigin(
  requestOrigin: string | null | undefined,
  incomingOrigin: string,
  env?: Record<string, string | undefined>
): boolean {
  const clean = String(requestOrigin || '').trim();
  if (!clean) return true;
  if (clean === incomingOrigin) return true;
  if (DEFAULT_ALLOWED_EDGE_ORIGINS.includes(clean)) return true;
  if (CORS_ORIGIN_PREFIXES.some((prefix) => clean.startsWith(prefix))) {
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
      (CORS_LOCAL_HTTP_HOSTS.includes(host) ||
        CORS_LOCAL_HTTP_SUFFIXES.some((suffix) => host.endsWith(suffix)))
    ) {
      return true;
    }
    if (
      parsed.protocol === 'https:' &&
      CORS_TRUSTED_SUFFIXES.some((suffix) => host.endsWith(suffix))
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
  headers.set('Access-Control-Allow-Methods', networkPolicy.cors.allowedMethods);
  headers.set('Access-Control-Allow-Headers', networkPolicy.cors.allowedHeaders.join(', '));
  headers.set('Access-Control-Expose-Headers', networkPolicy.cors.exposedHeaders.join(', '));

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
  const headers = new Headers({
    'Access-Control-Max-Age': String(networkPolicy.cors.maxAgeSeconds),
  });
  applyCorsHeaders(headers, requestOrigin, incomingUrl.origin, env);
  // বাংলা মন্তব্য (#2226 A7): private edge-এর মতো preflight-এও সিকিউরিটি হেডার
  // (contract `preflightApplySecurityHeaders`) — আগে শুধু site-wide middleware-এর উপর নির্ভর ছিল।
  if (networkPolicy.cors.preflightApplySecurityHeaders) {
    if (!headers.has('X-Content-Type-Options')) headers.set('X-Content-Type-Options', 'nosniff');
    if (!headers.has('X-Frame-Options')) headers.set('X-Frame-Options', 'DENY');
    if (!headers.has('Referrer-Policy'))
      headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (!headers.has('Strict-Transport-Security')) {
      headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
  }
  return new Response(null, { status: 204, headers });
}
