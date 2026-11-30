import React from 'react';
import {
  ArrowLeft,
  ChevronRight,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { DataSourceBadge, type DataSourceKind } from '../../common/DataSourceBadge';
import type { AdminAreaStatus } from '../../../utils/adminHealthSummary';
import type { GraphLevelView } from '../graph/adminGraphTypes';
import {
  formatRelativeTime,
  OVERALL_LABEL,
  OVERALL_TEXT,
} from './missionControlHelpers';
import {
  MissionToolsDrawer,
  type MissionToolsDrawerProps,
} from './MissionToolsDrawer';

// বাংলা মন্তব্য: Mission Control গ্রাফ কমান্ড হেডার বার (ব্রেডক্রাম্ব, স্ট্যাটাস ব্যাজ, সার্চ, লেআউট সুইচার ও টুলস ড্রয়ার)।

interface MissionCommandHeaderProps
  extends Omit<MissionToolsDrawerProps, 'onClose' | 'nodes'> {
  graphPath: string[];
  graphView: GraphLevelView;
  overallStatus: AdminAreaStatus;
  dataSourceKind: DataSourceKind;
  lastRefreshedAt: number | null;
  isRefreshing: boolean;
  onBack: () => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchQuery: string;
  onChangeSearchQuery: (value: string) => void;
  overviewLayout: 'radial' | 'swimlane';
  onChangeOverviewLayout: (layout: 'radial' | 'swimlane') => void;
  toolsOpen: boolean;
  onToggleToolsOpen: () => void;
  onCloseTools: () => void;
  hasActiveToolIndicator: boolean;
  onRefreshAll: () => void;
  opsToast: { kind: 'ok' | 'err'; text: string } | null;
  onDismissOpsToast: () => void;
}

export const MissionCommandHeader: React.FC<MissionCommandHeaderProps> = ({
  graphPath,
  graphView,
  overallStatus,
  dataSourceKind,
  lastRefreshedAt,
  isRefreshing,
  onBack,
  onSelectGraphPath,
  searchInputRef,
  searchQuery,
  onChangeSearchQuery,
  overviewLayout,
  onChangeOverviewLayout,
  toolsOpen,
  onToggleToolsOpen,
  onCloseTools,
  hasActiveToolIndicator,
  onRefreshAll,
  opsToast,
  onDismissOpsToast,
  ...drawerProps
}) => {
  return (
    <header className="relative rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0b1222] px-3 py-2 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          {graphPath.length > 0 && (
            <button
              type="button"
              data-testid="graph-back-btn"
              onClick={onBack}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>
          )}

          <nav
            aria-label="Graph hierarchy breadcrumb"
            data-testid="graph-breadcrumbs"
            className="flex items-center gap-1 text-xs min-w-0 flex-wrap"
          >
            {graphView.breadcrumbs.map((crumb, idx) => {
              const isLast = idx === graphView.breadcrumbs.length - 1;
              return (
                <React.Fragment key={crumb.id}>
                  {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
                  <button
                    type="button"
                    data-testid={`breadcrumb-${crumb.id}`}
                    onClick={() => onSelectGraphPath(crumb.path)}
                    className={`px-1.5 py-0.5 rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      isLast
                        ? 'font-bold text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {crumb.label}
                  </button>
                </React.Fragment>
              );
            })}
          </nav>

          <span
            data-testid="graph-level-badge"
            className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold uppercase tracking-wider bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 whitespace-nowrap shrink-0"
          >
            L{graphView.level}/3
          </span>

          <div
            data-testid="admin-overall-status"
            data-status={overallStatus}
            className="flex items-center gap-1.5 text-xs whitespace-nowrap shrink-0"
          >
            <span className={`font-semibold ${OVERALL_TEXT[overallStatus]}`}>
              {OVERALL_LABEL[overallStatus]}
            </span>
            <DataSourceBadge
              source={dataSourceKind}
              ageMs={lastRefreshedAt ? Date.now() - lastRefreshedAt : undefined}
              reason="Live admin store telemetry"
            />
            <span className="hidden xl:inline text-[11px] font-mono tabular-nums text-slate-400">
              · {graphView.stats.totalNodes} nodes · {graphView.edges.length} links ·{' '}
              {formatRelativeTime(lastRefreshedAt)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => onChangeSearchQuery(e.target.value)}
              placeholder="Search (/)…"
              data-testid="graph-search-input"
              className="w-36 sm:w-48 pl-8 pr-6 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onChangeSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div
            data-testid="overview-layout-switcher"
            role="group"
            aria-label="Graph layout mode"
            className="inline-flex items-center p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900"
          >
            <button
              type="button"
              data-testid="layout-mode-radial"
              aria-pressed={overviewLayout === 'radial'}
              onClick={() => onChangeOverviewLayout('radial')}
              className={`px-2 py-0.5 rounded-md text-[11px] font-mono whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                overviewLayout === 'radial'
                  ? 'bg-sky-600 text-white font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Radial Hub
            </button>
            <button
              type="button"
              data-testid="layout-mode-swimlane"
              aria-pressed={overviewLayout === 'swimlane'}
              onClick={() => onChangeOverviewLayout('swimlane')}
              className={`px-2 py-0.5 rounded-md text-[11px] font-mono whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                overviewLayout === 'swimlane'
                  ? 'bg-sky-600 text-white font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Swimlane
            </button>
          </div>

          <button
            type="button"
            data-testid="open-tools-menu-btn"
            aria-expanded={toolsOpen}
            onClick={onToggleToolsOpen}
            className={`relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              toolsOpen
                ? 'bg-sky-500/15 border-sky-500/50 text-sky-700 dark:text-sky-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Tools</span>
            {hasActiveToolIndicator && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-sky-400"
                title="Auto-poll or Path Trace active"
              />
            )}
          </button>

          <button
            type="button"
            data-testid="mission-refresh-btn"
            onClick={onRefreshAll}
            disabled={isRefreshing}
            aria-label="Refresh live telemetry"
            title="Refresh live telemetry"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {toolsOpen && (
        <MissionToolsDrawer
          {...drawerProps}
          onSelectGraphPath={onSelectGraphPath}
          onClose={onCloseTools}
          nodes={graphView.nodes}
        />
      )}

      {opsToast && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-xs bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300">
          <span>{opsToast.text}</span>
          <button type="button" onClick={onDismissOpsToast} aria-label="Dismiss notice">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </header>
  );
};
