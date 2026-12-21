import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  ArrowUp,
  ArrowDown,
  ShieldCheck,
  Plus,
  Pencil,
  Trash2,
  KeyRound,
  Lock,
  Search,
  X,
  Eye,
  EyeOff,
  Gauge,
  FlaskConical,
  Send,
} from 'lucide-react';
import { ProviderKeyItem, InfisicalVaultKeyLatency } from '../../types';
import type { AdminVaultSummary } from '../../utils/adminHealthSummary';
import { INITIAL_PROVIDER_KEYS } from '../../data/adminExpansionData';
import { AI_PROVIDER_DEFINITIONS } from '../../constants/aiProviders';
import { adminService } from '../../services/adminService';
import { useAdminStore } from '../../stores/useAdminStore';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { useI18n } from '../../utils/i18n';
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
import { DataSourceBadge } from '../common/DataSourceBadge';
import { useDataSource } from '../../hooks/useDataSource';
import { mergeProbeRows } from '../../utils/mergeProbeRows';
import { ADMIN_SUBVIEW_EVENT, consumeAdminSubView } from '../../config/adminSections';
import {
  ADMIN_AXIS_TICK,
  ADMIN_AXIS_TICK_SM,
  ADMIN_GRID_STROKE,
  ADMIN_TOOLTIP_CURSOR,
  AdminChartTooltip,
} from './AdminChartTooltip';
import { CommunityPoolModerationPanel } from './governance/CommunityPoolModerationPanel';

type AdminSubTab = 'providers' | 'infisical' | 'community' | 'tester';

interface ProviderModalForm {
  provider: string;
  displayName: string;
  rawKey: string;
  rateLimitTpm: string;
  infisicalPath: string;
  infisicalEnv: 'prod' | 'staging' | 'dev';
  region: string;
  priority: number;
}

export const AdminProviderKeysView: React.FC = () => {
  const { t } = useI18n();
  const [activeSubTab, setActiveSubTab] = useState<AdminSubTab>(() => {
    const requested = consumeAdminSubView('provider-keys');
    if (requested === 'infisical' || requested === 'community' || requested === 'tester') {
      return requested;
    }
    return 'providers';
  });

  useEffect(() => {
    const onSubView = (e: Event) => {
      const detail = (e as CustomEvent<{ tabId?: string; subViewId?: string }>).detail;
      if (detail?.tabId === 'provider-keys') {
        if (
          detail.subViewId === 'infisical' ||
          detail.subViewId === 'providers' ||
          detail.subViewId === 'community' ||
          detail.subViewId === 'tester'
        ) {
          setActiveSubTab(detail.subViewId);
        }
        consumeAdminSubView('provider-keys');
      }
    };
    window.addEventListener(ADMIN_SUBVIEW_EVENT, onSubView);
    return () => window.removeEventListener(ADMIN_SUBVIEW_EVENT, onSubView);
  }, []);
  const [providers, setProviders] = useState<ProviderKeyItem[]>(() =>
    env.isMockEnabled ? INITIAL_PROVIDER_KEYS : []
  );
  const [vaultKeys, setVaultKeys] = useState<InfisicalVaultKeyLatency[]>([]);
  const [vaultMeta, setVaultMeta] = useState<{
    vaultEngine: string;
    mode: string;
    avgVaultLatencyMs: number;
    lastSyncedAt: string;
  }>({
    vaultEngine: 'Infisical Secrets Vault',
    mode: 'infisical-vault-mesh',
    avgVaultLatencyMs: 0,
    lastSyncedAt: '',
  });

  // বাংলা মন্তব্য: Infisical ভল্ট অ্যাডমিন সার্ভারের সাথে সংযুক্ত কিনা — না হলে কোন env লাগবে
  const [vaultLink, setVaultLink] = useState<AdminVaultSummary | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // বাংলা মন্তব্য: প্রোভাইডার লিস্টের লাইভ-সিঙ্ক সত্য — ব্যাজের জন্য।
  const [sourceMeta, setSourceMeta] = useState<{ at?: number; error?: string }>({});
  const providerSource = useDataSource({
    loaded: Boolean(sourceMeta.at),
    lastUpdatedMs: sourceMeta.at,
    error: sourceMeta.error ?? null,
    demoReason:
      'প্রোভাইডার/ভল্ট ডেটা এখনো লাইভ সিঙ্ক হয়নি — src/data/adminExpansionData সিড ডেটা দেখানো হচ্ছে।',
  });
  const [isSyncingVault, setIsSyncingVault] = useState(false);
  const [isProbingAll, setIsProbingAll] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // ── Key Tester sub-tab: সার্ভার-side key দিয়ে সত্যিকার chat message যাচাই ──
  const [testerProviderId, setTesterProviderId] = useState('');
  const [testerModel, setTesterModel] = useState('');
  const [testerMessage, setTesterMessage] = useState('Reply with the single word: pong.');
  const [isTestingKey, setIsTestingKey] = useState(false);
  const [testerResult, setTesterResult] = useState<{
    success: boolean;
    status: string;
    model?: string;
    latencyMs?: number;
    text?: string | null;
    error?: string | null;
    message?: string;
    envVar?: string | null;
  } | null>(null);

  const runKeyTest = useCallback(async () => {
    const target = providers.find((p) => p.id === testerProviderId) ?? providers[0];
    if (!target) return;
    setIsTestingKey(true);
    setTesterResult(null);
    try {
      const res = await adminService.testLlmKey({
        providerId: target.id,
        model: testerModel.trim() || undefined,
        message: testerMessage.trim() || undefined,
      });
      setTesterResult(res);
    } catch (err) {
      setTesterResult({
        success: false,
        status: 'request_failed',
        error: err instanceof Error ? err.message : 'Key test request failed.',
      });
    } finally {
      setIsTestingKey(false);
    }
  }, [providers, testerProviderId, testerModel, testerMessage]);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    success: boolean;
    message: string;
  } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [envFilter, setEnvFilter] = useState<'all' | 'prod' | 'staging' | 'dev'>('all');

  // Add / Edit Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<ProviderKeyItem | null>(null);
  const [showRawKey, setShowRawKey] = useState(false);
  const [isSubmittingModal, setIsSubmittingModal] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [formState, setFormState] = useState<ProviderModalForm>({
    provider: 'openai',
    displayName: '',
    rawKey: '',
    rateLimitTpm: '2,000,000 TPM',
    infisicalPath: '/ai-providers/OPENAI_API_KEY',
    infisicalEnv: 'prod',
    region: 'global-edge',
    priority: 1,
  });

  const fetchAuditRecords = useAdminStore((s) => s.fetchAuditRecords);

  const showBanner = useCallback((success: boolean, message: string) => {
    setFeedbackBanner({ success, message });
    setTimeout(() => {
      setFeedbackBanner((curr) => (curr?.message === message ? null : curr));
    }, 5000);
  }, []);

  const loadAllData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [provList, vaultRes] = await Promise.all([
        adminService.fetchProviders(),
        adminService.fetchInfisicalVaultKeys().catch(() => null),
      ]);
      setVaultLink(vaultRes?.vaultSummary ?? null);
      if (Array.isArray(provList)) {
        setProviders(provList);
      }
      if (vaultRes) {
        setVaultKeys(vaultRes.keys || []);
        setVaultMeta({
          vaultEngine: vaultRes.vaultEngine || 'Infisical Secrets Vault',
          mode: vaultRes.mode || 'infisical-vault-mesh',
          avgVaultLatencyMs: vaultRes.avgVaultLatencyMs || 0,
          lastSyncedAt: vaultRes.lastSyncedAt || new Date().toISOString(),
        });
      }
      setSourceMeta({ at: Date.now() });
    } catch (err) {
      // বাংলা মন্তব্য: ব্যর্থতা নীরবে গিলে ফেলা হত — এখন ব্যাজ DEGRADED দেখাবে।
      setSourceMeta({
        error: err instanceof Error ? err.message : 'Provider vault fetch failed.',
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  const handleTestConnection = async (id: string) => {
    setTestingId(id);
    try {
      const res = await adminService.probeProvider(id);
      if (res.providers && res.providers.length > 0) {
        setProviders(res.providers);
      }
      if (res.vaultKeys && res.vaultKeys.length > 0) {
        setVaultKeys(res.vaultKeys);
        const avg = Math.round(
          res.vaultKeys.reduce((sum, k) => sum + k.avgLatencyMs, 0) / res.vaultKeys.length
        );
        setVaultMeta((prev) => ({
          ...prev,
          avgVaultLatencyMs: avg,
          lastSyncedAt: new Date().toISOString(),
        }));
      } else {
        await loadAllData();
      }
      showBanner(res.success, res.message);
      void fetchAuditRecords();
    } catch (err: unknown) {
      showBanner(false, err instanceof Error ? err.message : 'Upstream provider probe failed.');
    } finally {
      setTestingId(null);
    }
  };

  const handleProbeAll = async () => {
    setIsProbingAll(true);
    try {
      // বাংলা মন্তব্য: এজ ব্যাচে প্রোব করে; nextCursor থাকলে পরের ব্যাচ চাই (সর্বোচ্চ ৫০ ব্যাচ)।
      // প্রতিটা ব্যাচ আলাদা isolate-এ যেতে পারে, তাই আগের ব্যাচের রায় মার্জ করে রাখা হয়।
      let res = await adminService.probeAllProviders(0);
      let mergedProviders: typeof res.providers | undefined = res.providers;
      let mergedVault: typeof res.vaultKeys | undefined = res.vaultKeys;
      for (let guard = 0; guard < 50 && typeof res.nextCursor === 'number'; guard += 1) {
        if (mergedProviders) setProviders(mergedProviders);
        if (mergedVault) setVaultKeys(mergedVault);
        showBanner(true, res.message);
        res = await adminService.probeAllProviders(res.nextCursor);
        mergedProviders = mergeProbeRows(mergedProviders, res.providers);
        mergedVault = mergeProbeRows(mergedVault, res.vaultKeys);
      }
      res = { ...res, providers: mergedProviders ?? [], vaultKeys: mergedVault ?? [] };
      if (res.providers) setProviders(res.providers);
      if (res.vaultKeys) applyVaultKeysSnapshot(res.vaultKeys);
      showBanner(res.success, res.message);
      void fetchAuditRecords();
    } catch (err: unknown) {
      showBanner(
        false,
        err instanceof Error ? err.message : 'Cluster-wide provider latency probe failed.'
      );
    } finally {
      setIsProbingAll(false);
    }
  };

  const applyVaultKeysSnapshot = (keys: typeof vaultKeys, syncedAt?: string) => {
    setVaultKeys(keys);
    const avg = keys.length
      ? Math.round(keys.reduce((sum, k) => sum + k.avgLatencyMs, 0) / keys.length)
      : 0;
    setVaultMeta((prev) => ({
      ...prev,
      avgVaultLatencyMs: avg,
      lastSyncedAt: syncedAt || new Date().toISOString(),
    }));
  };

  const handleSyncInfisical = async () => {
    setIsSyncingVault(true);
    try {
      const res = await adminService.syncInfisicalVault();
      if (res.keys) applyVaultKeysSnapshot(res.keys, res.syncedAt);
      showBanner(res.success, res.message);
      void fetchAuditRecords();
    } catch (err: unknown) {
      showBanner(
        false,
        err instanceof Error ? err.message : 'Infisical Vault synchronization failed.'
      );
    } finally {
      setIsSyncingVault(false);
    }
  };

  const handlePriorityChange = async (id: string, direction: 'up' | 'down') => {
    try {
      const updated = await adminService.updateProviderPriority(id, direction);
      if (updated && updated.length > 0) {
        setProviders(updated);
        void fetchAuditRecords();
      }
    } catch (error) {
      logger.debug('AdminProviderKeysView: suppressed non-fatal error', error);
    }
  };

  const handleDeleteProvider = async (id: string) => {
    try {
      const res = await adminService.deleteProviderKey(id);
      if (res.providers) setProviders(res.providers);
      setConfirmDeleteId(null);
      await loadAllData();
      showBanner(true, 'Provider key removed from failover chain and Infisical Vault.');
      void fetchAuditRecords();
    } catch (err: unknown) {
      showBanner(false, err instanceof Error ? err.message : 'Failed to remove provider key.');
    }
  };

  const openAddModal = () => {
    setEditingProvider(null);
    setModalError(null);
    setShowRawKey(false);
    setFormState({
      provider: 'openai',
      displayName: '',
      rawKey: '',
      rateLimitTpm: '2,000,000 TPM',
      infisicalPath: '/ai-providers/OPENAI_API_KEY',
      infisicalEnv: 'prod',
      region: 'global-edge',
      priority: providers.length + 1,
    });
    setIsModalOpen(true);
  };

  const openEditModal = (p: ProviderKeyItem) => {
    setEditingProvider(p);
    setModalError(null);
    setShowRawKey(false);
    setFormState({
      provider: p.provider || 'openai',
      displayName: p.displayName,
      rawKey: '',
      rateLimitTpm: p.rateLimitTpm || '2,000,000 TPM',
      infisicalPath:
        p.infisicalPath || `/ai-providers/${String(p.provider || '').toUpperCase()}_API_KEY`,
      infisicalEnv: p.infisicalEnv || 'prod',
      region: p.region || 'global-edge',
      priority: p.priority,
    });
    setIsModalOpen(true);
  };

  const handleProviderSelectInModal = (providerId: string) => {
    const def = AI_PROVIDER_DEFINITIONS.find((d) => d.id === providerId);
    setFormState((prev) => ({
      ...prev,
      provider: providerId,
      infisicalPath:
        def?.defaultPath || `/ai-providers/${String(providerId || '').toUpperCase()}_API_KEY`,
      displayName: editingProvider ? prev.displayName : prev.displayName || def?.label || '',
    }));
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    if (!formState.displayName.trim()) {
      setModalError('Provider display name is required.');
      return;
    }
    if (!editingProvider && formState.rawKey.trim().length < 6) {
      setModalError('API key secret must be at least 6 characters.');
      return;
    }
    if (editingProvider && formState.rawKey.trim() && formState.rawKey.trim().length < 6) {
      setModalError('New rotated API key secret must be at least 6 characters.');
      return;
    }

    setIsSubmittingModal(true);
    try {
      if (editingProvider) {
        const res = await adminService.updateProviderKey(editingProvider.id, {
          provider: formState.provider,
          displayName: formState.displayName.trim(),
          rawKey: formState.rawKey.trim() || undefined,
          rateLimitTpm: formState.rateLimitTpm.trim(),
          infisicalPath: formState.infisicalPath.trim(),
          infisicalEnv: formState.infisicalEnv,
          region: formState.region.trim(),
          priority: Number(formState.priority) || editingProvider.priority,
        });
        if (res.providers) setProviders(res.providers);
        showBanner(true, `Updated ${formState.displayName.trim()} configuration.`);
      } else {
        const res = await adminService.addProviderKey({
          provider: formState.provider,
          displayName: formState.displayName.trim(),
          rawKey: formState.rawKey.trim(),
          rateLimitTpm: formState.rateLimitTpm.trim(),
          infisicalPath: formState.infisicalPath.trim(),
          infisicalEnv: formState.infisicalEnv,
          region: formState.region.trim(),
          priority: Number(formState.priority) || providers.length + 1,
        });
        if (res.providers) setProviders(res.providers);
        showBanner(
          true,
          `Added ${formState.displayName.trim()} to Infisical Vault & Failover Chain.`
        );
      }

      setIsModalOpen(false);
      setEditingProvider(null);
      await loadAllData();
      void fetchAuditRecords();
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'Unable to save provider configuration.');
    } finally {
      setIsSubmittingModal(false);
    }
  };

  const filteredProviders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return providers.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.displayName.toLowerCase().includes(q) ||
        p.provider.toLowerCase().includes(q) ||
        (p.infisicalPath || '').toLowerCase().includes(q)
      );
    });
  }, [providers, searchQuery, statusFilter]);

  const filteredVaultKeys = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return vaultKeys.filter((k) => {
      if (envFilter !== 'all' && k.environment !== envFilter) return false;
      if (!q) return true;
      return (
        k.secretName.toLowerCase().includes(q) ||
        k.infisicalPath.toLowerCase().includes(q) ||
        k.providerDisplayName.toLowerCase().includes(q)
      );
    });
  }, [vaultKeys, searchQuery, envFilter]);

  const healthyProvidersCount = providers.filter((p) => p.status === 'healthy').length;
  const computedAvgLatency = useMemo(() => {
    if (vaultMeta.avgVaultLatencyMs > 0) return vaultMeta.avgVaultLatencyMs;
    if (providers.length === 0) return 0;
    return Math.round(
      providers.reduce((sum, p) => sum + (p.avgLatencyMs ?? p.latencyMs), 0) / providers.length
    );
  }, [vaultMeta.avgVaultLatencyMs, providers]);

  const renderStatus = (status: string) => {
    if (status === 'healthy') {
      return (
        <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-mono text-[11px] font-medium">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>{t.apkHealthy}</span>
        </span>
      );
    }
    if (status === 'degraded') {
      return (
        <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-mono text-[11px] font-medium">
          <AlertTriangle className="w-3.5 h-3.5" />
          <span>{t.apkDegraded}</span>
        </span>
      );
    }
    if (status === 'unhealthy') {
      return (
        <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-mono text-[11px] font-medium">
          <XCircle className="w-3.5 h-3.5" />
          <span>{t.apkUnhealthy}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 font-mono text-[11px] font-medium">
        <AlertTriangle className="w-3.5 h-3.5" />
        <span>{t.apkUntested}</span>
      </span>
    );
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-7 max-w-7xl mx-auto space-y-6 text-slate-800 dark:text-slate-200">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-wider text-purple-600 dark:text-purple-400 mb-1 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5" />
            <span>INFISICAL SECRETS VAULT · MULTI-PROVIDER FAILOVER</span>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {t.apkPageTitle}
            </h1>
            <DataSourceBadge
              source={providerSource.source}
              reason={providerSource.reason}
              ageMs={providerSource.ageMs}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Add, edit, probe, prioritize, and remove upstream AI provider keys with live latency
            metrics across every Infisical Vault secret.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleSyncInfisical}
            disabled={isSyncingVault}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isSyncingVault ? 'animate-spin text-purple-500' : ''}`}
            />
            <span>{isSyncingVault ? 'Syncing Vault...' : 'Sync Infisical Vault'}</span>
          </button>

          <button
            type="button"
            onClick={handleProbeAll}
            disabled={isProbingAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Gauge
              className={`w-3.5 h-3.5 ${isProbingAll ? 'animate-spin text-cyan-500' : 'text-cyan-500'}`}
            />
            <span>{isProbingAll ? 'Benchmarking...' : 'Probe All Keys'}</span>
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-950 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t.apkAddProviderKey}</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
            {t.apkProviderKeys}
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {providers.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">{t.apkFailoverChainActive}</div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
            {t.apkHealthyRoutes}
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
            {healthyProvidersCount} / {providers.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {providers.length - healthyProvidersCount === 0
              ? 'All upstream routes nominal'
              : `${providers.length - healthyProvidersCount} requiring attention`}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
            {t.apkAvgVaultKeyLatency}
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-cyan-600 dark:text-cyan-400 mt-1">
            {computedAvgLatency} ms
          </div>
          <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
            Across {vaultKeys.length || providers.length} vault secrets
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
            {t.apkVaultEngine}
          </div>
          <div className="text-sm font-bold text-slate-900 dark:text-white mt-2 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-purple-500 shrink-0" />
            <span className="truncate">{vaultMeta.vaultEngine}</span>
          </div>
          <div className="text-[11px] font-mono text-slate-400 mt-1.5 truncate">
            {vaultMeta.lastSyncedAt
              ? `Synced ${new Date(vaultMeta.lastSyncedAt).toLocaleTimeString()}`
              : 'Synced at boot'}
          </div>
        </div>
      </div>

      {/* Interactive Recharts Provider Latency & Health Distribution */}
      {providers.length > 0 && (
        <section
          data-testid="provider-keys-visual-chart"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold text-slate-900 dark:text-white">
                Provider Key Latency &amp; Health Distribution
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Click any status summary or bar to filter the key table below
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'All', count: providers.length },
                  {
                    id: 'healthy',
                    label: 'Healthy',
                    count: providers.filter((p) => p.status === 'healthy').length,
                  },
                  {
                    id: 'degraded',
                    label: 'Degraded',
                    count: providers.filter((p) => p.status === 'degraded').length,
                  },
                  {
                    id: 'unhealthy',
                    label: 'Unhealthy',
                    count: providers.filter((p) => p.status === 'unhealthy').length,
                  },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`provider-chart-filter-${item.id}`}
                  aria-pressed={statusFilter === item.id}
                  onClick={() => {
                    setActiveSubTab('providers');
                    setStatusFilter((prev) =>
                      item.id === 'all' ? 'all' : prev === item.id ? 'all' : item.id
                    );
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium font-mono tabular-nums cursor-pointer transition-colors ${
                    statusFilter === item.id
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 font-semibold'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {item.label} ({item.count})
                </button>
              ))}
            </div>
          </div>

          <div className="h-36 w-full min-w-0">
            <ResponsiveContainer
              width="100%"
              height="100%"
              initialDimension={{ width: 640, height: 144 }}
            >
              <BarChart
                data={providers.slice(0, 10).map((p) => ({
                  id: p.id,
                  name: (p.displayName || String(p.provider)).slice(0, 14),
                  latency: p.latencyMs > 0 ? p.latencyMs : 12,
                  actualLatency: p.latencyMs,
                  status: p.status,
                }))}
                margin={{ top: 6, right: 12, left: -16, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={ADMIN_GRID_STROKE} />
                <XAxis dataKey="name" tick={ADMIN_AXIS_TICK} axisLine={false} tickLine={false} />
                <YAxis tick={ADMIN_AXIS_TICK_SM} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={ADMIN_TOOLTIP_CURSOR}
                  content={
                    <AdminChartTooltip
                      subtitleFormatter={(_l, items) => {
                        const st = items[0]?.payload?.status;
                        return `Status: ${String(st ?? 'untested')}`;
                      }}
                      valueFormatter={(_val, _name, item) => [
                        `${Number(item.payload?.actualLatency ?? 0).toLocaleString()} ms`,
                        'Latency',
                      ]}
                      footerHint="Click bar to filter by health status"
                    />
                  }
                />
                <Bar
                  dataKey="latency"
                  radius={[5, 5, 0, 0]}
                  isAnimationActive={false}
                  onClick={(barData) => {
                    const st = (barData as unknown as { payload?: { status?: string } })?.payload
                      ?.status;
                    if (st) {
                      setActiveSubTab('providers');
                      setStatusFilter((prev) => (prev === st ? 'all' : st));
                    }
                  }}
                >
                  {providers.slice(0, 10).map((p) => (
                    <Cell
                      key={p.id}
                      cursor="pointer"
                      fill={
                        p.status === 'healthy'
                          ? '#10b981'
                          : p.status === 'degraded'
                            ? '#f59e0b'
                            : p.status === 'unhealthy'
                              ? '#f43f5e'
                              : '#94a3b8'
                      }
                      fillOpacity={statusFilter === 'all' || statusFilter === p.status ? 0.95 : 0.3}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {vaultLink && !vaultLink.connected && (
        <div
          data-testid="vault-not-linked"
          className="p-3.5 rounded-xl text-xs border bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300 space-y-1"
        >
          <div className="font-semibold">Infisical vault is not linked to the admin server</div>
          <div>
            {vaultLink.missingEnv && vaultLink.missingEnv.length > 0
              ? `Your keys stay in Infisical — add ${vaultLink.missingEnv.join(', ')} to the Cloudflare Pages environment and they appear here automatically, with a live test for each.`
              : vaultLink.error || 'The vault could not be read right now.'}
          </div>
        </div>
      )}
      {vaultLink?.connected && (
        <div
          data-testid="vault-linked"
          className="p-3 rounded-xl text-xs border bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
        >
          Live from Infisical: {vaultLink.totalSecrets ?? 0} secrets,{' '}
          {vaultLink.providerSecrets ?? 0} AI provider keys (each tested automatically).
        </div>
      )}

      {/* Feedback Banner */}
      {feedbackBanner && (
        <div
          className={`flex items-center justify-between gap-2 p-3.5 rounded-xl text-xs border ${
            feedbackBanner.success
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-400'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-400'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackBanner.success ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedbackBanner.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Navigation Tabs + Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start font-mono text-xs">
          <button
            type="button"
            onClick={() => setActiveSubTab('providers')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
              activeSubTab === 'providers'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs font-semibold'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 text-purple-500" />
            <span>{t.apkProviderKeysHealth}</span>
            <span className="text-[11px] tabular-nums text-slate-400">{providers.length}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('infisical')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
              activeSubTab === 'infisical'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs font-semibold'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Lock className="w-3.5 h-3.5 text-cyan-500" />
            <span>{t.apkInfisicalVaultLatency}</span>
            <span className="text-[11px] tabular-nums text-slate-400">{vaultKeys.length}</span>
          </button>

          <button
            type="button"
            data-testid="provider-keys-tab-community"
            onClick={() => setActiveSubTab('community')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
              activeSubTab === 'community'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs font-semibold'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            <span>Community Pool</span>
          </button>

          <button
            type="button"
            data-testid="provider-keys-tab-tester"
            onClick={() => setActiveSubTab('tester')}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
              activeSubTab === 'tester'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs font-semibold'
                : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5 text-indigo-500" />
            <span>{t.apkKeyTester}</span>
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                activeSubTab === 'providers'
                  ? 'Filter providers or vault path...'
                  : 'Search vault secrets...'
              }
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 focus:border-cyan-500 outline-none text-slate-900 dark:text-white w-56"
            />
          </div>

          {activeSubTab === 'providers' ? (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 outline-none text-slate-700 dark:text-slate-200"
            >
              <option value="all">{t.apkAllStatuses}</option>
              <option value="healthy">{t.apkHealthy}</option>
              <option value="degraded">{t.apkDegraded}</option>
              <option value="unhealthy">{t.apkUnhealthy}</option>
              <option value="untested">{t.apkUntested}</option>
            </select>
          ) : (
            <select
              value={envFilter}
              onChange={(e) => setEnvFilter(e.target.value as 'all' | 'prod' | 'staging' | 'dev')}
              className="px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 outline-none text-slate-700 dark:text-slate-200"
            >
              <option value="all">{t.apkAllEnvironments}</option>
              <option value="prod">prod</option>
              <option value="staging">staging</option>
              <option value="dev">dev</option>
            </select>
          )}
        </div>
      </div>

      {/* TAB 1: Provider Keys & Health with Add / Edit / Remove / Priority / Probe */}
      {activeSubTab === 'providers' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 font-mono text-[11px] uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">{t.apkFailover}</th>
                  <th className="py-3 px-4">{t.apkAiProvider}</th>
                  <th className="py-3 px-4">{t.apkInfisicalSecretPath}</th>
                  <th className="py-3 px-4">{t.apkMaskedKey}</th>
                  <th className="py-3 px-4">{t.commonHealth}</th>
                  <th className="py-3 px-4">{t.apkLatencyCurrentAvg}</th>
                  <th className="py-3 px-4">{t.apkRateCap}</th>
                  <th className="py-3 px-4 text-right">{t.commonActions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                {filteredProviders.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500 text-xs">
                      {t.apkNoProviderKeysMatch}
                    </td>
                  </tr>
                ) : (
                  filteredProviders.map((p, idx) => (
                    <tr
                      key={p.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold tabular-nums text-cyan-600 dark:text-cyan-400 w-6">
                            #{p.priority}
                          </span>
                          <div className="flex flex-col gap-0.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handlePriorityChange(p.id, 'up')}
                              title={t.apkIncreasePriority}
                              className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === filteredProviders.length - 1}
                              onClick={() => handlePriorityChange(p.id, 'down')}
                              title={t.apkDecreasePriority}
                              className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {p.displayName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                          {p.provider} · {p.region || 'global-edge'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-mono text-[11px]">
                        <div className="text-slate-700 dark:text-slate-300">
                          {p.infisicalPath ||
                            `/ai-providers/${String(p.provider || '').toUpperCase()}_API_KEY`}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          env: {p.infisicalEnv || 'prod'} · v{p.vaultVersion || 1}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-300 max-w-[200px] truncate">
                        {p.maskedKey}
                      </td>

                      <td className="py-3.5 px-4">
                        <div>{renderStatus(p.status)}</div>
                        <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                          {p.lastChecked}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-mono tabular-nums">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">
                          {p.latencyMs} ms{' '}
                          <span className="text-slate-400 font-normal">
                            / avg {p.avgLatencyMs ?? p.latencyMs} ms
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {/* বাংলা মন্তব্য: p95 জানা না থাকলে সংখ্যা বানানো হয় না — সৎভাবে "—" */}
                          p95{' '}
                          {typeof p.p95LatencyMs === 'number' && p.p95LatencyMs > 0
                            ? `${p.p95LatencyMs} ms`
                            : '—'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {p.rateLimitTpm}
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            disabled={testingId === p.id}
                            onClick={() => handleTestConnection(p.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium cursor-pointer disabled:opacity-50"
                            title={t.apkProbeTitle}
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${
                                testingId === p.id ? 'animate-spin text-cyan-500' : ''
                              }`}
                            />
                            <span>{t.apkProbe}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => openEditModal(p)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium cursor-pointer"
                            title={t.apkEditKeyTitle}
                          >
                            <Pencil className="w-3 h-3" />
                            <span>{t.commonEdit}</span>
                          </button>

                          {confirmDeleteId === p.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteProvider(p.id)}
                                className="px-2 py-1 rounded-md bg-rose-600 text-white text-[11px] font-medium hover:bg-rose-500 cursor-pointer"
                              >
                                {t.commonConfirm}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-1.5 py-1 rounded-md text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 text-[11px] cursor-pointer"
                              >
                                {t.commonCancel}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(p.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-[11px] font-medium cursor-pointer"
                              title={t.apkRemoveKeyTitle}
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>{t.commonRemove}</span>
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
      )}

      {/* TAB 2: All API Keys Latency from Infisical Vault */}
      {activeSubTab === 'infisical' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/40">
            <div className="text-xs text-slate-600 dark:text-slate-300 font-medium">
              Infisical Secrets Vault — Live API Key Latency Inventory ({filteredVaultKeys.length}{' '}
              keys)
            </div>
            <div className="text-[11px] font-mono text-slate-400">Mode: {vaultMeta.mode}</div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 font-mono text-[11px] uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4">{t.apkSecretName}</th>
                  <th className="py-3 px-4">{t.apkInfisicalVaultPath}</th>
                  <th className="py-3 px-4">{t.apkEnvVer}</th>
                  <th className="py-3 px-4">{t.apkAiProvider}</th>
                  <th className="py-3 px-4">{t.commonHealth}</th>
                  <th className="py-3 px-4">{t.apkCurrentLatency}</th>
                  <th className="py-3 px-4">{t.apkAvgLatency}</th>
                  <th className="py-3 px-4">{t.apkP95Latency}</th>
                  <th className="py-3 px-4">{t.apkLastProbed}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                {isLoading && filteredVaultKeys.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-slate-400 text-xs font-mono">
                      {t.apkLoadingVaultLatency}
                    </td>
                  </tr>
                ) : filteredVaultKeys.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-slate-500 text-xs">
                      {t.apkNoVaultKeysMatch}
                    </td>
                  </tr>
                ) : (
                  filteredVaultKeys.map((vk) => {
                    const avgColor =
                      vk.avgLatencyMs <= 60
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : vk.avgLatencyMs <= 200
                          ? 'text-slate-900 dark:text-white'
                          : 'text-amber-600 dark:text-amber-400';

                    return (
                      <tr
                        key={vk.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <div className="font-mono font-semibold text-slate-900 dark:text-white">
                            {vk.secretName}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                            {vk.maskedKey}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {vk.infisicalPath}
                        </td>

                        <td className="py-3.5 px-4 font-mono text-[11px] tabular-nums">
                          <span
                            className={`font-semibold ${
                              vk.environment === 'prod'
                                ? 'text-purple-600 dark:text-purple-400'
                                : vk.environment === 'staging'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {vk.environment}
                          </span>
                          <span className="text-slate-400 ml-1.5">v{vk.version}</span>
                        </td>

                        <td className="py-3.5 px-4 text-slate-700 dark:text-slate-200 font-medium">
                          {vk.providerDisplayName}
                        </td>

                        <td className="py-3.5 px-4">{renderStatus(vk.status)}</td>

                        <td className="py-3.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          {vk.latencyMs} ms
                        </td>

                        <td
                          className={`py-3.5 px-4 font-mono font-semibold tabular-nums ${avgColor}`}
                        >
                          {vk.avgLatencyMs} ms
                        </td>

                        <td className="py-3.5 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {vk.p95LatencyMs} ms
                        </td>

                        <td className="py-3.5 px-4 font-mono text-[11px] text-slate-400">
                          {vk.lastChecked}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Community BYOK Pool & Contributor Bonus Quotas */}
      {activeSubTab === 'community' && <CommunityPoolModerationPanel />}

      {/* TAB 4: Key Tester — সার্ভার-side key দিয়ে সত্যিকার chat message পাঠিয়ে যাচাই */}
      {activeSubTab === 'tester' && (
        <div
          className="mt-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/70 p-4"
          data-testid="llm-key-tester"
        >
          <div className="flex items-center gap-2 mb-1">
            <FlaskConical className="w-4 h-4 text-indigo-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {t.apkKeyTesterTitle}
            </h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">{t.apkKeyTesterHint}</p>

          {providers.length === 0 ? (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              {t.apkKeyTesterNoProviders}
            </p>
          ) : (
            <>
              <div className="grid md:grid-cols-2 gap-3">
                <label className="text-xs text-slate-500 dark:text-slate-400">
                  <span className="block mb-1">{t.apkKeyTesterProvider}</span>
                  <select
                    value={testerProviderId || providers[0]?.id || ''}
                    onChange={(e) => setTesterProviderId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm text-slate-900 dark:text-white"
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.displayName}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-slate-500 dark:text-slate-400">
                  <span className="block mb-1">{t.apkKeyTesterModel}</span>
                  <input
                    type="text"
                    value={testerModel}
                    onChange={(e) => setTesterModel(e.target.value)}
                    placeholder="auto (provider default)"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm text-slate-900 dark:text-white"
                  />
                </label>
              </div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mt-3">
                <span className="block mb-1">{t.apkKeyTesterMessage}</span>
                <textarea
                  rows={2}
                  value={testerMessage}
                  onChange={(e) => setTesterMessage(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-sm text-slate-900 dark:text-white font-mono"
                />
              </label>

              <div className="mt-3 flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  data-testid="llm-key-tester-run"
                  onClick={() => void runKeyTest()}
                  disabled={isTestingKey}
                  className="flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 cursor-pointer transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                  {isTestingKey ? t.apkKeyTesterRunning : t.apkKeyTesterRun}
                </button>
                {testerResult && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-mono ${
                      testerResult.success
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                        : testerResult.status === 'no_key'
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                          : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                    }`}
                  >
                    {testerResult.status}
                    {testerResult.success && typeof testerResult.latencyMs === 'number'
                      ? ` · ${testerResult.latencyMs}ms`
                      : ''}
                  </span>
                )}
              </div>

              {testerResult && (
                <div className="mt-3 text-xs rounded-lg border border-slate-200 dark:border-slate-800 p-3 bg-slate-50 dark:bg-slate-950/50">
                  {testerResult.success ? (
                    <>
                      <span className="text-slate-500 dark:text-slate-400">
                        {testerResult.model} · {testerResult.latencyMs}ms
                      </span>
                      <p className="mt-1.5 text-slate-800 dark:text-slate-200 font-mono whitespace-pre-wrap break-words">
                        {testerResult.text}
                      </p>
                    </>
                  ) : testerResult.status === 'no_key' ? (
                    <p className="text-amber-700 dark:text-amber-300">
                      {testerResult.message}
                      {testerResult.envVar ? ` (${testerResult.envVar})` : ''}
                    </p>
                  ) : (
                    <p className="text-rose-700 dark:text-rose-300 break-words">
                      {testerResult.error || testerResult.message || 'Test failed.'}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Add / Edit Provider Key Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {editingProvider
                    ? 'Edit Provider Key & Infisical Binding'
                    : 'Add AI Provider Key'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {editingProvider
                    ? 'Modify failover metadata, Infisical secret path, or rotate API secret.'
                    : 'Register a new AI provider credential synced with Infisical Vault.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400">
                {modalError}
              </div>
            )}

            <form onSubmit={handleSaveModal} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {t.apkAiProvider}
                  </label>
                  <select
                    value={formState.provider}
                    onChange={(e) => handleProviderSelectInModal(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white outline-none focus:border-cyan-500"
                  >
                    {AI_PROVIDER_DEFINITIONS.map((def) => (
                      <option key={def.id} value={def.id}>
                        {def.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {t.apkInfisicalEnvironment}
                  </label>
                  <select
                    value={formState.infisicalEnv}
                    onChange={(e) =>
                      setFormState((prev) => ({
                        ...prev,
                        infisicalEnv: e.target.value as 'prod' | 'staging' | 'dev',
                      }))
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white outline-none focus:border-cyan-500"
                  >
                    <option value="prod">prod</option>
                    <option value="staging">staging</option>
                    <option value="dev">dev</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {t.apkDisplayName}
                </label>
                <input
                  type="text"
                  value={formState.displayName}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, displayName: e.target.value }))
                  }
                  placeholder={t.apkDisplayNamePlaceholder}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white outline-none focus:border-cyan-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {editingProvider ? 'Rotate API Secret (Optional)' : 'API Key Secret'}
                  </label>
                  {editingProvider && (
                    <span className="text-[11px] font-mono text-slate-400">
                      {t.apkLeaveBlankVaultSecret}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showRawKey ? 'text' : 'password'}
                    value={formState.rawKey}
                    onChange={(e) => setFormState((prev) => ({ ...prev, rawKey: e.target.value }))}
                    placeholder={t.apkRawKeyPlaceholder}
                    className="w-full pl-3 pr-9 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white outline-none focus:border-cyan-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRawKey((s) => !s)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    {showRawKey ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {t.apkInfisicalVaultSecretPath}
                </label>
                <input
                  type="text"
                  value={formState.infisicalPath}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, infisicalPath: e.target.value }))
                  }
                  placeholder="/ai-providers/OPENAI_API_KEY"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white outline-none focus:border-cyan-500"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {t.apkRateLimitTpm}
                  </label>
                  <input
                    type="text"
                    value={formState.rateLimitTpm}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, rateLimitTpm: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {t.apkRegion}
                  </label>
                  <input
                    type="text"
                    value={formState.region}
                    onChange={(e) => setFormState((prev) => ({ ...prev, region: e.target.value }))}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white outline-none focus:border-cyan-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {t.apkPriority}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={formState.priority}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, priority: Number(e.target.value) || 1 }))
                    }
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white outline-none focus:border-cyan-500"
                  />
                </div>
              </div>

              <div className="pt-3 flex justify-end gap-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {t.commonCancel}
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingModal}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-950 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {isSubmittingModal
                    ? 'Saving...'
                    : editingProvider
                      ? 'Save Changes'
                      : 'Add Provider Key'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
