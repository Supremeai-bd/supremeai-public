// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBrowserLiveRoutes } from './routes/browserLive';

const env = {
  SUPREMEAI_BACKEND_URL: 'https://core.example.test',
  BROWSER_LIVE_WS_URL: 'wss://browser.example.test/live',
  SUPREMEAI_MASTER_KEY: 'test-live-signing-secret-which-is-long-enough',
};

function bearer(token = 'signed-in-user-token'): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

describe('owner-scoped live browser routes', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('rejects missing and guest bearer credentials without contacting the backend', async () => {
    const fetch = vi.fn();
    const app = createBrowserLiveRoutes({ fetch: fetch as typeof globalThis.fetch });
    const noAuth = await app.request('/api/workspace/browser-live/sessions', {}, env);
    const guest = await app.request(
      '/api/workspace/browser-live/sessions',
      { headers: bearer('tok_guest_abc') },
      env
    );
    expect(noAuth.status).toBe(401);
    expect(guest.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('proxies only backend-authorized session results using the caller bearer', async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer signed-in-user-token');
      return Response.json({
        sessions: [{ session_id: 'session-1', label: 'Work', url: 'https://example.test' }],
      });
    });
    const app = createBrowserLiveRoutes({ fetch: fetch as typeof globalThis.fetch });
    const response = await app.request(
      '/api/workspace/browser-live/sessions',
      {
        headers: bearer(),
      },
      env
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      sessions: [{ session_id: 'session-1', label: 'Work' }],
    });
  });

  it('upgrades a configured HTTP backend before forwarding a bearer and never follows redirects', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://core.example.test/api/browser/automation/sessions');
      expect(init?.redirect).toBe('manual');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer signed-in-user-token');
      return Response.json({ sessions: [] });
    });
    const app = createBrowserLiveRoutes({ fetch: fetch as typeof globalThis.fetch });
    const response = await app.request(
      '/api/workspace/browser-live/sessions',
      { headers: bearer() },
      { ...env, SUPREMEAI_CORE_URL: 'http://core.example.test/' }
    );
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('maps a gateway 405 to a backend contract failure, not a network failure', async () => {
    const fetch = vi.fn(async () =>
      Response.json({ detail: 'Method Not Allowed' }, { status: 405 })
    );
    const app = createBrowserLiveRoutes({ fetch: fetch as typeof globalThis.fetch });
    const response = await app.request(
      '/api/workspace/browser-live/sessions',
      { headers: bearer() },
      env
    );
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      error: 'The browser backend could not complete this request.',
    });
  });

  it('maps human takeover and hand-back to the backend owner pause/resume contract', async () => {
    const calls: Array<{
      url: string;
      method: string;
      authorization: string | null;
      body: string | null;
    }> = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method || 'GET',
        authorization: new Headers(init?.headers).get('authorization'),
        body: typeof init?.body === 'string' ? init.body : null,
      });
      return Response.json({ status: init?.method === 'POST' ? 'updated' : 'ok' });
    });
    const app = createBrowserLiveRoutes({ fetch: fetch as typeof globalThis.fetch });
    for (const mode of ['human', 'ai'] as const) {
      const response = await app.request(
        '/api/workspace/browser-live/control',
        { method: 'POST', headers: bearer(), body: JSON.stringify({ mode }) },
        env
      );
      expect(response.status).toBe(200);
    }
    expect(calls).toEqual([
      {
        url: 'https://core.example.test/api/browser/automation/pause',
        method: 'POST',
        authorization: 'Bearer signed-in-user-token',
        body: '{}',
      },
      {
        url: 'https://core.example.test/api/browser/automation/resume',
        method: 'POST',
        authorization: 'Bearer signed-in-user-token',
        body: '{}',
      },
    ]);
  });

  it('checks session ownership before signing a short-lived WebSocket token', async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        sessions: [{ session_id: 'owned-session', label: 'Work', url: 'about:blank' }],
      })
    );
    const app = createBrowserLiveRoutes({
      fetch: fetch as typeof globalThis.fetch,
      now: () => 1_700_000_000_000,
    });
    const forbidden = await app.request(
      '/api/workspace/browser-token',
      { method: 'POST', headers: bearer(), body: JSON.stringify({ session_id: 'other-session' }) },
      env
    );
    expect(forbidden.status).toBe(403);

    const allowed = await app.request(
      '/api/workspace/browser-token',
      { method: 'POST', headers: bearer(), body: JSON.stringify({ session_id: 'owned-session' }) },
      env
    );
    expect(allowed.status).toBe(200);
    const payload = (await allowed.json()) as { token: string; ws_url: string; expires_in: number };
    expect(payload.token).toMatch(/^lv1\.owned-session\.1700000300\.[0-9a-f]{64}$/);
    expect(payload.ws_url).toBe('wss://browser.example.test/live/ws/sessions/owned-session');
    expect(payload.expires_in).toBe(300);
  });

  it('preserves the encrypted vault contract for profiles and rejects flattened local storage', async () => {
    const requestBodies: Array<{ url: string; body: unknown }> = [];
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requestBodies.push({ url: String(input), body: JSON.parse(String(init?.body || '{}')) });
      return Response.json({ status: 'success', services: [{ service: 'work', valid: true }] });
    });
    const app = createBrowserLiveRoutes({ fetch: fetch as typeof globalThis.fetch });
    const saved = await app.request(
      '/api/workspace/browser-live/profiles',
      {
        method: 'POST',
        headers: bearer(),
        body: JSON.stringify({
          service: 'work',
          cookies: [],
          local_storage: { 'https://example.test': { theme: 'dark' } },
        }),
      },
      env
    );
    expect(saved.status).toBe(200);
    expect(requestBodies[0]).toEqual({
      url: 'https://core.example.test/api/browser/automation/vault/sync',
      body: {
        service: 'work',
        cookies: [],
        local_storage: { 'https://example.test': { theme: 'dark' } },
      },
    });

    const beforeInvalid = fetch.mock.calls.length;
    const invalid = await app.request(
      '/api/workspace/browser-live/profiles',
      {
        method: 'POST',
        headers: bearer(),
        body: JSON.stringify({ service: 'work', cookies: [], local_storage: { theme: 'dark' } }),
      },
      env
    );
    expect(invalid.status).toBe(400);
    expect(fetch).toHaveBeenCalledTimes(beforeInvalid);
  });

  it('fails closed when token signing is not configured and rejects threat-listed saved URLs', async () => {
    const fetch = vi.fn(async () => Response.json({ session_id: 'new-session', label: 'Work' }));
    const app = createBrowserLiveRoutes({
      fetch: fetch as typeof globalThis.fetch,
      isKnownThreatUrl: async () => true,
    });
    const token = await app.request(
      '/api/workspace/browser-token',
      { method: 'POST', headers: bearer(), body: JSON.stringify({ session_id: 'new-session' }) },
      { ...env, SUPREMEAI_MASTER_KEY: '' }
    );
    expect(token.status).toBe(503);

    const create = await app.request(
      '/api/workspace/browser-live/sessions',
      {
        method: 'POST',
        headers: bearer(),
        body: JSON.stringify({ label: 'Phish', saved_url: 'https://phish.example.test/login' }),
      },
      env
    );
    expect(create.status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });
});
