import React from 'react';
import {
  ArrowUpRight,
  LocateFixed,
  Pause,
  Play,
  RotateCcw,
  Route,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  KIND_META,
  KIND_ORDER,
  type MeshNode,
  type MeshNodeKind,
} from '../meshGraphLayout';
import type { ServiceNodeDef, TopologyViewMode } from './topologyCatalog';

// বাংলা মন্তব্য: টপোলজি গ্রাফের সার্চ, ফিল্টার, জুম/প্যান কন্ট্রোল, BFS পাথ ট্রেসার এবং এজ ইনস্পেক্টর টুলবার।

interface TopologyGraphToolbarProps {
  viewMode: TopologyViewMode;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  graphSearch: string;
  onChangeGraphSearch: (value: string) => void;
  issuesOnly: boolean;
  onToggleIssuesOnly: () => void;
  autoProbeEnabled: boolean;
  onToggleAutoProbe: () => void;
  onNavigateTab?: (tab: string) => void;
  zoomScale: number;
  hasZoomHistory: boolean;
  onZoomStep: (delta: number) => void;
  onZoomBack: () => void;
  onResetView: () => void;
  meshNodes: MeshNode[];
  placedMeshMap: Map<string, MeshNode & { x: number; y: number; r: number }>;
  activeNodes: ServiceNodeDef[];
  kindFilter: MeshNodeKind | 'all';
  onChangeKindFilter: (kind: MeshNodeKind | 'all') => void;
  pathStartId: string;
  pathEndId: string;
  onChangePathStart: (id: string) => void;
  onChangePathEnd: (id: string) => void;
  tracedPath: { found: boolean; nodeIds: string[]; edgeIds: string[] };
  selectedEdge: [string, string] | null;
  onClearSelectedEdge: () => void;
  onSelectNode: (id: string) => void;
}

export const TopologyGraphToolbar: React.FC<TopologyGraphToolbarProps> = ({
  viewMode,
  searchInputRef,
  graphSearch,
  onChangeGraphSearch,
  issuesOnly,
  onToggleIssuesOnly,
  autoProbeEnabled,
  onToggleAutoProbe,
  onNavigateTab,
  zoomScale,
  hasZoomHistory,
  onZoomStep,
  onZoomBack,
  onResetView,
  meshNodes,
  placedMeshMap,
  activeNodes,
  kindFilter,
  onChangeKindFilter,
  pathStartId,
  pathEndId,
  onChangePathStart,
  onChangePathEnd,
  tracedPath,
  selectedEdge,
  onClearSelectedEdge,
  onSelectNode,
}) => {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-900/70 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchInputRef}
              type="search"
              data-testid="topology-graph-search"
              value={graphSearch}
              onChange={(e) => onChangeGraphSearch(e.target.value)}
              placeholder="Filter services… (press /)"
              aria-label="Filter topology services"
              className="w-full pl-8 pr-3 py-1 rounded-lg text-xs bg-slate-950 border border-slate-800 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500"
            />
          </div>
          <button
            type="button"
            data-testid="topology-issues-only"
            onClick={onToggleIssuesOnly}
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
            onClick={onToggleAutoProbe}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
              autoProbeEnabled
                ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {autoProbeEnabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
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
            onClick={() => onZoomStep(-0.15)}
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
            onClick={() => onZoomStep(0.15)}
            aria-label="Zoom in"
            className="p-1.5 rounded-lg bg-transparent border border-sky-500/30 text-slate-500 dark:text-slate-300 hover:text-sky-500 cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="topology-zoom-back-btn"
            onClick={onZoomBack}
            aria-label="Zoom back"
            title={
              hasZoomHistory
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
            onClick={onResetView}
            aria-label="Center graph view"
            title="Reset pan, zoom, drag positions & selection"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-transparent border border-sky-500/30 text-[11px] text-slate-600 dark:text-slate-300 hover:text-sky-500 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LocateFixed className="w-3.5 h-3.5 text-cyan-400" />
            <span>Fit / Reset</span>
          </button>
        </div>
      </div>

      {viewMode === 'planetary-mesh' && (
        <div
          data-testid="topology-kind-filters"
          className="flex flex-wrap items-center gap-1.5 px-1"
        >
          <button
            type="button"
            onClick={() => onChangeKindFilter('all')}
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
                onClick={() => onChangeKindFilter(active ? 'all' : kind)}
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

          <div className="ml-auto flex flex-wrap items-center gap-1.5 pt-1 sm:pt-0">
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400">
              <Route className="w-3.5 h-3.5 text-cyan-400" />
              <span>Trace:</span>
            </span>
            <select
              aria-label="Trace path start node"
              data-testid="topology-path-start"
              value={pathStartId}
              onChange={(e) => onChangePathStart(e.target.value)}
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
              onChange={(e) => onChangePathEnd(e.target.value)}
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
                  onChangePathStart('');
                  onChangePathEnd('');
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

      {selectedEdge &&
        (() => {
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
                  onClick={() => onSelectNode(selectedEdge[0])}
                  className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-200 hover:border-cyan-400 cursor-pointer"
                >
                  Inspect {srcLabel}
                </button>
                <button
                  type="button"
                  onClick={() => onSelectNode(selectedEdge[1])}
                  className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[11px] text-slate-200 hover:border-cyan-400 cursor-pointer"
                >
                  Inspect {tgtLabel}
                </button>
                <button
                  type="button"
                  onClick={onClearSelectedEdge}
                  aria-label="Close edge inspector"
                  className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })()}
    </>
  );
};
