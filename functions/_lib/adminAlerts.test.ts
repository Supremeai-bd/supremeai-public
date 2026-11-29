import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminAlertService } from '../../src/services/adminAlertService';
import { apiClient } from '../../src/services/apiClient';

describe('adminAlertService W7 Edge Gateway client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes channels and events from /api/admin/alerts', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      channels: [{ id: 'c1', kind: 'webhook', label: 'Ops Hook' }],
      events: [],
    });
    const state = await adminAlertService.getState();
    expect(state.channels).toHaveLength(1);
    expect(state.events).toEqual([]);
  });
});
