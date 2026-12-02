import React from 'react';

/**
 * বাংলা মন্তব্য: সব অ্যাডমিন ডেটা-ভিজ্যুয়ালাইজেশনের জন্য একক কাস্টম ইন্টারঅ্যাক্টিভ টুলটিপ —
 * theme-ink-scope ও theme-chart-tooltip ব্যবহার করে ট্রান্সপারেন্ট গ্লাস ব্যাকগ্রাউন্ডের
 * উপরেও সব ১১টি থিমে উচ্চ কনট্রাস্ট ও স্পষ্ট পাঠযোগ্যতা নিশ্চিত করে।
 */

export interface AdminChartTooltipEntry {
  name?: string | number;
  value?: unknown;
  dataKey?: string | number;
  color?: string;
  fill?: string;
  stroke?: string;
  payload?: Record<string, unknown>;
}

export interface AdminChartTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<AdminChartTooltipEntry>;
  label?: string | number;
  titleFormatter?: (
    label: string | number | undefined,
    payload: ReadonlyArray<AdminChartTooltipEntry>
  ) => React.ReactNode;
  subtitleFormatter?: (
    label: string | number | undefined,
    payload: ReadonlyArray<AdminChartTooltipEntry>
  ) => React.ReactNode;
  valueFormatter?: (
    value: unknown,
    name: string | number | undefined,
    item: AdminChartTooltipEntry,
    index: number
  ) => React.ReactNode | [React.ReactNode, React.ReactNode];
  footerHint?: string | ((payload: ReadonlyArray<AdminChartTooltipEntry>) => string | null);
}

export const ADMIN_TOOLTIP_CURSOR = { fill: 'var(--theme-accent-soft)' } as const;

export const ADMIN_LINE_CURSOR = {
  stroke: 'var(--theme-accent)',
  strokeWidth: 1.5,
  strokeDasharray: '3 3',
  strokeOpacity: 0.7,
} as const;

export const ADMIN_AXIS_TICK = {
  fontSize: 10.5,
  fill: 'var(--theme-ui-text-muted)',
} as const;

export const ADMIN_AXIS_TICK_SM = {
  fontSize: 10,
  fill: 'var(--theme-ui-text-muted)',
} as const;

export const ADMIN_GRID_STROKE = 'var(--theme-admin-border)';

function resolveSwatchColor(entry: AdminChartTooltipEntry): string {
  const payloadColor =
    typeof entry.payload?.color === 'string'
      ? entry.payload.color
      : typeof entry.payload?.fill === 'string'
        ? entry.payload.fill
        : undefined;
  return entry.color || entry.fill || entry.stroke || payloadColor || 'var(--theme-accent)';
}

function formatFallbackValue(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) ? value.toLocaleString() : '0';
  if (value === null || value === undefined) return '—';
  return String(value);
}

export const AdminChartTooltip: React.FC<AdminChartTooltipProps> = ({
  active,
  payload,
  label,
  titleFormatter,
  subtitleFormatter,
  valueFormatter,
  footerHint,
}) => {
  if (!active || !payload || payload.length === 0) return null;

  const title = titleFormatter ? titleFormatter(label, payload) : label;
  const subtitle = subtitleFormatter ? subtitleFormatter(label, payload) : null;
  const resolvedHint = typeof footerHint === 'function' ? footerHint(payload) : footerHint;

  return (
    <div
      data-testid="admin-chart-tooltip"
      role="status"
      className="theme-ink-scope theme-chart-tooltip rounded-xl px-3 py-2.5 text-xs min-w-[152px] max-w-[280px] pointer-events-none select-none space-y-1.5"
    >
      {(title !== undefined && title !== null && title !== '') || subtitle ? (
        <div className="space-y-0.5 pb-1.5 border-b border-[var(--theme-admin-border)]">
          {title !== undefined && title !== null && title !== '' && (
            <div className="font-semibold text-slate-900 dark:text-white leading-snug truncate">
              {title}
            </div>
          )}
          {subtitle && (
            <div className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug">
              {subtitle}
            </div>
          )}
        </div>
      ) : null}

      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const swatch = resolveSwatchColor(entry);
          const rawName = entry.name ?? entry.dataKey ?? 'Value';
          let displayVal: React.ReactNode = formatFallbackValue(entry.value);
          let displayName: React.ReactNode = String(rawName);

          if (valueFormatter) {
            const formatted = valueFormatter(entry.value, entry.name, entry, idx);
            if (Array.isArray(formatted)) {
              displayVal = formatted[0];
              displayName = formatted[1];
            } else {
              displayVal = formatted;
            }
          }

          return (
            <div
              key={`${String(entry.dataKey ?? rawName)}-${idx}`}
              className="flex items-center justify-between gap-3 text-[11px]"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0 text-slate-600 dark:text-slate-300">
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-xs shrink-0 ring-1 ring-black/10 dark:ring-white/15"
                  style={{ backgroundColor: swatch }}
                />
                <span className="truncate">{displayName}</span>
              </span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
                {displayVal}
              </span>
            </div>
          );
        })}
      </div>

      {resolvedHint && (
        <div className="pt-1 border-t border-[var(--theme-admin-border)] text-[10px] font-medium theme-accent-text">
          {resolvedHint}
        </div>
      )}
    </div>
  );
};

export interface AdminVizTooltipRow {
  label: string;
  value: React.ReactNode;
  color?: string;
}

export interface AdminVizTooltipCardProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  rows?: ReadonlyArray<AdminVizTooltipRow>;
  hint?: React.ReactNode;
  className?: string;
}

/**
 * বাংলা মন্তব্য: SVG ও কাস্টম CSS চার্টের (ম্যাপ, রাডার, গেজ, প্রপোরশন বার)
 * হোভার/ফোকাস টুলটিপ কার্ড — Recharts টুলটিপের মতোই theme-ink-scope ও উচ্চ কনট্রাস্ট গ্লাস।
 */
export const AdminVizTooltipCard: React.FC<AdminVizTooltipCardProps> = ({
  title,
  subtitle,
  rows = [],
  hint,
  className = '',
}) => (
  <div
    data-testid="admin-viz-tooltip"
    role="tooltip"
    className={`theme-ink-scope theme-chart-tooltip rounded-xl px-3 py-2 text-xs min-w-[152px] max-w-[270px] pointer-events-none select-none space-y-1.5 ${className}`}
  >
    <div className={rows.length > 0 || hint ? 'pb-1 border-b border-[var(--theme-admin-border)]' : ''}>
      <div className="font-semibold text-slate-900 dark:text-white leading-snug">{title}</div>
      {subtitle && (
        <div className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
          {subtitle}
        </div>
      )}
    </div>
    {rows.length > 0 && (
      <div className="space-y-1">
        {rows.map((row, idx) => (
          <div key={`${row.label}-${idx}`} className="flex items-center justify-between gap-3 text-[11px]">
            <span className="inline-flex items-center gap-1.5 min-w-0 text-slate-600 dark:text-slate-300">
              {row.color && (
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: row.color }}
                />
              )}
              <span className="truncate">{row.label}</span>
            </span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white shrink-0">
              {row.value}
            </span>
          </div>
        ))}
      </div>
    )}
    {hint && (
      <div className="pt-1 border-t border-[var(--theme-admin-border)] text-[10px] font-medium theme-accent-text">
        {hint}
      </div>
    )}
  </div>
);

export default AdminChartTooltip;
