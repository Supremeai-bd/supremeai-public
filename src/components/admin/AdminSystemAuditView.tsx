import React, { useEffect, useState, } from 'react';
import {
  FileCheck2,
  GitBranch,
  GitCommit,
  ExternalLink,
  Search,
  Download,
} from 'lucide-react';
import { SystemAuditRecord } from '../../types';
import { buildAuditCsvContent, buildAuditCsvFilename } from '../../utils/auditCsv';
import { toast } from '../../stores/useToastStore';
import { useI18n } from '../../utils/i18n';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { adminService } from '../../services/adminService';
import { resolveApiUrl } from '../../config/env';
import { EXTERNAL_URLS } from '../../config/externalUrls';

import { DataSourceBadge } from '../common/DataSourceBadge';
import { useAdminCollectionSource } from '../../hooks/useAdminCollectionSource';
import { ADMIN_SUBVIEW_EVENT, consumeAdminSubView } from '../../config/adminSections';
import { logger } from '../../utils/logger';

interface AdminSystemAuditViewProps {
  auditRecords: SystemAuditRecord[];
}

// বাংলা মন্তব্য: Federation ও Tower Audit সাব-ট্যাব স্ট্যাটিক ডেমো ছিল — সরানো হয়েছে; এখানে শুধু live audit trail।
type AuditSubTab = 'trail';

function isAuditSubTab(value: string | null): value is AuditSubTab {
  return value === 'trail';
}

export const AdminSystemAuditView: React.FC<AdminSystemAuditViewProps> = ({ auditRecords }) => {
  const { t } = useI18n();

  // বাংলা মন্তব্য: অডিট ট্রেল লাইভ সার্ভার থেকে এসেছে কি না — ব্যাজ সত্য বলে।
  const dataSource = useAdminCollectionSource(
    'audit',
    'অডিট রেকর্ড এখনো লাইভ সিঙ্ক হয়নি — localStorage ক্যাশ দেখানো হচ্ছে।'
  );
  const [activeTab, setActiveTab] = useState<AuditSubTab>(() => {
    const requested = consumeAdminSubView('system-audit');
    return isAuditSubTab(requested) ? requested : 'trail';
  });

  useEffect(() => {
    const onSubView = (e: Event) => {
      const detail = (e as CustomEvent<{ tabId: string; subViewId: string }>).detail;
      if (detail?.tabId === 'system-audit' && isAuditSubTab(detail.subViewId)) {
        consumeAdminSubView('system-audit');
        setActiveTab(detail.subViewId);
      }
    };
    window.addEventListener(ADMIN_SUBVIEW_EVENT, onSubView);
    return () => window.removeEventListener(ADMIN_SUBVIEW_EVENT, onSubView);
  }, []);
  const [searchTerm, setSearchTerm] = useState('');
  const latestGithubCommit = useControlCenterStore((s) => s.latestGithubCommit);
  const loadOverview = useControlCenterStore((s) => s.loadOverview);
  const [backendCiStatus, setBackendCiStatus] = useState<string>('Checking...');
  const [frontendCiStatus, setFrontendCiStatus] = useState<string>('Checking...');
  const [healthStatus, setHealthStatus] = useState<{ ok: boolean; label: string }>({
    ok: true,
    label: 'Probing /api/health...',
  });

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const loadAuditProbes = async () => {
      void loadOverview().catch((err: unknown) => {
        logger.debug('AdminSystemAuditView: loadOverview failed', err);
      });

      try {
        const healthRes = await fetch(resolveApiUrl('/api/health'), {
          signal: controller.signal,
        });
        if (!healthRes.ok) throw new Error(`HTTP ${healthRes.status}`);
        const data = (await healthRes.json().catch(() => ({}))) as { status?: string };
        if (active) {
          setHealthStatus({
            ok: true,
            label: `200 OK (${data?.status || 'healthy'})`,
          });
        }
      } catch (err: unknown) {
        if (active && !controller.signal.aborted) {
          logger.debug('AdminSystemAuditView: /api/health probe failed', err);
          setHealthStatus({ ok: false, label: 'Health endpoint unreachable' });
        }
      }

      const resolveRepoStatus = async (
        repo: string,
        setter: React.Dispatch<React.SetStateAction<string>>
      ) => {
        try {
          const res = await adminService.fetchGitHubRuns(repo);
          if (!active) return;
          const latest = res?.runs?.[0];
          if (latest) {
            setter(latest.conclusion || latest.status || 'Active');
          } else {
            setter(res?.tokenConfigured ? 'No recent runs' : 'Token unconfigured');
          }
        } catch (err: unknown) {
          if (active) {
            logger.debug(`AdminSystemAuditView: GitHub runs probe failed for ${repo}`, err);
            setter('Unavailable');
          }
        }
      };

      await Promise.all([
        resolveRepoStatus('Supremeai-bd/supremeai', setBackendCiStatus),
        resolveRepoStatus('Supremeai-bd/supremeai-public', setFrontendCiStatus),
      ]);
    };

    void loadAuditProbes();

    return () => {
      active = false;
      controller.abort();
    };
  }, [loadOverview]);

  const filteredRecords = auditRecords.filter((rec) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      rec.actor.toLowerCase().includes(q) ||
      rec.action.toLowerCase().includes(q) ||
      rec.resource.toLowerCase().includes(q) ||
      rec.details.toLowerCase().includes(q) ||
      rec.ipAddress.toLowerCase().includes(q)
    );
  });

  const handleExportCsv = () => {
    if (filteredRecords.length === 0) return;
    const csvContent = buildAuditCsvContent(filteredRecords);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const filename = buildAuditCsvFilename(new Date(), searchTerm.trim().length > 0);

    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    toast.success(
      t.auditExportedTitle,
      `${filteredRecords.length} record${filteredRecords.length === 1 ? '' : 's'} saved to ${filename}`
    );
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 max-w-6xl mx-auto space-y-8 text-slate-800 dark:text-slate-200">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {t.systemAuditTitle}
            </h1>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900">
              {t.immutableAuditBadge}
            </span>
            <DataSourceBadge
              source={dataSource.source}
              reason={dataSource.reason}
              ageMs={dataSource.ageMs}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Track administrative actions and verify GitHub release parity.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <a
            href={EXTERNAL_URLS.githubOrgBase}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-xs hover:bg-slate-800 dark:hover:bg-slate-100 transition-colors"
          >
            <span>GitHub Organization</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* GitHub Release & CI Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Supremeai Repo */}
        <div className="p-5 rounded-2xl bg-white/70 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-slate-800 text-blue-600 dark:text-blue-400">
                <GitBranch className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                  Supremeai-bd / supremeai
                </h3>
                <p className="text-[11px] text-slate-400">{t.coreEngineSubtitle}</p>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 capitalize">
              {backendCiStatus}
            </span>
          </div>

          <div className="p-3 bg-slate-50 dark:bg-slate-950/50 rounded-xl border border-slate-100 dark:border-slate-800 text-xs space-y-1 font-mono text-[11px]">
            <div className="flex justify-between gap-2">
              <span className="text-slate-400 shrink-0">Latest Commit:</span>
              <span className="text-slate-800 dark:text-slate-200 truncate">
                {latestGithubCommit
                  ? `#${latestGithubCommit.sha}: ${latestGithubCommit.message}`
                  : 'Syncing repository head...'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400 shrink-0">Repository:</span>
              <a
                href={EXTERNAL_URLS.githubBackendRepo}
                target="_blank"
                rel="noreferrer"
                className="text-blue-600 dark:text-blue-400 hover:underline truncate"
              >
                Supremeai-bd/supremeai
              </a>
            </div>
          </div>
        </div>

        {/* Supremeai-frontend Repo */}
        <div className="p-5 rounded-2xl bg-white/70 dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-3">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 rounded-xl bg-purple-50 dark:bg-slate-800 text-purple-600 dark:text-purple-400">
                <GitCommit className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                  Supremeai-bd / supremeai-public
                </h3>
                <p className="text-[11px] text-slate-400">{t.studioFrontendSubtitle}</p>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 capitalize">
              {frontendCiStatus}
            </span>
          </div>

          <div className="p-3 bg-slate-50 dark:bg-slate-950/50 rounded-xl border border-slate-100 dark:border-slate-800 text-xs space-y-1 font-mono text-[11px]">
            <div className="flex justify-between gap-2">
              <span className="text-slate-400 shrink-0">Repository:</span>
              <a
                href={EXTERNAL_URLS.githubFrontendRepo}
                target="_blank"
                rel="noreferrer"
                className="text-blue-600 dark:text-blue-400 hover:underline truncate"
              >
                Supremeai-bd/supremeai-public
              </a>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400 shrink-0">Live Health:</span>
              <span
                className={
                  healthStatus.ok ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold'
                }
              >
                {healthStatus.label}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Admin Audit Trail (live) */}
      {activeTab === 'trail' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-blue-600" />
              Administrative Action Audit Trail
            </h2>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 sm:flex-initial sm:w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search audit trail..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
                />
              </div>

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={filteredRecords.length === 0}
                title={
                  filteredRecords.length === 0
                    ? t.auditEmptyMsg
                    : `${t.exportCsvBtn} (${filteredRecords.length})`
                }
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer shadow-xs disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t.exportCsvBtn}</span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/70 dark:bg-slate-800/60 border-b border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 font-semibold">
                    <th className="px-4 py-3">Timestamp</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Target Resource</th>
                    <th className="px-4 py-3">Event Details</th>
                    <th className="px-4 py-3">IP Origin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {filteredRecords.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                      >
                        {t.auditEmptyMsg}
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((rec) => (
                      <tr
                        key={rec.id}
                        className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="px-4 py-3.5 text-slate-400 font-mono text-[11px] whitespace-nowrap">
                          {rec.timestamp}
                        </td>
                        <td className="px-4 py-3.5 font-semibold text-slate-800 dark:text-slate-200">
                          {rec.actor}
                        </td>
                        <td className="px-4 py-3.5">
                          <span className="px-2 py-0.5 rounded-md font-mono text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            {rec.action}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 font-medium text-slate-900 dark:text-white">
                          {rec.resource}
                        </td>
                        <td className="px-4 py-3.5 max-w-sm truncate text-slate-600 dark:text-slate-400">
                          {rec.details}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-[11px] text-slate-400">
                          {rec.ipAddress}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
