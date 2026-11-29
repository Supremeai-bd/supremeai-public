import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminSessionService } from '../../src/services/adminSessionService';
import { apiClient } from '../../src/services/apiClient';

describe('adminSessionService W7 Edge Gateway client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads active sessions and revokes device sessions via /api/admin/sessions', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      users: [],
      summary: { liveSessions: 2, usersOnline: 1, pendingCleanup: 0 },
    });
    const state = await adminSessionService.getState();
    expect(state.summary.liveSessions).toBe(2);

    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({ revoked: 1 });
    const count = await adminSessionService.revoke('u-1', 's-1');
    expect(count).toBe(1);
  });
});
