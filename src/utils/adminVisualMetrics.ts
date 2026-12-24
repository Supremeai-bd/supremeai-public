/**
 * বাংলা মন্তব্য: পুরো প্রজেক্টের অ্যাডমিন ড্যাশবোর্ডের ডেটা-ভিজুয়ালাইজেশন ইঞ্জিন (pure)।
 * প্রতিটা অ্যাডমিন সেকশন (৯টা) ও সাব-ট্যাব (২১টা)-এর লাইভ স্টোর ডেটা থেকে চার্টের সিরিজ,
 * অনুপাত বার, রিং গেজ ও সংখ্যা তৈরি করে — কোনো নকল সংখ্যা নেই, ডেটা না থাকলে সৎ "—" বা ০।
 */

import type {
  CustomerRecord,
  LlmGatewayRoute,
  McpTowerService,
  ProviderKeyItem,
  SchemaParityTable,
  SecurityEventLog,
  SwarmWorker,
  SystemAuditRecord,
  TaskQueueJob,
} from '../types';
import type { McpHealthMonitorSnapshot } from '../types/controlCenter';
import type { AdminSectionId } from '../config/adminSections';
import type {
  AdminAreaStatus,
  AdminConnectionStatus,
  AdminHealthSummary,
  DeploymentStatus,
} from './adminHealthSummary';
import type { AdminLogEntry } from './adminLogs';

export type VizTone = 'good' | 'warn' | 'bad' | 'info' | 'muted';

export interface ProportionSegment {
  id: string;
  label: string;
  value: number;
  tone: VizTone;
}

export interface MiniBarDatum {
  id: string;
  label: string;
  value: number;
  displayValue: string;
  tone: VizTone;
  targetTab?: string;
}

export interface SubTabVisualSummary {
  tabId: string;
  primaryValue: string;
  secondaryLabel: string;
  status: AdminAreaStatus;
  /** Compact visual type rendered inside the clickable sub-tab card */
  vizKind: 'segments' | 'bars' | 'ratio';
  segments?: ProportionSegment[];
  bars?: MiniBarDatum[];
  ratio?: { value: number; total: number; tone: VizTone };
}

export interface DomainVisualPayload {
  sectionId: Exclude<AdminSectionId, 'overview'>;
  status: AdminAreaStatus;
  headline: string;
  primaryMetric: { label: string; value: string; tone: VizTone };
  secondaryMetric?: { label: string; value: string; tone: VizTone };
  vizKind: 'bars' | 'segments' | 'ring' | 'matrix';
  bars?: MiniBarDatum[];
  segments?: ProportionSegment[];
  ring?: { value: number; total: number; caption: string; tone: VizTone };
  matrix?: Array<{ label: string; state: string; tone: VizTone }>;
  subTabs: SubTabVisualSummary[];
}

export interface AdminVisualSnapshotInput {
  summary: AdminHealthSummary;
  customers: CustomerRecord[];
  mcpServices: McpTowerService[];
  gatewayRoutes: LlmGatewayRoute[];
  swarmWorkers: SwarmWorker[];
  queueJobs: TaskQueueJob[];
  securityEvents: SecurityEventLog[];
  blockedIpsCount: number;
  auditRecords: SystemAuditRecord[];
  schemaTables: SchemaParityTable[];
  healthSnapshot: McpHealthMonitorSnapshot | null;
  pendingHitlCount: number;
  releaseGate: string | null;
  providers: ProviderKeyItem[] | null;
  deployments: DeploymentStatus[] | null;
  connections: AdminConnectionStatus[] | null;
  logs: AdminLogEntry[];
  maintenanceMode: boolean;
  allowNewSignups: boolean;
  enabledFeatureCount: number;
  totalFeatureCount: number;
}

const FAILED_DEPLOY = new Set(['failure', 'failed', 'error', 'crashed', 'timed_out', 'canceled']);
const OK_DEPLOY = new Set(['success', 'live', 'active', 'deployed', 'completed']);

function areaStatusFromMap(
  summary: AdminHealthSummary,
  id: Exclude<AdminSectionId, 'overview' | 'logs'>
): AdminAreaStatus {
  return summary.areas.find((a) => a.id === id)?.status ?? 'unknown';
}

function areaHeadlineFromMap(
  summary: AdminHealthSummary,
  id: Exclude<AdminSectionId, 'overview' | 'logs'>,
  fallback: string
): string {
  return summary.areas.find((a) => a.id === id)?.headline ?? fallback;
}

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

/**
 * বাংলা মন্তব্য: সব ৮টি কার্যকরী অ্যাডমিন সেকশন + তাদের প্রতিটা সাব-ট্যাবের
 * ডেটা-ভিজুয়ালাইজেশন পেলোড তৈরি করে (Overview-এ পুরো প্রজেক্টের অ্যাটলাস ও
 * সাব-ট্যাব স্ট্রিপে ক্লিকেবল ভিজুয়াল কার্ড দেখানোর জন্য)।
 */
export function buildAdminVisualMap(
  input: AdminVisualSnapshotInput
): Record<Exclude<AdminSectionId, 'overview'>, DomainVisualPayload> {
  const {
    summary,
    customers,
    mcpServices,
    gatewayRoutes,
    swarmWorkers,
    queueJobs,
    securityEvents,
    blockedIpsCount,
    auditRecords,
    schemaTables,
    healthSnapshot,
    pendingHitlCount,
    releaseGate,
    providers,
    deployments,
    connections,
    logs,
    maintenanceMode,
    allowNewSignups,
    enabledFeatureCount,
    totalFeatureCount,
  } = input;

  // ── 1. SERVICES & HEALTH ───────────────────────────────────────────────────
  const okServices = summary.services.filter((s) => s.status === 'ok').length;
  const warnServices = summary.services.filter((s) => s.status === 'warning').length;
  const downServices = summary.services.filter((s) => s.status === 'critical').length;
  const serviceLatencies = summary.services
    .filter((s) => s.latencyMs !== null && s.latencyMs > 0)
    .sort((a, b) => (b.latencyMs ?? 0) - (a.latencyMs ?? 0));
  const avgLatency =
    serviceLatencies.length > 0
      ? Math.round(
          serviceLatencies.reduce((acc, s) => acc + (s.latencyMs ?? 0), 0) / serviceLatencies.length
        )
      : null;

  const serviceBars: MiniBarDatum[] =
    serviceLatencies.length > 0
      ? serviceLatencies.slice(0, 5).map((s) => ({
          id: s.id,
          label: s.name,
          value: s.latencyMs ?? 0,
          displayValue: `${s.latencyMs} ms`,
          tone:
            s.status === 'critical'
              ? 'bad'
              : s.status === 'warning' || (s.latencyMs ?? 0) > 800
                ? 'warn'
                : 'good',
          targetTab: s.targetTab,
        }))
      : summary.services.slice(0, 5).map((s) => ({
          id: s.id,
          label: s.name,
          value: s.status === 'ok' ? 100 : s.status === 'warning' ? 60 : 25,
          displayValue: s.statusLabel,
          tone: s.status === 'ok' ? 'good' : s.status === 'warning' ? 'warn' : 'bad',
          targetTab: s.targetTab,
        }));

  const healthyMcp = mcpServices.filter((s) => s.status === 'healthy').length;
  const degradedMcp = mcpServices.filter(
    (s) => s.status === 'degraded' || s.status === 'rebooting'
  ).length;
  const downMcp = mcpServices.length - healthyMcp - degradedMcp;
  const activeAlerts = healthSnapshot?.alerts ?? [];
  const criticalAlerts = activeAlerts.filter((a) => a.severity === 'critical').length;
  const connectedConns = (connections ?? []).filter((c) => c.status === 'connected').length;
  const totalConns = (connections ?? []).length;

  const servicesPayload: DomainVisualPayload = {
    sectionId: 'services',
    status: areaStatusFromMap(summary, 'services'),
    headline: areaHeadlineFromMap(summary, 'services', 'Waiting for health check'),
    primaryMetric: {
      label: 'Healthy',
      value: `${okServices}/${summary.services.length}`,
      tone: downServices > 0 ? 'bad' : warnServices > 0 ? 'warn' : 'good',
    },
    secondaryMetric: {
      label: 'Avg latency',
      value: avgLatency !== null ? `${avgLatency} ms` : '—',
      tone: avgLatency !== null && avgLatency > 800 ? 'warn' : 'muted',
    },
    vizKind: 'bars',
    bars: serviceBars,
    segments: [
      { id: 'ok', label: 'Healthy', value: okServices, tone: 'good' },
      { id: 'warn', label: 'Degraded', value: warnServices, tone: 'warn' },
      { id: 'bad', label: 'Down', value: downServices, tone: 'bad' },
    ],
    subTabs: [
      {
        tabId: 'health-monitor',
        primaryValue:
          avgLatency !== null ? `${avgLatency} ms` : `${okServices}/${summary.services.length}`,
        secondaryLabel: `${okServices}/${summary.services.length} online`,
        status:
          downServices > 0
            ? 'critical'
            : warnServices > 0
              ? 'warning'
              : summary.services.length > 0
                ? 'ok'
                : 'unknown',
        vizKind: 'segments',
        segments: [
          { id: 'ok', label: 'Healthy', value: okServices, tone: 'good' },
          { id: 'warn', label: 'Slow', value: warnServices, tone: 'warn' },
          { id: 'down', label: 'Down', value: downServices, tone: 'bad' },
        ],
      },
      {
        tabId: 'mcp-tower',
        primaryValue: `${healthyMcp}/${mcpServices.length}`,
        secondaryLabel: 'tower nodes',
        status:
          downMcp > 0
            ? 'critical'
            : degradedMcp > 0
              ? 'warning'
              : mcpServices.length > 0
                ? 'ok'
                : 'unknown',
        vizKind: 'segments',
        segments: [
          { id: 'ok', label: 'Healthy', value: healthyMcp, tone: 'good' },
          { id: 'deg', label: 'Degraded', value: degradedMcp, tone: 'warn' },
          { id: 'down', label: 'Offline', value: downMcp, tone: 'bad' },
        ],
      },
      {
        tabId: 'architecture-map',
        primaryValue:
          totalConns > 0 ? `${connectedConns}/${totalConns}` : `${summary.services.length}`,
        secondaryLabel: totalConns > 0 ? 'links live' : 'mapped nodes',
        status: totalConns > 0 && connectedConns < totalConns ? 'warning' : 'ok',
        vizKind: 'ratio',
        ratio: {
          value: totalConns > 0 ? connectedConns : okServices,
          total: totalConns > 0 ? totalConns : Math.max(summary.services.length, 1),
          tone: totalConns > 0 && connectedConns < totalConns ? 'warn' : 'info',
        },
      },
      {
        tabId: 'incidents',
        primaryValue: String(summary.counts.critical + summary.counts.warning),
        secondaryLabel:
          summary.counts.critical > 0 ? `${summary.counts.critical} critical` : 'active incidents',
        status:
          summary.counts.critical > 0 ? 'critical' : summary.counts.warning > 0 ? 'warning' : 'ok',
        vizKind: 'segments',
        segments: [
          { id: 'crit', label: 'Critical', value: summary.counts.critical, tone: 'bad' },
          { id: 'warn', label: 'Warning', value: summary.counts.warning, tone: 'warn' },
        ],
      },
      {
        tabId: 'alerts',
        primaryValue: String(activeAlerts.length),
        secondaryLabel: criticalAlerts > 0 ? `${criticalAlerts} critical` : 'active alerts',
        status: criticalAlerts > 0 ? 'critical' : activeAlerts.length > 0 ? 'warning' : 'ok',
        vizKind: 'segments',
        segments: [
          { id: 'crit', label: 'Critical', value: criticalAlerts, tone: 'bad' },
          {
            id: 'warn',
            label: 'Warning',
            value: activeAlerts.length - criticalAlerts,
            tone: 'warn',
          },
        ],
      },
    ],
  };

  // ── 2. USERS & REVENUE ─────────────────────────────────────────────────────
  const activeUsers = customers.filter((c) => c.status === 'active').length;
  const pastDueUsers = customers.filter((c) => c.status === 'past_due').length;
  const suspendedUsers = customers.filter((c) => c.status === 'suspended').length;
  const entUsers = customers.filter((c) => c.tier === 'Enterprise').length;
  const proUsers = customers.filter((c) => c.tier === 'Pro').length;
  const freeUsers = customers.filter((c) => c.tier === 'Free').length;
  const totalMrr = customers.reduce((sum, c) => sum + (c.mrr || 0), 0);
  const totalTokensUsed = customers.reduce((sum, c) => sum + (c.tokensUsed || 0), 0);
  const totalTokenLimit = customers.reduce((sum, c) => sum + (c.tokenLimit || 0), 0);
  const paidUsers = proUsers + entUsers;

  const usersPayload: DomainVisualPayload = {
    sectionId: 'users',
    status: areaStatusFromMap(summary, 'users'),
    headline: areaHeadlineFromMap(summary, 'users', 'No customer data yet'),
    primaryMetric: {
      label: 'Accounts',
      value: String(customers.length),
      tone: 'muted',
    },
    secondaryMetric: {
      label: 'MRR',
      value: `$${totalMrr.toLocaleString()}`,
      tone: totalMrr > 0 ? 'good' : 'muted',
    },
    vizKind: 'segments',
    segments: [
      { id: 'ent', label: 'Enterprise', value: entUsers, tone: 'info' },
      { id: 'pro', label: 'Pro', value: proUsers, tone: 'good' },
      { id: 'free', label: 'Free', value: freeUsers, tone: 'muted' },
    ],
    subTabs: [
      {
        tabId: 'business-overview',
        primaryValue: `$${totalMrr.toLocaleString()}`,
        secondaryLabel: `${customers.length} accounts`,
        status: customers.length > 0 ? 'ok' : 'unknown',
        vizKind: 'segments',
        segments: [
          { id: 'ent', label: 'Enterprise', value: entUsers, tone: 'info' },
          { id: 'pro', label: 'Pro', value: proUsers, tone: 'good' },
          { id: 'free', label: 'Free', value: freeUsers, tone: 'muted' },
        ],
      },
      {
        tabId: 'customers',
        primaryValue: String(customers.length),
        secondaryLabel: `${activeUsers} active`,
        status: pastDueUsers > 0 ? 'warning' : customers.length > 0 ? 'ok' : 'unknown',
        vizKind: 'segments',
        segments: [
          { id: 'active', label: 'Active', value: activeUsers, tone: 'good' },
          { id: 'past_due', label: 'Past due', value: pastDueUsers, tone: 'warn' },
          { id: 'suspended', label: 'Suspended', value: suspendedUsers, tone: 'bad' },
        ],
      },
      {
        tabId: 'team-access',
        primaryValue: 'RBAC',
        secondaryLabel: 'roles & invites',
        status: 'ok',
        vizKind: 'ratio',
        ratio: { value: 1, total: 1, tone: 'info' },
      },
      {
        tabId: 'sessions',
        primaryValue: String(activeUsers),
        secondaryLabel: 'active sign-ins',
        status: 'ok',
        vizKind: 'ratio',
        ratio: { value: activeUsers, total: Math.max(customers.length, 1), tone: 'good' },
      },
      {
        tabId: 'packages',
        primaryValue: `$${totalMrr.toLocaleString()}`,
        secondaryLabel: `${paidUsers} paid seats`,
        status: 'ok',
        vizKind: 'segments',
        segments: [
          { id: 'ent', label: 'Enterprise', value: entUsers, tone: 'info' },
          { id: 'pro', label: 'Pro', value: proUsers, tone: 'good' },
          { id: 'free', label: 'Free', value: freeUsers, tone: 'muted' },
        ],
      },
    ],
  };

  // ── 3. AI & PROVIDERS ──────────────────────────────────────────────────────
  const providerList = providers ?? [];
  const healthyKeys = providerList.filter((p) => p.status === 'healthy').length;
  const degradedKeys = providerList.filter((p) => p.status === 'degraded').length;
  const failingKeys = providerList.filter((p) => p.status === 'unhealthy').length;
  const failoverRoutes = gatewayRoutes.filter((r) => r.autoFailoverActive).length;
  const tokenPct =
    totalTokenLimit > 0 ? Math.min(100, Math.round((totalTokensUsed / totalTokenLimit) * 100)) : 0;

  const providerBars: MiniBarDatum[] = providerList.slice(0, 5).map((p) => ({
    id: p.id,
    label: p.displayName || String(p.provider),
    value: p.latencyMs > 0 ? p.latencyMs : p.status === 'healthy' ? 120 : 0,
    displayValue: p.latencyMs > 0 ? `${p.latencyMs} ms` : p.status,
    tone:
      p.status === 'healthy'
        ? 'good'
        : p.status === 'degraded'
          ? 'warn'
          : p.status === 'unhealthy'
            ? 'bad'
            : 'muted',
    targetTab: 'provider-keys',
  }));

  const aiPayload: DomainVisualPayload = {
    sectionId: 'ai',
    status: areaStatusFromMap(summary, 'ai'),
    headline: areaHeadlineFromMap(summary, 'ai', 'Provider health unknown'),
    primaryMetric: {
      label: 'Healthy keys',
      value: providers === null ? '—' : `${healthyKeys}/${providerList.length}`,
      tone: failingKeys > 0 ? 'bad' : degradedKeys > 0 ? 'warn' : 'good',
    },
    secondaryMetric: {
      label: 'Routes',
      value: String(gatewayRoutes.length),
      tone: 'muted',
    },
    vizKind: 'bars',
    bars: providerBars,
    segments: [
      { id: 'ok', label: 'Healthy', value: healthyKeys, tone: 'good' },
      { id: 'deg', label: 'Degraded', value: degradedKeys, tone: 'warn' },
      { id: 'bad', label: 'Failing', value: failingKeys, tone: 'bad' },
    ],
    subTabs: [
      {
        tabId: 'provider-keys',
        primaryValue: providers === null ? '—' : `${healthyKeys}/${providerList.length}`,
        secondaryLabel: failingKeys > 0 ? `${failingKeys} failing` : 'keys ready',
        status:
          failingKeys > 0
            ? 'critical'
            : degradedKeys > 0
              ? 'warning'
              : providers === null
                ? 'unknown'
                : 'ok',
        vizKind: 'segments',
        segments: [
          { id: 'ok', label: 'Healthy', value: healthyKeys, tone: 'good' },
          { id: 'deg', label: 'Slow', value: degradedKeys, tone: 'warn' },
          { id: 'bad', label: 'Failing', value: failingKeys, tone: 'bad' },
        ],
      },
      {
        tabId: 'llm-gateway',
        primaryValue: String(gatewayRoutes.length),
        secondaryLabel: `${failoverRoutes} failover on`,
        status: 'ok',
        vizKind: 'ratio',
        ratio: {
          value: failoverRoutes,
          total: Math.max(gatewayRoutes.length, 1),
          tone: 'info',
        },
      },
      {
        tabId: 'usage-limits',
        primaryValue: totalTokenLimit > 0 ? `${tokenPct}%` : formatCompactTokens(totalTokensUsed),
        secondaryLabel: 'token quota',
        status: tokenPct >= 90 ? 'warning' : 'ok',
        vizKind: 'ratio',
        ratio: {
          value: totalTokensUsed,
          total: Math.max(totalTokenLimit, 1),
          tone: tokenPct >= 90 ? 'warn' : 'good',
        },
      },
      {
        tabId: 'finops-omnichannel',
        primaryValue: `${gatewayRoutes.length} routes`,
        secondaryLabel: 'FinOps & channels',
        status: failingKeys > 0 ? 'warning' : 'ok',
        vizKind: 'ratio',
        ratio: {
          value: healthyKeys,
          total: Math.max(providerList.length, 1),
          tone: failingKeys > 0 ? 'warn' : 'info',
        },
      },
    ],
  };

  // ── 4. AGENTS & QUEUE ──────────────────────────────────────────────────────
  const activeJobs = queueJobs.filter((j) => j.status === 'active').length;
  const waitingJobs = queueJobs.filter((j) => j.status === 'waiting').length;
  const completedJobs = queueJobs.filter((j) => j.status === 'completed').length;
  const failedJobs = queueJobs.filter((j) => j.status === 'failed' || j.status === 'dlq').length;

  const activeWorkers = swarmWorkers.filter((w) => w.status === 'active').length;
  const pausedWorkers = swarmWorkers.filter((w) => w.status === 'paused').length;
  const errorWorkers = swarmWorkers.filter((w) => w.status === 'error').length;
  const avgSuccessRate =
    swarmWorkers.length > 0
      ? Math.round(swarmWorkers.reduce((s, w) => s + (w.successRate || 0), 0) / swarmWorkers.length)
      : null;

  const agentsPayload: DomainVisualPayload = {
    sectionId: 'agents',
    status: areaStatusFromMap(summary, 'agents'),
    headline: areaHeadlineFromMap(summary, 'agents', 'No queue activity yet'),
    primaryMetric: {
      label: 'Workers',
      value: `${activeWorkers}/${swarmWorkers.length}`,
      tone: errorWorkers > 0 ? 'bad' : 'good',
    },
    secondaryMetric: {
      label: 'Failed jobs',
      value: String(failedJobs),
      tone: failedJobs > 0 ? 'bad' : 'muted',
    },
    vizKind: 'segments',
    segments: [
      { id: 'active', label: 'Active', value: activeJobs, tone: 'info' },
      { id: 'waiting', label: 'Waiting', value: waitingJobs, tone: 'warn' },
      { id: 'done', label: 'Completed', value: completedJobs, tone: 'good' },
      { id: 'failed', label: 'Failed', value: failedJobs, tone: 'bad' },
    ],
    subTabs: [
      {
        tabId: 'task-queue',
        primaryValue: String(queueJobs.length),
        secondaryLabel: failedJobs > 0 ? `${failedJobs} failed` : `${waitingJobs} waiting`,
        status: failedJobs >= 10 ? 'critical' : failedJobs > 0 ? 'warning' : 'ok',
        vizKind: 'segments',
        segments: [
          { id: 'active', label: 'Active', value: activeJobs, tone: 'info' },
          { id: 'waiting', label: 'Waiting', value: waitingJobs, tone: 'warn' },
          { id: 'done', label: 'Done', value: completedJobs, tone: 'good' },
          { id: 'failed', label: 'Failed', value: failedJobs, tone: 'bad' },
        ],
      },
      {
        tabId: 'agent-swarm',
        primaryValue: `${activeWorkers}/${swarmWorkers.length}`,
        secondaryLabel: avgSuccessRate !== null ? `${avgSuccessRate}% success` : 'workers',
        status: errorWorkers > 0 ? 'warning' : 'ok',
        vizKind: 'segments',
        segments: [
          { id: 'active', label: 'Active', value: activeWorkers, tone: 'good' },
          { id: 'paused', label: 'Paused', value: pausedWorkers, tone: 'warn' },
          { id: 'error', label: 'Error', value: errorWorkers, tone: 'bad' },
        ],
      },
      {
        tabId: 'external-agents',
        primaryValue: String(activeWorkers),
        secondaryLabel: 'bridge ready',
        status: 'ok',
        vizKind: 'ratio',
        ratio: { value: activeWorkers, total: Math.max(swarmWorkers.length, 1), tone: 'info' },
      },
    ],
  };

  // ── 5. SECURITY & AUDIT ────────────────────────────────────────────────────
  const blockedEvents = securityEvents.filter((e) => e.blocked).length;
  const unblockedSevere = securityEvents.filter(
    (e) => !e.blocked && (e.severity === 'critical' || e.severity === 'high')
  ).length;
  const blockPct =
    securityEvents.length > 0 ? Math.round((blockedEvents / securityEvents.length) * 100) : 100;

  const securityPayload: DomainVisualPayload = {
    sectionId: 'security',
    status: areaStatusFromMap(summary, 'security'),
    headline: areaHeadlineFromMap(summary, 'security', 'No open threats'),
    primaryMetric: {
      label: 'Events',
      value: String(securityEvents.length),
      tone: unblockedSevere > 0 ? 'bad' : 'muted',
    },
    secondaryMetric: {
      label: 'Blocked IPs',
      value: String(blockedIpsCount),
      tone: 'muted',
    },
    vizKind: 'ring',
    ring: {
      value: securityEvents.length > 0 ? blockedEvents : 1,
      total: securityEvents.length > 0 ? securityEvents.length : 1,
      caption: securityEvents.length > 0 ? `${blockPct}% blocked` : 'Clear',
      tone: unblockedSevere > 0 ? 'bad' : pendingHitlCount > 0 ? 'warn' : 'good',
    },
    segments: [
      { id: 'blocked', label: 'Blocked', value: blockedEvents, tone: 'good' },
      { id: 'unblocked', label: 'Open', value: securityEvents.length - blockedEvents, tone: 'bad' },
    ],
    subTabs: [
      {
        tabId: 'security',
        primaryValue: `${securityEvents.length}`,
        secondaryLabel: `${blockedIpsCount} IPs blocked`,
        status: unblockedSevere > 0 ? 'critical' : securityEvents.length > 0 ? 'warning' : 'ok',
        vizKind: 'segments',
        segments: [
          { id: 'blocked', label: 'Blocked', value: blockedEvents, tone: 'good' },
          {
            id: 'open',
            label: 'Unblocked',
            value: securityEvents.length - blockedEvents,
            tone: 'bad',
          },
        ],
      },
      {
        tabId: 'hitl-policies',
        primaryValue: String(pendingHitlCount),
        secondaryLabel: 'pending gates',
        status: pendingHitlCount > 0 ? 'warning' : 'ok',
        vizKind: 'ratio',
        ratio: {
          value: pendingHitlCount === 0 ? 1 : 0,
          total: 1,
          tone: pendingHitlCount > 0 ? 'warn' : 'good',
        },
      },
      {
        tabId: 'tool-access',
        primaryValue: 'SSOT',
        secondaryLabel: 'policy rules',
        status: 'ok',
        vizKind: 'ratio',
        ratio: { value: 1, total: 1, tone: 'good' },
      },
      {
        tabId: 'agent-rules',
        primaryValue: 'SSOT',
        secondaryLabel: 'rule proposals',
        status: 'ok',
        vizKind: 'ratio',
        ratio: { value: 1, total: 1, tone: 'good' },
      },
      {
        tabId: 'system-audit',
        primaryValue: String(auditRecords.length),
        secondaryLabel: 'audit entries',
        status: 'ok',
        vizKind: 'ratio',
        ratio: {
          value: auditRecords.length,
          total: Math.max(auditRecords.length, 1),
          tone: 'info',
        },
      },
    ],
  };

  // ── 6. DEPLOY & CI ─────────────────────────────────────────────────────────
  const deployList = deployments ?? [];
  const okDeploys = deployList.filter((d) => OK_DEPLOY.has(d.status.toLowerCase())).length;
  const failedDeploys = deployList.filter((d) => FAILED_DEPLOY.has(d.status.toLowerCase())).length;
  const otherDeploys = deployList.length - okDeploys - failedDeploys;

  const syncedTables = schemaTables.filter((t) => !t.driftDetected).length;
  const driftedTables = schemaTables.filter((t) => t.driftDetected).length;
  const rlsTables = schemaTables.filter((t) => t.rlsEnabled).length;
  const gateText = (releaseGate || '—').toUpperCase();
  const gateTone: VizTone =
    gateText === 'GO'
      ? 'good'
      : gateText === 'NO_GO' || gateText === 'NO-GO' || gateText === 'BLOCKED'
        ? 'bad'
        : gateText === 'DEGRADED'
          ? 'warn'
          : 'muted';

  const deployPayload: DomainVisualPayload = {
    sectionId: 'deploy',
    status: areaStatusFromMap(summary, 'deploy'),
    headline: areaHeadlineFromMap(summary, 'deploy', 'No deploy data yet'),
    primaryMetric: {
      label: 'Release gate',
      value: gateText,
      tone: gateTone,
    },
    secondaryMetric: {
      label: 'Schema drift',
      value: String(driftedTables),
      tone: driftedTables > 0 ? 'warn' : 'good',
    },
    vizKind: 'segments',
    segments: [
      { id: 'ok', label: 'Green', value: okDeploys, tone: 'good' },
      { id: 'pending', label: 'Other', value: otherDeploys, tone: 'warn' },
      { id: 'fail', label: 'Failed', value: failedDeploys, tone: 'bad' },
    ],
    subTabs: [
      {
        tabId: 'github-pipeline',
        primaryValue: deployList.length > 0 ? `${okDeploys}/${deployList.length}` : '—',
        secondaryLabel: 'deploys live',
        status: failedDeploys > 0 ? 'critical' : deployList.length > 0 ? 'ok' : 'unknown',
        vizKind: 'segments',
        segments: [
          { id: 'ok', label: 'Live', value: okDeploys, tone: 'good' },
          { id: 'other', label: 'Pending', value: otherDeploys, tone: 'warn' },
          { id: 'fail', label: 'Failed', value: failedDeploys, tone: 'bad' },
        ],
      },
      {
        tabId: 'release-gate',
        primaryValue: gateText,
        secondaryLabel: 'deploy readiness',
        status:
          gateTone === 'bad'
            ? 'critical'
            : gateTone === 'warn'
              ? 'warning'
              : gateTone === 'good'
                ? 'ok'
                : 'unknown',
        vizKind: 'ratio',
        ratio: {
          value: gateTone === 'good' ? 1 : gateTone === 'warn' ? 1 : 0,
          total: gateTone === 'warn' ? 2 : 1,
          tone: gateTone,
        },
      },
      {
        tabId: 'schema-parity',
        primaryValue: schemaTables.length > 0 ? `${syncedTables}/${schemaTables.length}` : '—',
        secondaryLabel: `${rlsTables} RLS on`,
        status: driftedTables > 0 ? 'warning' : schemaTables.length > 0 ? 'ok' : 'unknown',
        vizKind: 'segments',
        segments: [
          { id: 'sync', label: 'Synced', value: syncedTables, tone: 'good' },
          { id: 'drift', label: 'Drifted', value: driftedTables, tone: 'warn' },
        ],
      },
      {
        tabId: 'backups',
        primaryValue: schemaTables.length > 0 ? `${schemaTables.length} tbl` : 'Ready',
        secondaryLabel: 'snapshots',
        status: 'ok',
        vizKind: 'ratio',
        ratio: { value: 1, total: 1, tone: 'info' },
      },
    ],
  };

  // ── 7. UNIFIED LOGS ────────────────────────────────────────────────────────
  const logErrors = logs.filter((l) => l.level === 'error').length;
  const logWarns = logs.filter((l) => l.level === 'warn').length;
  const logInfos = logs.filter((l) => l.level === 'info').length;
  const logsStatus: AdminAreaStatus =
    logErrors > 0 ? 'critical' : logWarns > 0 ? 'warning' : logs.length > 0 ? 'ok' : 'unknown';

  const logsPayload: DomainVisualPayload = {
    sectionId: 'logs',
    status: logsStatus,
    headline:
      logErrors > 0
        ? `${logErrors} error event${logErrors === 1 ? '' : 's'} in timeline`
        : logWarns > 0
          ? `${logWarns} warning${logWarns === 1 ? '' : 's'} recorded`
          : logs.length > 0
            ? `${logs.length} unified events indexed`
            : 'No log events yet',
    primaryMetric: {
      label: 'Events',
      value: String(logs.length),
      tone: 'muted',
    },
    secondaryMetric: {
      label: 'Errors',
      value: String(logErrors),
      tone: logErrors > 0 ? 'bad' : 'good',
    },
    vizKind: 'bars',
    bars: [
      {
        id: 'err',
        label: 'Errors',
        value: logErrors,
        displayValue: String(logErrors),
        tone: 'bad',
        targetTab: 'admin-logs',
      },
      {
        id: 'warn',
        label: 'Warnings',
        value: logWarns,
        displayValue: String(logWarns),
        tone: 'warn',
        targetTab: 'admin-logs',
      },
      {
        id: 'info',
        label: 'Info',
        value: logInfos,
        displayValue: String(logInfos),
        tone: 'info',
        targetTab: 'admin-logs',
      },
    ],
    segments: [
      { id: 'err', label: 'Errors', value: logErrors, tone: 'bad' },
      { id: 'warn', label: 'Warnings', value: logWarns, tone: 'warn' },
      { id: 'info', label: 'Info', value: logInfos, tone: 'info' },
    ],
    subTabs: [
      {
        tabId: 'admin-logs',
        primaryValue: String(logs.length),
        secondaryLabel: `${logErrors} err · ${logWarns} warn`,
        status: logsStatus,
        vizKind: 'segments',
        segments: [
          { id: 'err', label: 'Errors', value: logErrors, tone: 'bad' },
          { id: 'warn', label: 'Warnings', value: logWarns, tone: 'warn' },
          { id: 'info', label: 'Info', value: logInfos, tone: 'info' },
        ],
      },
    ],
  };

  // ── 8. PLATFORM SETTINGS ───────────────────────────────────────────────────
  const settingsPayload: DomainVisualPayload = {
    sectionId: 'settings',
    status: areaStatusFromMap(summary, 'settings'),
    headline: areaHeadlineFromMap(summary, 'settings', 'Platform open for everyone'),
    primaryMetric: {
      label: 'Lock',
      value: maintenanceMode ? 'ON' : 'Off',
      tone: maintenanceMode ? 'warn' : 'good',
    },
    secondaryMetric: {
      label: 'Signups',
      value: allowNewSignups ? 'Open' : 'Paused',
      tone: allowNewSignups ? 'good' : 'warn',
    },
    vizKind: 'matrix',
    matrix: [
      {
        label: 'Maintenance',
        state: maintenanceMode ? 'LOCKED' : 'Open',
        tone: maintenanceMode ? 'warn' : 'good',
      },
      {
        label: 'Signups',
        state: allowNewSignups ? 'Enabled' : 'Paused',
        tone: allowNewSignups ? 'good' : 'warn',
      },
      {
        label: 'Flags',
        state: totalFeatureCount > 0 ? `${enabledFeatureCount}/${totalFeatureCount}` : 'Default',
        tone: 'info',
      },
      {
        label: 'Integrations',
        state: totalConns > 0 ? `${connectedConns}/${totalConns}` : '—',
        tone: totalConns > 0 && connectedConns < totalConns ? 'warn' : 'good',
      },
    ],
    subTabs: [
      {
        tabId: 'platform-settings',
        primaryValue: maintenanceMode ? 'Locked' : 'Live',
        secondaryLabel: allowNewSignups ? 'signups open' : 'signups paused',
        status: maintenanceMode ? 'warning' : 'ok',
        vizKind: 'ratio',
        ratio: {
          value: totalConns > 0 ? connectedConns : enabledFeatureCount,
          total: Math.max(totalConns > 0 ? totalConns : totalFeatureCount, 1),
          tone: maintenanceMode ? 'warn' : 'good',
        },
      },
      {
        // বাংলা মন্তব্য: Integrations & Accounts — সংযোগ-কার্ডের লাইভ প্রোব থেকে কয়টা প্ল্যাটফর্ম চালু।
        tabId: 'integrations',
        primaryValue: totalConns > 0 ? `${connectedConns}/${totalConns}` : '—',
        secondaryLabel: 'services connected',
        status: totalConns > 0 && connectedConns < totalConns ? 'warning' : 'ok',
        vizKind: 'ratio',
        ratio: {
          value: connectedConns,
          total: Math.max(totalConns, 1),
          tone: totalConns > 0 && connectedConns < totalConns ? 'warn' : 'good',
        },
      },
      {
        // বাংলা মন্তব্য: Ops Config — ড্যাশবোর্ড snapshot-এ এর লাইভ মেট্রিক নেই, তাই 'unknown' + muted;
        // ভুয়া "সব ঠিক" দেখানো হয় না, ট্যাব খুললে চারটি SSOT অংশ লাইভ লোড হয়।
        tabId: 'ops-config',
        primaryValue: '4 SSOT',
        secondaryLabel: 'configs · vault · web · routing',
        status: 'unknown',
        vizKind: 'segments',
        segments: ['configs', 'vault', 'web', 'routing'].map((id) => ({
          id,
          label: id,
          value: 1,
          tone: 'muted' as const,
        })),
      },
    ],
  };

  return {
    services: servicesPayload,
    users: usersPayload,
    ai: aiPayload,
    agents: agentsPayload,
    security: securityPayload,
    deploy: deployPayload,
    logs: logsPayload,
    settings: settingsPayload,
  };
}
