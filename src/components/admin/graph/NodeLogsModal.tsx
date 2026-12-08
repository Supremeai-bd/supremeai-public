// বাংলা মন্তব্য: নির্দিষ্ট টপোলজি নোডের সর্বশেষ সিস্টেম ও হেলথ ইভেন্ট লগ দেখানোর ডেডিকেটেড মোডাল।

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  HelpCircle,
  RefreshCw,
  Search,
  Terminal,
  X,
  XCircle,
} from 'lucide-react';
import type { GraphMetricPair, GraphNodeLogEntry, GraphNodeStatus } from './adminGraphTypes';
import { normalizeOverlayHealth } from './NodeStatusIconOverlay';
import { useDialogFocusTrap } from '../../../hooks/useDialogFocusTrap';

export interface NodeLogsModalTarget {
  id: string;
  title: string;
  subtitle?: string;
  status: GraphNodeStatus | string;
  statusText?: string;
  latencyMs?: number | null;
  metrics?: GraphMetricPair[];
  logs: GraphNodeLogEntry[];
  legacyTabId?: string;
}

interface NodeLogsModalProps {
  node: NodeLogsModalTarget | null;
  onClose: () => void;
  onRefresh?: () => Promise<void> | void;
  onOpenFullView?: (tabId: string) => void;
}

type LogLevelFilter = 'all' | 'error' | 'warning' | 'info';

const HEALTH_BADGE_STYLE = {
  healthy: {
    label: 'Healthy',
    cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40',
    Icon: CheckCircle2,
  },
  warning: {
    label: 'Warning',
    cls: 'bg-yellow-500/15 text-yellow-300 border-yellow-500/40',
    Icon: AlertCircle,
  },
  critical: {
    label: 'Critical',
    cls: 'bg-red-500/15 text-red-400 border-red-500/40',
    Icon: XCircle,
  },
  unknown: {
    label: 'Unverified',
    cls: 'bg-slate-500/15 text-slate-300 border-slate-500/40',
    Icon: HelpCircle,
  },
} as const;

export const NodeLogsModal: React.FC<NodeLogsModalProps> = ({
  node,
  onClose,
  onRefresh,
  onOpenFullView,
}) => {
  const [levelFilter, setLevelFilter] = useState<LogLevelFilter>('all');
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Reset filters whenever a different node is opened
  const nodeId = node?.id ?? null;
  useEffect(() => {
    setLevelFilter('all');
    setSearch('');
    setCopied(false);
  }, [nodeId]);

  // #512 P1-37 phase 2 — window Escape listener বাদে shared focus trap:
  // Escape → onClose, header Close-এ initial focus, Tab containment।
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>({
    active: !!node,
    onEscape: onClose,
    initialFocusRef: closeRef,
  });

  const counts = useMemo(() => {
    const list = node?.logs ?? [];
    return {
      all: list.length,
      error: list.filter((l) => l.level === 'error').length,
      warning: list.filter((l) => l.level === 'warning').length,
      info: list.filter((l) => l.level === 'info').length,
    };
  }, [node?.logs]);

  const filteredLogs = useMemo(() => {
    const list = node?.logs ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((entry) => {
      if (levelFilter !== 'all' && entry.level !== levelFilter) return false;
      if (!q) return true;
      return `${entry.source} ${entry.message} ${entry.detail || ''} ${entry.timestamp}`
        .toLowerCase()
        .includes(q);
    });
  }, [node?.logs, levelFilter, search]);

  if (!node) return null;

  const healthKey = normalizeOverlayHealth(node.status);
  const badge = HEALTH_BADGE_STYLE[healthKey];
  const BadgeIcon = badge.Icon;

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard?.writeText(
        JSON.stringify({ nodeId: node.id, title: node.title, events: filteredLogs }, null, 2)
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted sandbox
    }
  };

  const handleRefresh = async () => {
    if (!onRefresh) return;
    setIsRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div
      data-testid="node-logs-modal-backdrop"
      role="presentation"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="node-logs-modal-title"
        data-testid="node-logs-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[84vh] flex flex-col rounded-xl border border-slate-700/90 bg-[#0b1222] text-slate-100 shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 px-4 py-3.5 border-b border-slate-800 bg-[#080e1c]">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Terminal className="w-4 h-4 text-sky-400 shrink-0" />
              <h2 id="node-logs-modal-title" className="text-sm font-bold text-white truncate">
                {node.title} — System &amp; Health Events
              </h2>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-mono font-semibold whitespace-nowrap shrink-0 ${badge.cls}`}
              >
                <BadgeIcon className="w-3 h-3" />
                {node.statusText || badge.label}
              </span>
            </div>
            <p className="mt-1 text-xs font-mono text-slate-400 truncate">
              {[
                node.subtitle,
                typeof node.latencyMs === 'number' ? `${node.latencyMs}ms latency` : null,
                `${counts.all} event${counts.all === 1 ? '' : 's'} captured`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            data-testid="node-logs-modal-close"
            onClick={onClose}
            aria-label="Close node logs modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Optional Key Telemetry Strip */}
        {node.metrics && node.metrics.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-4 py-2 border-b border-slate-800/80 bg-slate-900/50 text-xs">
            {node.metrics.slice(0, 4).map((m) => (
              <div key={m.label} className="flex items-center gap-1.5">
                <span className="text-slate-400">{m.label}:</span>
                <span className="font-mono font-semibold tabular-nums text-slate-100">
                  {m.value}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Filter Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800 bg-[#0d1528]">
          <div className="flex items-center gap-1 flex-wrap">
            {(
              [
                { id: 'all' as LogLevelFilter, label: `All (${counts.all})` },
                { id: 'error' as LogLevelFilter, label: `Error (${counts.error})` },
                { id: 'warning' as LogLevelFilter, label: `Warning (${counts.warning})` },
                { id: 'info' as LogLevelFilter, label: `Info (${counts.info})` },
              ] as const
            ).map((tab) => {
              const active = levelFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`node-logs-filter-${tab.id}`}
                  aria-pressed={active}
                  onClick={() => setLevelFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono border whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-sky-500/20 border-sky-500/60 text-sky-200 font-semibold'
                      : 'border-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="relative flex-1 min-w-[160px] max-w-[230px]">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              data-testid="node-logs-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter node events…"
              className="w-full pl-8 pr-3 py-1 rounded-lg text-xs bg-slate-950 border border-slate-800 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>
        </div>

        {/* Event Log Stream */}
        <div
          data-testid="node-logs-list"
          className="flex-1 min-h-[220px] overflow-y-auto divide-y divide-slate-800/70 bg-[#070c18]"
        >
          {filteredLogs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
              <Terminal className="w-7 h-7 text-slate-600 mb-2" />
              <p className="text-sm font-medium text-slate-300">
                {counts.all === 0
                  ? 'No recent system or health events recorded for this node.'
                  : 'No events match your current filter.'}
              </p>
              <p className="mt-1 text-xs text-slate-500 max-w-md">
                Live telemetry probes, incident transitions, and provider alerts linked to{' '}
                <span className="font-mono text-slate-300">{node.title}</span> appear here
                automatically.
              </p>
            </div>
          ) : (
            filteredLogs.map((entry) => {
              const levelCls =
                entry.level === 'error'
                  ? 'text-red-400 bg-red-500/10 border-red-500/35'
                  : entry.level === 'warning'
                    ? 'text-yellow-300 bg-yellow-500/10 border-yellow-500/35'
                    : 'text-sky-300 bg-sky-500/10 border-sky-500/30';
              return (
                <div
                  key={entry.id}
                  data-testid={`node-log-row-${entry.id}`}
                  className="px-4 py-2.5 hover:bg-slate-900/50 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-bold uppercase whitespace-nowrap shrink-0 ${levelCls}`}
                      >
                        {entry.level}
                      </span>
                      <span className="text-slate-300 font-semibold truncate">{entry.source}</span>
                    </div>
                    <span className="text-slate-500 tabular-nums whitespace-nowrap shrink-0">
                      {entry.timestamp}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-100 leading-relaxed break-words">
                    {entry.message}
                  </p>
                  {entry.detail && (
                    <pre className="mt-1.5 p-2 rounded bg-slate-950/90 border border-slate-800/80 text-[11px] font-mono text-slate-400 whitespace-pre-wrap break-words overflow-x-auto">
                      {entry.detail}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Modal Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-t border-slate-800 bg-[#080e1c]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyJson()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-700 text-slate-300 hover:bg-slate-800 whitespace-nowrap shrink-0 transition-colors"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copied ? 'Copied' : 'Copy JSON'}
            </button>
            {onRefresh && (
              <button
                type="button"
                onClick={() => void handleRefresh()}
                disabled={isRefreshing}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {onOpenFullView && node.legacyTabId && (
              <button
                type="button"
                data-testid="node-logs-open-full"
                onClick={() => {
                  onOpenFullView(node.legacyTabId!);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white whitespace-nowrap shrink-0 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Full Module
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 whitespace-nowrap shrink-0 transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
