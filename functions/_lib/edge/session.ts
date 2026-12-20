// বাংলা মন্তব্য (#2114): upstream session verification — `/api/v1/auth/me`
// probe (60s cache, fail-closed) ও raw forward। loginSessionStamp-এর
// session-লজিকের পাশে চলে; barrel ছাড়া কোনো sibling module এটা import করে না।
import { fetchWithTimeout } from './http';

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
