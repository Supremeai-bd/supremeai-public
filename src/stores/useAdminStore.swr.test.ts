import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminService } from '../services/adminService';
import {
  ADMIN_GROUP_SWR_TTL_MS,
  ADMIN_OVERVIEW_SWR_TTL_MS,
  useAdminStore,
} from './useAdminStore';

// বাংলা মন্তব্য: লেভেল ০ ওভারভিউয়ের ৩-মিনিট SWR TTL ক্যাশ এবং লেভেল ১/২ গ্রুপ-স্পেসিফিক
// অন-ডিমান্ড ফেচিং যাচাই করে — যেন এজ ব্যান্ডউইথ অপচয় না হয়।

describe('useAdminStore SWR & group-scoped on-demand caching', () => {
  const fetchCustomersSpy = vi.spyOn(adminService, 'fetchCustomers');
  const fetchBlockedIpsSpy = vi.spyOn(adminService, 'fetchBlockedIps');
  const fetchAuditRecordsSpy = vi.spyOn(adminService, 'fetchAuditRecords');
  const fetchSwarmWorkersSpy = vi.spyOn(adminService, 'fetchSwarmWorkers');
  const fetchQueueJobsSpy = vi.spyOn(adminService, 'fetchQueueJobs');
  const fetchSchemaParitySpy = vi.spyOn(adminService, 'fetchSchemaParity');
  const fetchLlmGatewayRoutesSpy = vi.spyOn(adminService, 'fetchLlmGatewayRoutes');
  const fetchSecurityEventsSpy = vi.spyOn(adminService, 'fetchSecurityEvents');
  const fetchMcpServicesSpy = vi.spyOn(adminService, 'fetchMcpServices');

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    fetchCustomersSpy.mockResolvedValue([
      {
        id: 'c-1',
        name: 'Amina',
        email: 'amina@acme.io',
        tier: 'Pro',
        status: 'active',
        mrr: 49,
        tokensUsed: 1000,
        tokenLimit: 100000,
        connectedRepos: 1,
        joinedDate: '2026-01-01',
        lastActive: 'now',
        region: 'Global',
      },
    ]);
    fetchBlockedIpsSpy.mockResolvedValue([]);
    fetchAuditRecordsSpy.mockResolvedValue([]);
    fetchSwarmWorkersSpy.mockResolvedValue([]);
    fetchQueueJobsSpy.mockResolvedValue([]);
    fetchSchemaParitySpy.mockResolvedValue([]);
    fetchLlmGatewayRoutesSpy.mockResolvedValue({ routes: [] });
    fetchSecurityEventsSpy.mockResolvedValue([]);
    fetchMcpServicesSpy.mockResolvedValue([
      {
        id: 'svc-1',
        name: 'gateway',
        displayName: 'API Gateway',
        category: 'core',
        endpoint: 'https://api.local',
        port: 443,
        status: 'healthy',
        latencyMs: 32,
        uptime: '99.9%',
        errorCount: 0,
        lastChecked: 'now',
      },
    ]);

    useAdminStore.setState({
      customers: [],
      mcpServices: [],
      swarmWorkers: [],
      queueJobs: [],
      schemaTables: [],
      gatewayRoutes: [],
      securityEvents: [],
      blockedIps: [],
      auditRecords: [],
      serverSyncedAt: {},
      lastOverviewSyncAt: null,
      isOverviewRevalidating: false,
      lastSyncError: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('serves Level 0 overview from 3-minute TTL cache without re-fetching edge endpoints', async () => {
    expect(ADMIN_OVERVIEW_SWR_TTL_MS).toBe(3 * 60 * 1000);

    // First sync populates cache
    await useAdminStore.getState().fetchAdminSync({ scope: 'overview' });
    expect(fetchCustomersSpy).toHaveBeenCalledTimes(1);
    expect(fetchSecurityEventsSpy).toHaveBeenCalledTimes(1);
    expect(useAdminStore.getState().lastOverviewSyncAt).not.toBeNull();

    // Second overview sync within 3 minutes is a pure cache hit (0 edge API calls)
    await useAdminStore.getState().fetchAdminSync({ scope: 'overview' });
    expect(fetchCustomersSpy).toHaveBeenCalledTimes(1);
    expect(fetchSecurityEventsSpy).toHaveBeenCalledTimes(1);

    // Explicit force: true bypasses TTL
    await useAdminStore.getState().fetchAdminSync({ scope: 'overview', force: true });
    expect(fetchCustomersSpy).toHaveBeenCalledTimes(2);
  });

  it('uses stale-while-revalidate in the background when Level 0 cache is older than 3 minutes', async () => {
    await useAdminStore.getState().fetchAdminSync({ scope: 'overview' });
    expect(fetchCustomersSpy).toHaveBeenCalledTimes(1);

    // Age cache beyond 3 minutes while keeping warm collections
    useAdminStore.setState({
      lastOverviewSyncAt: Date.now() - ADMIN_OVERVIEW_SWR_TTL_MS - 5_000,
    });

    // Returns immediately (SWR) and triggers background revalidation
    await useAdminStore.getState().fetchAdminSync({ scope: 'overview' });
    await vi.waitFor(() => {
      expect(fetchCustomersSpy).toHaveBeenCalledTimes(2);
      expect(useAdminStore.getState().isOverviewRevalidating).toBe(false);
    });
  });

  it('refreshes ONLY group-scoped collections on demand when navigating into Level 1/2 hubs', async () => {
    // Navigating into Users & Billing hub ONLY fetches customers (conserving the other 7 endpoints)
    await useAdminStore.getState().fetchGroupCollections('users', { force: true });
    expect(fetchCustomersSpy).toHaveBeenCalledTimes(1);
    expect(fetchSwarmWorkersSpy).not.toHaveBeenCalled();
    expect(fetchQueueJobsSpy).not.toHaveBeenCalled();
    expect(fetchLlmGatewayRoutesSpy).not.toHaveBeenCalled();
    expect(fetchSecurityEventsSpy).not.toHaveBeenCalled();
    expect(fetchMcpServicesSpy).not.toHaveBeenCalled();

    // Navigating into AI & Agents hub ONLY fetches swarm, queue, and gateway routes
    await useAdminStore.getState().fetchGroupCollections('ai', { force: true });
    expect(fetchSwarmWorkersSpy).toHaveBeenCalledTimes(1);
    expect(fetchQueueJobsSpy).toHaveBeenCalledTimes(1);
    expect(fetchLlmGatewayRoutesSpy).toHaveBeenCalledTimes(1);
    expect(fetchCustomersSpy).toHaveBeenCalledTimes(1);
    expect(fetchSecurityEventsSpy).not.toHaveBeenCalled();

    // Repeat entry within group TTL (60s) skips redundant fetch
    expect(ADMIN_GROUP_SWR_TTL_MS).toBe(60 * 1000);
    await useAdminStore.getState().fetchGroupCollections('ai');
    expect(fetchSwarmWorkersSpy).toHaveBeenCalledTimes(1);
  });
});
