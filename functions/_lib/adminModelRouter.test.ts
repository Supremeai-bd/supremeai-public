import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../src/services/apiClient';
import { modelRouterService } from '../../src/services/modelRouterService';

describe('modelRouterService W7 Edge Gateway client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches and clears model router overrides via /api/admin/model-router', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      override: null,
      fallbackChain: ['gemini', 'openrouter'],
      providers: [{ id: 'gemini', status: 'healthy', latencyMs: 120, models: ['supreme-core'] }],
    });
    const state = await modelRouterService.getState();
    expect(state.fallbackChain).toEqual(['gemini', 'openrouter']);
    expect(state.providers[0].id).toBe('gemini');

    const delSpy = vi.spyOn(apiClient, 'delete').mockResolvedValueOnce({});
    await modelRouterService.clearOverride();
    expect(delSpy).toHaveBeenCalledWith('/api/admin/model-router/override');
  });
});
