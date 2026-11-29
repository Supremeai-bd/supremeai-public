import { afterEach, describe, expect, it, vi } from 'vitest';
import { FINOPS_LIMIT_MAX, adminFinOpsService } from '../../src/services/adminFinOpsService';
import { apiClient } from '../../src/services/apiClient';

describe('adminFinOpsService W7 Edge Gateway client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exposes canonical FinOps bounds and updates settings via /api/admin/finops', async () => {
    expect(FINOPS_LIMIT_MAX.userRpm).toBe(10_000);
    vi.spyOn(apiClient, 'put').mockResolvedValueOnce({
      settings: {
        enforce: true,
        userDailyTokens: 250_000,
        userRpm: 60,
        globalDailyTokens: 10_000_000,
        updatedBy: 'admin@x.com',
        updatedAt: '2026-11-29T00:00:00Z',
      },
    });
    const updated = await adminFinOpsService.update({ enforce: true, userRpm: 60 });
    expect(updated.enforce).toBe(true);
    expect(updated.userRpm).toBe(60);
  });
});
