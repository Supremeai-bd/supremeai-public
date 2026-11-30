// বাংলা মন্তব্য: Mission Control ককপিটের পিওর হেল্পার, রাউট ম্যাপিং, অ্যালার্ট বিল্ডার ও KPI ক্যালকুলেটর।

import type { AdminAreaStatus, AdminIssue } from '../../../utils/adminHealthSummary';
import type {
  CustomerRecord,
  McpTowerService,
  ProviderKeyItem,
  SwarmWorker,
  TaskQueueJob,
} from '../../../types';
import type { AdminIncident } from '../../../types/incidents';
import type { GraphEdgeItem, GraphLevelView, GraphNodeItem } from '../graph/adminGraphTypes';

export function formatRelativeTime(ts: number | null, now = Date.now()): string {
  if (!ts) return 'never';
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export const OVERALL_LABEL: Record<AdminAreaStatus, string> = {
  ok: 'Healthy',
  warning: 'Attention',
  critical: 'Critical',
  unknown: 'Syncing',
};

export const OVERALL_TEXT: Record<AdminAreaStatus, string> = {
  ok: 'text-emerald-600 dark:text-emerald-400',
  warning: 'text-amber-600 dark:text-amber-400',
  critical: 'text-red-600 dark:text-red-400',
  unknown: 'text-slate-500 dark:text-slate-400',
};

export const ISSUE_AREA_TO_GRAPH_GROUP: Record<string, string> = {
  services: 'grp-control-runtime',
  ai: 'grp-ai-vault',
  agents: 'grp-agents-queue',
  users: 'grp-users',
  security: 'grp-security',
  deploy: 'grp-edge-ci',
  logs: 'grp-data-ops',
  settings: 'grp-clients',
};

export const TAB_TO_GRAPH_PATH: Record<string, string[]> = {
  'health-monitor': ['grp-control-runtime', 'l2-render-fleet'],
  'mcp-tower': ['grp-control-runtime', 'l2-mcp-tower'],
  'architecture-map': ['grp-control-runtime'],
  incidents: ['grp-data-ops', 'l2-incidents-alerts'],
  alerts: ['grp-data-ops', 'l2-incidents-alerts'],
  'admin-logs': ['grp-data-ops', 'l2-unified-logs'],
  customers: ['grp-users', 'l2-customers'],
  'team-access': ['grp-users', 'l2-team-rbac'],
  sessions: ['grp-users', 'l2-sessions'],
  packages: ['grp-users', 'l2-packages'],
  'provider-keys': ['grp-ai-vault', 'l2-provider-keys'],
  'llm-gateway': ['grp-ai-vault', 'l2-llm-routing'],
  'usage-limits': ['grp-ai-vault', 'l2-usage-limits'],
  'task-queue': ['grp-agents-queue', 'l2-task-queue'],
  'agent-swarm': ['grp-agents-queue', 'l2-swarm-workers'],
  'external-agents': ['grp-agents-queue'],
  'memory-graph': ['grp-data-ops'],
  'compute-fleet': ['grp-agents-queue'],
  security: ['grp-security', 'l2-threats-waf'],
  'hitl-policies': ['grp-security'],
  'system-audit': ['grp-security', 'l2-audit-trail'],
  'github-pipeline': ['grp-edge-ci', 'l2-github-cicd'],
  'release-gate': ['grp-edge-ci'],
  'schema-parity': ['grp-data-ops', 'l2-supabase-db'],
  backups: ['grp-data-ops', 'l2-backups'],
  'platform-settings': ['grp-security', 'l2-platform-settings'],
};

export function readInitialGraphPath(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('graphPath');
    if (!raw) return [];
    return raw
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 2);
  } catch {
    return [];
  }
}

export interface LevelAlertItem {
  id: string;
  severity: 'critical' | 'warning';
  sourceLabel: string;
  title: string;
  detail: string;
  actionLabel: string;
  onPrimaryClick: () => void;
  onActionClick: () => void;
}

export interface MissionKpiMetrics {
  services: string;
  mrr: string;
  customers: number;
  keys: string;
  keysBad: boolean;
  workers: string;
  failedDlq: number;
  openInc: number;
}

export function computeMissionKpiMetrics(params: {
  mcpServices: McpTowerService[];
  customers: CustomerRecord[];
  providers: ProviderKeyItem[] | null;
  queueJobs: TaskQueueJob[];
  swarmWorkers: SwarmWorker[];
  incidents: AdminIncident[];
}): MissionKpiMetrics {
  const healthySvcs = params.mcpServices.filter((s) => s.status === 'healthy').length;
  const totalMrr = params.customers.reduce((sum, c) => sum + (c.mrr || 0), 0);
  const healthyKeys = (params.providers ?? []).filter((p) => p.status === 'healthy').length;
  const failedDlq = params.queueJobs.filter(
    (j) => j.status === 'failed' || j.status === 'dlq'
  ).length;
  const activeWorkers = params.swarmWorkers.filter((w) => w.status === 'active').length;
  const openInc = params.incidents.filter((i) => i.status !== 'resolved').length;
  return {
    services: `${healthySvcs}/${params.mcpServices.length}`,
    mrr: `$${totalMrr.toLocaleString()}`,
    customers: params.customers.length,
    keys: params.providers ? `${healthyKeys}/${params.providers.length}` : '—',
    keysBad: (params.providers ?? []).some((p) => p.status === 'unhealthy'),
    workers: `${activeWorkers}/${params.swarmWorkers.length}`,
    failedDlq,
    openInc,
  };
}

export function buildMissionLevelAlerts(params: {
  graphView: GraphLevelView;
  summaryIssues: AdminIssue[];
  onNavigateTab: (tab: string) => void;
  onSelectGroupPath: (groupId: string) => void;
  onSelectNodeOnCanvas: (node: GraphNodeItem) => void;
  onDrillIntoNode: (node: GraphNodeItem) => void;
  onShowNodeLogs: (node: GraphNodeItem) => void;
  onSelectEdge: (edge: GraphEdgeItem) => void;
}): LevelAlertItem[] {
  const items: LevelAlertItem[] = [];
  const coveredGroupKeys = new Set<string>();

  if (params.graphView.level === 1) {
    for (const issue of params.summaryIssues) {
      if (issue.severity !== 'critical' && issue.severity !== 'warning') continue;
      const targetGroupId = ISSUE_AREA_TO_GRAPH_GROUP[issue.area];
      if (targetGroupId) {
        coveredGroupKeys.add(`${targetGroupId}:${issue.severity}`);
      }
      items.push({
        id: `issue-${issue.id}`,
        severity: issue.severity,
        sourceLabel: issue.area,
        title: issue.title,
        detail: issue.detail,
        actionLabel: issue.actionLabel || 'Fix',
        onPrimaryClick: () => {
          if (targetGroupId) params.onSelectGroupPath(targetGroupId);
        },
        onActionClick: () => params.onNavigateTab(issue.targetTab),
      });
    }
  }

  for (const node of params.graphView.nodes) {
    if (node.isExternalBridge) continue;
    if (node.status !== 'error' && node.status !== 'warning') continue;
    const severity: 'critical' | 'warning' = node.status === 'error' ? 'critical' : 'warning';
    if (params.graphView.level === 1 && coveredGroupKeys.has(`${node.id}:${severity}`)) continue;
    items.push({
      id: `node-${node.id}`,
      severity,
      sourceLabel: `L${params.graphView.level} node`,
      title: node.title,
      detail: `${node.statusText} · ${node.summaryLine}`,
      actionLabel: node.canDrillDown ? 'Drill In' : 'Show Logs',
      onPrimaryClick: () => params.onSelectNodeOnCanvas(node),
      onActionClick: () => {
        if (node.canDrillDown) {
          params.onDrillIntoNode(node);
        } else {
          params.onShowNodeLogs(node);
        }
      },
    });
  }

  for (const edge of params.graphView.edges) {
    if (edge.health !== 'error' && edge.health !== 'warning') continue;
    const severity: 'critical' | 'warning' = edge.health === 'error' ? 'critical' : 'warning';
    items.push({
      id: `edge-${edge.id}`,
      severity,
      sourceLabel: 'link',
      title: `${edge.label} (${edge.kind})`,
      detail: edge.problemReason || edge.metricText || 'Degraded interconnection',
      actionLabel: 'Inspect Link',
      onPrimaryClick: () => params.onSelectEdge(edge),
      onActionClick: () => params.onSelectEdge(edge),
    });
  }

  return items.sort(
    (a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical')
  );
}
