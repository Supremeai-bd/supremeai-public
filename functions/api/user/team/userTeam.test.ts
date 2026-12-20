import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../../../src/services/apiClient';
import { teamService } from '../../../../src/services/teamService';
import { onRequest as teamOnRequest } from './[[path]]';

describe('User Team W3/W7 Edge Gateway relay & teamService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects unauthenticated Pages calls and normalizes teamService roster responses', async () => {
    const unauth = await teamOnRequest({
      request: new Request('https://app.test/api/user/team'),
      env: {},
    });
    expect(unauth.status).toBe(401);

    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      members: [{ id: 'u1', name: 'Owner', email: 'me@x.com', role: 'Owner' }],
      maxSeats: 10,
      tier: 'Pro',
    });
    const roster = await teamService.fetchTeam();
    expect(roster.maxSeats).toBe(10);
    expect(roster.members).toHaveLength(1);
  });
});
