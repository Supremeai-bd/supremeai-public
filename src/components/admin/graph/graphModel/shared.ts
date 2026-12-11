// বাংলা মন্তব্য: সব graph level-এর একই pure status/probe/log/stats হিসাব; কোনো runtime state নেই।
import {
  type AdminGraphDataInput,
  type GraphEdgeItem,
  type GraphNodeItem,
  type GraphNodeLogEntry,
  type GraphNodeStatus,
} from '../adminGraphTypes';
import type { AdminLogEntry } from '../../../../utils/adminLogs';

export const FAILED_DEPLOY = new Set([
  'failure',
  'failed',
  'error',
  'crashed',
  'timed_out',
  'canceled',
]);
export const OK_DEPLOY = new Set(['success', 'live', 'active', 'deployed', 'completed']);

export function worstNodeStatus(statuses: GraphNodeStatus[]): GraphNodeStatus {
  if (statuses.includes('error')) return 'error';
  if (statuses.includes('warning')) return 'warning';
  if (statuses.includes('healthy')) return 'healthy';
  return 'unknown';
}

export function normalizeStatusText(status: GraphNodeStatus): string {
  if (status === 'error') return 'Critical';
  if (status === 'warning') return 'Degraded';
  if (status === 'healthy') return 'Healthy';
  return 'Unverified';
}

export function mapAdminLog(entry: AdminLogEntry): GraphNodeLogEntry {
  return {
    id: entry.id,
    timestamp: entry.ts ? new Date(entry.ts).toISOString() : 'live',
    source: entry.provider || entry.source,
    level: entry.level === 'error' ? 'error' : entry.level === 'warn' ? 'warning' : 'info',
    message: entry.message,
    detail: entry.details,
  };
}

export function filterLogsByKeywords(
  logs: AdminLogEntry[],
  keywords: string[],
  limit = 16
): GraphNodeLogEntry[] {
  const lowered = keywords.map((k) => k.toLowerCase());
  const matched = logs.filter((l) => {
    const hay = `${l.source} ${l.provider} ${l.message} ${l.details ?? ''}`.toLowerCase();
    return lowered.some((kw) => hay.includes(kw));
  });
  return (matched.length > 0 ? matched : []).slice(0, limit).map(mapAdminLog);
}

export function avgLatency(values: Array<number | null | undefined>): number | null {
  const valid = values.filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  );
  if (valid.length === 0) return null;
  return Math.round(valid.reduce((acc, v) => acc + v, 0) / valid.length);
}

export function connStatusToNode(
  conn: { status: 'connected' | 'missing' | 'error' } | undefined
): GraphNodeStatus {
  if (!conn) return 'unknown';
  if (conn.status === 'connected') return 'healthy';
  if (conn.status === 'error') return 'error';
  return 'warning';
}

export function findConn(input: AdminGraphDataInput, id: string) {
  return (input.connections ?? []).find((c) => c.id.toLowerCase() === id.toLowerCase());
}

export function resolveConnectionProbes(input: AdminGraphDataInput) {
  return {
    connSupabase: findConn(input, 'supabase'),
    connInfisical: findConn(input, 'infisical'),
    connGithub: findConn(input, 'github'),
    connCloudflare: findConn(input, 'cloudflare'),
    connRenderApi: findConn(input, 'render-api'),
    connMcpTower: findConn(input, 'mcp-tower'),
  };
}

export function computeStats(nodes: GraphNodeItem[], edges: GraphEdgeItem[]) {
  const internalNodes = nodes.filter((n) => !n.isExternalBridge);
  return {
    totalNodes: internalNodes.length,
    healthyNodes: internalNodes.filter((n) => n.status === 'healthy').length,
    errorNodes: internalNodes.filter((n) => n.status === 'error').length,
    warningNodes: internalNodes.filter((n) => n.status === 'warning').length,
    brokenEdges: edges.filter((e) => e.health === 'error').length,
    warningEdges: edges.filter((e) => e.health === 'warning').length,
  };
}
