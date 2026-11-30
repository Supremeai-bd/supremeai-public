import React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  GitBranch,
  XCircle,
} from 'lucide-react';
import type { LevelAlertItem } from './missionControlHelpers';

// বাংলা মন্তব্য: বর্তমান গ্রাফ লেভেল (L1/L2/L3) অনুযায়ী ক্রিটিকাল এরর ও ওয়ার্নিং স্ট্রিপ।

interface MissionLevelAlertsStripProps {
  level: number;
  levelAlerts: LevelAlertItem[];
  alertCounts: { all: number; critical: number; warning: number };
  alertSeverityFilter: 'all' | 'critical' | 'warning';
  onChangeSeverityFilter: (next: 'all' | 'critical' | 'warning') => void;
  brokenEdgesCount: number;
  onJumpToBrokenEdge: () => void;
  alertsCollapsed: boolean;
  onToggleCollapsed: () => void;
  showAllAlerts: boolean;
  onToggleShowAll: () => void;
}

export const MissionLevelAlertsStrip: React.FC<MissionLevelAlertsStripProps> = ({
  level,
  levelAlerts,
  alertCounts,
  alertSeverityFilter,
  onChangeSeverityFilter,
  brokenEdgesCount,
  onJumpToBrokenEdge,
  alertsCollapsed,
  onToggleCollapsed,
  showAllAlerts,
  onToggleShowAll,
}) => {
  const filtered =
    alertSeverityFilter === 'all'
      ? levelAlerts
      : levelAlerts.filter((a) => a.severity === alertSeverityFilter);
  const visibleAlerts = showAllAlerts ? filtered : filtered.slice(0, 4);
  const filteredAlertTotal = filtered.length;

  return (
    <section
      data-testid="top-alerts-strip"
      aria-label="Level errors and warnings"
      className={`rounded-xl border px-3 py-1.5 transition-colors ${
        alertCounts.critical > 0
          ? 'border-red-500/35 bg-red-500/[0.04]'
          : 'border-amber-500/35 bg-amber-500/[0.04]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 mr-1 ${
              alertCounts.critical > 0
                ? 'text-red-700 dark:text-red-300'
                : 'text-amber-700 dark:text-amber-300'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>L{level} Alerts</span>
          </span>

          <button
            type="button"
            data-testid="alert-filter-all"
            aria-pressed={alertSeverityFilter === 'all'}
            onClick={() => onChangeSeverityFilter('all')}
            className={`px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              alertSeverityFilter === 'all'
                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 font-semibold'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800/70'
            }`}
          >
            All ({alertCounts.all})
          </button>

          <button
            type="button"
            data-testid="alert-filter-critical"
            aria-pressed={alertSeverityFilter === 'critical'}
            onClick={() => onChangeSeverityFilter('critical')}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              alertSeverityFilter === 'critical'
                ? 'bg-red-600 text-white font-semibold'
                : alertCounts.critical > 0
                  ? 'text-red-700 dark:text-red-300 hover:bg-red-500/15'
                  : 'text-slate-400 hover:bg-slate-800/50'
            }`}
          >
            <XCircle className="w-3 h-3 shrink-0" />
            <span>Errors ({alertCounts.critical})</span>
          </button>

          <button
            type="button"
            data-testid="alert-filter-warning"
            aria-pressed={alertSeverityFilter === 'warning'}
            onClick={() => onChangeSeverityFilter('warning')}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              alertSeverityFilter === 'warning'
                ? 'bg-amber-500 text-slate-950 font-semibold'
                : alertCounts.warning > 0
                  ? 'text-amber-700 dark:text-amber-300 hover:bg-amber-500/15'
                  : 'text-slate-400 hover:bg-slate-800/50'
            }`}
          >
            <AlertCircle className="w-3 h-3 shrink-0" />
            <span>Warnings ({alertCounts.warning})</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {brokenEdgesCount > 0 && (
            <button
              type="button"
              data-testid="broken-edges-pill"
              onClick={onJumpToBrokenEdge}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold bg-red-500/15 border border-red-500/45 text-red-700 dark:text-red-300 hover:bg-red-500/25 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <GitBranch className="w-3 h-3 text-red-500" />
              <span>
                {brokenEdgesCount} Red Link{brokenEdgesCount > 1 ? 's' : ''}
              </span>
            </button>
          )}

          <button
            type="button"
            data-testid="toggle-alerts-strip"
            aria-expanded={!alertsCollapsed}
            onClick={onToggleCollapsed}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            title={alertsCollapsed ? 'Expand alerts list' : 'Collapse alerts list'}
          >
            {alertsCollapsed ? (
              <>
                <span>Show</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                <span>Hide</span>
                <ChevronUp className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {!alertsCollapsed && (
        <>
          {visibleAlerts.length === 0 ? (
            <div className="py-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
              No {alertSeverityFilter === 'critical' ? 'critical errors' : 'warnings'} at L{level}.
            </div>
          ) : (
            <ul
              data-testid="admin-issue-list"
              className="mt-1 divide-y divide-slate-200/60 dark:divide-slate-800/70"
            >
              {visibleAlerts.map((item) => {
                const isCrit = item.severity === 'critical';
                return (
                  <li
                    key={item.id}
                    data-alert-severity={item.severity}
                    className="py-1 flex items-center justify-between gap-3 text-xs"
                  >
                    <button
                      type="button"
                      onClick={item.onPrimaryClick}
                      className="min-w-0 flex-1 text-left flex items-center gap-2 hover:underline cursor-pointer"
                    >
                      <span
                        className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold uppercase tracking-wide shrink-0 ${
                          isCrit
                            ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                            : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {isCrit ? 'ERROR' : 'WARN'}
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                        {item.title}
                      </span>
                      <span className="hidden md:inline text-slate-500 dark:text-slate-400 truncate">
                        · {item.detail}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={item.onActionClick}
                      className={`px-2.5 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        isCrit
                          ? 'bg-red-600 hover:bg-red-500 text-white'
                          : 'bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/45 text-amber-800 dark:text-amber-200'
                      }`}
                    >
                      {item.actionLabel}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {filteredAlertTotal > 4 && (
            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={onToggleShowAll}
                className="text-[11px] font-mono text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                {showAllAlerts ? 'Show fewer' : `Show all ${filteredAlertTotal} alerts`}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
};
