import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminBackupService } from '../../src/services/adminBackupService';
import { apiClient } from '../../src/services/apiClient';

describe('adminBackupService W7 Edge Gateway client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps /api/admin/backups state with safe defaults', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      health: 'ok',
      retentionDays: 30,
      backups: [{ id: 10, sizeBytes: 4096, createdAt: '2026-11-29T00:00:00Z' }],
    });
    const state = await adminBackupService.getState();
    expect(state.health).toBe('ok');
    expect(state.retentionDays).toBe(30);
    expect(state.backups).toHaveLength(1);
  });
});
