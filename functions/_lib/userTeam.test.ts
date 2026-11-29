import { describe, expect, it, vi } from 'vitest';
import { MAX_SEATS, handleUserTeamRequest } from './userTeam';

const ME = '11111111-1111-4111-8111-111111111111';
const signedIn = async () => ({ valid: true, isGuest: false, user_id: ME, email: 'me@x.com' });

describe('userTeam W3 hard-cut Edge Gateway relay', () => {
  it('preserves MAX_SEATS contract and enforces 401 / 403 / 503 session guards', async () => {
    expect(MAX_SEATS).toBe(10);
    const fetchImpl = vi.fn() as unknown as typeof fetch;

    const guest = await handleUserTeamRequest(
      new Request('https://app.test/api/user/team'),
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
      { verify: async () => ({ valid: true, isGuest: true, user_id: ME }), fetchImpl }
    );
    expect(guest.status).toBe(401);

    const nonUuid = await handleUserTeamRequest(
      new Request('https://app.test/api/user/team'),
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
      { verify: async () => ({ valid: true, isGuest: false, user_id: 'api-key-user' }), fetchImpl }
    );
    expect(nonUuid.status).toBe(403);

    const unavailable = await handleUserTeamRequest(
      new Request('https://app.test/api/user/team'),
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
      {
        verify: async () => ({ valid: false, isGuest: false, unavailable: true, status: 503 }),
        fetchImpl,
      }
    );
    expect(unavailable.status).toBe(503);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when gateway URL is unset and relays team requests when configured', async () => {
    const failClosed = await handleUserTeamRequest(
      new Request('https://app.test/api/user/team/chat'),
      {},
      { verify: signedIn }
    );
    expect(failClosed.status).toBe(503);

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe('https://edge.supremeai.test/api/user/team/chat');
      return Response.json({ teams: [{ ownerId: ME }] });
    }) as unknown as typeof fetch;

    const ok = await handleUserTeamRequest(
      new Request('https://app.test/api/user/team/chat'),
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
      { verify: signedIn, fetchImpl }
    );
    expect(ok.status).toBe(200);
    await expect(ok.json()).resolves.toEqual({ teams: [{ ownerId: ME }] });
  });
});
