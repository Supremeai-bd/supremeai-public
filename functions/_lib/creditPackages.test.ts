import { describe, expect, it, vi } from 'vitest';
import { handleAdminPackagesRoute, handlePublicPackagesRoute } from './creditPackages';

describe('creditPackages W2 hard-cut Edge Gateway relay', () => {
  it('returns null for non-package admin paths and 503 when SUPREMEAI_EDGE_GATEWAY_URL is unset', async () => {
    const audit = { actor: 'owner@x.com' };
    const unmatched = await handleAdminPackagesRoute(
      '/api/admin/other',
      new Request('https://studio.test/api/admin/other'),
      {},
      audit
    );
    expect(unmatched).toBeNull();

    const failClosed = await handleAdminPackagesRoute(
      '/api/admin/packages',
      new Request('https://studio.test/api/admin/packages'),
      {},
      audit
    );
    expect(failClosed?.status).toBe(503);

    const publicFailClosed = await handlePublicPackagesRoute(
      new Request('https://studio.test/api/packages'),
      {}
    );
    expect(publicFailClosed.status).toBe(503);
  });

  it('relays public and admin package routes to SUPREMEAI_EDGE_GATEWAY_URL', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
      Response.json({ relayed: String(input) }, { status: 200 })
    ) as unknown as typeof fetch;
    const env = { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test/' };

    const pub = await handlePublicPackagesRoute(
      new Request('https://studio.test/api/packages'),
      env,
      fetchImpl
    );
    expect(pub.status).toBe(200);
    await expect(pub.json()).resolves.toEqual({
      relayed: 'https://edge.supremeai.test/api/packages',
    });

    const adm = await handleAdminPackagesRoute(
      '/api/admin/packages',
      new Request('https://studio.test/api/admin/packages', { method: 'POST', body: '{}' }),
      env,
      { actor: 'owner@x.com' },
      fetchImpl
    );
    expect(adm?.status).toBe(200);
    await expect(adm?.json()).resolves.toEqual({
      relayed: 'https://edge.supremeai.test/api/admin/packages',
    });
  });
});
