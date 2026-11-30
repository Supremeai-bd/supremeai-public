// বাংলা মন্তব্য: আর্কিটেকচার টপোলজি ভিউয়ের সার্ভিস ক্যাটালগ, টাইপ ডেফিনিশন এবং পিওর ম্যাপিং হেল্পার।

import { KIND_META, type MeshNode } from '../meshGraphLayout';
import type { NodeLogsModalTarget } from '../graph/NodeLogsModal';
import type { GraphNodeLogEntry } from '../graph/adminGraphTypes';
import type { TopologyNodeAuditEvent } from '../../../types/controlCenter';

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

export type IncidentStage = 'open' | 'acknowledged' | 'mitigated' | 'resolved';

export interface NodeIncident {
  id: string;
  backendId?: string;
  nodeId: string;
  stage: IncidentStage;
  severity: 'critical' | 'warning';
  summary: string;
  updatedAt: number;
}

export interface OverviewTelemetryMeta {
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
}

export const STATUS_COLOR: Record<string, string> = {
  healthy: '#22c55e',
  warning: '#eab308',
  error: '#ef4444',
  unknown: '#64748b',
};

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
  ['eco-studio', 'eco-gateway'],
  ['eco-telegram', 'eco-gateway'],
  ['eco-github', 'eco-runner'],
  ['eco-gateway', 'eco-mcp'],
  ['eco-gateway', 'eco-core'],
  ['eco-gateway', 'eco-redis'],
  ['eco-gateway', 'eco-providers'],
  ['eco-mcp', 'eco-core'],
  ['eco-mcp', 'eco-supabase'],
  ['eco-core', 'eco-browser'],
  ['eco-core', 'eco-worker'],
  ['eco-core', 'eco-brain'],
  ['eco-core', 'eco-supabase'],
  ['eco-worker', 'eco-kaggle'],
  ['eco-worker', 'eco-runner'],
  ['eco-brain', 'eco-redis'],
  ['eco-brain', 'eco-supabase'],
  ['eco-gateway', 'eco-infisical'],
  ['eco-core', 'eco-infisical'],
];

export interface NodeLogModalParams {
  id: string;
  title: string;
  subtitle: string;
  status: string;
  statusText: string;
  latencyMs?: number | null;
  sha?: string | null;
  healthMsg?: string;
  blastRadius?: string;
}

export function meshNodeToDrawerDef(m: MeshNode): ServiceNodeDef {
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
    icon:
      m.kind === 'tower'
        ? '🗼'
        : m.kind === 'provider'
          ? '☁️'
          : m.kind === 'repo'
            ? '📦'
            : m.kind === 'frontend'
              ? '🌐'
              : m.kind === 'agent'
                ? '🤖'
                : '⚙️',
    x: 0,
    y: 0,
    blastRadius:
      incidentsCount > 0
        ? `${incidentsCount} active incident${incidentsCount > 1 ? 's' : ''} mapped from /api/admin/overview`
        : `Orbital Ring: ${kindMeta.label}`,
  };
}

// বাংলা মন্তব্য: নির্দিষ্ট টপোলজি নোডের জন্য রিয়েল প্রোব, অডিট ও ইনসিডেন্ট থেকে লগ মোডাল পেলোড তৈরি করে।
export function buildNodeLogsModalTarget(
  params: NodeLogModalParams,
  healthMap: Record<string, NodeHealth>,
  incidentsByNode: Record<string, NodeIncident>,
  auditByNode: Record<string, TopologyNodeAuditEvent[]>,
  lastProbeTime: number
): NodeLogsModalTarget {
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

  return {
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
  };
}
