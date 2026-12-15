// @vitest-environment node
// W4 (Issue #582): `functions/api/workspace/home-relay.test.ts` থেকে git-moved —
// implementation এখন `src/api/routes/workspaceHomeRelay.ts`-এ (one-liner Edge)।
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequest, resetHomeRelayRateLimitForTests } from './routes/workspaceHomeRelay';

describe('/api/workspace/home-relay', () => {
  beforeEach(() => {
    resetHomeRelayRateLimitForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** verifyUpstreamSession আসল `/api/v1/auth/me` ডাকে — global fetch মক, Supabase কল আলাদা fetchImpl। */
  const stubSessionUser = (token: string): void => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/v1/auth/me')) {
          return Response.json({
            email: 'relay@example.com',
            role: 'user',
            user_id: '11111111-2222-3333-4444-555555555555',
          });
        }
        throw new Error(`Unexpected global fetch: ${url} (token ${token})`);
      })
    );
  };

  it('handles OPTIONS preflight', async () => {
    const res = await onRequest({
      env: {},
      request: new Request('https://example.test/api/workspace/home-relay', { method: 'OPTIONS' }),
    });
    expect(res.status).toBe(204);
  });

  it('fails closed with 503 when Supabase service role key is missing', async () => {
    const res = await onRequest({
      env: {},
      request: new Request('https://example.test/api/workspace/home-relay', { method: 'GET' }),
    });
    expect(res.status).toBe(503);
  });

  it('rejects unauthenticated requests with 401 when configured', async () => {
    const res = await onRequest({
      env: { SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key' },
      request: new Request('https://example.test/api/workspace/home-relay', { method: 'GET' }),
    });
    expect(res.status).toBe(401);
  });

  it('relays to SUPREMEAI_EDGE_GATEWAY_URL when configured', async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true }, { status: 200 }));
    const res = await onRequest(
      {
        env: { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.example.test' },
        request: new Request('https://example.test/api/workspace/home-relay?action=status', {
          method: 'GET',
          headers: { Authorization: 'Bearer valid-session-token' },
        }),
      },
      fetchMock as unknown as typeof fetch
    );
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('status action maps online relay nodes from Supabase', async () => {
    stubSessionUser('status-user-token');
    const sbFetch = vi.fn(async () =>
      Response.json([
        {
          node_id: 'node-1',
          device_name: 'Desk PC',
          os: 'windows',
          last_heartbeat_at: '2026-12-04T10:00:00.000Z',
        },
      ])
    );
    const res = await onRequest(
      {
        env: { SUPABASE_SERVICE_ROLE_KEY: 'svc-role-key' },
        request: new Request('https://example.test/api/workspace/home-relay?action=status', {
          headers: { Authorization: 'Bearer status-user-token' },
        }),
      },
      sbFetch as unknown as typeof fetch
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { online: boolean; nodes: Array<{ nodeId: string }> };
    expect(body.online).toBe(true);
    expect(body.nodes[0]?.nodeId).toBe('node-1');
    expect(body.nodes[0]?.deviceName).toBe('Desk PC');
  });

  it('worker_poll claims a pending job and survives Supabase json failures', async () => {
    stubSessionUser('poll-user-token');
    const jobRow = {
      id: '22222222-3333-4444-5555-666666666666',
      target_url: 'https://example.com/page',
      method: 'GET',
      cookie_header: null,
      content_type: null,
      request_body: null,
    };
    let poll = 0;
    const sbFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('on_conflict')) {
        // upsert heartbeat ঠাতা ব্যর্থ হলেও poll চলতে থাকে (catch path)।
        throw new Error('heartbeat upsert failed');
      }
      if (url.includes('order=created_at.asc')) {
        poll += 1;
        if (poll === 1) {
          // claim response json ব্যর্থ → catch path → job null।
          return {
            ok: true,
            json: () => Promise.reject(new Error('claim json corrupt')),
          } as Response;
        }
        return Response.json([]);
      }
      if ((init?.method || 'GET') === 'PATCH') {
        return Response.json([jobRow]);
      }
      return Response.json([]);
    });
    const res = await onRequest(
      {
        env: { SUPABASE_SERVICE_ROLE_KEY: 'svc-role-key' },
        request: new Request('https://example.test/api/workspace/home-relay', {
          method: 'POST',
          headers: { Authorization: 'Bearer poll-user-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'worker_poll', nodeId: 'exe-1', deviceName: 'Desk' }),
        }),
      },
      sbFetch as unknown as typeof fetch
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; job: unknown };
    expect(body.ok).toBe(true);
    expect(body.job).toBeNull();

    // দ্বিতীয় poll: pending list json ব্যর্থ → catch path → job null।
    poll = 0;
    const sbFetch2 = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('on_conflict')) return new Response(null, { status: 201 });
      if (url.includes('order=created_at.asc')) {
        return {
          ok: true,
          json: () => Promise.reject(new Error('pending json corrupt')),
        } as Response;
      }
      return Response.json([]);
    });
    const res2 = await onRequest(
      {
        env: { SUPABASE_SERVICE_ROLE_KEY: 'svc-role-key' },
        request: new Request('https://example.test/api/workspace/home-relay', {
          method: 'POST',
          headers: { Authorization: 'Bearer poll-user-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'worker_poll', nodeId: 'exe-1' }),
        }),
      },
      sbFetch2 as unknown as typeof fetch
    );
    expect(res2.status).toBe(200);
    expect(((await res2.json()) as { job: unknown }).job).toBeNull();
  });

  it('worker_complete rejects malformed job ids with 400', async () => {
    stubSessionUser('complete-user-token');
    const res = await onRequest(
      {
        env: { SUPABASE_SERVICE_ROLE_KEY: 'svc-role-key' },
        request: new Request('https://example.test/api/workspace/home-relay', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer complete-user-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action: 'worker_complete', jobId: 'not-a-uuid', nodeId: 'exe-1' }),
        }),
      },
      vi.fn() as unknown as typeof fetch
    );
    expect(res.status).toBe(400);
  });

  it('blocks a feed-listed Home-IP URL before creating a relay job', async () => {
    stubSessionUser('threat-relay-user-token');
    const sbFetch = vi.fn();
    const res = await onRequest(
      {
        env: { SUPABASE_SERVICE_ROLE_KEY: 'svc-role-key' },
        request: new Request('https://example.test/api/workspace/home-relay', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer threat-relay-user-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            action: 'enqueue_and_wait',
            url: 'https://phish.example.test/login',
          }),
        }),
      },
      sbFetch as unknown as typeof fetch,
      async () => true
    );
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ code: 'known_threat_url' });
    expect(sbFetch).not.toHaveBeenCalled();
  });

  it('enqueue_and_wait: nodes json reject → catch-arrow → 503 home_node_offline', async () => {
    stubSessionUser('enq-user-token');
    const sbFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('home_ip_relay_nodes')) {
        return {
          ok: true,
          json: () => Promise.reject(new Error('nodes json corrupt')),
        } as Response;
      }
      return Response.json([]);
    });
    const res = await onRequest(
      {
        env: { SUPABASE_SERVICE_ROLE_KEY: 'svc-role-key' },
        request: new Request('https://example.test/api/workspace/home-relay', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer enq-user-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action: 'enqueue_and_wait', url: 'https://example.com/page' }),
        }),
      },
      sbFetch as unknown as typeof fetch
    );
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({ code: 'home_node_offline' });
  });

  it('enqueue_and_wait: insert json reject → catch-arrow → 502 could-not-enqueue', async () => {
    stubSessionUser('enq2-user-token');
    const sbFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('home_ip_relay_nodes')) {
        return Response.json([{ node_id: 'node-1' }]);
      }
      if (url.includes('home_ip_relay_jobs') && (init?.method || 'GET') === 'POST') {
        return {
          ok: true,
          json: () => Promise.reject(new Error('insert json corrupt')),
        } as Response;
      }
      return Response.json([]);
    });
    const res = await onRequest(
      {
        env: { SUPABASE_SERVICE_ROLE_KEY: 'svc-role-key' },
        request: new Request('https://example.test/api/workspace/home-relay', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer enq2-user-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action: 'enqueue_and_wait', url: 'https://example.com/page' }),
        }),
      },
      sbFetch as unknown as typeof fetch
    );
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({
      error: 'Could not enqueue Home-IP relay request.',
    });
  });

  it('worker_complete surfaces 502 when Supabase PATCH fails', async () => {
    stubSessionUser('complete-user-token');
    const sbFetch = vi.fn(async () => new Response('db write failed', { status: 500 }));
    const res = await onRequest(
      {
        env: { SUPABASE_SERVICE_ROLE_KEY: 'svc-role-key' },
        request: new Request('https://example.test/api/workspace/home-relay', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer complete-user-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            action: 'worker_complete',
            nodeId: 'node-1',
            jobId: '22222222-3333-4444-5555-666666666666',
            ok: true,
            status: 200,
          }),
        }),
      },
      sbFetch as unknown as typeof fetch
    );
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({
      error: 'Failed to persist Home-IP relay job completion.',
    });
  });

  it('enqueue_and_wait rejects unsupported HTTP methods with 400', async () => {
    stubSessionUser('method-user-token');
    const sbFetch = vi.fn(async () => Response.json([{ node_id: 'node-1' }]));
    const res = await onRequest(
      {
        env: { SUPABASE_SERVICE_ROLE_KEY: 'svc-role-key' },
        request: new Request('https://example.test/api/workspace/home-relay', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer method-user-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            action: 'enqueue_and_wait',
            url: 'https://example.com/page',
            method: 'TRACE',
          }),
        }),
      },
      sbFetch as unknown as typeof fetch
    );
    expect(res.status).toBe(400);
  });
});
