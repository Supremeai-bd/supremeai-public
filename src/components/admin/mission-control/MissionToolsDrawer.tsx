import React from 'react';
import {
  Download,
  ExternalLink,
  LayoutGrid,
  Orbit,
  Pause,
  Play,
  RefreshCw,
  Route,
  Wrench,
  X,
} from 'lucide-react';
import { ADMIN_PRIMARY_GROUPS } from '../../../config/adminSections';
import type { GraphNodeItem } from '../graph/adminGraphTypes';
import { TAB_TO_GRAPH_PATH, type MissionKpiMetrics } from './missionControlHelpers';

// বাংলা মন্তব্য: Mission Control-এর ইউনিফাইড ট্যাবড টুলস ড্রয়ার (All Modules, Path Trace, Ops & Telemetry)।

export interface MissionToolsDrawerProps {
  toolsTab: 'modules' | 'path' | 'ops';
  onChangeToolsTab: (tab: 'modules' | 'path' | 'ops') => void;
  onClose: () => void;
  totalModuleCount: number;
  moduleSearch: string;
  onChangeModuleSearch: (value: string) => void;
  onSelectGraphPath: (path: string[]) => void;
  onNavigateTab: (tab: string) => void;
  nodes: GraphNodeItem[];
  pathStartId: string;
  pathEndId: string;
  onChangePathStart: (id: string) => void;
  onChangePathEnd: (id: string) => void;
  onClearPath: () => void;
  kpiMetrics: MissionKpiMetrics;
  brokenEdgesCount: number;
  onJumpToBrokenEdge: () => void;
  autoPoll: boolean;
  onToggleAutoPoll: () => void;
  onProbeAllCluster: () => Promise<void>;
  onRetryAllDlq: () => void;
  onSyncSchemaParity: () => void;
  onExportGraphJson: () => void;
}

export const MissionToolsDrawer: React.FC<MissionToolsDrawerProps> = ({
  toolsTab,
  onChangeToolsTab,
  onClose,
  totalModuleCount,
  moduleSearch,
  onChangeModuleSearch,
  onSelectGraphPath,
  onNavigateTab,
  nodes,
  pathStartId,
  pathEndId,
  onChangePathStart,
  onChangePathEnd,
  onClearPath,
  kpiMetrics,
  brokenEdgesCount,
  onJumpToBrokenEdge,
  autoPoll,
  onToggleAutoPoll,
  onProbeAllCluster,
  onRetryAllDlq,
  onSyncSchemaParity,
  onExportGraphJson,
}) => {
  return (
    <div
      data-testid="graph-tools-drawer"
      className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Graph tools" className="flex items-center gap-1">
          <button
            type="button"
            role="tab"
            data-testid="tools-tab-modules"
            aria-selected={toolsTab === 'modules'}
            onClick={() => onChangeToolsTab('modules')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              toolsTab === 'modules'
                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/40'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>All Modules ({totalModuleCount})</span>
          </button>
          <button
            type="button"
            role="tab"
            data-testid="tools-tab-path"
            aria-selected={toolsTab === 'path'}
            onClick={() => onChangeToolsTab('path')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              toolsTab === 'path'
                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/40'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
            }`}
          >
            <Route className="w-3.5 h-3.5" />
            <span>Path Trace</span>
          </button>
          <button
            type="button"
            role="tab"
            data-testid="tools-tab-ops"
            aria-selected={toolsTab === 'ops'}
            onClick={() => onChangeToolsTab('ops')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              toolsTab === 'ops'
                ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/40'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 border border-transparent'
            }`}
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>Ops &amp; Telemetry</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close tools drawer"
          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {toolsTab === 'modules' && (
        <div
          data-testid="all-modules-panel"
          className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080f1e] space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Click any module to focus it in the topology graph, or click the external icon for its full editor view.
            </span>
            <input
              type="search"
              value={moduleSearch}
              onChange={(e) => onChangeModuleSearch(e.target.value)}
              placeholder="Filter modules…"
              className="w-44 px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5 max-h-[300px] overflow-y-auto pr-1">
            {ADMIN_PRIMARY_GROUPS.map((group) => {
              const q = moduleSearch.trim().toLowerCase();
              const tabs = group.childTabs.filter(
                (t) => !q || `${t.label} ${t.subtitle} ${t.tabId}`.toLowerCase().includes(q)
              );
              if (tabs.length === 0) return null;
              return (
                <div
                  key={group.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629] p-2.5 space-y-1.5"
                >
                  <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                    {group.shortLabel}
                  </div>
                  <div className="space-y-0.5">
                    {tabs.map((tab) => {
                      const targetPath = TAB_TO_GRAPH_PATH[tab.tabId];
                      return (
                        <div
                          key={tab.tabId}
                          className="flex items-center justify-between gap-1.5 py-1 px-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800/70"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (targetPath) {
                                onSelectGraphPath(targetPath);
                              } else {
                                onNavigateTab(tab.tabId);
                              }
                              onClose();
                            }}
                            className="min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                              {tab.label}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {tab.subtitle}
                            </div>
                          </button>
                          <button
                            type="button"
                            title={`Open full ${tab.label} view`}
                            onClick={() => {
                              onNavigateTab(tab.tabId);
                              onClose();
                            }}
                            className="p-1 rounded text-slate-400 hover:text-sky-500 hover:bg-sky-500/10 shrink-0 cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {toolsTab === 'path' && (
        <div
          data-testid="path-tracer-panel"
          className="p-3 rounded-xl border border-sky-500/35 bg-slate-50 dark:bg-[#080f1e] flex flex-wrap items-center gap-2 text-xs"
        >
          <span className="font-mono font-semibold text-sky-600 dark:text-sky-400 uppercase text-[11px]">
            Shortest Dependency Path:
          </span>
          <select
            aria-label="Path start node"
            data-testid="path-start-select"
            value={pathStartId}
            onChange={(e) => onChangePathStart(e.target.value)}
            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          >
            <option value="">From node…</option>
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title}
              </option>
            ))}
          </select>
          <span className="text-slate-400">→</span>
          <select
            aria-label="Path end node"
            data-testid="path-end-select"
            value={pathEndId}
            onChange={(e) => onChangePathEnd(e.target.value)}
            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          >
            <option value="">To node…</option>
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title}
              </option>
            ))}
          </select>
          {(pathStartId || pathEndId) && (
            <button
              type="button"
              onClick={onClearPath}
              className="px-2 py-1 rounded text-[11px] font-mono border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              Clear Path
            </button>
          )}
        </div>
      )}

      {toolsTab === 'ops' && (
        <div
          data-testid="quick-ops-panel"
          className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080f1e] space-y-3"
        >
          <div
            data-testid="graph-kpi-ribbon"
            className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2"
          >
            <button
              type="button"
              onClick={() => {
                onSelectGraphPath(['grp-control-runtime']);
                onClose();
              }}
              className="text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629] hover:border-sky-500/60 transition-colors cursor-pointer"
            >
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                Services
              </div>
              <div className="mt-0.5 text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {kpiMetrics.services}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectGraphPath(['grp-users']);
                onClose();
              }}
              className="text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629] hover:border-sky-500/60 transition-colors cursor-pointer"
            >
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                Users · MRR
              </div>
              <div className="mt-0.5 text-sm font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {kpiMetrics.customers} · {kpiMetrics.mrr}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectGraphPath(['grp-ai-vault']);
                onClose();
              }}
              className="text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629] hover:border-sky-500/60 transition-colors cursor-pointer"
            >
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                AI Keys
              </div>
              <div
                className={`mt-0.5 text-sm font-mono font-bold tabular-nums ${
                  kpiMetrics.keysBad
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {kpiMetrics.keys}
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectGraphPath(['grp-agents-queue']);
                onClose();
              }}
              className="text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629] hover:border-sky-500/60 transition-colors cursor-pointer"
            >
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                Workers · DLQ
              </div>
              <div
                className={`mt-0.5 text-sm font-mono font-bold tabular-nums ${
                  kpiMetrics.failedDlq > 0
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {kpiMetrics.workers} · {kpiMetrics.failedDlq} DLQ
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectGraphPath(['grp-data-ops']);
                onClose();
              }}
              className="text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629] hover:border-sky-500/60 transition-colors cursor-pointer"
            >
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                Incidents
              </div>
              <div
                className={`mt-0.5 text-sm font-mono font-bold tabular-nums ${
                  kpiMetrics.openInc > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {kpiMetrics.openInc} open
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                if (brokenEdgesCount > 0) onJumpToBrokenEdge();
                onClose();
              }}
              className={`text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
                brokenEdgesCount > 0
                  ? 'border-red-500/50 bg-red-500/10 hover:bg-red-500/15'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1629]'
              }`}
            >
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Links
              </div>
              <div
                className={`mt-0.5 text-sm font-mono font-bold tabular-nums ${
                  brokenEdgesCount > 0
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {brokenEdgesCount > 0 ? `${brokenEdgesCount} Red Faults` : 'All Clear'}
              </div>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              data-testid="mission-autopoll-toggle"
              aria-pressed={autoPoll}
              onClick={onToggleAutoPoll}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                autoPoll
                  ? 'bg-sky-500/15 border-sky-500/50 text-sky-700 dark:text-sky-300'
                  : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              {autoPoll ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>Auto-Poll 30s</span>
            </button>
            <button
              type="button"
              onClick={() => void onProbeAllCluster()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Probe All Services
            </button>
            <button
              type="button"
              onClick={onRetryAllDlq}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-500/50 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5" />
              Retry All DLQ ({kpiMetrics.failedDlq})
            </button>
            <button
              type="button"
              onClick={onSyncSchemaParity}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-500/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sync Schema Parity
            </button>
            <button
              type="button"
              onClick={() => {
                onNavigateTab('architecture-map');
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Orbit className="w-3.5 h-3.5" />
              Planetary Map
            </button>
            <button
              type="button"
              onClick={onExportGraphJson}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800 font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
