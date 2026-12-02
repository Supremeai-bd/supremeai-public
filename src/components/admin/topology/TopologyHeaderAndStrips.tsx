import React from 'react';
import {
  AlertTriangle,
  Compass,
  FileCode2,
  FolderGit2,
  Layers,
  Network,
  Orbit,
  RefreshCw,
  Server,
} from 'lucide-react';
import { DataSourceBadge, type DataSourceKind } from '../../common/DataSourceBadge';
import { STATUS_META, type MeshNode } from '../meshGraphLayout';
import {
  ECOSYSTEM_NODES,
  type NodeHealth,
  type OverviewTelemetryMeta,
  type TopologyViewMode,
} from './topologyCatalog';

// বাংলা মন্তব্য: টপোলজি ভিউয়ের হেডার বার, ভিউ সুইচার ট্যাব, কন্ট্রোল টাওয়ার স্ট্রিপ, অ্যাটেনশন স্ট্রিপ এবং কোডবেস ম্যাট্রিক্স।

interface TopologyHeaderAndStripsProps {
  title: string;
  liveProbeTitle: string;
  viewMode: TopologyViewMode;
  onChangeViewMode: (mode: TopologyViewMode) => void;
  okCount?: number;
  dataSource: {
    source: DataSourceKind;
    reason: string;
    ageMs?: number;
  };
  brokenCount: number;
  warningCount: number;
  isProbing: boolean;
  onProbeAll: () => void;
  overviewMeta: OverviewTelemetryMeta | null;
  attentionNodes: MeshNode[];
  onSelectNode: (id: string) => void;
  onNavigateTab?: (tab: string) => void;
}

const VIEW_TABS: ReadonlyArray<{
  mode: TopologyViewMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  testId?: string;
}> = [
  { mode: 'planetary-mesh', label: 'Planetary Mesh', icon: Orbit, testId: 'topology-tab-planetary-mesh' },
  { mode: 'constellation', label: '8-Domain Atlas', icon: Compass, testId: 'topology-tab-constellation' },
  { mode: 'full-ecosystem', label: 'Full Ecosystem', icon: Layers },
  { mode: 'render-mesh', label: '7 Render Mesh', icon: Server },
  { mode: 'codebase-matrix', label: 'Codebase Map', icon: FolderGit2 },
];

export const TopologyHeaderAndStrips: React.FC<TopologyHeaderAndStripsProps> = ({
  title,
  liveProbeTitle,
  viewMode,
  onChangeViewMode,
  okCount,
  dataSource,
  brokenCount,
  warningCount,
  isProbing,
  onProbeAll,
  overviewMeta,
  attentionNodes,
  onSelectNode,
  onNavigateTab,
}) => {
  return (
    <>
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="p-1.5 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-cyan-400">
              <Network className="w-5 h-5" />
            </span>
            <h2 className="text-lg font-bold tracking-tight text-white flex items-center gap-2">
              {title}
              <span className="text-xs px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 font-mono font-normal">
                {typeof okCount === 'number' ? `${okCount} probes OK` : 'Live Probes'}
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

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex flex-wrap items-center bg-slate-900 border border-slate-800 rounded-xl p-1">
            {VIEW_TABS.map(({ mode, label, icon: Icon, testId }) => (
              <button
                key={mode}
                type="button"
                data-testid={testId}
                onClick={() => onChangeViewMode(mode)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === mode
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {brokenCount > 0 ? (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-rose-950/80 border border-rose-500/50 text-rose-200 font-semibold text-xs font-mono tabular-nums">
              <span className="w-2 h-2 rounded-full bg-rose-500" />
              <span>{brokenCount} Offline</span>
            </div>
          ) : warningCount > 0 ? (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-950/60 border border-amber-500/40 text-amber-200 font-semibold text-xs font-mono tabular-nums">
              <span className="w-2 h-2 rounded-full bg-amber-400" />
              <span>{warningCount} Degraded / Drift</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 font-semibold text-xs">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span>Nominal</span>
            </div>
          )}

          <button
            type="button"
            onClick={onProbeAll}
            disabled={isProbing}
            className="p-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-cyan-400 hover:border-slate-700 transition-colors cursor-pointer"
            title={liveProbeTitle}
          >
            <RefreshCw className={`w-4 h-4 ${isProbing ? 'animate-spin text-cyan-400' : ''}`} />
          </button>
        </div>
      </div>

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
              Integrations &amp; Auth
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
                  onClick={() => onSelectNode(node.id)}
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
    </>
  );
};

interface TopologyCodebaseMatrixProps {
  healthMap: Record<string, NodeHealth>;
  onSelectNode: (id: string) => void;
}

export const TopologyCodebaseMatrix: React.FC<TopologyCodebaseMatrixProps> = ({
  healthMap,
  onSelectNode,
}) => (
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
              onClick={() => onSelectNode(svc.id)}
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
);
