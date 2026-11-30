import type {
  FinOpsLimitKey,
  FinOpsPatch,
  FinOpsSettings,
  FinOpsState,
  FinOpsUsage,
} from '../contracts/adminGatewayDtos';
import { apiClient } from './apiClient';

export type { FinOpsLimitKey, FinOpsPatch, FinOpsSettings, FinOpsState, FinOpsUsage };

export const FINOPS_LIMIT_MAX: Record<FinOpsLimitKey, number> = {
  userDailyTokens: 50_000_000,
  userRpm: 10_000,
  globalDailyTokens: 5_000_000_000,
};

const EMPTY_USAGE: FinOpsUsage = { available: false, date: '', globalTokens: 0, topUsers: [] };

export const adminFinOpsService = {
  async getState(): Promise<FinOpsState> {
    const res = await apiClient.get<Partial<FinOpsState>>('/api/admin/finops');
    if (!res.settings) throw new Error('FinOps settings missing from response.');
    return { settings: res.settings, usage: res.usage ?? EMPTY_USAGE };
  },
  async update(patch: FinOpsPatch): Promise<FinOpsSettings> {
    const res = await apiClient.put<{ settings?: FinOpsSettings }>('/api/admin/finops', patch);
    if (!res.settings) throw new Error('FinOps settings missing from response.');
    return res.settings;
  },
};
