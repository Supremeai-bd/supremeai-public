import type {
  IntegrationPermissionTier,
  IntegrationRegistryState,
  IntegrationSearchResult,
} from '../contracts/integrationRegistryDtos';
import { apiClient } from './apiClient';

/**
 * বাংলা মন্তব্য: Universal Account Registry-র থিন ক্লায়েন্ট — `/api/admin/integrations/*`
 * edge relay হয়ে প্রাইভেট গেটওয়েতে যায়। টোকেন শুধু POST/PATCH বডিতে একবার যায়, কখনো ফেরত আসে না।
 */
const BASE = '/api/admin/integrations';
const accountPath = (id: string) => `${BASE}/accounts/${encodeURIComponent(id)}`;
const asList = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

export const adminIntegrationService = {
  async getState(refresh = false): Promise<IntegrationRegistryState> {
    const res = await apiClient.get<Partial<IntegrationRegistryState>>(
      refresh ? `${BASE}?refresh=1` : BASE
    );
    return {
      adapters: asList(res.adapters),
      accounts: asList(res.accounts),
      storage: res.storage ?? 'unavailable',
      storageError: res.storageError ?? null,
      checkedAt: res.checkedAt ?? null,
    };
  },
  async addAccount(input: {
    platform: string;
    label: string;
    token: string;
    permissionTier: IntegrationPermissionTier;
  }): Promise<void> {
    await apiClient.post(`${BASE}/accounts`, input);
  },
  async updateAccount(
    id: string,
    patch: { label?: string; permissionTier?: IntegrationPermissionTier; enabled?: boolean }
  ): Promise<void> {
    await apiClient.patch(accountPath(id), patch);
  },
  async removeAccount(id: string): Promise<void> {
    await apiClient.delete(accountPath(id));
  },
  async verifyAccount(id: string): Promise<void> {
    await apiClient.post(`${accountPath(id)}/verify`, {});
  },
  async search(query: string, platform?: string): Promise<IntegrationSearchResult> {
    const params = new URLSearchParams({ q: query });
    if (platform) params.set('platform', platform);
    const res = await apiClient.get<Partial<IntegrationSearchResult>>(`${BASE}/search?${params}`);
    return {
      query: res.query ?? query,
      results: asList(res.results),
      errors: asList(res.errors),
      searchedAccounts: asList(res.searchedAccounts),
    };
  },
};
