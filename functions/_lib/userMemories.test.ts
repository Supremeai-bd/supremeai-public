import { describe, expect, it, vi } from 'vitest';
import { handleUserMemoriesRequest } from './userMemories';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const signedIn = async () => ({ valid: true, isGuest: false, user_id: USER, email: 'u@x.com' });

describe('userMemories W3 hard-cut Edge Gateway relay', () => {
  it('enforces 401 for guests, 503 when session verification is unavailable, and 403 for non-UUID accounts', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    const guest = await handleUserMemoriesRequest(
      new Request('https://studio.test/api/user/memories'),
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
      { fetchImpl, verify: async () => ({ valid: false, isGuest: true }) }
    );
    expect(guest.status).toBe(401);

    const unavailable = await handleUserMemoriesRequest(
      new Request('https://studio.test/api/user/memories'),
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
      { fetchImpl, verify: async () => ({ valid: false, isGuest: false, unavailable: true }) }
    );
    expect(unavailable.status).toBe(503);

    const nonUuid = await handleUserMemoriesRequest(
      new Request('https://studio.test/api/user/memories'),
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
      { fetchImpl, verify: async () => ({ valid: true, isGuest: false, user_id: 'admin' }) }
    );
    expect(nonUuid.status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when SUPREMEAI_EDGE_GATEWAY_URL is unset and relays when configured', async () => {
    const unconfigured = await handleUserMemoriesRequest(
      new Request('https://studio.test/api/user/memories'),
      {},
      { verify: signedIn }
    );
    expect(unconfigured.status).toBe(503);

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe('https://edge.supremeai.test/api/user/memories');
      return Response.json({ memories: [{ id: 'm1', content: 'Lives in Comilla' }] });
    }) as unknown as typeof fetch;

    const ok = await handleUserMemoriesRequest(
      new Request('https://studio.test/api/user/memories'),
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test/' },
      { fetchImpl, verify: signedIn }
    );
    expect(ok.status).toBe(200);
    await expect(ok.json()).resolves.toEqual({
      memories: [{ id: 'm1', content: 'Lives in Comilla' }],
    });
  });
});
