import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Cpu,
  GitBranch,
  Info,
  KeyRound,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Settings2,
  ShieldCheck,
  Stethoscope,
  Users,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from 'recharts';
import { useAdminVisualMap } from '../../hooks/useAdminVisualMap';
import { AdminCommandWall } from './AdminCommandWall';
import { AdminOverviewDrilldown } from './AdminOverviewDrilldown';
import {
  RadialHealthGauge,
  StackedProportionBar,
  WholeProjectVisualMap,
} from './AdminDataVizPrimitives';
import {
  ADMIN_LINE_CURSOR,
  ADMIN_TOOLTIP_CURSOR,
  AdminChartTooltip,
} from './AdminChartTooltip';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useAdminStore } from '../../stores/useAdminStore';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { toast } from '../../stores/useToastStore';
import { adminService } from '../../services/adminService';
import type { AdminSectionId } from '../../config/adminSections';
import type {
  AdminAreaId,
  AdminAreaStatus,
  AdminIssue,
  AdminSeverity,
} from '../../utils/adminHealthSummary';

/**
 * বাংলা মন্তব্য: সাইডবার-মুক্ত পুরো প্রজেক্টের ডেটা-ভিজুয়ালাইজেশন কমান্ড হাব ("Project Atlas")।
 * ১) ওপরে রেডিয়াল হেলথ গেজ + ৮ ডোমেইনের স্ট্যাটাস ডিস্ট্রিবিউশন + ভিউ সুইচার (Atlas / Map / Split)।
 * ২) ইন্টারঅ্যাক্টিভ হোল-প্রজেক্ট সিস্টেম ম্যাপ ও ৮টা ক্লিকেবল ভিজুয়ালাইজেশন কার্ড —
 *    যেখান থেকে সরাসরি যেকোনো সেকশন, সাব-ট্যাব বা L3 এন্ড-ডেটায় যাওয়া যায়।
 * ৩) Needs attention অ্যাকশন তালিকা, ক্লিকেবল সার্ভিস ল্যাটেন্সি বার চার্ট, লাইভ লগ ও কুইক ফিক্স।
 */

interface AdminMissionControlViewProps {
  onNavigateTab: (tab: string) => void;
}

type OverviewViewMode = 'split' | 'atlas' | 'map';

const STATUS_TEXT: Record<AdminAreaStatus, string> = {
  ok: 'text-emerald-700 dark:text-emerald-400',
  warning: 'text-amber-700 dark:text-amber-400',
  critical: 'text-rose-700 dark:text-rose-400',
  unknown: 'text-slate-500 dark:text-slate-400',
};

const STATUS_BAR: Record<AdminAreaStatus, string> = {
  ok: 'bg-emerald-500',
  warning: 'bg-amber-500',
  critical: 'bg-rose-500',
  unknown: 'bg-slate-400',
};

const AREA_ICON: Record<AdminAreaId, React.ReactNode> = {
  users: <Users className="w-4 h-4" />,
  services: <Activity className="w-4 h-4" />,
  ai: <Cpu className="w-4 h-4" />,
  agents: <Bot className="w-4 h-4" />,
  security: <ShieldCheck className="w-4 h-4" />,
  deploy: <GitBranch className="w-4 h-4" />,
  settings: <Settings2 className="w-4 h-4" />,
};

const SEVERITY_ICON: Record<AdminSeverity, React.ReactNode> = {
  critical: <XCircle className="w-4 h-4 text-rose-500 shrink-0" />,
  warning: <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />,
  info: <Info className="w-4 h-4 text-blue-500 shrink-0" />,
};

const LOG_DOT = {
  error: 'bg-rose-500',
  warn: 'bg-amber-500',
  info: 'bg-slate-400',
} as const;

export function formatRelativeTime(ts: number | null, now = Date.now()): string {
  if (!ts) return 'never';
  const diff = Math.max(0, Math.round((now - ts) / 1000));
  if (diff < 10) return 'just now';
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.round(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)}h ago`;
  return `${Math.round(diff / 86400)}d ago`;
}

export const AdminMissionControlView: React.FC<AdminMissionControlViewProps> = ({
  onNavigateTab,
}) => {
  const { summary, visualMap, unifiedLogs } = useAdminVisualMap();
  const { lastRefreshedAt, isRefreshing, refreshAll } = useAdminHealthStore();
  const customers = useAdminStore((s) => s.customers);
  const gatewayRoutes = useAdminStore((s) => s.gatewayRoutes);
  const swarmWorkers = useAdminStore((s) => s.swarmWorkers);
  const retryAllDlq = useAdminStore((s) => s.retryAllDlq);
  const { runServiceHealthProbe, runDeepDiagnose, isDiagnosing, isProbingHealth } =
    useControlCenterStore();
  const authUser = useAuthStore((s) => s.authUser);

  // বাংলা মন্তব্য: Recharts ইন্টারঅ্যাক্টিভ KPI কার্ডের জন্য লাইভ স্টোর ডেটা থেকে রিয়েল সিরিজ তৈরি।
  const dauMetrics = useMemo(() => {
    const activeCustomers = customers.filter((c) => c.status === 'active');
    const now = Date.now();
    const dayMs = 86_400_000;
    const labels = ['6d', '5d', '4d', '3d', '2d', '1d', 'Today'];
    const series = labels.map((day, idx) => {
      const daysAgo = 6 - idx;
      const start = now - (daysAgo + 1) * dayMs;
      const end = now - daysAgo * dayMs;
      const count = activeCustomers.filter((c) => {
        const ts = Date.parse(c.lastActive || c.joinedDate);
        if (!Number.isFinite(ts)) return idx === 6;
        return ts >= start && ts < end;
      }).length;
      return { day, users: count };
    });
    const todayActive = series[series.length - 1]?.users ?? 0;
    const headlineCount = todayActive > 0 ? todayActive : activeCustomers.length;
    return {
      activeCount: headlineCount,
      totalCount: customers.length,
      series,
    };
  }, [customers]);

  const apiRequestMetrics = useMemo(() => {
    const totalRpm = gatewayRoutes.reduce((acc, r) => acc + (r.requestsPerMin || 0), 0);
    const series =
      gatewayRoutes.length > 0
        ? gatewayRoutes.slice(0, 6).map((r) => ({
            name: r.displayName.split(' ')[0] || r.modelId.slice(0, 8),
            rpm: r.requestsPerMin || 0,
            errorRate: r.errorRatePercent || 0,
          }))
        : [
            { name: 'Gateway', rpm: 0, errorRate: 0 },
            { name: 'Chat', rpm: 0, errorRate: 0 },
            { name: 'Tools', rpm: 0, errorRate: 0 },
          ];
    return {
      totalRpm,
      routeCount: gatewayRoutes.length,
      series,
    };
  }, [gatewayRoutes]);

  const swarmMetrics = useMemo(() => {
    const activeWorkers = swarmWorkers.filter((w) => w.status === 'active').length;
    const totalProcessed = swarmWorkers.reduce((acc, w) => acc + (w.processedCount || 0), 0);
    const series =
      swarmWorkers.length > 0
        ? swarmWorkers.slice(0, 6).map((w) => ({
            name: w.name.split(' ')[0] || w.id,
            processed: w.processedCount || 0,
            status: w.status,
          }))
        : [
            { name: 'Active', processed: 0, status: 'active' as const },
            { name: 'Paused', processed: 0, status: 'paused' as const },
            { name: 'Error', processed: 0, status: 'error' as const },
          ];
    return {
      activeWorkers,
      totalWorkers: swarmWorkers.length,
      totalProcessed,
      series,
    };
  }, [swarmWorkers]);

  const [viewMode, setViewMode] = useState<OverviewViewMode>('split');
  const [selectedAreaId, setSelectedAreaId] = useState<AdminAreaId | null>(null);
  const [showAllIssues, setShowAllIssues] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const recentLogs = useMemo(
    () => unifiedLogs.filter((l) => l.ts > 0).slice(0, 8),
    [unifiedLogs]
  );

  const { overall, counts, issues, services, score } = summary;
  const actionable = issues.filter((i) => i.severity !== 'info');
  const visibleIssues = showAllIssues ? issues : issues.slice(0, 6);

  const domainStatuses = Object.values(visualMap).map((d) => d.status);
  const okDomains = domainStatuses.filter((s) => s === 'ok').length;
  const warnDomains = domainStatuses.filter((s) => s === 'warning').length;
  const critDomains = domainStatuses.filter((s) => s === 'critical').length;
  const unknownDomains = domainStatuses.filter((s) => s === 'unknown').length;

  const maxServiceLatency = useMemo(
    () => Math.max(...services.map((s) => s.latencyMs ?? 0), 1),
    [services]
  );

  const heroTitle =
    overall === 'critical'
      ? `${counts.critical} critical problem${counts.critical === 1 ? '' : 's'} need${counts.critical === 1 ? 's' : ''} attention`
      : overall === 'warning'
        ? `${counts.warning} warning${counts.warning === 1 ? '' : 's'} to review`
        : overall === 'unknown'
          ? 'Collecting live platform telemetry…'
          : 'All systems operating normally';

  const handleSelectMapDomain = (sectionId: Exclude<AdminSectionId, 'overview'>) => {
    if (sectionId === 'logs') {
      onNavigateTab('admin-logs');
      return;
    }
    setSelectedAreaId((cur) => (cur === sectionId ? null : sectionId));
    if (viewMode === 'map') {
      setViewMode('split');
    }
  };

  const runAction = async (id: string, fn: () => Promise<unknown> | unknown, done: string) => {
    setBusyAction(id);
    try {
      await fn();
      toast.success(done);
      await refreshAll({ force: true });
    } catch (error) {
      toast.error('Action failed', error instanceof Error ? error.message : undefined);
    } finally {
      setBusyAction(null);
    }
  };

  const quickActions = [
    {
      id: 'probe',
      label: 'Re-check all services',
      icon: <Stethoscope className="w-4 h-4" />,
      busy: isProbingHealth || busyAction === 'probe',
      run: () =>
        runAction('probe', () => runServiceHealthProbe(authUser?.email), 'Health check finished'),
    },
    {
      id: 'keys',
      label: 'Test all provider keys',
      icon: <KeyRound className="w-4 h-4" />,
      busy: busyAction === 'keys',
      run: () => runAction('keys', () => adminService.probeAllProviders(), 'Provider keys tested'),
    },
    {
      id: 'dlq',
      label: 'Retry failed jobs',
      icon: <RotateCcw className="w-4 h-4" />,
      busy: busyAction === 'dlq',
      run: () => runAction('dlq', () => retryAllDlq(), 'Failed jobs sent for retry'),
    },
    {
      id: 'diagnose',
      label: 'Run full diagnose',
      icon: <Activity className="w-4 h-4" />,
      busy: isDiagnosing || busyAction === 'diagnose',
      run: () =>
        runAction(
          'diagnose',
          () => runDeepDiagnose('api', 'is_healthy', authUser?.email),
          'Diagnose finished'
        ),
    },
  ];

  const renderIssue = (issue: AdminIssue) => (
    <li
      key={issue.id}
      className={`flex items-start gap-3 p-3 rounded-lg border ${
        issue.severity === 'critical'
          ? 'border-rose-200 bg-rose-50/60 dark:border-rose-500/30 dark:bg-rose-500/[0.06]'
          : issue.severity === 'warning'
            ? 'border-amber-200 bg-amber-50/50 dark:border-amber-500/25 dark:bg-amber-500/[0.05]'
            : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
      }`}
    >
      <span className="mt-0.5">{SEVERITY_ICON[issue.severity]}</span>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-semibold text-slate-900 dark:text-white">
          {issue.title}
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 break-words">
          {issue.detail}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onNavigateTab(issue.targetTab)}
        className={`shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
          issue.severity === 'critical'
            ? 'bg-rose-600 text-white hover:bg-rose-700'
            : 'theme-btn-primary'
        }`}
      >
        <span>{issue.actionLabel}</span>
        <ArrowRight className="w-3.5 h-3.5" />
      </button>
    </li>
  );

  return (
    <div
      data-testid="admin-mission-control"
      className="flex-1 overflow-y-auto bg-transparent px-4 sm:px-6 py-5 text-slate-800 dark:text-slate-200"
    >
      <div className="max-w-7xl mx-auto space-y-5">
        {/* 1. Flat Enterprise Telemetry Hero with Radial Gauge & Domain Proportion Bar */}
        <section
          data-testid="admin-overall-status"
          data-status={overall}
          className="rounded-xl border theme-admin-card p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-5"
        >
          <div className="flex items-center gap-4 min-w-0">
            <RadialHealthGauge score={score} status={overall} size={78} />
            <div className="min-w-0 space-y-1">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                {heroTitle}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono tabular-nums">{services.length} services</span>
                <span aria-hidden="true">·</span>
                <span className={`font-mono tabular-nums ${counts.critical > 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : ''}`}>
                  {counts.critical} critical
                </span>
                <span aria-hidden="true">·</span>
                <span className={`font-mono tabular-nums ${counts.warning > 0 ? 'text-amber-600 dark:text-amber-400 font-semibold' : ''}`}>
                  {counts.warning} warnings
                </span>
                <span aria-hidden="true">·</span>
                <span>updated {formatRelativeTime(lastRefreshedAt)}</span>
              </div>
              <div className="pt-1.5 max-w-md">
                <StackedProportionBar
                  height={6}
                  showLegend
                  segments={[
                    { id: 'ok', label: 'Healthy', value: okDomains, tone: 'good' },
                    { id: 'warn', label: 'Warning', value: warnDomains, tone: 'warn' },
                    { id: 'crit', label: 'Critical', value: critDomains, tone: 'bad' },
                    { id: 'unk', label: 'Pending', value: unknownDomains, tone: 'muted' },
                  ]}
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Segmented View Mode Switcher */}
            <div
              role="group"
              aria-label="Overview visualization mode"
              className="inline-flex items-center p-1 rounded-lg border theme-admin-subtle"
            >
              {(
                [
                  { id: 'split', label: 'Split' },
                  { id: 'atlas', label: 'Visual Atlas' },
                  { id: 'map', label: 'System Map' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setViewMode(m.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    viewMode === m.id
                      ? 'theme-accent-active font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-[var(--theme-accent-soft)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void refreshAll({ force: true })}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg theme-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>{isRefreshing ? 'Refreshing…' : 'Refresh now'}</span>
            </button>
          </div>
        </section>

        {/* 1.5. Interactive Recharts Key Platform Metric Cards — Click to open respective sub-views */}
        <section
          data-testid="mission-control-recharts-grid"
          aria-label="Key platform metrics"
          className="grid grid-cols-1 md:grid-cols-3 gap-4"
        >
          {/* Daily Active Users → customers */}
          <button
            type="button"
            data-testid="kpi-card-dau"
            onClick={() => onNavigateTab('customers')}
            className="text-left rounded-xl border theme-admin-card hover:border-[var(--theme-accent)] p-4 transition-colors cursor-pointer space-y-2.5 group"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Daily Active Users
                </div>
                <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {dauMetrics.activeCount.toLocaleString()}
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold theme-accent-text group-hover:translate-x-0.5 transition-transform">
                Customers <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </div>
            <div className="h-20 w-full">
              <ResponsiveContainer
                width="100%"
                height="100%"
                initialDimension={{ width: 300, height: 80 }}
              >
                <AreaChart data={dauMetrics.series} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
                  <defs>
                    <linearGradient id="dauAreaFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563eb" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#2563eb" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="day" hide />
                  <Tooltip
                    cursor={ADMIN_LINE_CURSOR}
                    content={
                      <AdminChartTooltip
                        valueFormatter={(val) => [`${Number(val ?? 0).toLocaleString()} active`, 'Users']}
                        footerHint="Click card to open Customers →"
                      />
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey="users"
                    stroke="#2563eb"
                    strokeWidth={2}
                    fill="url(#dauAreaFill)"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {dauMetrics.totalCount} total accounts · 7-day activity window
            </div>
          </button>

          {/* Total API Requests → llm-gateway */}
          <button
            type="button"
            data-testid="kpi-card-api-requests"
            onClick={() => onNavigateTab('llm-gateway')}
            className="text-left rounded-xl border theme-admin-card hover:border-[var(--theme-accent)] p-4 transition-colors cursor-pointer space-y-2.5 group"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Total API Requests
                </div>
                <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {apiRequestMetrics.totalRpm.toLocaleString()}
                  <span className="text-xs font-normal text-slate-500 ml-1">req/min</span>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold theme-accent-text group-hover:translate-x-0.5 transition-transform">
                Gateway <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </div>
            <div className="h-20 w-full">
              <ResponsiveContainer
                width="100%"
                height="100%"
                initialDimension={{ width: 300, height: 80 }}
              >
                <BarChart
                  data={apiRequestMetrics.series}
                  margin={{ top: 4, right: 4, left: 4, bottom: 0 }}
                >
                  <XAxis dataKey="name" hide />
                  <Tooltip
                    cursor={ADMIN_TOOLTIP_CURSOR}
                    content={
                      <AdminChartTooltip
                        valueFormatter={(val) => [`${Number(val ?? 0).toLocaleString()} req/min`, 'Throughput']}
                        footerHint="Click card to inspect LLM Gateway →"
                      />
                    }
                  />
                  <Bar dataKey="rpm" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                    {apiRequestMetrics.series.map((entry, idx) => (
                      <Cell
                        key={`${entry.name}-${idx}`}
                        fill={entry.errorRate > 5 ? '#f43f5e' : '#0ea5e9'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {apiRequestMetrics.routeCount} active LLM routes · live throughput
            </div>
          </button>

          {/* Swarm Agent Activity → agent-swarm */}
          <button
            type="button"
            data-testid="kpi-card-swarm-activity"
            onClick={() => onNavigateTab('agent-swarm')}
            className="text-left rounded-xl border theme-admin-card hover:border-[var(--theme-accent)] p-4 transition-colors cursor-pointer space-y-2.5 group"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Swarm Agent Activity
                </div>
                <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {swarmMetrics.totalProcessed.toLocaleString()}
                  <span className="text-xs font-normal text-slate-500 ml-1">tasks</span>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold theme-accent-text group-hover:translate-x-0.5 transition-transform">
                Workers <ArrowRight className="w-3.5 h-3.5" />
              </span>
            </div>
            <div className="h-20 w-full">
              <ResponsiveContainer
                width="100%"
                height="100%"
                initialDimension={{ width: 300, height: 80 }}
              >
                <BarChart
                  data={swarmMetrics.series}
                  margin={{ top: 4, right: 4, left: 4, bottom: 0 }}
                >
                  <XAxis dataKey="name" hide />
                  <Tooltip
                    cursor={ADMIN_TOOLTIP_CURSOR}
                    content={
                      <AdminChartTooltip
                        valueFormatter={(val) => [`${Number(val ?? 0).toLocaleString()} tasks`, 'Processed']}
                        footerHint="Click card to open Agent Swarm →"
                      />
                    }
                  />
                  <Bar dataKey="processed" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                    {swarmMetrics.series.map((entry, idx) => (
                      <Cell
                        key={`${entry.name}-${idx}`}
                        fill={
                          entry.status === 'error'
                            ? '#f43f5e'
                            : entry.status === 'paused'
                              ? '#f59e0b'
                              : '#10b981'
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {swarmMetrics.activeWorkers}/{swarmMetrics.totalWorkers} workers active
            </div>
          </button>
        </section>

        {/* 1.8. 4-Level Interactive Drill-Down Explorer (Overview → Group → Sub-Group → Full Detailed Data List) */}
        <AdminOverviewDrilldown
          summary={summary}
          visualMap={visualMap}
          unifiedLogs={unifiedLogs}
          onNavigateTab={onNavigateTab}
        />

        {/* 2. Interactive Whole-Project Constellation Map */}
        {(viewMode === 'split' || viewMode === 'map') && (
          <WholeProjectVisualMap
            score={score}
            overall={overall}
            visualMap={visualMap}
            selectedSection={selectedAreaId}
            onSelectDomain={handleSelectMapDomain}
            onNavigateTab={onNavigateTab}
          />
        )}

        {/* 3. Whole-Project Visual Atlas — All 8 Domains (L1 charts → L2 sub-tabs & nodes → L3 detail) */}
        {(viewMode === 'split' || viewMode === 'atlas') && (
          <AdminCommandWall
            summary={summary}
            areaIcon={AREA_ICON}
            visualMap={visualMap}
            selectedAreaId={selectedAreaId}
            onSelectAreaId={setSelectedAreaId}
            onNavigateTab={onNavigateTab}
          />
        )}

        {/* 4. Needs attention (direct actionable jump list) */}
        <section className="rounded-xl border theme-admin-card p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Needs attention{' '}
              <span className="font-mono tabular-nums text-slate-400 font-normal">
                ({actionable.length})
              </span>
            </h2>
            {issues.length > 6 && (
              <button
                type="button"
                onClick={() => setShowAllIssues((v) => !v)}
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                {showAllIssues ? 'Show less' : `Show all ${issues.length}`}
              </button>
            )}
          </div>
          {issues.length === 0 ? (
            <div className="flex items-center gap-2.5 p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-500/[0.06] text-emerald-700 dark:text-emerald-300 text-xs font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Nothing needs your attention right now.
            </div>
          ) : (
            <ul className="space-y-2" data-testid="admin-issue-list">
              {visibleIssues.map(renderIssue)}
            </ul>
          )}
        </section>

        {/* 5. Clickable Service Latency Bar Chart + Live Activity Stream */}
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
          <section className="lg:col-span-3 rounded-xl border theme-admin-card p-4 sm:p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Service latency & status
              </h2>
              <button
                type="button"
                onClick={() => onNavigateTab('health-monitor')}
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
              >
                Open health monitor →
              </button>
            </div>
            {services.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Waiting for the first health check…
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {services.map((svc) => {
                  const status = svc.status as AdminAreaStatus;
                  const barPct =
                    svc.latencyMs !== null && svc.latencyMs > 0
                      ? Math.max(8, Math.round((svc.latencyMs / maxServiceLatency) * 100))
                      : status === 'ok'
                        ? 100
                        : 25;
                  return (
                    <li key={svc.id}>
                      <button
                        type="button"
                        onClick={() => onNavigateTab(svc.targetTab)}
                        className="w-full py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-lg px-2 -mx-2 cursor-pointer space-y-1.5 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <span className="text-[13px] font-medium text-slate-900 dark:text-white truncate block">
                              {svc.name}
                            </span>
                            <span className="text-[11px] text-slate-500 truncate block">
                              {svc.provider} · {svc.detail}
                            </span>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="text-xs font-mono font-semibold tabular-nums text-slate-900 dark:text-white block">
                              {svc.latencyMs !== null ? `${svc.latencyMs} ms` : '—'}
                            </span>
                            <span className={`text-[11px] font-medium ${STATUS_TEXT[status]}`}>
                              {svc.statusLabel}
                            </span>
                          </div>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            style={{ width: `${barPct}%` }}
                            className={`h-full rounded-full ${STATUS_BAR[status]}`}
                          />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="lg:col-span-2 rounded-xl border theme-admin-card p-4 sm:p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <ScrollText className="w-4 h-4 text-slate-400" />
                Recent activity
              </h2>
              <button
                type="button"
                onClick={() => onNavigateTab('admin-logs')}
                className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
              >
                All logs →
              </button>
            </div>
            {recentLogs.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No recent activity.</p>
            ) : (
              <ul className="space-y-2.5">
                {recentLogs.map((log) => (
                  <li key={log.id}>
                    <button
                      type="button"
                      onClick={() => onNavigateTab(log.targetTab)}
                      className="w-full flex items-start gap-2.5 text-left cursor-pointer group"
                    >
                      <span
                        className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${LOG_DOT[log.level]}`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs text-slate-800 dark:text-slate-200 truncate group-hover:text-blue-600 dark:group-hover:text-blue-400">
                          {log.message}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate font-mono tabular-nums">
                          {log.provider} · {formatRelativeTime(log.ts)}
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* 6. Quick diagnostic actions */}
        <section className="rounded-xl border theme-admin-card p-4 sm:p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Quick fixes</h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            {quickActions.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={a.run}
                disabled={a.busy}
                className="inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 hover:border-blue-500 hover:bg-blue-50/50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap transition-colors"
              >
                {a.busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : a.icon}
                <span>{a.label}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};

export default AdminMissionControlView;
