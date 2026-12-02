import type {
  ModelRouterOverride,
  ModelRouterProvider,
  ModelRouterState,
} from '../contracts/adminGatewayDtos';
import { apiClient } from './apiClient';

export type { ModelRouterOverride, ModelRouterProvider, ModelRouterState };

export const modelRouterService = {
  async getState(): Promise<ModelRouterState> {
    const res = await apiClient.get<Partial<ModelRouterState>>('/api/admin/model-router');
    return {
      override: res.override ?? null,
      fallbackChain: Array.isArray(res.fallbackChain) ? res.fallbackChain : [],
      providers: Array.isArray(res.providers) ? res.providers : [],
      providersError: res.providersError,
    };
  },

  async setOverride(provider: string, model: string | null, remainingRequests: number) {
    await apiClient.post('/api/admin/model-router/override', {
      provider,
      model,
      remainingRequests,
    });
  },

  async clearOverride() {
    await apiClient.delete('/api/admin/model-router/override');
  },
};
