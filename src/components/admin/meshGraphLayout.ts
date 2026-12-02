import {
  resolveCanonicalMcpTowerUrl,
  resolveMeshServiceOrigin,
} from '../../config/endpoints';
import { DEFAULT_BACKEND_ORIGIN } from '../../config/platformEndpoints';

// বাংলা মন্তব্য: প্ল্যানেটারি অরবিটাল লেআউট ইঞ্জিন — সমস্ত হার্ডকোডেড ভুয়া SHA ও স্ট্যাটিক কোটা
// বাদ দিয়ে /api/admin/overview ও লাইভ প্রোব থেকে সৎভাবে নোড স্ট্যাটাস ও ড্রিফ্ট গণনা করা হয়।

export type MeshNodeKind =
  | 'tower'
  | 'provider'
  | 'repo'
  | 'frontend'
  | 'service'
  | 'agent';

export type MeshNodeStatus = 'healthy' | 'degraded' | 'drift' | 'offline' | 'unknown';

export interface MeshNode {
  id: string;
  kind: MeshNodeKind;
  label: string;
  subtitle: string;
  status: MeshNodeStatus;
  provider?: string;
  url?: string;
  latencyMs?: number;
  sha?: string;
  metadata: Record<string, string | number | boolean>;
}

export interface MeshEdge {
  id: string;
  source: string;
  target: string;
  kind: 'control' | 'runtime' | 'data' | 'deploy';
  label?: string;
}

export interface PlacedMeshNode extends MeshNode {
  x: number;
  y: number;
  r: number;
}

export const WORLD = { width: 1200, height: 860 };
export const CENTER = { x: WORLD.width / 2, y: WORLD.height / 2 };

export const KIND_ORDER: MeshNodeKind[] = [
  'tower',
  'provider',
  'repo',
  'frontend',
  'service',
  'agent',
];

export const KIND_META: Record<
  MeshNodeKind,
  {
    label: string;
    ring: number;
    accent: string;
    radius: number;
    description: string;
  }
> = {
  tower: {
    label: 'Control Tower',
    ring: 0,
    accent: '#38bdf8',
    radius: 36,
    description: 'MCP Control Plane at the center of the SupremeAI federation.',
  },
  provider: {
    label: 'Cloud Provider',
    ring: 145,
    accent: '#a78bfa',
    radius: 22,
    description: 'Managed infrastructure & state providers.',
  },
  repo: {
    label: 'Repository',
    ring: 245,
    accent: '#fbbf24',
    radius: 19,
    description: 'Canonical GitHub source-of-truth repositories.',
  },
  frontend: {
    label: 'Client / Edge',
    ring: 245,
    accent: '#34d399',
    radius: 19,
    description: 'User-facing Studio, Desktop, Android & Edge surfaces.',
  },
  service: {
    label: 'Runtime Service',
    ring: 345,
    accent: '#60a5fa',
    radius: 20,
    description: 'Live backend fleet & worker nodes.',
  },
  agent: {
    label: 'AI / Agent',
    ring: 395,
    accent: '#f472b6',
    radius: 17,
    description: 'Autonomous CI guards and notification bots.',
  },
};

export const STATUS_META: Record<
  MeshNodeStatus,
  { label: string; color: string; bg: string; border: string }
> = {
  healthy: {
    label: 'Healthy',
    color: '#34d399',
    bg: 'rgba(52,211,153,0.12)',
    border: 'rgba(52,211,153,0.45)',
  },
  degraded: {
    label: 'Degraded',
    color: '#fbbf24',
    bg: 'rgba(251,191,36,0.12)',
    border: 'rgba(251,191,36,0.45)',
  },
  drift: {
    label: 'SHA Drift',
    color: '#fb7185',
    bg: 'rgba(251,113,133,0.14)',
    border: 'rgba(251,113,133,0.5)',
  },
  offline: {
    label: 'Offline',
    color: '#f87171',
    bg: 'rgba(248,113,113,0.14)',
    border: 'rgba(248,113,113,0.5)',
  },
  unknown: {
    label: 'Unverified',
    color: '#94a3b8',
    bg: 'rgba(148,163,184,0.12)',
    border: 'rgba(148,163,184,0.35)',
  },
};

export const EDGE_COLORS: Record<MeshEdge['kind'], string> = {
  control: 'rgba(56,189,248,0.42)',
  runtime: 'rgba(96,165,250,0.38)',
  data: 'rgba(167,139,250,0.40)',
  deploy: 'rgba(251,191,36,0.38)',
};

// বাংলা মন্তব্য: সুপ্রিমএআই ফেডারেশনের ক্যানোনিকাল টপোলজি (কোনো হার্ডকোডেড SHA বা ভুয়া হেলথ ডিফল্ট নেই)।
export const SUPREMEAI_MESH_NODES: MeshNode[] = [
  {
    id: 'tower-mcp',
    kind: 'tower',
    label: 'MCP Control Tower',
    subtitle: 'Control Plane · JSON-RPC',
    status: 'unknown',
    provider: 'Render',
    url: resolveCanonicalMcpTowerUrl(),
    metadata: { region: 'Singapore', role: 'Central Orchestrator' },
  },
  // Providers (Ring 1)
  {
    id: 'prov-cloudflare',
    kind: 'provider',
    label: 'Cloudflare Edge',
    subtitle: 'Pages + Functions',
    status: 'unknown',
    provider: 'Cloudflare',
    metadata: { cdn: 'Global Edge' },
  },
  {
    id: 'prov-supabase',
    kind: 'provider',
    label: 'Supabase Postgres',
    subtitle: 'Auth + Relational DB',
    status: 'unknown',
    provider: 'Supabase',
    metadata: { engine: 'PostgreSQL + Auth' },
  },
  {
    id: 'prov-redis',
    kind: 'provider',
    label: 'Upstash Redis',
    subtitle: 'Cache + Rate Limit',
    status: 'unknown',
    provider: 'Upstash',
    metadata: { role: 'Failover Cache' },
  },
  {
    id: 'prov-infisical',
    kind: 'provider',
    label: 'Infisical Secrets',
    subtitle: 'Secrets Manager',
    status: 'unknown',
    provider: 'Infisical',
    metadata: { role: 'Secrets Sync' },
  },
  {
    id: 'prov-render',
    kind: 'provider',
    label: 'Render Fleet',
    subtitle: 'Backend Runtime Pool',
    status: 'unknown',
    provider: 'Render',
    metadata: { role: 'Service Host' },
  },
  // Repos & Frontends (Ring 2)
  {
    id: 'repo-core',
    kind: 'repo',
    label: 'supremeai (Core)',
    subtitle: 'main · awaiting commit',
    status: 'unknown',
    provider: 'GitHub',
    url: 'https://github.com/Supremeai-bd/supremeai',
    metadata: { branch: 'main', visibility: 'private' },
  },
  {
    id: 'repo-public',
    kind: 'repo',
    label: 'supremeai-public',
    subtitle: 'main · awaiting commit',
    status: 'unknown',
    provider: 'GitHub',
    url: 'https://github.com/Supremeai-bd/supremeai-public',
    metadata: { branch: 'main', framework: 'React 19 + Vite' },
  },
  {
    id: 'fe-studio',
    kind: 'frontend',
    label: 'Studio Web',
    subtitle: 'supremeai-studio.pages.dev',
    status: 'unknown',
    provider: 'Cloudflare',
    url: 'https://supremeai-studio.pages.dev',
    metadata: { runtime: 'Cloudflare Pages' },
  },
  {
    id: 'fe-desktop',
    kind: 'frontend',
    label: 'Desktop + Android',
    subtitle: 'Tauri v2 · Client Surface',
    status: 'unknown',
    provider: 'Tauri',
    metadata: { targets: 'Windows, Android', telemetry: 'Client-side only' },
  },
  // Runtime Services (Ring 3)
  {
    id: 'svc-primary',
    kind: 'service',
    label: 'Primary Core Node',
    subtitle: 'core/main.py',
    status: 'unknown',
    provider: 'Render',
    url: resolveMeshServiceOrigin('supremeai-primary-node-5xso', 'VITE_MESH_PRIMARY_NODE_URL'),
    metadata: { region: 'Singapore', role: 'decision-core' },
  },
  {
    id: 'svc-api',
    kind: 'service',
    label: 'Gateway API Shield',
    subtitle: 'gateway/service/app.py',
    status: 'unknown',
    provider: 'Render',
    url: DEFAULT_BACKEND_ORIGIN,
    metadata: { corsHardened: true, role: 'api-gateway' },
  },
  {
    id: 'svc-worker',
    kind: 'service',
    label: 'Async Worker Node',
    subtitle: 'Background jobs',
    status: 'unknown',
    provider: 'Render',
    url: resolveMeshServiceOrigin('supremeai-worker-node', 'VITE_MESH_WORKER_NODE_URL'),
    metadata: { role: 'async-worker' },
  },
  {
    id: 'svc-scraper',
    kind: 'service',
    label: 'Scraper Node',
    subtitle: 'Browser / Extraction',
    status: 'unknown',
    provider: 'Render',
    url: resolveMeshServiceOrigin('supremeai-scraper-node', 'VITE_MESH_SCRAPER_NODE_URL'),
    metadata: { role: 'browser-scraper' },
  },
  {
    id: 'svc-brain',
    kind: 'service',
    label: 'Tiny AI Brain',
    subtitle: 'Fast Router & Guard',
    status: 'unknown',
    provider: 'Render',
    url: resolveMeshServiceOrigin('supremeai-tiny-brain', 'VITE_MESH_TINY_BRAIN_URL'),
    metadata: { role: 'micro-ai-brain' },
  },
  // Agents (Ring 4)
  {
    id: 'agent-pr-guard',
    kind: 'agent',
    label: 'PR Landing Guard',
    subtitle: 'Unified CI Gate',
    status: 'unknown',
    provider: 'GitHub',
    metadata: { workflow: 'unified-pipeline.yml' },
  },
  {
    id: 'agent-telegram',
    kind: 'agent',
    label: 'Telegram Alert Bot',
    subtitle: 'Ops & Drift Alerts',
    status: 'unknown',
    provider: 'Telegram',
    metadata: { channel: 'Admin Ops' },
  },
];

export const SUPREMEAI_MESH_EDGES: MeshEdge[] = [
  { id: 'e1', source: 'tower-mcp', target: 'prov-cloudflare', kind: 'control', label: 'edge bridge' },
  { id: 'e2', source: 'tower-mcp', target: 'prov-supabase', kind: 'data', label: 'audit + state' },
  { id: 'e3', source: 'tower-mcp', target: 'prov-redis', kind: 'data', label: 'leases + cache' },
  { id: 'e4', source: 'tower-mcp', target: 'prov-infisical', kind: 'control', label: 'secrets' },
  { id: 'e5', source: 'tower-mcp', target: 'prov-render', kind: 'control', label: 'fleet control' },
  { id: 'e6', source: 'repo-core', target: 'prov-render', kind: 'deploy', label: 'main deploy' },
  { id: 'e7', source: 'repo-public', target: 'prov-cloudflare', kind: 'deploy', label: 'pages deploy' },
  { id: 'e8', source: 'fe-studio', target: 'prov-cloudflare', kind: 'runtime', label: 'edge proxy' },
  { id: 'e9', source: 'fe-desktop', target: 'svc-api', kind: 'runtime', label: 'api client' },
  { id: 'e10', source: 'prov-cloudflare', target: 'svc-api', kind: 'runtime', label: 'upstream api' },
  { id: 'e11', source: 'prov-render', target: 'svc-primary', kind: 'runtime' },
  { id: 'e12', source: 'prov-render', target: 'svc-api', kind: 'runtime' },
  { id: 'e13', source: 'prov-render', target: 'svc-worker', kind: 'runtime' },
  { id: 'e14', source: 'prov-render', target: 'svc-scraper', kind: 'runtime' },
  { id: 'e15', source: 'prov-render', target: 'svc-brain', kind: 'runtime' },
  { id: 'e16', source: 'svc-primary', target: 'prov-supabase', kind: 'data', label: 'postgres' },
  { id: 'e17', source: 'svc-primary', target: 'prov-redis', kind: 'data', label: 'redis' },
  { id: 'e18', source: 'agent-pr-guard', target: 'repo-core', kind: 'control', label: 'ci gate' },
  { id: 'e19', source: 'agent-telegram', target: 'tower-mcp', kind: 'control', label: 'ops alerts' },
];

export interface QuotaMetric {
  id: string;
  label: string;
  used: number;
  limit: number;
  unit: string;
  tone: 'emerald' | 'amber' | 'rose';
}

/**
 * বাংলা মন্তব্য: প্রতিটি নোডকে তার রিং অনুযায়ী সমান কৌণিক দূরত্বে (Radial Orbit) পজিশন করে।
 */
export function buildPlanetaryLayout(nodes: MeshNode[]): Map<string, PlacedMeshNode> {
  const placed = new Map<string, PlacedMeshNode>();

  const byRing = new Map<number, MeshNode[]>();
  for (const node of nodes) {
    const ring = KIND_META[node.kind].ring;
    const list = byRing.get(ring) ?? [];
    list.push(node);
    byRing.set(ring, list);
  }

  for (const [ring, group] of byRing.entries()) {
    if (ring === 0) {
      for (const n of group) {
        placed.set(n.id, {
          ...n,
          x: CENTER.x,
          y: CENTER.y,
          r: KIND_META[n.kind].radius,
        });
      }
      continue;
    }

    const angleOffset = (ring % 100) * 0.018;
    group.forEach((n, idx) => {
      const angle = (Math.PI * 2 * idx) / group.length - Math.PI / 2 + angleOffset;
      placed.set(n.id, {
        ...n,
        x: CENTER.x + Math.cos(angle) * ring * 1.18,
        y: CENTER.y + Math.sin(angle) * ring * 0.92,
        r: KIND_META[n.kind].radius,
      });
    });
  }

  return placed;
}

/** দুটি নোডের মধ্যে মসৃণ কোয়াড্রাটিক বেজিয়ার কার্ভ পাথ তৈরি করে */
export function edgePath(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const cx = mx - dy * 0.08;
  const cy = my + dx * 0.08;
  return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}

export interface OverviewMeshPayload {
  provenance?: string;
  summary?: {
    gatewayRpm?: number;
    avgLatencyMs?: number;
    totalUsers?: number;
    healthyServices?: number;
    unhealthyServices?: number;
    totalServices?: number;
  };
  incidents?: {
    total?: number;
    open?: number;
    acknowledged?: number;
    mitigated?: number;
    resolved?: number;
    criticalOpen?: number;
  };
  incidentsByService?: Record<string, { total: number; open: number; critical: number }>;
  services?: Array<{
    id?: string;
    name?: string;
    status?: string;
    latencyMs?: number;
  }>;
  connections?: Array<{
    id: string;
    name: string;
    status: string;
    detail: string;
  }>;
  deployments?: Array<{
    id: string;
    provider: string;
    service: string;
    status: string;
    commit: string | null;
  }>;
  grafana?: {
    configured?: boolean;
    status?: 'connected' | 'missing' | 'error';
    detail?: string;
  };
  integrations?: Record<string, boolean>;
}

export interface ProbeHealthHint {
  status: 'healthy' | 'warning' | 'error' | 'unknown';
  response_time_ms?: number;
  message?: string;
}

export interface NodeIncidentHint {
  stage: 'open' | 'acknowledged' | 'mitigated' | 'resolved';
  severity: 'critical' | 'warning';
}

const MESH_NODE_ALIASES: Record<string, string[]> = {
  'tower-mcp': ['tower-mcp', 'render-mcp', 'eco-mcp', 'supremeai-mcp-tower', 'mcp-tower', 'mcp'],
  'prov-cloudflare': ['prov-cloudflare', 'cloudflare', 'cloudflare-studio'],
  'prov-supabase': ['prov-supabase', 'eco-supabase', 'supabase'],
  'prov-redis': ['prov-redis', 'eco-redis', 'redis', 'upstash'],
  'prov-infisical': ['prov-infisical', 'eco-infisical', 'infisical'],
  'prov-render': ['prov-render', 'render', 'render-api'],
  'repo-core': ['repo-core', 'supremeai', 'github-core'],
  'repo-public': ['repo-public', 'supremeai-public', 'github-public'],
  'fe-studio': ['fe-studio', 'eco-studio', 'studio-ui', 'cloudflare-studio'],
  'fe-desktop': ['fe-desktop', 'desktop', 'tauri'],
  'svc-primary': ['svc-primary', 'render-core', 'eco-core', 'supremeai-core', 'supremeai-primary-node-5xso', 'primary', 'core'],
  'svc-api': ['svc-api', 'render-api', 'eco-gateway', 'supremeai-core-edge', 'supremeai-api', 'gateway', 'api'],
  'svc-worker': ['svc-worker', 'render-worker', 'eco-worker', 'supremeai-worker', 'supremeai-worker-node', 'worker'],
  'svc-scraper': ['svc-scraper', 'render-browser', 'eco-browser', 'supremeai-browser', 'scraper', 'browser'],
  'svc-brain': ['svc-brain', 'render-brain', 'eco-brain', 'supremeai-brain', 'brain'],
  'agent-pr-guard': ['agent-pr-guard', 'eco-github', 'github', 'pr-guard'],
  'agent-telegram': ['agent-telegram', 'eco-telegram', 'telegram'],
};

function normalizeToMeshStatus(raw?: string): MeshNodeStatus | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (s === 'healthy' || s === 'live' || s === 'active' || s === 'success' || s === 'connected' || s === 'ok') {
    return 'healthy';
  }
  if (s === 'degraded' || s === 'warning' || s === 'rebooting' || s === 'missing' || s === 'unconfigured' || s === 'stale') {
    return 'degraded';
  }
  if (s === 'drift' || s === 'mismatch') {
    return 'drift';
  }
  if (s === 'unhealthy' || s === 'error' || s === 'down' || s === 'critical' || s === 'unreachable' || s === 'failed' || s === 'offline') {
    return 'offline';
  }
  return null;
}

function healthStatusToMesh(st?: ProbeHealthHint['status']): MeshNodeStatus | null {
  if (st === 'healthy') return 'healthy';
  if (st === 'warning') return 'degraded';
  if (st === 'error') return 'offline';
  return null;
}

export function getMeshNodeIncidentStats(
  nodeId: string,
  overview: OverviewMeshPayload | null,
  incidentsByNode: Record<string, NodeIncidentHint>
): { active: number; critical: number } {
  const aliases = MESH_NODE_ALIASES[nodeId] ?? [nodeId];
  let active = 0;
  let critical = 0;
  let matchedBackend = false;

  if (overview?.incidentsByService) {
    for (const [serviceKey, stats] of Object.entries(overview.incidentsByService)) {
      const normalizedKey = serviceKey.trim().toLowerCase();
      if (aliases.some((alias) => normalizedKey === alias || normalizedKey.includes(alias))) {
        active += stats.total || 0;
        critical += stats.critical || 0;
        matchedBackend = true;
      }
    }
  }

  for (const alias of aliases) {
    const local = incidentsByNode[alias];
    if (local && local.stage !== 'resolved') {
      if (!matchedBackend) active += 1;
      if (!matchedBackend && local.severity === 'critical') critical += 1;
      break;
    }
  }

  return { active, critical };
}

/**
 * Maps real `/api/admin/overview` telemetry, direct service health probes, and
 * active incident counts onto `SUPREMEAI_MESH_NODES` without relying on stale mock defaults.
 */
export function mapOverviewToMeshNodes(
  overview: OverviewMeshPayload | null,
  healthMap: Record<string, ProbeHealthHint>,
  incidentsByNode: Record<string, NodeIncidentHint>,
  simulatedFailureIds: Set<string> = new Set()
): MeshNode[] {
  const services = Array.isArray(overview?.services) ? overview.services : [];
  const connections = Array.isArray(overview?.connections) ? overview.connections : [];
  const deployments = Array.isArray(overview?.deployments) ? overview.deployments : [];
  const globalActiveIncidents =
    (overview?.incidents?.open ?? 0) +
    (overview?.incidents?.acknowledged ?? 0) +
    (overview?.incidents?.mitigated ?? 0);

  // বাংলা মন্তব্য: লাইভ github-core ডিপ্লয়মেন্ট SHA পেলে কেবল তখনই Render সার্ভিসের সাথে তুলনা করে ড্রিফ্ট দেখানো হয়।
  const liveCoreHeadSha =
    deployments.find((d) => d.id.toLowerCase() === 'github-core')?.commit || undefined;

  return SUPREMEAI_MESH_NODES.map((baseNode) => {
    const aliases = MESH_NODE_ALIASES[baseNode.id] ?? [baseNode.id];
    const isSimulatedFailure = aliases.some((a) => simulatedFailureIds.has(a));

    const matchedService = services.find((svc) => {
      const key = String(svc.id || svc.name || '').toLowerCase();
      return aliases.some((a) => key === a || key.includes(a));
    });

    const matchedHealth = aliases
      .map((a) => healthMap[a])
      .find((h) => h && h.status !== 'unknown');

    const matchedConnection = connections.find((conn) => {
      const key = conn.id.toLowerCase();
      return aliases.some((a) => key === a || key.includes(a));
    });

    const matchedDeployment = deployments.find((dep) => {
      const id = dep.id.toLowerCase();
      const svc = dep.service.toLowerCase();
      if (baseNode.id === 'repo-core') return id === 'github-core';
      if (baseNode.id === 'repo-public') return id === 'github-public';
      if (baseNode.id === 'fe-studio') return id === 'cloudflare-studio';
      if (baseNode.id === 'tower-mcp') return id === 'render-tower' || svc.includes('tower');
      if (baseNode.id === 'svc-api') return id === 'render-gateway' || svc.includes('gateway');
      return aliases.some((a) => id === a || svc.includes(a));
    });

    let status: MeshNodeStatus = 'unknown';
    if (isSimulatedFailure) {
      status = 'offline';
    } else {
      const svcStatus = normalizeToMeshStatus(matchedService?.status);
      const probeStatus = healthStatusToMesh(matchedHealth?.status);
      const depStatus = normalizeToMeshStatus(matchedDeployment?.status);
      const connStatus = normalizeToMeshStatus(matchedConnection?.status);

      if (svcStatus) {
        status = svcStatus;
      } else if (probeStatus) {
        status = probeStatus;
      } else if (depStatus) {
        status = depStatus;
      } else if (connStatus) {
        status = connStatus;
      } else if (baseNode.id === 'fe-studio') {
        status = 'healthy';
      } else if (baseNode.id === 'prov-render' && services.length > 0) {
        const statuses = services.map((s) => normalizeToMeshStatus(s.status));
        if (statuses.some((s) => s === 'offline')) status = 'offline';
        else if (statuses.some((s) => s === 'degraded')) status = 'degraded';
        else status = 'healthy';
      }
    }

    const liveSha = matchedDeployment?.commit || undefined;
    if (
      status !== 'offline' &&
      liveSha &&
      liveCoreHeadSha &&
      liveSha !== liveCoreHeadSha &&
      baseNode.kind === 'service'
    ) {
      status = 'drift';
    }

    const latencyMs =
      typeof matchedService?.latencyMs === 'number'
        ? matchedService.latencyMs
        : typeof matchedHealth?.response_time_ms === 'number'
          ? matchedHealth.response_time_ms
          : baseNode.id === 'svc-api' && typeof overview?.summary?.avgLatencyMs === 'number'
            ? overview.summary.avgLatencyMs
            : undefined;

    const { active: activeIncidents, critical: criticalIncidents } = getMeshNodeIncidentStats(
      baseNode.id,
      overview,
      incidentsByNode
    );

    if (!isSimulatedFailure) {
      if (criticalIncidents > 0) {
        status = 'offline';
      } else if (activeIncidents > 0 && (status === 'healthy' || status === 'unknown')) {
        status = 'degraded';
      }
    }

    const metadata: Record<string, string | number | boolean> = {
      ...baseNode.metadata,
      activeIncidents,
      criticalIncidents,
    };

    if (liveCoreHeadSha && baseNode.kind === 'service') {
      metadata.intendedSha = liveCoreHeadSha;
    }
    if (liveSha && baseNode.kind === 'service') {
      metadata.deployedSha = liveSha;
    }
    if (baseNode.id === 'tower-mcp') {
      metadata.globalActiveIncidents = globalActiveIncidents;
      metadata.criticalOpen = overview?.incidents?.criticalOpen ?? 0;
      if (typeof overview?.summary?.gatewayRpm === 'number') {
        metadata.gatewayRpm = overview.summary.gatewayRpm;
      }
    }
    if (matchedConnection?.detail) {
      metadata.connectionDetail = matchedConnection.detail;
    }
    if (matchedDeployment?.status) {
      metadata.deployStatus = matchedDeployment.status;
    }
    if (baseNode.id === 'prov-render' && services.length > 0) {
      metadata.reportedServices = services.length;
    }

    const subtitle =
      liveSha && baseNode.kind === 'repo'
        ? `main · ${liveSha}`
        : matchedConnection?.detail && baseNode.kind === 'provider'
          ? matchedConnection.detail
          : baseNode.subtitle;

    return {
      ...baseNode,
      subtitle,
      status,
      latencyMs,
      sha: liveSha,
      metadata,
    };
  });
}
