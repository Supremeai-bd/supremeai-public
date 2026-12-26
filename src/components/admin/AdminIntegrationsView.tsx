import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useI18n } from '../../utils/i18n';
import { adminWriteErrorMessage, guardAdminAction } from '../../utils/adminGuard';
import { toast } from '../../stores/useToastStore';
import { SegmentedControl } from '../ui/SegmentedControl';
import { SettingSwitch } from '../ui/SettingSwitch';
import { adminIntegrationService } from '../../services/adminIntegrationService';
import { DataSourceBadge } from '../common/DataSourceBadge';
import { useLastLoadDataSource } from '../../hooks/useDataSource';
import type {
  IntegrationAccount,
  IntegrationAccountStatus,
  IntegrationAdapterManifest,
  IntegrationPermissionTier,
  IntegrationRegistryState,
  IntegrationSearchResult,
} from '../../contracts/integrationRegistryDtos';

/**
 * বাংলা মন্তব্য: Admin → Integrations & Accounts (Universal Account Registry, Phase 1)।
 * প্ল্যাটফর্মের তালিকা সার্ভারের adapter manifest থেকে আসে — নতুন প্ল্যাটফর্মে এখানে কোড বদলাতে হয় না।
 * প্রতি প্ল্যাটফর্মে একাধিক অ্যাকাউন্ট, অ্যাকাউন্ট-ভিত্তিক permission tier, টোকেনের মেয়াদ/revoke
 * অবস্থা, সার্ভারের permission matrix (কোন অ্যাকাউন্ট দিয়ে কোন কাজ চলবে) এবং সব অ্যাকাউন্টে এক সার্চ।
 * মুছে ফেলা ও destructive অনুমতি দেওয়া Safety Gate (dry-run + কারণ + step-up) পেরিয়ে যায়।
 */

const inputClass =
  'w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm';

const STATUS_CLASS: Record<IntegrationAccountStatus, string> = {
  active: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
  expiring: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30',
  expired: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30',
  revoked: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30',
  error: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30',
  untested: 'bg-slate-500/10 text-slate-500 border-slate-500/30',
};

const TIER_CLASS: Record<IntegrationPermissionTier, string> = {
  read: 'text-sky-600 dark:text-sky-400',
  write: 'text-amber-600 dark:text-amber-400',
  destructive: 'text-rose-600 dark:text-rose-400',
};

function useLabels() {
  const { t } = useI18n();
  return useMemo(
    () => ({
      t,
      status: {
        active: t.irStActive,
        expiring: t.irStExpiring,
        expired: t.irStExpired,
        revoked: t.irStRevoked,
        error: t.irStError,
        untested: t.irStUntested,
      } satisfies Record<IntegrationAccountStatus, string>,
      tiers: [
        { value: 'read' as const, label: t.irTierRead },
        { value: 'write' as const, label: t.irTierWrite },
        { value: 'destructive' as const, label: t.irTierDestructive },
      ],
    }),
    [t]
  );
}

type Labels = ReturnType<typeof useLabels>;

const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : '');

const AccountRow: React.FC<{
  account: IntegrationAccount;
  labels: Labels;
  onChanged: () => Promise<void>;
}> = ({ account, labels, onChanged }) => {
  const { t, status, tiers } = labels;
  const [busy, setBusy] = useState(false);
  const isVault = account.source === 'vault';

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      await onChanged();
    } catch (err) {
      toast.error(t.irTitle, adminWriteErrorMessage(err, t.irSaveError));
    } finally {
      setBusy(false);
    }
  };

  const changeTier = (tier: IntegrationPermissionTier) => {
    const apply = () =>
      run(() => adminIntegrationService.updateAccount(account.id, { permissionTier: tier }));
    if (tier !== 'destructive') return void apply();
    guardAdminAction({
      title: t.irDestructiveTitle,
      description: `${account.label} — ${t.irDestructiveBody}`,
      impactSummary: `account=${account.platform}:${account.label} tier=destructive`,
      riskLevel: 'high',
      run: apply,
    });
  };

  const remove = () =>
    guardAdminAction({
      title: t.irRemoveTitle,
      description: `${account.label} — ${t.irRemoveBody}`,
      impactSummary: `account=${account.platform}:${account.label}`,
      riskLevel: 'medium',
      run: () => run(() => adminIntegrationService.removeAccount(account.id)),
    });

  return (
    <li
      data-testid={`integration-account-${account.id}`}
      className="p-3 rounded-xl border theme-admin-subtle space-y-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
            {account.label}
            {account.identity && (
              <span className="ml-1.5 font-normal text-slate-500">· {account.identity}</span>
            )}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {account.detail}
            {account.secretHint && <span className="ml-1 font-mono">{account.secretHint}</span>}
            {account.expiresAt && (
              <span className="ml-1">
                · {t.irExpires} {formatDate(account.expiresAt)}
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            data-testid={`integration-status-${account.id}`}
            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${STATUS_CLASS[account.status]}`}
          >
            {status[account.status]}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => adminIntegrationService.verifyAccount(account.id))}
            aria-label={`${t.irVerify} ${account.label}`}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
          </button>
          {isVault && (
            <button
              type="button"
              disabled={busy}
              onClick={remove}
              aria-label={`${t.irRemove} ${account.label}`}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-500 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {isVault ? (
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            label={t.irTier}
            value={account.permissionTier}
            options={tiers}
            onChange={changeTier}
            size="sm"
            testId={`integration-tier-${account.id}`}
          />
          <SettingSwitch
            label={t.irEnabled}
            checked={account.enabled}
            disabled={busy}
            onChange={(enabled) =>
              void run(() => adminIntegrationService.updateAccount(account.id, { enabled }))
            }
          />
        </div>
      ) : (
        <p className="text-[11px] text-slate-500">
          <span className={`font-semibold ${TIER_CLASS[account.permissionTier]}`}>
            {tiers.find((o) => o.value === account.permissionTier)?.label}
          </span>{' '}
          · {t.irEnvManaged}
        </p>
      )}

      <ul className="flex flex-wrap gap-1.5" aria-label={t.irCapabilities}>
        {account.capabilities.map((cap) => (
          <li
            key={cap.id}
            title={cap.reason}
            data-testid={`integration-cap-${account.id}-${cap.id}`}
            data-allowed={cap.allowed}
            className={`text-[10px] px-1.5 py-0.5 rounded border ${
              cap.allowed
                ? 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-300 dark:border-slate-700 text-slate-400 line-through'
            }`}
          >
            {cap.label}
            {cap.allowed && cap.requiresStepUp && (
              <span className="ml-1 text-rose-500">({t.irStepUp})</span>
            )}
          </li>
        ))}
      </ul>
    </li>
  );
};

const AddAccountForm: React.FC<{
  adapter: IntegrationAdapterManifest;
  labels: Labels;
  onDone: () => Promise<void>;
  onCancel: () => void;
}> = ({ adapter, labels, onDone, onCancel }) => {
  const { t, tiers } = labels;
  const [label, setLabel] = useState('');
  const [token, setToken] = useState('');
  const [tier, setTier] = useState<IntegrationPermissionTier>('read');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await adminIntegrationService.addAccount({
        platform: adapter.platform,
        label: label.trim(),
        token: token.trim(),
        permissionTier: tier,
      });
      toast.success(t.irSaved, `${adapter.name} — ${label.trim()}`);
      await onDone();
    } catch (err) {
      toast.error(t.irTitle, adminWriteErrorMessage(err, t.irSaveError));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (tier !== 'destructive') return void save();
    guardAdminAction({
      title: t.irDestructiveTitle,
      description: `${adapter.name} — ${t.irDestructiveBody}`,
      impactSummary: `new account=${adapter.platform}:${label.trim()} tier=destructive`,
      riskLevel: 'high',
      run: save,
    });
  };

  return (
    <form
      onSubmit={submit}
      data-testid={`integration-add-form-${adapter.platform}`}
      className="p-3 rounded-xl border border-dashed border-cyan-500/40 space-y-2"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        <label className="text-[11px] text-slate-500 space-y-1">
          <span>{t.irLabel}</span>
          <input
            className={inputClass}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={60}
            required
          />
        </label>
        <label className="text-[11px] text-slate-500 space-y-1">
          <span>{t.irToken}</span>
          <input
            className={inputClass}
            type="password"
            autoComplete="off"
            value={token}
            placeholder={adapter.tokenHint}
            onChange={(e) => setToken(e.target.value)}
            required
          />
        </label>
      </div>
      <SegmentedControl
        label={t.irTier}
        value={tier}
        options={tiers}
        onChange={setTier}
        size="sm"
        testId={`integration-add-tier-${adapter.platform}`}
      />
      <div className="flex gap-2 justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="px-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700 cursor-pointer"
        >
          {t.irCancel}
        </button>
        <button
          type="submit"
          disabled={busy || !label.trim() || !token.trim()}
          className="px-3 py-1.5 rounded-lg text-xs theme-btn-primary cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
        >
          {busy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <KeyRound className="w-3.5 h-3.5" />
          )}
          {t.irSave}
        </button>
      </div>
    </form>
  );
};

const SearchPanel: React.FC<{ adapters: IntegrationAdapterManifest[]; labels: Labels }> = ({
  adapters,
  labels,
}) => {
  const { t } = labels;
  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<IntegrationSearchResult | null>(null);
  const nameOf = (id: string) => adapters.find((a) => a.platform === id)?.name ?? id;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim().length < 2) return;
    setBusy(true);
    try {
      setResult(await adminIntegrationService.search(query.trim(), platform || undefined));
    } catch (err) {
      toast.error(t.irSearchFailed, adminWriteErrorMessage(err, t.irSearchFailed));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="p-4 rounded-2xl border theme-admin-card space-y-3"
      aria-label={t.irSearchBtn}
    >
      <form onSubmit={submit} className="flex flex-col md:flex-row gap-2" role="search">
        <input
          className={inputClass}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.irSearchPlaceholder}
          aria-label={t.irSearchPlaceholder}
          maxLength={100}
          data-testid="integration-search-input"
        />
        <select
          className={`${inputClass} md:w-44`}
          value={platform}
          onChange={(e) => setPlatform(e.target.value)}
          aria-label={t.irSearchAll}
        >
          <option value="">{t.irSearchAll}</option>
          {adapters.map((a) => (
            <option key={a.platform} value={a.platform}>
              {a.name}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={busy || query.trim().length < 2}
          className="px-4 py-2 rounded-lg text-sm theme-btn-primary cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          {busy ? t.irSearching : t.irSearchBtn}
        </button>
      </form>

      {result && (
        <div data-testid="integration-search-results" className="space-y-2" aria-live="polite">
          <p className="text-[11px] text-slate-500">
            {result.results.length} · {result.searchedAccounts.length} {t.irSearchSummary}
          </p>
          {result.results.length === 0 && <p className="text-xs text-slate-500">{t.irNoResults}</p>}
          <ul className="space-y-1.5">
            {result.results.map((hit, i) => (
              <li
                key={`${hit.accountId}-${hit.kind}-${hit.title}-${i}`}
                className="p-2.5 rounded-lg border theme-admin-subtle flex items-start justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {hit.title}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {nameOf(hit.platform)} · {hit.accountLabel} · {hit.kind} · {hit.detail}
                  </p>
                </div>
                {hit.url && (
                  <a
                    href={hit.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={hit.title}
                    className="shrink-0 text-cyan-600 dark:text-cyan-400"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </li>
            ))}
          </ul>
          {result.errors.map((e) => (
            <p key={e.accountId} className="text-[11px] text-rose-500">
              {e.accountId}: {e.error}
            </p>
          ))}
        </div>
      )}
    </section>
  );
};

export const AdminIntegrationsView: React.FC = () => {
  const labels = useLabels();
  const { t } = labels;
  const [state, setState] = useState<IntegrationRegistryState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [addingFor, setAddingFor] = useState<string | null>(null);
  const { dataSource, markLoaded } = useLastLoadDataSource({
    hasData: state !== null,
    error: loadError,
  });

  const load = useCallback(
    async (refresh = false) => {
      setRefreshing(true);
      try {
        setState(await adminIntegrationService.getState(refresh));
        setLoadError(null);
        markLoaded();
      } catch (err) {
        setLoadError(adminWriteErrorMessage(err, t.irLoadError));
      } finally {
        setRefreshing(false);
      }
    },
    [t, markLoaded]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const storageReady = state?.storage === 'supabase-vault';

  return (
    <div className="flex-1 overflow-y-auto w-full space-y-4" data-testid="admin-integrations-view">
      <header className="flex items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">{t.irTitle}</h2>
            <DataSourceBadge
              source={dataSource.source}
              reason={dataSource.reason}
              ageMs={dataSource.ageMs}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">{t.irSubtitle}</p>
        </div>
        <button
          type="button"
          onClick={() => void load(true)}
          className="px-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700 flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {t.irRefresh}
        </button>
      </header>

      {loadError && (
        <p role="alert" className="text-xs text-rose-500">
          {loadError}
        </p>
      )}
      {state && !storageReady && (
        <p
          data-testid="integration-storage-warning"
          className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1.5"
        >
          <ShieldAlert className="w-4 h-4" />
          {t.irStorageUnavailable}
          {state.storageError ? ` (${state.storageError})` : ''}
        </p>
      )}

      {state && <SearchPanel adapters={state.adapters} labels={labels} />}

      {!state && !loadError && <Loader2 className="w-5 h-5 animate-spin text-slate-400" />}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {state?.adapters.map((adapter) => {
          const accounts = state.accounts.filter((a) => a.platform === adapter.platform);
          const healthy = accounts.filter((a) => a.status === 'active').length;
          return (
            <section
              key={adapter.platform}
              data-testid={`integration-platform-${adapter.platform}`}
              className="p-4 rounded-2xl border theme-admin-card space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    {healthy > 0 && <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
                    {adapter.name}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {adapter.description} · {accounts.length} {t.irAccounts}
                  </p>
                </div>
                {storageReady && addingFor !== adapter.platform && (
                  <button
                    type="button"
                    onClick={() => setAddingFor(adapter.platform)}
                    className="px-2.5 py-1 rounded-lg text-xs border border-cyan-500/40 text-cyan-600 dark:text-cyan-400 flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {t.irAddAccount}
                  </button>
                )}
              </div>
              {addingFor === adapter.platform && (
                <AddAccountForm
                  adapter={adapter}
                  labels={labels}
                  onCancel={() => setAddingFor(null)}
                  onDone={async () => {
                    setAddingFor(null);
                    await load();
                  }}
                />
              )}
              {accounts.length === 0 ? (
                <p className="text-xs text-slate-500">{t.irNoAccounts}</p>
              ) : (
                <ul className="space-y-2">
                  {accounts.map((account) => (
                    <AccountRow
                      key={account.id}
                      account={account}
                      labels={labels}
                      onChanged={load}
                    />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
};

export default AdminIntegrationsView;
