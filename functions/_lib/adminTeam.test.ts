import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminTeamService } from '../../src/services/adminTeamService';
import { apiClient } from '../../src/services/apiClient';

describe('adminTeamService W7 Edge Gateway client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('computes summary counts when listing /api/admin/team', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      members: [
        {
          id: '1',
          email: 'owner@x.com',
          name: 'Owner',
          role: 'admin',
          status: 'active',
          isOwner: true,
          isSelf: true,
          createdAt: null,
          lastSignInAt: null,
          provider: 'email',
        },
      ],
    });
    const result = await adminTeamService.list();
    expect(result.summary.total).toBe(1);
    expect(result.summary.admins).toBe(1);
  });
});
