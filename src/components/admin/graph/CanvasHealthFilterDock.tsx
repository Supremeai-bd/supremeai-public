// বাংলা মন্তব্য: গ্রাফ ক্যানভাসের ভেতরে ভাসমান কমপ্যাক্ট হেলথ স্ট্যাটাস ফিল্টার ডক — টপ বার ক্লিন রাখতে ক্যানভাসের টপ-লেফটে বসানো।

import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Filter,
  HelpCircle,
  XCircle,
} from 'lucide-react';
import type { GraphNodeStatus } from './adminGraphTypes';

export type GraphStatusFilter = 'all' | GraphNodeStatus;

export interface GraphStatusCounts {
  all: number;
  healthy: number;
  warning: number;
  error: number;
  unknown: number;
}

interface CanvasHealthFilterDockProps {
  statusFilter: GraphStatusFilter;
  statusCounts: GraphStatusCounts;
  issuesOnly: boolean;
  onStatusFilterChange: (next: GraphStatusFilter) => void;
  onToggleIssuesOnly: () => void;
}

export const CanvasHealthFilterDock: React.FC<CanvasHealthFilterDockProps> = ({
  statusFilter,
  statusCounts,
  issuesOnly,
  onStatusFilterChange,
  onToggleIssuesOnly,
}) => {
  const items = [
    {
      id: 'all' as GraphStatusFilter,
      label: `All`,
      count: statusCounts.all,
      icon: null,
      iconCls: '',
      activeCls: 'bg-slate-100 text-slate-950 border-transparent font-semibold',
    },
    {
      id: 'healthy' as GraphStatusFilter,
      label: 'Healthy',
      count: statusCounts.healthy,
      icon: CheckCircle2,
      iconCls: 'text-emerald-400',
      activeCls: 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200 font-semibold',
    },
    {
      id: 'warning' as GraphStatusFilter,
      label: 'Warn',
      count: statusCounts.warning,
      icon: AlertCircle,
      iconCls: 'text-amber-400',
      activeCls: 'bg-amber-500/20 border-amber-400/60 text-amber-200 font-semibold',
    },
    {
      id: 'error' as GraphStatusFilter,
      label: 'Error',
      count: statusCounts.error,
      icon: XCircle,
      iconCls: 'text-red-400',
      activeCls: 'bg-red-500/20 border-red-400/60 text-red-200 font-semibold',
    },
    {
      id: 'unknown' as GraphStatusFilter,
      label: 'Unverified',
      count: statusCounts.unknown,
      icon: HelpCircle,
      iconCls: 'text-slate-400',
      activeCls: 'bg-slate-600/35 border-slate-400/50 text-slate-100 font-semibold',
    },
  ];

  return (
    <div
      data-testid="graph-status-filter-bar"
      className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#091122]/90 border border-slate-800/90 backdrop-blur-md shadow-lg max-w-[calc(100%-240px)]"
    >
      {items.map((item) => {
        const Icon = item.icon;
        const active = !issuesOnly && statusFilter === item.id;
        return (
          <button
            key={item.id}
            type="button"
            data-testid={`status-filter-${item.id}`}
            aria-pressed={active}
            onClick={() => onStatusFilterChange(item.id)}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              active
                ? item.activeCls
                : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/80'
            }`}
          >
            {Icon && <Icon className={`w-3 h-3 shrink-0 ${item.iconCls}`} />}
            <span>{item.label}</span>
            <span className="opacity-75">({item.count})</span>
          </button>
        );
      })}

      <span className="h-3.5 w-px bg-slate-800 mx-0.5" aria-hidden="true" />

      <button
        type="button"
        data-testid="graph-issues-only-toggle"
        aria-pressed={issuesOnly}
        onClick={onToggleIssuesOnly}
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
          issuesOnly
            ? 'bg-amber-500/20 border-amber-400/60 text-amber-200 font-semibold'
            : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-800/80'
        }`}
      >
        <Filter className="w-3 h-3 shrink-0" />
        <span>Issues</span>
      </button>
    </div>
  );
};
