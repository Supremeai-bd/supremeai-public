import React, { useState } from 'react';
import { ADMIN_SECTIONS, type AdminSectionId } from '../../config/adminSections';
import type { AdminAreaStatus } from '../../utils/adminHealthSummary';
import type {
  DomainVisualPayload,
  MiniBarDatum,
  ProportionSegment,
  VizTone,
} from '../../utils/adminVisualMetrics';
import { AdminVizTooltipCard } from './AdminChartTooltip';

/**
 * বাংলা মন্তব্য: অ্যাডমিন ডেটা-ভিজ্যুয়ালাইজেশনের মূল চার্ট প্রিমিটিভস —
 * রেডিয়াল হেলথ গেজ, প্রপোরশন বার, মিনি বার চার্ট, ডোনাট রিং এবং পুরো প্রজেক্টের
 * ক্লিকেবল ইন্টারঅ্যাক্টিভ কনস্টেলেশন ম্যাপ — প্রতিটিতে theme-ink-scope ইন্টারঅ্যাক্টিভ টুলটিপ যুক্ত।
 */

const TONE_BAR: Record<VizTone, string> = {
  good: 'bg-emerald-500 dark:bg-emerald-400',
  warn: 'bg-amber-500 dark:bg-amber-400',
  bad: 'bg-rose-500 dark:bg-rose-400',
  info: 'bg-blue-500 dark:bg-blue-400',
  muted: 'bg-slate-300 dark:bg-slate-700',
};

const TONE_STROKE: Record<VizTone, string> = {
  good: '#10b981',
  warn: '#f59e0b',
  bad: '#f43f5e',
  info: '#3b82f6',
  muted: '#64748b',
};

const STATUS_STROKE: Record<AdminAreaStatus, string> = {
  ok: '#10b981',
  warning: '#f59e0b',
  critical: '#f43f5e',
  unknown: '#94a3b8',
};

const STATUS_LABEL: Record<AdminAreaStatus, string> = {
  ok: 'Healthy',
  warning: 'Warning',
  critical: 'Critical',
  unknown: 'Pending',
};

export const TONE_TEXT: Record<VizTone, string> = {
  good: 'text-emerald-700 dark:text-emerald-400',
  warn: 'text-amber-700 dark:text-amber-400',
  bad: 'text-rose-700 dark:text-rose-400',
  info: 'text-blue-700 dark:text-blue-400',
  muted: 'text-slate-600 dark:text-slate-400',
};

export const RadialHealthGauge: React.FC<{
  score: number;
  status: AdminAreaStatus;
  size?: number;
}> = ({ score, status, size = 84 }) => {
  const [hovered, setHovered] = useState(false);
  const clamped = Math.max(0, Math.min(100, score));
  const strokeWidth = 7;
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  const dashOffset = c * (1 - clamped / 100);
  const strokeColor = STATUS_STROKE[status];

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0 cursor-default outline-none"
      style={{ width: size, height: size }}
      tabIndex={0}
      aria-label={`System health score ${clamped} out of 100 (${STATUS_LABEL[status]})`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={strokeWidth}
          stroke="var(--theme-admin-border)"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={dashOffset}
          className="transition-all duration-500"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-bold font-mono tabular-nums leading-none text-slate-900 dark:text-white">
          {clamped}
        </span>
        <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
          score
        </span>
      </div>

      {hovered && (
        <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-2 z-40">
          <AdminVizTooltipCard
            title="Platform Health Score"
            rows={[
              { label: 'Score', value: `${clamped} / 100`, color: strokeColor },
              { label: 'State', value: STATUS_LABEL[status], color: strokeColor },
            ]}
          />
        </div>
      )}
    </div>
  );
};

export const StackedProportionBar: React.FC<{
  segments: ProportionSegment[];
  height?: number;
  showLegend?: boolean;
}> = ({ segments, height = 6, showLegend = false }) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const total = segments.reduce((sum, s) => sum + Math.max(0, s.value), 0);
  const hoveredSeg = hoveredId ? segments.find((s) => s.id === hoveredId) ?? null : null;

  return (
    <div className="relative w-full space-y-1.5">
      <div
        className="w-full flex overflow-hidden rounded-full bg-[var(--theme-admin-card-subtle)]"
        style={{ height }}
        role="img"
        aria-label={segments.map((s) => `${s.label}: ${s.value}`).join(', ')}
        onMouseLeave={() => setHoveredId(null)}
      >
        {total === 0 ? (
          <div className="h-full w-full bg-slate-200/70 dark:bg-slate-800/70" />
        ) : (
          segments
            .filter((s) => s.value > 0)
            .map((seg) => (
              <div
                key={seg.id}
                onMouseEnter={() => setHoveredId(seg.id)}
                onFocus={() => setHoveredId(seg.id)}
                onBlur={() => setHoveredId(null)}
                style={{ width: `${(seg.value / total) * 100}%` }}
                className={`h-full transition-all duration-300 ${TONE_BAR[seg.tone]} ${
                  hoveredId && hoveredId !== seg.id ? 'opacity-50' : 'opacity-100'
                }`}
              />
            ))
        )}
      </div>

      {hoveredSeg && total > 0 && (
        <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-2 z-40">
          <AdminVizTooltipCard
            title={hoveredSeg.label}
            rows={[
              {
                label: 'Count',
                value: `${hoveredSeg.value.toLocaleString()} / ${total.toLocaleString()}`,
                color: TONE_STROKE[hoveredSeg.tone],
              },
              {
                label: 'Share',
                value: `${Math.round((hoveredSeg.value / total) * 100)}%`,
                color: TONE_STROKE[hoveredSeg.tone],
              },
            ]}
          />
        </div>
      )}

      {showLegend && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
          {segments.map((seg) => (
            <span
              key={seg.id}
              onMouseEnter={() => setHoveredId(seg.value > 0 ? seg.id : null)}
              onMouseLeave={() => setHoveredId(null)}
              className="inline-flex items-center gap-1.5 font-mono tabular-nums cursor-default"
            >
              <span className={`w-2 h-2 rounded-xs shrink-0 ${TONE_BAR[seg.tone]}`} />
              <span className="font-sans text-slate-600 dark:text-slate-400">{seg.label}</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">{seg.value}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

export const MiniBarChart: React.FC<{
  bars: MiniBarDatum[];
  maxItems?: number;
  emptyLabel?: string;
}> = ({ bars, maxItems = 4, emptyLabel = 'No live metrics yet' }) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const slice = bars.slice(0, maxItems);
  if (slice.length === 0) {
    return (
      <div className="py-2 text-[11px] text-slate-400 dark:text-slate-500">{emptyLabel}</div>
    );
  }
  const maxVal = Math.max(...slice.map((b) => b.value), 1);

  return (
    <div className="space-y-1.5 w-full">
      {slice.map((bar) => {
        const pct = bar.value > 0 ? Math.max(6, Math.round((bar.value / maxVal) * 100)) : 0;
        const isHovered = hoveredId === bar.id;
        return (
          <div
            key={bar.id}
            tabIndex={0}
            onMouseEnter={() => setHoveredId(bar.id)}
            onMouseLeave={() => setHoveredId(null)}
            onFocus={() => setHoveredId(bar.id)}
            onBlur={() => setHoveredId(null)}
            className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 outline-none cursor-default"
          >
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate text-slate-600 dark:text-slate-300">{bar.label}</span>
                <span className={`font-mono tabular-nums font-medium shrink-0 ${TONE_TEXT[bar.tone]}`}>
                  {bar.displayValue}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[var(--theme-admin-card-subtle)] overflow-hidden">
                <div
                  style={{ width: `${pct}%` }}
                  className={`h-full rounded-full transition-all duration-300 ${TONE_BAR[bar.tone]}`}
                />
              </div>
            </div>

            {isHovered && (
              <div className="absolute right-0 bottom-full mb-1.5 z-40">
                <AdminVizTooltipCard
                  title={bar.label}
                  rows={[
                    { label: 'Value', value: bar.displayValue, color: TONE_STROKE[bar.tone] },
                    { label: 'Relative', value: `${pct}% of peak`, color: TONE_STROKE[bar.tone] },
                  ]}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

export const DonutRingRatio: React.FC<{
  value: number;
  total: number;
  tone: VizTone;
  size?: number;
  caption?: string;
}> = ({ value, total, tone, size = 44, caption }) => {
  const [hovered, setHovered] = useState(false);
  const pct = total > 0 ? Math.max(0, Math.min(1, value / total)) : 0;
  const sw = 4.5;
  const r = (size - sw) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - pct);

  return (
    <div
      className="relative inline-flex items-center gap-2.5 cursor-default outline-none"
      tabIndex={0}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
    >
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={sw}
            stroke="var(--theme-admin-border)"
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={TONE_STROKE[tone]}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={offset}
          />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-[10px] font-mono font-bold tabular-nums text-slate-800 dark:text-slate-200">
          {Math.round(pct * 100)}%
        </span>
      </div>
      {caption && (
        <span className="text-xs font-medium text-slate-700 dark:text-slate-300">{caption}</span>
      )}

      {hovered && (
        <div className="absolute left-0 bottom-full mb-2 z-40">
          <AdminVizTooltipCard
            title={caption || 'Ratio'}
            rows={[
              {
                label: 'Active',
                value: `${value.toLocaleString()} / ${total.toLocaleString()}`,
                color: TONE_STROKE[tone],
              },
              {
                label: 'Coverage',
                value: `${Math.round(pct * 100)}%`,
                color: TONE_STROKE[tone],
              },
            ]}
          />
        </div>
      )}
    </div>
  );
};

/**
 * বাংলা মন্তব্য: পুরো প্রজেক্টের ইন্টারঅ্যাক্টিভ সিস্টেম কনস্টেলেশন ম্যাপ —
 * কেন্দ্রে SupremeAI Core, চারপাশে ৮টি ডোমেইন নোড ও তাদের সাব-ট্যাব শাখা।
 * যেকোনো ডোমেইন বা সাব-ট্যাবে হোভার করলে theme-ink-scope টুলটিপ ও ক্লিক করলে ড্রিল-ডাউন হয়।
 */
interface WholeProjectVisualMapProps {
  score: number;
  overall: AdminAreaStatus;
  visualMap: Record<Exclude<AdminSectionId, 'overview'>, DomainVisualPayload>;
  selectedSection: Exclude<AdminSectionId, 'overview'> | null;
  onSelectDomain: (sectionId: Exclude<AdminSectionId, 'overview'>) => void;
  onNavigateTab: (tab: string) => void;
}

const DOMAIN_ORDER: ReadonlyArray<Exclude<AdminSectionId, 'overview'>> = [
  'services',
  'ai',
  'agents',
  'deploy',
  'security',
  'users',
  'logs',
  'settings',
];

export const WholeProjectVisualMap: React.FC<WholeProjectVisualMapProps> = ({
  score,
  overall,
  visualMap,
  selectedSection,
  onSelectDomain,
  onNavigateTab,
}) => {
  const [hovered, setHovered] = useState<Exclude<AdminSectionId, 'overview'> | null>(null);
  const focused = hovered ?? selectedSection;

  const width = 920;
  const height = 390;
  const cx = width / 2;
  const cy = height / 2;
  const rx = 310;
  const ry = 138;

  const nodes = DOMAIN_ORDER.map((id, idx) => {
    const angle = (idx / DOMAIN_ORDER.length) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(angle) * rx;
    const y = cy + Math.sin(angle) * ry;
    const section = ADMIN_SECTIONS.find((s) => s.id === id)!;
    const payload = visualMap[id];
    return { id, x, y, section, payload };
  });

  const activeNode = focused ? nodes.find((n) => n.id === focused) ?? null : null;
  const hoveredNode = hovered ? nodes.find((n) => n.id === hovered) ?? null : null;

  return (
    <div
      data-testid="whole-project-visual-map"
      className="rounded-xl border theme-admin-card overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[var(--theme-admin-border)]">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Whole-Project Architecture & Telemetry Map
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Hover or click any domain node to inspect sub-tabs and live end-data, or jump straight to a sub-tab below.
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            Healthy
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-amber-500" />
            Warning
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-rose-500" />
            Critical
          </span>
        </div>
      </div>

      <div className="relative p-3 sm:p-4 overflow-x-auto">
        {hoveredNode && (
          <div className="hidden sm:block absolute top-4 right-4 z-30">
            <AdminVizTooltipCard
              title={hoveredNode.section.label}
              subtitle={hoveredNode.payload.headline}
              rows={[
                {
                  label: hoveredNode.payload.primaryMetric.label,
                  value: hoveredNode.payload.primaryMetric.value,
                  color: STATUS_STROKE[hoveredNode.payload.status],
                },
                {
                  label: 'State',
                  value: STATUS_LABEL[hoveredNode.payload.status],
                  color: STATUS_STROKE[hoveredNode.payload.status],
                },
                {
                  label: 'Views',
                  value: `${hoveredNode.section.tabs.length} ${hoveredNode.section.tabs.length === 1 ? 'view' : 'tabs'}`,
                  color: 'var(--theme-accent)',
                },
              ]}
              hint="Click node to inspect & jump to sub-tabs →"
            />
          </div>
        )}

        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[660px] h-auto max-h-[380px] select-none"
          role="group"
          aria-label="Interactive project system map"
        >
          {/* Subtle orbital reference rings */}
          <ellipse
            cx={cx}
            cy={cy}
            rx={rx}
            ry={ry}
            fill="none"
            strokeDasharray="3 5"
            stroke="var(--theme-admin-border)"
            strokeWidth={1}
          />
          <ellipse
            cx={cx}
            cy={cy}
            rx={rx * 0.52}
            ry={ry * 0.52}
            fill="none"
            stroke="var(--theme-admin-border)"
            strokeOpacity={0.55}
            strokeWidth={1}
          />

          {/* Radial edges from core to each domain */}
          {nodes.map((node) => {
            const isHighlighted = focused === node.id;
            const stroke = STATUS_STROKE[node.payload.status];
            return (
              <line
                key={`edge-${node.id}`}
                x1={cx}
                y1={cy}
                x2={node.x}
                y2={node.y}
                stroke={stroke}
                strokeOpacity={focused && !isHighlighted ? 0.18 : isHighlighted ? 0.9 : 0.45}
                strokeWidth={isHighlighted ? 2.5 : 1.5}
                className="transition-all duration-200"
              />
            );
          })}

          {/* Center Core Node */}
          <g transform={`translate(${cx}, ${cy})`}>
            <circle
              r={54}
              fill="var(--theme-admin-card)"
              stroke={STATUS_STROKE[overall]}
              strokeWidth={3}
            />
            <text
              textAnchor="middle"
              y={-12}
              fill="var(--theme-ui-text-muted)"
              className="text-[10px] font-medium"
            >
              SupremeAI Core
            </text>
            <text
              textAnchor="middle"
              y={12}
              fill="var(--theme-ui-text)"
              className="text-[22px] font-bold font-mono"
            >
              {score}
            </text>
            <text
              textAnchor="middle"
              y={28}
              fill="var(--theme-ui-text-muted)"
              className="text-[10px]"
            >
              8 domains · 21 views
            </text>
          </g>

          {/* Clickable Domain Nodes */}
          {nodes.map((node) => {
            const isSelected = selectedSection === node.id;
            const isHovered = hovered === node.id;
            const stroke = STATUS_STROKE[node.payload.status];
            const cardW = 166;
            const cardH = 56;
            return (
              <g
                key={node.id}
                transform={`translate(${node.x - cardW / 2}, ${node.y - cardH / 2})`}
                role="button"
                tabIndex={0}
                aria-label={`${node.section.label}: ${node.payload.primaryMetric.label} ${node.payload.primaryMetric.value}`}
                onClick={() => onSelectDomain(node.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectDomain(node.id);
                  }
                }}
                onMouseEnter={() => setHovered(node.id)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(node.id)}
                onBlur={() => setHovered(null)}
                className="cursor-pointer focus:outline-none"
              >
                <rect
                  width={cardW}
                  height={cardH}
                  rx={10}
                  fill={
                    isSelected || isHovered ? 'var(--theme-accent-soft)' : 'var(--theme-admin-card)'
                  }
                  stroke={isSelected || isHovered ? 'var(--theme-accent)' : stroke}
                  strokeWidth={isSelected || isHovered ? 2 : 1.25}
                />
                <circle cx={14} cy={19} r={4} fill={stroke} />
                <text
                  x={24}
                  y={22}
                  fill="var(--theme-ui-text)"
                  className="text-[12px] font-semibold"
                >
                  {node.section.label}
                </text>
                <text
                  x={14}
                  y={41}
                  fill="var(--theme-ui-text-muted)"
                  className="text-[10.5px] font-mono"
                >
                  {`${node.payload.primaryMetric.label}: ${node.payload.primaryMetric.value} · ${node.section.tabs.length} ${node.section.tabs.length === 1 ? 'view' : 'tabs'}`}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Interactive Sub-Tab Branch Bar for the focused/selected domain */}
      {activeNode && (
        <div className="px-4 py-3 border-t border-[var(--theme-admin-border)] theme-admin-subtle flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <span className="font-semibold text-slate-900 dark:text-white">
              {activeNode.section.label}
            </span>
            <span aria-hidden="true" className="text-slate-400">
              /
            </span>
            <span className="text-slate-500 dark:text-slate-400 truncate">
              {activeNode.payload.headline}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {activeNode.section.tabs.map((tab) => {
              const sub = activeNode.payload.subTabs.find((s) => s.tabId === tab.id);
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onNavigateTab(tab.id)}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer whitespace-nowrap transition-colors"
                >
                  <span>{tab.label}</span>
                  {sub && (
                    <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {sub.primaryValue}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
