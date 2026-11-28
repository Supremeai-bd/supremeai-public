import React, { useMemo, useState } from 'react';
import { ArrowRight, ChevronRight, Layers, Search } from 'lucide-react';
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
  ADMIN_PILLAR_META,
  ADMIN_SECTIONS,
  requestAdminSubView,
  type AdminSectionGroup,
  type AdminSectionId,
} from '../../config/adminSections';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useAdminStore } from '../../stores/useAdminStore';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { usePlatformStore } from '../../stores/usePlatformStore';
import type { AdminAreaStatus, AdminHealthSummary } from '../../utils/adminHealthSummary';
import type { AdminLogEntry } from '../../utils/adminLogs';
import type { DomainVisualPayload } from '../../utils/adminVisualMetrics';
import { StackedProportionBar, TONE_TEXT } from './AdminDataVizPrimitives';
import {
  ADMIN_AXIS_TICK,
  ADMIN_AXIS_TICK_SM,
  ADMIN_GRID_STROKE,
  ADMIN_TOOLTIP_CURSOR,
  AdminChartTooltip,
} from './AdminChartTooltip';

/**
 * বাংলা মন্তব্য: Overview থেকে সরাসরি ৪-স্তরের ইন্টারঅ্যাক্টিভ ড্রিল-ডাউন এক্সপ্লোরার:
 * Level 1 (Group / Sub-Tab): Monitor · Manage · Protect & Ship · Configure
 * Level 2 (Sub-Group / Sub-Sub-Tab): ৮টি মূল ডোমেইন (Services, Logs, Users, AI, Agents, Security, Deploy, Settings)
 * Level 3 (Detailed View / Sub-Sub-Sub-Tab): প্রতিটি ডোমেইনের সব ক্লিকেবল ট্যাব ও সাব-ভিউ
 * Level 4 (Full Detailed Data List): নির্বাচিত ট্যাবের আসল লাইভ ডেটা টেবিল + ১ ক্লিকে পূর্ণ পেজে যাওয়া
 */

interface AdminOverviewDrilldownProps {
  summary: AdminHealthSummary;
  visualMap: Record<Exclude<AdminSectionId, 'overview'>, DomainVisualPayload>;
  unifiedLogs: AdminLogEntry[];
  onNavigateTab: (tab: string) => void;
}

interface DataListRow {
  id: string;
  primary: string;
  secondary: string;
  metric: string;
  status: string;
  tone: 'good' | 'warn' | 'bad' | 'info' | 'muted';
}

const STATUS_COLOR: Record<AdminAreaStatus, string> = {
  ok: '#10b981',
  warning: '#f59e0b',
  critical: '#f43f5e',
  unknown: '#94a3b8',
};

const ROW_TONE: Record<DataListRow['tone'], string> = {
  good: 'text-emerald-700 dark:text-emerald-400',
  warn: 'text-amber-700 dark:text-amber-400',
  bad: 'text-rose-700 dark:text-rose-400',
  info: 'text-blue-700 dark:text-blue-400',
  muted: 'text-slate-600 dark:text-slate-400',
};

const DOMAIN_SECTIONS = ADMIN_SECTIONS.filter(
  (s): s is (typeof ADMIN_SECTIONS)[number] & { id: Exclude<AdminSectionId, 'overview'> } =>
    s.id !== 'overview'
);

export const AdminOverviewDrilldown: React.FC<AdminOverviewDrilldownProps> = ({
  summary,
  visualMap,
  unifiedLogs,
  onNavigateTab,
}) => {
  const [selectedGroup, setSelectedGroup] = useState<AdminSectionGroup>('Manage');
  const [selectedSectionId, setSelectedSectionId] =
    useState<Exclude<AdminSectionId, 'overview'>>('ai');
  const [selectedTabId, setSelectedTabId] = useState<string>('provider-keys');
  const [dataSearch, setDataSearch] = useState('');

  const { providers, deployments, connections } = useAdminHealthStore();
  const {
    customers,
    mcpServices,
    gatewayRoutes,
    swarmWorkers,
    queueJobs,
    securityEvents,
    auditRecords,
    schemaTables,
  } = useAdminStore();
  const pendingHitlCount = useControlCenterStore((s) => s.pendingHitlCount);
  const latestDiagnose = useControlCenterStore((s) => s.latestDiagnose);
  const releases = useControlCenterStore((s) => s.releases);
  const healthSnapshot = useControlCenterStore((s) => s.healthSnapshot);
  const platformConfig = usePlatformStore((s) => s.config);

  const sectionsInGroup = useMemo(
    () => DOMAIN_SECTIONS.filter((s) => s.group === selectedGroup),
    [selectedGroup]
  );

  const activeSection = useMemo(
    () => sectionsInGroup.find((s) => s.id === selectedSectionId) ?? sectionsInGroup[0],
    [sectionsInGroup, selectedSectionId]
  );

  const activeTab = useMemo(
    () => activeSection.tabs.find((t) => t.id === selectedTabId) ?? activeSection.tabs[0],
    [activeSection, selectedTabId]
  );

  const handleSelectGroup = (group: AdminSectionGroup) => {
    setSelectedGroup(group);
    const nextSections = DOMAIN_SECTIONS.filter((s) => s.group === group);
    if (nextSections.length > 0) {
      setSelectedSectionId(nextSections[0].id);
      setSelectedTabId(nextSections[0].tabs[0].id);
      setDataSearch('');
    }
  };

  const handleSelectSection = (sectionId: Exclude<AdminSectionId, 'overview'>) => {
    const sec = DOMAIN_SECTIONS.find((s) => s.id === sectionId);
    if (!sec) return;
    setSelectedGroup(sec.group);
    setSelectedSectionId(sec.id);
    setSelectedTabId(sec.tabs[0].id);
    setDataSearch('');
  };

  const handleOpenPage = (tabId: string, subViewId?: string) => {
    if (subViewId) requestAdminSubView(tabId, subViewId);
    onNavigateTab(tabId);
  };

  // Recharts dataset comparing all 8 domains by live health score (clickable to select domain)
  const domainChartData = useMemo(
    () =>
      DOMAIN_SECTIONS.map((sec) => {
        const vis = visualMap[sec.id];
        const healthScore =
          vis.status === 'ok'
            ? 100
            : vis.status === 'warning'
              ? 65
              : vis.status === 'critical'
                ? 28
                : 45;
        return {
          sectionId: sec.id,
          name: sec.label.split(' ')[0],
          fullLabel: sec.label,
          group: sec.group,
          score: healthScore,
          status: vis.status,
          metric: `${vis.primaryMetric.label}: ${vis.primaryMetric.value}`,
          tabCount: sec.tabs.length,
        };
      }),
    [visualMap]
  );

  // Level 4: Real live end-data rows for whichever sub-sub-tab is selected
  const detailedRows = useMemo<DataListRow[]>(() => {
    switch (activeTab.id) {
      case 'health-monitor':
        return summary.services.map((s) => ({
          id: s.id,
          primary: s.name,
          secondary: `${s.provider} · ${s.detail}`,
          metric: s.latencyMs !== null ? `${s.latencyMs} ms` : '—',
          status: s.statusLabel,
          tone: s.status === 'ok' ? 'good' : s.status === 'warning' ? 'warn' : 'bad',
        }));

      case 'mcp-tower':
        return mcpServices.map((m) => ({
          id: m.id,
          primary: m.displayName || m.name,
          secondary: `${m.category} · v${m.version} · ${m.uptime}`,
          metric: `${m.latencyMs} ms`,
          status: m.status,
          tone: m.status === 'healthy' ? 'good' : m.status === 'degraded' ? 'warn' : 'bad',
        }));

      case 'architecture-map':
        return (connections ?? []).map((c) => ({
          id: c.id,
          primary: c.name,
          secondary: c.detail || c.id,
          metric: c.status === 'connected' ? 'Linked' : 'Check env',
          status: c.status,
          tone: c.status === 'connected' ? 'good' : c.status === 'error' ? 'bad' : 'warn',
        }));

      case 'alerts':
        return (healthSnapshot?.alerts ?? []).map((a) => ({
          id: a.id,
          primary: a.displayName || a.serviceId,
          secondary: a.message,
          metric: a.detectedAt ? new Date(a.detectedAt).toLocaleTimeString() : a.valueLabel,
          status: a.severity,
          tone: a.severity === 'critical' ? 'bad' : 'warn',
        }));

      case 'admin-logs':
        return unifiedLogs.slice(0, 20).map((l) => ({
          id: l.id,
          primary: l.message,
          secondary: `${l.provider} · ${l.source}`,
          metric: l.ts > 0 ? new Date(l.ts).toLocaleTimeString() : '—',
          status: l.level,
          tone: l.level === 'error' ? 'bad' : l.level === 'warn' ? 'warn' : 'info',
        }));

      case 'customers':
      case 'packages':
      case 'sessions':
        return customers.map((c) => ({
          id: c.id,
          primary: c.name,
          secondary: `${c.email} · ${c.region || 'Global'}`,
          metric:
            activeTab.id === 'packages'
              ? `$${c.mrr}/mo · ${c.tier}`
              : activeTab.id === 'sessions'
                ? c.lastActive || 'active'
                : `${c.tier} · $${c.mrr}`,
          status: c.status,
          tone: c.status === 'active' ? 'good' : c.status === 'past_due' ? 'warn' : 'bad',
        }));

      case 'team-access':
        return customers
          .filter((c) => c.tier === 'Enterprise' || c.status === 'active')
          .slice(0, 10)
          .map((c) => ({
            id: c.id,
            primary: c.name,
            secondary: c.email,
            metric: c.tier,
            status: c.status,
            tone: c.status === 'active' ? 'good' : 'warn',
          }));

      case 'provider-keys':
        return (providers ?? []).map((p) => ({
          id: p.id,
          primary: p.displayName || String(p.provider),
          secondary: `${p.maskedKey} · Priority #${p.priority}`,
          metric: p.latencyMs > 0 ? `${p.latencyMs} ms` : '—',
          status: p.status,
          tone:
            p.status === 'healthy'
              ? 'good'
              : p.status === 'degraded'
                ? 'warn'
                : p.status === 'unhealthy'
                  ? 'bad'
                  : 'muted',
        }));

      case 'llm-gateway':
        return gatewayRoutes.map((r) => ({
          id: r.id,
          primary: r.displayName,
          secondary: `${r.primaryProvider} → ${r.fallbackProvider}`,
          metric: `${r.requestsPerMin} rpm · ${r.currentLatencyMs} ms`,
          status: r.autoFailoverActive ? 'failover on' : 'direct',
          tone: r.errorRatePercent > 5 ? 'bad' : r.autoFailoverActive ? 'good' : 'info',
        }));

      case 'usage-limits':
        return customers.map((c) => {
          const pct = c.tokenLimit > 0 ? Math.round((c.tokensUsed / c.tokenLimit) * 100) : 0;
          return {
            id: c.id,
            primary: c.name,
            secondary: c.email,
            metric: `${c.tokensUsed.toLocaleString()} / ${c.tokenLimit.toLocaleString()}`,
            status: `${pct}% used`,
            tone: pct >= 90 ? 'bad' : pct >= 70 ? 'warn' : 'good',
          };
        });

      case 'task-queue':
        return queueJobs.map((j) => ({
          id: j.id,
          primary: `${j.id} · ${j.taskType}`,
          secondary: `${j.queueName} — ${j.payloadSummary}`,
          metric: `${j.latencyMs} ms · ${j.attempts}/${j.maxAttempts}`,
          status: j.status,
          tone:
            j.status === 'completed'
              ? 'good'
              : j.status === 'failed' || j.status === 'dlq'
                ? 'bad'
                : j.status === 'active'
                  ? 'info'
                  : 'warn',
        }));

      case 'agent-swarm':
      case 'external-agents':
        return swarmWorkers.map((w) => ({
          id: w.id,
          primary: w.name,
          secondary: `${w.type} · ${w.currentTask}`,
          metric: `${w.processedCount} tasks · ${w.successRate}%`,
          status: w.status,
          tone: w.status === 'active' ? 'good' : w.status === 'paused' ? 'warn' : 'bad',
        }));

      case 'security':
        return securityEvents.map((e) => ({
          id: e.id,
          primary: e.description,
          secondary: `${e.category} · ${e.sourceIp} · ${e.timestamp}`,
          metric: e.blocked ? 'Blocked' : 'Open',
          status: e.severity,
          tone: e.blocked ? 'good' : e.severity === 'critical' || e.severity === 'high' ? 'bad' : 'warn',
        }));

      case 'hitl-policies':
        return [
          {
            id: 'hitl-summary',
            primary: 'Human-in-the-Loop Safety Gate',
            secondary: 'Mutating admin operations & approval queue',
            metric: `${pendingHitlCount} pending`,
            status: pendingHitlCount > 0 ? 'review needed' : 'clear',
            tone: pendingHitlCount > 0 ? 'warn' : 'good',
          },
        ];

      case 'system-audit':
        return auditRecords.map((a) => ({
          id: a.id,
          primary: `${a.action} — ${a.resource}`,
          secondary: `${a.actor} · ${a.details}`,
          metric: a.ipAddress || 'internal',
          status: a.timestamp,
          tone: 'info',
        }));

      case 'github-pipeline':
        return (deployments ?? []).map((d) => ({
          id: d.id,
          primary: d.service,
          secondary: `${d.provider}${d.commit ? ` · ${d.commit.slice(0, 7)}` : ''}`,
          metric: d.deployedAt ? new Date(d.deployedAt).toLocaleDateString() : 'Live',
          status: d.status,
          tone:
            ['live', 'success', 'deployed', 'active'].includes(d.status.toLowerCase())
              ? 'good'
              : ['failed', 'failure', 'error'].includes(d.status.toLowerCase())
                ? 'bad'
                : 'warn',
        }));

      case 'release-gate':
        if (releases.length > 0) {
          return releases.map((rel) => ({
            id: rel.id,
            primary: rel.serviceName,
            secondary: `${rel.githubBranch} · ${rel.deployedSha.slice(0, 7)} (${rel.runtime})`,
            metric: rel.shaMatch ? 'SHA Match' : 'SHA Drift',
            status: rel.renderStatus,
            tone:
              rel.renderStatus === 'live' && rel.shaMatch
                ? 'good'
                : rel.renderStatus === 'degraded' || !rel.shaMatch
                  ? 'warn'
                  : 'bad',
          }));
        }
        return [
          {
            id: 'release-gate-status',
            primary: 'Current Release Readiness Gate',
            secondary:
              latestDiagnose?.summary || 'Evaluated across CI pipelines, security & schema checks',
            metric: latestDiagnose?.releaseGate ?? 'PENDING',
            status:
              latestDiagnose?.releaseGate === 'GO'
                ? 'ready'
                : latestDiagnose?.releaseGate === 'NO_GO'
                  ? 'blocked'
                  : 'check',
            tone:
              latestDiagnose?.releaseGate === 'GO'
                ? 'good'
                : latestDiagnose?.releaseGate === 'NO_GO'
                  ? 'bad'
                  : 'warn',
          },
        ];

      case 'schema-parity':
      case 'backups':
        return schemaTables.map((t) => ({
          id: t.tableName,
          primary: t.tableName,
          secondary: `Local ${t.localColumns} · Staging ${t.stagingColumns} · Prod ${t.prodColumns}`,
          metric: t.rlsEnabled ? 'RLS On' : 'RLS Off',
          status: t.driftDetected ? 'drifted' : 'synced',
          tone: t.driftDetected ? 'warn' : 'good',
        }));

      case 'platform-settings': {
        const flags = Object.entries(platformConfig.featureFlags || {});
        return [
          {
            id: 'maintenance',
            primary: 'Maintenance Lock',
            secondary: platformConfig.maintenanceMessage || 'Normal customer access',
            metric: platformConfig.maintenanceMode ? 'HTTP 503' : 'Open',
            status: platformConfig.maintenanceMode ? 'locked' : 'live',
            tone: platformConfig.maintenanceMode ? 'warn' : 'good',
          },
          {
            id: 'signups',
            primary: 'New User Signups',
            secondary: 'Public registration toggle',
            metric: platformConfig.allowNewSignups ? 'Allowed' : 'Paused',
            status: platformConfig.allowNewSignups ? 'enabled' : 'paused',
            tone: platformConfig.allowNewSignups ? 'good' : 'warn',
          },
          ...flags.slice(0, 6).map(([flagKey, enabled]) => ({
            id: `flag-${flagKey}`,
            primary: flagKey,
            secondary: 'Runtime platform feature flag',
            metric: enabled ? 'ON' : 'OFF',
            status: enabled ? 'enabled' : 'disabled',
            tone: (enabled ? 'info' : 'muted') as DataListRow['tone'],
          })),
        ];
      }

      default:
        return [];
    }
  }, [
    activeTab.id,
    summary.services,
    mcpServices,
    connections,
    healthSnapshot,
    unifiedLogs,
    customers,
    providers,
    gatewayRoutes,
    queueJobs,
    swarmWorkers,
    securityEvents,
    pendingHitlCount,
    auditRecords,
    deployments,
    latestDiagnose,
    releases,
    schemaTables,
    platformConfig,
  ]);

  const filteredRows = useMemo(() => {
    const q = dataSearch.trim().toLowerCase();
    if (!q) return detailedRows.slice(0, 8);
    return detailedRows
      .filter(
        (r) =>
          r.primary.toLowerCase().includes(q) ||
          r.secondary.toLowerCase().includes(q) ||
          r.status.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [detailedRows, dataSearch]);

  return (
    <section
      data-testid="overview-drilldown-explorer"
      aria-label="4-level project drill-down explorer"
      className="rounded-xl border theme-admin-card p-4 sm:p-5 space-y-4"
    >
      {/* Header + Live 4-Level Trail */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers className="w-4 h-4 theme-accent-text shrink-0" />
            <span>Interactive Project Explorer</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Drill down directly from Overview: Group (Sub-tab) → Sub-Group → Detailed Data List
          </p>
        </div>

        {/* Visual Breadcrumb Path */}
        <div
          data-testid="overview-drilldown-path"
          className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300"
        >
          <span className="text-slate-400">Overview</span>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          <span className="text-slate-900 dark:text-white font-semibold">{selectedGroup}</span>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          <span className="text-slate-900 dark:text-white font-semibold">
            {activeSection.label}
          </span>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
          <span className="theme-accent-text font-semibold">{activeTab.label}</span>
        </div>
      </div>

      {/* Top Row: Recharts All-8-Domains Health Score Comparison (clickable bars drill straight in) */}
      <div
        data-testid="overview-domain-comparison-chart"
        className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center"
      >
        <div className="lg:col-span-5 space-y-2">
          <div className="text-xs font-semibold text-slate-900 dark:text-white">
            Step 1 · Select Group (Sub-tab)
          </div>
          <div className="grid grid-cols-2 gap-2">
            {ADMIN_PILLAR_META.map((pillar) => {
              const pillarDomains = DOMAIN_SECTIONS.filter((s) => s.group === pillar.group);
              const tabTotal = pillarDomains.reduce((acc, d) => acc + d.tabs.length, 0);
              const okCount = pillarDomains.filter((d) => visualMap[d.id].status === 'ok').length;
              const critCount = pillarDomains.filter(
                (d) => visualMap[d.id].status === 'critical'
              ).length;
              const warnCount = pillarDomains.filter(
                (d) => visualMap[d.id].status === 'warning'
              ).length;
              const isSelected = selectedGroup === pillar.group;

              return (
                <button
                  key={pillar.group}
                  type="button"
                  data-testid={`drill-group-${pillar.slug}`}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectGroup(pillar.group)}
                  className={`text-left p-3 rounded-lg border transition-colors cursor-pointer space-y-1.5 ${
                    isSelected
                      ? 'border-[var(--theme-accent)] bg-[var(--theme-accent-soft)]'
                      : 'theme-admin-subtle hover:border-[var(--theme-accent)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {pillar.group}
                    </span>
                    <span className="text-[10.5px] font-mono tabular-nums text-slate-500 shrink-0">
                      {pillarDomains.length}g · {tabTotal}v
                    </span>
                  </div>
                  <StackedProportionBar
                    height={4}
                    segments={[
                      { id: 'ok', label: 'Healthy', value: okCount, tone: 'good' },
                      { id: 'warn', label: 'Warn', value: warnCount, tone: 'warn' },
                      { id: 'crit', label: 'Critical', value: critCount, tone: 'bad' },
                      {
                        id: 'unk',
                        label: 'Other',
                        value: Math.max(0, pillarDomains.length - okCount - warnCount - critCount),
                        tone: 'muted',
                      },
                    ]}
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* Recharts Bar Chart of all 8 Domains */}
        <div className="lg:col-span-7 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900 dark:text-white">
              8-Domain Live Health &amp; Readiness Index
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Click any bar to inspect that sub-group
            </span>
          </div>
          <div className="h-36 w-full min-w-0">
            <ResponsiveContainer
              width="100%"
              height="100%"
              initialDimension={{ width: 520, height: 144 }}
            >
              <BarChart
                data={domainChartData}
                margin={{ top: 6, right: 10, left: -24, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  stroke={ADMIN_GRID_STROKE}
                />
                <XAxis
                  dataKey="name"
                  tick={ADMIN_AXIS_TICK}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  tick={ADMIN_AXIS_TICK_SM}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={ADMIN_TOOLTIP_CURSOR}
                  content={
                    <AdminChartTooltip
                      titleFormatter={(_l, items) =>
                        String(items[0]?.payload?.fullLabel ?? items[0]?.payload?.name ?? 'Domain')
                      }
                      subtitleFormatter={(_l, items) => {
                        const group = items[0]?.payload?.group;
                        const count = items[0]?.payload?.tabCount ?? 1;
                        return `${String(group ?? 'Domain')} · ${String(count)} ${Number(count) === 1 ? 'view' : 'views'}`;
                      }}
                      valueFormatter={(_val, _name, item) => [
                        String(item.payload?.metric ?? `${String(item.value ?? 0)}%`),
                        'Live telemetry',
                      ]}
                      footerHint="Click bar to drill into sub-group →"
                    />
                  }
                />
                <Bar
                  dataKey="score"
                  radius={[5, 5, 0, 0]}
                  isAnimationActive={false}
                  onClick={(barData) => {
                    const secId = (
                      barData as unknown as {
                        payload?: { sectionId?: Exclude<AdminSectionId, 'overview'> };
                      }
                    )?.payload?.sectionId;
                    if (secId) handleSelectSection(secId);
                  }}
                >
                  {domainChartData.map((entry) => {
                    const isActive = entry.sectionId === activeSection.id;
                    return (
                      <Cell
                        key={entry.sectionId}
                        cursor="pointer"
                        fill={STATUS_COLOR[entry.status]}
                        fillOpacity={isActive ? 1 : 0.65}
                        stroke={isActive ? 'var(--theme-accent)' : 'none'}
                        strokeWidth={isActive ? 1.5 : 0}
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Step 2 (Sub-Group / Sub-Sub-Tab) + Step 3 (Detailed View) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
        {/* Step 2: Sub-Groups inside chosen Pillar */}
        <div className="lg:col-span-4 space-y-2">
          <div className="text-xs font-semibold text-slate-900 dark:text-white">
            Step 2 · Sub-Group in {selectedGroup}
          </div>
          <div className="space-y-1.5">
            {sectionsInGroup.map((sec) => {
              const vis = visualMap[sec.id];
              const isSelected = sec.id === activeSection.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  data-testid={`drill-section-${sec.id}`}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectSection(sec.id)}
                  className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer space-y-1 ${
                    isSelected
                      ? 'border-[var(--theme-accent)] bg-[var(--theme-accent-soft)]'
                      : 'theme-admin-subtle hover:border-[var(--theme-accent)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {sec.label}
                    </span>
                    <span
                      className={`text-xs font-mono font-semibold tabular-nums shrink-0 ${TONE_TEXT[vis.primaryMetric.tone]}`}
                    >
                      {vis.primaryMetric.value}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {vis.headline}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 3: Sub-Sub-Tabs & End-Data Slices */}
        <div className="lg:col-span-8 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900 dark:text-white">
              Step 3 · Detailed Views in {activeSection.label}
            </span>
            <button
              type="button"
              onClick={() => handleOpenPage(activeTab.id)}
              className="inline-flex items-center gap-1 text-xs font-semibold theme-accent-text hover:underline cursor-pointer whitespace-nowrap"
            >
              <span>Open full {activeTab.label}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {activeSection.tabs.map((tab) => {
              const subVis = visualMap[activeSection.id].subTabs.find((s) => s.tabId === tab.id);
              const isSelected = tab.id === activeTab.id;
              return (
                <div
                  key={tab.id}
                  className={`rounded-lg border transition-colors ${
                    isSelected
                      ? 'border-[var(--theme-accent)] bg-[var(--theme-accent-soft)]'
                      : 'theme-admin-subtle hover:border-[var(--theme-accent)]'
                  }`}
                >
                  <button
                    type="button"
                    data-testid={`drill-tab-${tab.id}`}
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedTabId(tab.id);
                      setDataSearch('');
                    }}
                    className="w-full text-left p-3 cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {tab.label}
                      </span>
                      {subVis && (
                        <span className="text-xs font-mono font-bold tabular-nums text-slate-900 dark:text-white shrink-0">
                          {subVis.primaryValue}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {tab.dataListLabel}
                    </div>
                  </button>

                  {tab.subViews && tab.subViews.length > 0 && (
                    <div className="px-3 pb-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-100 dark:border-slate-800/80 pt-2">
                      {tab.subViews.map((sv) => (
                        <button
                          key={sv.id}
                          type="button"
                          data-testid={`drill-subview-${tab.id}-${sv.id}`}
                          onClick={() => handleOpenPage(tab.id, sv.id)}
                          className="px-2 py-0.5 rounded text-[11px] font-medium theme-admin-subtle border text-slate-700 dark:text-slate-300 hover:border-[var(--theme-accent)] hover:text-[var(--theme-accent)] cursor-pointer whitespace-nowrap transition-colors"
                        >
                          {sv.label} →
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Step 4: Full Detailed Data List Preview (Sub-Sub-Sub-Tab) */}
      <div
        data-testid="overview-drilldown-data-list"
        className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              Step 4 · Full Detailed Data List — {activeTab.label}{' '}
              <span className="font-mono tabular-nums font-normal text-slate-500">
                ({detailedRows.length} records)
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {activeTab.dataListLabel}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={dataSearch}
                onChange={(e) => setDataSearch(e.target.value)}
                placeholder={`Filter ${activeTab.label.toLowerCase()}…`}
                aria-label={`Filter ${activeTab.label} records`}
                className="pl-7 pr-2.5 py-1.5 text-xs rounded-lg theme-admin-subtle border text-slate-900 dark:text-white focus:outline-none focus:border-[var(--theme-accent)] w-44 sm:w-52"
              />
            </div>
            <button
              type="button"
              data-testid="drill-open-full-page"
              onClick={() => handleOpenPage(activeTab.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg theme-btn-primary text-xs font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap transition-opacity"
            >
              <span>Open Full Page</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="p-4 rounded-lg border border-dashed theme-admin-subtle text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-3">
            <span>
              {detailedRows.length === 0
                ? `No cached records in Overview yet for ${activeTab.label} — open the full page to fetch live data.`
                : 'No records match your filter.'}
            </span>
            <button
              type="button"
              onClick={() => handleOpenPage(activeTab.id)}
              className="theme-accent-text font-semibold hover:underline cursor-pointer shrink-0"
            >
              Load live page →
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border theme-admin-subtle">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="theme-admin-subtle border-b border-[var(--theme-admin-border)] text-slate-500 dark:text-slate-400 font-semibold">
                  <th className="px-3 py-2">Record</th>
                  <th className="px-3 py-2">Details</th>
                  <th className="px-3 py-2 text-right">Metric</th>
                  <th className="px-3 py-2 text-right">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--theme-admin-border)]">
                {filteredRows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => handleOpenPage(activeTab.id)}
                    className="hover:bg-[var(--theme-accent-soft)] cursor-pointer transition-colors"
                  >
                    <td className="px-3 py-2 font-medium text-slate-900 dark:text-white max-w-[240px] truncate">
                      {row.primary}
                    </td>
                    <td className="px-3 py-2 text-slate-500 dark:text-slate-400 max-w-[300px] truncate">
                      {row.secondary}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.metric}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-semibold capitalize whitespace-nowrap ${ROW_TONE[row.tone]}`}
                    >
                      {row.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};

export default AdminOverviewDrilldown;
