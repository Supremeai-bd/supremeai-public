import { describe, expect, it, vi } from 'vitest';
import { relayUuidSessionViaEdgeGateway } from '../../../_lib/edgeHelpers';
import { onRequest as memoriesOnRequest } from './[[path]]';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('AI Memory W3/W7 Edge Gateway relay', () => {
  it('enforces 401 on Pages route without auth and relays UUID sessions via relayUuidSessionViaEdgeGateway', async () => {
    const unauth = await memoriesOnRequest({
      request: new Request('https://studio.test/api/user/memories'),
      env: {},
    });
    expect(unauth.status).toBe(401);

    const nonUuid = await relayUuidSessionViaEdgeGateway(
      new Request('https://studio.test/api/user/memories'),
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
      { verify: async () => ({ valid: true, isGuest: false, user_id: 'local-admin' }) }
    );
    expect(nonUuid.status).toBe(403);

    const fetchImpl = vi.fn(async () =>
      Response.json({ memories: [{ id: 'm1', content: 'Comilla' }] })
    ) as unknown as typeof fetch;
    const ok = await relayUuidSessionViaEdgeGateway(
      new Request('https://studio.test/api/user/memories'),
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
      {
        fetchImpl,
        verify: async () => ({ valid: true, isGuest: false, user_id: USER, email: 'u@x.com' }),
      }
    );
    expect(ok.status).toBe(200);
  });
});
