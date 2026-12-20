// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from './browser-proxy';

const BACKEND_ORIGIN = 'https://core.supremeai.example';

function makeAuthedRequest(targetUrl: string, ip: string): Request {
  const qs = encodeURIComponent(targetUrl);
  return new Request(`https://studio.supremeai.example/api/workspace/browser-proxy?url=${qs}`, {
    method: 'GET',
    headers: {
      Authorization: 'Bearer valid-session-token',
      'CF-Connecting-IP': ip,
    },
  });
}

describe('functions/api/workspace/browser-proxy — edge SSRF & timer hardening', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('rejects unauthenticated requests with 401 before any upstream call', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await onRequest({
      request: new Request(
        'https://studio.supremeai.example/api/workspace/browser-proxy?url=https://example.com'
      ),
      env: { SUPREMEAI_BACKEND_URL: BACKEND_ORIGIN },
    });

    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks private network and cloud metadata targets with 403', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (new URL(String(input)).origin === BACKEND_ORIGIN) {
        return new Response(JSON.stringify({ id: 'u1', email: 'u@example.com' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected upstream call to ${String(input)}`);
    }) as unknown as typeof fetch;

    for (const blocked of ['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1:8080/']) {
      const res = await onRequest({
        request: makeAuthedRequest(blocked, '203.0.113.10'),
        env: { SUPREMEAI_BACKEND_URL: BACKEND_ORIGIN },
      });
      expect(res.status).toBe(403);
    }
  });

  it('clears the 14s abort timer when the proxied upstream fetch rejects (502)', async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (new URL(String(input)).origin === BACKEND_ORIGIN) {
        return new Response(JSON.stringify({ id: 'u1', email: 'u@example.com' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error('upstream socket closed');
    }) as unknown as typeof fetch;

    const res = await onRequest({
      request: makeAuthedRequest('https://public-site.example/', '203.0.113.11'),
      env: { SUPREMEAI_BACKEND_URL: BACKEND_ORIGIN },
    });

    expect(res.status).toBe(502);
    expect(vi.getTimerCount()).toBe(0);
  });
});
