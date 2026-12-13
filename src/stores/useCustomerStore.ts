import { create } from 'zustand';
import {
  ApiKeyItem,
  WebhookItem,
  KnowledgeDoc,
  TeamMember,
  BillingInvoice,
  UserProject,
  PluginItem,
  UserAccountSettings,
  type AppLanguage,
} from '../types';
import {
  INITIAL_API_KEYS,
  INITIAL_WEBHOOKS,
  INITIAL_KNOWLEDGE_DOCS,
  INITIAL_TEAM_MEMBERS,
  INITIAL_INVOICES,
} from '../data/customerWorkspaceData';
import { INITIAL_PLUGINS, INITIAL_USER_PROJECTS, DEFAULT_USER_SETTINGS } from '../data/userPlugins';
import { toast } from './useToastStore';
import { knowledgeService } from '../services/knowledgeService';
import { apiKeyService } from '../services/apiKeyService';
import { webhookService } from '../services/webhookService';
import { billingService } from '../services/billingService';
import { projectService } from '../services/projectService';
import { loadGitTokens } from '../services/gitExportService';
import { teamService } from '../services/teamService';
import { ttsService } from '../services/ttsService';
import { env } from '../config/env';
import { PLAN_CATALOG } from '../config/plans';
import { schedulePreferencesPatch } from '../services/userPreferencesSyncBus';
import { logger } from '../utils/logger';
import { logSettledRejections } from '../utils/settledDiagnostics';
import { htmlLangFor, textDirectionFor, normalizeSupportedLanguage } from '../utils/appLanguage';
import { safeStorage } from '../utils/safeStorage';

const API_KEYS_KEY = 'supremeai_studio_api_keys';
const WEBHOOKS_KEY = 'supremeai_studio_webhooks';
const KNOWLEDGE_KEY = 'supremeai_studio_knowledge_docs';
const TEAM_KEY = 'supremeai_studio_team_members';
const INVOICES_KEY = 'supremeai_studio_invoices';
const PROJECTS_KEY = 'supremeai_studio_user_projects';
const PLUGINS_KEY = 'supremeai_studio_user_plugins';
const SETTINGS_KEY = 'supremeai_studio_user_settings';

interface CustomerState {
  apiKeys: ApiKeyItem[];
  webhooks: WebhookItem[];
  knowledgeDocs: KnowledgeDoc[];
  teamMembers: TeamMember[];
  invoices: BillingInvoice[];
  userProjects: UserProject[];
  userPlugins: PluginItem[];
  userSettings: UserAccountSettings;

  // API Key Actions
  fetchApiKeys: () => Promise<void>;
  addApiKey: (
    newKey: Omit<ApiKeyItem, 'id' | 'createdAt' | 'lastUsed'> & { rawSecret?: string }
  ) => Promise<void> | void;
  updateApiKey: (
    id: string,
    updates: Partial<ApiKeyItem> & { rawSecret?: string }
  ) => Promise<void> | void;
  revokeApiKey: (id: string) => Promise<void> | void;
  deleteApiKey: (id: string) => Promise<void> | void;
  probeApiKey: (id: string) => Promise<void>;

  // Webhook Actions
  fetchWebhooks: () => Promise<void>;
  addWebhook: (
    newWebhook: Omit<WebhookItem, 'id' | 'lastTriggered' | 'failureCount'>
  ) => Promise<void> | void;
  deleteWebhook: (id: string) => Promise<void> | void;
  testWebhook: (id: string) => Promise<void> | void;

  // Knowledge Base Actions
  fetchKnowledgeDocs: () => Promise<void>;
  addKnowledgeDoc: (doc: Omit<KnowledgeDoc, 'id' | 'lastIndexed'>) => Promise<void> | void;
  toggleKnowledgeGrounding: (id: string) => Promise<void> | void;
  deleteKnowledgeDoc: (id: string) => Promise<void> | void;

  // Team Actions
  maxSeats: number;
  fetchTeamMembers: () => Promise<void>;
  inviteTeamMember: (
    member: Omit<TeamMember, 'id' | 'joinedDate' | 'avatar'>
  ) => Promise<void> | void;
  updateTeamRole: (id: string, newRole: TeamMember['role']) => Promise<void> | void;
  removeTeamMember: (id: string) => Promise<void> | void;

  // Billing Actions
  fetchInvoices: () => Promise<void>;
  topUpTokens: (addedTokens: number, costUsd: number) => Promise<void> | void;

  // Project Actions
  fetchProjects: () => Promise<void>;
  addProject: (
    project: Omit<UserProject, 'id' | 'lastSynced' | 'stars' | 'aiReviewStatus'>
  ) => Promise<void> | void;
  forkProject: (project: UserProject) => Promise<void>;
  refreshProjectBuildStatus: (id: string) => Promise<void>;
  deleteProject: (id: string) => Promise<void> | void;

  // Plugin Actions
  togglePlugin: (id: string) => void;
  addCustomPlugin: (plugin: Omit<PluginItem, 'id'>) => void;

  // Settings Actions
  updateSettings: (newSettings: Partial<UserAccountSettings>, silent?: boolean) => void;
  applyRemoteSettings: (remoteSettings: Partial<UserAccountSettings>) => void;
  applyRemotePlugins: (remotePlugins: PluginItem[]) => void;
  hydrateRemoteWorkspaceResources: () => Promise<void>;
  resetAccountScopedData: () => void;
  recordTokenUsage: (estimatedTokens: number) => void;
}

export const useCustomerStore = create<CustomerState>((set, get) => {
  const getInitialStorage = <T>(key: string, fallback: T): T => {
    try {
      const saved = safeStorage.getItem(key);
      if (saved) return JSON.parse(saved);
    } catch (error) {
      logger.debug('useCustomerStore: suppressed non-fatal error', error);
    }
    return fallback;
  };

  // বাংলা: optimistic mutation — UI আগে বদলায়, সার্ভার ব্যর্থ হলে আগের অবস্থা ফেরত + সৎ error toast।
  // আগে service-গুলো ভুল গিলে ফেলত (false/null ফেরত), তাই "Removed" দেখিয়ে refresh-এ আইটেম ফিরে আসত।
  const commitOptimistic = async <K extends keyof CustomerState>(opts: {
    key: K;
    next: (current: CustomerState[K]) => CustomerState[K];
    storageKey?: string;
    request: () => Promise<unknown>;
    onSuccess: () => void;
    failTitle: string;
  }): Promise<void> => {
    const previous = get()[opts.key];
    const persist = (value: CustomerState[K]) => {
      if (opts.storageKey) safeStorage.setItem(opts.storageKey, JSON.stringify(value));
    };
    const optimistic = opts.next(previous);
    set({ [opts.key]: optimistic } as unknown as Partial<CustomerState>);
    persist(optimistic);
    try {
      await opts.request();
      opts.onSuccess();
    } catch (err) {
      set({ [opts.key]: previous } as unknown as Partial<CustomerState>);
      persist(previous);
      logger.warn(`${opts.failTitle}:`, err);
      toast.error(
        opts.failTitle,
        err instanceof Error ? err.message : 'Server did not confirm the change.'
      );
    }
  };

  const initialApiKeys: ApiKeyItem[] = env.isMockEnabled ? INITIAL_API_KEYS : [];
  const initialWebhooks = getInitialStorage<WebhookItem[]>(
    WEBHOOKS_KEY,
    env.isMockEnabled ? INITIAL_WEBHOOKS : []
  );
  const initialKnowledgeDocs = getInitialStorage<KnowledgeDoc[]>(
    KNOWLEDGE_KEY,
    env.isMockEnabled ? INITIAL_KNOWLEDGE_DOCS : []
  );
  const initialTeamMembers = getInitialStorage<TeamMember[]>(
    TEAM_KEY,
    env.isMockEnabled ? INITIAL_TEAM_MEMBERS : []
  );
  const initialInvoices = getInitialStorage<BillingInvoice[]>(
    INVOICES_KEY,
    env.isMockEnabled ? INITIAL_INVOICES : []
  );
  const initialProjects = getInitialStorage<UserProject[]>(
    PROJECTS_KEY,
    env.isMockEnabled ? INITIAL_USER_PROJECTS : []
  );
  // বাংলা: INITIAL_PLUGINS ডেমো ক্যাটালগ — কোনো কোড `isEnabled` পড়ে না, তাই production-এ
  // "enabled" দেখানো মানে অস্তিত্বহীন ক্ষমতা দাবি (আর user_plugins prefs-এ সিঙ্ক হয়ে যেত)।
  // অন্য সব ডেমো ডেটার মতো শুধু mock mode-এ।
  const initialPlugins = getInitialStorage<PluginItem[]>(
    PLUGINS_KEY,
    env.isMockEnabled ? INITIAL_PLUGINS : []
  );
  const rawInitialSettings = getInitialStorage<UserAccountSettings>(
    SETTINGS_KEY,
    DEFAULT_USER_SETTINGS
  );
  const initialLanguage = normalizeSupportedLanguage(rawInitialSettings.language);
  const initialSettings: UserAccountSettings = {
    ...DEFAULT_USER_SETTINGS,
    ...rawInitialSettings,
    language: initialLanguage,
    streamResponses: true,
    enableKnowledgeGrounding: true,
  };

  if (typeof document !== 'undefined') {
    document.documentElement.lang = htmlLangFor(initialLanguage);
    document.documentElement.dir = textDirectionFor(initialLanguage);
    if (initialSettings.contentLayout) {
      document.documentElement.dataset.workspaceLayout = initialSettings.contentLayout;
    }
  }
  ttsService.setLanguage(initialLanguage, { syncRemote: false });

  return {
    apiKeys: initialApiKeys,
    webhooks: initialWebhooks,
    knowledgeDocs: initialKnowledgeDocs,
    teamMembers: initialTeamMembers,
    maxSeats: PLAN_CATALOG[initialSettings.plan]?.maxSeats ?? PLAN_CATALOG.Free.maxSeats,
    invoices: initialInvoices,
    userProjects: initialProjects,
    userPlugins: initialPlugins,
    userSettings: initialSettings,

    fetchApiKeys: async () => {
      try {
        const keys = await apiKeyService.fetchApiKeys();
        set({ apiKeys: keys });
      } catch (err) {
        logger.warn('Failed to fetch API keys from server:', err);
      }
    },

    addApiKey: async (newKey) => {
      try {
        const keyItem = await apiKeyService.createApiKey(newKey);
        set((state) => {
          const updated = [keyItem, ...state.apiKeys.filter((k) => k.id !== keyItem.id)];
          return { apiKeys: updated };
        });
        toast.success('API Key Added', `Configured key ${keyItem.name} (${keyItem.keyPrefix})`);
      } catch (err) {
        console.error('Error generating API key:', err);
        toast.error(
          'API Key Failed',
          err instanceof Error ? err.message : 'Unable to save API key to server.'
        );
      }
    },

    updateApiKey: async (id, updates) => {
      let serverUpdated: ApiKeyItem | null;
      try {
        serverUpdated = await apiKeyService.updateApiKey(id, updates);
      } catch (err) {
        logger.warn('API key update failed:', err);
        toast.error(
          'API Key Update Failed',
          err instanceof Error ? err.message : 'Server did not save the change.'
        );
        return;
      }
      set((state) => {
        const updated = state.apiKeys.map((k) => {
          if (k.id !== id) return k;
          if (serverUpdated) return serverUpdated;
          const next = { ...k, ...updates };
          if (updates.rawSecret && updates.rawSecret.trim()) {
            const clean = updates.rawSecret.trim();
            next.keyPrefix = clean.slice(0, Math.min(14, clean.length));
            next.secretMasked =
              clean.length > 10
                ? `${clean.slice(0, 10)}••••••••••••••••${clean.slice(-4)}`
                : '••••••••••••';
            next.healthStatus = 'healthy';
            next.lastChecked = 'Rotated just now';
          }
          delete (next as { rawSecret?: string }).rawSecret;
          return next;
        });
        return { apiKeys: updated };
      });
      toast.success('API Key Updated', 'Credential configuration saved.');
    },

    revokeApiKey: (id: string) =>
      commitOptimistic({
        key: 'apiKeys',
        next: (keys) => keys.map((k) => (k.id === id ? { ...k, status: 'revoked' as const } : k)),
        request: () => apiKeyService.revokeApiKey(id),
        onSuccess: () => toast.warning('API Key Revoked', 'The key is permanently decommissioned.'),
        failTitle: 'API Key Revoke Failed',
      }),

    deleteApiKey: (id: string) =>
      commitOptimistic({
        key: 'apiKeys',
        next: (keys) => keys.filter((k) => k.id !== id),
        request: () => apiKeyService.deleteApiKey(id),
        onSuccess: () => toast.info('API Key Removed', 'Credential permanently deleted.'),
        failTitle: 'API Key Delete Failed',
      }),

    probeApiKey: async (id: string) => {
      try {
        const res = await apiKeyService.probeApiKey(id);
        set((state) => {
          const updated = state.apiKeys.map((k) => {
            if (k.id !== id) return k;
            if (res.key) return res.key;
            return {
              ...k,
              healthStatus: res.success ? ('healthy' as const) : ('degraded' as const),
              lastChecked: `Just now (${res.latencyMs}ms)`,
              lastUsed: 'Just now',
            };
          });
          return { apiKeys: updated };
        });
        if (res.success) {
          toast.success('Provider Probe Healthy', `${res.message} (${res.latencyMs}ms)`);
        } else {
          toast.warning('Provider Probe Degraded', `${res.message} (${res.latencyMs}ms)`);
        }
      } catch (err) {
        toast.error(
          'Probe Failed',
          err instanceof Error ? err.message : 'Unable to reach provider gateway.'
        );
      }
    },

    fetchWebhooks: async () => {
      try {
        const whs = await webhookService.fetchWebhooks();
        set({ webhooks: whs });
        safeStorage.setItem(WEBHOOKS_KEY, JSON.stringify(whs));
      } catch (err) {
        logger.warn('Failed to fetch webhooks from server:', err);
      }
    },

    addWebhook: async (newWebhook) => {
      try {
        const wh = await webhookService.createWebhook(newWebhook);
        set((state) => {
          const updated = [wh, ...state.webhooks.filter((w) => w.id !== wh.id)];
          safeStorage.setItem(WEBHOOKS_KEY, JSON.stringify(updated));
          return { webhooks: updated };
        });
        toast.success('Webhook Endpoint Configured', wh.url);
      } catch (err) {
        console.error('Error creating webhook on server:', err);
        toast.error(
          'Webhook Error',
          err instanceof Error ? err.message : 'Unable to configure webhook endpoint.'
        );
      }
    },

    deleteWebhook: (id: string) =>
      commitOptimistic({
        key: 'webhooks',
        next: (whs) => whs.filter((w) => w.id !== id),
        storageKey: WEBHOOKS_KEY,
        request: () => webhookService.deleteWebhook(id),
        onSuccess: () => toast.info('Webhook Removed', 'Endpoint unregistered.'),
        failTitle: 'Webhook Delete Failed',
      }),

    testWebhook: async (id: string) => {
      try {
        const res = await webhookService.testWebhook(id);
        const statusText = res.success
          ? `HTTP ${res.status_code || 200} OK`
          : res.error || 'Failed';
        set((state) => {
          const updated = state.webhooks.map((w) =>
            w.id === id ? { ...w, lastTriggered: `Just now (${statusText})` } : w
          );
          safeStorage.setItem(WEBHOOKS_KEY, JSON.stringify(updated));
          return { webhooks: updated };
        });
        if (res.success) {
          toast.success('Ping Delivered', 'Test payload returned HTTP 200 OK.');
        } else {
          toast.error('Ping Failed', res.error || 'Endpoint unreachable.');
        }
      } catch (err) {
        console.error('Error testing webhook:', err);
        toast.error(
          'Ping Failed',
          err instanceof Error ? err.message : 'Unable to reach webhook test endpoint.'
        );
      }
    },

    fetchKnowledgeDocs: async () => {
      try {
        const docs = await knowledgeService.fetchUserDocs();
        set({ knowledgeDocs: docs });
        safeStorage.setItem(KNOWLEDGE_KEY, JSON.stringify(docs));
      } catch (err) {
        logger.warn('Failed to fetch knowledge docs from server:', err);
      }
    },

    addKnowledgeDoc: async (doc) => {
      try {
        const created = await knowledgeService.createDoc(doc);
        set((state) => {
          const updated = [created, ...state.knowledgeDocs.filter((d) => d.id !== created.id)];
          safeStorage.setItem(KNOWLEDGE_KEY, JSON.stringify(updated));
          return { knowledgeDocs: updated };
        });
        toast.success('Document Indexed', `"${created.title}" ready for semantic grounding.`);
      } catch (err) {
        console.error('Error creating knowledge doc:', err);
        toast.error(
          'Indexing Failed',
          err instanceof Error ? err.message : 'Could not add document to knowledge base.'
        );
      }
    },

    toggleKnowledgeGrounding: (id: string) => {
      const match = get().knowledgeDocs.find((d) => d.id === id);
      const targetState = match ? !match.isGroundingActive : true;
      return commitOptimistic({
        key: 'knowledgeDocs',
        next: (docs) =>
          docs.map((d) => (d.id === id ? { ...d, isGroundingActive: targetState } : d)),
        storageKey: KNOWLEDGE_KEY,
        request: () => knowledgeService.toggleGrounding(id, targetState),
        onSuccess: () => undefined,
        failTitle: 'Grounding Update Failed',
      });
    },

    deleteKnowledgeDoc: (id: string) =>
      commitOptimistic({
        key: 'knowledgeDocs',
        next: (docs) => docs.filter((d) => d.id !== id),
        storageKey: KNOWLEDGE_KEY,
        request: () => knowledgeService.deleteDoc(id),
        onSuccess: () =>
          toast.info('Document Removed', 'Source removed from knowledge base index.'),
        failTitle: 'Document Delete Failed',
      }),

    fetchTeamMembers: async () => {
      try {
        const res = await teamService.fetchTeam();
        set({ teamMembers: res.members, maxSeats: res.maxSeats });
        safeStorage.setItem(TEAM_KEY, JSON.stringify(res.members));
      } catch (err) {
        logger.warn('Failed to fetch team roster from server:', err);
      }
    },

    inviteTeamMember: async (member) => {
      try {
        const res = await teamService.inviteMember(member.email, member.role, member.name);
        set((state) => {
          const updated =
            Array.isArray(res.members) && res.members.length > 0
              ? res.members
              : [...state.teamMembers, res.member];
          safeStorage.setItem(TEAM_KEY, JSON.stringify(updated));
          return {
            teamMembers: updated,
            maxSeats: typeof res.maxSeats === 'number' ? res.maxSeats : state.maxSeats,
          };
        });
        toast.success('Invitation Sent', `Sent workspace invite to ${res.member.email}`);
      } catch (err) {
        toast.error(
          'Invite Failed',
          err instanceof Error ? err.message : 'Unable to send workspace invitation.'
        );
      }
    },

    updateTeamRole: async (id: string, newRole: TeamMember['role']) => {
      try {
        const res = await teamService.updateMemberRole(id, newRole);
        set((state) => {
          const updated =
            Array.isArray(res.members) && res.members.length > 0
              ? res.members
              : state.teamMembers.map((m) => (m.id === id ? { ...m, role: newRole } : m));
          safeStorage.setItem(TEAM_KEY, JSON.stringify(updated));
          return { teamMembers: updated };
        });
        toast.info('Role Updated', 'Team permissions updated.');
      } catch (err) {
        toast.error(
          'Role Update Failed',
          err instanceof Error ? err.message : 'Unable to update member role.'
        );
      }
    },

    removeTeamMember: async (id: string) => {
      try {
        const res = await teamService.removeMember(id);
        set((state) => {
          const updated =
            Array.isArray(res.members) && !env.isMockEnabled
              ? res.members
              : state.teamMembers.filter((m) => m.id !== id);
          safeStorage.setItem(TEAM_KEY, JSON.stringify(updated));
          return { teamMembers: updated };
        });
        toast.info('Member Removed', 'User removed from team roster.');
      } catch (err) {
        toast.error(
          'Remove Failed',
          err instanceof Error ? err.message : 'Unable to remove team member.'
        );
      }
    },

    fetchInvoices: async () => {
      try {
        const invs = await billingService.fetchInvoices();
        set({ invoices: invs });
        safeStorage.setItem(INVOICES_KEY, JSON.stringify(invs));
      } catch (err) {
        logger.warn('Failed to fetch invoices:', err);
      }
    },

    topUpTokens: async (addedTokens: number, costUsd: number) => {
      try {
        const res = await billingService.createTopUp(addedTokens, costUsd);
        const newInv = res.invoice;

        set((state) => {
          const updatedSettings = {
            ...state.userSettings,
            monthlyTokensLimit: state.userSettings.monthlyTokensLimit + addedTokens,
          };
          const updatedInvoices = [newInv, ...state.invoices];
          safeStorage.setItem(SETTINGS_KEY, JSON.stringify(updatedSettings));
          safeStorage.setItem(INVOICES_KEY, JSON.stringify(updatedInvoices));
          return {
            userSettings: updatedSettings,
            invoices: updatedInvoices,
          };
        });
        toast.success(
          'Tokens Recharged',
          `Added ${(addedTokens / 1000000).toFixed(1)}M tokens to your balance.`
        );
      } catch (err) {
        console.error('Error recharging tokens:', err);
        toast.error(
          'Top-Up Failed',
          err instanceof Error ? err.message : 'Unable to process credit top-up right now.'
        );
      }
    },

    fetchProjects: async () => {
      try {
        const projs = await projectService.fetchProjects();
        set({ userProjects: projs });
        safeStorage.setItem(PROJECTS_KEY, JSON.stringify(projs));
        for (const proj of projs) {
          if (!proj.language || proj.buildStatus === 'unknown' || !proj.buildStatus) {
            void get().refreshProjectBuildStatus(proj.id);
          }
        }
      } catch (err) {
        logger.warn('Failed to fetch projects:', err);
        // সার্ভার `/api/v1/projects` না পেলে ক্যাশড প্রজেক্টগুলোর মেটাডেটা/বিল্ড স্ট্যাটাস সতেজ করা হয়
        for (const proj of get().userProjects) {
          if (!proj.language || proj.buildStatus === 'unknown' || !proj.buildStatus) {
            void get().refreshProjectBuildStatus(proj.id);
          }
        }
      }
    },

    addProject: async (project) => {
      try {
        const newProject = await projectService.createProject(project);
        set((state) => {
          const updated = [newProject, ...state.userProjects.filter((p) => p.id !== newProject.id)];
          safeStorage.setItem(PROJECTS_KEY, JSON.stringify(updated));
          return { userProjects: updated };
        });
        toast.success('Project Connected', `Repository ${newProject.name} linked.`);
        void get().refreshProjectBuildStatus(newProject.id);
      } catch (err) {
        console.error('Error connecting project:', err);
        toast.error(
          'Project Link Failed',
          err instanceof Error ? err.message : 'Unable to connect repository right now.'
        );
      }
    },

    forkProject: async (project) => {
      try {
        const gitTokens = loadGitTokens();
        const result = await projectService.forkProject(project, gitTokens.githubToken);
        set((state) => {
          const updated = [
            result.project,
            ...state.userProjects.filter((p) => p.id !== result.project.id),
          ];
          safeStorage.setItem(PROJECTS_KEY, JSON.stringify(updated));
          return { userProjects: updated };
        });
        toast.success(
          result.remoteForked ? 'Repository Forked on GitHub' : 'Repository Fork Created',
          result.remoteForked
            ? `Created GitHub fork ${result.project.name} on branch ${result.project.branch}.`
            : `Added workspace fork ${result.project.name} from ${result.project.forkedFrom || project.name}.`
        );
      } catch (err) {
        console.error('Error forking project:', err);
        toast.error(
          'Fork Failed',
          err instanceof Error ? err.message : 'Unable to fork repository right now.'
        );
      }
    },

    refreshProjectBuildStatus: async (id: string) => {
      const target = get().userProjects.find((p) => p.id === id);
      if (!target) return;
      try {
        const gitTokens = loadGitTokens();
        const needsMetaBackfill =
          !target.language?.trim() || !target.languageShares?.length || !target.description?.trim();
        const [statusInfo, metaInfo] = await Promise.all([
          projectService.fetchBuildStatus(
            target.repoUrl,
            target.branch,
            gitTokens.githubToken,
            target.id
          ),
          needsMetaBackfill
            ? projectService.fetchRepoMetadata(target.repoUrl, gitTokens.githubToken)
            : Promise.resolve(null),
        ]);
        set((state) => {
          const updated = state.userProjects.map((p) => {
            if (p.id !== id) return p;
            const enrichedMeta = metaInfo?.metadata?.fromGitHub ? metaInfo.metadata : null;
            return {
              ...p,
              ...(enrichedMeta && !p.language?.trim() && enrichedMeta.language
                ? { language: enrichedMeta.language }
                : {}),
              ...(metaInfo && metaInfo.languageShares.length > 0 && !p.languageShares?.length
                ? { languageShares: metaInfo.languageShares }
                : {}),
              ...(enrichedMeta && !p.description?.trim() && enrichedMeta.description
                ? { description: enrichedMeta.description }
                : {}),
              ...(enrichedMeta && typeof enrichedMeta.stars === 'number'
                ? { stars: enrichedMeta.stars }
                : {}),
              buildStatus: statusInfo.buildStatus,
              ...(statusInfo.buildUrl ? { buildUrl: statusInfo.buildUrl } : {}),
              lastBuildCheckedAt: statusInfo.checkedAt,
            };
          });
          safeStorage.setItem(PROJECTS_KEY, JSON.stringify(updated));
          return { userProjects: updated };
        });
      } catch (err) {
        logger.debug('refreshProjectBuildStatus failed', err);
      }
    },

    deleteProject: (id: string) =>
      commitOptimistic({
        key: 'userProjects',
        next: (projects) => projects.filter((p) => p.id !== id),
        storageKey: PROJECTS_KEY,
        request: () => projectService.deleteProject(id),
        onSuccess: () => toast.info('Project Disconnected', 'Repository removed from studio.'),
        failTitle: 'Project Disconnect Failed',
      }),

    togglePlugin: (id: string) => {
      let updatedPlugins: PluginItem[] = [];
      set((state) => {
        const updated = state.userPlugins.map((p) =>
          p.id === id ? { ...p, isEnabled: !p.isEnabled } : p
        );
        updatedPlugins = updated;
        safeStorage.setItem(PLUGINS_KEY, JSON.stringify(updated));
        return { userPlugins: updated };
      });
      schedulePreferencesPatch({ user_plugins: updatedPlugins });
    },

    addCustomPlugin: (plugin) => {
      const newPlugin: PluginItem = {
        ...plugin,
        id: `plugin_${Date.now()}`,
      };
      let updatedPlugins: PluginItem[] = [];
      set((state) => {
        const updated = [newPlugin, ...state.userPlugins];
        updatedPlugins = updated;
        safeStorage.setItem(PLUGINS_KEY, JSON.stringify(updated));
        return { userPlugins: updated };
      });
      schedulePreferencesPatch({ user_plugins: updatedPlugins });
      toast.success('Tool Registered', `Plugin "${newPlugin.name}" added.`);
    },

    updateSettings: (newSettings, silent = false) => {
      let resolvedLanguage: AppLanguage | null = null;
      let latestUpdated: UserAccountSettings | null = null;
      set((state) => {
        const currentLang = normalizeSupportedLanguage(state.userSettings.language);
        const normalizedLang =
          newSettings.language !== undefined
            ? normalizeSupportedLanguage(newSettings.language, currentLang)
            : currentLang;
        const updated: UserAccountSettings = {
          ...state.userSettings,
          ...newSettings,
          language: normalizedLang,
        };
        resolvedLanguage = normalizedLang;
        latestUpdated = updated;
        safeStorage.setItem(SETTINGS_KEY, JSON.stringify(updated));
        if (typeof document !== 'undefined') {
          if (updated.contentLayout) {
            document.documentElement.dataset.workspaceLayout = updated.contentLayout;
          }
          document.documentElement.lang = htmlLangFor(normalizedLang);
          document.documentElement.dir = textDirectionFor(normalizedLang);
        }
        return { userSettings: updated };
      });
      if (resolvedLanguage) {
        ttsService.setLanguage(resolvedLanguage, { syncRemote: !silent });
      }
      if (!silent && latestUpdated) {
        const {
          monthlyTokensUsed: _unusedUsed,
          monthlyTokensLimit: _unusedLimit,
          plan: _unusedPlan,
          ...syncable
        } = latestUpdated as UserAccountSettings;
        schedulePreferencesPatch({ studio_settings: syncable });
        toast.info('Settings Saved', 'Account preferences updated.');
      }
    },

    applyRemoteSettings: (remoteSettings) => {
      if (!remoteSettings || typeof remoteSettings !== 'object') return;
      let resolvedLanguage: AppLanguage = 'en';
      set((state) => {
        const normalizedLang = normalizeSupportedLanguage(
          remoteSettings.language,
          normalizeSupportedLanguage(state.userSettings.language)
        );
        const merged: UserAccountSettings = {
          ...state.userSettings,
          ...remoteSettings,
          // Keep server-authoritative auth/plan fields intact
          email: state.userSettings.email,
          plan: state.userSettings.plan,
          monthlyTokensLimit: state.userSettings.monthlyTokensLimit,
          language: normalizedLang,
        };
        resolvedLanguage = normalizedLang;
        safeStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
        if (typeof document !== 'undefined') {
          if (merged.contentLayout) {
            document.documentElement.dataset.workspaceLayout = merged.contentLayout;
          }
          document.documentElement.lang = htmlLangFor(normalizedLang);
          document.documentElement.dir = textDirectionFor(normalizedLang);
        }
        return { userSettings: merged };
      });
      ttsService.setLanguage(resolvedLanguage, { syncRemote: false });
    },

    applyRemotePlugins: (remotePlugins) => {
      if (!Array.isArray(remotePlugins) || remotePlugins.length === 0) return;
      safeStorage.setItem(PLUGINS_KEY, JSON.stringify(remotePlugins));
      set({ userPlugins: remotePlugins });
    },

    hydrateRemoteWorkspaceResources: async () => {
      const settled = await Promise.allSettled([
        get().fetchApiKeys(),
        get().fetchWebhooks(),
        get().fetchKnowledgeDocs(),
        get().fetchProjects(),
        get().fetchTeamMembers(),
        get().fetchInvoices(),
      ]);
      logSettledRejections('useCustomerStore.hydrateRemoteWorkspaceResources', settled);
    },

    resetAccountScopedData: () => {
      const resetSettings: UserAccountSettings = {
        ...DEFAULT_USER_SETTINGS,
        language: get().userSettings.language,
      };
      try {
        safeStorage.removeItem(API_KEYS_KEY);
        safeStorage.removeItem(WEBHOOKS_KEY);
        safeStorage.removeItem(KNOWLEDGE_KEY);
        safeStorage.removeItem(TEAM_KEY);
        safeStorage.removeItem(INVOICES_KEY);
        safeStorage.removeItem(PROJECTS_KEY);
        safeStorage.setItem(SETTINGS_KEY, JSON.stringify(resetSettings));
      } catch {
        // ignore storage errors
      }
      set({
        apiKeys: env.isMockEnabled ? INITIAL_API_KEYS : [],
        webhooks: env.isMockEnabled ? INITIAL_WEBHOOKS : [],
        knowledgeDocs: env.isMockEnabled ? INITIAL_KNOWLEDGE_DOCS : [],
        teamMembers: env.isMockEnabled ? INITIAL_TEAM_MEMBERS : [],
        invoices: env.isMockEnabled ? INITIAL_INVOICES : [],
        userProjects: env.isMockEnabled ? INITIAL_USER_PROJECTS : [],
        userSettings: resetSettings,
      });
    },

    recordTokenUsage: (estimatedTokens) => {
      set((state) => {
        const updated = {
          ...state.userSettings,
          monthlyTokensUsed: state.userSettings.monthlyTokensUsed + estimatedTokens,
        };
        safeStorage.setItem(SETTINGS_KEY, JSON.stringify(updated));
        return { userSettings: updated };
      });
    },
  };
});
