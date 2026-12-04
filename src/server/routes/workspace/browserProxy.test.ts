// @vitest-environment node
// বাংলা মন্তব্য: #589/#1555 ফাইন্ডিং #12 — workspace browser-proxy route-এর রিগ্রেশন ব্যাটারি।
// SSRF গার্ড (resolveAndCheckProxyTarget) মক; বাকি সব আসল কোড + আসল Response অবজেক্ট।
import type { Express, Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ssrf = vi.hoisted(() => ({
  resolveAndCheckProxyTarget: vi.fn(),
  isRestrictedProxyTarget: vi.fn(),
}));
vi.mock('../../../shared/serverSecurity', () => ({
  resolveAndCheckProxyTarget: ssrf.resolveAndCheckProxyTarget,
  isRestrictedProxyTarget: ssrf.isRestrictedProxyTarget,
}));

import { registerWorkspaceBrowserProxyRoutes } from './browserProxy';

type Handler = (req: Request, res: Response) => Promise<void> | void;

let handler: Handler;
const fetchMock = vi.fn();
const PORT = 3777;

const response = () => {
  const res: Record<string, unknown> = { json: vi.fn() };
  res.status = vi.fn().mockReturnValue(res);
  return res as unknown as Response;
};

const makeApp = () => {
  const handlers: Record<string, Handler> = {};
  const app = Object.fromEntries(
    ['get', 'post', 'all', 'put'].map((method) => [
      method,
      (_paths: unknown, ...callbacks: Handler[]) => {
        handlers[method] = callbacks.at(-1)!;
      },
    ])
  ) as unknown as Express;
  return { app, handlers };
};

const jsonRes = (body: unknown, status = 200, contentType = 'application/json') =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': contentType },
  });

const postProxy = (body: Record<string, unknown>, extraReq: Record<string, unknown> = {}) => {
  const res = response();
  const req = {
    method: 'POST',
    body,
    query: {},
    header: vi.fn(() => ''),
    headers: {},
    protocol: 'http',
  } as unknown as Request;
  Object.assign(req, extraReq);
  return { promise: handler(req, res), res };
};

beforeEach(() => {
  ssrf.resolveAndCheckProxyTarget.mockReset().mockResolvedValue({ restricted: false });
  ssrf.isRestrictedProxyTarget.mockReset().mockReturnValue({ restricted: false });
  fetchMock.mockReset();
  const { app, handlers } = makeApp();
  registerWorkspaceBrowserProxyRoutes(app, { PORT, safeFetchWithRedirectCheck: fetchMock });
  handler = handlers.all;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('POST/GET /api/workspace/browser-proxy — SSRF-hardened contract', () => {
  it('অনুমোদিত-বহির্ভূত মেথড (PUT) → 405', async () => {
    const res = response();
    await handler({ method: 'PUT' } as unknown as Request, res);
    expect(res.status).toHaveBeenCalledWith(405);
  });

  it('url ছাড়া → 400', async () => {
    const res = response();
    await handler({ method: 'GET', query: {} } as unknown as Request, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('সীমাবদ্ধ/প্রাইভেট টার্গেট → 403 (fetch কখনো কল হয় না)', async () => {
    ssrf.resolveAndCheckProxyTarget.mockResolvedValue({ restricted: true, reason: 'private address' });
    const { res } = postProxy({ url: 'http://internal.example.test/loopback' });
    await new Promise((r) => setImmediate(r));
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringContaining('private address') }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('লোকাল রিলেটিভ URL → 127.0.0.1:PORT এ resolve; isLocalRelative=true', async () => {
    fetchMock.mockResolvedValue(jsonRes({ ok: true }));
    const { res } = postProxy({ url: '/api/health' });
    await new Promise((r) => setImmediate(r));
    const [target, init, isLocal] = fetchMock.mock.calls[0];
    expect(String(target)).toBe(`http://127.0.0.1:${PORT}/api/health`);
    expect(isLocal).toBe(true);
    const payload = (res.json as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<string, unknown>;
    expect(payload.statusCode).toBe(200);
    expect(payload.url).toBe('/api/health');
    expect(payload.rawSource).toContain('"ok": true');
  });

  it('RPC মোড → method POST + rpc হেডার-কনট্র্যাক্ট; set-cookie হেডার লিক হয় না', async () => {
    const upstream = new Response('{}', {
      status: 200,
      headers: { 'content-type': 'application/json', 'set-cookie': 'track=1', 'content-encoding': 'gzip' },
    });
    fetchMock.mockResolvedValue(upstream);
    const { res } = postProxy({ url: 'https://api.example.test/v1/x', mode: 'rpc', method: 'post' });
    await new Promise((r) => setImmediate(r));
    const [, init] = fetchMock.mock.calls[0];
    expect((init as RequestInit).method).toBe('POST');
    const payload = (res.json as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<string, unknown>;
    expect(payload).toEqual(
      expect.objectContaining({ ok: true, status: 200, finalUrl: 'https://api.example.test/v1/x', body: '{}' })
    );
    const headers = payload.headers as Record<string, string>;
    expect(headers['set-cookie']).toBeUndefined();
    expect(headers['content-encoding']).toBeUndefined();
  });

  it('কাস্টম হেডার থেকে host/cookie ব্লক; body.cookie (vault) শুধু একটি Cookie সেট করে', async () => {
    fetchMock.mockResolvedValue(jsonRes({ ok: true }));
    const { promise } = postProxy({
      url: 'https://target.example.test/',
      headers: { Cookie: 'stolen=1', Host: 'blocked.example', 'X-Custom': 'keep-me' },
      cookie: 'vault-session=abc',
    });
    await new Promise((r) => setImmediate(r));
    await promise;
    const [, init] = fetchMock.mock.calls[0];
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers.Cookie).toBe('vault-session=abc');
    expect(headers.Host).toBeUndefined();
    expect(headers['X-Custom']).toBe('keep-me');
  });

  it('HTML রেসপন্স → processProxiedHtml: title + extractedLinks + প্রসেসড html', async () => {
    fetchMock.mockResolvedValue(
      new Response('<html><head><title>Proxy Page</title></head><body><a href="/next">n</a></body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })
    );
    const { res } = postProxy({ url: 'https://docs.example.test/a' });
    await new Promise((r) => setImmediate(r));
    const payload = (res.json as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<string, unknown>;
    expect(payload.title).toBe('Proxy Page');
    expect(Array.isArray(payload.extractedLinks)).toBe(true);
    expect(String(payload.html)).toContain('postMessage');
  });

  it('টেক্সট কনটেন্ট → textPreview + text-viewer html', async () => {
    fetchMock.mockResolvedValue(new Response('plain-text-body', { status: 200, headers: { 'content-type': 'text/plain' } }));
    const { res } = postProxy({ url: 'https://files.example.test/robots.txt' });
    await new Promise((r) => setImmediate(r));
    const payload = (res.json as ReturnType<typeof vi.fn>).mock.calls[0][0] as Record<string, unknown>;
    expect(payload.textPreview).toBe('plain-text-body');
    expect(payload.statusCode).toBe(200);
    expect(String(payload.html)).toContain('plain-text-body');
  });

  it('fetch ব্যর্থ → সৎ 502 + বার্তা', async () => {
    // বাংলা মন্তব্য: শুধু setTimeout ফেক (অ্যাবোর্ট টাইমার পরিষ্কার প্রমাণের জন্য); setImmediate রিয়েল থাকবে।
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    fetchMock.mockRejectedValue(new Error('dns-fail'));
    const { res } = postProxy({ url: 'https://down.example.test/' });
    await new Promise((r) => setImmediate(r));
    vi.useRealTimers();
    expect(res.status).toHaveBeenCalledWith(502);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.stringContaining('Could not load'), url: 'https://down.example.test/' })
    );
  });

  it('রিডাইরেক্ট-পরবর্তী টার্গেট সীমাবদ্ধ হলে → 403 (post-redirect guard)', async () => {
    fetchMock.mockImplementation(async () => {
      const r = jsonRes({ ok: true });
      Object.defineProperty(r, 'url', { value: 'http://internal.example.test/redirected' });
      return r;
    });
    ssrf.isRestrictedProxyTarget.mockReturnValue({ restricted: true, reason: 'redirected into private net' });
    const { res } = postProxy({ url: 'https://open.example.test/' });
    await new Promise((r) => setImmediate(r));
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringContaining('private net') }));
  });
});
