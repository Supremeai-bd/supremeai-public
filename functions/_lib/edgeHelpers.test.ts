// @vitest-environment node
// বাংলা মন্তব্য: প্রোডাকশনে test-token bypass বন্ধ, cache bounded, এবং
// origin/token/cookie context আলাদা থাকে; একই context শুধু TTL পর্যন্ত cache hit পায়।
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyCorsHeaders,
  authorizeAdminRequest,
  buildUpstreamForwardHeaders,
  callMcpTowerRpc,
  clearMcpEdgeSessionCache,
  isAllowedEdgeOrigin,
  mintOrExtractAuthHeaders,
  relayUuidSessionViaEdgeGateway,
  resolveUnifiedApiKey,
  safeEdgeFetch,
  resolveUpstreamOrigin,
  verifyUpstreamSession,
} from './edgeHelpers';

const UPSTREAM = 'https://upstream.example';

function requestWith(token: string): Request {
  return new Request('https://edge.example/api/workspace/browser-proxy', {
    headers: { Authorization: `Bearer ${token}` },
  });
}

describe('verifyUpstreamSession', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ email: 'user@example.com' }), { status: 200 })
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('does NOT accept the test bypass token outside the unit-test runtime', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    fetchMock.mockImplementation(async () => new Response('{}', { status: 401 }));
    const result = await verifyUpstreamSession(requestWith('test-user-session'), UPSTREAM);
    expect(result.valid).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the canonical test bypass inside the unit-test runtime', async () => {
    vi.stubEnv('NODE_ENV', 'test');
    const result = await verifyUpstreamSession(requestWith('test-user-session'), UPSTREAM);
    expect(result.valid).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not reuse an accepted token verdict across upstreams', async () => {
    const request = requestWith('origin-isolation-token');
    await verifyUpstreamSession(request, UPSTREAM);
    fetchMock.mockImplementation(async () => new Response('{}', { status: 401 }));

    const result = await verifyUpstreamSession(request, 'https://other-upstream.example');

    expect(result.valid).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe('https://other-upstream.example/api/v1/auth/me');
  });

  it('reports a core outage as unavailable (503), not as an invalid session, and does not cache it', async () => {
    const request = requestWith('cold-start-token');
    fetchMock.mockImplementationOnce(async () => new Response('upstream down', { status: 502 }));
    const down = await verifyUpstreamSession(request, UPSTREAM);
    expect(down).toMatchObject({ valid: false, unavailable: true, status: 503 });

    fetchMock.mockImplementationOnce(async () => {
      throw new TypeError('network timeout');
    });
    expect((await verifyUpstreamSession(request, UPSTREAM)).unavailable).toBe(true);

    // Next call reaches core again and succeeds — the outage verdict was not cached.
    const ok = await verifyUpstreamSession(request, UPSTREAM);
    expect(ok.valid).toBe(true);
    expect(ok.unavailable).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('keeps 401/403 from core as a real invalid-session verdict', async () => {
    fetchMock.mockImplementationOnce(async () => new Response('{}', { status: 403 }));
    const result = await verifyUpstreamSession(requestWith('forbidden-token'), UPSTREAM);
    expect(result).toMatchObject({ valid: false, status: 401 });
    expect(result.unavailable).toBeUndefined();
  });

  it('does not reuse a rejected token verdict across upstreams', async () => {
    const request = requestWith('negative-origin-isolation-token');
    fetchMock.mockImplementationOnce(async () => new Response('{}', { status: 401 }));
    expect((await verifyUpstreamSession(request, UPSTREAM)).valid).toBe(false);

    const result = await verifyUpstreamSession(request, 'https://accepted-upstream.example');

    expect(result.valid).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('includes cookies in the context even when a bearer token is present', async () => {
    const token = 'mixed-credentials-isolation-token';
    const first = requestWith(token);
    first.headers.set('Cookie', 'session=first-user');
    await verifyUpstreamSession(first, UPSTREAM);
    fetchMock.mockImplementation(async () => new Response('{}', { status: 401 }));
    const second = requestWith(token);
    second.headers.set('Cookie', 'session=second-user');

    expect((await verifyUpstreamSession(second, UPSTREAM)).valid).toBe(false);
    expect((await verifyUpstreamSession(requestWith(token), UPSTREAM)).valid).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][1].headers.Cookie).toBe('session=second-user');
    expect(fetchMock.mock.calls[2][1].headers.Cookie).toBeUndefined();
  });

  it('isolates cookie-only verdicts by upstream', async () => {
    const request = new Request('https://edge.example/api/workspace/browser-proxy', {
      headers: { Cookie: 'session=cookie-origin-isolation' },
    });
    await verifyUpstreamSession(request, UPSTREAM);
    fetchMock.mockImplementation(async () => new Response('{}', { status: 401 }));

    expect((await verifyUpstreamSession(request, 'https://cookie-upstream.example')).valid).toBe(
      false
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reuses an identical credential context until its TTL expires', async () => {
    const request = requestWith('context-ttl-token');
    request.headers.set('Cookie', 'session=stable-context');
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await verifyUpstreamSession(request, UPSTREAM);
      clock.mockReturnValue(now + 59_999);
      expect((await verifyUpstreamSession(request, UPSTREAM)).valid).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(now + 60_000);
      fetchMock.mockImplementation(async () => new Response('{}', { status: 401 }));
      expect((await verifyUpstreamSession(request, UPSTREAM)).valid).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('bounds the verify cache: the oldest entries are evicted once 5000 tokens are cached', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const first = 'bounded-cache-token-0';
    await verifyUpstreamSession(requestWith(first), UPSTREAM);
    // দ্বিতীয়বার একই টোকেন → cache hit, upstream কল হয় না
    await verifyUpstreamSession(requestWith(first), UPSTREAM);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    for (let i = 1; i <= 5000; i += 1) {
      await verifyUpstreamSession(requestWith(`bounded-cache-token-${i}`), UPSTREAM);
    }
    const callsBefore = fetchMock.mock.calls.length;
    // সীমা পেরোনোর পর প্রথম টোকেন evict হয়েছে → আবার upstream-এ যাচাই হয়
    await verifyUpstreamSession(requestWith(first), UPSTREAM);
    expect(fetchMock.mock.calls.length).toBe(callsBefore + 1);
  });
});

describe('authorizeAdminRequest (shared by admin, control-plane, mcp-tower)', () => {
  it('accepts ADMIN_PASSKEY via X-Admin-Token and rejects a missing token', async () => {
    const ok = await authorizeAdminRequest(
      new Request('https://x.test/', { headers: { 'X-Admin-Token': 'pass-1' } }),
      { ADMIN_PASSKEY: 'pass-1' },
      'https://upstream.test'
    );
    expect(ok).toEqual({ hasToken: true, isAdmin: true, actor: 'admin-key' });
    const none = await authorizeAdminRequest(
      new Request('https://x.test/'),
      {},
      'https://upstream.test'
    );
    expect(none).toEqual({ hasToken: false, isAdmin: false });
  });

  it('does not trust a client-sent admin email header', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('{}', { status: 401 }));
    try {
      const res = await authorizeAdminRequest(
        new Request('https://x.test/', {
          headers: { Authorization: 'Bearer forged', 'X-Admin-Email': 'boss@x.test' },
        }),
        { ADMIN_EMAIL: 'boss@x.test', ADMIN_PASSKEY: 'real' },
        'https://upstream.test'
      );
      expect(res).toEqual({ hasToken: true, isAdmin: false });
    } finally {
      spy.mockRestore();
    }
  });
});

describe('Unified-key & Core URL surface (P5)', () => {
  it('prefers SUPREMEAI_CORE_URL over SUPREMEAI_BACKEND_URL', () => {
    expect(
      resolveUpstreamOrigin({
        SUPREMEAI_CORE_URL: 'https://core.supremeai.bd/',
        SUPREMEAI_BACKEND_URL: 'https://legacy.supremeai.bd/',
      })
    ).toBe('https://core.supremeai.bd');
    expect(resolveUpstreamOrigin({ SUPREMEAI_BACKEND_URL: 'https://legacy.supremeai.bd/' })).toBe(
      'https://legacy.supremeai.bd'
    );
  });

  it('resolves SUPREMEAI_API_KEY and injects it when request carries no caller bearer', async () => {
    expect(resolveUnifiedApiKey({ SUPREMEAI_API_KEY: '  sk-supreme-unified  ' })).toBe(
      'sk-supreme-unified'
    );
    const headers = await mintOrExtractAuthHeaders(
      new Request('https://edge.test/api/chat'),
      'https://core.supremeai.bd',
      { SUPREMEAI_API_KEY: 'sk-supreme-unified' }
    );
    expect(headers.Authorization).toBe('Bearer sk-supreme-unified');
    expect(headers['X-SupremeAI-Key']).toBe('sk-supreme-unified');
  });

  it('answers 503 (never 401) when relayUuidSessionViaEdgeGateway session verifier rejects', async () => {
    const res = await relayUuidSessionViaEdgeGateway(
      new Request('https://edge.test/api/v1/conversations', {
        headers: { Authorization: 'Bearer tok_live' },
      }),
      {},
      {
        verify: async () => {
          throw new Error('upstream timeout');
        },
      }
    );
    expect(res.status).toBe(503);
  });

  it('handles truncated non-JSON MCP responses without throwing uncaught SyntaxError', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response('{truncated-json', { status: 200 });
    });
    try {
      await expect(
        callMcpTowerRpc({ SUPREMEAI_TOWER_URL: 'https://tower.test/mcp' }, 'tools/list')
      ).rejects.toThrow(/Unparseable MCP payload for tools\/list/);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('Android APK & Windows EXE Edge CORS + Origin stripping', () => {
  it('strips Origin and Referer when forwarding to Render upstream so CORSMiddleware never rejects embedded origins', () => {
    const incoming = new Request('https://supremeai-studio.pages.dev/api/v1/auth/login', {
      method: 'POST',
      headers: {
        Origin: 'http://tauri.localhost',
        Referer: 'http://tauri.localhost/',
        'Content-Type': 'application/json',
        Authorization: 'Bearer tok_test',
      },
      body: JSON.stringify({ email: 'user@example.com', password: 'pw' }),
    });
    const forwarded = buildUpstreamForwardHeaders(incoming, new URL(incoming.url));
    expect(forwarded.has('origin')).toBe(false);
    expect(forwarded.has('referer')).toBe(false);
    expect(forwarded.get('authorization')).toBe('Bearer tok_test');
    expect(forwarded.get('x-forwarded-host')).toBe('supremeai-studio.pages.dev');
  });

  it('allows Android WebView, Tauri Desktop, and Capacitor origins while blocking untrusted origins', () => {
    const sameOrigin = 'https://supremeai-studio.pages.dev';
    expect(isAllowedEdgeOrigin('https://appassets.androidplatform.net', sameOrigin)).toBe(true);
    expect(isAllowedEdgeOrigin('http://tauri.localhost', sameOrigin)).toBe(true);
    expect(isAllowedEdgeOrigin('https://tauri.localhost', sameOrigin)).toBe(true);
    expect(isAllowedEdgeOrigin('http://ipc.localhost', sameOrigin)).toBe(true);
    expect(isAllowedEdgeOrigin('https://app.tauri.localhost', sameOrigin)).toBe(true);
    expect(isAllowedEdgeOrigin('capacitor://localhost', sameOrigin)).toBe(true);
    expect(isAllowedEdgeOrigin('https://evil.tauri.localhost.attacker.example', sameOrigin)).toBe(
      false
    );

    const headers = new Headers();
    applyCorsHeaders(headers, 'https://appassets.androidplatform.net', sameOrigin);
    expect(headers.get('Access-Control-Allow-Origin')).toBe(
      'https://appassets.androidplatform.net'
    );
    expect(headers.get('Access-Control-Allow-Headers')).toContain('X-Turnstile-Token');
    expect(headers.get('Access-Control-Allow-Headers')).toContain('X-Admin-Token');
  });
});

describe('callMcpTowerRpc session caching & hibernate auto-reinit (#364)', () => {
  beforeEach(() => {
    clearMcpEdgeSessionCache();
  });

  afterEach(() => {
    clearMcpEdgeSessionCache();
    vi.unstubAllGlobals();
  });

  it('reuses a warm mcp-session-id across calls and auto-reinitializes once on HTTP 404 session death', async () => {
    let initCount = 0;
    let deadFirstSession = false;
    const methodsCalled: Array<{ method: string; sid: string | null }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        const sid = headers.get('mcp-session-id');
        const payload = JSON.parse(String(init?.body || '{}')) as { method: string };
        methodsCalled.push({ method: payload.method, sid });

        if (payload.method === 'initialize') {
          initCount += 1;
          return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), {
            status: 200,
            headers: { 'mcp-session-id': `sess-${initCount}` },
          });
        }

        if (payload.method === 'notifications/initialized') {
          return new Response('', { status: 202 });
        }

        if (deadFirstSession && sid === 'sess-1') {
          return new Response(
            JSON.stringify({
              error: { code: -32001, message: 'Session not found after hibernate' },
            }),
            { status: 404, headers: { 'Content-Type': 'application/json' } }
          );
        }

        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            result: { tools: [{ name: 'system.health' }], sid },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    const env = {
      SUPREMEAI_MCP_TOWER_URL: 'https://tower.example/mcp',
      SUPREMEAI_TOWER_TOKEN: 'tok-edge',
    };

    // Call 1: initializes sess-1 (3 requests: initialize, notifications/initialized, tools/list)
    const first = await callMcpTowerRpc(env, 'tools/list');
    expect(first).toEqual({ tools: [{ name: 'system.health' }], sid: 'sess-1' });
    expect(initCount).toBe(1);

    // Call 2: reuses warm sess-1 directly (only 1 request: tools/list, no second initialize)
    const second = await callMcpTowerRpc(env, 'tools/list');
    expect(second).toEqual({ tools: [{ name: 'system.health' }], sid: 'sess-1' });
    expect(initCount).toBe(1);

    // Call 3: simulate Render hibernate wiping sess-1 -> HTTP 404 triggers automatic re-init -> sess-2 succeeds
    deadFirstSession = true;
    const third = await callMcpTowerRpc(env, 'tools/list');
    expect(third).toEqual({ tools: [{ name: 'system.health' }], sid: 'sess-2' });
    expect(initCount).toBe(2);
    expect(methodsCalled.filter((m) => m.method === 'tools/list').map((m) => m.sid)).toEqual([
      'sess-1',
      'sess-1',
      'sess-1',
      'sess-2',
    ]);
  });
});

describe('safeEdgeFetch pre-request hook', () => {
  it('checks every redirect target and stops before fetching a blocked hop', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://bad.example.test/landing' },
      })
    );
    const beforeRequest = vi.fn(async (target: URL) => {
      if (target.hostname === 'bad.example.test') throw new Error('known threat blocked');
    });

    try {
      await expect(
        safeEdgeFetch('https://start.example.test/', {}, 1000, 5, beforeRequest)
      ).rejects.toThrow('known threat blocked');
      expect(beforeRequest).toHaveBeenNthCalledWith(1, new URL('https://start.example.test/'));
      expect(beforeRequest).toHaveBeenNthCalledWith(2, new URL('https://bad.example.test/landing'));
      expect(fetchSpy).toHaveBeenCalledOnce();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
