import React, { useEffect, useMemo, useState } from 'react';
import { ShieldAlert, Ban, Trash2, BarChart3 } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { SecurityEventLog } from '../../types';
import { adminService } from '../../services/adminService';
import { useI18n } from '../../utils/i18n';
import { DataSourceBadge } from '../common/DataSourceBadge';
import { useAdminCollectionSource } from '../../hooks/useAdminCollectionSource';
import { guardAdminAction } from '../../utils/adminGuard';
import { useAdminInspectorStore } from '../../stores/useAdminInspectorStore';
import {
  ADMIN_AXIS_TICK,
  ADMIN_AXIS_TICK_SM,
  ADMIN_GRID_STROKE,
  ADMIN_TOOLTIP_CURSOR,
  AdminChartTooltip,
} from './AdminChartTooltip';
import { CrawlDomainPolicyCard } from './governance/CrawlDomainPolicyCard';

interface AdminSecurityViewProps {
  securityEvents: SecurityEventLog[];
  onAddBlockedIp: (ip: string, reason: string) => void;
  onRemoveBlockedIp: (ip: string) => void;
  blockedIps: { ip: string; reason: string; date: string }[];
}

export const AdminSecurityView: React.FC<AdminSecurityViewProps> = ({
  securityEvents,
  onAddBlockedIp,
  onRemoveBlockedIp,
  blockedIps,
}) => {
  const { t } = useI18n();

  // বাংলা মন্তব্য: সিকিউরিটি ইভেন্ট লাইভ সার্ভার থেকে এসেছে কি না — ব্যাজ সত্য বলে।
  const dataSource = useAdminCollectionSource(
    'security',
    'সিকিউরিটি ইভেন্ট এখনো লাইভ সিঙ্ক হয়নি — localStorage ক্যাশ/ফলব্যাক ডেটা দেখানো হচ্ছে।'
  );
  const [newIp, setNewIp] = useState('');
  const [newReason, setNewReason] = useState('');
  const [isBlockModalOpen, setIsBlockModalOpen] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<
    'all' | 'critical' | 'high' | 'medium' | 'low'
  >('all');
  const [vaultHealth, setVaultHealth] = useState<{ total: number; healthy: number } | null>(null);

  useEffect(() => {
    let active = true;
    adminService
      .fetchInfisicalVaultKeys()
      .then((res) => {
        if (active && res) {
          setVaultHealth({
            total: Number(res.totalKeys) || 0,
            healthy: Number(res.healthyCount) || 0,
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleBlockIp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newIp.trim()) return;
    const ip = newIp.trim();
    const reason = newReason.trim() || 'Manual administrative block';
    guardAdminAction({
      title: `IP ব্লক: ${ip}`,
      description: 'এই IP থেকে আসা সব অনুরোধ গেটওয়েতে আটকে যাবে।',
      impactSummary: `ip=${ip}\nreason=${reason}`,
      riskLevel: 'high',
      run: () => onAddBlockedIp(ip, reason),
    });
    setNewIp('');
    setNewReason('');
    setIsBlockModalOpen(false);
  };

  const criticalEvents = securityEvents.filter(
    (e) => e.severity === 'critical' || e.severity === 'high'
  );
  const mitigatedCount = securityEvents.filter((e) => e.blocked).length;
  const mitigationPct =
    securityEvents.length > 0 ? Math.round((mitigatedCount / securityEvents.length) * 100) : 0;
  const injectionBlockedCount = securityEvents.filter(
    (e) =>
      e.blocked &&
      (e.category.toLowerCase().includes('injection') ||
        e.category.toLowerCase().includes('jailbreak'))
  ).length;

  // বাংলা মন্তব্য: থ্রেট সিভিয়ারিটি অনুযায়ী Blocked বনাম Audited স্ট্যাকড ডেটা — ক্লিক করলে নিচের টেবিল ফিল্টার হয়।
  const severityChartData = useMemo(() => {
    const levels: Array<{ id: 'critical' | 'high' | 'medium' | 'low'; label: string }> = [
      { id: 'critical', label: 'Critical' },
      { id: 'high', label: 'High' },
      { id: 'medium', label: 'Medium' },
      { id: 'low', label: 'Low' },
    ];
    return levels.map((lvl) => {
      const matching = securityEvents.filter((e) => e.severity === lvl.id);
      const blocked = matching.filter((e) => e.blocked).length;
      return {
        severity: lvl.id,
        label: lvl.label,
        blocked,
        audited: matching.length - blocked,
        total: matching.length,
      };
    });
  }, [securityEvents]);

  const filteredEvents = useMemo(
    () =>
      severityFilter === 'all'
        ? securityEvents
        : securityEvents.filter((e) => e.severity === severityFilter),
    [securityEvents, severityFilter]
  );

  const toggleSeverityFilter = (sev: 'critical' | 'high' | 'medium' | 'low') => {
    setSeverityFilter((prev) => (prev === sev ? 'all' : sev));
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 max-w-6xl mx-auto space-y-8 text-slate-800 dark:text-slate-200">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {t.securityTitle}
            </h1>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900">
              {t.securityBadge}
            </span>
            <DataSourceBadge
              source={dataSource.source}
              reason={dataSource.reason}
              ageMs={dataSource.ageMs}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Audit adversarial prompt injection attempts, inspect unauthorized traffic anomalies,
            manage global IP blacklists, and enforce customer rate limits.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsBlockModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-xs transition-colors cursor-pointer shrink-0"
        >
          <Ban className="w-4 h-4" />
          <span>{t.blockMaliciousIpBtn}</span>
        </button>
      </div>

      {/* Security Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white/70 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 shadow-xs">
          <div className="text-xs text-slate-400 font-medium">{t.activeIncidentsLabel}</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white mt-1">
            {criticalEvents.length} High/Critical
          </div>
          <div className="text-[10px] text-emerald-500 mt-1">
            {securityEvents.length > 0
              ? `${mitigationPct}% Mitigated (${mitigatedCount}/${securityEvents.length})`
              : '0 incidents recorded'}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white/70 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 shadow-xs">
          <div className="text-xs text-slate-400 font-medium">{t.jailbreakDefenseLabel}</div>
          <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
            {injectionBlockedCount} Blocked
          </div>
          <div className="text-[10px] text-slate-400 mt-1">Prompt boundary & AST guard</div>
        </div>

        <div className="p-4 rounded-2xl bg-white/70 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 shadow-xs">
          <div className="text-xs text-slate-400 font-medium">{t.blockedOriginsLabel}</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white mt-1">
            {blockedIps.length} Disallowed
          </div>
          <div className="text-[10px] text-slate-400 mt-1">Live WAF blacklist</div>
        </div>

        <div className="p-4 rounded-2xl bg-white/70 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 shadow-xs">
          <div className="text-xs text-slate-400 font-medium">{t.secretsKeyHealthLabel}</div>
          <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
            {vaultHealth ? `${vaultHealth.healthy} / ${vaultHealth.total}` : '—'}
          </div>
          <div className="text-[10px] text-slate-400 mt-1">
            {vaultHealth
              ? `${Math.max(0, vaultHealth.total - vaultHealth.healthy)} degraded keys`
              : 'Probing secret vault'}
          </div>
        </div>
      </div>

      {/* Interactive Recharts Threat Severity & Mitigation Chart */}
      <div
        data-testid="security-visual-chart"
        className="p-4 rounded-2xl bg-white dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <div>
              <h2 className="text-xs font-bold text-slate-900 dark:text-white">
                Threat Severity &amp; Mitigation Breakdown
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Blocked vs Audited events across severity tiers — click any tier to filter incidents
              </p>
            </div>
          </div>
          {severityFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setSeverityFilter('all')}
              className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              Show all ({securityEvents.length})
            </button>
          )}
        </div>

        <div className="h-40 w-full">
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 640, height: 160 }}>
            <BarChart data={severityChartData} margin={{ top: 6, right: 12, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={ADMIN_GRID_STROKE} vertical={false} />
              <XAxis
                dataKey="label"
                tick={ADMIN_AXIS_TICK}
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
                    valueFormatter={(val, name) => [`${Number(val ?? 0).toLocaleString()} events`, name || 'Events']}
                    footerHint="Click bar to filter severity"
                  />
                }
              />
              <Bar
                dataKey="blocked"
                stackId="a"
                name="Blocked"
                fill="#e11d48"
                radius={[0, 0, 0, 0]}
                isAnimationActive={false}
                cursor="pointer"
                onClick={(entry) => {
                  const sev = (
                    entry?.payload as { severity?: 'critical' | 'high' | 'medium' | 'low' } | undefined
                  )?.severity;
                  if (sev) toggleSeverityFilter(sev);
                }}
              />
              <Bar
                dataKey="audited"
                stackId="a"
                name="Audited"
                fill="#64748b"
                radius={[5, 5, 0, 0]}
                isAnimationActive={false}
                cursor="pointer"
                onClick={(entry) => {
                  const sev = (
                    entry?.payload as { severity?: 'critical' | 'high' | 'medium' | 'low' } | undefined
                  )?.severity;
                  if (sev) toggleSeverityFilter(sev);
                }}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {severityChartData.map((item) => {
            const active = severityFilter === item.severity;
            return (
              <button
                key={item.severity}
                type="button"
                data-testid={`security-chart-sev-${item.severity}`}
                aria-pressed={active}
                onClick={() => toggleSeverityFilter(item.severity)}
                className={`px-3 py-1.5 rounded-lg border text-left cursor-pointer transition-colors ${
                  active
                    ? 'border-rose-600 dark:border-rose-400 bg-rose-50/70 dark:bg-rose-950/30'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
                }`}
              >
                <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {item.label}
                </div>
                <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {item.total}{' '}
                  <span className="text-[10px] font-normal text-rose-600 dark:text-rose-400">
                    ({item.blocked} blocked)
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Security Incident Log Feed */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-600" />
            Recent Security Ingestion Events
            {severityFilter !== 'all' && (
              <span className="text-xs font-mono font-normal text-slate-500 dark:text-slate-400">
                · filtered: {severityFilter} ({filteredEvents.length})
              </span>
            )}
          </h2>
        </div>

        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100/70 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Severity</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Origin IP / Customer</th>
                  <th className="px-4 py-3">Description</th>
                  <th className="px-4 py-3 text-right">Action Taken</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {filteredEvents.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                      {securityEvents.length === 0
                        ? 'No security ingestion events recorded.'
                        : `No ${severityFilter} severity security events recorded.`}
                    </td>
                  </tr>
                ) : (
                  filteredEvents.map((ev) => (
                    <tr
                      key={ev.id}
                      onClick={() =>
                        useAdminInspectorStore.getState().openInspector({
                          entityType: 'security-event',
                          id: ev.id,
                          title: `${ev.category} · ${ev.sourceIp}`,
                          subtitle: `${ev.customerEmail} · ${ev.timestamp}`,
                          status:
                            ev.severity === 'critical' || ev.severity === 'high'
                              ? 'critical'
                              : 'warning',
                          statusLabel: ev.blocked ? 'Blocked' : ev.severity,
                          summary: ev.description,
                          sourceTab: 'security',
                          sourceKind: dataSource.source,
                          sourceAgeMs: dataSource.ageMs,
                          metrics: [
                            { label: 'Source IP', value: ev.sourceIp },
                            { label: 'Severity', value: ev.severity.toUpperCase() },
                          ],
                          payload: { sourceIp: ev.sourceIp },
                        })
                      }
                      className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className="px-4 py-3.5 text-slate-400 font-mono text-[11px] whitespace-nowrap">
                        {ev.timestamp}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            ev.severity === 'critical'
                              ? 'bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-800'
                              : ev.severity === 'high'
                                ? 'bg-amber-100 dark:bg-amber-950/80 text-amber-700 dark:text-amber-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {ev.severity}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-slate-700 dark:text-slate-300 text-[11px]">
                        {ev.category}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-mono text-[11px] text-slate-900 dark:text-white font-semibold">
                          {ev.sourceIp}
                        </div>
                        <div className="text-[10px] text-slate-400">{ev.customerEmail}</div>
                      </td>
                      <td className="px-4 py-3.5 max-w-sm truncate text-slate-600 dark:text-slate-400">
                        {ev.description}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        {ev.blocked ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900">
                            BLOCKED
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                            AUDITED
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Global IP Blacklist Manager */}
      <div className="space-y-4">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Ban className="w-4 h-4 text-slate-500" />
          Active IP Blacklist & Access Firewall
        </h2>

        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60 overflow-hidden shadow-xs">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100/70 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
                <th className="px-4 py-3">Blocked IP Address</th>
                <th className="px-4 py-3">Block Reason</th>
                <th className="px-4 py-3">Date Applied</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {blockedIps.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                    No blocked IPs in firewall list.
                  </td>
                </tr>
              ) : (
                blockedIps.map((b) => (
                  <tr
                    key={b.ip}
                    className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-4 py-3.5 font-mono font-bold text-rose-600 dark:text-rose-400">
                      {b.ip}
                    </td>
                    <td className="px-4 py-3.5 text-slate-700 dark:text-slate-300">{b.reason}</td>
                    <td className="px-4 py-3.5 text-slate-400">{b.date}</td>
                    <td className="px-4 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          guardAdminAction({
                            title: `IP আনব্লক: ${b.ip}`,
                            description: 'এই IP আবার সিস্টেমে ঢুকতে পারবে।',
                            impactSummary: `ip=${b.ip}\nreason=${b.reason}`,
                            riskLevel: 'medium',
                            run: () => onRemoveBlockedIp(b.ip),
                          })
                        }
                        className="p-1 rounded text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                        title="Unblock IP"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <CrawlDomainPolicyCard />

      {/* --- ADD BLOCKED IP MODAL --- */}
      {isBlockModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Ban className="w-4 h-4 text-rose-600" />
                Add Malicious IP to Blacklist
              </h3>
              <button
                type="button"
                onClick={() => setIsBlockModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleBlockIp} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  IPv4 / IPv6 Address or CIDR
                </label>
                <input
                  type="text"
                  required
                  value={newIp}
                  onChange={(e) => setNewIp(e.target.value)}
                  placeholder="e.g. 198.51.100.44 or 45.154.0.0/16"
                  className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:ring-1 focus:ring-rose-500 focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Justification / Incident Tag
                </label>
                <input
                  type="text"
                  required
                  value={newReason}
                  onChange={(e) => setNewReason(e.target.value)}
                  placeholder="e.g. Repeated automated prompt injection bursts"
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:ring-1 focus:ring-rose-500 focus:outline-hidden"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsBlockModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {t.cancelBtn}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-xs cursor-pointer"
                >
                  Confirm IP Block
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
