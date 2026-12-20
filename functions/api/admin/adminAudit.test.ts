// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { onRequest as adminOnRequest } from './[[path]]';

describe('Admin Audit W7 Edge Gateway relay', () => {
  it('blocks unauthenticated audit reads and relays authorized /api/admin/audit queries', async () => {
    const denied = await adminOnRequest({
      env: { ADMIN_PASSKEY: 'adm-key' },
      request: new Request('https://studio.test/api/admin/audit'),
    });
    expect(denied.status).toBe(401);

    const fetchImpl = vi.fn(async () =>
      Response.json({ entries: [{ id: 'a1', action: 'POST /api/admin/team/invite' }] })
    ) as unknown as typeof fetch;
    const allowed = await adminOnRequest(
      {
        env: {
          ADMIN_PASSKEY: 'adm-key',
          SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test',
        },
        request: new Request('https://studio.test/api/admin/audit', {
          headers: { 'X-Admin-Token': 'adm-key' },
        }),
      },
      fetchImpl
    );
    expect(allowed.status).toBe(200);
    await expect(allowed.json()).resolves.toMatchObject({
      entries: [{ id: 'a1' }],
    });
  });
});
