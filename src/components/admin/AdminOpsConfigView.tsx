import React, { useCallback, useEffect, useState } from 'react';
import { GitBranch, Globe, KeyRound, Loader2, RefreshCw, Save, Sliders } from 'lucide-react';
import { useI18n } from '../../utils/i18n';
import { adminWriteErrorMessage, guardAdminAction } from '../../utils/adminGuard';
import { toast } from '../../stores/useToastStore';
import { DataSourceBadge } from '../common/DataSourceBadge';
import { useLastLoadDataSource } from '../../hooks/useDataSource';
import {
  adminOpsConfigService,
  type OpsConfigSnapshot,
  type OpsSection,
} from '../../services/adminOpsConfigService';

/**
 * বাংলা মন্তব্য: Admin → Ops Config (Phase 3 SSOT) — প্রাইভেট গেটওয়ের চারটি read endpoint
 * (operational configs, API key vault, web-learning policy, AI routing) ও একটি write endpoint।
 * মান বদলানো Safety Gate (dry-run + কারণ) পেরিয়ে যায়, আর সৎভাবে জানানো হয় যে override শুধু
 * চলমান গেটওয়ে প্রসেসে থাকে — রিস্টার্টে ফিরে যায়, অন্য ইনস্ট্যান্সে ছড়ায় না।
 */

type T = ReturnType<typeof useI18n>['t'];

const cardClass = 'p-4 rounded-2xl border theme-admin-card space-y-3';

const SectionShell: React.FC<{
  icon: React.ReactNode;
  title: string;
  section: OpsSection<unknown> | undefined;
  fallback: string;
  testId: string;
  children: React.ReactNode;
}> = ({ icon, title, section, fallback, testId, children }) => (
  <section className={cardClass} data-testid={testId}>
    <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2">
      {icon}
      {title}
    </h3>
    {section && !section.ok ? (
      <p role="alert" className="text-xs text-rose-500">
        {adminWriteErrorMessage(section.error, fallback)}
      </p>
    ) : (
      children
    )}
  </section>
);

const ConfigRow: React.FC<{
  category: string;
  name: string;
  value: number;
  t: T;
  onSaved: () => Promise<void>;
}> = ({ category, name, value, t, onSaved }) => {
  const [draft, setDraft] = useState(String(value));
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(String(value)), [value]);
  const next = Number(draft);
  const valid = draft.trim() !== '' && Number.isFinite(next) && next >= 0;
  const changed = valid && next !== value;

  const save = async () => {
    setBusy(true);
    try {
      const applied = await adminOpsConfigService.setConfig(category, name, next);
      toast.success(t.ocSaved, `${category}.${name} = ${applied}`);
      await onSaved();
    } catch (err) {
      toast.error(t.ocTitle, adminWriteErrorMessage(err, t.ocSaveError));
    } finally {
      setBusy(false);
    }
  };

  const submit = () =>
    guardAdminAction({
      title: t.ocConfirmTitle,
      description: `${category}.${name}: ${value} → ${next}. ${t.ocRuntimeNote}`,
      impactSummary: `ops-config ${category}.${name} ${value}→${next}`,
      riskLevel: 'medium',
      run: save,
    });

  return (
    <li className="flex items-center justify-between gap-2 text-xs">
      <span className="font-mono text-slate-600 dark:text-slate-300 truncate">{name}</span>
      <span className="flex items-center gap-1.5">
        <input
          type="number"
          min={0}
          aria-label={`${category}.${name}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="w-24 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-right font-mono"
        />
        <button
          type="button"
          disabled={busy || !changed}
          onClick={submit}
          data-testid={`ops-config-save-${category}-${name}`}
          title={t.ocSave}
          aria-label={`${t.ocSave} ${category}.${name}`}
          className="p-1.5 rounded-lg theme-btn-primary cursor-pointer disabled:opacity-40"
        >
          {busy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Save className="w-3.5 h-3.5" />
          )}
        </button>
      </span>
    </li>
  );
};

export const AdminOpsConfigView: React.FC = () => {
  const { t } = useI18n();
  const [snap, setSnap] = useState<OpsConfigSnapshot | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const allFailed =
    snap !== null && !snap.configs.ok && !snap.vault.ok && !snap.webPolicy.ok && !snap.routing.ok;
  const { dataSource, markLoaded } = useLastLoadDataSource({
    hasData: snap !== null && !allFailed,
    error: allFailed ? t.ocLoadError : null,
  });

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const next = await adminOpsConfigService.getSnapshot();
      setSnap(next);
      if (next.configs.ok || next.vault.ok || next.webPolicy.ok || next.routing.ok) markLoaded();
    } finally {
      setRefreshing(false);
    }
  }, [markLoaded]);

  useEffect(() => {
    void load();
  }, [load]);

  const vaultEntries = snap?.vault.ok ? Object.entries(snap.vault.data) : [];
  const vaultPresent = vaultEntries.filter(([, v]) => v.status === 'present').length;

  return (
    <div className="flex-1 overflow-y-auto w-full space-y-4" data-testid="admin-ops-config-view">
      <header className="flex items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Sliders className="w-4 h-4 text-emerald-500" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">{t.ocTitle}</h2>
            <DataSourceBadge
              source={dataSource.source}
              reason={dataSource.reason}
              ageMs={dataSource.ageMs}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t.ocSubtitle}</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="px-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {t.ocRefresh}
        </button>
      </header>

      {!snap && <Loader2 className="w-5 h-5 animate-spin text-slate-400" />}

      {snap && (
        <>
          <SectionShell
            icon={<Sliders className="w-4 h-4 text-sky-500" />}
            title={t.ocConfigs}
            section={snap.configs}
            fallback={t.ocLoadError}
            testId="ops-config-configs"
          >
            <p className="text-[11px] text-amber-600 dark:text-amber-400">{t.ocRuntimeNote}</p>
            {snap.configs.ok && Object.keys(snap.configs.data).length === 0 ? (
              <p className="text-xs text-slate-500">{t.ocEmpty}</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {snap.configs.ok &&
                  Object.entries(snap.configs.data).map(([category, entries]) => (
                    <div key={category} className="p-3 rounded-xl border theme-admin-subtle">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
                        {category}
                      </div>
                      <ul className="space-y-1.5">
                        {Object.entries(entries).map(([name, value]) => (
                          <ConfigRow
                            key={name}
                            category={category}
                            name={name}
                            value={value}
                            t={t}
                            onSaved={load}
                          />
                        ))}
                      </ul>
                    </div>
                  ))}
              </div>
            )}
          </SectionShell>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <SectionShell
              icon={<KeyRound className="w-4 h-4 text-amber-500" />}
              title={`${t.ocVault} (${vaultPresent}/${vaultEntries.length})`}
              section={snap.vault}
              fallback={t.ocLoadError}
              testId="ops-config-vault"
            >
              <ul className="space-y-1 text-xs">
                {vaultEntries.map(([slot, v]) => (
                  <li key={slot} className="flex items-center justify-between gap-2">
                    <span className="font-mono text-slate-600 dark:text-slate-300">{slot}</span>
                    <span
                      className={
                        v.status === 'present'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-500'
                      }
                    >
                      {v.status === 'present' ? t.ocPresent : t.ocMissing}
                      <span className="text-slate-400"> · {v.source}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </SectionShell>

            <SectionShell
              icon={<Globe className="w-4 h-4 text-indigo-500" />}
              title={t.ocWebPolicy}
              section={snap.webPolicy}
              fallback={t.ocLoadError}
              testId="ops-config-web-policy"
            >
              {snap.webPolicy.ok && (
                <div className="text-xs space-y-2">
                  <p className="text-slate-500">
                    {snap.webPolicy.data.strict ? t.ocStrict : t.ocStandard}
                  </p>
                  <p>
                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                      {t.ocAllow} ({snap.webPolicy.data.allow.length}):
                    </span>{' '}
                    <span className="font-mono">{snap.webPolicy.data.allow.join(', ') || '—'}</span>
                  </p>
                  <p>
                    <span className="text-rose-500 font-medium">
                      {t.ocBlock} ({snap.webPolicy.data.block.length}):
                    </span>{' '}
                    <span className="font-mono">{snap.webPolicy.data.block.join(', ') || '—'}</span>
                  </p>
                </div>
              )}
            </SectionShell>
          </div>

          <SectionShell
            icon={<GitBranch className="w-4 h-4 text-purple-500" />}
            title={`${t.ocRouting} (${snap.routing.ok ? snap.routing.data.length : 0})`}
            section={snap.routing}
            fallback={t.ocLoadError}
            testId="ops-config-routing"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-1.5 pr-3">{t.ocTask}</th>
                    <th className="py-1.5 pr-3">{t.ocProvider}</th>
                    <th className="py-1.5 pr-3">{t.ocModel}</th>
                    <th className="py-1.5">{t.ocFallback}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60 font-mono">
                  {snap.routing.ok &&
                    snap.routing.data.map((r) => (
                      <tr key={r.task}>
                        <td className="py-1.5 pr-3">{r.task}</td>
                        <td className="py-1.5 pr-3 text-sky-600 dark:text-sky-300">{r.provider}</td>
                        <td className="py-1.5 pr-3 text-emerald-600 dark:text-emerald-300">
                          {r.model}
                        </td>
                        <td className="py-1.5 text-slate-500">{r.fallback.join(' → ') || '—'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </SectionShell>
        </>
      )}
    </div>
  );
};

export default AdminOpsConfigView;
