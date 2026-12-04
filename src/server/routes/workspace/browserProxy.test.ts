// @vitest-environment node
// বাংলা মন্তব্য: #589/#1555 ফাইন্ডিং #12 ও #633 req #3 — workspace browser-proxy route-এর রিগ্রেশন টেস্ট।
// রিয়েল resolveAndCheckProxyTarget / isRestrictedProxyTarget ব্যবহার হয়; শুধু dns.lookup ও fetch মক।
import dns from 'node:dns/promises';
import type { Express, Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerWorkspaceBrowserProxyRoutes } from './browserProxy';

type RouteHandler = (req: Request, res: Response) => Promise<void>;

const PORT = 3777;
const PUBLIC_DNS = [{ address: '93.184.216.34', family: 4 }];

let proxyHandler: RouteHandler;
const fetchMock = vi.fn();
let lookupSpy: ReturnType<typeof vi.spyOn>;

const createResponse = () => {
  const json = vi.fn();
  const status = vi.fn();
  const res = { json, status };
  status.mockReturnValue(res);
  return res as unknown as Response & {
    json: ReturnType<typeof vi.fn>;
    status: ReturnType<typeof vi.fn>;
  };
};

const invokeProxy = async (
  body: Record<string, unknown>,
  opts: { method?: string; query?: Record<string, string>; headers?: Record<string, string> } = {}
) => {
  const headerMap = new Map(
    Object.entries(opts.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])
  );
  const res = createResponse();
  const req = {
    method: opts.method ?? 'POST',
    body,
    query: opts.query ?? {},
    headers: opts.headers ?? {},
    protocol: 'http',
    header: (name: string) => headerMap.get(name.toLowerCase()) ?? '',
  } as unknown as Request;
  await proxyHandler(req, res);
  return res;
};

beforeEach(() => {
  fetchMock.mockReset();
  lookupSpy = vi.spyOn(dns, 'lookup').mockResolvedValue(PUBLIC_DNS as never);
  const app = {
    all: (_path: string, handler: RouteHandler) => {
      proxyHandler = handler;
    },
  } as unknown as Express;
  registerWorkspaceBrowserProxyRoutes(app, {
    PORT,
    safeFetchWithRedirectCheck: fetchMock,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('POST/GET /api/workspace/browser-proxy — real SSRF guard & header contract', () => {
  it('rejects methods other than GET/POST with 405', async () => {
    const res = await invokeProxy({}, { method: 'PUT' });
    expect(res.status).toHaveBeenCalledWith(405);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects missing or malformed URL with 400', async () => {
    const missing = await invokeProxy({}, { method: 'GET', query: {} });
    expect(missing.status).toHaveBeenCalledWith(400);

    const malformed = await invokeProxy({ url: 'http://[invalid' });
    expect(malformed.status).toHaveBeenCalledWith(400);
    expect(fetchMock).not.toHaveBeenCalled();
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
      expect(res.status).toHaveBeenCalledWith(403);
    }
    expect(lookupSpy).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks DNS-rebinding hostnames resolving to private IPs and DNS failures with 403', async () => {
    lookupSpy.mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }] as never);
    const rebound = await invokeProxy({ url: 'https://rebind.example.test/x' });
    expect(rebound.status).toHaveBeenCalledWith(403);

    lookupSpy.mockResolvedValueOnce([{ address: '169.254.169.254', family: 4 }] as never);
    const meta = await invokeProxy({ url: 'https://meta.example.test/x' });
    expect(meta.status).toHaveBeenCalledWith(403);

    lookupSpy.mockRejectedValueOnce(new Error('ENOTFOUND'));
    const failed = await invokeProxy({ url: 'https://nxdomain.example.test/x' });
    expect(failed.status).toHaveBeenCalledWith(403);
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
      expect(res.status).toHaveBeenCalledWith(403);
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
    const payload = res.json.mock.calls[0][0] as Record<string, unknown>;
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
    const payload = res.json.mock.calls[0][0] as Record<string, unknown>;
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
    const payload = res.json.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.title).toBe('Proxy Page');
    expect(Array.isArray(payload.extractedLinks)).toBe(true);
    expect(String(payload.html)).toContain('postMessage');
  });

  it('renders plain-text responses with textPreview and viewer html', async () => {
    fetchMock.mockResolvedValue(
      new Response('plain-text-body', { status: 200, headers: { 'content-type': 'text/plain' } })
    );
    const res = await invokeProxy({ url: 'https://files.example.test/robots.txt' });
    const payload = res.json.mock.calls[0][0] as Record<string, unknown>;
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
      expect(res.status).toHaveBeenCalledWith(403);
    }
  });

  it('returns 502 and clears the 14s abort timer when upstream fetch rejects', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fetchMock.mockRejectedValue(new Error('dns-fail'));

    const res = await invokeProxy({ url: 'https://down.example.test/' });

    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.stringContaining('Could not load'),
        url: 'https://down.example.test/',
      })
    );
    expect(vi.getTimerCount()).toBe(0);
  });
});
