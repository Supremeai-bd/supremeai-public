import React, { useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Cpu,
  ShieldCheck,
  Users,
} from 'lucide-react';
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
import {
  ADMIN_PRIMARY_GROUPS,
  type AdminPrimaryGroupId,
} from '../../config/adminSections';
import { useAdminVisualMap } from '../../hooks/useAdminVisualMap';
import { useAdminStore } from '../../stores/useAdminStore';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useAdminInspectorStore } from '../../stores/useAdminInspectorStore';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { DataSourceBadge, type DataSourceKind } from '../common/DataSourceBadge';
import { AdminChartTooltip } from './AdminChartTooltip';
import {
  RadialHealthGauge,
  StackedProportionBar,
  TONE_TEXT,
} from './AdminDataVizPrimitives';
import type { AdminAreaStatus } from '../../utils/adminHealthSummary';
import type { ProportionSegment } from '../../utils/adminVisualMetrics';

/**
 * বাংলা মন্তব্য: লেভেল ০ — পুরো প্রজেক্টের একক ভিজ্যুয়াল কমান্ড ককপিট।
 * আগে একই ৮টি ডোমেইন ৩ বার আঁকা হচ্ছিল (OverviewDrilldown + WholeProjectVisualMap + AdminCommandWall) —
 * সেগুলো হার্ড-কাট করে এখন ১টি স্ক্রিন-ফিট (ক্লিপ-মুক্ত overflow-y-auto) ২-কলাম অ্যাটলাস ও
 * ৪টি ক্লিকেবল প্রাইমারি গ্রুপ কার্ডে রূপান্তর করা হয়েছে।
 */

interface AdminMissionControlViewProps {
  onNavigateTab: (tab: string) => void;
}

export function formatRelativeTime(ts: number | null, now = Date.now()): string {
  if (!ts) return 'never';
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const STATUS_LABEL: Record<AdminAreaStatus, string> = {
  ok: 'Healthy',
  warning: 'Attention',
  critical: 'Critical',
  unknown: 'Syncing',
};

const STATUS_DOT: Record<AdminAreaStatus, string> = {
  ok: 'bg-emerald-500',
  warning: 'bg-amber-500',
  critical: 'bg-rose-500',
  unknown: 'bg-slate-400',
};

const STATUS_TEXT: Record<AdminAreaStatus, string> = {
  ok: 'text-emerald-700 dark:text-emerald-400',
  warning: 'text-amber-700 dark:text-amber-400',
  critical: 'text-rose-700 dark:text-rose-400',
  unknown: 'text-slate-500 dark:text-slate-400',
};

const STATUS_BAR_FILL: Record<AdminAreaStatus, string> = {
  ok: '#10b981',
  warning: '#f59e0b',
  critical: '#f43f5e',
  unknown: '#94a3b8',
};

const GROUP_ICON: Record<AdminPrimaryGroupId, React.ComponentType<{ className?: string }>> = {
  monitor: Activity,
  users: Users,
  ai: Cpu,
  govern: ShieldCheck,
};

function mergeStatus(statuses: AdminAreaStatus[]): AdminAreaStatus {
  if (statuses.includes('critical')) return 'critical';
  if (statuses.includes('warning')) return 'warning';
  if (statuses.includes('ok')) return 'ok';
  return 'unknown';
}

export const AdminMissionControlView: React.FC<AdminMissionControlViewProps> = ({
  onNavigateTab,
}) => {
  const { summary, visualMap } = useAdminVisualMap();
  const customers = useAdminStore((s) => s.customers);
  const mcpServices = useAdminStore((s) => s.mcpServices);
  const gatewayRoutes = useAdminStore((s) => s.gatewayRoutes);
  const swarmWorkers = useAdminStore((s) => s.swarmWorkers);
  const queueJobs = useAdminStore((s) => s.queueJobs);
  const lastRefreshedAt = useAdminHealthStore((s) => s.lastRefreshedAt);
  const providers = useAdminHealthStore((s) => s.providers);
  const healthSnapshot = useControlCenterStore((s) => s.healthSnapshot);
  const openInspector = useAdminInspectorStore((s) => s.openInspector);
  const timeRange = useAdminInspectorStore((s) => s.timeRange);

  const actionableIssues = useMemo(
    () =>
      summary.issues
        .filter((i) => i.severity !== 'info')
        .sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical')),
    [summary.issues]
  );

  // বাংলা মন্তব্য: ৪টি প্রাইমারি গ্রুপের হেলথ স্কোর, স্ট্যাটাস ও তুলনামূলক চার্ট ডেটা।
  const groupCards = useMemo(() => {
    return ADMIN_PRIMARY_GROUPS.map((grp) => {
      const areaItems = grp.sectionIds
        .map((id) => summary.areas.find((a) => a.id === id))
        .filter((a): a is NonNullable<typeof a> => Boolean(a));
      const statuses = areaItems.map((a) => a.status);
      const status = mergeStatus(statuses);
      const criticalCount = grp.sectionIds.reduce(
        (acc, id) => acc + (summary.issuesBySection[id]?.critical ?? 0),
        0
      );
      const warningCount = grp.sectionIds.reduce(
        (acc, id) => acc + (summary.issuesBySection[id]?.warning ?? 0),
        0
      );

      // Compute clean 0-100 health score for comparative BarChart
      const score =
        status === 'unknown'
          ? 50
          : Math.max(15, 100 - criticalCount * 28 - warningCount * 12);

      const primaryVis = visualMap[grp.sectionIds[0]];
      const segments: ProportionSegment[] =
        primaryVis?.segments && primaryVis.segments.length > 0
          ? primaryVis.segments
          : [
              {
                id: 'healthy',
                label: 'Healthy',
                value: Math.max(1, grp.childTabs.length - criticalCount - warningCount),
                tone: 'good',
              },
              { id: 'warn', label: 'Warning', value: warningCount, tone: 'warn' },
              { id: 'crit', label: 'Critical', value: criticalCount, tone: 'bad' },
            ];

      return {
        group: grp,
        status,
        score,
        criticalCount,
        warningCount,
        primaryMetric: primaryVis?.primaryMetric ?? {
          label: 'Views',
          value: String(grp.childTabs.length),
          tone: 'muted' as const,
        },
        secondaryMetric: primaryVis?.secondaryMetric ?? null,
        segments,
      };
    });
  }, [summary.areas, summary.issuesBySection, visualMap]);

  const overallScore = useMemo(() => {
    if (groupCards.length === 0) return 100;
    return Math.round(groupCards.reduce((acc, g) => acc + g.score, 0) / groupCards.length);
  }, [groupCards]);

  const totalMrr = useMemo(
    () => customers.reduce((sum, c) => sum + (c.mrr || 0), 0),
    [customers]
  );
  const totalRpm = useMemo(
    () => gatewayRoutes.reduce((sum, r) => sum + (r.requestsPerMin || 0), 0),
    [gatewayRoutes]
  );
  const activeWorkers = useMemo(
    () => swarmWorkers.filter((w) => w.status === 'active').length,
    [swarmWorkers]
  );
  const failedJobs = useMemo(
    () => queueJobs.filter((j) => j.status === 'failed').length,
    [queueJobs]
  );
  const healthyServices = useMemo(
    () => mcpServices.filter((s) => s.status === 'healthy').length,
    [mcpServices]
  );
  const healthyProviders = useMemo(
    () => (providers ?? []).filter((p) => p.status === 'healthy').length,
    [providers]
  );

  const dataSourceKind: DataSourceKind = lastRefreshedAt
    ? 'live'
    : healthSnapshot || mcpServices.length > 0 || customers.length > 0
      ? 'degraded'
      : 'unknown';

  return (
    <div
      data-testid="admin-mission-control"
      className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4"
    >
      <div className="max-w-[1440px] mx-auto space-y-4">
        {/* Compact Attention Strip — rendered ONLY when real issues exist */}
        {actionableIssues.length > 0 && (
          <section
            aria-label="Needs immediate attention"
            className="rounded-xl border border-rose-500/35 bg-rose-500/5 px-4 py-2.5"
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Needs Attention ({actionableIssues.length})</span>
              </div>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Click issue to inspect or fix directly
              </span>
            </div>
            <ul
              data-testid="admin-issue-list"
              className="divide-y divide-rose-500/15"
            >
              {actionableIssues.slice(0, 3).map((issue) => (
                <li
                  key={issue.id}
                  className="py-1.5 flex items-center justify-between gap-3 text-xs"
                >
                  <button
                    type="button"
                    onClick={() =>
                      openInspector({
                        entityType: 'issue',
                        id: issue.id,
                        title: issue.title,
                        subtitle: `${issue.area} · ${issue.targetTab}`,
                        status: issue.severity === 'critical' ? 'critical' : 'warning',
                        statusLabel: issue.severity === 'critical' ? 'Critical' : 'Warning',
                        summary: issue.detail,
                        sourceTab: issue.targetTab,
                        sourceKind: dataSourceKind,
                        metrics: [
                          { label: 'Severity', value: issue.severity.toUpperCase() },
                          { label: 'Target View', value: issue.targetTab },
                        ],
                      })
                    }
                    className="min-w-0 flex-1 text-left flex items-center gap-2 hover:underline cursor-pointer"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        issue.severity === 'critical' ? 'bg-rose-500' : 'bg-amber-500'
                      }`}
                    />
                    <span className="font-semibold text-slate-900 dark:text-white truncate">
                      {issue.title}
                    </span>
                    <span className="hidden md:inline text-slate-500 dark:text-slate-400 truncate">
                      · {issue.detail}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab(issue.targetTab)}
                    className="px-2.5 py-1 rounded-md text-[11px] font-semibold theme-btn-primary whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {issue.actionLabel || 'Fix'}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Main 2-Column Single-Screen Visual Cockpit (62% Telemetry Atlas | 38% 4 Group Hubs) */}
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] gap-4 items-stretch">
          {/* Left Column: Unified Project Telemetry Atlas */}
          <section
            data-testid="project-telemetry-atlas"
            className="rounded-xl border theme-admin-card p-5 flex flex-col justify-between gap-4 min-w-0"
          >
            {/* Top Health Header + 4 Headline Metrics */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--theme-admin-border)]">
              <div
                data-testid="admin-overall-status"
                data-status={summary.overall}
                className="flex items-center gap-4 min-w-0"
              >
                <RadialHealthGauge score={overallScore} status={summary.overall} size={78} />
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
                      Whole-Project Telemetry Atlas
                    </h1>
                    <DataSourceBadge
                      source={dataSourceKind}
                      ageMs={lastRefreshedAt ? Date.now() - lastRefreshedAt : undefined}
                      reason="Live admin store telemetry"
                    />
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    <span className={`font-semibold ${STATUS_TEXT[summary.overall]}`}>
                      {STATUS_LABEL[summary.overall]}
                    </span>
                    {' · '}
                    Window <span className="font-mono">{timeRange}</span>
                    {' · '}
                    Synced <span className="font-mono">{formatRelativeTime(lastRefreshedAt)}</span>
                  </p>
                </div>
              </div>

              {/* Compact 4-Stat Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
                <div className="text-left sm:text-right">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Services
                  </div>
                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {healthyServices}/{mcpServices.length || 0}
                  </div>
                </div>
                <div className="text-left sm:text-right">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    MRR
                  </div>
                  <div className="text-sm font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    ${totalMrr.toLocaleString()}
                  </div>
                </div>
                <div className="text-left sm:text-right">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    AI Keys
                  </div>
                  <div className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {providers ? `${healthyProviders}/${providers.length}` : '—'}
                  </div>
                </div>
                <div className="text-left sm:text-right">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Open Issues
                  </div>
                  <div
                    className={`text-sm font-bold font-mono tabular-nums ${
                      actionableIssues.length > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {actionableIssues.length}
                  </div>
                </div>
              </div>
            </div>

            {/* Middle: Interactive 4-Group Health Comparison Bar Chart (Click any bar → Level 1 Group Hub) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                    4-Group Operational Health Index
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Click any group bar to open its full visualization hub
                  </p>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  0–100 score
                </span>
              </div>

              <div className="h-[195px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={groupCards.map((g) => ({
                      id: g.group.id,
                      tabId: g.group.tabId,
                      name: g.group.shortLabel,
                      score: g.score,
                      status: g.status,
                      issues: g.criticalCount + g.warningCount,
                    }))}
                    margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                    onClick={(state) => {
                      const activePayload = (
                        state as { activePayload?: Array<{ payload?: { tabId?: string } }> }
                      )?.activePayload;
                      const tabId = activePayload?.[0]?.payload?.tabId;
                      if (tabId) onNavigateTab(tabId);
                    }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="var(--theme-admin-border)"
                    />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 11, fill: 'currentColor' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tick={{ fontSize: 10, fill: 'currentColor' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: 'var(--theme-accent-soft)' }}
                      content={<AdminChartTooltip valueFormatter={(v) => `${v} / 100`} />}
                    />
                    <Bar dataKey="score" name="Health Score" radius={[6, 6, 0, 0]} maxBarSize={56}>
                      {groupCards.map((entry) => (
                        <Cell
                          key={entry.group.id}
                          fill={STATUS_BAR_FILL[entry.status]}
                          className="cursor-pointer"
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Bottom: 3 Interactive Live Telemetry Tiles (Quick Drill to Customers / Gateway / Swarm) */}
            <div
              data-testid="mission-control-recharts-grid"
              className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3 border-t border-[var(--theme-admin-border)]"
            >
              <button
                type="button"
                data-testid="kpi-card-dau"
                onClick={() => onNavigateTab('customers')}
                className="text-left p-3 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Customers & MRR</span>
                  <ArrowRight className="w-3 h-3" />
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {customers.length}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    ${totalMrr.toLocaleString()}/mo
                  </span>
                </div>
              </button>

              <button
                type="button"
                data-testid="kpi-card-api-requests"
                onClick={() => onNavigateTab('llm-gateway')}
                className="text-left p-3 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>LLM Gateway Load</span>
                  <ArrowRight className="w-3 h-3" />
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {totalRpm.toLocaleString()}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    RPM · {gatewayRoutes.length} routes
                  </span>
                </div>
              </button>

              <button
                type="button"
                data-testid="kpi-card-swarm-activity"
                onClick={() => onNavigateTab('agent-swarm')}
                className="text-left p-3 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Swarm & Task Queue</span>
                  <ArrowRight className="w-3 h-3" />
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {activeWorkers}/{swarmWorkers.length}
                  </span>
                  <span
                    className={`text-[11px] font-mono tabular-nums ${
                      failedJobs > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {failedJobs > 0 ? `${failedJobs} failed jobs` : `${queueJobs.length} jobs`}
                  </span>
                </div>
              </button>
            </div>
          </section>

          {/* Right Column: 4 Clickable Primary Group Hub Cards (Level 0 → Level 1 Full-Page Route) */}
          <section
            aria-label="Primary operational groups"
            className="flex flex-col gap-3 min-w-0"
          >
            {groupCards.map(
              ({
                group,
                status,
                criticalCount,
                warningCount,
                primaryMetric,
                secondaryMetric,
                segments,
              }) => {
                const Icon = GROUP_ICON[group.id];
                return (
                  <button
                    key={group.id}
                    type="button"
                    data-testid={`overview-group-card-${group.id}`}
                    data-status={status}
                    onClick={() => onNavigateTab(group.tabId)}
                    className="group flex-1 text-left rounded-xl border theme-admin-card hover:border-[var(--theme-accent)] p-4 transition-colors cursor-pointer flex flex-col justify-between gap-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="p-2 rounded-lg border theme-admin-subtle shrink-0">
                          <Icon className="w-4 h-4 theme-accent-text" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate group-hover:text-[var(--theme-accent)] transition-colors">
                              {group.label}
                            </h2>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
                            {group.kicker} · {group.childTabs.length} sub-views
                            {criticalCount > 0
                              ? ` · ${criticalCount} critical`
                              : warningCount > 0
                                ? ` · ${warningCount} warning`
                                : ''}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`w-2 h-2 rounded-full ${STATUS_DOT[status]}`}
                          aria-hidden="true"
                        />
                        <span className={`text-[11px] font-semibold ${STATUS_TEXT[status]}`}>
                          {STATUS_LABEL[status]}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2 text-xs">
                        <span className="text-slate-500 dark:text-slate-400 truncate">
                          {primaryMetric.label}
                          {secondaryMetric ? ` · ${secondaryMetric.label}` : ''}
                        </span>
                        <span className="font-mono font-bold tabular-nums shrink-0">
                          <span className={TONE_TEXT[primaryMetric.tone]}>
                            {primaryMetric.value}
                          </span>
                          {secondaryMetric && (
                            <span className="text-slate-500 dark:text-slate-400 font-normal">
                              {' · '}
                              {secondaryMetric.value}
                            </span>
                          )}
                        </span>
                      </div>
                      <StackedProportionBar segments={segments} height={5} />
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
                      <span className="truncate">
                        {group.childTabs
                          .slice(0, 3)
                          .map((c) => c.label)
                          .join(' · ')}
                      </span>
                      <span className="inline-flex items-center gap-1 font-semibold theme-accent-text shrink-0">
                        <span>Explore</span>
                        <ArrowRight className="w-3 h-3 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </button>
                );
              }
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

export default AdminMissionControlView;
