import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Bot,
  Cpu,
  GitBranch,
  KeyRound,
  ScrollText,
  Shield,
  Users,
} from 'lucide-react';
import { STATUS_META, type MeshNode, type MeshNodeStatus } from './meshGraphLayout';

// বাংলা মন্তব্য: ৮টি অ্যাডমিন ডোমেইন ও ৪টি পিলারের লাইভ কনস্টেলেশন অ্যাটলাস।
// কোনো হার্ডকোডেড ফেক সংখ্যা নেই — সব হেলথ ও ল্যাটেন্সি লাইভ meshNodes থেকে হিসাব করা হয়।

type PillarId = 'all' | 'observe' | 'agents' | 'deploy' | 'security';

interface OperationalDomainDef {
  id: string;
  title: string;
  pillar: Exclude<PillarId, 'all'>;
  pillarLabel: string;
  angleDeg: number;
  accent: string;
  tabId: string;
  tabLabel: string;
  primaryNodeId: string;
  relatedNodeIds: string[];
  description: string;
  icon: React.ReactNode;
}

const OPERATIONAL_DOMAINS: OperationalDomainDef[] = [
  {
    id: 'services-health',
    title: 'Services & Health',
    pillar: 'observe',
    pillarLabel: 'Observe & AI',
    angleDeg: -90,
    accent: '#22d3ee',
    tabId: 'incidents',
    tabLabel: 'Incidents & Health',
    primaryNodeId: 'svc-api',
    relatedNodeIds: [
      'svc-api',
      'svc-primary',
      'svc-worker',
      'svc-brain',
      'svc-browser',
      'svc-runner',
      'tower-mcp',
    ],
    description: 'Live probes, latency telemetry, and incident escalation across core Render runtimes.',
    icon: <Activity className="w-4 h-4" />,
  },
  {
    id: 'ai-llm-routing',
    title: 'AI & LLM Routing',
    pillar: 'observe',
    pillarLabel: 'Observe & AI',
    angleDeg: -45,
    accent: '#a78bfa',
    tabId: 'provider-keys',
    tabLabel: 'LLM Providers',
    primaryNodeId: 'prov-groq',
    relatedNodeIds: ['prov-groq', 'prov-qdrant', 'svc-brain'],
    description: 'Multi-provider LLM keys, vector retrieval, and context compiler health.',
    icon: <Cpu className="w-4 h-4" />,
  },
  {
    id: 'agents-queue',
    title: 'Agents, Queue & Memory',
    pillar: 'agents',
    pillarLabel: 'Agents & Queue',
    angleDeg: 0,
    accent: '#34d399',
    tabId: 'agent-swarm',
    tabLabel: 'Agent Swarm',
    primaryNodeId: 'agent-swarm',
    relatedNodeIds: ['agent-swarm', 'svc-worker', 'prov-upstash'],
    description: 'Autonomous swarm workers, Redis task queues, and MCP federation slots.',
    icon: <Bot className="w-4 h-4" />,
  },
  {
    id: 'deploy-ci-schema',
    title: 'Deploy, CI & Schema',
    pillar: 'deploy',
    pillarLabel: 'Deploy & Platform',
    angleDeg: 45,
    accent: '#f59e0b',
    tabId: 'deployments',
    tabLabel: 'Deployments',
    primaryNodeId: 'repo-core',
    relatedNodeIds: ['repo-core', 'repo-public', 'fe-studio', 'fe-admin', 'fe-desktop'],
    description: 'GitHub commit parity, SHA drift checks, and Cloudflare/Render release surfaces.',
    icon: <GitBranch className="w-4 h-4" />,
  },
  {
    id: 'security-hitl',
    title: 'Security & HITL Gates',
    pillar: 'security',
    pillarLabel: 'Security & Users',
    angleDeg: 90,
    accent: '#fb7185',
    tabId: 'security',
    tabLabel: 'Security Shield',
    primaryNodeId: 'prov-cloudflare',
    relatedNodeIds: ['prov-cloudflare', 'prov-supabase', 'tower-mcp'],
    description: 'Edge firewall posture, cryptographic step-up verification, and audit trails.',
    icon: <Shield className="w-4 h-4" />,
  },
  {
    id: 'users-team',
    title: 'Users, Team & Billing',
    pillar: 'security',
    pillarLabel: 'Security & Users',
    angleDeg: 135,
    accent: '#f472b6',
    tabId: 'customers',
    tabLabel: 'Customers',
    primaryNodeId: 'prov-supabase',
    relatedNodeIds: ['prov-supabase', 'fe-studio'],
    description: 'Supabase Auth RBAC roles, customer accounts, and subscription telemetry.',
    icon: <Users className="w-4 h-4" />,
  },
  {
    id: 'unified-logs',
    title: 'Unified Event Logs',
    pillar: 'observe',
    pillarLabel: 'Observe & AI',
    angleDeg: 180,
    accent: '#38bdf8',
    tabId: 'logs',
    tabLabel: 'Event Logs',
    primaryNodeId: 'tower-mcp',
    relatedNodeIds: ['tower-mcp', 'svc-api', 'prov-github'],
    description: 'Cross-service audit events, GitHub workflow logs, and gateway diagnostics.',
    icon: <ScrollText className="w-4 h-4" />,
  },
  {
    id: 'platform-secrets',
    title: 'Platform & Secrets',
    pillar: 'deploy',
    pillarLabel: 'Deploy & Platform',
    angleDeg: 225,
    accent: '#fbbf24',
    tabId: 'settings',
    tabLabel: 'Settings & Vault',
    primaryNodeId: 'prov-infisical',
    relatedNodeIds: ['prov-infisical', 'prov-render', 'prov-telegram'],
    description: 'Infisical E2EE vault sync, Render fleet orchestration, and Telegram alerting.',
    icon: <KeyRound className="w-4 h-4" />,
  },
];

const PILLARS: Array<{ id: PillarId; label: string }> = [
  { id: 'all', label: 'All 8 Domains' },
  { id: 'observe', label: 'Observe & AI' },
  { id: 'agents', label: 'Agents & Queue' },
  { id: 'deploy', label: 'Deploy & Platform' },
  { id: 'security', label: 'Security & Users' },
];

interface TopologyConstellationViewProps {
  meshNodes: MeshNode[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  onNavigateTab?: (tabId: string) => void;
}

function aggregateDomainHealth(nodes: MeshNode[]): {
  status: MeshNodeStatus;
  healthyCount: number;
  totalCount: number;
  avgLatencyMs: number | null;
  incidentCount: number;
} {
  const totalCount = nodes.length;
  const healthyCount = nodes.filter((n) => n.status === 'healthy').length;
  const hasOffline = nodes.some((n) => n.status === 'offline');
  const hasDegraded = nodes.some((n) => n.status === 'degraded' || n.status === 'drift');
  const latencies = nodes
    .map((n) => n.latencyMs)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((acc, v) => acc + v, 0) / latencies.length)
      : null;
  const incidentCount = nodes.reduce(
    (sum, n) => sum + Number(n.metadata.activeIncidents || 0),
    0
  );

  const status: MeshNodeStatus = hasOffline
    ? 'offline'
    : hasDegraded
      ? 'degraded'
      : healthyCount > 0
        ? 'healthy'
        : 'unknown';

  return { status, healthyCount, totalCount, avgLatencyMs, incidentCount };
}

export const TopologyConstellationView: React.FC<TopologyConstellationViewProps> = ({
  meshNodes,
  selectedNodeId,
  onSelectNode,
  onNavigateTab,
}) => {
  const [pillarFilter, setPillarFilter] = useState<PillarId>('all');
  const [activeDomainId, setActiveDomainId] = useState<string>(OPERATIONAL_DOMAINS[0].id);

  const meshById = useMemo(() => new Map(meshNodes.map((n) => [n.id, n])), [meshNodes]);

  const domainSummaries = useMemo(() => {
    return OPERATIONAL_DOMAINS.map((domain) => {
      const nodes = domain.relatedNodeIds
        .map((id) => meshById.get(id))
        .filter((n): n is MeshNode => Boolean(n));
      return {
        domain,
        nodes,
        health: aggregateDomainHealth(nodes),
      };
    });
  }, [meshById]);

  const activeEntry =
    domainSummaries.find((d) => d.domain.id === activeDomainId) ?? domainSummaries[0];

  const towerNode = meshById.get('tower-mcp');
  const cx = 360;
  const cy = 240;
  const radius = 165;

  return (
    <div data-testid="topology-constellation-view" className="space-y-3">
      {/* 4-Pillar Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-900/70 px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {PILLARS.map((pillar) => {
            const active = pillarFilter === pillar.id;
            return (
              <button
                key={pillar.id}
                type="button"
                data-testid={`constellation-pillar-${pillar.id}`}
                onClick={() => setPillarFilter(pillar.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {pillar.label}
              </button>
            );
          })}
        </div>
        <span className="text-[11px] font-mono text-slate-400">
          Live operational atlas · click any domain to inspect mapped nodes
        </span>
      </div>

      {/* Main Split: Radial Constellation SVG + Active Domain Inspector Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        <div className="xl:col-span-7 rounded-xl border border-slate-800/80 bg-slate-950/90 overflow-hidden">
          <svg
            data-testid="constellation-svg"
            viewBox="0 0 720 480"
            className="w-full h-auto max-h-[480px] select-none block"
            style={{
              background: 'radial-gradient(ellipse at center, #0d1527 0%, #070b15 100%)',
            }}
          >
            {/* Orbital Guide Rings */}
            <circle
              cx={cx}
              cy={cy}
              r={radius}
              fill="none"
              stroke="#1e293b"
              strokeWidth="1.2"
              strokeDasharray="4 6"
            />
            <circle
              cx={cx}
              cy={cy}
              r={84}
              fill="none"
              stroke="#1e293b"
              strokeWidth="1"
              strokeDasharray="2 5"
              opacity="0.7"
            />

            {/* Spokes + Orbs from Central Control Tower Hub */}
            {(() => {
              const positioned = domainSummaries.map(({ domain, health }) => {
                const rad = (domain.angleDeg * Math.PI) / 180;
                return {
                  domain,
                  health,
                  x: cx + Math.cos(rad) * radius,
                  y: cy + Math.sin(rad) * radius,
                  isVisible: pillarFilter === 'all' || domain.pillar === pillarFilter,
                  isActive: activeEntry.domain.id === domain.id,
                  statusMeta: STATUS_META[health.status],
                };
              });
              return (
                <>
                  {positioned.map(({ domain, health, x, y, isVisible, isActive, statusMeta }) => (
                    <line
                      key={`spoke-${domain.id}`}
                      x1={cx}
                      y1={cy}
                      x2={x}
                      y2={y}
                      stroke={isActive ? domain.accent : statusMeta.color}
                      strokeWidth={isActive ? 2.4 : 1.2}
                      strokeDasharray={health.status === 'offline' ? '5 4' : undefined}
                      opacity={isVisible ? (isActive ? 0.95 : 0.45) : 0.12}
                    />
                  ))}

                  {/* Central Hub: MCP Control Tower */}
                  <g
                    transform={`translate(${cx}, ${cy})`}
                    onClick={() => onSelectNode('tower-mcp')}
                    className="cursor-pointer"
                  >
                    <circle
                      r={46}
                      fill="#0f172a"
                      stroke={towerNode ? STATUS_META[towerNode.status].color : '#38bdf8'}
                      strokeWidth="2.2"
                    />
                    <circle
                      r={52}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth="1"
                      strokeDasharray="3 5"
                      opacity="0.5"
                    />
                    <text
                      y="-6"
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight="700"
                      fill="#f8fafc"
                      fontFamily="system-ui, sans-serif"
                    >
                      Control Tower
                    </text>
                    <text
                      y="10"
                      textAnchor="middle"
                      fontSize="9.5"
                      fontFamily="monospace"
                      fill="#38bdf8"
                    >
                      {towerNode ? STATUS_META[towerNode.status].label : 'Hub'}
                    </text>
                    <text
                      y="23"
                      textAnchor="middle"
                      fontSize="9"
                      fontFamily="monospace"
                      fill="#94a3b8"
                    >
                      {typeof towerNode?.latencyMs === 'number'
                        ? `${towerNode.latencyMs}ms`
                        : '8 domains'}
                    </text>
                  </g>

                  {positioned.map(({ domain, health, x, y, isVisible, isActive, statusMeta }) => (
                    <g
                      key={domain.id}
                      data-testid={`constellation-domain-${domain.id}`}
                      transform={`translate(${x}, ${y})`}
                      onClick={() => {
                        setActiveDomainId(domain.id);
                    onSelectNode(domain.primaryNodeId);
                  }}
                  opacity={isVisible ? 1 : 0.22}
                  className="cursor-pointer transition-opacity hover:opacity-100"
                >
                  <circle
                    r={33}
                    fill="none"
                    stroke={isActive ? '#38bdf8' : statusMeta.color}
                    strokeWidth={isActive ? 2.4 : 1.4}
                    opacity={isActive ? 0.95 : 0.7}
                  />
                  <circle
                    r={28}
                    fill="#0f172a"
                    stroke={domain.accent}
                    strokeWidth={isActive ? 2 : 1.3}
                  />
                  <circle cx={19} cy={-19} r={5} fill={statusMeta.color} stroke="#0f172a" strokeWidth="1.5" />
                  <text
                    y="-2"
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="700"
                    fontFamily="monospace"
                    fill="#f8fafc"
                  >
                    {health.healthyCount}/{health.totalCount}
                  </text>
                  <text
                    y="11"
                    textAnchor="middle"
                    fontSize="8.5"
                    fontFamily="monospace"
                    fill="#94a3b8"
                  >
                    {health.avgLatencyMs !== null ? `${health.avgLatencyMs}ms` : statusMeta.label}
                  </text>
                  <text
                    y="45"
                    textAnchor="middle"
                    fontSize="10.5"
                    fontWeight="600"
                    fill={isActive ? '#f8fafc' : '#cbd5e1'}
                    fontFamily="system-ui, sans-serif"
                  >
                    {domain.title}
                  </text>
                </g>
                  ))}
                </>
              );
            })()}
          </svg>
        </div>

        {/* Active Domain Detail & Live Node List */}
        <div
          data-testid="constellation-domain-panel"
          className="xl:col-span-5 rounded-xl border border-slate-800/80 bg-slate-900/60 p-4 flex flex-col justify-between gap-4"
        >
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="p-2 rounded-lg border border-slate-700 bg-slate-950 shrink-0"
                  style={{ color: activeEntry.domain.accent }}
                >
                  {activeEntry.domain.icon}
                </span>
                <div className="min-w-0">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                    {activeEntry.domain.pillarLabel}
                  </div>
                  <h3 className="text-sm font-bold text-white truncate">
                    {activeEntry.domain.title}
                  </h3>
                </div>
              </div>
              <span
                className="px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold border shrink-0"
                style={{
                  color: STATUS_META[activeEntry.health.status].color,
                  borderColor: `${STATUS_META[activeEntry.health.status].color}55`,
                }}
              >
                {STATUS_META[activeEntry.health.status].label}
              </span>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              {activeEntry.domain.description}
            </p>

            {/* Live Domain Metrics */}
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2">
                <div className="text-[10px] text-slate-400">Healthy Nodes</div>
                <div className="text-sm font-mono font-bold tabular-nums text-white mt-0.5">
                  {activeEntry.health.healthyCount}/{activeEntry.health.totalCount}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2">
                <div className="text-[10px] text-slate-400">Avg Latency</div>
                <div className="text-sm font-mono font-bold tabular-nums text-cyan-300 mt-0.5">
                  {activeEntry.health.avgLatencyMs !== null
                    ? `${activeEntry.health.avgLatencyMs}ms`
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2">
                <div className="text-[10px] text-slate-400">Active Incidents</div>
                <div
                  className={`text-sm font-mono font-bold tabular-nums mt-0.5 ${
                    activeEntry.health.incidentCount > 0 ? 'text-rose-400' : 'text-emerald-400'
                  }`}
                >
                  {activeEntry.health.incidentCount}
                </div>
              </div>
            </div>

            {/* Mapped Live Mesh Nodes */}
            <div>
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 mb-1.5">
                Mapped Mesh Nodes ({activeEntry.nodes.length})
              </div>
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                {activeEntry.nodes.map((node) => {
                  const st = STATUS_META[node.status];
                  const isSel = selectedNodeId === node.id;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => onSelectNode(node.id)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        isSel
                          ? 'bg-cyan-950/40 border-cyan-500/60'
                          : 'bg-slate-950/80 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-100 truncate">
                          {node.label}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400 truncate">
                          {node.subtitle}
                          {node.sha ? ` · ${node.sha}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono text-[10px] tabular-nums">
                        <span className="text-slate-400">
                          {typeof node.latencyMs === 'number' ? `${node.latencyMs}ms` : '—'}
                        </span>
                        <span style={{ color: st.color }}>{st.label}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Direct Navigation to Real Admin Console Tab */}
          <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onSelectNode(activeEntry.domain.primaryNodeId)}
              className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-950 hover:border-cyan-500 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Inspect Primary Node
            </button>
            {onNavigateTab && (
              <button
                type="button"
                data-testid="constellation-open-tab"
                onClick={() => onNavigateTab(activeEntry.domain.tabId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Open {activeEntry.domain.tabLabel}</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
