// বাংলা মন্তব্য: ১-ট্যাব ৪-লেভেল হায়ারার্কিকাল অ্যাডমিন সুইমলেন গ্রাফের টাইপ ও কনস্ট্যান্টস (SSOT)।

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
} from '../../../types';
import type { McpHealthMonitorSnapshot } from '../../../types/controlCenter';
import type { AdminIncident } from '../../../types/incidents';
import type {
  AdminAreaStatus,
  AdminConnectionStatus,
  AdminHealthSummary,
  AdminVaultSummary,
  DeploymentStatus,
} from '../../../utils/adminHealthSummary';
import type { AdminLogEntry } from '../../../utils/adminLogs';
import type { AdminPrimaryGroupId } from '../../../config/adminSections';
import type { OnDemandDomain } from '../../../stores/useAdminOnDemandStore';
import type { TeamMember, TeamSummary } from '../../../services/adminTeamService';
import type { AdminSessionsState } from '../../../services/adminSessionService';
import type { CreditPackage } from '../../../services/creditPackageService';
import type { BackupState } from '../../../services/adminBackupService';
import type { AlertsState } from '../../../services/adminAlertService';
import type { DataSourceKind } from '../../common/DataSourceBadge';
import type { AdminInspectorEntityType } from '../../../stores/useAdminInspectorStore';

export type GraphLevel = 1 | 2 | 3;

export type GraphNodeStatus = 'healthy' | 'warning' | 'error' | 'unknown';

export type GraphEdgeKind = 'control' | 'runtime' | 'data' | 'deploy' | 'auth' | 'secret';

export type GraphEdgeHealth = 'healthy' | 'warning' | 'error' | 'unknown';

export type SwimlaneId =
  | 'clients-people'
  | 'edge-security'
  | 'control-runtime'
  | 'state-ai-ops'
  | 'external-in'
  | 'external-out';

export interface SwimlaneDef {
  id: SwimlaneId;
  label: string;
  accent: string;
}

export const LEVEL1_SWIMLANES: readonly SwimlaneDef[] = [
  { id: 'clients-people', label: 'Clients & People', accent: '#38bdf8' },
  { id: 'edge-security', label: 'Edge & Security', accent: '#818cf8' },
  { id: 'control-runtime', label: 'Control & Runtime', accent: '#c084fc' },
  { id: 'state-ai-ops', label: 'State, AI & Ops', accent: '#34d399' },
] as const;

export const EDGE_KIND_META: Record<
  GraphEdgeKind,
  { label: string; color: string; description: string }
> = {
  control: {
    label: 'control',
    color: '#a78bfa',
    description: 'Control plane, MCP orchestration, HITL & governance signals',
  },
  runtime: {
    label: 'runtime',
    color: '#38bdf8',
    description: 'Live HTTP/API request flow, gateway RPM & worker execution',
  },
  data: {
    label: 'data',
    color: '#10b981',
    description: 'Postgres, Redis, Qdrant, backups & schema persistence',
  },
  deploy: {
    label: 'deploy',
    color: '#f59e0b',
    description: 'GitHub CI/CD pipelines, Cloudflare/Render releases & SHA parity',
  },
  auth: {
    label: 'auth',
    color: '#f472b6',
    description: 'User authentication, RBAC, active sessions & WAF firewall',
  },
  secret: {
    label: 'ai / secret',
    color: '#2dd4bf',
    description: 'LLM provider key pool, routing failover & Infisical secret vault',
  },
};

export const NODE_STATUS_STYLE: Record<
  GraphNodeStatus,
  { label: string; color: string; border: string; badgeBg: string; dot: string }
> = {
  healthy: {
    label: 'Healthy',
    color: '#34d399',
    border: 'rgba(16, 185, 129, 0.58)',
    badgeBg: 'rgba(16, 185, 129, 0.16)',
    dot: '#10b981',
  },
  warning: {
    label: 'Degraded',
    color: '#fbbf24',
    border: 'rgba(245, 158, 11, 0.72)',
    badgeBg: 'rgba(245, 158, 11, 0.18)',
    dot: '#f59e0b',
  },
  error: {
    label: 'Critical',
    color: '#f87171',
    border: 'rgba(239, 68, 68, 0.85)',
    badgeBg: 'rgba(239, 68, 68, 0.2)',
    dot: '#ef4444',
  },
  unknown: {
    label: 'Unverified',
    color: '#94a3b8',
    border: 'rgba(100, 116, 139, 0.48)',
    badgeBg: 'rgba(100, 116, 139, 0.15)',
    dot: '#64748b',
  },
};

export interface GraphMetricPair {
  label: string;
  value: string;
  tone?: GraphNodeStatus;
}

export interface GraphNodeLogEntry {
  id: string;
  timestamp: string;
  source: string;
  level: 'info' | 'warning' | 'error';
  message: string;
  detail?: string;
}

export interface GraphNodeItem {
  id: string;
  level: GraphLevel;
  parentId: string | null;
  lane: SwimlaneId;
  monogram: string;
  title: string;
  subtitle: string;
  summaryLine: string;
  status: GraphNodeStatus;
  statusText: string;
  latencyMs?: number | null;
  metricBadge?: string;
  incidentCount: number;
  childCount: number;
  /** true হলে নোডে ক্লিক করলে পরের লেভেলে ড্রিল-ডাউন হবে; false হলে Leaf Inspector খুলবে */
  canDrillDown: boolean;
  /** External bridge node (L2-তে বাইরের গ্রুপের সাথে সংযোগ দেখাতে) */
  isExternalBridge?: boolean;
  externalTargetPath?: string[];
  /** Legacy deep-link tab for full editor escape hatch */
  legacyTabId?: string;
  legacySubViewId?: string;
  /** Group hydration hooks fired when drilling into this node */
  hydrateGroup?: AdminPrimaryGroupId;
  hydrateDomains?: readonly OnDemandDomain[];
  /** Leaf / Inspector details */
  entityType: AdminInspectorEntityType;
  metrics: GraphMetricPair[];
  logs: GraphNodeLogEntry[];
  sparkline?: number[];
  blastRadius?: string;
  /** Topology node id if mapped to live control-plane topology actions */
  topologyNodeId?: string;
  payload?: Record<string, unknown>;
}

export interface GraphEdgeItem {
  id: string;
  source: string;
  target: string;
  kind: GraphEdgeKind;
  label: string;
  /** Real-time telemetry string shown on edge hover / inspector */
  metricText: string;
  health: GraphEdgeHealth;
  /** Non-empty when health is error or warning */
  problemReason?: string;
  problemCount: number;
  /** Related logs filtered for this connection */
  logs: GraphNodeLogEntry[];
  /** Actionable quick fix metadata when clicking a broken red edge */
  fixAction?: {
    kind:
      | 'probe-cluster'
      | 'retry-dlq'
      | 'sync-schema'
      | 'refresh-all'
      | 'open-tab'
      | 'drill-node';
    label: string;
    targetId?: string;
  };
}

export interface BreadcrumbItem {
  id: string;
  label: string;
  level: 0 | 1 | 2;
  path: string[];
}

export interface GraphLevelView {
  level: GraphLevel;
  path: string[];
  breadcrumbs: BreadcrumbItem[];
  title: string;
  subtitle: string;
  lanes: SwimlaneDef[];
  nodes: GraphNodeItem[];
  edges: GraphEdgeItem[];
  /** Summary counters for the current level */
  stats: {
    totalNodes: number;
    healthyNodes: number;
    errorNodes: number;
    warningNodes: number;
    brokenEdges: number;
    warningEdges: number;
  };
}

export interface AdminGraphDataInput {
  summary: AdminHealthSummary;
  unifiedLogs: AdminLogEntry[];
  mcpServices: McpTowerService[];
  customers: CustomerRecord[];
  gatewayRoutes: LlmGatewayRoute[];
  swarmWorkers: SwarmWorker[];
  queueJobs: TaskQueueJob[];
  securityEvents: SecurityEventLog[];
  blockedIps: Array<{ ip: string; reason: string; date: string }>;
  auditRecords: SystemAuditRecord[];
  schemaTables: SchemaParityTable[];
  providers: ProviderKeyItem[] | null;
  vault: AdminVaultSummary | null;
  deployments: DeploymentStatus[] | null;
  connections: AdminConnectionStatus[] | null;
  healthSnapshot: McpHealthMonitorSnapshot | null;
  pendingHitlCount: number;
  releaseGate: string | null;
  incidents: AdminIncident[];
  teamData: { members: TeamMember[]; summary: TeamSummary } | null;
  sessionsData: AdminSessionsState | null;
  packagesData: CreditPackage[] | null;
  backupsData: BackupState | null;
  alertsData: AlertsState | null;
  platformConfig: {
    maintenanceMode?: boolean;
    allowNewSignups?: boolean;
    featureFlags?: Record<string, boolean>;
  };
  lastRefreshedAt: number | null;
  dataSourceKind: DataSourceKind;
}

export function areaStatusToNodeStatus(status: AdminAreaStatus | undefined): GraphNodeStatus {
  if (status === 'critical') return 'error';
  if (status === 'warning') return 'warning';
  if (status === 'ok') return 'healthy';
  return 'unknown';
}
