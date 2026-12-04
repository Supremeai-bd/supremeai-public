import { create } from 'zustand';
import { PlatformConfig, ModelPolicy, AnnouncementBanner } from '../types';
import { adminService } from '../services/adminService';
import { toast } from './useToastStore';
import { DEFAULT_MODEL_ID, DEFAULT_MODEL_POLICIES } from '../shared/platformCatalog';
import { getFederationAgeMs, getFederationData } from '../services/federationBridge';

// বাংলা মন্তব্য: ডিফল্ট মডেল ও পলিসি এখন ক্যানোনিকাল কন্ট্রাক্ট থেকে লোড হয় যাতে সব প্ল্যাটফর্মে একই আচরণ থাকে
const DEFAULT_CONFIG: PlatformConfig = {
  maintenanceMode: false,
  maintenanceMessage:
    'SupremeAI Studio is undergoing scheduled database maintenance. Administrators remain online.',
  announcementBanner: {
    active: false,
    message: 'All SupremeAI Core and SupremeAI Reason routes are operating normally.',
    level: 'info',
  },
  allowNewSignups: true,
  defaultModelId: DEFAULT_MODEL_ID,
  featureFlags: {
    enable_supreme_reason: true,
    enable_multimodal_vision: true,
    enable_rag_grounding: true,
    enable_continuous_agent_swarm: true,
    enforce_strict_rate_limits: false,
    maintenance_mode: false,
  },
  modelPolicies: { ...DEFAULT_MODEL_POLICIES },
};

interface PlatformState {
  config: PlatformConfig;
  isLoaded: boolean;
  /**
   * বাংলা মন্তব্য (#582): কনফিগ ডেটা আসলে কবে সার্ভার থেকে এসেছিল (epoch ms)।
   * federation ক্যাশ থেকে এলে ক্যাশের fetchedAt — "এইমাত্র লোড" নয়, যাতে পুরনো
   * ক্যাশকে নতুন LIVE বলা না হয়। null = কখনো লাইভ আসেনি (ডিফল্ট দেখানো হচ্ছে)।
   */
  loadedAt: number | null;
  /** শেষ fetch ব্যর্থ হলে কারণ — Admin ব্যাজ DEGRADED/UNKNOWN দেখায় */
  loadError: string | null;
  isSaving: boolean;
  dismissedBannerMessage: string | null;

  fetchConfig: () => Promise<void>;
  updateConfig: (updates: {
    maintenanceMode?: boolean;
    maintenanceMessage?: string;
    announcementBanner?: Partial<AnnouncementBanner>;
    allowNewSignups?: boolean;
    defaultModelId?: string;
  }) => Promise<void>;
  toggleFeatureFlag: (key: string, enabled: boolean) => Promise<void>;
  updateModelPolicy: (modelId: string, policy: Partial<ModelPolicy>) => Promise<void>;
  dismissBanner: (message: string) => void;
}

export const usePlatformStore = create<PlatformState>((set, get) => ({
  config: DEFAULT_CONFIG,
  isLoaded: false,
  loadedAt: null,
  loadError: null,
  isSaving: false,
  dismissedBannerMessage: null,

  fetchConfig: async () => {
    try {
      const remote = await adminService.fetchPlatformConfig();
      if (remote && remote.featureFlags) {
        const now = Date.now();
        const fedAge = getFederationData('platform-config')
          ? getFederationAgeMs('platform-config', now)
          : null;
        set({
          config: remote,
          isLoaded: true,
          loadedAt: fedAge === null ? now : now - fedAge,
          loadError: null,
        });
      } else {
        set({ loadError: 'platform config response missing featureFlags' });
      }
    } catch (err: unknown) {
      // Keep safe defaults if backend is still starting up — কিন্তু চুপচাপ নয়, ব্যাজে কারণ যায়
      set({ loadError: err instanceof Error ? err.message : 'platform config unavailable' });
    }
  },

  updateConfig: async (updates) => {
    set({ isSaving: true });
    try {
      const { announcementBanner, ...restUpdates } = updates;
      const payload: Parameters<typeof adminService.updatePlatformConfig>[0] = {
        ...restUpdates,
        ...(announcementBanner
          ? {
              announcementBanner: {
                ...get().config.announcementBanner,
                ...announcementBanner,
              },
            }
          : {}),
      };
      const next = await adminService.updatePlatformConfig(payload);
      // বাংলা মন্তব্য: সেভের রেসপন্স সার্ভারের পূর্ণ কনফিগ — তাই এটা নতুন লাইভ ডেটা
      set({
        config: next,
        isSaving: false,
        dismissedBannerMessage: null,
        isLoaded: true,
        loadedAt: Date.now(),
        loadError: null,
      });
      toast.success('Platform Policy Saved', 'Changes are live across all workspaces.');
    } catch (err: unknown) {
      set({ isSaving: false });
      toast.error(
        'Policy Update Failed',
        err instanceof Error ? err.message : 'Could not update platform configuration'
      );
    }
  },

  toggleFeatureFlag: async (key: string, enabled: boolean) => {
    const prev = get().config;
    // Optimistic update
    set({
      config: {
        ...prev,
        maintenanceMode: key === 'maintenance_mode' ? enabled : prev.maintenanceMode,
        featureFlags: { ...prev.featureFlags, [key]: enabled },
      },
    });
    try {
      const updatedFlags = await adminService.updateFeatureFlag(key, enabled);
      set((state) => ({
        config: {
          ...state.config,
          maintenanceMode:
            typeof updatedFlags.maintenance_mode === 'boolean'
              ? updatedFlags.maintenance_mode
              : state.config.maintenanceMode,
          featureFlags: { ...state.config.featureFlags, ...updatedFlags },
        },
      }));
    } catch (err: unknown) {
      set({ config: prev });
      toast.error(
        'Flag Update Failed',
        err instanceof Error ? err.message : 'Could not update feature flag'
      );
    }
  },

  updateModelPolicy: async (modelId: string, policy: Partial<ModelPolicy>) => {
    const prev = get().config;
    const prevModelPolicy = prev.modelPolicies[modelId] || { enabled: true, minTier: 'Free' };
    set({
      config: {
        ...prev,
        modelPolicies: {
          ...prev.modelPolicies,
          [modelId]: { ...prevModelPolicy, ...policy },
        },
      },
    });
    try {
      const modelPolicies = await adminService.updateModelPolicy(modelId, policy);
      set((state) => ({
        config: { ...state.config, modelPolicies },
      }));
      toast.info('Model Policy Updated', `${modelId} governance rules applied.`);
    } catch (err: unknown) {
      set({ config: prev });
      toast.error(
        'Model Policy Failed',
        err instanceof Error ? err.message : 'Could not update model access rule'
      );
    }
  },

  dismissBanner: (message: string) => set({ dismissedBannerMessage: message }),
}));
