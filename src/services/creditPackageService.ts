import type {
  BillingPeriod,
  CreditPackage,
  CreditPackageInput,
  PackageKind,
} from '../contracts/adminGatewayDtos';
import { apiClient } from './apiClient';

export type { BillingPeriod, CreditPackage, CreditPackageInput, PackageKind };

const list = (res: { packages?: unknown }): CreditPackage[] =>
  Array.isArray(res?.packages) ? (res.packages as CreditPackage[]) : [];

export const creditPackageService = {
  async listActive(): Promise<CreditPackage[]> {
    return list(await apiClient.get<{ packages?: unknown }>('/api/packages'));
  },
  async listAll(): Promise<CreditPackage[]> {
    return list(await apiClient.get<{ packages?: unknown }>('/api/admin/packages'));
  },
  async create(input: CreditPackageInput): Promise<CreditPackage | null> {
    const res = await apiClient.post<{ package?: CreditPackage }>('/api/admin/packages', input);
    return res?.package ?? null;
  },
  async update(id: string, patch: Partial<CreditPackageInput>): Promise<CreditPackage | null> {
    const res = await apiClient.patch<{ package?: CreditPackage }>(
      `/api/admin/packages/${encodeURIComponent(id)}`,
      patch
    );
    return res?.package ?? null;
  },
  async remove(id: string): Promise<void> {
    await apiClient.delete(`/api/admin/packages/${encodeURIComponent(id)}`);
  },
};

export function formatCredits(n: number): string {
  if (n >= 1_000_000_000) return `${+(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function formatPrice(usd: number): string {
  return Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`;
}
