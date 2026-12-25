// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from './[[path]]';

const CORE = 'https://core.supremeai.test';
const BEAR_TOKEN = 'tok_signed_in_user';

function context(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  const env: Record<string, string> = {
    SUPREMEAI_BACKEND_URL: CORE,
    BROWSER_LIVE_WS_URL: 'wss://browser.supremeai.test/live',
    SUPREMEAI_MASTER_KEY: 'test-live-signing-secret-which-is-long-enough',
    BROWSER_LIVE_ALLOWED_ORIGINS: 'https://studio.supremeai.test',
  };
  return { request: new Request(url, { ...init, headers }), env } as never;
}

function stubFetch(
  impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> | Response
) {
  const spy = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(impl(input, init))
  );
  vi.stubGlobal('fetch', spy as unknown as typeof fetch);
  return spy;
}

const isBackendCall = (call: unknown[]) => new URL(String(call[0])).origin === CORE;

afterEach(() => vi.unstubAllGlobals());

describe('workspace browser-live Pages function', () => {
  it('serves the route (not the generic proxy) for /api/workspace/browser-live/sessions', async () => {
    const fetchSpy = stubFetch(async (_input, _init) =>
      Response.json(
        { sessions: [{ session_id: 'session-1', label: 'Work', url: 'https://example.test' }] },
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const res = await onRequest(
      context('https://studio.supremeai.test/api/workspace/browser-live/sessions', {
        headers: { Authorization: `Bearer ${BEAR_TOKEN}` },
      })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sessions: Array<{ session_id: string; label: string }> };
    expect(body.sessions).toEqual([
      { session_id: 'session-1', label: 'Work', url: 'https://example.test' },
    ]);
    const backendCalls = fetchSpy.mock.calls.filter(isBackendCall);
    expect(backendCalls).toHaveLength(1);
    expect(String(backendCalls[0][0])).toBe(`${CORE}/api/browser/automation/sessions`);
  });

  it('rejects missing and guest bearers before contacting the backend (401)', async () => {
    const fetchSpy = stubFetch(async () => new Response('{}', { status: 200 }));
    for (const headers of [undefined, { Authorization: 'Bearer tok_guest_abc' }]) {
      const res = await onRequest(
        context('https://studio.supremeai.test/api/workspace/browser-live/sessions', { headers })
      );
      expect(res.status).toBe(401);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('maps an unreachable backend to 502 instead of a bare 404', async () => {
    stubFetch(async () => {
      throw new Error('upstream unreachable');
    });
    const res = await onRequest(
      context('https://studio.supremeai.test/api/workspace/browser-live/sessions', {
        headers: { Authorization: `Bearer ${BEAR_TOKEN}` },
      })
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/backend is temporarily unavailable/i);
  });

  it('forwards POST session creation to the backend with the caller bearer', async () => {
    const fetchSpy = stubFetch(async (input, init) => {
      const url = String(input);
      // Threat-feed refresh calls (urlhaus/openphish/phishtank) are advisory
      // and must not gate this test; treat them as empty threat lists.
      if (new URL(url).origin !== CORE) {
        return new Response('host\n', { status: 200, headers: { 'Content-Type': 'text/plain' } });
      }
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe(`Bearer ${BEAR_TOKEN}`);
      expect(init?.method).toBe('POST');
      return Response.json(
        { session_id: 'session-2', label: 'Work', url: 'https://example.test' },
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    });
    const res = await onRequest(
      context('https://studio.supremeai.test/api/workspace/browser-live/sessions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${BEAR_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'Work', saved_url: 'https://example.test/docs' }),
      })
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { session: { session_id: string } };
    expect(body.session.session_id).toBe('session-2');
    expect(fetchSpy.mock.calls.filter(isBackendCall)).toHaveLength(1);
  });
});
