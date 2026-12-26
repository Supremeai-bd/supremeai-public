import dns from 'node:dns/promises';
import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import {
  createRateLimiter,
  isHttpsRequest,
  resolveTrustProxyHops,
  safeFetchWithRedirectCheck,
  shouldSendHsts,
} from './httpGuards';
import { createMcpClusterServices } from './mcpClusterServices';

const req = (headers: Record<string, string> = {}, extra: Partial<Request> = {}) =>
  ({
    header: (name: string) => headers[name.toLowerCase()],
    secure: false,
    ip: '1.2.3.4',
    baseUrl: '/api/auth/login',
    path: '/',
    // #620: ডিফল্ট peer = ভেতরের proxy (private) — spoof tests public peer দিয়ে override করে।
    socket: { remoteAddress: '10.7.0.3' },
    ...extra,
  }) as unknown as Request;

const publicPeerReq = (headers: Record<string, string> = {}, extra: Partial<Request> = {}) =>
  req(headers, { ...extra, socket: { remoteAddress: '203.0.113.9' } } as Partial<Request>);

function res() {
  const r = { statusCode: 200, body: null as unknown };
  return Object.assign(r, {
    status(code: number) {
      r.statusCode = code;
      return this;
    },
    json(body: unknown) {
      r.body = body;
      return this;
    },
  }) as unknown as Response & { statusCode: number };
}

describe('shouldSendHsts', () => {
  const withHost = (hostname: string, headers: Record<string, string> = {}, secure = true) =>
    req(headers, { hostname, secure } as Partial<Request>);

  it('sends HSTS on any proven HTTPS request, including non-production previews', () => {
    expect(shouldSendHsts(withHost('studio.zai-ai.site'), false)).toBe(true);
    expect(shouldSendHsts(withHost('studio.zai-ai.site'), true)).toBe(true);
  });

  it('never sends HSTS over plain HTTP, even in production', () => {
    expect(shouldSendHsts(withHost('studio.zai-ai.site', {}, false), true)).toBe(false);
    expect(
      shouldSendHsts(withHost('studio.zai-ai.site', { 'x-forwarded-proto': 'http' }, false), false)
    ).toBe(false);
  });

  it('does not pin loopback hosts in non-production HTTPS dev', () => {
    expect(shouldSendHsts(withHost('localhost'), false)).toBe(false);
    expect(shouldSendHsts(withHost('127.0.0.1'), false)).toBe(false);
    expect(shouldSendHsts(withHost('::1'), false)).toBe(false);
    // production keeps the header regardless of host
    expect(shouldSendHsts(withHost('localhost'), true)).toBe(true);
  });

  it('ignores a spoofed x-forwarded-proto from a public peer', () => {
    const spoofed = req({ 'x-forwarded-proto': 'https' }, {
      hostname: 'studio.zai-ai.site',
      socket: { remoteAddress: '203.0.113.9' },
    } as Partial<Request>);
    expect(shouldSendHsts(spoofed, false)).toBe(false);
  });
});

describe('isHttpsRequest', () => {
  it('detects HTTPS from the TLS socket or Express trust-proxy-validated req.secure', () => {
    expect(isHttpsRequest(req())).toBe(false);
    expect(isHttpsRequest(req({}, { secure: true }))).toBe(true);
    expect(
      isHttpsRequest(
        req({}, { socket: { encrypted: true, remoteAddress: '203.0.113.9' } } as Partial<Request>)
      )
    ).toBe(true);
  });

  it('accepts forwarded headers only from trusted (private/loopback) proxy peers', () => {
    expect(isHttpsRequest(req({ 'x-forwarded-proto': 'https' }))).toBe(true);
    expect(isHttpsRequest(req({ forwarded: 'for=1.1.1.1;proto=https' }))).toBe(true);
    expect(isHttpsRequest(req({ 'x-forwarded-proto': 'http' }))).toBe(false);
    // exact token: substring/odd values গ্রহণযোগ্য নয়
    expect(isHttpsRequest(req({ 'x-forwarded-proto': 'httpsomething' }))).toBe(false);
    // প্রথম token semantics: 'http, https' = প্রথম hop http → false
    expect(isHttpsRequest(req({ 'x-forwarded-proto': 'http, https' }))).toBe(false);
    // প্রথম element-এর বাইরে proto=https → false
    expect(
      isHttpsRequest(req({ forwarded: 'for=1.1.1.1;proto=http, for=2.2.2.2;proto=https' }))
    ).toBe(false);
  });

  it('BLOCKS spoofed header evidence from direct public peers (#620)', () => {
    expect(isHttpsRequest(publicPeerReq({ 'x-forwarded-proto': 'https' }))).toBe(false);
    expect(isHttpsRequest(publicPeerReq({ forwarded: 'for=1.1.1.1;proto=https' }))).toBe(false);
    expect(
      isHttpsRequest(publicPeerReq({ 'x-forwarded-proto': 'https', origin: 'https://studio.test' }))
    ).toBe(false);
  });

  it('never treats Origin/Referer as transport evidence', () => {
    expect(isHttpsRequest(req({ origin: 'https://studio.test' }))).toBe(false);
    expect(isHttpsRequest(req({ referer: 'https://studio.test/settings' }))).toBe(false);
    expect(isHttpsRequest(publicPeerReq({ origin: 'https://studio.test' }))).toBe(false);
  });

  it('trusts loopback and IPv6 ULA peers', () => {
    expect(
      isHttpsRequest(
        req({ 'x-forwarded-proto': 'https' }, {
          socket: { remoteAddress: '127.0.0.1' },
        } as Partial<Request>)
      )
    ).toBe(true);
    expect(
      isHttpsRequest(
        req({ 'x-forwarded-proto': 'https' }, {
          socket: { remoteAddress: '::1' },
        } as Partial<Request>)
      )
    ).toBe(true);
    expect(
      isHttpsRequest(
        req({ 'x-forwarded-proto': 'https' }, {
          socket: { remoteAddress: '::ffff:10.1.2.3' },
        } as Partial<Request>)
      )
    ).toBe(true);
    expect(
      isHttpsRequest(
        req({ 'x-forwarded-proto': 'https' }, {
          socket: { remoteAddress: 'fd00::9' },
        } as Partial<Request>)
      )
    ).toBe(true);
  });
});

// #587 ফাইন্ডিং #4 — trust-proxy হপ-সংখ্যা explicit ও সীমাবদ্ধ; অবৈধ মানে নিরাপদ ডিফল্ট 1।
describe('resolveTrustProxyHops', () => {
  it('defaults to 1 hop and keeps valid integer hops', () => {
    expect(resolveTrustProxyHops(undefined)).toBe(1);
    expect(resolveTrustProxyHops('')).toBe(1);
    expect(resolveTrustProxyHops('  ')).toBe(1);
    expect(resolveTrustProxyHops('0')).toBe(0);
    expect(resolveTrustProxyHops('1')).toBe(1);
    expect(resolveTrustProxyHops('2')).toBe(2);
    expect(resolveTrustProxyHops('5')).toBe(5);
  });

  it('rejects spoof-window values (out of range, non-numeric, fractional) with the safe default', () => {
    expect(resolveTrustProxyHops('6')).toBe(1);
    expect(resolveTrustProxyHops('50')).toBe(1);
    expect(resolveTrustProxyHops('-1')).toBe(1);
    expect(resolveTrustProxyHops('abc')).toBe(1);
    expect(resolveTrustProxyHops('1.5')).toBe(1);
    expect(resolveTrustProxyHops('NaN')).toBe(1);
    expect(resolveTrustProxyHops('Infinity')).toBe(1);
  });
});

describe('createRateLimiter', () => {
  it('allows `max` hits per window per IP and route, then answers 429', () => {
    const limit = createRateLimiter()(60_000, 2);
    const next = vi.fn() as unknown as NextFunction;
    const r = res();
    limit(req(), r, next);
    limit(req(), r, next);
    expect(next).toHaveBeenCalledTimes(2);
    limit(req(), r, next);
    expect(r.statusCode).toBe(429);
    expect(next).toHaveBeenCalledTimes(2);
    // a different IP is not affected
    limit(req({}, { ip: '5.6.7.8' }), res(), next);
    expect(next).toHaveBeenCalledTimes(3);
  });

  it('each limiter owns its own buckets', () => {
    const next = vi.fn() as unknown as NextFunction;
    createRateLimiter()(60_000, 1)(req(), res(), next);
    createRateLimiter()(60_000, 1)(req(), res(), next);
    expect(next).toHaveBeenCalledTimes(2);
  });
});

describe('safeFetchWithRedirectCheck', () => {
  it('refuses private / loopback targets before any request is made', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(safeFetchWithRedirectCheck('http://127.0.0.1/admin')).rejects.toThrow();
    await expect(safeFetchWithRedirectCheck('http://169.254.169.254/latest')).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('runs the pre-request check for each redirect before fetching that hop', async () => {
    vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://phish.example.test/landing' },
      })
    );
    const beforeRequest = vi.fn(async (target: URL) => {
      if (target.hostname === 'phish.example.test') throw new Error('known threat blocked');
    });

    await expect(
      safeFetchWithRedirectCheck('https://start.example.test/', {}, false, 5, beforeRequest)
    ).rejects.toThrow('known threat blocked');
    expect(beforeRequest).toHaveBeenNthCalledWith(1, new URL('https://start.example.test/'));
    expect(beforeRequest).toHaveBeenNthCalledWith(2, new URL('https://phish.example.test/landing'));
    expect(fetchSpy).toHaveBeenCalledOnce();
    fetchSpy.mockRestore();
  });

  it('strips credentials on cross-origin redirects but preserves them within the same origin', async () => {
    vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never);
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://cdn.example.test/collect' },
        })
      )
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const originalHeaders = {
      Authorization: 'Bearer private-session',
      Cookie: 'sid=private-cookie',
      'X-SupremeAI-Key': 'private-key',
      'X-SupremeAI-Webhook-Secret': 'private-webhook-secret',
      'X-Access-Token': 'private-token',
      'X-Custom-Request': 'safe-value',
    };
    await safeFetchWithRedirectCheck('https://app.example.test/start', {
      method: 'GET',
      headers: originalHeaders,
    });

    const firstHeaders = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
    const redirectedHeaders = new Headers(fetchSpy.mock.calls[1]?.[1]?.headers);
    expect(firstHeaders.get('authorization')).toBe('Bearer private-session');
    expect(firstHeaders.get('cookie')).toBe('sid=private-cookie');
    expect(redirectedHeaders.has('authorization')).toBe(false);
    expect(redirectedHeaders.has('cookie')).toBe(false);
    expect(redirectedHeaders.has('x-supremeai-key')).toBe(false);
    expect(redirectedHeaders.has('x-supremeai-webhook-secret')).toBe(false);
    expect(redirectedHeaders.has('x-access-token')).toBe(false);
    expect(redirectedHeaders.get('x-custom-request')).toBe('safe-value');

    fetchSpy.mockReset();
    fetchSpy
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: '/same-origin' } })
      )
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));
    await safeFetchWithRedirectCheck('https://app.example.test/start', {
      method: 'GET',
      headers: originalHeaders,
    });
    const sameOriginHeaders = new Headers(fetchSpy.mock.calls[1]?.[1]?.headers);
    expect(sameOriginHeaders.get('authorization')).toBe('Bearer private-session');
    expect(sameOriginHeaders.get('cookie')).toBe('sid=private-cookie');
    expect(sameOriginHeaders.get('x-supremeai-webhook-secret')).toBe('private-webhook-secret');
  });
});

describe('createMcpClusterServices', () => {
  it('returns a fresh, mutable copy for each server', () => {
    const a = createMcpClusterServices();
    const b = createMcpClusterServices();
    expect(a.length).toBeGreaterThan(0);
    expect(a).not.toBe(b);
    a[0].status = 'unhealthy';
    expect(b[0].status).not.toBe('unhealthy');
    expect(new Set(a.map((s) => s.id)).size).toBe(a.length);
  });
});
