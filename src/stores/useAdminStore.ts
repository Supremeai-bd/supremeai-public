import { create } from 'zustand';
import {
  McpTowerService,
  SwarmWorker,
  TaskQueueJob,
  SchemaParityTable,
  LlmGatewayRoute,
  SecurityEventLog,
  SystemAuditRecord,
  CustomerRecord,
} from '../types';
import { adminService } from '../services/adminService';
import { toast } from './useToastStore';
import { adminWriteErrorMessage } from '../utils/adminWriteError';
import { logger } from '../utils/logger';
import type { AdminPrimaryGroupId } from '../config/adminSections';
import { safeStorage } from '../utils/safeStorage';

/**
 * বাংলা মন্তব্য: লেভেল ০ ওভারভিউ মেট্রিক্সের জন্য ৩-মিনিটের Stale-While-Revalidate (SWR) TTL।
 * এর ফলে বারবার ওভারভিউয়ে ফিরলে অপ্রয়োজনীয় এজ API কল হয় না এবং ফ্রি-টিয়ার ব্যান্ডউইথ বাঁচে।
 * আর লেভেল ১/২ গ্রুপ হাবে ঢুকলে কেবল ওই গ্রুপের কালেকশন অন-ডিমান্ডে রিফ্রেশ হয়।
 */
export const ADMIN_OVERVIEW_SWR_TTL_MS = 3 * 60 * 1000;
export const ADMIN_GROUP_SWR_TTL_MS = 60 * 1000;
const OVERVIEW_SYNC_TS_KEY = 'supremeai_studio_admin_overview_sync_at';

const MCP_SERVICES_KEY = 'supremeai_studio_mcp_services';
const SWARM_KEY = 'supremeai_studio_swarm_workers';
const QUEUE_KEY = 'supremeai_studio_queue_jobs';
const SCHEMA_KEY = 'supremeai_studio_schema_tables';
const GATEWAY_KEY = 'supremeai_studio_gateway_routes';
const SECURITY_KEY = 'supremeai_studio_security_events';
const BLOCKED_IPS_KEY = 'supremeai_studio_blocked_ips';
const AUDIT_KEY = 'supremeai_studio_audit_records';
const CUSTOMERS_KEY = 'supremeai_studio_customers';

interface BlockedIpRecord {
  ip: string;
  reason: string;
  date: string;
}

/** বাংলা মন্তব্য: কোন কালেকশন কবে লাইভ সার্ভার থেকে সফলভাবে এসেছে — ব্যাজের সত্যের উৎস। */
export type AdminCollectionKey =
  | 'customers'
  | 'blockedIps'
  | 'audit'
  | 'swarm'
  | 'queue'
  | 'schema'
  | 'gateway'
  | 'security'
  | 'mcpServices';

/** বাংলা মন্তব্য: প্রতিটি প্রাইমারি গ্রুপ (Level 1/2) কেবল নিজের ডোমেইনের এন্ডপয়েন্ট রিফ্রেশ করে। */
export const ADMIN_GROUP_COLLECTIONS: Record<AdminPrimaryGroupId, readonly AdminCollectionKey[]> = {
  monitor: ['mcpServices'],
  users: ['customers'],
  ai: ['swarm', 'queue', 'gateway'],
  govern: ['security', 'blockedIps', 'audit'],
  delivery: ['schema'],
};

export interface AdminSyncOptions {
  /** true হলে SWR TTL উপেক্ষা করে সরাসরি সার্ভার থেকে নতুন ডেটা আনে */
  force?: boolean;
  /** 'overview' (Level 0, 3m SWR), নির্দিষ্ট প্রাইমারি গ্রুপ (Level 1/2), বা নির্দিষ্ট কালেকশন তালিকা */
  scope?: 'overview' | AdminPrimaryGroupId | readonly AdminCollectionKey[];
}

interface AdminState {
  mcpServices: McpTowerService[];
  isProbingCluster: boolean;
  swarmWorkers: SwarmWorker[];
  queueJobs: TaskQueueJob[];
  schemaTables: SchemaParityTable[];
  gatewayRoutes: LlmGatewayRoute[];
  securityEvents: SecurityEventLog[];
  blockedIps: BlockedIpRecord[];
  auditRecords: SystemAuditRecord[];
  customers: CustomerRecord[];

  /**
   * বাংলা মন্তব্য: প্রতিটি কালেকশন শেষ কবে লাইভ সার্ভার API থেকে সফলভাবে লোড হয়েছে
   * (epoch ms)। localStorage fallback ডেটা এখানে গণ্য নয় — ভিউগুলো DataSourceBadge
   * এর মাধ্যমে এই সত্য প্রকাশ করে, আগের মতো নিঃশর্ত "LIVE" দাবি নয়।
   */
  serverSyncedAt: Partial<Record<AdminCollectionKey, number>>;
  /** লেভেল ০ ওভারভিউ শেষ কবে সিঙ্ক হয়েছিল (SWR ৩-মিনিট TTL নির্ণায়ক) */
  lastOverviewSyncAt: number | null;
  /** ব্যাকগ্রাউন্ডে SWR রিভ্যালিডেশন চলছে কিনা */
  isOverviewRevalidating: boolean;
  /** শেষ সার্ভার সিঙ্ক ব্যর্থ হলে তার বার্তা (null = জানা ব্যর্থতা নেই) */
  lastSyncError: string | null;

  // MCP & Central Sync Operations
  fetchMcpServices: (options?: { force?: boolean }) => Promise<void>;
  fetchAdminSync: (options?: AdminSyncOptions) => Promise<void>;
  /** লেভেল ১/২ গ্রুপ হাবে প্রবেশ করলে কেবল ওই গ্রুপের লাইভ কালেকশন অন-ডিমান্ড রিফ্রেশ করে */
  fetchGroupCollections: (
    groupId: AdminPrimaryGroupId,
    options?: { force?: boolean }
  ) => Promise<void>;
  fetchAuditRecords: () => Promise<void>;
  rebootService: (serviceId: string) => Promise<void>;
  rebootAllServices: () => Promise<void>;
  probeCluster: () => Promise<void>;
  getMcpAlertCount: () => number;

  // Swarm & Tasks
  toggleSwarmWorker: (id: string) => void;
  scaleWorker: (id: string, delta: number) => void;
  retryQueueJob: (id: string) => void;
  retryAllDlq: () => void;
  clearCompletedJobs: () => void;

  // Schema & Gateway
  runParitySync: () => void;
  toggleFailover: (routeId: string) => void;
  updateGatewayPrice: (routeId: string, newPrice: number) => void;

  // Security & Audit
  addBlockedIp: (ip: string, reason: string) => void;
  removeBlockedIp: (ip: string) => void;

  // Customer Management
  addCustomer: (newCust: Omit<CustomerRecord, 'id' | 'joinedDate' | 'lastActive'>) => void;
  updateCustomer: (id: string, updates: Partial<CustomerRecord>) => void;
  deleteCustomer: (id: string) => void;
}

export const useAdminStore = create<AdminState>((set, get) => {
  // বাংলা মন্তব্য: ব্যাকএন্ড ব্যর্থ হলে optimistic বদল ফিরিয়ে আনা — মিথ্যা "সফল" নয়।
  const rollback = <K extends 'swarmWorkers' | 'queueJobs' | 'blockedIps'>(
    storageKey: string,
    previous: AdminState[K],
    field: K
  ) => {
    safeStorage.setItem(storageKey, JSON.stringify(previous));
    set({ [field]: previous } as Pick<AdminState, K>);
  };
  // Helpers to read from localStorage with fallbacks
  const getInitialStorage = <T>(key: string, fallback: T): T => {
    try {
      const saved = safeStorage.getItem(key);
      if (saved) return JSON.parse(saved);
    } catch (error) {
      logger.debug('useAdminStore: suppressed non-fatal error', error);
    }
    return fallback;
  };

  const initialMcpServices = getInitialStorage<McpTowerService[]>(MCP_SERVICES_KEY, []);
  const initialSwarmWorkers = getInitialStorage<SwarmWorker[]>(SWARM_KEY, []);
  const initialQueueJobs = getInitialStorage<TaskQueueJob[]>(QUEUE_KEY, []);
  const initialSchemaTables = getInitialStorage<SchemaParityTable[]>(SCHEMA_KEY, []);
  const initialGatewayRoutes = getInitialStorage<LlmGatewayRoute[]>(GATEWAY_KEY, []);
  const initialSecurityLogs = getInitialStorage<SecurityEventLog[]>(SECURITY_KEY, []);
  const initialBlockedIps = getInitialStorage<BlockedIpRecord[]>(BLOCKED_IPS_KEY, []);
  const initialAuditRecords = getInitialStorage<SystemAuditRecord[]>(AUDIT_KEY, []);
  const initialCustomers = getInitialStorage<CustomerRecord[]>(CUSTOMERS_KEY, []);
  const initialOverviewSyncAt = (() => {
    try {
      const raw = safeStorage.getItem(OVERVIEW_SYNC_TS_KEY);
      if (!raw) return null;
      const parsed = Number(raw);
      return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    } catch {
      return null;
    }
  })();

  // বাংলা মন্তব্য: একই সময়ে একাধিক কম্পোনেন্ট মাউন্ট হলে ডুপ্লিকেট নেটওয়ার্ক রিকোয়েস্ট আটকায়।
  let inFlightOverviewPromise: Promise<void> | null = null;
  const inFlightCollectionPromises = new Map<string, Promise<void>>();

  const hasWarmCachedCollections = (state: AdminState): boolean =>
    state.customers.length > 0 ||
    state.mcpServices.length > 0 ||
    state.gatewayRoutes.length > 0 ||
    state.swarmWorkers.length > 0 ||
    state.queueJobs.length > 0 ||
    state.securityEvents.length > 0 ||
    state.schemaTables.length > 0;

  const ALL_SYNC_COLLECTIONS: readonly Exclude<AdminCollectionKey, 'mcpServices'>[] = [
    'customers',
    'blockedIps',
    'audit',
    'swarm',
    'queue',
    'schema',
    'gateway',
    'security',
  ];

  // বাংলা মন্তব্য: কেবল নির্দিষ্ট কালেকশন সাবসেট (বা ওভারভিউয়ের সবগুলো) ফেচ করে ব্যান্ডউইথ সাশ্রয় করে।
  const runCollectionsFetch = async (
    keys: readonly AdminCollectionKey[],
    options?: { markOverview?: boolean; forceMcp?: boolean }
  ): Promise<void> => {
    const uniqueKeys = Array.from(new Set(keys));
    if (uniqueKeys.length === 0) return;

    const tasks: Array<Promise<{ key: AdminCollectionKey; ok: boolean; error?: string }>> =
      uniqueKeys.map(async (key) => {
        try {
          switch (key) {
            case 'customers': {
              const val = await adminService.fetchCustomers();
              if (Array.isArray(val)) {
                safeStorage.setItem(CUSTOMERS_KEY, JSON.stringify(val));
                set({ customers: val });
                return { key, ok: true };
              }
              return { key, ok: false };
            }
            case 'blockedIps': {
              const val = await adminService.fetchBlockedIps();
              if (Array.isArray(val)) {
                safeStorage.setItem(BLOCKED_IPS_KEY, JSON.stringify(val));
                set({ blockedIps: val });
                return { key, ok: true };
              }
              return { key, ok: false };
            }
            case 'audit': {
              const val = await adminService.fetchAuditRecords();
              if (Array.isArray(val)) {
                safeStorage.setItem(AUDIT_KEY, JSON.stringify(val));
                set({ auditRecords: val });
                return { key, ok: true };
              }
              return { key, ok: false };
            }
            case 'swarm': {
              const val = await adminService.fetchSwarmWorkers();
              if (Array.isArray(val)) {
                safeStorage.setItem(SWARM_KEY, JSON.stringify(val));
                set({ swarmWorkers: val });
                return { key, ok: true };
              }
              return { key, ok: false };
            }
            case 'queue': {
              const val = await adminService.fetchQueueJobs();
              if (Array.isArray(val)) {
                safeStorage.setItem(QUEUE_KEY, JSON.stringify(val));
                set({ queueJobs: val });
                return { key, ok: true };
              }
              return { key, ok: false };
            }
            case 'schema': {
              const val = await adminService.fetchSchemaParity();
              if (Array.isArray(val)) {
                safeStorage.setItem(SCHEMA_KEY, JSON.stringify(val));
                set({ schemaTables: val });
                return { key, ok: true };
              }
              return { key, ok: false };
            }
            case 'gateway': {
              const val = await adminService.fetchLlmGatewayRoutes();
              if (Array.isArray(val?.routes)) {
                safeStorage.setItem(GATEWAY_KEY, JSON.stringify(val.routes));
                set({ gatewayRoutes: val.routes });
                return { key, ok: true };
              }
              return { key, ok: false };
            }
            case 'security': {
              const val = await adminService.fetchSecurityEvents();
              if (Array.isArray(val)) {
                safeStorage.setItem(SECURITY_KEY, JSON.stringify(val));
                set({ securityEvents: val });
                return { key, ok: true };
              }
              return { key, ok: false };
            }
            case 'mcpServices': {
              const val = await adminService.fetchMcpServices({
                force: Boolean(options?.forceMcp),
              });
              if (Array.isArray(val) && val.length > 0) {
                safeStorage.setItem(MCP_SERVICES_KEY, JSON.stringify(val));
                set({ mcpServices: val });
                return { key, ok: true };
              }
              return { key, ok: false };
            }
          }
        } catch (err) {
          return { key, ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      });

    const settled = await Promise.all(tasks);
    const nowMs = Date.now();
    const collectedSync: Partial<Record<AdminCollectionKey, number>> = {};
    const syncErrors: string[] = [];

    for (const item of settled) {
      if (item.ok) {
        collectedSync[item.key] = nowMs;
      } else if (item.error) {
        syncErrors.push(`${item.key}: ${item.error}`);
      }
    }

    const anySucceeded = Object.keys(collectedSync).length > 0;
    if (options?.markOverview && anySucceeded) {
      try {
        safeStorage.setItem(OVERVIEW_SYNC_TS_KEY, String(nowMs));
      } catch {
        // Ignore storage quota errors
      }
    }

    set((state) => ({
      serverSyncedAt: { ...state.serverSyncedAt, ...collectedSync },
      lastOverviewSyncAt: options?.markOverview && anySucceeded ? nowMs : state.lastOverviewSyncAt,
      lastSyncError: syncErrors.length > 0 ? syncErrors.join('; ') : null,
    }));
  };

  return {
    mcpServices: initialMcpServices,
    isProbingCluster: false,
    swarmWorkers: initialSwarmWorkers,
    queueJobs: initialQueueJobs,
    schemaTables: initialSchemaTables,
    gatewayRoutes: initialGatewayRoutes,
    securityEvents: initialSecurityLogs,
    blockedIps: initialBlockedIps,
    auditRecords: initialAuditRecords,
    customers: initialCustomers,
    serverSyncedAt: {},
    lastOverviewSyncAt: initialOverviewSyncAt,
    isOverviewRevalidating: false,
    lastSyncError: null,

    fetchMcpServices: async (options) => {
      const { serverSyncedAt, mcpServices } = get();
      const lastMcpSync = serverSyncedAt.mcpServices;
      // বাংলা মন্তব্য: ৩-মিনিট SWR TTL-এর ভেতরে ক্যাশড MCP সার্ভিস থাকলে ডুপ্লিকেট এজ কল এড়ানো হয়।
      if (
        !options?.force &&
        lastMcpSync &&
        mcpServices.length > 0 &&
        Date.now() - lastMcpSync < ADMIN_OVERVIEW_SWR_TTL_MS
      ) {
        return;
      }
      try {
        const services = await adminService.fetchMcpServices(options);
        if (services && services.length > 0) {
          safeStorage.setItem(MCP_SERVICES_KEY, JSON.stringify(services));
          set((state) => ({
            mcpServices: services,
            serverSyncedAt: { ...state.serverSyncedAt, mcpServices: Date.now() },
            lastSyncError: null,
          }));
        }
      } catch (err) {
        logger.warn('MCP tower fetch failed, using cached/mock telemetry:', err);
        set({
          lastSyncError:
            err instanceof Error ? err.message : 'MCP tower fetch failed (using cached data).',
        });
      }
    },

    fetchAuditRecords: async () => {
      try {
        const records = await adminService.fetchAuditRecords();
        if (records && records.length > 0) {
          safeStorage.setItem(AUDIT_KEY, JSON.stringify(records));
          set((state) => ({
            auditRecords: records,
            serverSyncedAt: { ...state.serverSyncedAt, audit: Date.now() },
            lastSyncError: null,
          }));
        }
      } catch (error) {
        logger.debug('useAdminStore: suppressed non-fatal error', error);
        set({
          lastSyncError: error instanceof Error ? error.message : 'Audit records fetch failed.',
        });
      }
    },

    fetchAdminSync: async (options) => {
      const scope = options?.scope ?? 'overview';
      const force = Boolean(options?.force);

      // লেভেল ১/২: নির্দিষ্ট গ্রুপ বা কালেকশন তালিকা দিলে কেবল ওই অংশই অন-ডিমান্ড রিফ্রেশ হবে
      if (Array.isArray(scope)) {
        const scopedKeys = scope as readonly AdminCollectionKey[];
        const state = get();
        const now = Date.now();
        const dueKeys: AdminCollectionKey[] = force
          ? [...scopedKeys]
          : scopedKeys.filter((k) => {
              const ts = state.serverSyncedAt[k];
              return !ts || now - ts >= ADMIN_GROUP_SWR_TTL_MS;
            });
        if (dueKeys.length === 0) return;
        const batchKey = dueKeys.slice().sort().join(',');
        const existing = inFlightCollectionPromises.get(batchKey);
        if (existing) return existing;
        const job = runCollectionsFetch(dueKeys, { forceMcp: force }).finally(() => {
          inFlightCollectionPromises.delete(batchKey);
        });
        inFlightCollectionPromises.set(batchKey, job);
        return job;
      }

      if (scope !== 'overview') {
        return get().fetchGroupCollections(scope as AdminPrimaryGroupId, { force });
      }

      // লেভেল ০ (Overview): ৩-মিনিটের SWR ক্যাশ (fresh -> skip, stale + warm cache -> background revalidate)
      const state = get();
      const now = Date.now();
      const lastSync = state.lastOverviewSyncAt;
      const isFresh = Boolean(lastSync && now - lastSync < ADMIN_OVERVIEW_SWR_TTL_MS);

      if (!force && isFresh) {
        return;
      }

      if (inFlightOverviewPromise) {
        return inFlightOverviewPromise;
      }

      const executeOverviewSync = async () => {
        try {
          await runCollectionsFetch(ALL_SYNC_COLLECTIONS, { markOverview: true });
        } catch (err) {
          logger.warn('Admin central sync failed, keeping local cache:', err);
        } finally {
          inFlightOverviewPromise = null;
          set({ isOverviewRevalidating: false });
        }
      };

      // Stale-While-Revalidate: পুরোনো ক্যাশডেটা থাকলে সাথে সাথে UI দেখিয়ে ব্যাকগ্রাউন্ডে রিভ্যালিডেট করে
      if (!force && lastSync && hasWarmCachedCollections(state)) {
        set({ isOverviewRevalidating: true });
        inFlightOverviewPromise = executeOverviewSync();
        return;
      }

      inFlightOverviewPromise = executeOverviewSync();
      return inFlightOverviewPromise;
    },

    fetchGroupCollections: async (groupId, options) => {
      const targetKeys = ADMIN_GROUP_COLLECTIONS[groupId];
      if (!targetKeys || targetKeys.length === 0) return;
      const force = Boolean(options?.force);
      const state = get();
      const now = Date.now();

      // বাংলা মন্তব্য: গ্রুপ হাবে ঢুকলে কেবল ওই গ্রুপের কালেকশন (৬০ সেকেন্ড TTL বা force) রিফ্রেশ হয়।
      const dueKeys = force
        ? targetKeys
        : targetKeys.filter((k) => {
            const ts = state.serverSyncedAt[k];
            return !ts || now - ts >= ADMIN_GROUP_SWR_TTL_MS;
          });
      if (dueKeys.length === 0) return;

      const batchKey = `group:${groupId}:${dueKeys.join(',')}`;
      const existing = inFlightCollectionPromises.get(batchKey);
      if (existing) return existing;

      const job = runCollectionsFetch(dueKeys, { forceMcp: force }).finally(() => {
        inFlightCollectionPromises.delete(batchKey);
      });
      inFlightCollectionPromises.set(batchKey, job);
      return job;
    },

    rebootService: async (serviceId: string) => {
      set((state) => ({
        mcpServices: state.mcpServices.map((s) =>
          s.id === serviceId ? { ...s, status: 'rebooting' } : s
        ),
      }));

      try {
        const rebooted = await adminService.rebootMcpService(serviceId);
        if (rebooted) {
          set((state) => {
            const updated = state.mcpServices.map((s) => (s.id === serviceId ? rebooted : s));
            safeStorage.setItem(MCP_SERVICES_KEY, JSON.stringify(updated));
            return { mcpServices: updated };
          });
          toast.success('Service Rebooted', `${serviceId} successfully recovered.`);
          return;
        }
        throw new Error('Reboot returned no service');
      } catch (err) {
        logger.warn('Backend reboot failed:', err);
        // Restore truthful state from backend instead of faking success.
        try {
          await get().fetchMcpServices({ force: true });
        } catch (error) {
          logger.debug('useAdminStore: suppressed non-fatal error', error);
        }
        toast.error(
          'Reboot Failed',
          `${serviceId} could not be restarted: ${(err as Error)?.message || err}`
        );
      }
    },

    rebootAllServices: async () => {
      set((state) => ({
        mcpServices: state.mcpServices.map((s) =>
          s.status === 'unhealthy' || s.status === 'degraded' ? { ...s, status: 'rebooting' } : s
        ),
      }));

      try {
        const services = await adminService.rebootAllMcpServices();
        if (services && services.length > 0) {
          safeStorage.setItem(MCP_SERVICES_KEY, JSON.stringify(services));
          set({ mcpServices: services });
          toast.success('Cluster Recovered', 'All degraded services brought back online.');
          return;
        }
        throw new Error('Cluster reboot returned no services');
      } catch (err) {
        logger.warn('Backend cluster reboot failed:', err);
        try {
          await get().fetchMcpServices({ force: true });
        } catch (error) {
          logger.debug('useAdminStore: suppressed non-fatal error', error);
        }
        toast.error('Cluster Reboot Failed', (err as Error)?.message || String(err));
      }
    },

    probeCluster: async () => {
      set({ isProbingCluster: true });
      try {
        const services = await adminService.probeMcpCluster();
        if (services && services.length > 0) {
          safeStorage.setItem(MCP_SERVICES_KEY, JSON.stringify(services));
          set((state) => ({
            mcpServices: services,
            serverSyncedAt: { ...state.serverSyncedAt, mcpServices: Date.now() },
            lastSyncError: null,
          }));
          toast.info('Cluster Health Probed', 'Active ping latency and memory stats updated.');
        }
      } catch (err) {
        logger.warn('Probe failed:', err);
        toast.error('Probe Failed', (err as Error)?.message || String(err));
      } finally {
        setTimeout(() => set({ isProbingCluster: false }), 500);
      }
    },

    getMcpAlertCount: () => {
      const { mcpServices } = get();
      return mcpServices.filter((s) => s.status === 'unhealthy' || s.status === 'degraded').length;
    },

    toggleSwarmWorker: (id: string) => {
      const prev = get().swarmWorkers;
      set((state) => {
        const updated = state.swarmWorkers.map((w) =>
          w.id === id
            ? { ...w, status: w.status === 'active' ? ('paused' as const) : ('active' as const) }
            : w
        );
        safeStorage.setItem(SWARM_KEY, JSON.stringify(updated));
        return { swarmWorkers: updated };
      });
      adminService
        .toggleSwarmWorker(id)
        .then(() => {
          void get().fetchAuditRecords();
          toast.info('Swarm Worker Updated', 'Worker state modified.');
        })
        .catch((err) => {
          rollback(SWARM_KEY, prev, 'swarmWorkers');
          toast.error('ওয়ার্কার বদলানো যায়নি', adminWriteErrorMessage(err, 'Worker toggle failed.'));
        });
    },

    scaleWorker: (id: string, delta: number) => {
      const prev = get().swarmWorkers;
      set((state) => {
        const updated = state.swarmWorkers.map((w) =>
          w.id === id
            ? { ...w, cpuPercent: Math.max(1, Math.min(95, Math.round(w.cpuPercent + delta * 4))) }
            : w
        );
        safeStorage.setItem(SWARM_KEY, JSON.stringify(updated));
        return { swarmWorkers: updated };
      });
      adminService.scaleSwarmWorker(id, delta).catch((err) => {
        rollback(SWARM_KEY, prev, 'swarmWorkers');
        toast.error('স্কেল করা যায়নি', adminWriteErrorMessage(err, 'Worker scale failed.'));
      });
    },

    retryQueueJob: (id: string) => {
      const prev = get().queueJobs;
      set((state) => {
        const updated = state.queueJobs.map((j) =>
          j.id === id
            ? { ...j, status: 'active' as const, attempts: 1, errorDetails: undefined }
            : j
        );
        safeStorage.setItem(QUEUE_KEY, JSON.stringify(updated));
        return { queueJobs: updated };
      });
      adminService
        .retryQueueJob(id)
        .then(() => {
          void get().fetchAuditRecords();
          toast.info('Job Re-queued', 'Task moved back to active ingestion queue.');
        })
        .catch((err) => {
          rollback(QUEUE_KEY, prev, 'queueJobs');
          toast.error('আবার চালানো যায়নি', adminWriteErrorMessage(err, 'Job retry failed.'));
        });
    },

    retryAllDlq: () => {
      const prev = get().queueJobs;
      set((state) => {
        const updated = state.queueJobs.map((j) =>
          j.status === 'dlq'
            ? { ...j, status: 'active' as const, attempts: 1, errorDetails: undefined }
            : j
        );
        safeStorage.setItem(QUEUE_KEY, JSON.stringify(updated));
        return { queueJobs: updated };
      });
      adminService
        .flushDlq()
        .then(() => {
          void get().fetchAuditRecords();
          toast.success('DLQ Reprocessed', 'All dead-letter jobs moved to active execution.');
        })
        .catch((err) => {
          rollback(QUEUE_KEY, prev, 'queueJobs');
          toast.error('DLQ চালানো যায়নি', adminWriteErrorMessage(err, 'DLQ flush failed.'));
        });
    },

    clearCompletedJobs: () => {
      const prev = get().queueJobs;
      set((state) => {
        const updated = state.queueJobs.filter((j) => j.status !== 'completed');
        safeStorage.setItem(QUEUE_KEY, JSON.stringify(updated));
        return { queueJobs: updated };
      });
      adminService
        .clearCompletedQueueJobs()
        .then(() => {
          void get().fetchAuditRecords();
          toast.info('Queue Cleaned', 'Completed tasks purged from history.');
        })
        .catch((err) => {
          rollback(QUEUE_KEY, prev, 'queueJobs');
          toast.error('কিউ পরিষ্কার হয়নি', adminWriteErrorMessage(err, 'Queue cleanup failed.'));
        });
    },

    runParitySync: async () => {
      try {
        const res = await adminService.syncSchemaParity();
        if (Array.isArray(res?.tables)) {
          safeStorage.setItem(SCHEMA_KEY, JSON.stringify(res.tables));
          set({ schemaTables: res.tables });
          void get().fetchAuditRecords();
        }
        toast.success(
          'Schema Parity Reached',
          'Database schemas aligned across dev and production.'
        );
      } catch (err) {
        toast.error(
          'Schema Sync Failed',
          err instanceof Error ? err.message : 'Unable to sync schema parity.'
        );
      }
    },

    toggleFailover: async (routeId: string) => {
      try {
        const routes = await adminService.toggleGatewayFailover(routeId);
        if (Array.isArray(routes) && routes.length > 0) {
          safeStorage.setItem(GATEWAY_KEY, JSON.stringify(routes));
          set({ gatewayRoutes: routes });
          void get().fetchAuditRecords();
        }
      } catch (err) {
        toast.error(
          'Failover Toggle Failed',
          err instanceof Error ? err.message : 'Unable to update route failover.'
        );
      }
    },

    updateGatewayPrice: async (routeId: string, newPrice: number) => {
      try {
        const routes = await adminService.updateGatewayPrice(routeId, newPrice);
        if (Array.isArray(routes) && routes.length > 0) {
          safeStorage.setItem(GATEWAY_KEY, JSON.stringify(routes));
          set({ gatewayRoutes: routes });
          void get().fetchAuditRecords();
        }
        toast.info('Route Updated', `Gateway route price updated to $${newPrice}/1M.`);
      } catch (err) {
        toast.error(
          'Price Update Failed',
          err instanceof Error ? err.message : 'Unable to update route price.'
        );
      }
    },

    addBlockedIp: (ip: string, reason: string) => {
      const prev = get().blockedIps;
      set((state) => {
        const updated = [{ ip, reason, date: 'Just now' }, ...state.blockedIps];
        safeStorage.setItem(BLOCKED_IPS_KEY, JSON.stringify(updated));
        return { blockedIps: updated };
      });
      adminService
        .blockIp(ip, reason)
        .then((blockedIps) => {
          safeStorage.setItem(BLOCKED_IPS_KEY, JSON.stringify(blockedIps));
          set({ blockedIps });
          void get().fetchAuditRecords();
          toast.warning('IP Blocked', `${ip} has been added to Gateway WAF blacklist.`);
        })
        .catch((err) => {
          rollback(BLOCKED_IPS_KEY, prev, 'blockedIps');
          toast.error('IP ব্লক হয়নি', adminWriteErrorMessage(err, 'Failed to block IP.'));
        });
    },

    removeBlockedIp: (ip: string) => {
      const prev = get().blockedIps;
      set((state) => {
        const updated = state.blockedIps.filter((b) => b.ip !== ip);
        safeStorage.setItem(BLOCKED_IPS_KEY, JSON.stringify(updated));
        return { blockedIps: updated };
      });
      adminService
        .unblockIp(ip)
        .then((blockedIps) => {
          safeStorage.setItem(BLOCKED_IPS_KEY, JSON.stringify(blockedIps));
          set({ blockedIps });
          void get().fetchAuditRecords();
          toast.info('IP Unblocked', `${ip} removed from WAF blacklist.`);
        })
        .catch((err) => {
          rollback(BLOCKED_IPS_KEY, prev, 'blockedIps');
          toast.error('IP আনব্লক হয়নি', adminWriteErrorMessage(err, 'Failed to unblock IP.'));
        });
    },

    addCustomer: (newCust) => {
      const prevCustomers = get().customers;
      const customer: CustomerRecord = {
        ...newCust,
        id: `cust_${String(Date.now()).slice(-4)}`,
        joinedDate: new Date().toISOString().slice(0, 10),
        lastActive: 'Just now',
      };
      set((state) => {
        const updated = [customer, ...state.customers];
        safeStorage.setItem(CUSTOMERS_KEY, JSON.stringify(updated));
        return { customers: updated };
      });
      adminService
        .createCustomer(newCust)
        .then((customers) => {
          safeStorage.setItem(CUSTOMERS_KEY, JSON.stringify(customers));
          set({ customers });
          void get().fetchAuditRecords();
          toast.success('Customer Created', `${customer.name} added to workspace.`);
        })
        .catch((err) => {
          safeStorage.setItem(CUSTOMERS_KEY, JSON.stringify(prevCustomers));
          set({ customers: prevCustomers });
          toast.error(
            'Customer Create Failed',
            err instanceof Error ? err.message : 'Unable to create customer.'
          );
        });
    },

    updateCustomer: (id: string, updates: Partial<CustomerRecord>) => {
      const prevCustomers = get().customers;
      set((state) => {
        const updated = state.customers.map((c) => (c.id === id ? { ...c, ...updates } : c));
        safeStorage.setItem(CUSTOMERS_KEY, JSON.stringify(updated));
        return { customers: updated };
      });
      adminService
        .updateCustomer(id, updates)
        .then((customers) => {
          safeStorage.setItem(CUSTOMERS_KEY, JSON.stringify(customers));
          set({ customers });
          void get().fetchAuditRecords();
          toast.info('Customer Updated', 'Profile changes saved.');
        })
        .catch((err) => {
          safeStorage.setItem(CUSTOMERS_KEY, JSON.stringify(prevCustomers));
          set({ customers: prevCustomers });
          toast.error(
            'Customer Update Failed',
            err instanceof Error ? err.message : 'Unable to update customer.'
          );
        });
    },

    deleteCustomer: (id: string) => {
      const prevCustomers = get().customers;
      set((state) => {
        const updated = state.customers.filter((c) => c.id !== id);
        safeStorage.setItem(CUSTOMERS_KEY, JSON.stringify(updated));
        return { customers: updated };
      });
      adminService
        .deleteCustomer(id)
        .then((customers) => {
          safeStorage.setItem(CUSTOMERS_KEY, JSON.stringify(customers));
          set({ customers });
          void get().fetchAuditRecords();
          toast.info('Customer Removed', 'Account purged from workspace.');
        })
        .catch((err) => {
          safeStorage.setItem(CUSTOMERS_KEY, JSON.stringify(prevCustomers));
          set({ customers: prevCustomers });
          toast.error(
            'Customer Delete Failed',
            err instanceof Error ? err.message : 'Unable to delete customer.'
          );
        });
    },
  };
});
