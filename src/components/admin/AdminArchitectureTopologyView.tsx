import React, { useEffect, useState, useMemo, useRef } from 'react';
import { env } from '../../config/env';
import { useI18n } from '../../utils/i18n';
import { DataSourceBadge } from '../common/DataSourceBadge';
import { useDataSource } from '../../hooks/useDataSource';
import { adminIncidentService } from '../../services/adminIncidentService';
import { toast } from '../../stores/useToastStore';
import {
  VisualQueueConveyor,
} from './VisualQueueConveyor';
import { ProviderRadar } from './ProviderRadar';
import {
  buildPlanetaryLayout,
  CENTER,
  EDGE_COLORS,
  edgePath,
  KIND_META,
  KIND_ORDER,
  mapOverviewToMeshNodes,
  STATUS_META,
  SUPREMEAI_MESH_EDGES,
  WORLD,
  type MeshNode,
  type MeshNodeKind,
  type OverviewMeshPayload,
} from './meshGraphLayout';
import { TopologyNodeDrawer } from './TopologyNodeDrawer';
import { TopologyConstellationView } from './TopologyConstellationView';
import {
  NodeStatusIconOverlay,
  normalizeOverlayHealth,
} from './graph/NodeStatusIconOverlay';
import { NodeLogsModal, type NodeLogsModalTarget } from './graph/NodeLogsModal';
import {
  NodeMaintenanceConfirmModal,
  type EmergencyMaintenanceAction,
  type NodeMaintenanceTarget,
} from './graph/NodeMaintenanceConfirmModal';
import { controlCenterService } from '../../services/controlCenterService';
import type { GraphNodeLogEntry } from './graph/adminGraphTypes';
import {
  computeNeighborTopology,
  computeShortestPathBFS,
  type TopologyActionId,
} from '../../shared/topologyActions';
import type { TopologyNodeAuditEvent } from '../../types/controlCenter';
import {
  Server,
  FolderGit2,
  Network,
  Orbit,
  RefreshCw,
  Layers,
  FileCode2,
  Search,
  ZoomIn,
  ZoomOut,
  LocateFixed,
  X,
  ArrowUpRight,
  Pause,
  Play,
  Compass,
  Route,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';

export type TopologyViewMode =
  | 'planetary-mesh'
  | 'constellation'
  | 'render-mesh'
  | 'full-ecosystem'
  | 'codebase-matrix';

export interface ServiceNodeDef {
  id: string;
  name: string;
  platform:
    | 'Render'
    | 'Supabase'
    | 'Upstash'
    | 'Kaggle'
    | 'Cloudflare'
    | 'Infisical'
    | 'Telegram'
    | 'GitHub';
  renderName?: string;
  role: string;
  codebasePath: string;
  port: number | string;
  healthPath: string;
  category: 'render' | 'storage' | 'compute' | 'ai' | 'security' | 'edge' | 'telemetry';
  icon: string;
  x: number;
  y: number;
  blastRadius: string;
}

export interface NodeHealth {
  id: string;
  name: string;
  status: 'healthy' | 'warning' | 'error' | 'unknown';
  message?: string;
  response_time_ms?: number;
  lastChecked?: number;
  statusCode?: number;
}

// 7 Render Microservices SSOT (from config/service_registry.yaml & render.yaml)
export const RENDER_7_SERVICES: ServiceNodeDef[] = [
  {
    id: 'render-api',
    name: 'supremeai-api',
    platform: 'Render',
    renderName: 'supremeai-api',
    role: 'Public API Gateway, Auth Shield & Multi-LLM Arbiter',
    codebasePath: 'gateway/',
    port: 8787,
    healthPath: '/healthz',
    category: 'render',
    icon: '🛡️',
    x: 350,
    y: 70,
    blastRadius: 'Tier 0 — Entire external API traffic stops',
  },
  {
    id: 'render-browser',
    name: 'supremeai-browser',
    platform: 'Render',
    renderName: 'supremeai-browser',
    role: 'Headless Scraper & Priority-1 Stealth Webhook Relay',
    codebasePath: 'browser/',
    port: 8000,
    healthPath: '/health',
    category: 'render',
    icon: '🤖',
    x: 90,
    y: 190,
    blastRadius: 'Tier 2 — Web scraping & external DOM automation fails',
  },
  {
    id: 'render-mcp',
    name: 'supremeai-mcp-tower',
    platform: 'Render',
    renderName: 'supremeai-mcp-tower',
    role: 'MCP Control Tower & Agent Federation Hub',
    codebasePath: 'infrastructure/mcp-control-plane/',
    port: 8000,
    healthPath: '/health',
    category: 'render',
    icon: '🗼',
    x: 610,
    y: 190,
    blastRadius: 'Tier 1 — Tool discovery & multi-agent MCP sync fails',
  },
  {
    id: 'render-core',
    name: 'supremeai-core',
    platform: 'Render',
    renderName: 'supremeai-primary-node-5xso',
    role: 'Primary Decision Runtime, Consensus & Scheduling',
    codebasePath: 'core/',
    port: 8080,
    healthPath: '/health',
    category: 'render',
    icon: '🧠',
    x: 350,
    y: 210,
    blastRadius: 'Tier 0 — Autonomous loop decisions & task delegation halts',
  },
  {
    id: 'render-worker',
    name: 'supremeai-worker',
    platform: 'Render',
    renderName: 'supremeai-worker-node',
    role: 'Async Worker Queue Daemon & Background Job Dispatch',
    codebasePath: 'core/services/worker/',
    port: 8080,
    healthPath: '/health',
    category: 'render',
    icon: '⚙️',
    x: 140,
    y: 350,
    blastRadius: 'Tier 1 — Background queues & Kaggle dispatches stall',
  },
  {
    id: 'render-brain',
    name: 'supremeai-brain',
    platform: 'Render',
    renderName: 'supremeai-brain',
    role: 'Context Compiler, 3-Tier Memory Store & Model Arbiter',
    codebasePath: 'core/brain/',
    port: 8080,
    healthPath: '/health',
    category: 'render',
    icon: '🧩',
    x: 560,
    y: 350,
    blastRadius: 'Tier 2 — Long-term recall falls back to stateless mode',
  },
  {
    id: 'render-runner',
    name: 'supremeai-runner',
    platform: 'Render',
    renderName: 'supremeai-runner',
    role: 'Sandboxed Code Evaluator & CI Canary Runner',
    codebasePath: 'infrastructure/',
    port: 8000,
    healthPath: '/health',
    category: 'render',
    icon: '🏗️',
    x: 350,
    y: 430,
    blastRadius: 'Tier 2 — Sandbox code execution reverts to local mock',
  },
];

export const RENDER_EDGES: [string, string][] = [
  ['render-api', 'render-browser'],
  ['render-api', 'render-core'],
  ['render-api', 'render-mcp'],
  ['render-core', 'render-worker'],
  ['render-core', 'render-brain'],
  ['render-core', 'render-runner'],
  ['render-mcp', 'render-core'],
  ['render-mcp', 'render-api'],
];

// Full Ecosystem Nodes: Render, Database (Supabase), Redis (Upstash), Kaggle GPU, Infisical, Cloudflare, AI Squad, Telegram
export const ECOSYSTEM_NODES: ServiceNodeDef[] = [
  // Tier 1: Client Edge & Ingestion
  {
    id: 'eco-studio',
    name: 'Studio UI',
    platform: 'Cloudflare',
    role: 'Zero-Admin Web Workspace, 3D Avatar & AI Studio Cockpit',
    codebasePath: 'src/ (Monorepo SSOT · supremeai-public)',
    port: 'HTTPS Edge',
    healthPath: '/',
    category: 'edge',
    icon: '🌐',
    x: 80,
    y: 40,
    blastRadius: 'Tier 0 — Web user interface unavailable',
  },
  {
    id: 'eco-telegram',
    name: 'Telegram Bot',
    platform: 'Telegram',
    role: 'Omnichannel Incident Alerts, HITL Approval & Remote Commands',
    codebasePath: 'gateway/service/telegram_webhook.py',
    port: 'Webhook SSL',
    healthPath: '/api/admin/control-plane/telegram-dispatch',
    category: 'telemetry',
    icon: '📱',
    x: 420,
    y: 40,
    blastRadius: 'Tier 3 — Mobile push notifications & remote telegram HITL fails',
  },
  {
    id: 'eco-github',
    name: 'GitHub CI/CD',
    platform: 'GitHub',
    role: 'Unified CI/CD Pipeline, Canary Preflights & Multi-Service Gates',
    codebasePath: '.github/workflows/',
    port: 'Actions Runner',
    healthPath: '/api/admin/control-plane/release-gate',
    category: 'telemetry',
    icon: '🐙',
    x: 760,
    y: 40,
    blastRadius: 'Tier 2 — Automated test suites & auto-deploy blocked',
  },

  // Tier 2: Gateways & Control Plane
  {
    id: 'eco-gateway',
    name: 'Core Edge Gateway',
    platform: 'Cloudflare',
    renderName: 'supremeai-core-edge',
    role: 'Private Cloudflare Workers Edge Gateway, Auth, Pool & Admin Control Plane',
    codebasePath: 'infrastructure/edge-gateway/ · supremeai-core-edge',
    port: 'Service Binding',
    healthPath: '/api/health',
    category: 'edge',
    icon: '🛡️',
    x: 240,
    y: 155,
    blastRadius: 'Tier 0 — Entire external system communication drops',
  },
  {
    id: 'eco-mcp',
    name: 'MCP Tower',
    platform: 'Render',
    renderName: 'supremeai-mcp-tower',
    role: 'MCP Server Federation, Tool Orchestration & Dynamic Sandboxing',
    codebasePath: 'infrastructure/mcp-control-plane/',
    port: 8000,
    healthPath: '/api/mcp-tower/services',
    category: 'render',
    icon: '🗼',
    x: 600,
    y: 155,
    blastRadius: 'Tier 1 — MCP tools, browser automation tools & agents disconnect',
  },

  // Tier 3: Core Decision Engine & Worker Mesh
  {
    id: 'eco-browser',
    name: 'Playwright Scraper',
    platform: 'Render',
    renderName: 'supremeai-browser',
    role: 'Headless Chrome Cluster & Priority-1 Stealth Webhook Relay',
    codebasePath: 'browser/',
    port: 8000,
    healthPath: '/health',
    category: 'render',
    icon: '🤖',
    x: 50,
    y: 275,
    blastRadius: 'Tier 2 — Web scraping, live web browsing & DOM testing offline',
  },
  {
    id: 'eco-core',
    name: 'Decision Core',
    platform: 'Render',
    renderName: 'supremeai-primary-node-5xso',
    role: 'Primary Decision Runtime, Multi-Agent Consensus & Task Execution',
    codebasePath: 'core/',
    port: 8080,
    healthPath: '/health',
    category: 'render',
    icon: '🧠',
    x: 280,
    y: 275,
    blastRadius: 'Tier 0 — Autonomous loop halts; agents stop taking actions',
  },
  {
    id: 'eco-worker',
    name: 'Worker Node',
    platform: 'Render',
    renderName: 'supremeai-worker-node',
    role: 'Async Worker Daemon, Background Queue & Kaggle Dispatcher',
    codebasePath: 'core/services/worker/',
    port: 8080,
    healthPath: '/health',
    category: 'render',
    icon: '⚙️',
    x: 510,
    y: 275,
    blastRadius: 'Tier 1 — Background jobs, batch compute & queue tasks queue up',
  },
  {
    id: 'eco-brain',
    name: 'Context Brain',
    platform: 'Render',
    renderName: 'supremeai-brain',
    role: 'Context Compiler, 3-Tier Episodic Memory & Semantic Search',
    codebasePath: 'core/brain/',
    port: 8080,
    healthPath: '/health',
    category: 'render',
    icon: '🧩',
    x: 740,
    y: 275,
    blastRadius: 'Tier 2 — Cognitive long-term memory degraded to stateless mode',
  },

  // Tier 4: Compute Acceleration & AI Model Squad
  {
    id: 'eco-kaggle',
    name: 'Kaggle GPU Cluster',
    platform: 'Kaggle',
    role: 'Heavy Compute Offloading: 6 Accounts, 180 hrs/wk T4/P100 GPUs (LoRA, Batch, Embeddings)',
    codebasePath: 'core/kaggle_orchestrator.py',
    port: 'Kaggle API',
    healthPath: '/api/admin/control-plane/kaggle-dispatch',
    category: 'compute',
    icon: '⚡',
    x: 110,
    y: 395,
    blastRadius: 'Tier 2 — Heavy GPU tasks fall back to local CPU or cloud APIs',
  },
  {
    id: 'eco-runner',
    name: 'Sandboxed Runner',
    platform: 'Render',
    renderName: 'supremeai-runner',
    role: 'Isolated Code Execution, Preflight Checks & Ephemeral Sandboxes',
    codebasePath: 'infrastructure/',
    port: 8000,
    healthPath: '/health',
    category: 'render',
    icon: '🏗️',
    x: 420,
    y: 395,
    blastRadius: 'Tier 2 — Sandboxed untrusted code execution blocked',
  },
  {
    id: 'eco-providers',
    name: 'Multi-Key AI Squad',
    platform: 'Render',
    role: 'Adaptive Multi-LLM Arbiter: Gemini 2.5, OpenAI GPT-4o, Claude 3.7, Groq LPU, DeepSeek',
    codebasePath: 'gateway/service/providers/',
    port: 'Multi-Cloud',
    healthPath: '/api/platform/config',
    category: 'ai',
    icon: '🔮',
    x: 730,
    y: 395,
    blastRadius: 'Tier 0 — AI inference unavailable if all provider keys fail',
  },

  // Tier 5: Persistence, Cache & Zero-Trust Secrets
  {
    id: 'eco-redis',
    name: 'Upstash Redis Cluster',
    platform: 'Upstash',
    role: '5-Account Tiered Distributed REST Cache, Token Bucket Rate Limiting & Queue State',
    codebasePath: 'infrastructure/redis/',
    port: 'REST 6379',
    healthPath: '/health',
    category: 'storage',
    icon: '⚡',
    x: 110,
    y: 515,
    blastRadius: 'Tier 1 — Rate limiting & fast caching falls back to in-memory store',
  },
  {
    id: 'eco-supabase',
    name: 'Supabase Postgres & pgvector',
    platform: 'Supabase',
    role: 'Primary Persistent Database, RLS Security Policies, Vector Embeddings & Migrations',
    codebasePath: 'core/database/',
    port: 'Postgres 5432',
    healthPath: '/health',
    category: 'storage',
    icon: '🗄️',
    x: 420,
    y: 515,
    blastRadius: 'Tier 0 — Persistent data reads, writes, auth & vector search fail',
  },
  {
    id: 'eco-infisical',
    name: 'Infisical Secret Vault',
    platform: 'Infisical',
    role: 'Zero-Trust E2EE Project Secrets, Auto-Sync & Dynamic Token Rotation',
    codebasePath: 'config/infisical/',
    port: 'E2EE Vault',
    healthPath: '/api/admin/infisical/sync',
    category: 'security',
    icon: '🔐',
    x: 730,
    y: 515,
    blastRadius: 'Tier 1 — Dynamic secret hydration fails; uses cached env tokens',
  },
];

export const ECOSYSTEM_EDGES: [string, string][] = [
  // Edge tier to Gateway
  ['eco-studio', 'eco-gateway'],
  ['eco-telegram', 'eco-gateway'],
  ['eco-github', 'eco-runner'],

  // Gateway to Hub & Core
  ['eco-gateway', 'eco-mcp'],
  ['eco-gateway', 'eco-core'],
  ['eco-gateway', 'eco-redis'],
  ['eco-gateway', 'eco-providers'],

  // MCP Tower Federation
  ['eco-mcp', 'eco-core'],
  ['eco-mcp', 'eco-supabase'],

  // Core Decision Mesh
  ['eco-core', 'eco-browser'],
  ['eco-core', 'eco-worker'],
  ['eco-core', 'eco-brain'],
  ['eco-core', 'eco-supabase'],

  // Worker & Compute Offloading (Kaggle & Runner)
  ['eco-worker', 'eco-kaggle'],
  ['eco-worker', 'eco-runner'],

  // Memory & Cache Wiring
  ['eco-brain', 'eco-redis'],
  ['eco-brain', 'eco-supabase'],

  // Secret Hydration
  ['eco-gateway', 'eco-infisical'],
  ['eco-core', 'eco-infisical'],
];

const STATUS_COLOR: Record<string, string> = {
  healthy: '#22c55e',
  warning: '#eab308',
  error: '#ef4444',
  unknown: '#64748b',
};

type IncidentStage = 'open' | 'acknowledged' | 'mitigated' | 'resolved';

interface NodeIncident {
  id: string;
  backendId?: string;
  nodeId: string;
  stage: IncidentStage;
  severity: 'critical' | 'warning';
  summary: string;
  updatedAt: number;
}

interface AdminArchitectureTopologyViewProps {
  onNavigateTab?: (tab: string) => void;
}

export const AdminArchitectureTopologyView: React.FC<AdminArchitectureTopologyViewProps> = ({
  onNavigateTab,
}) => {
  const { t } = useI18n();
  const [viewMode, setViewMode] = useState<TopologyViewMode>('planetary-mesh');
  const [healthMap, setHealthMap] = useState<Record<string, NodeHealth>>({});
  const [latencyHistory, setLatencyHistory] = useState<Record<string, number[]>>({});
  // বাংলা মন্তব্য: প্রোব-ফলাফলের সারসংক্ষেপ — ব্যাজ এটাই দেখায় (মিথ্যা "Live" নয়)।
  const [probeMeta, setProbeMeta] = useState<{ at?: number; error?: string; okCount?: number }>(
    {}
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<[string, string] | null>(null);
  const [graphSearch, setGraphSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<MeshNodeKind | 'all'>('all');
  const [issuesOnly, setIssuesOnly] = useState(false);
  const [pathStartId, setPathStartId] = useState<string>('');
  const [pathEndId, setPathEndId] = useState<string>('');
  const [zoomScale, setZoomScale] = useState(1);
  const [zoomHistory, setZoomHistory] = useState<Array<{ zoom: number; pan: { x: number; y: number } }>>([]);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [nodeOffsets, setNodeOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
  const dragStateRef = useRef<{
    type: 'pan' | 'node';
    nodeId?: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const [auditByNode, setAuditByNode] = useState<Record<string, TopologyNodeAuditEvent[]>>({});
  const [nodeFlags, setNodeFlags] = useState<
    Record<string, { muted?: boolean; maintenance?: boolean }>
  >({});
  const [incidentsByNode, setIncidentsByNode] = useState<Record<string, NodeIncident>>({});
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [isProbing, setIsProbing] = useState<boolean>(false);
  const [autoProbeEnabled, setAutoProbeEnabled] = useState<boolean>(true);
  const [lastProbeTime, setLastProbeTime] = useState<number>(Date.now());
  const [simulatedFailureIds, setSimulatedFailureIds] = useState<Set<string>>(new Set());
  const [logModalTarget, setLogModalTarget] = useState<NodeLogsModalTarget | null>(null);
  const [pendingMaintenance, setPendingMaintenance] = useState<{
    node: NodeMaintenanceTarget;
    action: EmergencyMaintenanceAction;
  } | null>(null);
  const [overviewPayload, setOverviewPayload] = useState<OverviewMeshPayload | null>(null);
  const [overviewMeta, setOverviewMeta] = useState<{
    provenance?: string;
    gatewayRpm?: number;
    avgLatencyMs?: number;
    totalUsers?: number;
    activeIncidents?: number;
    criticalIncidents?: number;
    connectedCount?: number;
    totalConnections?: number;
    deployments?: Array<{
      id: string;
      provider: string;
      service: string;
      status: string;
      commit: string | null;
    }>;
    grafanaStatus?: 'connected' | 'missing' | 'error';
  } | null>(null);

  // বাংলা মন্তব্য: টপোলজির হেলথ আসলে রিয়েল প্রোব (gateway /api/health + MCP endpoint)
  // থেকে আসে — তাই ব্যাজও প্রোব-ফলাফলের উপর ভিত্তি করে, লেবেল থেকে নয়।
  const dataSource = useDataSource({
    loaded: Boolean(probeMeta.at),
    lastUpdatedMs: probeMeta.at,
    error: probeMeta.error ?? null,
    demoReason: 'টপোলজি প্রোব এখনো চলেনি।',
  });

  const probeAllServices = async () => {
    setIsProbing(true);
    const now = Date.now();
    setLastProbeTime(now);
    const next: Record<string, NodeHealth> = {};
    const base = env.apiBaseUrl || '';

    const token =
      typeof window !== 'undefined' ? localStorage.getItem('supremeai_access_token') : null;
    const adminToken =
      typeof sessionStorage !== 'undefined'
        ? sessionStorage.getItem('supremeai_admin_token')
        : null;
    const authHeaders: Record<string, string> = {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}`, 'X-SupremeAI-Key': token } : {}),
      ...(adminToken ? { 'X-Admin-Token': adminToken } : {}),
    };

    const safeFetchJson = async (path: string) => {
      const t0 = performance.now();
      const res = await fetch(`${base}${path}`, {
        headers: authHeaders,
        credentials: 'same-origin',
      }).catch(() => fetch(path, { headers: authHeaders, credentials: 'same-origin' }));
      const ms = Math.round(performance.now() - t0);
      const body = res?.ok ? await res.json().catch(() => null) : null;
      return { res, ms, body };
    };

    // 1. Probe Gateway / API self
    try {
      const { res, ms } = await safeFetchJson('/api/health');
      const isOk = Boolean(res && res.ok);
      next['render-api'] = {
        id: 'render-api',
        name: 'supremeai-api',
        status: isOk ? 'healthy' : 'error',
        message: isOk
          ? '200 OK — Gateway & Auth Shield Active'
          : `HTTP ${res?.status || 500} Error`,
        response_time_ms: ms,
        statusCode: res?.status || 500,
        lastChecked: now,
      };
      next['eco-gateway'] = next['render-api'];
    } catch (err: unknown) {
      next['render-api'] = {
        id: 'render-api',
        name: 'supremeai-api',
        status: 'error',
        message: err instanceof Error ? err.message : 'Connection refused to gateway',
        statusCode: 0,
        lastChecked: now,
      };
      next['eco-gateway'] = next['render-api'];
    }

    // 2. Probe MCP Tower Services endpoint
    try {
      const { res, ms, body } = await safeFetchJson('/api/mcp-tower/services');
      const isOk = Boolean(res && res.ok);
      next['render-mcp'] = {
        id: 'render-mcp',
        name: 'supremeai-mcp-tower',
        status: isOk ? 'healthy' : 'error',
        message: isOk
          ? `200 OK — ${Array.isArray(body?.services) ? body.services.length : 0} MCP services reported`
          : `HTTP ${res?.status || 500}`,
        response_time_ms: ms,
        statusCode: res?.status || 500,
        lastChecked: now,
      };
      next['eco-mcp'] = next['render-mcp'];

      if (isOk && Array.isArray(body?.services)) {
        for (const svc of body.services) {
          const svcId = String(svc?.id || svc?.name || '').toLowerCase();
          const mappedStatus: NodeHealth['status'] =
            svc?.status === 'healthy'
              ? 'healthy'
              : svc?.status === 'degraded' || svc?.status === 'rebooting'
                ? 'warning'
                : svc?.status === 'unhealthy'
                  ? 'error'
                  : 'unknown';
          const entry: NodeHealth = {
            id: svcId,
            name: String(svc?.displayName || svc?.name || svcId),
            status: mappedStatus,
            message: `MCP Tower status: ${svc?.status || 'unknown'}`,
            response_time_ms: typeof svc?.latencyMs === 'number' ? svc.latencyMs : undefined,
            lastChecked: now,
          };
          if (svcId.includes('browser')) {
            next['render-browser'] = entry;
            next['eco-browser'] = entry;
          } else if (svcId.includes('core') || svcId.includes('primary')) {
            next['render-core'] = entry;
            next['eco-core'] = entry;
          } else if (svcId.includes('worker')) {
            next['render-worker'] = entry;
            next['eco-worker'] = entry;
          } else if (svcId.includes('brain')) {
            next['render-brain'] = entry;
            next['eco-brain'] = entry;
          } else if (svcId.includes('runner')) {
            next['render-runner'] = entry;
            next['eco-runner'] = entry;
          }
        }
      }
    } catch (err: unknown) {
      next['render-mcp'] = {
        id: 'render-mcp',
        name: 'supremeai-mcp-tower',
        status: 'error',
        message: err instanceof Error ? err.message : 'MCP Tower unreachable',
        statusCode: 0,
        lastChecked: now,
      };
      next['eco-mcp'] = next['render-mcp'];
    }

    // 3. Probe Multi-Key AI Providers
    try {
      const { res, ms } = await safeFetchJson('/api/platform/config');
      const isOk = Boolean(res && res.ok);
      next['eco-providers'] = {
        id: 'eco-providers',
        name: 'AI Provider Squad',
        status: isOk ? 'healthy' : 'error',
        message: isOk
          ? '200 OK — Model policy & provider config active'
          : `HTTP ${res?.status || 500}`,
        response_time_ms: ms,
        statusCode: res?.status || 500,
        lastChecked: now,
      };
    } catch (err: unknown) {
      next['eco-providers'] = {
        id: 'eco-providers',
        name: 'AI Provider Squad',
        status: 'unknown',
        message: err instanceof Error ? err.message : 'Provider config probe unavailable',
        lastChecked: now,
      };
    }

    // 4. Probe Control-Plane Service Health Collector for downstream nodes
    try {
      const { res, body } = await safeFetchJson('/api/admin/control-plane/service-health');
      const liveServices: Array<{
        id?: string;
        name?: string;
        status?: string;
        latencyMs?: number;
      }> = Array.isArray(body?.snapshot?.services) ? body.snapshot.services : [];
      if (res?.ok && liveServices.length > 0) {
        for (const s of liveServices) {
          const key = String(s?.id || s?.name || '').toLowerCase();
          const st: NodeHealth['status'] =
            s?.status === 'healthy'
              ? 'healthy'
              : s?.status === 'degraded'
                ? 'warning'
                : s?.status === 'down'
                  ? 'error'
                  : 'unknown';
          const h: NodeHealth = {
            id: key,
            name: String(s?.name || key),
            status: st,
            message: s?.status ? `Live collector: ${s.status}` : 'Live collector active',
            response_time_ms: typeof s?.latencyMs === 'number' ? s.latencyMs : undefined,
            lastChecked: now,
          };
          if (key.includes('supabase')) next['eco-supabase'] = h;
          if (key.includes('redis') || key.includes('upstash')) next['eco-redis'] = h;
          if (key.includes('kaggle')) next['eco-kaggle'] = h;
          if (key.includes('telegram')) next['eco-telegram'] = h;
          if (key.includes('github')) next['eco-github'] = h;
          if (key.includes('browser') && !next['render-browser']) {
            next['render-browser'] = h;
            next['eco-browser'] = h;
          }
          if (key.includes('core') && !next['render-core']) {
            next['render-core'] = h;
            next['eco-core'] = h;
          }
          if (key.includes('worker') && !next['render-worker']) {
            next['render-worker'] = h;
            next['eco-worker'] = h;
          }
          if (key.includes('brain') && !next['render-brain']) {
            next['render-brain'] = h;
            next['eco-brain'] = h;
          }
          if (key.includes('runner') && !next['render-runner']) {
            next['render-runner'] = h;
            next['eco-runner'] = h;
          }
        }
      }
    } catch {
      // Leave unprobed nodes as unknown rather than fabricating healthy metrics
    }

    // 5. Probe Infisical Secret Vault
    try {
      const { res, ms, body } = await safeFetchJson('/api/admin/infisical/vault-keys');
      if (res?.ok) {
        next['eco-infisical'] = {
          id: 'eco-infisical',
          name: 'Infisical Secret Vault',
          status:
            (body?.healthyCount ?? 0) > 0 || (body?.totalKeys ?? 0) === 0 ? 'healthy' : 'warning',
          message: `${body?.healthyCount ?? 0}/${body?.totalKeys ?? 0} vault keys healthy`,
          response_time_ms:
            typeof body?.avgVaultLatencyMs === 'number' ? body.avgVaultLatencyMs : ms,
          statusCode: res.status,
          lastChecked: now,
        };
      }
    } catch {
      // Unprobed stays unknown
    }

    // বাংলা মন্তব্য: ক্যানোনিকাল একক এন্ডপয়েন্ট /api/admin/overview থেকে লাইভ টপোলজি ও ইনসিডেন্ট ডেটা ফেচ করা হচ্ছে।
    try {
      const overviewAttempt = await safeFetchJson('/api/admin/overview');
      const { res, ms, body } = overviewAttempt;
      if (res?.ok && body && typeof body === 'object') {
        const overview = body as OverviewMeshPayload;
        setOverviewPayload(overview);

        const activeIncidents =
          (overview.incidents?.open ?? 0) +
          (overview.incidents?.acknowledged ?? 0) +
          (overview.incidents?.mitigated ?? 0);
        const conns = Array.isArray(overview.connections) ? overview.connections : [];
        const connectedCount = conns.filter((c) => c.status === 'connected').length;

        setOverviewMeta({
          provenance: overview.provenance,
          gatewayRpm: overview.summary?.gatewayRpm,
          avgLatencyMs: overview.summary?.avgLatencyMs,
          totalUsers: overview.summary?.totalUsers,
          activeIncidents,
          criticalIncidents: overview.incidents?.criticalOpen ?? 0,
          connectedCount,
          totalConnections: conns.length,
          deployments: Array.isArray(overview.deployments) ? overview.deployments : [],
          grafanaStatus: overview.grafana?.status,
        });

        // Map reported services from /api/admin/overview into healthMap where missing
        for (const svc of overview.services ?? []) {
          const svcKey = String(svc?.id || svc?.name || '').toLowerCase();
          const st: NodeHealth['status'] =
            svc?.status === 'healthy'
              ? 'healthy'
              : svc?.status === 'degraded' || svc?.status === 'rebooting'
                ? 'warning'
                : svc?.status === 'unhealthy' || svc?.status === 'down' || svc?.status === 'unreachable'
                  ? 'error'
                  : 'unknown';
          const entry: NodeHealth = {
            id: svcKey,
            name: String(svc?.name || svcKey),
            status: st,
            message: `/api/admin/overview: ${svc?.status || 'unknown'}`,
            response_time_ms: typeof svc?.latencyMs === 'number' ? svc.latencyMs : undefined,
            lastChecked: now,
          };
          if (svcKey.includes('mcp') && !next['render-mcp']) {
            next['render-mcp'] = entry;
            next['eco-mcp'] = entry;
          } else if ((svcKey.includes('api') || svcKey.includes('gateway')) && !next['render-api']) {
            next['render-api'] = entry;
            next['eco-gateway'] = entry;
          } else if ((svcKey.includes('core') || svcKey.includes('primary')) && !next['render-core']) {
            next['render-core'] = entry;
            next['eco-core'] = entry;
          } else if (svcKey.includes('worker') && !next['render-worker']) {
            next['render-worker'] = entry;
            next['eco-worker'] = entry;
          } else if ((svcKey.includes('browser') || svcKey.includes('scraper')) && !next['render-browser']) {
            next['render-browser'] = entry;
            next['eco-browser'] = entry;
          } else if (svcKey.includes('brain') && !next['render-brain']) {
            next['render-brain'] = entry;
            next['eco-brain'] = entry;
          }
        }

        for (const conn of conns) {
          const mapped: NodeHealth['status'] =
            conn.status === 'connected' ? 'healthy' : conn.status === 'error' ? 'error' : 'warning';
          if (conn.id === 'supabase' && !next['eco-supabase']) {
            next['eco-supabase'] = {
              id: 'eco-supabase',
              name: 'Supabase Postgres & Auth',
              status: mapped,
              message: conn.detail,
              response_time_ms: ms,
              lastChecked: now,
            };
          } else if (conn.id === 'github' && !next['eco-github']) {
            next['eco-github'] = {
              id: 'eco-github',
              name: 'GitHub CI/CD',
              status: mapped,
              message: conn.detail,
              response_time_ms: ms,
              lastChecked: now,
            };
          } else if (conn.id === 'infisical' && !next['eco-infisical']) {
            next['eco-infisical'] = {
              id: 'eco-infisical',
              name: 'Infisical Secret Vault',
              status: mapped,
              message: conn.detail,
              response_time_ms: ms,
              lastChecked: now,
            };
          }
        }

        for (const dep of overview.deployments ?? []) {
          if (dep.id === 'github-core' || dep.id === 'github-public') {
            const existing = next['eco-github'];
            const depOk = dep.status === 'success' || dep.status === 'live';
            next['eco-github'] = {
              id: 'eco-github',
              name: 'GitHub CI/CD',
              status: existing?.status === 'error' ? 'error' : depOk ? 'healthy' : 'warning',
              message: `${dep.service}: ${dep.status}${dep.commit ? ` (${dep.commit})` : ''}`,
              response_time_ms: existing?.response_time_ms ?? ms,
              lastChecked: now,
            };
          } else if (dep.id === 'cloudflare-studio' && dep.status !== 'unconfigured') {
            const cfOk = dep.status === 'success' || dep.status === 'active' || dep.status === 'live';
            next['eco-studio'] = {
              id: 'eco-studio',
              name: 'Studio UI',
              status: cfOk ? 'healthy' : 'warning',
              message: `Cloudflare Pages: ${dep.status}${dep.commit ? ` (${dep.commit})` : ''}`,
              response_time_ms: ms,
              lastChecked: now,
            };
          }
        }
      }
    } catch {
      // Direct probes remain intact even if /admin-api/overview is unavailable
    }

    // 6. Studio UI client runtime (self fallback if Cloudflare deploy check was not available)
    if (!next['eco-studio']) {
      next['eco-studio'] = {
        id: 'eco-studio',
        name: 'Studio UI',
        status: 'healthy',
        message: 'Browser SPA Active',
        lastChecked: now,
      };
    }

    // Ensure every defined node has an explicit honest state (unknown if no live collector reported it)
    for (const def of [...RENDER_7_SERVICES, ...ECOSYSTEM_NODES]) {
      if (!next[def.id]) {
        next[def.id] = {
          id: def.id,
          name: def.name,
          status: 'unknown',
          message: 'No direct health probe reported for this satellite yet.',
          lastChecked: now,
        };
      }
    }

    // Apply simulated fault overrides if user toggled test mode
    simulatedFailureIds.forEach((id) => {
      if (next[id]) {
        next[id] = {
          ...next[id],
          status: 'error',
          statusCode: 503,
          message: 'CRITICAL FAILURE: Simulated outage active',
        };
      }
    });

    setHealthMap(next);
    setLatencyHistory((prev) => {
      const updated = { ...prev };
      for (const [id, h] of Object.entries(next)) {
        if (typeof h.response_time_ms === 'number') {
          const list = [...(updated[id] || []), h.response_time_ms];
          updated[id] = list.slice(-8);
        }
      }
      return updated;
    });
    // বাংলা মন্তব্য: কয়টি নোড সত্যিই প্রোব সফল হয়েছে — সব ব্যর্থ হলে ব্যাজ DEGRADED।
    const okCount = Object.values(next).filter((h) => h.status === 'healthy').length;
    setProbeMeta({
      at: now,
      okCount,
      error: okCount === 0 ? 'সব প্রোব ব্যর্থ — কোনো নোডে পৌঁছানো যায়নি।' : undefined,
    });
    setIsProbing(false);
  };

  useEffect(() => {
    probeAllServices();
    if (!autoProbeEnabled) return;
    const interval = setInterval(probeAllServices, 30000);
    return () => clearInterval(interval);
  }, [simulatedFailureIds, autoProbeEnabled]);

  useEffect(() => {
    let active = true;
    adminIncidentService
      .list()
      .then((res) => {
        if (!active || res.incidents.length === 0) return;
        const mapped: Record<string, NodeIncident> = {};
        const allNodes = [...RENDER_7_SERVICES, ...ECOSYSTEM_NODES];
        for (const inc of res.incidents) {
          if (inc.status === 'resolved') continue;
          const node = allNodes.find(
            (n) =>
              inc.sourceAlertId === `topo-${n.id}` ||
              inc.service === n.id ||
              inc.service === n.name
          );
          if (node && !mapped[node.id]) {
            mapped[node.id] = {
              id: inc.id,
              backendId: inc.id,
              nodeId: node.id,
              stage: inc.status,
              severity: inc.severity === 'critical' ? 'critical' : 'warning',
              summary: inc.description || inc.title,
              updatedAt: new Date(inc.updatedAt).getTime() || Date.now(),
            };
          }
        }
        if (Object.keys(mapped).length > 0) {
          setIncidentsByNode((prev) => ({ ...mapped, ...prev }));
        }
      })
      .catch(() => {
        // Offline / unauthenticated tests gracefully skip hydration
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleSimulateFailure = (nodeId: string) => {
    setSimulatedFailureIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  };

  const activeNodes = useMemo(() => {
    return viewMode === 'render-mesh' ? RENDER_7_SERVICES : ECOSYSTEM_NODES;
  }, [viewMode]);

  const activeEdges = useMemo(() => {
    return viewMode === 'render-mesh' ? RENDER_EDGES : ECOSYSTEM_EDGES;
  }, [viewMode]);

  const meshNodes = useMemo(
    () =>
      mapOverviewToMeshNodes(overviewPayload, healthMap, incidentsByNode, simulatedFailureIds),
    [overviewPayload, healthMap, incidentsByNode, simulatedFailureIds]
  );

  const placedMeshMap = useMemo(() => {
    const base = buildPlanetaryLayout(meshNodes);
    const adjusted = new Map(base);
    for (const [id, node] of adjusted.entries()) {
      const off = nodeOffsets[id];
      if (off) {
        adjusted.set(id, { ...node, x: node.x + off.dx, y: node.y + off.dy });
      }
    }
    return adjusted;
  }, [meshNodes, nodeOffsets]);
  const placedMeshNodes = useMemo(() => Array.from(placedMeshMap.values()), [placedMeshMap]);

  // বাংলা মন্তব্য: নির্বাচিত বা হোভার করা নোডের সংযুক্ত এজ ও প্রতিবেশীদের ব্লেম-পাথ হাইলাইট করা হয়।
  const focusNodeId = hoveredNodeId || selectedNodeId;
  const activeNeighborhood = useMemo(() => {
    if (!focusNodeId || viewMode !== 'planetary-mesh') return null;
    if (!placedMeshMap.has(focusNodeId)) return null;
    return computeNeighborTopology(focusNodeId, SUPREMEAI_MESH_EDGES);
  }, [focusNodeId, viewMode, placedMeshMap]);

  // বাংলা মন্তব্য: From -> To দুটি নোডের সংক্ষিপ্ত পথ (Shortest-Path BFS) নির্ণয়।
  const tracedPath = useMemo(() => {
    if (!pathStartId || !pathEndId) {
      return { found: false, nodeIds: [] as string[], edgeIds: [] as string[] };
    }
    return computeShortestPathBFS(pathStartId, pathEndId, SUPREMEAI_MESH_EDGES);
  }, [pathStartId, pathEndId]);

  const tracedNodeSet = useMemo(() => new Set(tracedPath.nodeIds), [tracedPath]);
  const tracedEdgeSet = useMemo(() => new Set(tracedPath.edgeIds), [tracedPath]);

  // বাংলা মন্তব্য: বাস্তবে offline / degraded / drift থাকা নোডগুলোর প্রায়োরিটি তালিকা (কোনো ডামি আইটেম নয়)।
  const attentionNodes = useMemo(() => {
    const rank: Record<string, number> = { offline: 0, degraded: 1, drift: 2 };
    return meshNodes
      .filter((n) => n.status === 'offline' || n.status === 'degraded' || n.status === 'drift')
      .sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9));
  }, [meshNodes]);

  // Broken / Error Nodes Counter
  const brokenNodes = useMemo(() => {
    if (viewMode === 'planetary-mesh' || viewMode === 'constellation') {
      return meshNodes.filter((n) => n.status === 'offline');
    }
    return Object.values(healthMap).filter(
      (h) => h.status === 'error' || (h.statusCode && h.statusCode >= 400)
    );
  }, [viewMode, meshNodes, healthMap]);

  const warningNodes = useMemo(() => {
    if (viewMode === 'planetary-mesh' || viewMode === 'constellation') {
      return meshNodes.filter((n) => n.status === 'degraded' || n.status === 'drift');
    }
    return Object.values(healthMap).filter((h) => h.status === 'warning');
  }, [viewMode, meshNodes, healthMap]);

  const meshNodeToDrawerDef = (m: MeshNode): ServiceNodeDef => {
    const kindMeta = KIND_META[m.kind];
    const incidentsCount = Number(m.metadata.activeIncidents || 0);
    return {
      id: m.id,
      name: m.label,
      platform: (m.provider as ServiceNodeDef['platform']) || 'Render',
      renderName: m.id,
      role: `${kindMeta.description} (${m.subtitle})`,
      codebasePath: m.sha ? `commit ${m.sha}` : m.url || kindMeta.label,
      port: m.latencyMs !== undefined ? `${m.latencyMs}ms` : 'Unmeasured',
      healthPath: m.url || '/api/admin/overview',
      category: m.kind === 'provider' ? 'storage' : 'render',
      icon: m.kind === 'tower' ? '🗼' : m.kind === 'provider' ? '☁️' : m.kind === 'repo' ? '📦' : m.kind === 'frontend' ? '🌐' : m.kind === 'agent' ? '🤖' : '⚙️',
      x: 0,
      y: 0,
      blastRadius:
        incidentsCount > 0
          ? `${incidentsCount} active incident${incidentsCount > 1 ? 's' : ''} mapped from /api/admin/overview`
          : `Orbital Ring: ${kindMeta.label}`,
    };
  };

  const selectedMeshNode = useMemo(() => {
    if (!selectedNodeId) return null;
    return meshNodes.find((n) => n.id === selectedNodeId) || null;
  }, [selectedNodeId, meshNodes]);

  const selectedNode = useMemo(() => {
    if (!selectedNodeId) return null;
    const direct =
      RENDER_7_SERVICES.find((n) => n.id === selectedNodeId) ||
      ECOSYSTEM_NODES.find((n) => n.id === selectedNodeId);
    if (direct) return direct;
    return selectedMeshNode ? meshNodeToDrawerDef(selectedMeshNode) : null;
  }, [selectedNodeId, selectedMeshNode]);

  const selectedHealth: NodeHealth | null = useMemo(() => {
    if (!selectedNodeId) return null;
    if (healthMap[selectedNodeId]) return healthMap[selectedNodeId];
    if (!selectedMeshNode) return null;
    const st: NodeHealth['status'] =
      selectedMeshNode.status === 'healthy'
        ? 'healthy'
        : selectedMeshNode.status === 'degraded' || selectedMeshNode.status === 'drift'
          ? 'warning'
          : selectedMeshNode.status === 'unknown'
            ? 'unknown'
            : 'error';
    const activeInc = Number(selectedMeshNode.metadata.activeIncidents || 0);
    return {
      id: selectedMeshNode.id,
      name: selectedMeshNode.label,
      status: st,
      response_time_ms: selectedMeshNode.latencyMs,
      message: `${STATUS_META[selectedMeshNode.status].label}${selectedMeshNode.sha ? ` · SHA ${selectedMeshNode.sha}` : ''}${activeInc > 0 ? ` · ${activeInc} active incident(s)` : ''}`,
      lastChecked: lastProbeTime,
    };
  }, [selectedNodeId, healthMap, selectedMeshNode, lastProbeTime]);

  const activeIncident = selectedNodeId ? incidentsByNode[selectedNodeId] : undefined;

  const isMeshNodeHighlighted = (node: MeshNode): boolean => {
    if (kindFilter !== 'all' && node.kind !== kindFilter) return false;
    const q = graphSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      node.label.toLowerCase().includes(q) ||
      node.subtitle.toLowerCase().includes(q) ||
      (node.provider || '').toLowerCase().includes(q) ||
      node.kind.toLowerCase().includes(q);
    if (!matchesSearch) return false;
    if (issuesOnly) {
      const activeInc = Number(node.metadata.activeIncidents || 0);
      if (!(node.status === 'offline' || node.status === 'degraded' || node.status === 'drift' || activeInc > 0)) {
        return false;
      }
    }
    if (tracedPath.found && !tracedNodeSet.has(node.id)) {
      return false;
    }
    if (!tracedPath.found && activeNeighborhood && !activeNeighborhood.connectedNodeIds.has(node.id)) {
      return false;
    }
    return true;
  };

  const isNodeHighlighted = (node: ServiceNodeDef): boolean => {
    const q = graphSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      node.name.toLowerCase().includes(q) ||
      node.platform.toLowerCase().includes(q) ||
      node.role.toLowerCase().includes(q);
    if (!issuesOnly) return matchesSearch;
    const st = healthMap[node.id]?.status;
    return matchesSearch && (st === 'error' || st === 'warning');
  };

  const handleTopologyActionCompleted = (payload: {
    nodeId: string;
    actionId: TopologyActionId;
    event: TopologyNodeAuditEvent;
    latencyMs?: number;
    probeStatus?: 'healthy' | 'degraded' | 'offline';
  }) => {
    setAuditByNode((prev) => ({
      ...prev,
      [payload.nodeId]: [payload.event, ...(prev[payload.nodeId] ?? [])].slice(0, 25),
    }));

    if (payload.actionId === 'mute' || payload.actionId === 'unmute') {
      setNodeFlags((prev) => ({
        ...prev,
        [payload.nodeId]: { ...prev[payload.nodeId], muted: payload.actionId === 'mute' },
      }));
    } else if (payload.actionId === 'maintenance_on' || payload.actionId === 'maintenance_off') {
      setNodeFlags((prev) => ({
        ...prev,
        [payload.nodeId]: {
          ...prev[payload.nodeId],
          maintenance: payload.actionId === 'maintenance_on',
        },
      }));
    } else if (payload.actionId === 'probe' && typeof payload.latencyMs === 'number') {
      setLatencyHistory((prev) => ({
        ...prev,
        [payload.nodeId]: [...(prev[payload.nodeId] ?? []), payload.latencyMs!].slice(-12),
      }));
      if (payload.probeStatus) {
        const mapped: NodeHealth['status'] =
          payload.probeStatus === 'healthy'
            ? 'healthy'
            : payload.probeStatus === 'degraded'
              ? 'warning'
              : 'error';
        setHealthMap((prev) => ({
          ...prev,
          [payload.nodeId]: {
            id: payload.nodeId,
            name: prev[payload.nodeId]?.name || payload.nodeId,
            status: mapped,
            response_time_ms: payload.latencyMs,
            message: payload.event.message,
            lastChecked: Date.now(),
          },
        }));
      }
    }
    toast.success(
      payload.event.outcome === 'queued' ? 'Action queued' : 'Action recorded',
      payload.event.message
    );
  };

  // বাংলা মন্তব্য: নির্দিষ্ট টপোলজি নোডের জন্য রিয়েল প্রোব, অডিট, ইনসিডেন্ট ও মেটাডেটা থেকে লগ ইভেন্ট তৈরি করে মোডাল খোলে।
  const openNodeLogsModal = (params: {
    id: string;
    title: string;
    subtitle: string;
    status: string;
    statusText: string;
    latencyMs?: number | null;
    sha?: string | null;
    healthMsg?: string;
    blastRadius?: string;
  }) => {
    const events: GraphNodeLogEntry[] = [];
    const h = healthMap[params.id];
    const inc = incidentsByNode[params.id];
    const audits = auditByNode[params.id] ?? [];

    if (inc && inc.stage !== 'resolved') {
      events.push({
        id: `inc-${inc.id}`,
        timestamp: new Date(inc.updatedAt).toISOString(),
        source: 'Incident Manager',
        level: inc.severity === 'critical' ? 'error' : 'warning',
        message: `[${inc.stage.toUpperCase()}] ${inc.summary}`,
      });
    }

    if (h) {
      events.push({
        id: `probe-${params.id}-${h.lastChecked || lastProbeTime}`,
        timestamp: new Date(h.lastChecked || lastProbeTime).toISOString(),
        source: 'Health Prober',
        level: h.status === 'error' ? 'error' : h.status === 'warning' ? 'warning' : 'info',
        message:
          h.message ||
          `Status: ${h.status}${typeof h.response_time_ms === 'number' ? ` (${h.response_time_ms}ms)` : ''}`,
        detail: h.statusCode ? `HTTP ${h.statusCode}` : undefined,
      });
    } else if (params.healthMsg) {
      events.push({
        id: `overview-${params.id}-${lastProbeTime}`,
        timestamp: new Date(lastProbeTime).toISOString(),
        source: '/api/admin/overview',
        level:
          params.status === 'offline' || params.status === 'error'
            ? 'error'
            : params.status === 'degraded' || params.status === 'drift' || params.status === 'warning'
              ? 'warning'
              : 'info',
        message: params.healthMsg,
      });
    }

    for (const ev of audits) {
      events.push({
        id: ev.id,
        timestamp: ev.createdAt,
        source: ev.actor || 'Operator Action',
        level: ev.outcome === 'failed' ? 'error' : ev.outcome === 'queued' ? 'warning' : 'info',
        message: `${ev.actionId}: ${ev.message}`,
      });
    }

    setLogModalTarget({
      id: params.id,
      title: params.title,
      subtitle: params.subtitle,
      status: params.status,
      statusText: params.statusText,
      latencyMs: params.latencyMs ?? h?.response_time_ms ?? null,
      metrics: [
        { label: 'Status', value: params.statusText },
        ...(typeof (params.latencyMs ?? h?.response_time_ms) === 'number'
          ? [{ label: 'Latency', value: `${params.latencyMs ?? h?.response_time_ms}ms` }]
          : []),
        ...(params.sha ? [{ label: 'Commit', value: params.sha }] : []),
        ...(params.blastRadius ? [{ label: 'Impact', value: params.blastRadius }] : []),
      ],
      logs: events,
      legacyTabId: 'admin-logs',
    });
  };

  // বাংলা মন্তব্য: জরুরি Restart Node / Drain Traffic কনফার্মেশন শেষে অডিটেড কন্ট্রোল-প্লেন অ্যাকশন চালায়।
  const handleConfirmMaintenance = async ({
    node,
    action,
    reason,
  }: {
    node: NodeMaintenanceTarget;
    action: EmergencyMaintenanceAction;
    reason: string;
  }) => {
    const actionId = action === 'restart' ? 'restart_request' : 'maintenance_on';
    const res = await controlCenterService.executeTopologyAction({
      nodeId: node.topologyNodeId || node.id,
      nodeLabel: node.title,
      actionId,
      reason,
    });
    setPendingMaintenance(null);
    if (res.event) {
      handleTopologyActionCompleted({
        nodeId: node.id,
        actionId,
        event: res.event,
        latencyMs: res.latencyMs,
        probeStatus: res.probeStatus,
      });
    } else {
      toast.success(
        action === 'restart' ? 'Restart requested' : 'Traffic drain active',
        res.message || `${node.title} updated`
      );
    }
  };

  const handleMeshPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    const dxScreen = e.clientX - drag.startClientX;
    const dyScreen = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dxScreen, dyScreen) < 4) return;
    drag.moved = true;

    const svgRect = e.currentTarget.getBoundingClientRect();
    const scaleX = svgRect.width > 0 ? WORLD.width / (svgRect.width * zoomScale) : 1;
    const scaleY = svgRect.height > 0 ? WORLD.height / (svgRect.height * zoomScale) : 1;

    if (drag.type === 'pan') {
      setPanOffset({
        x: drag.origX + dxScreen * scaleX,
        y: drag.origY + dyScreen * scaleY,
      });
    } else if (drag.type === 'node' && drag.nodeId) {
      setNodeOffsets((prev) => ({
        ...prev,
        [drag.nodeId!]: {
          dx: drag.origX + dxScreen * scaleX,
          dy: drag.origY + dyScreen * scaleY,
        },
      }));
    }
  };

  const handleMeshPointerUp = () => {
    dragStateRef.current = null;
  };

  const transitionIncident = async (node: ServiceNodeDef, stage: IncidentStage) => {
    const h = healthMap[node.id];
    const existing = incidentsByNode[node.id];
    const localId = existing?.id || `inc_${node.id}_${Date.now()}`;
    const summary = h?.message || node.blastRadius;

    setIncidentsByNode((prev) => ({
      ...prev,
      [node.id]: {
        id: localId,
        backendId: existing?.backendId,
        nodeId: node.id,
        stage,
        severity: h?.status === 'error' ? 'critical' : 'warning',
        summary,
        updatedAt: Date.now(),
      },
    }));

    try {
      if (stage === 'open' && (!existing?.backendId || existing.stage === 'resolved')) {
        const res = await adminIncidentService.create({
          title: `${node.name} disruption (${node.platform})`,
          service: node.id,
          severity: h?.status === 'error' ? 'critical' : 'high',
          description: summary,
          sourceAlertId: `topo-${node.id}`,
        });
        setIncidentsByNode((prev) => ({
          ...prev,
          [node.id]: {
            id: res.incident.id,
            backendId: res.incident.id,
            nodeId: node.id,
            stage: res.incident.status,
            severity: res.incident.severity === 'critical' ? 'critical' : 'warning',
            summary: res.incident.description || summary,
            updatedAt: Date.now(),
          },
        }));
        toast.success('Incident tracked', `${node.name} synced to Incident Manager`);
      } else if (existing?.backendId) {
        const res = await adminIncidentService.update(existing.backendId, {
          status: stage,
          note: `Transitioned to ${stage} from Architecture Topology (${node.name})`,
        });
        setIncidentsByNode((prev) => ({
          ...prev,
          [node.id]: {
            ...prev[node.id],
            backendId: res.incident.id,
            stage: res.incident.status,
            updatedAt: Date.now(),
          },
        }));
        toast.success(`Incident ${stage}`, node.name);
      }
    } catch {
      // Keep optimistic node state even if API write fails
    }
  };

  return (
    <div className="bg-slate-950/80 backdrop-blur-md border border-slate-800/80 rounded-2xl p-5 text-slate-100 shadow-2xl space-y-4">
      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="p-1.5 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-cyan-400">
              <Network className="w-5 h-5" />
            </span>
            <h2 className="text-lg font-bold tracking-tight text-white flex items-center gap-2">
              {t.topologyTitle}
              <span className="text-xs px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 font-mono font-normal">
                {typeof probeMeta.okCount === 'number'
                  ? `${probeMeta.okCount} probes OK`
                  : 'Live Probes'}
              </span>
              <DataSourceBadge
                source={dataSource.source}
                reason={dataSource.reason}
                ageMs={dataSource.ageMs}
              />
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Interactive dependency mapping across Render services, Supabase PostgreSQL, Upstash
            Redis, compute cluster, Infisical, and AI Squad.
          </p>
        </div>

        {/* View Switcher Tabs & Live Health Badge */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex flex-wrap items-center bg-slate-900 border border-slate-800 rounded-xl p-1">
            <button
              type="button"
              data-testid="topology-tab-planetary-mesh"
              onClick={() => setViewMode('planetary-mesh')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'planetary-mesh'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Orbit className="w-3.5 h-3.5" />
              <span>Planetary Mesh</span>
            </button>
            <button
              type="button"
              data-testid="topology-tab-constellation"
              onClick={() => setViewMode('constellation')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'constellation'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
              <span>8-Domain Atlas</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('full-ecosystem')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'full-ecosystem'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Full Ecosystem</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('render-mesh')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'render-mesh'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Server className="w-3.5 h-3.5" />
              <span>7 Render Mesh</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('codebase-matrix')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'codebase-matrix'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <FolderGit2 className="w-3.5 h-3.5" />
              <span>Codebase Map</span>
            </button>
          </div>

          {/* Dynamic Status Counter Badge */}
          {brokenNodes.length > 0 ? (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-rose-950/80 border border-rose-500/50 text-rose-200 font-semibold text-xs font-mono tabular-nums">
              <span className="w-2 h-2 rounded-full bg-rose-500" />
              <span>{brokenNodes.length} Offline</span>
            </div>
          ) : warningNodes.length > 0 ? (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-950/60 border border-amber-500/40 text-amber-200 font-semibold text-xs font-mono tabular-nums">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              <span>{warningNodes.length} Degraded / Drift</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 font-semibold text-xs">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span>Nominal</span>
            </div>
          )}

          <button
            type="button"
            onClick={probeAllServices}
            disabled={isProbing}
            className="p-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-cyan-400 hover:border-slate-700 transition-colors cursor-pointer"
            title={t.liveProbeBtn}
          >
            <RefreshCw className={`w-4 h-4 ${isProbing ? 'animate-spin text-cyan-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* Control Tower Overview Telemetry Strip (populated from /api/admin/overview) */}
      {overviewMeta && (
        <div
          data-testid="topology-control-tower-strip"
          className="grid grid-cols-2 lg:grid-cols-4 gap-2.5"
        >
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
              Gateway Traffic
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-white mt-0.5">
              {overviewMeta.gatewayRpm ?? 0} RPM
              {typeof overviewMeta.avgLatencyMs === 'number' && (
                <span className="text-xs font-normal text-cyan-300 ml-1.5">
                  · {overviewMeta.avgLatencyMs}ms
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigateTab?.('incidents')}
            className="text-left rounded-xl border border-slate-800 bg-slate-900/60 hover:border-cyan-500/40 px-3 py-2 transition-colors cursor-pointer"
          >
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
              Active Incidents
            </div>
            <div
              className={`text-sm font-bold font-mono tabular-nums mt-0.5 ${
                (overviewMeta.criticalIncidents ?? 0) > 0
                  ? 'text-rose-400'
                  : (overviewMeta.activeIncidents ?? 0) > 0
                    ? 'text-amber-300'
                    : 'text-emerald-400'
              }`}
            >
              {overviewMeta.activeIncidents ?? 0} open
              {(overviewMeta.criticalIncidents ?? 0) > 0
                ? ` (${overviewMeta.criticalIncidents} critical)`
                : ''}
            </div>
          </button>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
              Integrations & Auth
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-white mt-0.5">
              {overviewMeta.totalConnections
                ? `${overviewMeta.connectedCount ?? 0}/${overviewMeta.totalConnections} connected`
                : `${overviewMeta.totalUsers ?? 0} users`}
              {overviewMeta.grafanaStatus === 'connected' && (
                <span className="text-[11px] text-emerald-400 ml-1.5">· Grafana OK</span>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
              Latest Deployments
            </div>
            <div className="text-[11px] font-mono text-cyan-300 truncate mt-1">
              {overviewMeta.deployments && overviewMeta.deployments.length > 0
                ? overviewMeta.deployments
                    .filter((d) => d.commit)
                    .slice(0, 2)
                    .map((d) => `${d.provider.split(' ')[0]}:${d.commit}`)
                    .join(' · ') || `${overviewMeta.deployments.length} tracked`
                : overviewMeta.provenance || 'live-gateway'}
            </div>
          </div>
        </div>
      )}

      {/* Priority Attention Strip — renders ONLY when real offline/degraded/drift nodes exist */}
      {attentionNodes.length > 0 && (
        <div
          data-testid="topology-attention-strip"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-950/25 px-3 py-2 text-xs"
        >
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-amber-300 shrink-0">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
            <span>Attention ({attentionNodes.length})</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {attentionNodes.slice(0, 6).map((node) => {
              const st = STATUS_META[node.status];
              return (
                <button
                  key={node.id}
                  type="button"
                  data-testid={`attention-jump-${node.id}`}
                  onClick={() => setSelectedNodeId(node.id)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-700/80 bg-slate-900/80 hover:border-cyan-400 text-[11px] font-medium text-slate-100 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: st.color }}
                  />
                  <span>{node.label}</span>
                  <span className="font-mono text-[10px] opacity-75">{st.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Content Area: Constellation Atlas, Codebase Matrix, or SVG Graph */}
      {viewMode === 'constellation' ? (
        <TopologyConstellationView
          meshNodes={meshNodes}
          selectedNodeId={selectedNodeId}
          onSelectNode={(id) => setSelectedNodeId(id)}
          onNavigateTab={onNavigateTab}
        />
      ) : viewMode === 'codebase-matrix' ? (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/40">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-900/80 text-slate-400 font-mono uppercase tracking-wider border-b border-slate-800">
              <tr>
                <th className="px-4 py-3">Service Name</th>
                <th className="px-4 py-3">Platform</th>
                <th className="px-4 py-3">Codebase Domain</th>
                <th className="px-4 py-3">Port / Protocol</th>
                <th className="px-4 py-3">Blast Radius</th>
                <th className="px-4 py-3">Live Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {ECOSYSTEM_NODES.map((svc) => {
                const h = healthMap[svc.id];
                const isErr = h?.status === 'error';
                return (
                  <tr
                    key={svc.id}
                    onClick={() => setSelectedNodeId(svc.id)}
                    className="hover:bg-slate-800/50 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-3 font-semibold text-white flex items-center gap-2 font-sans">
                      <span>{svc.icon}</span>
                      <span>{svc.name}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-sans text-[11px]">
                        {svc.platform}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-cyan-400 flex items-center gap-1.5">
                      <FileCode2 className="w-3.5 h-3.5 text-slate-500" />
                      <span>{svc.codebasePath}</span>
                    </td>
                    <td className="px-4 py-3 text-slate-400">{svc.port}</td>
                    <td className="px-4 py-3 text-slate-400 font-sans text-[11px]">
                      {svc.blastRadius}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          isErr
                            ? 'bg-red-500/20 text-red-400 border border-red-500/40'
                            : h?.status === 'unknown' || !h?.status
                              ? 'bg-slate-800 text-slate-400 border border-slate-700'
                              : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isErr
                              ? 'bg-red-500 animate-pulse'
                              : h?.status === 'unknown' || !h?.status
                                ? 'bg-slate-500'
                                : 'bg-emerald-400'
                          }`}
                        />
                        {h?.status || 'unknown'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-2.5">
          {/* Graph UX Toolbar: Search (/), Issues-only filter, Zoom & Center */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-900/70 px-3 py-2">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
              <div className="relative flex-1 max-w-xs">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  ref={searchInputRef}
                  type="search"
                  data-testid="topology-graph-search"
                  value={graphSearch}
                  onChange={(e) => setGraphSearch(e.target.value)}
                  placeholder="Filter services… (press /)"
                  aria-label="Filter topology services"
                  className="w-full pl-8 pr-3 py-1 rounded-lg text-xs bg-slate-950 border border-slate-800 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
                />
              </div>
              <button
                type="button"
                data-testid="topology-issues-only"
                onClick={() => setIssuesOnly((v) => !v)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  issuesOnly
                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                Issues only
              </button>
              <button
                type="button"
                data-testid="topology-autoprobe-toggle"
                aria-pressed={autoProbeEnabled}
                onClick={() => setAutoProbeEnabled((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  autoProbeEnabled
                    ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {autoProbeEnabled ? (
                  <Pause className="w-3 h-3" />
                ) : (
                  <Play className="w-3 h-3" />
                )}
                <span>Auto 30s</span>
              </button>
              {onNavigateTab && (
                <button
                  type="button"
                  data-testid="topology-open-incidents-btn"
                  onClick={() => onNavigateTab('incidents')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border bg-slate-950 border-slate-800 text-slate-300 hover:border-cyan-500/50 hover:text-white transition-colors cursor-pointer"
                >
                  <span>Incidents</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = Math.max(0.75, +(zoomScale - 0.15).toFixed(2));
                  if (next !== zoomScale) {
                    setZoomHistory((prev) => [...prev.slice(-19), { zoom: zoomScale, pan: panOffset }]);
                    setZoomScale(next);
                  }
                }}
                aria-label="Zoom out"
                className="p-1.5 rounded-lg bg-transparent border border-sky-500/30 text-slate-500 dark:text-slate-300 hover:text-sky-500 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-1.5 text-[11px] font-mono tabular-nums text-sky-600 dark:text-sky-300">
                {Math.round(zoomScale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => {
                  const next = Math.min(1.6, +(zoomScale + 0.15).toFixed(2));
                  if (next !== zoomScale) {
                    setZoomHistory((prev) => [...prev.slice(-19), { zoom: zoomScale, pan: panOffset }]);
                    setZoomScale(next);
                  }
                }}
                aria-label="Zoom in"
                className="p-1.5 rounded-lg bg-transparent border border-sky-500/30 text-slate-500 dark:text-slate-300 hover:text-sky-500 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                data-testid="topology-zoom-back-btn"
                onClick={() => {
                  setZoomHistory((prev) => {
                    if (prev.length === 0) {
                      setZoomScale(1);
                      setPanOffset({ x: 0, y: 0 });
                      return prev;
                    }
                    const last = prev[prev.length - 1];
                    setZoomScale(last.zoom);
                    setPanOffset(last.pan);
                    return prev.slice(0, -1);
                  });
                }}
                aria-label="Zoom back"
                title={
                  zoomHistory.length > 0
                    ? 'Zoom back to previous zoom/pan'
                    : 'Zoom back (reset to 100%)'
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-transparent border border-sky-500/35 text-[11px] font-mono text-sky-600 dark:text-sky-300 hover:bg-sky-500/10 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Zoom Back</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoomScale(1);
                  setPanOffset({ x: 0, y: 0 });
                  setZoomHistory([]);
                  setNodeOffsets({});
                  setKindFilter('all');
                  setPathStartId('');
                  setPathEndId('');
                  setSelectedNodeId(null);
                  setSelectedEdge(null);
                }}
                aria-label="Center graph view"
                title="Reset pan, zoom, drag positions & selection"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-transparent border border-sky-500/30 text-[11px] text-slate-600 dark:text-slate-300 hover:text-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LocateFixed className="w-3.5 h-3.5 text-cyan-400" />
                <span>Fit / Reset</span>
              </button>
            </div>
          </div>

          {/* Kind Filter Bar for Planetary Mesh */}
          {viewMode === 'planetary-mesh' && (
            <div
              data-testid="topology-kind-filters"
              className="flex flex-wrap items-center gap-1.5 px-1"
            >
              <button
                type="button"
                onClick={() => setKindFilter('all')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  kindFilter === 'all'
                    ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                All ({meshNodes.length})
              </button>
              {KIND_ORDER.map((kind) => {
                const count = meshNodes.filter((n) => n.kind === kind).length;
                const active = kindFilter === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    data-testid={`topology-filter-${kind}`}
                    onClick={() => setKindFilter(active ? 'all' : kind)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-slate-800 border-cyan-400 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: KIND_META[kind].accent }}
                    />
                    <span>{KIND_META[kind].label}</span>
                    <span className="font-mono tabular-nums opacity-70">{count}</span>
                  </button>
                );
              })}

              {/* Shortest-Path BFS Tracer (From -> To) */}
              <div className="ml-auto flex flex-wrap items-center gap-1.5 pt-1 sm:pt-0">
                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400">
                  <Route className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Trace:</span>
                </span>
                <select
                  aria-label="Trace path start node"
                  data-testid="topology-path-start"
                  value={pathStartId}
                  onChange={(e) => setPathStartId(e.target.value)}
                  className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-200 focus:outline-none focus:border-cyan-500"
                >
                  <option value="">From node…</option>
                  {meshNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </select>
                <span className="text-slate-500 text-xs">→</span>
                <select
                  aria-label="Trace path end node"
                  data-testid="topology-path-end"
                  value={pathEndId}
                  onChange={(e) => setPathEndId(e.target.value)}
                  className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-200 focus:outline-none focus:border-cyan-500"
                >
                  <option value="">To node…</option>
                  {meshNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </select>
                {(pathStartId || pathEndId) && (
                  <button
                    type="button"
                    data-testid="topology-path-clear"
                    onClick={() => {
                      setPathStartId('');
                      setPathEndId('');
                    }}
                    className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-[10px] font-mono text-slate-300 hover:text-white cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}

          {viewMode === 'planetary-mesh' && pathStartId && pathEndId && (
            <div
              data-testid="topology-path-summary"
              className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-[11px] font-mono ${
                tracedPath.found
                  ? 'border-cyan-500/40 bg-cyan-950/30 text-cyan-200'
                  : 'border-amber-500/40 bg-amber-950/30 text-amber-200'
              }`}
            >
              {tracedPath.found ? (
                <span>
                  Shortest path ({tracedPath.edgeIds.length} hop
                  {tracedPath.edgeIds.length === 1 ? '' : 's'}):{' '}
                  {tracedPath.nodeIds
                    .map((id) => placedMeshMap.get(id)?.label ?? id)
                    .join(' → ')}
                </span>
              ) : (
                <span>No connected graph path between selected nodes.</span>
              )}
            </div>
          )}

          {selectedEdge && (() => {
            const srcMesh = placedMeshMap.get(selectedEdge[0]);
            const tgtMesh = placedMeshMap.get(selectedEdge[1]);
            const srcNode = activeNodes.find((n) => n.id === selectedEdge[0]);
            const tgtNode = activeNodes.find((n) => n.id === selectedEdge[1]);
            const srcLabel = srcNode?.name ?? srcMesh?.label;
            const tgtLabel = tgtNode?.name ?? tgtMesh?.label;
            const tgtMeta = tgtNode
              ? `${tgtNode.port} · ${tgtNode.healthPath}`
              : tgtMesh
                ? `${KIND_META[tgtMesh.kind].label}${tgtMesh.latencyMs !== undefined ? ` · ${tgtMesh.latencyMs}ms` : ''}`
                : '';
            if (!srcLabel || !tgtLabel) return null;
            return (
              <div
                data-testid="topology-edge-inspector"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/40 bg-cyan-950/30 px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-cyan-300 font-semibold">
                    {srcLabel} → {tgtLabel}
                  </span>
                  <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                    {tgtMeta}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(selectedEdge[0])}
                    className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-200 hover:border-cyan-400 cursor-pointer"
                  >
                    Inspect {srcLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedNodeId(selectedEdge[1])}
                    className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-200 hover:border-cyan-400 cursor-pointer"
                  >
                    Inspect {tgtLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedEdge(null)}
                    aria-label="Close edge inspector"
                    className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })()}

        <div className="relative rounded-xl border border-[var(--theme-admin-border)] bg-transparent overflow-hidden">
          {viewMode === 'planetary-mesh' ? (
            <svg
              data-testid="planetary-mesh-svg"
              viewBox={`${(-panOffset.x).toFixed(1)} ${(-panOffset.y).toFixed(1)} ${(WORLD.width / zoomScale).toFixed(1)} ${(WORLD.height / zoomScale).toFixed(1)}`}
              className="w-full h-auto max-h-[640px] select-none block bg-transparent cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => {
                if ((e.target as Element).closest('[data-mesh-node="true"]')) return;
                dragStateRef.current = {
                  type: 'pan',
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origX: panOffset.x,
                  origY: panOffset.y,
                  moved: false,
                };
              }}
              onPointerMove={handleMeshPointerMove}
              onPointerUp={handleMeshPointerUp}
              onPointerLeave={() => {
                handleMeshPointerUp();
                setHoveredNodeId(null);
              }}
              onWheel={(e) => {
                if (!e.ctrlKey && !e.metaKey) return;
                e.preventDefault();
                const delta = e.deltaY > 0 ? -0.1 : 0.1;
                setZoomScale((z) => Math.max(0.65, Math.min(2.0, +(z + delta).toFixed(2))));
              }}
            >
              <defs>
                <pattern id="planetary-grid" width="32" height="32" patternUnits="userSpaceOnUse">
                  <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#1e293b" strokeWidth="0.5" />
                </pattern>
              </defs>
              <rect
                x={-WORLD.width}
                y={-WORLD.height}
                width={WORLD.width * 3}
                height={WORLD.height * 3}
                fill="url(#planetary-grid)"
                opacity="0.45"
              />

              {/* Concentric Orbital Rings matching buildPlanetaryLayout */}
              {[145, 245, 345, 395].map((ring) => (
                <ellipse
                  key={`orbit-${ring}`}
                  cx={CENTER.x}
                  cy={CENTER.y}
                  rx={ring * 1.18}
                  ry={ring * 0.92}
                  fill="none"
                  stroke="#1e293b"
                  strokeWidth="1"
                  strokeDasharray="4 6"
                  opacity="0.85"
                />
              ))}

              {/* Curved Bezier Edges with Blame-Path, Shortest-Path & Inline Labels */}
              {SUPREMEAI_MESH_EDGES.map((edge) => {
                const src = placedMeshMap.get(edge.source);
                const tgt = placedMeshMap.get(edge.target);
                if (!src || !tgt) return null;

                const isOfflineEdge = src.status === 'offline' || tgt.status === 'offline';
                const isSelected =
                  selectedEdge?.[0] === edge.source && selectedEdge?.[1] === edge.target;
                const isTraced = tracedPath.found && tracedEdgeSet.has(edge.id);
                const isBlamePath = Boolean(
                  !tracedPath.found && activeNeighborhood?.connectedEdgeIds.has(edge.id)
                );
                const isDimmed = Boolean(
                  (tracedPath.found && !isTraced) ||
                    (!tracedPath.found && activeNeighborhood && !isBlamePath && !isSelected)
                );
                const showLabel = isTraced || isSelected || isBlamePath;
                const d = edgePath(src, tgt);
                const stroke = isTraced
                  ? '#22d3ee'
                  : isSelected
                    ? '#38bdf8'
                    : isBlamePath
                      ? '#38bdf8'
                      : isOfflineEdge
                        ? 'rgba(239,68,68,0.75)'
                        : EDGE_COLORS[edge.kind];
                const midX = (src.x + tgt.x) / 2;
                const midY = (src.y + tgt.y) / 2;
                const labelText = edge.label || edge.kind;

                return (
                  <g
                    key={edge.id}
                    onClick={() => setSelectedEdge([edge.source, edge.target])}
                    opacity={isDimmed ? 0.14 : 1}
                    className="cursor-pointer transition-opacity"
                  >
                    <path d={d} fill="none" stroke="transparent" strokeWidth={12} />
                    <path
                      d={d}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={
                        isTraced ? 3 : isSelected || isBlamePath ? 2.6 : isOfflineEdge ? 2.1 : 1.4
                      }
                      strokeDasharray={isOfflineEdge && !isTraced ? '5 4' : undefined}
                    />
                    {showLabel && (
                      <g transform={`translate(${midX}, ${midY})`}>
                        <rect
                          x={-(labelText.length * 3.2 + 8)}
                          y={-8}
                          width={labelText.length * 6.4 + 16}
                          height={15}
                          rx={4}
                          fill="#0b1220"
                          stroke={stroke}
                          strokeWidth="0.9"
                          opacity="0.94"
                        />
                        <text
                          textAnchor="middle"
                          dy="2.8"
                          fontSize="8.5"
                          fontFamily="monospace"
                          fill="#e2e8f0"
                        >
                          {labelText}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Planetary Nodes mapped from /api/admin/overview (Draggable + Blame-Path Aware) */}
              {placedMeshNodes.map((node) => {
                const statusMeta = STATUS_META[node.status];
                const kindMeta = KIND_META[node.kind];
                const isSelected = selectedNodeId === node.id;
                const highlighted = isMeshNodeHighlighted(node);
                const activeInc = Number(node.metadata.activeIncidents || 0);
                const criticalInc = Number(node.metadata.criticalIncidents || 0);
                const globalInc = Number(node.metadata.globalActiveIncidents || 0);
                const flags = nodeFlags[node.id];

                return (
                  <g
                    key={node.id}
                    data-mesh-node="true"
                    data-testid={`mesh-node-${node.id}`}
                    transform={`translate(${node.x}, ${node.y})`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      const existing = nodeOffsets[node.id] ?? { dx: 0, dy: 0 };
                      dragStateRef.current = {
                        type: 'node',
                        nodeId: node.id,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origX: existing.dx,
                        origY: existing.dy,
                        moved: false,
                      };
                    }}
                    onClick={() => {
                      if (dragStateRef.current?.moved) return;
                      setSelectedNodeId(node.id);
                    }}
                    onMouseEnter={() => setHoveredNodeId(node.id)}
                    onMouseLeave={() => setHoveredNodeId((prev) => (prev === node.id ? null : prev))}
                    opacity={highlighted ? 1 : 0.22}
                    className="cursor-pointer transition-opacity hover:opacity-100"
                  >
                    {/* Outer Status Halo */}
                    <circle
                      r={node.r + 5}
                      fill="none"
                      stroke={isSelected ? '#38bdf8' : statusMeta.color}
                      strokeWidth={isSelected ? 2.5 : node.status === 'offline' ? 2.2 : 1.4}
                      strokeDasharray={
                        flags?.maintenance || node.status === 'drift' ? '4 3' : undefined
                      }
                      opacity={isSelected || node.status !== 'healthy' ? 0.95 : 0.65}
                    />

                    {/* Node Core */}
                    <circle
                      r={node.r}
                      fill="#0f172a"
                      stroke={kindMeta.accent}
                      strokeWidth={1.6}
                    />

                    {/* Center Status Indicator */}
                    <circle r={4.5} fill={statusMeta.color} />

                    {/* Status Icon Overlay (Green=Healthy, Yellow=Warning, Red=Critical) */}
                    <NodeStatusIconOverlay
                      cx={-node.r * 0.72}
                      cy={-node.r * 0.72}
                      radius={7.5}
                      health={normalizeOverlayHealth(node.status)}
                      title={`${node.label} — ${statusMeta.label}`}
                      testId={`mesh-status-overlay-${node.id}`}
                    />

                    {/* Incident Count Badge on Node when active incidents > 0 */}
                    {activeInc > 0 && (
                      <g
                        data-testid={`mesh-incident-badge-${node.id}`}
                        transform={`translate(${node.r * 0.72}, ${-node.r * 0.72})`}
                      >
                        <circle
                          r={10}
                          fill={criticalInc > 0 ? '#dc2626' : '#d97706'}
                          stroke="#0f172a"
                          strokeWidth={1.5}
                        />
                        <text
                          textAnchor="middle"
                          dy="3.5"
                          fontSize="9.5"
                          fontWeight="700"
                          fontFamily="monospace"
                          fill="#ffffff"
                        >
                          {activeInc}
                        </text>
                      </g>
                    )}

                    {/* Node Label */}
                    <text
                      y={node.r + 16}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="600"
                      fill="#f8fafc"
                      fontFamily="system-ui, sans-serif"
                    >
                      {node.label}
                    </text>

                    {/* Telemetry Line: Latency + SHA / Global Incidents */}
                    <text
                      y={node.r + 29}
                      textAnchor="middle"
                      fontSize="9.5"
                      fontFamily="monospace"
                      fill={node.status === 'offline' ? '#fca5a5' : '#94a3b8'}
                    >
                      {[
                        flags?.maintenance ? 'Maint' : statusMeta.label,
                        typeof node.latencyMs === 'number' ? `${node.latencyMs}ms` : '—',
                        node.sha ? node.sha : null,
                        node.id === 'tower-mcp' && globalInc > 0 ? `${globalInc} inc` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </text>

                    {/* Node Overlay Quick-Actions: Show Logs | Restart Node | Drain Traffic */}
                    <g transform={`translate(0, ${node.r + 44})`}>
                      <g
                        transform="translate(-44, 0)"
                        data-testid={`mesh-show-logs-${node.id}`}
                        role="button"
                        tabIndex={0}
                        aria-label={`Show Logs for ${node.label}`}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          openNodeLogsModal({
                            id: node.id,
                            title: node.label,
                            subtitle: `${KIND_META[node.kind].label} · ${node.subtitle}`,
                            status: node.status,
                            statusText: flags?.maintenance ? 'Maint' : statusMeta.label,
                            latencyMs: node.latencyMs,
                            sha: node.sha,
                            healthMsg: `Live status: ${statusMeta.label}${typeof node.latencyMs === 'number' ? ` · ${node.latencyMs}ms` : ''}${node.sha ? ` · SHA ${node.sha}` : ''}`,
                          });
                        }}
                      >
                        <title>Show latest system &amp; health events for {node.label}</title>
                        <rect
                          x={-28}
                          y={-8}
                          width={56}
                          height={16}
                          rx={4}
                          fill="rgba(14, 165, 233, 0.16)"
                          stroke="rgba(56, 189, 248, 0.55)"
                          strokeWidth={0.9}
                        />
                        <text
                          x={0}
                          y={3}
                          textAnchor="middle"
                          fontSize="8"
                          fontWeight="700"
                          fontFamily="monospace"
                          fill="#7dd3fc"
                        >
                          Show Logs
                        </text>
                      </g>

                      {(
                        [
                          {
                            action: 'restart' as const,
                            tx: 10,
                            w: 44,
                            label: 'Restart',
                            title: `Restart Node (${node.label}) — requires confirmation`,
                            aria: `Restart Node for ${node.label}`,
                            fill: 'rgba(239, 68, 68, 0.16)',
                            stroke: 'rgba(248, 113, 113, 0.6)',
                            textFill: '#fca5a5',
                          },
                          {
                            action: 'drain' as const,
                            tx: 54,
                            w: 36,
                            label: 'Drain',
                            title: `Drain Traffic (${node.label}) — requires confirmation`,
                            aria: `Drain Traffic for ${node.label}`,
                            fill: 'rgba(245, 158, 11, 0.16)',
                            stroke: 'rgba(251, 191, 36, 0.6)',
                            textFill: '#fde68a',
                          },
                        ] as const
                      ).map((btn) => (
                        <g
                          key={btn.action}
                          transform={`translate(${btn.tx}, 0)`}
                          data-testid={`mesh-${btn.action}-${node.id}`}
                          role="button"
                          tabIndex={0}
                          aria-label={btn.aria}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingMaintenance({
                              action: btn.action,
                              node: {
                                id: node.id,
                                topologyNodeId: node.id,
                                title: node.label,
                                subtitle: `${KIND_META[node.kind].label} · ${node.subtitle}`,
                                status: node.status,
                                statusText: statusMeta.label,
                              },
                            });
                          }}
                        >
                          <title>{btn.title}</title>
                          <rect
                            x={-btn.w / 2}
                            y={-8}
                            width={btn.w}
                            height={16}
                            rx={4}
                            fill={btn.fill}
                            stroke={btn.stroke}
                            strokeWidth={0.9}
                          />
                          <text
                            x={0}
                            y={3}
                            textAnchor="middle"
                            fontSize="8"
                            fontWeight="700"
                            fontFamily="monospace"
                            fill={btn.textFill}
                          >
                            {btn.label}
                          </text>
                        </g>
                      ))}
                    </g>
                  </g>
                );
              })}
            </svg>
          ) : (
          <svg
            viewBox={viewMode === 'render-mesh' ? '0 0 760 520' : '0 0 980 620'}
            className="w-full h-auto max-h-[620px] select-none block origin-top-left transition-transform"
            style={{
              background: 'radial-gradient(ellipse at center, #0d1527 0%, #080d1a 100%)',
              transform: `scale(${zoomScale})`,
            }}
          >
            {/* Background Grid Pattern */}
            <defs>
              <pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse">
                <path d="M 30 0 L 0 0 0 30" fill="none" stroke="#1e293b" strokeWidth="0.5" />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#grid)" opacity="0.6" />

            {/* Connecting Dependency Edges */}
            {activeEdges.map(([sourceId, targetId], idx) => {
              const srcNode = activeNodes.find((n) => n.id === sourceId);
              const tgtNode = activeNodes.find((n) => n.id === targetId);
              if (!srcNode || !tgtNode) return null;

              const srcHealth = healthMap[sourceId];
              const tgtHealth = healthMap[targetId];
              const isBrokenEdge = srcHealth?.status === 'error' || tgtHealth?.status === 'error';
              const isEdgeSelected =
                selectedEdge?.[0] === sourceId && selectedEdge?.[1] === targetId;

              const edgeColor = isEdgeSelected
                ? '#38bdf8'
                : isBrokenEdge
                  ? '#ef4444'
                  : '#334155';
              const strokeWidth = isEdgeSelected ? 3 : isBrokenEdge ? 2.5 : 1.5;

              const xOffset = viewMode === 'render-mesh' ? 65 : 70;
              const yOffset = viewMode === 'render-mesh' ? 30 : 31;

              return (
                <g
                  key={`edge-${idx}`}
                  onClick={() => setSelectedEdge([sourceId, targetId])}
                  className="cursor-pointer"
                >
                  <line
                    x1={srcNode.x + xOffset}
                    y1={srcNode.y + yOffset}
                    x2={tgtNode.x + xOffset}
                    y2={tgtNode.y + yOffset}
                    stroke="transparent"
                    strokeWidth={12}
                  />
                  <line
                    x1={srcNode.x + xOffset}
                    y1={srcNode.y + yOffset}
                    x2={tgtNode.x + xOffset}
                    y2={tgtNode.y + yOffset}
                    stroke={edgeColor}
                    strokeWidth={strokeWidth}
                    strokeDasharray={isBrokenEdge ? '4 3' : '6 4'}
                    opacity={isEdgeSelected || isBrokenEdge ? 0.95 : 0.6}
                  >
                    <animate
                      attributeName="stroke-dashoffset"
                      from="0"
                      to={isBrokenEdge ? '-14' : '-20'}
                      dur={isBrokenEdge ? '0.7s' : '1.8s'}
                      repeatCount="indefinite"
                    />
                  </line>
                </g>
              );
            })}

            {/* Service Nodes */}
            {activeNodes.map((node) => {
              const h = healthMap[node.id];
              const status = h?.status || 'unknown';
              const isError = status === 'error';
              const isSelected = selectedNodeId === node.id;
              const highlighted = isNodeHighlighted(node);
              const color = STATUS_COLOR[status];

              const cardWidth = viewMode === 'render-mesh' ? 130 : 140;
              const cardHeight = viewMode === 'render-mesh' ? 60 : 62;

              return (
                <g
                  key={node.id}
                  transform={`translate(${node.x}, ${node.y})`}
                  onClick={() => setSelectedNodeId(node.id)}
                  opacity={highlighted ? 1 : 0.25}
                  className="cursor-pointer transition-opacity hover:opacity-100"
                >
                  {/* Glowing Pulse Ring when Broken / Error */}
                  {isError && (
                    <rect
                      x="-6"
                      y="-6"
                      width={cardWidth + 12}
                      height={cardHeight + 12}
                      rx="14"
                      fill="none"
                      stroke="#ef4444"
                      strokeWidth="2.5"
                      opacity="0.6"
                      className="animate-ping"
                    />
                  )}

                  {/* Main Node Card */}
                  <rect
                    width={cardWidth}
                    height={cardHeight}
                    rx="10"
                    fill="#0f172a"
                    stroke={isSelected ? '#38bdf8' : color}
                    strokeWidth={isSelected ? 2.5 : isError ? 2.5 : 1.5}
                    style={{
                      filter: isError
                        ? 'drop-shadow(0 0 14px rgba(239, 68, 68, 0.8))'
                        : isSelected
                          ? 'drop-shadow(0 0 12px rgba(56, 189, 248, 0.5))'
                          : 'drop-shadow(0 2px 4px rgba(0, 0, 0, 0.5))',
                    }}
                  />

                  {/* Service Icon */}
                  <text x="14" y="24" fontSize="16">
                    {node.icon}
                  </text>

                  {/* Live Status Icon Overlay (Green/Yellow/Red/Slate) */}
                  <NodeStatusIconOverlay
                    cx={cardWidth - 13}
                    cy={13}
                    radius={7.5}
                    health={normalizeOverlayHealth(status)}
                    title={`${node.name} — ${status}`}
                    testId={`svc-status-overlay-${node.id}`}
                  />

                  {/* Service Title */}
                  <text
                    x="36"
                    y="24"
                    fontSize="11"
                    fontWeight="700"
                    fill="#f8fafc"
                    fontFamily="system-ui, sans-serif"
                  >
                    {node.name.length > 14 ? node.name.slice(0, 13) + '..' : node.name}
                  </text>

                  {/* Platform Tag */}
                  <text
                    x="14"
                    y="42"
                    fontSize="8.5"
                    fontFamily="monospace"
                    fill="#38bdf8"
                    fontWeight="600"
                  >
                    [{node.platform}]
                  </text>

                  {/* Codebase Folder / Port badge */}
                  <text
                    x="14"
                    y="54"
                    fontSize="9"
                    fontFamily="monospace"
                    fill={isError ? '#fca5a5' : '#94a3b8'}
                  >
                    {node.codebasePath.length > 13
                      ? node.codebasePath.slice(0, 11) + '..'
                      : node.codebasePath}
                  </text>

                  {/* Service Card Overlay Quick-Actions: Logs | Restart | Drain */}
                  <g transform={`translate(10, ${cardHeight - 17})`}>
                    <g
                      data-testid={`svc-show-logs-${node.id}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`Show Logs for ${node.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        openNodeLogsModal({
                          id: node.id,
                          title: node.name,
                          subtitle: `${node.platform} · ${node.codebasePath}`,
                          status,
                          statusText: status,
                          latencyMs: h?.response_time_ms ?? null,
                          healthMsg: h?.message || `${node.name} health: ${status}`,
                          blastRadius: node.blastRadius,
                        });
                      }}
                    >
                      <title>Show latest system &amp; health events for {node.name}</title>
                      <rect
                        width={36}
                        height={13}
                        rx={3}
                        fill="rgba(14, 165, 233, 0.16)"
                        stroke="rgba(56, 189, 248, 0.55)"
                        strokeWidth={0.75}
                      />
                      <text
                        x={18}
                        y={9}
                        textAnchor="middle"
                        fontSize="7"
                        fontWeight="700"
                        fontFamily="monospace"
                        fill="#7dd3fc"
                      >
                        Logs
                      </text>
                    </g>

                    {(
                      [
                        {
                          action: 'restart' as const,
                          tx: 40,
                          w: 38,
                          label: 'Restart',
                          title: `Restart Node (${node.name}) — requires confirmation`,
                          aria: `Restart Node for ${node.name}`,
                          fill: 'rgba(239, 68, 68, 0.16)',
                          stroke: 'rgba(248, 113, 113, 0.55)',
                          textFill: '#fca5a5',
                        },
                        {
                          action: 'drain' as const,
                          tx: 82,
                          w: 34,
                          label: 'Drain',
                          title: `Drain Traffic (${node.name}) — requires confirmation`,
                          aria: `Drain Traffic for ${node.name}`,
                          fill: 'rgba(245, 158, 11, 0.16)',
                          stroke: 'rgba(251, 191, 36, 0.55)',
                          textFill: '#fde68a',
                        },
                      ] as const
                    ).map((btn) => (
                      <g
                        key={btn.action}
                        transform={`translate(${btn.tx}, 0)`}
                        data-testid={`svc-${btn.action}-${node.id}`}
                        role="button"
                        tabIndex={0}
                        aria-label={btn.aria}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPendingMaintenance({
                            action: btn.action,
                            node: {
                              id: node.id,
                              topologyNodeId: node.id,
                              title: node.name,
                              subtitle: `${node.platform} · ${node.codebasePath}`,
                              status,
                              statusText: status,
                              blastRadius: node.blastRadius,
                            },
                          });
                        }}
                      >
                        <title>{btn.title}</title>
                        <rect
                          width={btn.w}
                          height={13}
                          rx={3}
                          fill={btn.fill}
                          stroke={btn.stroke}
                          strokeWidth={0.75}
                        />
                        <text
                          x={btn.w / 2}
                          y={9}
                          textAnchor="middle"
                          fontSize="7"
                          fontWeight="700"
                          fontFamily="monospace"
                          fill={btn.textFill}
                        >
                          {btn.label}
                        </text>
                      </g>
                    ))}
                  </g>
                </g>
              );
            })}
          </svg>
          )}

          {/* Hover Telemetry Tooltip Overlay */}
          {viewMode === 'planetary-mesh' && hoveredNodeId && (() => {
            const hovered = placedMeshMap.get(hoveredNodeId);
            if (!hovered) return null;
            const st = STATUS_META[hovered.status];
            const nb = computeNeighborTopology(hovered.id, SUPREMEAI_MESH_EDGES);
            return (
              <div className="pointer-events-none absolute top-3 right-3 max-w-xs rounded-xl border border-slate-700/90 bg-slate-950/92 px-3 py-2 text-[11px] shadow-xl">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-white">{hovered.label}</span>
                  <span className="font-mono text-[10px]" style={{ color: st.color }}>
                    {st.label}
                  </span>
                </div>
                <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                  {KIND_META[hovered.kind].label} · {hovered.subtitle}
                </div>
                <div className="text-[10px] font-mono tabular-nums text-cyan-300 mt-1">
                  {typeof hovered.latencyMs === 'number' ? `${hovered.latencyMs}ms` : 'Latency unmeasured'} ·{' '}
                  {nb.upstream.length} upstream · {nb.downstream.length} downstream
                </div>
              </div>
            );
          })()}

          {/* Quick Legend at bottom */}
          <div className="absolute bottom-2 left-3 flex flex-wrap items-center gap-4 text-[10px] text-slate-400 font-mono bg-slate-950/85 px-2.5 py-1 rounded-lg border border-slate-800/80">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400" /> Healthy
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-400" /> Degraded
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-rose-500" /> Offline / Drift
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-slate-400" /> Unverified
            </span>
            <span className="text-slate-600 hidden sm:inline">|</span>
            <span className="text-cyan-400">
              Drag canvas to pan · drag nodes to arrange · click any node or edge to inspect
            </span>
          </div>
        </div>
        </div>
      )}

      {/* Modular Tabbed Slide-out Diagnostic & Operator Drawer */}
      {selectedNode && (
        <TopologyNodeDrawer
          selectedNode={{
            id: selectedNode.id,
            name: selectedNode.name,
            platform: selectedNode.platform,
            renderName: selectedNode.renderName,
            role: selectedNode.role,
            codebasePath: selectedNode.codebasePath,
            port: String(selectedNode.port),
            healthPath: selectedNode.healthPath,
            icon: selectedNode.icon,
            blastRadius: selectedNode.blastRadius,
          }}
          selectedMeshNode={selectedMeshNode}
          selectedHealth={selectedHealth}
          allMeshNodes={meshNodes}
          edges={SUPREMEAI_MESH_EDGES}
          latencySamples={latencyHistory[selectedNode.id] ?? []}
          activeIncident={activeIncident}
          auditEvents={auditByNode[selectedNode.id] ?? []}
          nodeFlags={nodeFlags[selectedNode.id] ?? {}}
          isProbing={isProbing}
          isSimulatedOutage={simulatedFailureIds.has(selectedNode.id)}
          onClose={() => setSelectedNodeId(null)}
          onSelectNode={(id) => setSelectedNodeId(id)}
          onProbeAll={probeAllServices}
          onToggleSimulateFailure={toggleSimulateFailure}
          onTransitionIncident={(stage) => void transitionIncident(selectedNode, stage)}
          onTopologyActionCompleted={handleTopologyActionCompleted}
          onNavigateTab={onNavigateTab}
        />
      )}

      {/* Footer Info */}
      <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-500 font-mono pt-1 gap-2">
        <span>Last probe: {new Date(lastProbeTime).toLocaleTimeString()}</span>
        <span>
          7 Render Services + Supabase, Upstash, Kaggle, Infisical, AI Squad, Telegram & GitHub
        </span>
      </div>

      {/* Node System & Health Events Modal opened from any node's 'Show Logs' button */}
      <NodeLogsModal
        node={logModalTarget}
        onClose={() => setLogModalTarget(null)}
        onRefresh={probeAllServices}
        onOpenFullView={onNavigateTab}
      />

      {/* Emergency Maintenance Confirmation Dialog (Restart Node / Drain Traffic) */}
      <NodeMaintenanceConfirmModal
        pending={pendingMaintenance}
        onCancel={() => setPendingMaintenance(null)}
        onConfirm={handleConfirmMaintenance}
      />

      {/* বাংলা মন্তব্য: আগে visual-cockpit ট্যাবে থাকা VisualQueueConveyor ও ProviderRadar
          এখন এখানে মেরামত করা হয়েছে — আলাদা ট্যাবের দরকার নেই */}
      <VisualQueueConveyor />
      <ProviderRadar />
    </div>
  );
};

export default AdminArchitectureTopologyView;
