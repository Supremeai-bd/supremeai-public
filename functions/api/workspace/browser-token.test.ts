// @vitest-environment node
import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { onRequest } from './browser-token';

const SECRET = 'test-master-secret';
const SESSION = 'sess-abc-123';
const CORE = 'https://core.supremeai.example';
const WS = 'wss://browser.supremeai.example';

function makeEnv(overrides: Record<string, string | undefined> = {}): Record<string, string> {
  const env: Record<string, string> = {
    SUPREMEAI_MASTER_KEY: SECRET,
    BROWSER_LIVE_WS_URL: WS,
    SUPREMEAI_BACKEND_URL: CORE,
    BROWSER_LIVE_ALLOWED_ORIGINS: 'https://studio.supremeai.example',
  };
  // `undefined` means REMOVE the key (fail-closed gate tests), not keep base.
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

function post(body: unknown, bearer = 'tok_user_session'): Request {
  return new Request('https://studio.supremeai.example/api/workspace/browser-token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

function ownedSessions(sessionId = SESSION): Response {
  return new Response(JSON.stringify({ sessions: [{ id: sessionId, owner_id: 'u1' }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('browser-token — method & auth gates', () => {
  it('rejects non-POST with 405 before any upstream call', async () => {
    const fetchMock = vi.fn();
    const res = await onRequest(
      {
        request: new Request('https://studio.supremeai.example/api/workspace/browser-token'),
        env: makeEnv(),
      },
      fetchMock as unknown as typeof fetch
    );
    expect(res.status).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects missing and guest bearers with 401 before any upstream call', async () => {
    const fetchMock = vi.fn();
    for (const bearer of ['', 'tok_guest_abc', 'sk-supreme-guest-1']) {
      const res = await onRequest(
        { request: post({ session_id: SESSION }, bearer), env: makeEnv() },
        fetchMock as unknown as typeof fetch
      );
      expect(res.status).toBe(401);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a malformed session_id with 400', async () => {
    const res = await onRequest(
      { request: post({ session_id: '../etc/passwd' }), env: makeEnv() },
      vi.fn() as unknown as typeof fetch
    );
    expect(res.status).toBe(400);
  });

  it('fails closed (500) without a signing secret or ws url', async () => {
    const noSecret = await onRequest(
      {
        request: post({ session_id: SESSION }),
        env: makeEnv({
          SUPREMEAI_MASTER_KEY: undefined,
          API_KEY_SIGNING_SECRET: undefined,
        }),
      },
      vi.fn() as unknown as typeof fetch
    );
    expect(noSecret.status).toBe(500);

    const noWs = await onRequest(
      {
        request: post({ session_id: SESSION }),
        env: makeEnv({ BROWSER_LIVE_WS_URL: undefined }),
      },
      vi.fn() as unknown as typeof fetch
    );
    expect(noWs.status).toBe(500);
  });
});

describe('browser-token — ownership + issuance', () => {
  it('401 when the backend rejects the bearer', async () => {
    const fetchMock = vi.fn(async () => new Response('nope', { status: 401 }));
    const res = await onRequest(
      { request: post({ session_id: SESSION }), env: makeEnv() },
      fetchMock as unknown as typeof fetch
    );
    expect(res.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledWith(
      `${CORE}/api/browser/automation/sessions`,
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer tok_user_session',
          Accept: 'application/json',
        }),
        redirect: 'manual',
        signal: expect.any(AbortSignal),
      })
    );
  });

  it('upgrades HTTP backend configuration before the ownership lookup', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${CORE}/api/browser/automation/sessions`);
      expect(init?.redirect).toBe('manual');
      return ownedSessions();
    });
    const res = await onRequest(
      {
        request: post({ session_id: SESSION }),
        env: makeEnv({ SUPREMEAI_CORE_URL: 'http://core.supremeai.example/' }),
      },
      fetchMock as unknown as typeof fetch
    );
    expect(res.status).toBe(200);
  });

  it('reports a gateway method mismatch as 502, not a caller-auth failure', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ detail: 'Method Not Allowed' }, { status: 405 })
    );
    const res = await onRequest(
      { request: post({ session_id: SESSION }), env: makeEnv() },
      fetchMock as unknown as typeof fetch
    );
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({
      error: 'Backend session lookup failed (fail-closed).',
    });
  });

  it('403 when the session belongs to someone else', async () => {
    const fetchMock = vi.fn(async () => ownedSessions('someone-elses-session'));
    const res = await onRequest(
      { request: post({ session_id: SESSION }), env: makeEnv() },
      fetchMock as unknown as typeof fetch
    );
    expect(res.status).toBe(403);
  });

  it('issues an lv1 token whose HMAC matches the Python keygen algorithm', async () => {
    const fetchMock = vi.fn(async () => ownedSessions());
    const res = await onRequest(
      { request: post({ session_id: SESSION }), env: makeEnv() },
      fetchMock as unknown as typeof fetch
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      token: string;
      ws_url: string;
      expires_in: number;
      expires_at: number;
    };

    expect(data.ws_url).toBe(`${WS}/ws/sessions/${SESSION}`);
    expect(data.expires_in).toBe(300);

    const parts = data.token.split('.');
    expect(parts[0]).toBe('lv1');
    expect(parts[1]).toBe(SESSION);
    const exp = Number(parts[2]);
    expect(exp).toBe(data.expires_at);
    expect(exp).toBeGreaterThan(Math.floor(Date.now() / 1000));

    // Cross-check: node:crypto HMAC == browser/live_token.py HMAC-SHA256 hex
    const payload = `lv1.${SESSION}.${exp}`;
    const expected = createHmac('sha256', SECRET).update(payload).digest('hex');
    expect(parts[3]).toBe(expected);
    expect(parts[3]).toMatch(/^[0-9a-f]{64}$/);
  });

  it('answers OPTIONS with 204 and allowlist-echoed CORS', async () => {
    const res = await onRequest(
      {
        request: new Request('https://studio.supremeai.example/api/workspace/browser-token', {
          method: 'OPTIONS',
          headers: { Origin: 'https://studio.supremeai.example' },
        }),
        env: makeEnv(),
      },
      vi.fn() as unknown as typeof fetch
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://studio.supremeai.example');
  });
});
