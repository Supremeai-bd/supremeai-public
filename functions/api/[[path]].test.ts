// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from './[[path]]';
import { FALLBACK_UPSTREAM_ORIGIN } from '../_lib/edgeHelpers';

const STUDIO_ORIGIN = 'https://studio.supremeai.example';
const PRIMARY_ORIGIN = 'https://core.supremeai.example';
const GATEWAY_ORIGIN = 'https://gateway.supremeai.example';

function makeContext(
  pathAndQuery: string,
  init: RequestInit = {},
  env: Record<string, string | undefined> = { SUPREMEAI_BACKEND_URL: PRIMARY_ORIGIN }
) {
  return {
    request: new Request(`${STUDIO_ORIGIN}${pathAndQuery}`, init),
    env,
  };
}

describe('functions/api/[[path]] — same-origin reverse proxy (#589 #11)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('answers OPTIONS preflight with 204, max-age, and normalized CORS headers', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await onRequest(
      makeContext('/api/v1/models', {
        method: 'OPTIONS',
        headers: { Origin: STUDIO_ORIGIN },
      })
    );

    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-max-age')).toBe('86400');
    expect(res.headers.get('access-control-allow-origin')).toBe(STUDIO_ORIGIN);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not reflect arbitrary untrusted origins on preflight', async () => {
    const res = await onRequest(
      makeContext('/api/v1/models', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.untrusted.example' },
      })
    );

    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).not.toBe(
      'https://evil.untrusted.example'
    );
  });

  it('forwards GET requests with query string and strips hop-by-hop response headers', async () => {
    const seen: Array<{ url: string; method?: string }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), method: init?.method });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
          'Content-Length': '999',
          Connection: 'keep-alive',
          'Keep-Alive': 'timeout=5',
          'X-Upstream-Trace': 'trace-123',
        },
      });
    }) as unknown as typeof fetch;

    const res = await onRequest(makeContext('/api/v1/models?tier=pro'));

    expect(res.status).toBe(200);
    expect(seen).toEqual([{ url: `${PRIMARY_ORIGIN}/api/v1/models?tier=pro`, method: 'GET' }]);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get('x-upstream-trace')).toBe('trace-123');
    expect(res.headers.get('content-encoding')).toBeNull();
    expect(res.headers.get('content-length')).toBeNull();
    expect(res.headers.get('connection')).toBeNull();
    expect(res.headers.get('keep-alive')).toBeNull();
  });

  it('preserves unbuffered SSE headers for text/event-stream responses', async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response('data: {"delta":"hi"}\n\n', {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        })
    ) as unknown as typeof fetch;

    const res = await onRequest(
      makeContext('/api/v1/stream/chat', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer user-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prompt: 'hello' }),
      })
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    expect(await res.text()).toContain('data: {"delta":"hi"}');
  });

  it('mints a guest token before anonymous POST /api/v1/stream/chat and forwards set-cookie', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({ url, headers });
      if (url.endsWith('/api/v1/auth/guest')) {
        return new Response(JSON.stringify({ access_token: 'guest-jwt-42' }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Set-Cookie': 'supremeai_guest_session=abc; Path=/; HttpOnly',
          },
        });
      }
      return new Response(JSON.stringify({ answer: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const res = await onRequest(
      makeContext('/api/v1/stream/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.7',
        },
        body: JSON.stringify({ prompt: 'hi' }),
      })
    );

    expect(res.status).toBe(200);
    expect(calls.map((c) => c.url)).toEqual([
      `${PRIMARY_ORIGIN}/api/v1/auth/guest`,
      `${PRIMARY_ORIGIN}/api/v1/stream/chat`,
    ]);
    expect(calls[0].headers.get('x-forwarded-for')).toBe('198.51.100.7');
    expect(calls[1].headers.get('authorization')).toBe('Bearer guest-jwt-42');
    expect(calls[1].headers.get('x-supremeai-key')).toBe('guest-jwt-42');
    expect(res.headers.get('set-cookie')).toContain('supremeai_guest_session=abc');
  });

  it('skips guest minting when supremeai_guest_session cookie is already present', async () => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response('ok', { status: 200 });
    }) as unknown as typeof fetch;

    const res = await onRequest(
      makeContext('/api/v1/stream/chat', {
        method: 'POST',
        headers: { Cookie: 'supremeai_guest_session=existing' },
        body: JSON.stringify({ prompt: 'hi' }),
      })
    );

    expect(res.status).toBe(200);
    expect(urls).toEqual([`${PRIMARY_ORIGIN}/api/v1/stream/chat`]);
  });

  it('fails over from edge gateway to core origin when X-Edge-Gateway-Unmatched: 1 is returned', async () => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (new URL(url).origin === GATEWAY_ORIGIN) {
        return new Response('unmatched', {
          status: 404,
          headers: { 'X-Edge-Gateway-Unmatched': '1' },
        });
      }
      return new Response(JSON.stringify({ source: 'core' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const res = await onRequest(
      makeContext(
        '/api/v1/projects',
        { method: 'GET' },
        {
          SUPREMEAI_EDGE_GATEWAY_URL: GATEWAY_ORIGIN,
          SUPREMEAI_BACKEND_URL: PRIMARY_ORIGIN,
        }
      )
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ source: 'core' });
    expect(urls).toEqual([
      `${GATEWAY_ORIGIN}/api/v1/projects`,
      `${PRIMARY_ORIGIN}/api/v1/projects`,
    ]);
  });

  // বাংলা মন্তব্য (#1472): fallback টি অবশ্যই লাইভ-হোস্টে থাকবে — আগের মানটি Render-এ suspended
  // ছিল, অথচ mock-fetch টেস্ট সবুজ থাকত। এই pin স্টেল-হোস্ট আবার ঢুকলে লাল হবে।
  it('FALLBACK_UPSTREAM_ORIGIN is the live host, never the suspended primary-node (#1472)', () => {
    expect(FALLBACK_UPSTREAM_ORIGIN).toBe('https://supremeai-api-green.onrender.com');
    expect(FALLBACK_UPSTREAM_ORIGIN).not.toBe('https://supremeai-primary-node-5xso.onrender.com');
  });

  it('fails over to FALLBACK_UPSTREAM_ORIGIN on 503 and core-route 404 responses', async () => {
    for (const primaryStatus of [503, 404]) {
      const urls: string[] = [];
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        urls.push(url);
        if (new URL(url).origin === PRIMARY_ORIGIN) {
          return new Response('down', { status: primaryStatus });
        }
        return new Response(JSON.stringify({ live: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as unknown as typeof fetch;

      const res = await onRequest(makeContext('/api/v1/status'));
      expect(res.status).toBe(200);
      expect(urls).toEqual([
        `${PRIMARY_ORIGIN}/api/v1/status`,
        `${FALLBACK_UPSTREAM_ORIGIN}/api/v1/status`,
      ]);
    }
  });

  // বাংলা মন্তব্য (#1175 P1): browser-live route-এ stale upstream 404 এলে core
  // fallback-এ যেতে হবে (isCoreRoute404 list) — নীরব 404 pass-through নয়।
  it('fails over on core-route 404 for browser-live paths (#1175)', async () => {
    const urls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (new URL(url).origin === PRIMARY_ORIGIN) {
        return new Response('down', { status: 404 });
      }
      return new Response(JSON.stringify({ live: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const res = await onRequest(makeContext('/api/workspace/browser-live/sessions'));
    expect(res.status).toBe(200);
    expect(urls).toEqual([
      `${PRIMARY_ORIGIN}/api/workspace/browser-live/sessions`,
      `${FALLBACK_UPSTREAM_ORIGIN}/api/workspace/browser-live/sessions`,
    ]);
  });

  it('converts persistent HTML Cloudflare challenges into JSON 503 with CF_EDGE_CHALLENGE', async () => {
    globalThis.fetch = vi.fn(
      async () =>
        new Response('<html>Just a moment...</html>', {
          status: 403,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'cf-mitigated': 'challenge',
          },
        })
    ) as unknown as typeof fetch;

    const res = await onRequest(
      makeContext('/api/v1/models', {
        headers: { Origin: STUDIO_ORIGIN },
      })
    );

    expect(res.status).toBe(503);
    expect(res.headers.get('x-supremeai-edge-challenge')).toBe('1');
    expect(res.headers.get('access-control-allow-origin')).toBe(STUDIO_ORIGIN);
    const body = (await res.json()) as { code: string; retryDirectUpstream: boolean };
    expect(body.code).toBe('CF_EDGE_CHALLENGE');
    expect(body.retryDirectUpstream).toBe(true);
  });

  it('rewrites Location headers to same-origin for primary, core, and fallback upstreams only', async () => {
    // Primary upstream redirect -> same-origin relative path
    globalThis.fetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: `${PRIMARY_ORIGIN}/api/v1/oauth/done?ok=1` },
        })
    ) as unknown as typeof fetch;
    const primaryRes = await onRequest(makeContext('/api/v1/oauth/start'));
    expect(primaryRes.status).toBe(302);
    expect(primaryRes.headers.get('location')).toBe('/api/v1/oauth/done?ok=1');

    // Edge gateway unmatched -> core origin redirect must ALSO be stripped to same-origin
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (new URL(String(input)).origin === GATEWAY_ORIGIN) {
        return new Response('unmatched', {
          status: 404,
          headers: { 'X-Edge-Gateway-Unmatched': '1' },
        });
      }
      return new Response(null, {
        status: 302,
        headers: { Location: `${PRIMARY_ORIGIN}/api/v1/session` },
      });
    }) as unknown as typeof fetch;
    const coreFallbackRes = await onRequest(
      makeContext(
        '/api/v1/login-redirect',
        { method: 'GET' },
        {
          SUPREMEAI_EDGE_GATEWAY_URL: GATEWAY_ORIGIN,
          SUPREMEAI_BACKEND_URL: PRIMARY_ORIGIN,
        }
      )
    );
    expect(coreFallbackRes.headers.get('location')).toBe('/api/v1/session');

    // Lookalike host with upstream prefix must NOT be rewritten
    globalThis.fetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: `${PRIMARY_ORIGIN}.evil.example/steal` },
        })
    ) as unknown as typeof fetch;
    const lookalikeRes = await onRequest(makeContext('/api/v1/external'));
    expect(lookalikeRes.headers.get('location')).toBe(`${PRIMARY_ORIGIN}.evil.example/steal`);

    // External OAuth redirects remain untouched
    globalThis.fetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'https://accounts.google.com/o/oauth2/v2/auth' },
        })
    ) as unknown as typeof fetch;
    const extRes = await onRequest(makeContext('/api/v1/oauth/google'));
    expect(extRes.headers.get('location')).toBe('https://accounts.google.com/o/oauth2/v2/auth');
  });

  it('returns clean JSON 502 with CORS headers when upstream fetch throws', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;

    const res = await onRequest(
      makeContext('/api/v1/health', {
        headers: { Origin: STUDIO_ORIGIN },
      })
    );

    expect(res.status).toBe(502);
    expect(res.headers.get('access-control-allow-origin')).toBe(STUDIO_ORIGIN);
    const body = (await res.json()) as { error: string; detail: string };
    expect(body.detail).toBe('ECONNREFUSED');
  });

  it('fails over to SUPREMEAI_BACKUP_CORE_URL when primary returns 502', async () => {
    const BACKUP_ORIGIN = 'https://supremeai-api-ulw0.onrender.com';
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (new URL(url).origin === BACKUP_ORIGIN) {
        return new Response(JSON.stringify({ ok: true, via: 'backup' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Bad Gateway', { status: 502 });
    }) as unknown as typeof fetch;

    const res = await onRequest(
      makeContext(
        '/api/v1/health',
        { method: 'GET' },
        {
          SUPREMEAI_BACKEND_URL: PRIMARY_ORIGIN,
          SUPREMEAI_BACKUP_CORE_URL: BACKUP_ORIGIN,
        }
      )
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; via: string };
    expect(body).toEqual({ ok: true, via: 'backup' });
    expect(calls.some((u) => new URL(u).origin === BACKUP_ORIGIN)).toBe(true);
  });
});
