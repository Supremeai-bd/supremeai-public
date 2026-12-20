import React, { lazy, Suspense, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Clock,
  Layers,
  ListChecks,
  ScrollText,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { useAdminVisualMap } from '../../hooks/useAdminVisualMap';
import { useAdminCollectionSource } from '../../hooks/useAdminCollectionSource';
import { useControlCenterDomainSource } from '../../hooks/useControlCenterDomainSource';
import { combineDataSources, useDataSource } from '../../hooks/useDataSource';
import { DataSourceBadge } from '../common/DataSourceBadge';
import { useAdminStore } from '../../stores/useAdminStore';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { formatRelativeTime } from './mission-control/missionControlHelpers';
import type { AdminAreaStatus } from '../../utils/adminHealthSummary';

// বাংলা মন্তব্য: SupremeAI Control Center — action-first admin landing। প্রশ্নগুলো যেগুলো
// অ্যাডমিন প্রথমে জানতে চায়: কী ভাঙা, কোন কাজ আমার অপেক্ষায়, কোথায় intervention দরকার — সেগুলো
// আগে; টোপোলজি ককপিট এক ক্লিক দূরে। সব ডেটা বিদ্যমান store/summary থেকে — ডুপ্লিকেট ফেচ নয়।
// ডেটা না এলে "unknown/awaiting" দেখায়, মিথ্যা healthy নয় (adminService honest-status নীতি)।

const AdminMissionControlView = lazy(() =>
  import('./AdminMissionControlView').then((m) => ({ default: m.AdminMissionControlView }))
);

interface AdminCommandCenterViewProps {
  onNavigateTab: (tab: string) => void;
}

const STATUS_DOT: Record<AdminAreaStatus, string> = {
  ok: 'bg-emerald-500',
  warning: 'bg-amber-500',
  critical: 'bg-red-500',
  unknown: 'bg-slate-400',
};

const STATUS_TEXT: Record<AdminAreaStatus, string> = {
  ok: 'text-emerald-600 dark:text-emerald-400',
  warning: 'text-amber-600 dark:text-amber-400',
  critical: 'text-red-600 dark:text-red-400',
  unknown: 'text-slate-500 dark:text-slate-400',
};

const STATUS_LABEL: Record<AdminAreaStatus, string> = {
  ok: 'Healthy',
  warning: 'Attention',
  critical: 'Critical',
  unknown: 'Syncing',
};

const LOG_LEVEL_STYLE: Record<string, string> = {
  error: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  warn: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  info: 'bg-slate-500/15 text-slate-600 dark:text-slate-400',
};

export const AdminCommandCenterView: React.FC<AdminCommandCenterViewProps> = ({
  onNavigateTab,
}) => {
  const [cockpitOpen, setCockpitOpen] = useState(false);
  const { summary, unifiedLogs } = useAdminVisualMap();
  const { overall, counts, issues, areas } = summary;

  const swarmWorkers = useAdminStore((s) => s.swarmWorkers);
  const lastRefreshedAt = useAdminHealthStore((s) => s.lastRefreshedAt);
  const providers = useAdminHealthStore((s) => s.providers);
  const deployments = useAdminHealthStore((s) => s.deployments);
  const releaseGate = useControlCenterStore((s) => s.latestDiagnose?.releaseGate ?? null);

  // বাংলা মন্তব্য (#582 parity contract): Command Center সবচেয়ে বেশি উৎস মিশ্রিত ভিউ — তাই
  // একটাই সৎ প্রোভিন্যান্স ব্যাজ। "সবচেয়ে খারাপটা জেতে" নিয়ম: আংশিক লাইভকে কখনো LIVE বলা হয় না।
  const customersSource = useAdminCollectionSource('customers');
  const mcpSource = useAdminCollectionSource('mcpServices');
  const securitySource = useAdminCollectionSource('security');
  const auditSource = useAdminCollectionSource('audit');
  const swarmSource = useAdminCollectionSource('swarm');
  const alertSource = useControlCenterDomainSource('serviceHealth');
  const healthRefreshed = lastRefreshedAt !== null;
  const providerSource = useDataSource({
    loaded: healthRefreshed && providers !== null,
    lastUpdatedMs: lastRefreshedAt ?? undefined,
    error: healthRefreshed && providers === null ? 'AI provider key status unavailable' : null,
  });
  const deploySource = useDataSource({
    loaded: healthRefreshed && deployments !== null,
    lastUpdatedMs: lastRefreshedAt ?? undefined,
    error: healthRefreshed && deployments === null ? 'deployment status unavailable' : null,
  });
  const provenance = useMemo(
    () =>
      combineDataSources([
        { label: 'Customers', state: customersSource },
        { label: 'Service logs', state: mcpSource },
        { label: 'Health alerts', state: alertSource },
        { label: 'Deploys', state: deploySource },
        { label: 'AI provider keys', state: providerSource },
        { label: 'Security', state: securitySource },
        { label: 'Audit trail', state: auditSource },
        { label: 'Agent workers', state: swarmSource },
      ]),
    [
      customersSource,
      mcpSource,
      alertSource,
      deploySource,
      providerSource,
      securitySource,
      auditSource,
      swarmSource,
    ]
  );

  const attention = useMemo(
    () =>
      issues
        .filter((i) => i.severity !== 'info')
        .sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical')),
    [issues]
  );

  const activity = useMemo(
    () => [...unifiedLogs].sort((a, b) => b.ts - a.ts).slice(0, 10),
    [unifiedLogs]
  );

  const servicesArea = areas.find((a) => a.id === 'services');
  const activeWorkers = swarmWorkers.filter((w) => w.status === 'active').length;
  const workerStatus: AdminAreaStatus =
    swarmWorkers.length === 0
      ? 'unknown'
      : swarmWorkers.some((w) => w.status === 'error')
        ? 'critical'
        : swarmWorkers.some((w) => w.status === 'paused')
          ? 'warning'
          : 'ok';
  const gateStatus: AdminAreaStatus =
    releaseGate === 'GO'
      ? 'ok'
      : releaseGate === 'NO_GO'
        ? 'critical'
        : releaseGate === 'DEGRADED'
          ? 'warning'
          : 'unknown';

  // Topology Cockpit: বিদ্যমান Mission Control capability অক্ষত, শুধু default landing নয়।
  if (cockpitOpen) {
    return (
      <div className="flex-1 min-h-0 min-w-0 flex flex-col overflow-hidden">
        <div className="shrink-0 px-4 sm:px-6 py-2 border-b theme-admin-header flex items-center gap-2">
          <button
            type="button"
            data-testid="cc-back-to-command"
            onClick={() => setCockpitOpen(false)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5 theme-accent-text" aria-hidden="true" />
            Command Center
          </button>
          <span className="text-xs font-semibold text-slate-900 dark:text-white">
            Topology Cockpit
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
            Swimlane & radial graph · node inspector · blast radius
          </span>
        </div>
        <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden">
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center p-12 text-xs text-slate-400">
                Loading cockpit…
              </div>
            }
          >
            <AdminMissionControlView onNavigateTab={onNavigateTab} />
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="admin-command-center"
      className="flex-1 min-h-0 min-w-0 overflow-y-auto chat-scroll-clean"
    >
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* Page header: SUPREMEAI / CONTROL CENTER + LIVE STATUS + cockpit entry */}
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-mono tracking-[0.18em] text-slate-400 dark:text-slate-500">
              SUPREMEAI / CONTROL CENTER
            </p>
            <h1 className="text-lg font-bold text-slate-900 dark:text-white leading-tight mt-0.5">
              System Command
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              What needs your decision first — infrastructure, AI, people, security and delivery in
              one place.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <DataSourceBadge
              source={provenance.source}
              reason={provenance.reason}
              ageMs={provenance.ageMs}
            />
            <span
              data-testid="cc-live-status"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border theme-admin-subtle text-xs font-medium ${STATUS_TEXT[overall]}`}
            >
              <span className={`w-2 h-2 rounded-full ${STATUS_DOT[overall]}`} aria-hidden="true" />
              {STATUS_LABEL[overall]}
            </span>
            <button
              type="button"
              data-testid="cc-open-cockpit"
              onClick={() => setCockpitOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer transition-colors"
            >
              <Layers className="w-3.5 h-3.5" aria-hidden="true" />
              Topology Cockpit
            </button>
          </div>
        </header>

        {/* Zone 1 — Global health: four at-a-glance status cards */}
        <section aria-label="Global health" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            data-testid="cc-kpi-services"
            onClick={() => onNavigateTab('health-monitor')}
            className="text-left p-3.5 rounded-xl border theme-admin-card hover:border-[var(--theme-accent)] transition-colors cursor-pointer space-y-1.5"
          >
            <span className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Services
              <span
                className={`font-mono font-bold ${STATUS_TEXT[servicesArea?.status ?? 'unknown']}`}
              >
                {STATUS_LABEL[servicesArea?.status ?? 'unknown']}
              </span>
            </span>
            <span className="block text-sm font-semibold text-slate-900 dark:text-white leading-snug">
              {servicesArea?.headline ?? 'Awaiting health checks'}
            </span>
          </button>

          <div
            data-testid="cc-kpi-pending"
            className="p-3.5 rounded-xl border theme-admin-card space-y-1.5"
          >
            <span className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Pending actions
              <span
                className={`font-mono font-bold ${
                  counts.critical > 0
                    ? 'text-red-600 dark:text-red-400'
                    : attention.length > 0
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {String(attention.length).padStart(2, '0')}
              </span>
            </span>
            <span className="block text-sm font-semibold text-slate-900 dark:text-white leading-snug">
              {attention.length > 0
                ? `${counts.critical} critical · ${counts.warning} warning open`
                : overall === 'unknown'
                  ? 'Waiting for live checks'
                  : 'Nothing waiting on you'}
            </span>
          </div>

          <button
            type="button"
            data-testid="cc-kpi-workers"
            onClick={() => onNavigateTab('agent-swarm')}
            className="text-left p-3.5 rounded-xl border theme-admin-card hover:border-[var(--theme-accent)] transition-colors cursor-pointer space-y-1.5"
          >
            <span className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Agent workers
              <span className={`font-mono font-bold ${STATUS_TEXT[workerStatus]}`}>
                {workerStatus === 'unknown' ? 'None' : STATUS_LABEL[workerStatus]}
              </span>
            </span>
            <span className="block text-sm font-semibold text-slate-900 dark:text-white leading-snug">
              {swarmWorkers.length === 0
                ? 'No workers reported yet'
                : `${activeWorkers}/${swarmWorkers.length} active`}
            </span>
          </button>

          <button
            type="button"
            data-testid="cc-kpi-release"
            onClick={() => onNavigateTab('release-gate')}
            className="text-left p-3.5 rounded-xl border theme-admin-card hover:border-[var(--theme-accent)] transition-colors cursor-pointer space-y-1.5"
          >
            <span className="flex items-center justify-between gap-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Release readiness
              <span className={`font-mono font-bold ${STATUS_TEXT[gateStatus]}`}>
                {releaseGate ?? 'Unchecked'}
              </span>
            </span>
            <span className="block text-sm font-semibold text-slate-900 dark:text-white leading-snug">
              {gateStatus === 'ok'
                ? 'Go — gate checks passed'
                : gateStatus === 'critical'
                  ? 'No-Go — release blocked'
                  : gateStatus === 'warning'
                    ? 'Degraded — review before ship'
                    : 'Gate has not reported yet'}
            </span>
          </button>
        </section>

        {/* Zone 2 — Needs your attention: the action queue (primary surface) */}
        <section
          data-testid="cc-attention"
          aria-labelledby="cc-attention-title"
          className="rounded-xl border theme-admin-card p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2 pb-1 border-b border-[var(--theme-admin-border)]">
            <h2
              id="cc-attention-title"
              className="text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2"
            >
              <AlertTriangle
                className={`w-4 h-4 ${counts.critical > 0 ? 'text-red-500' : 'text-amber-500'}`}
                aria-hidden="true"
              />
              Needs your attention
            </h2>
            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {attention.length} open
            </span>
          </div>

          {attention.length > 0 ? (
            <ul className="space-y-2">
              {attention.slice(0, 8).map((issue) => (
                <li
                  key={issue.id}
                  data-testid="cc-attention-item"
                  data-severity={issue.severity}
                  className="flex flex-wrap items-center gap-3 p-3 rounded-lg border theme-admin-subtle"
                >
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                      issue.severity === 'critical'
                        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {issue.severity}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold text-slate-900 dark:text-white">
                      {issue.title}
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {issue.detail}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateTab(issue.targetTab)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg theme-btn-primary text-[11px] font-semibold whitespace-nowrap cursor-pointer shrink-0"
                  >
                    {issue.actionLabel}
                    <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div
              data-testid="cc-attention-empty"
              className="flex items-center gap-2.5 p-3 rounded-lg border border-emerald-500/25 bg-emerald-500/5"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {overall === 'unknown'
                  ? 'Live checks have not reported yet — the queue fills in as telemetry arrives.'
                  : 'All clear — no open issues are waiting on your decision.'}
              </p>
            </div>
          )}
        </section>

        {/* Zone 3 — Operations overview: every domain in one scan */}
        <section
          data-testid="cc-operations"
          aria-labelledby="cc-operations-title"
          className="space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h2
              id="cc-operations-title"
              className="text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2"
            >
              <ListChecks className="w-4 h-4 theme-accent-text" aria-hidden="true" />
              Operations overview
            </h2>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Infrastructure · AI · People · Security · Delivery
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {areas.map((area) => (
              <button
                key={area.id}
                type="button"
                data-testid={`cc-area-${area.id}`}
                onClick={() => onNavigateTab(area.targetTab)}
                className="text-left p-3.5 rounded-xl border theme-admin-card hover:border-[var(--theme-accent)] transition-colors cursor-pointer space-y-1.5"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                    <span
                      className={`w-2 h-2 rounded-full ${STATUS_DOT[area.status]}`}
                      aria-hidden="true"
                    />
                    {area.label}
                  </span>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                </span>
                <span className="block text-[11.5px] text-slate-500 dark:text-slate-400 leading-snug">
                  {area.headline}
                </span>
                <span className="flex flex-wrap gap-x-3 gap-y-0.5 pt-1">
                  {area.metrics.slice(0, 3).map((m) => (
                    <span
                      key={m.label}
                      className="text-[10.5px] text-slate-500 dark:text-slate-400"
                    >
                      {m.label}:{' '}
                      <span
                        className={`font-mono font-semibold ${
                          m.tone === 'bad'
                            ? 'text-red-600 dark:text-red-400'
                            : m.tone === 'warn'
                              ? 'text-amber-600 dark:text-amber-400'
                              : m.tone === 'good'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {m.value}
                      </span>
                    </span>
                  ))}
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* Zone 4 — Platform activity: one unified stream across all domains */}
        <section
          data-testid="cc-activity"
          aria-labelledby="cc-activity-title"
          className="rounded-xl border theme-admin-card p-4 space-y-3"
        >
          <div className="flex items-center justify-between gap-2 pb-1 border-b border-[var(--theme-admin-border)]">
            <h2
              id="cc-activity-title"
              className="text-sm font-semibold text-slate-900 dark:text-white inline-flex items-center gap-2"
            >
              <ScrollText className="w-4 h-4 theme-accent-text" aria-hidden="true" />
              Platform activity
            </h2>
            <button
              type="button"
              data-testid="cc-open-logs"
              onClick={() => onNavigateTab('admin-logs')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border theme-admin-subtle hover:border-[var(--theme-accent)] text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer transition-colors"
            >
              Unified logs
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>

          {activity.length > 0 ? (
            <ol className="space-y-1">
              {activity.map((log) => (
                <li key={log.id}>
                  <button
                    type="button"
                    onClick={() => onNavigateTab(log.targetTab)}
                    className="w-full flex items-start gap-2.5 px-2 py-1.5 rounded-md text-left hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                  >
                    <span
                      className={`mt-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-bold uppercase shrink-0 ${
                        LOG_LEVEL_STYLE[log.level] ?? LOG_LEVEL_STYLE.info
                      }`}
                    >
                      {log.level}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11.5px] text-slate-700 dark:text-slate-200 truncate">
                        {log.message}
                      </span>
                      <span className="block text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">
                        {log.provider} · {log.source} ·{' '}
                        {log.ts ? formatRelativeTime(log.ts) : 'no timestamp'}
                      </span>
                    </span>
                    <ChevronRight
                      className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-1"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <div
              data-testid="cc-activity-empty"
              className="flex items-center gap-2.5 p-3 rounded-lg border theme-admin-subtle"
            >
              <Clock className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {overall === 'unknown'
                  ? 'No activity recorded yet — waiting for the first telemetry sync.'
                  : 'No recent activity entries.'}
              </p>
            </div>
          )}
        </section>

        {/* Footer note: capability entries that do not fit the four zones */}
        <div className="flex flex-wrap items-center gap-2 pb-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
            <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
            Quick jump:
          </span>
          {(
            [
              ['admin-group-monitor', 'Infrastructure'],
              ['admin-group-ai', 'AI & Agents'],
              ['admin-group-users', 'People'],
              ['admin-group-govern', 'Security'],
              ['admin-group-delivery', 'Delivery'],
            ] as const
          ).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              onClick={() => onNavigateTab(tab)}
              className="px-2 py-1 rounded-md border theme-admin-subtle hover:border-[var(--theme-accent)] text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer transition-colors"
            >
              {label}
            </button>
          ))}
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500 ml-auto">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            Backend enforces every action — UI only previews.
          </span>
        </div>
      </div>
    </div>
  );
};

export default AdminCommandCenterView;
