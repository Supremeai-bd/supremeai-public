import { storedAuthUserIsAdmin } from '../utils/adminIdentity';
import { ADMIN_STEP_UP_HEADER } from '../shared/adminStepUp';
import type {
  ControlPlaneSafetyMode,
  SafetyGateContext,
  AdminStepUpMethod,
  AdminStepUpSession,
  TopologyActionRequest,
  TopologyActionResponse,
  DeepDiagnoseReport,
  McpToolDescriptor,
  McpToolExecutionResult,
  ReleaseVerificationItem,
  HarnessPipelineRun,
  HitlTicket,
  RemediationDagPlan,
  ExecutionPolicyRule,
  ActiveTakeoverSession,
  AutoHealerIncident,
  MemoryGovernanceEntry,
  QdrantCollectionStats,
  AstGraphMatch,
  ExternalAgentRecord,
  BridgeWorkOrder,
  KaggleKernelRun,
  DevToolsAuditReport,
  CrawlerJob,
  TelegramDispatchRecord,
  CronTaskItem,
  FinOpsMeshService,
  DataProvenance,
  McpHealthMonitorSnapshot,
  ProactiveHealthThresholds,
  GatewayTrafficPoint,
} from '../types/controlCenter';

// বাংলা মন্তব্য: স্টেপ-আপ টোকেন শুধুমাত্র ব্রাউজার মেমরিতে সংরক্ষিত হয় — localStorage বা sessionStorage-এ কখনো নয়।
let inMemoryStepUpSession: AdminStepUpSession | null = null;
const stepUpListeners = new Set<() => void>();

function notifyStepUpChange() {
  stepUpListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  });
}

export function getActiveStepUpSession(): AdminStepUpSession | null {
  if (!inMemoryStepUpSession) return null;
  const expiresMs = Date.parse(inMemoryStepUpSession.expiresAt);
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now() + 2000) {
    inMemoryStepUpSession = null;
    notifyStepUpChange();
    return null;
  }
  return inMemoryStepUpSession;
}

export function clearStepUpSession(): void {
  if (inMemoryStepUpSession !== null) {
    inMemoryStepUpSession = null;
    notifyStepUpChange();
  }
}

export function subscribeStepUpSession(listener: () => void): () => void {
  stepUpListeners.add(listener);
  return () => {
    stepUpListeners.delete(listener);
  };
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  // বাংলা মন্তব্য: localStorage ও sessionStorage থেকে নিরাপদে ইউজার এবং অ্যাডমিন টোকেন সংগ্রহ করা হচ্ছে।
  let token: string | null = null;
  try {
    if (typeof localStorage !== 'undefined') {
      token = localStorage.getItem('supremeai_access_token');
      if (!token) {
        const rawUser = localStorage.getItem('supremeai_auth_user');
        if (rawUser) {
          const parsed = JSON.parse(rawUser);
          if (typeof parsed?.token === 'string' && parsed.token.trim()) {
            token = parsed.token.trim();
          }
        }
      }
    }
  } catch {
    token = null;
  }
  let adminToken: string | null;
  try {
    adminToken =
      typeof sessionStorage !== 'undefined'
        ? sessionStorage.getItem('supremeai_admin_token')
        : null;

    // বাংলা মন্তব্য: লগইন করা ইউজার যদি অ্যাডমিন হন, তবে আলাদা পাসকি ছাড়াই তার টোকেনকে অ্যাডমিন কল-এ ব্রিজ করা হচ্ছে
    if (!adminToken && token && typeof localStorage !== 'undefined') {
      if (storedAuthUserIsAdmin(localStorage.getItem('supremeai_auth_user'))) {
        adminToken = token;
      }
    }
  } catch {
    adminToken = null;
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (adminToken) {
    headers['X-Admin-Token'] = adminToken;
  }
  const activeStepUp = getActiveStepUpSession();
  if (activeStepUp && !headers[ADMIN_STEP_UP_HEADER]) {
    headers[ADMIN_STEP_UP_HEADER] = activeStepUp.token;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const rawUser = localStorage.getItem('supremeai_auth_user');
      if (rawUser) {
        const parsed = JSON.parse(rawUser);
        if (parsed?.email) {
          headers['X-Admin-Email'] = String(parsed.email).trim().toLowerCase();
        }
      }
    }
  } catch {
    // ignore
  }

  const res = await fetch(url, { credentials: 'same-origin', ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 403 && data?.requiresStepUp) {
      clearStepUpSession();
    }
    throw new Error(data?.error || data?.detail || `HTTP ${res.status}`);
  }
  return data as T;
}

export const controlCenterService = {
  getActiveStepUpSession,
  clearStepUpSession,
  subscribeStepUpSession,

  async verifyAdminStepUp(method: AdminStepUpMethod, code: string): Promise<AdminStepUpSession> {
    const res = await requestJson<{ success: boolean; session: AdminStepUpSession }>(
      '/api/admin/control-plane/step-up/verify',
      {
        method: 'POST',
        body: JSON.stringify({ method, code }),
      }
    );
    if (!res?.session?.token) {
      throw new Error('Server did not return a valid step-up session.');
    }
    inMemoryStepUpSession = res.session;
    notifyStepUpChange();
    return res.session;
  },

  async executeTopologyAction(req: TopologyActionRequest): Promise<TopologyActionResponse> {
    const activeStepUp = getActiveStepUpSession();
    return requestJson<TopologyActionResponse>('/api/admin/control-plane/topology-action', {
      method: 'POST',
      headers: activeStepUp ? { [ADMIN_STEP_UP_HEADER]: activeStepUp.token } : undefined,
      body: JSON.stringify(req),
    });
  },
  async fetchOverview() {
    return requestJson<{
      safetyMode: ControlPlaneSafetyMode;
      mcpEndpoint: string;
      backendGateway: string;
      latestGithubCommit: {
        sha: string;
        message: string;
        author: string;
        date: string;
        provenance: DataProvenance;
      };
      latestDiagnose: DeepDiagnoseReport;
      pendingHitlCount: number;
      activeTakeoversCount: number;
      unclaimedBridgeCount: number;
      serviceHealthSummary?: McpHealthMonitorSnapshot['summary'] | null;
      trafficSummary?: {
        rpm: number;
        avgLatencyMs: number;
        errorRatePercent: number;
        totalRequests: number;
        history: GatewayTrafficPoint[];
      };
    }>('/api/admin/control-plane/overview');
  },

  async setSafetyMode(safetyMode: ControlPlaneSafetyMode, actor?: string) {
    return requestJson<{ success: boolean; safetyMode: ControlPlaneSafetyMode }>(
      '/api/admin/control-plane/safety-mode',
      { method: 'POST', body: JSON.stringify({ safetyMode, actor }) }
    );
  },

  async runDeepDiagnose(service: string = 'api', intent: string = 'is_healthy', actor?: string) {
    return requestJson<{ report: DeepDiagnoseReport }>('/api/admin/control-plane/deep-diagnose', {
      method: 'POST',
      body: JSON.stringify({ service, intent, actor }),
    });
  },

  async fetchMcpTools(refresh: boolean = false) {
    return requestJson<{
      tools: McpToolDescriptor[];
      provenance: DataProvenance;
      endpoint: string;
      warning?: string;
    }>(`/api/admin/control-plane/mcp-tools${refresh ? '?refresh=1' : ''}`);
  },

  async executeMcpTool(toolName: string, args: Record<string, unknown>, gate?: SafetyGateContext) {
    return requestJson<{ result: McpToolExecutionResult }>('/api/admin/control-plane/mcp-call', {
      method: 'POST',
      body: JSON.stringify({ toolName, arguments: args, ...gate }),
    });
  },

  async fetchReleaseGate() {
    return requestJson<{
      githubCommit: {
        sha: string;
        message: string;
        author: string;
        date: string;
        provenance: DataProvenance;
      };
      releases: ReleaseVerificationItem[];
      pipelines: HarnessPipelineRun[];
      releaseGateVerdict: 'GO' | 'NO_GO' | 'DEGRADED';
    }>('/api/admin/control-plane/release-gate');
  },

  async executeReleaseAction(
    action: 'restart' | 'redeploy' | 'rollback',
    service: string,
    rollbackTargetCommit?: string,
    gate?: SafetyGateContext
  ) {
    return requestJson<{
      success: boolean;
      dryRun: boolean;
      message: string;
      upstreamNote?: string;
    }>('/api/admin/control-plane/release-execute', {
      method: 'POST',
      body: JSON.stringify({ action, service, rollbackTargetCommit, ...gate }),
    });
  },

  async fetchHitlAndPolicies() {
    return requestJson<{
      tickets: HitlTicket[];
      plans: RemediationDagPlan[];
      policies: ExecutionPolicyRule[];
      takeoverSessions: ActiveTakeoverSession[];
      healerIncidents: AutoHealerIncident[];
    }>('/api/admin/control-plane/hitl');
  },

  async resolveHitlTicket(id: string, decision: 'approved' | 'rejected', gate?: SafetyGateContext) {
    return requestJson<{
      success: boolean;
      dryRun?: boolean;
      message?: string;
      tickets?: HitlTicket[];
    }>(`/api/admin/control-plane/hitl/${encodeURIComponent(id)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ decision, ...gate }),
    });
  },

  async generateRemediationPlan(service: string, failureLayer: string, actor?: string) {
    return requestJson<{ plan: RemediationDagPlan; plans: RemediationDagPlan[] }>(
      '/api/admin/control-plane/remediation-plan',
      { method: 'POST', body: JSON.stringify({ service, failureLayer, actor }) }
    );
  },

  async togglePolicyRule(id: string, gate?: SafetyGateContext) {
    return requestJson<{
      success: boolean;
      dryRun?: boolean;
      message?: string;
      policies?: ExecutionPolicyRule[];
    }>(`/api/admin/control-plane/policies/${encodeURIComponent(id)}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ ...gate }),
    });
  },

  async toggleTakeoverSession(id: string, actor?: string) {
    return requestJson<{ success: boolean; takeoverSessions: ActiveTakeoverSession[] }>(
      `/api/admin/control-plane/takeover/${encodeURIComponent(id)}`,
      { method: 'POST', body: JSON.stringify({ actor }) }
    );
  },

  async fetchMemoryAndGraph() {
    return requestJson<{
      provenance: DataProvenance;
      entries: MemoryGovernanceEntry[];
      collections: QdrantCollectionStats[];
      astMatches: AstGraphMatch[];
    }>('/api/admin/control-plane/memory');
  },

  async promoteMemoryEntry(
    id: string,
    status: 'candidate' | 'trusted' | 'quarantined',
    gate?: SafetyGateContext
  ) {
    return requestJson<{
      success: boolean;
      dryRun?: boolean;
      message?: string;
      entries?: MemoryGovernanceEntry[];
    }>('/api/admin/control-plane/memory/promote', {
      method: 'POST',
      body: JSON.stringify({ id, status, ...gate }),
    });
  },

  async learnMemoryFact(
    tier: 'episodic' | 'semantic' | 'procedural',
    fact: string,
    verifiedBy?: string
  ) {
    return requestJson<{ success: boolean; entries: MemoryGovernanceEntry[] }>(
      '/api/admin/control-plane/memory/learn',
      { method: 'POST', body: JSON.stringify({ tier, fact, verifiedBy }) }
    );
  },

  async wipeQuarantinedMemory(gate?: SafetyGateContext) {
    return requestJson<{
      success: boolean;
      dryRun?: boolean;
      removed?: number;
      message?: string;
      entries?: MemoryGovernanceEntry[];
    }>('/api/admin/control-plane/memory/wipe', {
      method: 'POST',
      body: JSON.stringify({ ...gate }),
    });
  },

  async queryCodebaseGraph(query: string) {
    return requestJson<{
      matches: AstGraphMatch[];
      provenance: DataProvenance;
      liveOutput?: string;
      liveStatus?: 'ok' | 'unavailable' | 'error';
    }>('/api/admin/control-plane/graph-query', { method: 'POST', body: JSON.stringify({ query }) });
  },

  async fetchExternalAgentsAndBridge() {
    return requestJson<{
      provenance: DataProvenance;
      agents: ExternalAgentRecord[];
      workOrders: BridgeWorkOrder[];
    }>('/api/admin/control-plane/external-agents');
  },

  async bridgeWorkAction(
    issueNumber: number,
    action: 'claim' | 'renew' | 'release',
    gate?: SafetyGateContext
  ) {
    return requestJson<{
      success: boolean;
      dryRun?: boolean;
      message?: string;
      workOrders?: BridgeWorkOrder[];
    }>(`/api/admin/control-plane/bridge/${issueNumber}/action`, {
      method: 'POST',
      body: JSON.stringify({ action, ...gate }),
    });
  },

  async fetchComputeAndBrowser() {
    return requestJson<{
      kaggleRuns: KaggleKernelRun[];
      devToolsAudits: DevToolsAuditReport[];
      crawlerJobs: CrawlerJob[];
    }>('/api/admin/control-plane/compute-browser');
  },

  async runDevToolsAudit(url: string) {
    return requestJson<{ report: DevToolsAuditReport; devToolsAudits: DevToolsAuditReport[] }>(
      '/api/admin/control-plane/devtools-audit',
      { method: 'POST', body: JSON.stringify({ url }) }
    );
  },

  async dispatchKaggleKernel(
    title: string,
    accelerator: 'T4x2' | 'P100' | 'TPU-v3-8',
    gate?: SafetyGateContext
  ) {
    return requestJson<{
      success: boolean;
      dryRun?: boolean;
      message?: string;
      kaggleRuns?: KaggleKernelRun[];
    }>('/api/admin/control-plane/kaggle-dispatch', {
      method: 'POST',
      body: JSON.stringify({ title, accelerator, ...gate }),
    });
  },

  async fetchFinOpsAndOmnichannel() {
    return requestJson<{
      finOpsMesh: FinOpsMeshService[];
      telegramLogs: TelegramDispatchRecord[];
      cronTasks: CronTaskItem[];
    }>('/api/admin/control-plane/finops-omnichannel');
  },

  async dispatchTelegram(message: string, gate?: SafetyGateContext) {
    return requestJson<{
      success: boolean;
      dryRun?: boolean;
      message?: string;
      telegramLogs?: TelegramDispatchRecord[];
    }>('/api/admin/control-plane/telegram-dispatch', {
      method: 'POST',
      body: JSON.stringify({ message, ...gate }),
    });
  },

  async triggerCronTask(id: string, gate?: SafetyGateContext) {
    return requestJson<{
      success: boolean;
      dryRun?: boolean;
      message?: string;
      cronTasks?: CronTaskItem[];
    }>(`/api/admin/control-plane/cron/${encodeURIComponent(id)}/trigger`, {
      method: 'POST',
      body: JSON.stringify({ ...gate }),
    });
  },

  async fetchServiceHealth(refresh: boolean = false) {
    return requestJson<{
      snapshot: McpHealthMonitorSnapshot;
      traffic: {
        rpm: number;
        avgLatencyMs: number;
        errorRatePercent: number;
        totalRequests: number;
        history: GatewayTrafficPoint[];
      };
    }>(`/api/admin/control-plane/service-health${refresh ? '?refresh=1' : ''}`);
  },

  async probeServiceHealth(actor?: string) {
    return requestJson<{
      snapshot: McpHealthMonitorSnapshot;
      traffic: {
        rpm: number;
        avgLatencyMs: number;
        errorRatePercent: number;
        totalRequests: number;
        history: GatewayTrafficPoint[];
      };
    }>('/api/admin/control-plane/service-health/probe', {
      method: 'POST',
      body: JSON.stringify({ actor }),
    });
  },

  async updateHealthThresholds(thresholds: Partial<ProactiveHealthThresholds>, actor?: string) {
    return requestJson<{ success: boolean; thresholds: ProactiveHealthThresholds }>(
      '/api/admin/control-plane/service-health/thresholds',
      {
        method: 'POST',
        body: JSON.stringify({ ...thresholds, actor }),
      }
    );
  },

  async fetchEcosystemDiagnostics(fresh: boolean = false) {
    return requestJson<import('../types/controlCenter').EcosystemDiagnosticsReport>(
      `/api/admin/control-plane/ecosystem-diagnostics${fresh ? '?fresh=1' : ''}`
    );
  },
};
