// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { onRequest as adminOnRequest } from './[[path]]';

describe('Admin Connections & Customers W7 Edge Gateway relay', () => {
  it('relays /api/admin/connections to supremeai-core-edge when authorized', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe('https://edge.supremeai.test/api/admin/connections');
      return Response.json({ supabase: { connected: true }, vault: { connected: true } });
    }) as unknown as typeof fetch;

    const res = await adminOnRequest(
      {
        env: {
          ADMIN_KEY: 'adm-secret',
          SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test/',
        },
        request: new Request('https://studio.test/api/admin/connections', {
          headers: { 'X-Admin-Token': 'adm-secret' },
        }),
      },
      fetchImpl
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      supabase: { connected: true },
      vault: { connected: true },
    });
  });
});
