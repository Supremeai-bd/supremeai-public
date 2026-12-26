/**
 * POST /api/workspace/browser-token — issues a signed short-lived Live
 * Remote Browser WebSocket token (#1997, spec item 4).
 *
 * Pages Functions issue ONLY this small JSON token — video is never relayed
 * through the edge (quota + latency); the browser connects directly to the
 * browser service socket at `BROWSER_LIVE_WS_URL/ws/sessions/{id}?token=…`.
 *
 * Signing = the gateway `service/keygen.py` pattern ported to WebCrypto:
 * HMAC-SHA256 over `lv1.{session_id}.{exp}`, full 64-hex digest, expiry
 * fail-closed. Python verification lives in `browser/live_token.py`.
 *
 * Standalone by design (no edgeHelpers import): the guard helpers are a few
 * lines, and keeping the import graph self-contained lets this security
 * surface be tested in isolation. Ownership is enforced HERE by asking the
 * backend for the caller's own sessions with the caller's own bearer — an
 * issued token can only ever name a session the caller already controls.
 */

import { extractNonGuestBearer } from '../../_lib/bearer';
import { normalizeBrowserAutomationOrigin } from '../../../src/shared/browserAutomationOrigin';

const TOKEN_TTL_DEFAULT = 300;
const TOKEN_TTL_MIN = 60;
const TOKEN_TTL_MAX = 3600;
const SESSION_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

type Env = Record<string, string | undefined>;

function jsonResponse(body: unknown, status: number, request: Request, env?: Env): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  };
  const origin = request.headers.get('Origin');
  const allow = (env?.BROWSER_LIVE_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (origin && allow.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function hmacSha256Hex(payload: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function onRequest(
  context: { request: Request; env?: Env },
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const { request, env = {} } = context;

  if (request.method === 'OPTIONS') {
    const origin = request.headers.get('Origin');
    const allow = (env.BROWSER_LIVE_ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const headers: Record<string, string> = {
      Allow: 'POST, OPTIONS',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
    };
    if (origin && allow.includes(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Vary'] = 'Origin';
    }
    return new Response(null, { status: 204, headers });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, request, env);
  }

  const bearer = extractNonGuestBearer(request);
  if (!bearer) {
    return jsonResponse(
      {
        error: 'Authenticated user session is required before a live token is issued.',
      },
      401,
      request,
      env
    );
  }

  const body = (await request
    .clone()
    .json()
    .catch(() => ({}))) as { session_id?: unknown };
  const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
  if (!SESSION_ID_RE.test(sessionId)) {
    return jsonResponse(
      { error: 'session_id is required (1-128 [A-Za-z0-9._:-]).' },
      400,
      request,
      env
    );
  }

  const secret = (env.SUPREMEAI_MASTER_KEY || env.API_KEY_SIGNING_SECRET || '').trim();
  if (!secret) {
    // Fail-closed: never mint an unverifiable token (keygen.py parity).
    return jsonResponse(
      { error: 'Live-token signing secret is not configured (fail-closed).' },
      500,
      request,
      env
    );
  }

  const wsUrl = (env.BROWSER_LIVE_WS_URL || '').trim().replace(/\/+$/, '');
  if (!wsUrl) {
    return jsonResponse(
      { error: 'BROWSER_LIVE_WS_URL is not configured (fail-closed).' },
      500,
      request,
      env
    );
  }

  const coreBase = normalizeBrowserAutomationOrigin(
    env.SUPREMEAI_CORE_URL || env.SUPREMEAI_BACKEND_URL || ''
  );
  if (!coreBase) {
    return jsonResponse(
      {
        error:
          'SUPREMEAI_CORE_URL / SUPREMEAI_BACKEND_URL is not configured or is invalid (fail-closed).',
      },
      500,
      request,
      env
    );
  }

  // Ownership: the caller may only mint a token for a session the backend
  // already lists as THEIRS (bearer-scoped endpoint, JSON only — no video).
  let owned: unknown;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const upstream = await fetchImpl(`${coreBase}/api/browser/automation/sessions`, {
      headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/json' },
      // Cloudflare Workers fetch() does not support redirect:'error'; reject 3xx explicitly below.
      redirect: 'manual',
      signal: controller.signal,
    });
    if (upstream.status >= 300 && upstream.status < 400) {
      return jsonResponse(
        { error: 'Backend session lookup returned an unexpected redirect (fail-closed).' },
        502,
        request,
        env
      );
    }
    if (!upstream.ok) {
      if (upstream.status === 401 || upstream.status === 403) {
        return jsonResponse(
          { error: 'Session authentication rejected by backend.' },
          upstream.status,
          request,
          env
        );
      }
      return jsonResponse(
        { error: 'Backend session lookup failed (fail-closed).' },
        502,
        request,
        env
      );
    }
    owned = await upstream.json();
  } catch {
    return jsonResponse(
      { error: 'Backend session lookup failed (fail-closed).' },
      502,
      request,
      env
    );
  } finally {
    clearTimeout(timeout);
  }
  const sessions = (owned as { sessions?: Array<{ id?: string; session_id?: string }> })?.sessions;
  const isOwn = Array.isArray(sessions)
    ? sessions.some((s) => (s.id ?? s.session_id) === sessionId)
    : false;
  if (!isOwn) {
    return jsonResponse({ error: 'Session not found for this user.' }, 403, request, env);
  }

  const ttlRaw = Number.parseInt(env.BROWSER_LIVE_TOKEN_TTL || '', 10);
  const ttl = Number.isFinite(ttlRaw)
    ? Math.min(TOKEN_TTL_MAX, Math.max(TOKEN_TTL_MIN, ttlRaw))
    : TOKEN_TTL_DEFAULT;

  const exp = Math.floor(Date.now() / 1000) + ttl;
  const payload = `lv1.${sessionId}.${exp}`;
  const signature = await hmacSha256Hex(payload, secret);

  return jsonResponse(
    {
      token: `${payload}.${signature}`,
      session_id: sessionId,
      ws_url: `${wsUrl}/ws/sessions/${sessionId}`,
      expires_in: ttl,
      expires_at: exp,
    },
    200,
    request,
    env
  );
}
