// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequest, resetHomeRelayRateLimitForTests } from './home-relay';

describe('/api/workspace/home-relay', () => {
  beforeEach(() => {
    resetHomeRelayRateLimitForTests();
  });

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
      fetchMock as unknown as typeof fetch,
    );
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
