// @vitest-environment node
// বাংলা মন্তব্য: #589/#1555 ফাইন্ডিং #12 ও #633 req #3 — workspace browser-proxy route-এর
// রিগ্রেশন টেস্ট (W2 port: পুরনো `src/server/routes/workspace/browserProxy.test.ts` থেকে —
// Express handler mock-এর বদলে শেয়ার্ড Hono route + Node deps, assertion হুবহু অক্ষত)।
// রিয়েল resolveAndCheckProxyTarget / isRestrictedProxyTarget ব্যবহার হয়; শুধু dns.lookup ও fetch মক।
import dns from 'node:dns/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBrowserProxyRoutes,
  mintSignedAssetToken,
  verifySignedAssetToken,
} from './routes/browserProxy';
import {
  createNodeBrowserProxyDeps,
  type SafeFetchWithRedirectCheck,
} from '../server/workspaceNodeDeps';

const PORT = 3777;
const BASE = `http://127.0.0.1:${PORT}/api/workspace/browser-proxy`;
const PUBLIC_DNS = [{ address: '93.184.216.34', family: 4 }];

const fetchMock = vi.fn();
let lookupSpy: ReturnType<typeof vi.spyOn>;

// W3.5: production install সবসময় guard পাঠায় — pass-through দিয়ে adapter
// পাথটা প্রতিটি টেস্টেই চলে।
const passThroughGuard = (_req: unknown, _res: unknown, next: (err?: unknown) => void): void =>
  next();

const invokeProxy = async (
  body: Record<string, unknown>,
  opts: {
    method?: string;
    query?: Record<string, string>;
    headers?: Record<string, string>;
    isKnownThreatUrl?: (url: URL) => Promise<boolean>;
    safeFetchWithRedirectCheck?: SafeFetchWithRedirectCheck;
  } = {}
) => {
  const method = opts.method ?? 'POST';
  const url = new URL(BASE);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  const init: RequestInit = { method, headers };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const app = createBrowserProxyRoutes({
    ...createNodeBrowserProxyDeps({
      PORT,
      safeFetchWithRedirectCheck: opts.safeFetchWithRedirectCheck ?? fetchMock,
      requireAuthMiddleware: passThroughGuard,
    }),
    isKnownThreatUrl: opts.isKnownThreatUrl ?? (async () => false),
  });
  return app.request(url, init);
};

function createThreatRedirectFetcher() {
  return vi.fn<SafeFetchWithRedirectCheck>(
    async (_url, _init, _isLocalRelative, _maxRedirects, beforeRequest) => {
      await beforeRequest?.(new URL('https://bad.example.test/landing'));
      return new Response('should not fetch', { status: 200 });
    }
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  lookupSpy = vi.spyOn(dns, 'lookup').mockResolvedValue(PUBLIC_DNS as never);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('POST/GET /api/workspace/browser-proxy — real SSRF guard & header contract', () => {
  it('rejects methods other than GET/POST with 405', async () => {
    const res = await invokeProxy({}, { method: 'PUT' });
    expect(res.status).toBe(405);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects missing or malformed URL with 400', async () => {
    const missing = await invokeProxy({}, { method: 'GET', query: {} });
    expect(missing.status).toBe(400);

    const malformed = await invokeProxy({ url: 'http://[invalid' });
    expect(malformed.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks a feed-listed target before making an upstream request', async () => {
    const res = await invokeProxy(
      { url: 'https://bad.example.test/login' },
      { isKnownThreatUrl: async () => true }
    );
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ code: 'known_threat_url' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('supports a check-only request without fetching the target page', async () => {
    const res = await invokeProxy({ url: 'https://safe.example.test/', mode: 'check' });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      url: 'https://safe.example.test/',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks threat-feed membership on every Node proxy redirect before fetching it', async () => {
    const threatChecker = vi.fn(async (target: URL) => target.hostname === 'bad.example.test');
    const safeFetchWithRedirectCheck = createThreatRedirectFetcher();

    const res = await invokeProxy(
      { url: 'https://start.example.test/' },
      { isKnownThreatUrl: threatChecker, safeFetchWithRedirectCheck }
    );

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ code: 'known_threat_url' });
    expect(safeFetchWithRedirectCheck).toHaveBeenCalledOnce();
    expect(threatChecker).toHaveBeenCalledWith(new URL('https://bad.example.test/landing'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks external redirects out of a local-relative proxy path', async () => {
    const threatChecker = vi.fn(async (target: URL) => target.hostname === 'bad.example.test');
    const safeFetchWithRedirectCheck = createThreatRedirectFetcher();

    const res = await invokeProxy(
      { url: '/api/health' },
      { isKnownThreatUrl: threatChecker, safeFetchWithRedirectCheck }
    );

    expect(safeFetchWithRedirectCheck).toHaveBeenCalledOnce();
    expect(safeFetchWithRedirectCheck.mock.calls[0]?.[2]).toBe(true);
    expect(safeFetchWithRedirectCheck.mock.calls[0]?.[4]).toBeTypeOf('function');
    expect(threatChecker).toHaveBeenCalledWith(new URL('https://bad.example.test/landing'));
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ code: 'known_threat_url' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks every Edge proxy redirect before fetching the next target', async () => {
    const threatChecker = vi.fn(async (target: URL) => target.hostname === 'bad.example.test');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://bad.example.test/landing' },
      })
    );
    const app = createBrowserProxyRoutes({
      authenticate: async () => null,
      isKnownThreatUrl: threatChecker,
    });

    const res = await app.request(BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://start.example.test/' }),
    });

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ code: 'known_threat_url' });
    expect(threatChecker).toHaveBeenCalledWith(new URL('https://bad.example.test/landing'));
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it('blocks loopback, private, IPv6, and cloud-metadata targets using the real SSRF guard', async () => {
    const restrictedTargets = [
      'http://127.0.0.1:8080/internal',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/secret',
      'http://10.0.0.5/admin',
      'http://localhost:3000/',
      'http://metadata.google.internal/computeMetadata/v1/',
    ];
    for (const url of restrictedTargets) {
      const res = await invokeProxy({ url });
      expect(res.status).toBe(403);
    }
    expect(lookupSpy).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks DNS-rebinding hostnames resolving to private IPs and DNS failures with 403', async () => {
    lookupSpy.mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }] as never);
    const rebound = await invokeProxy({ url: 'https://rebind.example.test/x' });
    expect(rebound.status).toBe(403);

    lookupSpy.mockResolvedValueOnce([{ address: '169.254.169.254', family: 4 }] as never);
    const meta = await invokeProxy({ url: 'https://meta.example.test/x' });
    expect(meta.status).toBe(403);

    lookupSpy.mockRejectedValueOnce(new Error('ENOTFOUND'));
    const failed = await invokeProxy({ url: 'https://nxdomain.example.test/x' });
    expect(failed.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks privileged local-relative API routes with 403', async () => {
    for (const route of [
      '/api/admin/users',
      '/api/auth/me',
      '/api/workspace/terminal',
      '/metrics',
    ]) {
      const res = await invokeProxy({ url: route });
      expect(res.status).toBe(403);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('resolves allowed local-relative paths to 127.0.0.1:PORT with isLocalRelative=true', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    const res = await invokeProxy({ url: '/api/health' });
    const [target, , isLocal] = fetchMock.mock.calls[0];
    expect(String(target)).toBe(`http://127.0.0.1:${PORT}/api/health`);
    expect(isLocal).toBe(true);
    const payload = (await res.json()) as Record<string, unknown>;
    expect(payload.statusCode).toBe(200);
    expect(payload.url).toBe('/api/health');
    expect(payload.rawSource).toContain('"ok": true');
  });

  it('RPC mode forwards method, strips hop-by-hop/set-cookie headers, and returns captured cookies separately', async () => {
    fetchMock.mockResolvedValue(
      new Response('{"pong":1}', {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'set-cookie': 'sid=abc; Path=/; HttpOnly',
          'content-encoding': 'gzip',
          'content-length': '10',
          'transfer-encoding': 'chunked',
        },
      })
    );
    const res = await invokeProxy({
      url: 'https://api.example.test/v1/ping',
      mode: 'rpc',
      method: 'post',
    });
    const [, init] = fetchMock.mock.calls[0];
    expect((init as RequestInit).method).toBe('POST');
    const payload = (await res.json()) as Record<string, unknown>;
    expect(payload).toEqual(
      expect.objectContaining({
        ok: true,
        status: 200,
        finalUrl: 'https://api.example.test/v1/ping',
        body: '{"pong":1}',
      })
    );
    const headers = payload.headers as Record<string, string>;
    expect(headers['set-cookie']).toBeUndefined();
    expect(headers['content-encoding']).toBeUndefined();
    expect(headers['content-length']).toBeUndefined();
    expect(headers['transfer-encoding']).toBeUndefined();
    expect(payload.capturedCookieHeader).toBe('sid=abc');
  });

  it('strips restricted custom headers and applies vault cookie from body or x-vault-cookie', async () => {
    fetchMock.mockResolvedValue(
      new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    );
    await invokeProxy({
      url: 'https://target.example.test/',
      headers: {
        Cookie: 'injected=1',
        Host: 'spoofed.example',
        Origin: 'https://evil.example',
        Referer: 'https://evil.example/p',
        'Content-Length': '999',
        'X-Custom': 'keep-me',
      },
      cookie: 'vault-session=body-tok',
    });
    const headers1 = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(headers1.Cookie).toBe('vault-session=body-tok');
    expect(headers1.Host).toBeUndefined();
    expect(headers1['Content-Length']).toBeUndefined();
    expect(headers1.Origin).toBe('https://target.example.test');
    expect(headers1.Referer).toBe('https://target.example.test/');
    expect(headers1['X-Custom']).toBe('keep-me');

    fetchMock.mockResolvedValueOnce(
      new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    );
    await invokeProxy(
      { url: 'https://target.example.test/' },
      { headers: { 'x-vault-cookie': 'vault-session=hdr-tok' } }
    );
    const headers2 = (fetchMock.mock.calls[1][1] as RequestInit).headers as Record<string, string>;
    expect(headers2.Cookie).toBe('vault-session=hdr-tok');
  });

  it('processes HTML responses through processProxiedHtml with postMessage bridge', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        '<html><head><title>Proxy Page</title></head><body><a href="/next">next</a></body></html>',
        { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
      )
    );
    const res = await invokeProxy({ url: 'https://docs.example.test/a' });
    const payload = (await res.json()) as Record<string, unknown>;
    expect(payload.title).toBe('Proxy Page');
    expect(Array.isArray(payload.extractedLinks)).toBe(true);
    expect(String(payload.html)).toContain('postMessage');
  });

  it('renders plain-text responses with textPreview and viewer html', async () => {
    fetchMock.mockResolvedValue(
      new Response('plain-text-body', { status: 200, headers: { 'content-type': 'text/plain' } })
    );
    const res = await invokeProxy({ url: 'https://files.example.test/robots.txt' });
    const payload = (await res.json()) as Record<string, unknown>;
    expect(payload.statusCode).toBe(200);
    expect(payload.textPreview).toBe('plain-text-body');
    expect(String(payload.html)).toContain('plain-text-body');
  });

  it('blocks post-redirect targets pointing to private/metadata addresses using the real guard', async () => {
    for (const redirectedUrl of [
      'http://127.0.0.1:9000/admin',
      'http://169.254.169.254/latest/meta-data/',
    ]) {
      const upstream = new Response('{}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
      Object.defineProperty(upstream, 'url', { value: redirectedUrl });
      fetchMock.mockResolvedValueOnce(upstream);

      const res = await invokeProxy({ url: 'https://open.example.test/' });
      expect(res.status).toBe(403);
    }
  });

  it('returns 502 and clears the 14s abort timer when upstream fetch rejects', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fetchMock.mockRejectedValue(new Error('dns-fail'));

    const res = await invokeProxy({ url: 'https://down.example.test/' });

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual(
      expect.objectContaining({
        error: expect.stringContaining('Could not load'),
        url: 'https://down.example.test/',
      })
    );
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('W3.5 auth-fix — injected workspace guard (mount L161 bypasses Express L522)', () => {
  it('guard denial short-circuits the proxy with 401 before SSRF/fetch', async () => {
    const denyingGuard = (
      _req: unknown,
      res: { status: (code: number) => { json: (body: unknown) => void } },
      _next: (err?: unknown) => void
    ): void => {
      res.status(401).json({ error: 'Authentication is required.' });
    };
    const app = createBrowserProxyRoutes(
      createNodeBrowserProxyDeps({
        PORT,
        safeFetchWithRedirectCheck: fetchMock,
        requireAuthMiddleware: denyingGuard,
      })
    );
    const res = await app.request(`${BASE}?url=${encodeURIComponent('https://example.com/')}`, {
      method: 'GET',
    });
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({ error: 'Authentication is required.' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(lookupSpy).not.toHaveBeenCalled();
  });
});

describe('asset mode (root-cause fix: CORP-blocked subresources broke most sites)', () => {
  it('rejects asset requests without an auth token (401, no upstream fetch)', async () => {
    const res = await invokeProxy(
      {},
      { method: 'GET', query: { mode: 'asset', url: 'https://cdn.example.com/a.css' } }
    );
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects POST with mode=asset (assets are GET-only)', async () => {
    const res = await invokeProxy(
      { url: 'https://cdn.example.com/a.js', mode: 'asset' },
      { method: 'POST', query: { at: 'test-user-session' } }
    );
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('serves assets with permissive CORS/CORP and drops upstream CSP/CORP', async () => {
    fetchMock.mockResolvedValue(
      new Response('body-bytes', {
        status: 200,
        headers: {
          'Content-Type': 'application/javascript',
          'Cross-Origin-Resource-Policy': 'same-origin',
          'Content-Security-Policy': "default-src 'none'",
          'Set-Cookie': 'tracker=1',
        },
      })
    );
    const res = await invokeProxy(
      {},
      {
        method: 'GET',
        query: { mode: 'asset', url: 'https://cdn.example.com/app.js', at: 'test-user-session' },
      }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');
    expect(res.headers.get('Content-Security-Policy')).toBeNull();
    expect(res.headers.get('Set-Cookie')).toBeNull();
    expect(await res.text()).toBe('body-bytes');
  });

  it('rewrites url()/@import inside proxied CSS to asset proxy URLs', async () => {
    fetchMock.mockResolvedValue(
      new Response(`@import 'base.css'; .x{background:url('/img/bg.png')}`, {
        status: 200,
        headers: { 'Content-Type': 'text/css' },
      })
    );
    const res = await invokeProxy(
      {},
      {
        method: 'GET',
        query: { mode: 'asset', url: 'https://site.example/css/main.css', at: 'test-user-session' },
      }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/css');
    const css = await res.text();
    expect(css).toContain(
      `/api/workspace/browser-proxy?mode=asset&url=${encodeURIComponent('https://site.example/css/base.css')}&at=test-user-session`
    );
    expect(css).toContain(encodeURIComponent('https://site.example/img/bg.png'));
  });

  it('still applies the SSRF guard to asset targets', async () => {
    const res = await invokeProxy(
      {},
      {
        method: 'GET',
        query: {
          mode: 'asset',
          url: 'http://169.254.169.254/latest/meta-data/',
          at: 'test-user-session',
        },
      }
    );
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('#1841 mode=sse (EventSource shim ইন্ধন — streaming passthrough)', () => {
  it('streams upstream SSE body with event-stream headers (no buffering)', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: hello\n\n'));
        controller.enqueue(new TextEncoder().encode('event: ping\ndata: 2\n\n'));
        controller.close();
      },
    });
    fetchMock.mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
      })
    );
    const res = await invokeProxy({ url: 'https://up.example/feed', method: 'GET', mode: 'sse' });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/event-stream');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    await expect(res.text()).resolves.toBe('data: hello\n\nevent: ping\ndata: 2\n\n');
    // বাংলা: upstream fetch GET ছিল এবং Accept সঠিকভাবে event-stream সেট হয়েছে
    const call = fetchMock.mock.calls[0] as unknown[];
    const init = call[1] as { headers: Record<string, string>; method: string };
    expect(init.method).toBe('GET');
    expect(init.headers.Accept).toBe('text/event-stream');
  });

  it('upstream failure → honest JSON envelope (fail-closed, no fake stream)', async () => {
    fetchMock.mockResolvedValue(
      new Response('forbidden by upstream', {
        status: 403,
        headers: { 'Content-Type': 'text/plain' },
      })
    );
    const res = await invokeProxy({ url: 'https://up.example/feed', mode: 'sse' });
    expect(res.status).toBe(403);
    const payload = (await res.json()) as { error: string; status: number; url: string };
    expect(payload.error).toBe('SSE upstream failed (403)');
    expect(payload.status).toBe(403);
    expect(payload.url).toBe('https://up.example/feed');
  });

  it('keeps the SSRF guard in front of sse mode (private network denied)', async () => {
    lookupSpy.mockResolvedValue([{ address: '127.0.0.1', family: 4 }] as never);
    const res = await invokeProxy({ url: 'http://169.254.169.254/latest/meta-data', mode: 'sse' });
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('browserProxy security hardening regressions', () => {
  it('blocks active-document MIME types in asset mode with 415 + nosniff + sandbox CSP', async () => {
    for (const mime of ['text/html; charset=utf-8', 'image/svg+xml', 'application/xhtml+xml']) {
      fetchMock.mockResolvedValueOnce(
        new Response('<html><script>alert(1)</script></html>', {
          status: 200,
          headers: { 'Content-Type': mime },
        })
      );
      const app = createBrowserProxyRoutes(
        createNodeBrowserProxyDeps({
          PORT,
          safeFetchWithRedirectCheck: fetchMock as unknown as SafeFetchWithRedirectCheck,
        })
      );
      const res = await app.request(
        `${BASE}?mode=asset&url=${encodeURIComponent('https://site.example/evil')}`
      );
      expect(res.status).toBe(415);
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Content-Security-Policy')).toContain('sandbox');
    }
  });

  it('sets X-Content-Type-Options: nosniff on allowed asset responses', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('console.log(1);', {
        status: 200,
        headers: { 'Content-Type': 'application/javascript' },
      })
    );
    const app = createBrowserProxyRoutes(
      createNodeBrowserProxyDeps({
        PORT,
        safeFetchWithRedirectCheck: fetchMock as unknown as SafeFetchWithRedirectCheck,
      })
    );
    const res = await app.request(
      `${BASE}?mode=asset&url=${encodeURIComponent('https://site.example/app.js')}`
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('rejects unsupported HTTP methods with 400 and strips blocked auth/forwarding headers', async () => {
    const app = createBrowserProxyRoutes(
      createNodeBrowserProxyDeps({
        PORT,
        safeFetchWithRedirectCheck: fetchMock as unknown as SafeFetchWithRedirectCheck,
      })
    );
    const badMethod = await app.request(BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://site.example/', method: 'TRACE' }),
    });
    expect(badMethod.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(
      new Response('{"ok":true}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const rpcRes = await app.request(BASE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'https://site.example/api',
        method: 'GET',
        mode: 'rpc',
        headers: {
          Authorization: 'Bearer spoofed',
          'Proxy-Authorization': 'Basic evil',
          'X-Forwarded-For': '127.0.0.1',
          'CF-Connecting-IP': '10.0.0.1',
          'X-Custom-Safe': 'ok',
        },
      }),
    });
    expect(rpcRes.status).toBe(200);
    const sentHeaders = (fetchMock.mock.calls[0]?.[1] as { headers: Record<string, string> })
      .headers;
    expect(sentHeaders.Authorization).toBeUndefined();
    expect(sentHeaders['Proxy-Authorization']).toBeUndefined();
    expect(sentHeaders['X-Forwarded-For']).toBeUndefined();
    expect(sentHeaders['CF-Connecting-IP']).toBeUndefined();
    expect(sentHeaders['X-Custom-Safe']).toBe('ok');
  });

  it('mints short-lived pat1. asset tokens instead of embedding raw bearer tokens in HTML', async () => {
    const rawBearer = 'super-secret-bearer-token-value';
    fetchMock.mockResolvedValueOnce(
      new Response('<html><body><img src="/logo.png"></body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })
    );
    const app = createBrowserProxyRoutes(
      createNodeBrowserProxyDeps({
        PORT,
        safeFetchWithRedirectCheck: fetchMock as unknown as SafeFetchWithRedirectCheck,
      })
    );
    const res = await app.request(`${BASE}?url=${encodeURIComponent('https://site.example/')}`, {
      headers: { Authorization: `Bearer ${rawBearer}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { html: string };
    expect(body.html).not.toContain(rawBearer);
    expect(body.html).toContain('&at=pat1.');

    const tampered = await app.request(
      `${BASE}?mode=asset&url=${encodeURIComponent('https://site.example/logo.png')}&at=pat1.9999999999.bad`
    );
    expect(tampered.status).toBe(401);

    const token = await mintSignedAssetToken('unit-secret', 1_000_000);
    expect(await verifySignedAssetToken('unit-secret', token, 1_000_000)).toBe(true);
    expect(await verifySignedAssetToken('wrong-secret', token, 1_000_000)).toBe(false);
    expect(await verifySignedAssetToken('unit-secret', token, 1_000_000 + 20 * 60_000)).toBe(false);
  });

  it('fails with 502 when upstream body exceeds the bounded 5MB cap', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('ok', {
        status: 200,
        headers: {
          'Content-Type': 'text/plain',
          'Content-Length': String(6 * 1024 * 1024),
        },
      })
    );
    const app = createBrowserProxyRoutes(
      createNodeBrowserProxyDeps({
        PORT,
        safeFetchWithRedirectCheck: fetchMock as unknown as SafeFetchWithRedirectCheck,
      })
    );
    const res = await app.request(`${BASE}?url=${encodeURIComponent('https://site.example/big')}`);
    expect(res.status).toBe(502);
    const payload = (await res.json()) as { error: string };
    expect(payload.error).toContain('5MB limit');
  });
});
