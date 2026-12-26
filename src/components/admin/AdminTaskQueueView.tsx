import React, { useMemo, useState } from 'react';
import { RotateCcw, Eye, Trash2, FilterX, Clock, TrendingUp } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TaskQueueJob } from '../../types';
import { DataSourceBadge } from '../common/DataSourceBadge';
import { useAdminCollectionSource } from '../../hooks/useAdminCollectionSource';
import { guardAdminAction } from '../../utils/adminGuard';
import { useAdminInspectorStore } from '../../stores/useAdminInspectorStore';
import { CronScheduleTable } from './CronScheduleTable';
import {
  ADMIN_AXIS_TICK,
  ADMIN_AXIS_TICK_SM,
  ADMIN_GRID_STROKE,
  ADMIN_TOOLTIP_CURSOR,
  AdminChartTooltip,
} from './AdminChartTooltip';

interface AdminTaskQueueViewProps {
  jobs: TaskQueueJob[];
  onRetryJob: (id: string) => void;
  onRetryAllDlq: () => void;
  onClearCompleted: () => void;
}

export type TaskStatusFilter =
  'all' | 'pending' | 'active' | 'waiting' | 'completed' | 'failed_all' | 'failed' | 'dlq';

export type TaskTimeRange = '24h' | '7d' | '30d' | 'all';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const TIME_RANGE_OPTIONS: ReadonlyArray<{
  id: TaskTimeRange;
  label: string;
  durationMs: number | null;
  buckets: number;
}> = [
  { id: '24h', label: '24h', durationMs: 24 * HOUR_MS, buckets: 6 },
  { id: '7d', label: '7d', durationMs: 7 * DAY_MS, buckets: 7 },
  { id: '30d', label: '30d', durationMs: 30 * DAY_MS, buckets: 6 },
  { id: 'all', label: 'All', durationMs: null, buckets: 0 },
];

/**
 * বাংলা মন্তব্য: টাস্কের createdAt ISO তারিখ বা '5m ago'/'2d ago' ফরম্যাট থেকে মিলিসেকেন্ড বের করে।
 */
function parseJobTimestampMs(createdAt: string | undefined, fallbackNowMs: number): number | null {
  if (!createdAt) return null;
  const parsed = Date.parse(createdAt);
  if (Number.isFinite(parsed)) return parsed;
  const rel = createdAt
    .trim()
    .toLowerCase()
    .match(/^(\d+)\s*(s|m|h|d|w)\s*ago$/);
  if (!rel) return null;
  const amount = Number(rel[1]);
  const unit = rel[2];
  if (unit === 's') return fallbackNowMs - amount * 1000;
  if (unit === 'm') return fallbackNowMs - amount * 60 * 1000;
  if (unit === 'h') return fallbackNowMs - amount * HOUR_MS;
  if (unit === 'd') return fallbackNowMs - amount * DAY_MS;
  if (unit === 'w') return fallbackNowMs - amount * 7 * DAY_MS;
  return null;
}

interface StatusChartDatum {
  key: 'pending' | 'completed' | 'failed_all';
  label: 'Pending' | 'Completed' | 'Failed';
  count: number;
  prevCount: number;
  delta: number;
  color: string;
  dimColor: string;
  description: string;
}

interface TrendBucketDatum {
  bucketLabel: string;
  pending: number;
  completed: number;
  failed: number;
}

const matchesStatusFilter = (job: TaskQueueJob, filter: TaskStatusFilter): boolean => {
  if (filter === 'all') return true;
  if (filter === 'pending') return job.status === 'waiting' || job.status === 'active';
  if (filter === 'failed_all') return job.status === 'failed' || job.status === 'dlq';
  return job.status === filter;
};

export const AdminTaskQueueView: React.FC<AdminTaskQueueViewProps> = ({
  jobs,
  onRetryJob,
  onRetryAllDlq,
  onClearCompleted,
}) => {
  const [selectedQueue, setSelectedQueue] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<TaskStatusFilter>('all');
  const [timeRange, setTimeRange] = useState<TaskTimeRange>('30d');
  const [inspectJob, setInspectJob] = useState<TaskQueueJob | null>(null);

  // বাংলা মন্তব্য: কিউ টেলিমেট্রির উৎস-সত্য — লাইভ সার্ভার সিঙ্ক ছাড়া "Redis লাইভ" দাবি মিথ্যা।
  const dataSource = useAdminCollectionSource(
    'queue',
    'টাস্ক কিউ ডেটা এখনো লাইভ সিঙ্ক হয়নি — Redis/BullMQ টেলিমেট্রি localStorage ক্যাশ থেকে দেখানো হচ্ছে।'
  );

  // বাংলা মন্তব্য: নির্বাচিত কিউ অনুযায়ী জব ও তাদের টাইমস্ট্যাম্প নির্ণয়
  const queueScopedWithTs = useMemo(() => {
    const nowMs = Date.now();
    const scoped =
      selectedQueue === 'all' ? jobs : jobs.filter((j) => j.queueName === selectedQueue);
    const items = scoped.map((job) => ({
      job,
      ts: parseJobTimestampMs(job.createdAt, nowMs),
    }));
    const validTs = items.map((i) => i.ts).filter((v): v is number => v !== null);
    const latestTs = validTs.length > 0 ? Math.max(...validTs) : nowMs;
    // বাংলা মন্তব্য: বর্তমান সময়ের ৩০ দিনের মধ্যে জব থাকলে এখনকার সময়, নাহলে সর্বশেষ জবের সময়কে অ্যাঙ্কর ধরা হয়।
    const anchorMs =
      validTs.length > 0 && nowMs - latestTs > 30 * DAY_MS ? latestTs : Math.max(nowMs, latestTs);
    return { items, anchorMs };
  }, [jobs, selectedQueue]);

  const activeRangeMeta =
    TIME_RANGE_OPTIONS.find((opt) => opt.id === timeRange) ?? TIME_RANGE_OPTIONS[2];

  // বাংলা মন্তব্য: নির্বাচিত সময়সীমা (24h/7d/30d/All) ও তার ঠিক আগের সময়ের জব আলাদা করে ট্রেন্ড শিফট হিসাব।
  const { queueScopedJobs, previousWindowJobs, trendBuckets } = useMemo(() => {
    const { items, anchorMs } = queueScopedWithTs;
    const durationMs = activeRangeMeta.durationMs;

    if (!durationMs) {
      return {
        queueScopedJobs: items.map((i) => i.job),
        previousWindowJobs: [] as TaskQueueJob[],
        trendBuckets: [] as TrendBucketDatum[],
      };
    }

    const windowStart = anchorMs - durationMs;
    const prevWindowStart = windowStart - durationMs;

    const current: TaskQueueJob[] = [];
    const previous: TaskQueueJob[] = [];

    const bucketCount = activeRangeMeta.buckets;
    const bucketWidth = durationMs / bucketCount;
    const buckets: TrendBucketDatum[] = Array.from({ length: bucketCount }, (_, idx) => {
      const bucketEnd = windowStart + (idx + 1) * bucketWidth;
      const d = new Date(bucketEnd);
      const label =
        timeRange === '24h'
          ? `${String(d.getHours()).padStart(2, '0')}:00`
          : `${d.getMonth() + 1}/${d.getDate()}`;
      return { bucketLabel: label, pending: 0, completed: 0, failed: 0 };
    });

    for (const { job, ts } of items) {
      if (ts === null) {
        current.push(job);
        continue;
      }
      if (ts >= windowStart && ts <= anchorMs) {
        current.push(job);
        const rawIdx = Math.floor((ts - windowStart) / bucketWidth);
        const bIdx = Math.min(bucketCount - 1, Math.max(0, rawIdx));
        if (job.status === 'completed') buckets[bIdx].completed += 1;
        else if (job.status === 'failed' || job.status === 'dlq') buckets[bIdx].failed += 1;
        else buckets[bIdx].pending += 1;
      } else if (ts >= prevWindowStart && ts < windowStart) {
        previous.push(job);
      }
    }

    return {
      queueScopedJobs: current,
      previousWindowJobs: previous,
      trendBuckets: buckets,
    };
  }, [queueScopedWithTs, activeRangeMeta, timeRange]);

  const activeCount = queueScopedJobs.filter((j) => j.status === 'active').length;
  const waitingCount = queueScopedJobs.filter((j) => j.status === 'waiting').length;
  const pendingCount = activeCount + waitingCount;
  const completedCount = queueScopedJobs.filter((j) => j.status === 'completed').length;
  const failedCount = queueScopedJobs.filter((j) => j.status === 'failed').length;
  const dlqCount = queueScopedJobs.filter((j) => j.status === 'dlq').length;
  const totalFailedCount = failedCount + dlqCount;

  const prevPendingCount = previousWindowJobs.filter(
    (j) => j.status === 'active' || j.status === 'waiting'
  ).length;
  const prevCompletedCount = previousWindowJobs.filter((j) => j.status === 'completed').length;
  const prevFailedCount = previousWindowJobs.filter(
    (j) => j.status === 'failed' || j.status === 'dlq'
  ).length;

  const statusChartData: StatusChartDatum[] = useMemo(
    () => [
      {
        key: 'pending',
        label: 'Pending',
        count: pendingCount,
        prevCount: prevPendingCount,
        delta: pendingCount - prevPendingCount,
        color: '#f59e0b',
        dimColor: 'rgba(245, 158, 11, 0.32)',
        description: `${activeCount} active · ${waitingCount} waiting`,
      },
      {
        key: 'completed',
        label: 'Completed',
        count: completedCount,
        prevCount: prevCompletedCount,
        delta: completedCount - prevCompletedCount,
        color: '#10b981',
        dimColor: 'rgba(16, 185, 129, 0.32)',
        description: 'Finished successfully',
      },
      {
        key: 'failed_all',
        label: 'Failed',
        count: totalFailedCount,
        prevCount: prevFailedCount,
        delta: totalFailedCount - prevFailedCount,
        color: '#f43f5e',
        dimColor: 'rgba(244, 63, 94, 0.32)',
        description: `${failedCount} retrying · ${dlqCount} DLQ`,
      },
    ],
    [
      pendingCount,
      prevPendingCount,
      activeCount,
      waitingCount,
      completedCount,
      prevCompletedCount,
      totalFailedCount,
      prevFailedCount,
      failedCount,
      dlqCount,
    ]
  );

  const toggleStatusFilter = (next: TaskStatusFilter) => {
    setSelectedStatus((cur) => (cur === next ? 'all' : next));
  };

  const filteredJobs = useMemo(
    () => queueScopedJobs.filter((j) => matchesStatusFilter(j, selectedStatus)),
    [queueScopedJobs, selectedStatus]
  );

  const activeFilterLabel =
    selectedStatus === 'pending'
      ? 'Pending'
      : selectedStatus === 'failed_all'
        ? 'Failed (Retries + DLQ)'
        : selectedStatus === 'all'
          ? null
          : selectedStatus;

  const formatDeltaText = (delta: number): string => {
    if (delta === 0) return `0 vs prev ${timeRange}`;
    return `${delta > 0 ? `+${delta}` : delta} vs prev ${timeRange}`;
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 max-w-7xl mx-auto w-full space-y-6 text-slate-800 dark:text-slate-200">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Task Queue & Redis Telemetry
            </h1>
            <DataSourceBadge
              source={dataSource.source}
              reason={dataSource.reason}
              ageMs={dataSource.ageMs}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Redis / BullMQ Engine · Switch time windows (24h, 7d, 30d) to inspect trend shifts and
            click any status bar to filter jobs.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {dlqCount > 0 && (
            <button
              type="button"
              onClick={() =>
                guardAdminAction({
                  title: 'সব DLQ জব আবার চালান',
                  description: 'dead-letter কিউর সব জব আবার active কিউতে যাবে।',
                  impactSummary: 'scope=all DLQ jobs',
                  riskLevel: 'high',
                  run: onRetryAllDlq,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry All DLQ ({dlqCount})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              guardAdminAction({
                title: 'সম্পন্ন জব মুছে ফেলুন',
                description: 'সম্পন্ন জবের ইতিহাস স্থায়ীভাবে মুছে যাবে।',
                impactSummary: 'scope=completed jobs',
                riskLevel: 'medium',
                run: onClearCompleted,
              })
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-slate-400 dark:hover:border-slate-500 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear Completed</span>
          </button>
        </div>
      </div>

      {/* Interactive Recharts Summary Bar Chart + Time-Range Trend Shift */}
      <section
        data-testid="task-queue-status-chart"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Task Status Distribution &amp; Period Trend
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {timeRange === 'all'
                ? `All recorded jobs (${queueScopedJobs.length} total)`
                : `Last ${timeRange} (${queueScopedJobs.length} jobs) compared against previous ${timeRange} (${previousWindowJobs.length} jobs)`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Time-range segmented filter */}
            <div
              role="group"
              aria-label="Task time range"
              className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950/70 text-xs"
            >
              <Clock className="w-3.5 h-3.5 text-slate-400 ml-1.5 mr-1 shrink-0" />
              {TIME_RANGE_OPTIONS.map((opt) => {
                const active = timeRange === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`queue-range-${opt.id}`}
                    aria-pressed={active}
                    onClick={() => setTimeRange(opt.id)}
                    className={`px-2.5 py-1 rounded-md font-mono font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {activeFilterLabel && (
              <button
                type="button"
                data-testid="queue-clear-status-filter"
                onClick={() => setSelectedStatus('all')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-blue-500 cursor-pointer whitespace-nowrap"
              >
                <FilterX className="w-3.5 h-3.5" />
                <span>Filter: {activeFilterLabel} · Clear</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 items-center">
          {/* Recharts Status Distribution BarChart (Current vs Previous Period) */}
          <div className="lg:col-span-3 h-48 w-full min-w-0">
            <ResponsiveContainer
              width="100%"
              height="100%"
              initialDimension={{ width: 480, height: 192 }}
            >
              <BarChart
                data={statusChartData}
                margin={{ top: 8, right: 16, left: -12, bottom: 4 }}
                barCategoryGap="24%"
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={ADMIN_GRID_STROKE} />
                <XAxis dataKey="label" tick={ADMIN_AXIS_TICK} axisLine={false} tickLine={false} />
                <YAxis
                  allowDecimals={false}
                  tick={ADMIN_AXIS_TICK_SM}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={ADMIN_TOOLTIP_CURSOR}
                  content={
                    <AdminChartTooltip
                      subtitleFormatter={(_l, items) => {
                        const desc = items[0]?.payload?.description;
                        return typeof desc === 'string' ? desc : null;
                      }}
                      valueFormatter={(val, name) => [
                        `${Number(val ?? 0).toLocaleString()} jobs`,
                        name || 'Jobs',
                      ]}
                      footerHint="Click bar to filter queue"
                    />
                  }
                />
                {timeRange !== 'all' && (
                  <Bar
                    dataKey="prevCount"
                    name={`Prev ${timeRange}`}
                    fill="rgba(148, 163, 184, 0.45)"
                    radius={[5, 5, 0, 0]}
                    isAnimationActive={false}
                  />
                )}
                <Bar
                  dataKey="count"
                  name={timeRange === 'all' ? 'Jobs' : `Last ${timeRange}`}
                  radius={[6, 6, 0, 0]}
                  cursor="pointer"
                  isAnimationActive={false}
                  onClick={(barData) => {
                    const key = (barData?.payload as { key?: StatusChartDatum['key'] } | undefined)
                      ?.key;
                    if (key) toggleStatusFilter(key);
                  }}
                >
                  {statusChartData.map((entry) => {
                    const isSelected = selectedStatus === entry.key;
                    const isDimmed = selectedStatus !== 'all' && !isSelected;
                    return (
                      <Cell
                        key={entry.key}
                        fill={isDimmed ? entry.dimColor : entry.color}
                        stroke={isSelected ? entry.color : 'none'}
                        strokeWidth={isSelected ? 2 : 0}
                        cursor="pointer"
                        onClick={() => toggleStatusFilter(entry.key)}
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Clickable Interactive Status Cards synced with the BarChart + Period Shift Delta */}
          <div className="lg:col-span-2 grid grid-cols-3 lg:grid-cols-1 gap-2">
            {statusChartData.map((item) => {
              const isSelected = selectedStatus === item.key;
              const deltaTone =
                item.delta === 0
                  ? 'text-slate-400'
                  : item.key === 'completed'
                    ? item.delta > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                    : item.key === 'failed_all'
                      ? item.delta > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400';

              return (
                <button
                  key={item.key}
                  type="button"
                  data-testid={`queue-chart-filter-${item.label.toLowerCase()}`}
                  aria-pressed={isSelected}
                  onClick={() => toggleStatusFilter(item.key)}
                  className={`text-left px-3.5 py-2.5 rounded-lg border transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'border-blue-600 dark:border-blue-400 bg-blue-50/60 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-slate-400 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {item.label}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {item.description}
                    </div>
                    {timeRange !== 'all' && (
                      <div
                        data-testid={`queue-trend-delta-${item.label.toLowerCase()}`}
                        className={`text-[10px] font-mono tabular-nums font-medium mt-0.5 ${deltaTone}`}
                      >
                        {formatDeltaText(item.delta)}
                      </div>
                    )}
                  </div>
                  <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white shrink-0">
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Stacked Period Trend Timeline (shows how status volumes shifted across the selected range) */}
        {timeRange !== 'all' && trendBuckets.length > 0 && (
          <div
            data-testid="task-queue-trend-chart"
            className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2"
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                <TrendingUp className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Trend Over Last {timeRange}</span>
              </span>
              <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Pending · Completed · Failed per bucket
              </span>
            </div>
            <div className="h-28 w-full min-w-0">
              <ResponsiveContainer
                width="100%"
                height="100%"
                initialDimension={{ width: 640, height: 112 }}
              >
                <BarChart data={trendBuckets} margin={{ top: 4, right: 12, left: -20, bottom: 0 }}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke={ADMIN_GRID_STROKE}
                  />
                  <XAxis
                    dataKey="bucketLabel"
                    tick={ADMIN_AXIS_TICK_SM}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={ADMIN_AXIS_TICK_SM}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={ADMIN_TOOLTIP_CURSOR}
                    content={
                      <AdminChartTooltip
                        valueFormatter={(val, name) => [
                          `${Number(val ?? 0).toLocaleString()} tasks`,
                          name || 'Count',
                        ]}
                      />
                    }
                  />
                  <Bar
                    dataKey="completed"
                    stackId="trend"
                    name="Completed"
                    fill="#10b981"
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="pending"
                    stackId="trend"
                    name="Pending"
                    fill="#f59e0b"
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="failed"
                    stackId="trend"
                    name="Failed"
                    fill="#f43f5e"
                    radius={[3, 3, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </section>

      {/* Granular Queue & Status Filter Tabs */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg text-xs border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {['all', 'ai-reasoning', 'github-sync', 'code-audit', 'vector-embedding'].map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setSelectedQueue(q)}
              className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                selectedQueue === q
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {q === 'all' ? 'All Queues' : q}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg text-xs border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'pending', label: 'Pending' },
              { id: 'active', label: 'Active' },
              { id: 'completed', label: 'Completed' },
              { id: 'failed_all', label: 'Failed' },
              { id: 'dlq', label: 'DLQ' },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSelectedStatus(s.id)}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                selectedStatus === s.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Jobs Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
                <th className="px-4 py-3">Job ID & Queue</th>
                <th className="px-4 py-3">Task Type</th>
                <th className="px-4 py-3">Payload Summary</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Attempts</th>
                <th className="px-4 py-3">Duration</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody
              data-testid="task-queue-rows"
              className="divide-y divide-slate-100 dark:divide-slate-800/70"
            >
              {filteredJobs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-500">
                    No tasks match the current filter.{' '}
                    {(selectedQueue !== 'all' ||
                      selectedStatus !== 'all' ||
                      timeRange !== 'all') && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedQueue('all');
                          setSelectedStatus('all');
                          setTimeRange('all');
                        }}
                        className="text-blue-600 dark:text-blue-400 font-semibold hover:underline cursor-pointer"
                      >
                        Reset filters
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                filteredJobs.map((job) => (
                  <tr
                    key={job.id}
                    onClick={() =>
                      useAdminInspectorStore.getState().openInspector({
                        entityType: 'queue-job',
                        id: job.id,
                        title: job.taskType || job.id,
                        subtitle: `${job.queueName} · ${job.id}`,
                        status:
                          job.status === 'completed'
                            ? 'ok'
                            : job.status === 'failed' || job.status === 'dlq'
                              ? 'critical'
                              : 'warning',
                        statusLabel: job.status,
                        latencyLabel: `${job.latencyMs}ms`,
                        summary: job.payloadSummary,
                        sourceTab: 'task-queue',
                        sourceKind: dataSource.source,
                        sourceAgeMs: dataSource.ageMs,
                        metrics: [
                          { label: 'Queue', value: job.queueName },
                          { label: 'Attempts', value: `${job.attempts} / ${job.maxAttempts}` },
                        ],
                        payload: { jobId: job.id },
                      })
                    }
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                  >
                    <td className="px-4 py-3">
                      <div className="font-mono font-semibold text-slate-900 dark:text-white">
                        {job.id}
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {job.queueName}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300">
                      {job.taskType}
                    </td>
                    <td className="px-4 py-3 max-w-xs truncate text-slate-600 dark:text-slate-400">
                      {job.payloadSummary}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs font-semibold capitalize ${
                          job.status === 'completed'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : job.status === 'active'
                              ? 'text-blue-700 dark:text-blue-400'
                              : job.status === 'dlq' || job.status === 'failed'
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {job.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                      {job.attempts} / {job.maxAttempts}
                    </td>
                    <td className="px-4 py-3 text-slate-500 font-mono tabular-nums text-[11px]">
                      {job.latencyMs}ms
                    </td>
                    <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInspectJob(job)}
                          className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          title="Inspect Payload"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {(job.status === 'failed' || job.status === 'dlq') && (
                          <button
                            type="button"
                            onClick={() => onRetryJob(job.id)}
                            className="p-1.5 rounded-md text-blue-600 hover:text-blue-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 cursor-pointer"
                            title="Retry Job"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <CronScheduleTable />

      {/* --- INSPECT JOB DRAWER / MODAL --- */}
      {inspectJob && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white font-mono">
                Inspect Task Job: {inspectJob.id}
              </h3>
              <button
                type="button"
                onClick={() => setInspectJob(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <span className="text-slate-400 font-semibold">Queue / Type:</span>
                <p className="font-mono text-slate-800 dark:text-slate-200">
                  {inspectJob.queueName} · {inspectJob.taskType}
                </p>
              </div>

              <div>
                <span className="text-slate-400 font-semibold">Payload Summary:</span>
                <p className="p-3 bg-slate-100 dark:bg-slate-800 rounded-lg font-mono text-[11px] mt-1 text-slate-800 dark:text-slate-200">
                  {inspectJob.payloadSummary}
                </p>
              </div>

              {inspectJob.errorDetails && (
                <div>
                  <span className="text-rose-500 font-semibold">Error / Stack Trace:</span>
                  <p className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-lg font-mono text-[11px] text-rose-700 dark:text-rose-300 mt-1">
                    {inspectJob.errorDetails}
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setInspectJob(null)}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
