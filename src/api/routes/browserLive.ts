/**
 * Owner-scoped remote-browser session proxy and short-lived live-cast tokens.
 *
 * The browser connects directly to the configured WSS service for frames and
 * input; this API only proxies the authenticated session catalog/lifecycle and
 * signs a session-bound token. No video is relayed through Node or the Edge.
 */
import { Hono } from 'hono';
import type { ApiContext, ApiEnv } from '../app';
import {
  extractNonGuestBearer,
  isRestrictedEdgeHost,
  resolveUpstreamOrigin,
} from '../../../functions/_lib/edgeHelpers';
import { normalizeBrowserAutomationOrigin } from '../../shared/browserAutomationOrigin';
import { allowMethods } from '../../shared/honoWorkspaceCommon';
import { createSlidingWindowRateLimiter, extractClientIp } from '../../shared/requestGuard';
import {
  assertNotKnownThreatUrl,
  checkKnownThreatSafe,
  KnownThreatUrlError,
} from '../../shared/urlThreatFeed';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const SESSION_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const DEFAULT_TOKEN_TTL_SECONDS = 300;
const MIN_TOKEN_TTL_SECONDS = 60;
const MAX_TOKEN_TTL_SECONDS = 3600;
const BACKEND_TIMEOUT_MS = 15_000;
const BROWSER_API_PATH = '/api/browser/automation/sessions';
const BROWSER_SAVED_SESSIONS_PATH = '/api/browser/automation/saved-sessions';
const BROWSER_VAULT_PATH = '/api/browser/automation/vault';

const liveRouteLimiter = createSlidingWindowRateLimiter({
  maxEvents: 30,
  windowMs: 60_000,
  maxTrackedKeys: 4000,
});

export interface BrowserLiveDeps {
  /** Injection for hermetic tests; production defaults to the runtime fetch. */
  fetch?: typeof fetch;
  now?: () => number;
  isKnownThreatUrl?: (url: string | URL) => Promise<boolean>;
  /** Node injects DNS-aware SSRF validation; Edge uses its existing host policy. */
  checkTarget?: (url: URL) => Promise<{ restricted: boolean; reason?: string }>;
}

interface BrowserLiveSession {
  session_id: string;
  label: string;
  url: string;
  created_at?: string;
  last_used_at?: number;
}

function normalizeSession(value: unknown): BrowserLiveSession | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const sessionId = String(record.session_id ?? record.id ?? '').trim();
  if (!SESSION_ID_RE.test(sessionId)) return null;
  return {
    session_id: sessionId,
    label: String(record.label || 'Browser session').slice(0, 120),
    url: String(record.url || 'about:blank').slice(0, 2048),
    ...(typeof record.created_at === 'string' ? { created_at: record.created_at } : {}),
    ...(typeof record.last_used_at === 'number' ? { last_used_at: record.last_used_at } : {}),
  };
}

function resolveLiveSocketBase(raw: string): URL | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') return null;
    const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
    if (parsed.protocol === 'ws:' && !localHosts.has(parsed.hostname.toLowerCase())) return null;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function hmacSha256Hex(payload: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join(
    ''
  );
}

function ttlFromEnv(raw: string | undefined): number {
  const parsed = Number.parseInt(String(raw || ''), 10);
  return Number.isFinite(parsed)
    ? Math.min(MAX_TOKEN_TTL_SECONDS, Math.max(MIN_TOKEN_TTL_SECONDS, parsed))
    : DEFAULT_TOKEN_TTL_SECONDS;
}

export function createBrowserLiveRoutes(deps: BrowserLiveDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  const fetchImpl = deps.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const now = deps.now ?? Date.now;
  const requestLimiter = new WeakMap<Request, boolean>();
  const threatChecker = (url: string | URL): Promise<boolean> =>
    (deps.isKnownThreatUrl ?? checkKnownThreatSafe)(url);
  const checkTarget = (url: URL): Promise<{ restricted: boolean; reason?: string }> =>
    (
      deps.checkTarget ??
      (async (target: URL) => ({
        restricted: isRestrictedEdgeHost(target.hostname),
        reason: 'Private and loopback hosts are blocked.',
      }))
    )(url);

  const validateUserTarget = async (c: ApiContext, target: URL): Promise<Response | null> => {
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      return c.json({ error: 'Browser URLs must use HTTP or HTTPS.' }, 400, NO_STORE);
    }
    if (target.username || target.password) {
      return c.json(
        { error: 'Browser URLs must not contain embedded credentials.' },
        400,
        NO_STORE
      );
    }
    const ssrf = await checkTarget(target);
    if (ssrf.restricted) {
      return c.json(
        { error: ssrf.reason || 'Private and loopback hosts are blocked.' },
        403,
        NO_STORE
      );
    }
    try {
      await assertNotKnownThreatUrl(target, false, threatChecker);
    } catch (error) {
      if (error instanceof KnownThreatUrlError) {
        return c.json({ error: error.message, code: error.code }, 403, NO_STORE);
      }
      throw error;
    }
    return null;
  };

  const requireUserBearer = (c: ApiContext): string | Response => {
    if (requestLimiter.get(c.req.raw) === true) {
      return c.json(
        { error: 'Live browser request limit reached. Please retry shortly.' },
        429,
        NO_STORE
      );
    }
    const bearer = extractNonGuestBearer(c.req.raw);
    if (!bearer) {
      return c.json(
        { error: 'A signed-in, non-guest user session is required for live browser access.' },
        401,
        NO_STORE
      );
    }
    const rate = liveRouteLimiter(extractClientIp(c.req.raw.headers));
    requestLimiter.set(c.req.raw, !rate.allowed);
    if (!rate.allowed) {
      return c.json({ error: 'Live browser request limit reached. Please retry shortly.' }, 429, {
        ...NO_STORE,
        'Retry-After': String(rate.retryAfterSec),
      });
    }
    return bearer;
  };

  const callBrowserBackend = async (
    c: ApiContext,
    bearer: string,
    path: string,
    init: RequestInit = {}
  ): Promise<{ response: Response; payload: unknown } | Response> => {
    const origin = normalizeBrowserAutomationOrigin(
      resolveUpstreamOrigin((c.env ?? {}) as Record<string, string | undefined>)
    );
    if (!origin) {
      return c.json({ error: 'The browser backend origin is invalid.' }, 503, NO_STORE);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), BACKEND_TIMEOUT_MS);
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${bearer}`);
    headers.set('Accept', 'application/json');
    if (init.body !== undefined) headers.set('Content-Type', 'application/json');
    try {
      const response = await fetchImpl(`${origin}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
        // Cloudflare Workers fetch() does not support redirect:'error' (throws TypeError).
        // Use redirect:'manual' and reject any 3xx response so bearer tokens are never forwarded.
        redirect: 'manual',
      });
      if (response.status >= 300 && response.status < 400) {
        return c.json(
          { error: 'The browser backend returned an unexpected redirect.' },
          502,
          NO_STORE
        );
      }
      const payload = await response.json().catch(() => null);
      return { response, payload };
    } catch {
      return c.json({ error: 'The browser backend is temporarily unavailable.' }, 502, NO_STORE);
    } finally {
      clearTimeout(timeout);
    }
  };

  const backendError = (c: ApiContext, response: Response): Response => {
    const status = [400, 401, 403, 404, 409, 423, 429].includes(response.status)
      ? response.status
      : 502;
    return c.json(
      {
        error:
          status === 401 || status === 403
            ? 'The browser backend rejected this session request.'
            : status === 404
              ? 'Browser session not found.'
              : 'The browser backend could not complete this request.',
      },
      status as 400 | 401 | 403 | 404 | 409 | 423 | 429 | 502,
      NO_STORE
    );
  };

  const sessionsPath = '/api/workspace/browser-live/sessions';
  app.get(sessionsPath, async (c) => {
    const bearer = requireUserBearer(c);
    if (bearer instanceof Response) return bearer;
    const result = await callBrowserBackend(c, bearer, BROWSER_API_PATH);
    if (result instanceof Response) return result;
    if (!result.response.ok) return backendError(c, result.response);
    const rows = (result.payload as { sessions?: unknown } | null)?.sessions;
    if (!Array.isArray(rows)) {
      return c.json(
        { error: 'The browser backend returned an invalid session catalog.' },
        502,
        NO_STORE
      );
    }
    const sessions = rows
      .map(normalizeSession)
      .filter((session): session is BrowserLiveSession => session !== null);
    return c.json({ sessions }, 200, NO_STORE);
  });

  app.post(sessionsPath, async (c) => {
    const bearer = requireUserBearer(c);
    if (bearer instanceof Response) return bearer;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const label =
      String(body.label || 'Browser session')
        .trim()
        .slice(0, 120) || 'Browser session';
    const savedUrl = typeof body.saved_url === 'string' ? body.saved_url.trim() : '';
    if (savedUrl) {
      if (savedUrl.length > 2048) {
        return c.json({ error: 'saved_url must be 2048 characters or fewer.' }, 400, NO_STORE);
      }
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(savedUrl);
      } catch {
        return c.json({ error: 'saved_url must be a valid HTTP or HTTPS URL.' }, 400, NO_STORE);
      }
      const denied = await validateUserTarget(c, parsedUrl);
      if (denied) return denied;
    }
    const result = await callBrowserBackend(c, bearer, BROWSER_API_PATH, {
      method: 'POST',
      body: JSON.stringify({ label, ...(savedUrl ? { saved_url: savedUrl } : {}) }),
    });
    if (result instanceof Response) return result;
    if (!result.response.ok) return backendError(c, result.response);
    const session = normalizeSession(result.payload);
    if (!session) {
      return c.json({ error: 'The browser backend returned an invalid session.' }, 502, NO_STORE);
    }
    return c.json({ session }, 201, NO_STORE);
  });
  allowMethods(app, sessionsPath, 'GET, POST', { error: 'Method not allowed' });

  const deletePath = `${sessionsPath}/:sessionId`;
  app.delete(deletePath, async (c) => {
    const bearer = requireUserBearer(c);
    if (bearer instanceof Response) return bearer;
    const sessionId = c.req.param('sessionId').trim();
    if (!SESSION_ID_RE.test(sessionId)) {
      return c.json({ error: 'Invalid session_id.' }, 400, NO_STORE);
    }
    const result = await callBrowserBackend(
      c,
      bearer,
      `${BROWSER_API_PATH}/${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' }
    );
    if (result instanceof Response) return result;
    if (!result.response.ok) return backendError(c, result.response);
    return c.json({ success: true }, 200, NO_STORE);
  });
  allowMethods(app, deletePath, 'DELETE', { error: 'Method not allowed' });

  const controlPath = '/api/workspace/browser-live/control';
  app.post(controlPath, async (c) => {
    const bearer = requireUserBearer(c);
    if (bearer instanceof Response) return bearer;
    const body = (await c.req.json().catch(() => ({}))) as { mode?: unknown };
    if (body.mode !== 'human' && body.mode !== 'ai') {
      return c.json({ error: 'mode must be human or ai.' }, 400, NO_STORE);
    }
    const backendPath =
      body.mode === 'human' ? '/api/browser/automation/pause' : '/api/browser/automation/resume';
    const result = await callBrowserBackend(c, bearer, backendPath, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (result instanceof Response) return result;
    if (!result.response.ok) return backendError(c, result.response);
    return c.json({ mode: body.mode }, 200, NO_STORE);
  });
  allowMethods(app, controlPath, 'POST', { error: 'Method not allowed' });

  const savedSessionsPath = '/api/workspace/browser-live/saved-sessions';
  app.get(savedSessionsPath, async (c) => {
    const bearer = requireUserBearer(c);
    if (bearer instanceof Response) return bearer;
    const result = await callBrowserBackend(c, bearer, BROWSER_SAVED_SESSIONS_PATH);
    if (result instanceof Response) return result;
    if (!result.response.ok) return backendError(c, result.response);
    const rows = (result.payload as { sessions?: unknown } | null)?.sessions;
    if (!Array.isArray(rows)) {
      return c.json(
        { error: 'The browser backend returned an invalid saved-session catalog.' },
        502,
        NO_STORE
      );
    }
    const sessions = rows
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        id: String(item.id || '').slice(0, 128),
        label: String(item.label || 'Saved browser profile').slice(0, 120),
        url: String(item.url || '').slice(0, 2048),
        ...(typeof item.session_id === 'string'
          ? { session_id: item.session_id.slice(0, 128) }
          : {}),
      }))
      .filter((item) => SESSION_ID_RE.test(item.id));
    return c.json({ sessions }, 200, NO_STORE);
  });
  app.post(savedSessionsPath, async (c) => {
    const bearer = requireUserBearer(c);
    if (bearer instanceof Response) return bearer;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const label = typeof body.label === 'string' ? body.label.trim().slice(0, 120) : '';
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
    if (!label || !url || url.length > 2048) {
      return c.json({ error: 'A label and HTTP(S) URL are required.' }, 400, NO_STORE);
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      return c.json({ error: 'The saved browser URL is invalid.' }, 400, NO_STORE);
    }
    const denied = await validateUserTarget(c, parsedUrl);
    if (denied) return denied;
    if (sessionId && !SESSION_ID_RE.test(sessionId)) {
      return c.json({ error: 'Invalid session_id.' }, 400, NO_STORE);
    }
    const result = await callBrowserBackend(c, bearer, BROWSER_SAVED_SESSIONS_PATH, {
      method: 'POST',
      body: JSON.stringify({
        label,
        url: parsedUrl.toString(),
        ...(sessionId ? { session_id: sessionId } : {}),
      }),
    });
    if (result instanceof Response) return result;
    if (!result.response.ok) return backendError(c, result.response);
    return c.json({ session: result.payload }, 201, NO_STORE);
  });
  allowMethods(app, savedSessionsPath, 'GET, POST', { error: 'Method not allowed' });
  const savedSessionPath = `${savedSessionsPath}/:savedSessionId`;
  app.delete(savedSessionPath, async (c) => {
    const bearer = requireUserBearer(c);
    if (bearer instanceof Response) return bearer;
    const savedSessionId = c.req.param('savedSessionId').trim();
    if (!SESSION_ID_RE.test(savedSessionId)) {
      return c.json({ error: 'Invalid saved session id.' }, 400, NO_STORE);
    }
    const result = await callBrowserBackend(
      c,
      bearer,
      `${BROWSER_SAVED_SESSIONS_PATH}/${encodeURIComponent(savedSessionId)}`,
      { method: 'DELETE' }
    );
    if (result instanceof Response) return result;
    if (!result.response.ok) return backendError(c, result.response);
    return c.json({ success: true }, 200, NO_STORE);
  });
  allowMethods(app, savedSessionPath, 'DELETE', { error: 'Method not allowed' });

  const profilesPath = '/api/workspace/browser-live/profiles';
  app.get(profilesPath, async (c) => {
    const bearer = requireUserBearer(c);
    if (bearer instanceof Response) return bearer;
    const result = await callBrowserBackend(c, bearer, `${BROWSER_VAULT_PATH}/services`);
    if (result instanceof Response) return result;
    if (!result.response.ok) return backendError(c, result.response);
    const services = (result.payload as { services?: unknown } | null)?.services;
    return c.json({ services: Array.isArray(services) ? services : [] }, 200, NO_STORE);
  });
  app.post(profilesPath, async (c) => {
    const bearer = requireUserBearer(c);
    if (bearer instanceof Response) return bearer;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const service = typeof body.service === 'string' ? body.service.trim() : '';
    const cookiesRaw = Array.isArray(body.cookies) ? body.cookies : [];
    const rawLocalStorage = body.local_storage;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(service)) {
      return c.json(
        { error: 'service must be a safe profile name (1-120 characters).' },
        400,
        NO_STORE
      );
    }
    if (
      cookiesRaw.length > 500 ||
      !rawLocalStorage ||
      typeof rawLocalStorage !== 'object' ||
      Array.isArray(rawLocalStorage)
    ) {
      return c.json(
        { error: 'Browser profile cookies or local_storage are invalid.' },
        400,
        NO_STORE
      );
    }
    const localStorage: Record<string, Record<string, string>> = {};
    for (const [origin, rawEntries] of Object.entries(rawLocalStorage as Record<string, unknown>)) {
      let parsedOrigin: URL;
      try {
        parsedOrigin = new URL(origin);
      } catch {
        return c.json(
          { error: 'Local-storage keys must be exact HTTP or HTTPS origins.' },
          400,
          NO_STORE
        );
      }
      if (
        (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') ||
        parsedOrigin.username ||
        parsedOrigin.password ||
        parsedOrigin.origin !== origin ||
        !rawEntries ||
        typeof rawEntries !== 'object' ||
        Array.isArray(rawEntries)
      ) {
        return c.json(
          { error: 'Local-storage keys must map exact origins to key/value objects.' },
          400,
          NO_STORE
        );
      }
      const storageEntries = Object.entries(rawEntries as Record<string, unknown>);
      if (storageEntries.length > 2000) {
        return c.json(
          { error: 'A browser profile origin has too many local-storage entries.' },
          413,
          NO_STORE
        );
      }
      const values: Record<string, string> = {};
      for (const [key, value] of storageEntries) {
        if (key.length > 1024 || typeof value !== 'string' || value.length > 50_000) {
          return c.json(
            { error: 'Browser profile local-storage values are invalid or too large.' },
            400,
            NO_STORE
          );
        }
        values[key] = value;
      }
      localStorage[origin] = values;
    }
    const cookies: Array<Record<string, unknown>> = [];
    for (const item of cookiesRaw) {
      if (!item || typeof item !== 'object') {
        return c.json({ error: 'A browser profile cookie is malformed.' }, 400, NO_STORE);
      }
      const cookie = item as Record<string, unknown>;
      if (
        typeof cookie.name !== 'string' ||
        !cookie.name ||
        cookie.name.length > 256 ||
        typeof cookie.value !== 'string' ||
        cookie.value.length > 4096 ||
        typeof cookie.domain !== 'string' ||
        !cookie.domain ||
        cookie.domain.length > 253
      ) {
        return c.json({ error: 'A browser profile cookie is malformed.' }, 400, NO_STORE);
      }
      cookies.push({
        name: cookie.name,
        value: cookie.value,
        domain: cookie.domain,
        ...(typeof cookie.path === 'string' ? { path: cookie.path.slice(0, 1024) } : {}),
        ...(typeof cookie.expires === 'number' ? { expires: cookie.expires } : {}),
        ...(typeof cookie.httpOnly === 'boolean' ? { httpOnly: cookie.httpOnly } : {}),
        ...(typeof cookie.secure === 'boolean' ? { secure: cookie.secure } : {}),
        ...(cookie.sameSite === 'Strict' || cookie.sameSite === 'Lax' || cookie.sameSite === 'None'
          ? { sameSite: cookie.sameSite }
          : {}),
      });
    }
    const serialized = JSON.stringify({ service, cookies, local_storage: localStorage });
    if (new TextEncoder().encode(serialized).byteLength > 1_000_000) {
      return c.json({ error: 'Browser profile exceeds the 1 MiB limit.' }, 413, NO_STORE);
    }
    const result = await callBrowserBackend(c, bearer, `${BROWSER_VAULT_PATH}/sync`, {
      method: 'POST',
      body: serialized,
    });
    if (result instanceof Response) return result;
    if (!result.response.ok) return backendError(c, result.response);
    return c.json({ saved: true, service }, 200, NO_STORE);
  });
  allowMethods(app, profilesPath, 'GET, POST', { error: 'Method not allowed' });
  const profilePath = `${profilesPath}/:service`;
  app.delete(profilePath, async (c) => {
    const bearer = requireUserBearer(c);
    if (bearer instanceof Response) return bearer;
    const service = c.req.param('service').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(service)) {
      return c.json({ error: 'Invalid browser profile name.' }, 400, NO_STORE);
    }
    const result = await callBrowserBackend(
      c,
      bearer,
      `${BROWSER_VAULT_PATH}/services/${encodeURIComponent(service)}`,
      { method: 'DELETE' }
    );
    if (result instanceof Response) return result;
    if (!result.response.ok) return backendError(c, result.response);
    return c.json({ success: true, service }, 200, NO_STORE);
  });
  allowMethods(app, profilePath, 'DELETE', { error: 'Method not allowed' });

  const tokenPath = '/api/workspace/browser-token';
  app.post(tokenPath, async (c) => {
    const bearer = requireUserBearer(c);
    if (bearer instanceof Response) return bearer;

    const body = (await c.req.json().catch(() => ({}))) as { session_id?: unknown };
    const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
    if (!SESSION_ID_RE.test(sessionId)) {
      return c.json({ error: 'session_id is required (1-128 [A-Za-z0-9._:-]).' }, 400, NO_STORE);
    }

    const env = (c.env ?? {}) as Record<string, string | undefined>;
    const secret = (env.SUPREMEAI_MASTER_KEY || env.API_KEY_SIGNING_SECRET || '').trim();
    if (!secret) {
      return c.json(
        { error: 'Live-token signing secret is not configured (fail-closed).' },
        503,
        NO_STORE
      );
    }
    const socketBase = resolveLiveSocketBase(env.BROWSER_LIVE_WS_URL || '');
    if (!socketBase) {
      return c.json(
        { error: 'BROWSER_LIVE_WS_URL is not configured or is invalid.' },
        503,
        NO_STORE
      );
    }

    const result = await callBrowserBackend(c, bearer, BROWSER_API_PATH);
    if (result instanceof Response) return result;
    if (!result.response.ok) return backendError(c, result.response);
    const rows = (result.payload as { sessions?: unknown } | null)?.sessions;
    const ownsSession =
      Array.isArray(rows) &&
      rows.some((item) => {
        if (!item || typeof item !== 'object') return false;
        const record = item as Record<string, unknown>;
        return String(record.session_id ?? record.id ?? '') === sessionId;
      });
    if (!ownsSession) {
      return c.json({ error: 'Browser session not found for this user.' }, 403, NO_STORE);
    }

    const ttl = ttlFromEnv(env.BROWSER_LIVE_TOKEN_TTL);
    const expiresAt = Math.floor(now() / 1000) + ttl;
    const payload = `lv1.${sessionId}.${expiresAt}`;
    let signature: string;
    try {
      signature = await hmacSha256Hex(payload, secret);
    } catch {
      return c.json({ error: 'Could not sign a live-browser token (fail-closed).' }, 503, NO_STORE);
    }
    const wsBase = socketBase.toString().replace(/\/+$/, '');
    return c.json(
      {
        token: `${payload}.${signature}`,
        session_id: sessionId,
        ws_url: `${wsBase}/ws/sessions/${encodeURIComponent(sessionId)}`,
        expires_in: ttl,
        expires_at: expiresAt,
      },
      200,
      NO_STORE
    );
  });
  allowMethods(app, tokenPath, 'POST', { error: 'Method not allowed' });

  return app;
}
