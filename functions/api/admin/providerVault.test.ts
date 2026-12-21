// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { onRequest as adminOnRequest } from './[[path]]';

describe('Provider Vault W4/W7 Edge Gateway relay', () => {
  it('relays /api/admin/provider-keys exclusively through supremeai-core-edge without exposing local Infisical credentials', async () => {
    const failClosed = await adminOnRequest({
      env: { ADMIN_PASSKEY: 'vault-pass' },
      request: new Request('https://studio.test/api/admin/provider-keys', {
        headers: { 'X-Admin-Token': 'vault-pass' },
      }),
    });
    expect(failClosed.status).toBe(503);

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe('https://edge.supremeai.test/api/admin/provider-keys');
      return Response.json({
        vault: { engine: 'Infisical', connected: true },
        providers: [{ id: 'gemini', status: 'healthy' }],
      });
    }) as unknown as typeof fetch;

    const relayed = await adminOnRequest(
      {
        env: {
          ADMIN_PASSKEY: 'vault-pass',
          SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test',
        },
        request: new Request('https://studio.test/api/admin/provider-keys', {
          headers: { 'X-Admin-Token': 'vault-pass' },
        }),
      },
      fetchImpl
    );
    expect(relayed.status).toBe(200);
    await expect(relayed.json()).resolves.toMatchObject({
      vault: { engine: 'Infisical', connected: true },
    });
  });
});
