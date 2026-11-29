import { create } from 'zustand';
import type { ProviderKeyItem } from '../types';
import type {
  AdminConnectionStatus,
  AdminVaultSummary,
  DeploymentStatus,
} from '../utils/adminHealthSummary';
import { apiClient } from '../services/apiClient';
import { env, resolveApiUrl } from '../config/env';
import { INITIAL_PROVIDER_KEYS } from '../data/adminExpansionData';
import { useControlCenterStore } from './useControlCenterStore';
import { ADMIN_OVERVIEW_SWR_TTL_MS, useAdminStore } from './useAdminStore';
import { usePlatformStore } from './usePlatformStore';
import { logger } from '../utils/logger';

/**
 * বাংলা মন্তব্য: অ্যাডমিন ওভারভিউয়ের জন্য এক ক্লিকে (বা প্রতি মিনিটে নিজে থেকে) সব ডেটা রিফ্রেশ —
 * সার্ভিস হেলথ, MCP ডায়াগনস্টিক, ইউজার/কিউ/সিকিউরিটি, প্ল্যাটফর্ম সেটিং, প্রোভাইডার কী আর ডিপ্লয়।
 * প্রোভাইডার লোড ব্যর্থ হলে `null` (অজানা) রাখা হয় — "কোনো কী নেই" বলে ভুল লাল দেখানো হয় না।
 */
interface AdminHealthState {
  providers: ProviderKeyItem[] | null;
  /** Infisical ভল্ট সংযুক্ত কিনা (edge থেকে) — null = অজানা */
  vault: AdminVaultSummary | null;
  /** সব ইন্টিগ্রেশনের আসল অবস্থা — null = অজানা */
  connections: AdminConnectionStatus[] | null;
  deployments: DeploymentStatus[] | null;
  lastRefreshedAt: number | null;
  isRefreshing: boolean;
  refreshAll: (options?: { force?: boolean }) => Promise<void>;
}

// বাংলা মন্তব্য: লেভেল ০ ওভারভিউ মেট্রিক্স ৩-মিনিটের SWR TTL মেনে চলে — force না দিলে এজ ব্যান্ডউইথ বাঁচে।
const MIN_REFRESH_GAP_MS = ADMIN_OVERVIEW_SWR_TTL_MS;

async function loadProviders(): Promise<{
  providers: ProviderKeyItem[] | null;
  vault: AdminVaultSummary | null;
}> {
  if (env.isMockEnabled) return { providers: INITIAL_PROVIDER_KEYS, vault: null };
  try {
    const res = await apiClient.get<{
      providers?: ProviderKeyItem[];
      vaultSummary?: AdminVaultSummary;
    }>('/api/admin/providers');
    return {
      providers: Array.isArray(res?.providers) ? res.providers : null,
      vault:
        res?.vaultSummary && typeof res.vaultSummary.connected === 'boolean'
          ? res.vaultSummary
          : null,
    };
  } catch (error) {
    logger.debug('AdminHealth: provider keys unavailable', error);
    return { providers: null, vault: null };
  }
}

async function loadConnections(): Promise<AdminConnectionStatus[] | null> {
  if (env.isMockEnabled) return null;
  try {
    const res = await apiClient.get<{ connections?: AdminConnectionStatus[] }>(
      '/api/admin/connections'
    );
    return Array.isArray(res?.connections) ? res.connections : null;
  } catch (error) {
    logger.debug('AdminHealth: connections unavailable', error);
    return null;
  }
}

async function loadDeployments(): Promise<DeploymentStatus[] | null> {
  try {
    const res = await fetch(resolveApiUrl('/api/mcp-tower/deployments'), {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { deployments?: DeploymentStatus[] };
    return Array.isArray(data?.deployments) ? data.deployments : null;
  } catch (error) {
    logger.debug('AdminHealth: deployments unavailable', error);
    return null;
  }
}

export const useAdminHealthStore = create<AdminHealthState>((set, get) => ({
  providers: null,
  vault: null,
  connections: null,
  deployments: null,
  lastRefreshedAt: null,
  isRefreshing: false,

  refreshAll: async (options) => {
    const { isRefreshing, lastRefreshedAt } = get();
    if (isRefreshing) return;
    if (!options?.force && lastRefreshedAt && Date.now() - lastRefreshedAt < MIN_REFRESH_GAP_MS) {
      return;
    }
    set({ isRefreshing: true });
    const cc = useControlCenterStore.getState();
    const admin = useAdminStore.getState();
    const platform = usePlatformStore.getState();
    try {
      const [providerRes, deployments, connections] = await Promise.all([
        loadProviders(),
        loadDeployments(),
        loadConnections(),
        cc.loadOverview().catch(() => undefined),
        cc.loadServiceHealth(Boolean(options?.force)).catch(() => undefined),
        cc.loadEcosystemDiagnostics().catch(() => undefined),
        admin
          .fetchAdminSync({ force: Boolean(options?.force), scope: 'overview' })
          .catch(() => undefined),
        admin.fetchMcpServices({ force: Boolean(options?.force) }).catch(() => undefined),
        platform.fetchConfig().catch(() => undefined),
      ]);
      set({
        providers: providerRes.providers,
        vault: providerRes.vault,
        connections,
        deployments,
        lastRefreshedAt: Date.now(),
      });
    } finally {
      set({ isRefreshing: false });
    }
  },
}));
