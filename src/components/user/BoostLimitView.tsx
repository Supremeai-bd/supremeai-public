import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Zap,
  ShieldCheck,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  KeyRound,
  RefreshCw,
  Eye,
  EyeOff,
  ClipboardPaste,
  Trash2,
  Loader2,
  Sparkles,
  ChevronDown,
  ChevronRight,
  Gift,
  Lightbulb,
  Crown,
  ShoppingCart,
  X,
} from 'lucide-react';
import {
  POOL_PROVIDER_MANIFESTS,
  PoolProviderManifest,
} from '../../constants/poolProvidersManifest';
import {
  ContributedKey,
  MAX_ACTIVE_POOL_KEYS,
  UserQuotaResponse,
  detectPoolProvider,
  isKeyFormatValid,
  maskPoolKey,
  poolService,
} from '../../services/poolService';
import { PROVIDER_KEY_GUIDES, providerKeyPageUrl } from '../../constants/providerKeyGuides';
import {
  type CreditPackage,
  creditPackageService,
  formatCredits,
  formatPrice,
} from '../../services/creditPackageService';
import { toast } from '../../stores/useToastStore';
import { validateStripeCheckoutUrl, type TopUpCheckout } from '../../services/billingService';
import { useI18n } from '../../utils/i18n';
import { isBanglaAppLanguage } from '../../utils/appLanguage';
import { useDialogFocusTrap } from '../../hooks/useDialogFocusTrap';

interface BoostLimitViewProps {
  isGuest?: boolean;
  /**
   * বাংলা মন্তব্য: আগের আলাদা "API Keys & Providers" কনসোল (নিজের কী, গেটওয়ে কী, ওয়েবহুক) —
   * এখন এখানেই, ভাঁজ করা অবস্থায়। সাইডবারে আলাদা এন্ট্রি নেই।
   */
  advanced?: React.ReactNode;
  /** Open the advanced section on first render (old `user-api-keys` deep links). */
  advancedOpen?: boolean;
  /** Current user plan & monthly credits usage (shown when opened via Monthly Credits). */
  planTier?: string;
  currentTokensUsed?: number;
  tokensLimit?: number;
  /**
   * Part 2 (paid): buy a plan or credit package that the admin configured in the DB.
   * Not passed → the paid cards are still shown, the button opens nothing.
   */
  onBuyPackage?: (pkg: CreditPackage) => Promise<TopUpCheckout | null>;
}

const formatTokens = (n: number): string =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(1)}M`
    : n >= 1000
      ? `${Math.round(n / 1000)}K`
      : `${n}`;

/**
 * বাংলা মন্তব্য: "লিমিট বাড়ান" — একই জায়গায় (১) একদম ফ্রি বুস্ট (নিজের Gmail ফ্রি AI কী যোগ করে
 * দৈনিক বোনাস) এবং (২) পেইড প্ল্যান ও ক্রেডিট প্যাকেজ — দুটি অপশনই স্পষ্টভাবে থাকে।
 */
export const BoostLimitView: React.FC<BoostLimitViewProps> = ({
  isGuest = false,
  advanced,
  advancedOpen = false,
  planTier,
  currentTokensUsed,
  tokensLimit,
  onBuyPackage,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(advancedOpen);
  const [boostMode, setBoostMode] = useState<'free' | 'paid'>('free');
  const { lang } = useI18n();
  const bn = isBanglaAppLanguage(lang);
  const L = (bnText: string, enText: string) => (bn ? bnText : enText);

  const [manifests, setManifests] = useState<PoolProviderManifest[]>(POOL_PROVIDER_MANIFESTS);
  const [quota, setQuota] = useState<UserQuotaResponse | null>(null);
  const [myKeys, setMyKeys] = useState<ContributedKey[] | null>(null);
  const [loading, setLoading] = useState(true);

  const [rawKey, setRawKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [manualProviderId, setManualProviderId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [tipsProviderId, setTipsProviderId] = useState<string | null>(null);
  const [tipsModalOpen, setTipsModalOpen] = useState(false);

  // বাংলা মন্তব্য: Part 2 — প্যাকেজ DB থেকে (অ্যাডমিন যোগ/এডিট/মুছে ফেলেন), কোডে কিছু হার্ডকোড নেই।
  const [packages, setPackages] = useState<CreditPackage[] | null>(null);
  const [packagesFailed, setPackagesFailed] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [buyingId, setBuyingId] = useState<string | null>(null);
  const [topUpCheckout, setTopUpCheckout] = useState<TopUpCheckout | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const loadPackages = useCallback(async () => {
    try {
      setPackages(await creditPackageService.listActive());
      setPackagesFailed(false);
    } catch {
      setPackagesFailed(true);
    }
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    const [provs, q, keys] = await Promise.all([
      poolService.getProviders(),
      poolService.getQuota(),
      poolService.listMyKeys(),
    ]);
    setManifests(provs);
    setQuota(q);
    setMyKeys(keys);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!isGuest) {
      void loadData();
      void loadPackages();
    }
  }, [isGuest, loadData, loadPackages]);

  // বাংলা মন্তব্য: "কিনুন" চাপলে ৫ সেকেন্ডের জন্য "নিশ্চিত করুন" হয় — ভুল ক্লিকে চার্জ হয় না।
  useEffect(() => {
    if (!confirmingId) return;
    const timer = window.setTimeout(() => setConfirmingId(null), 5000);
    return () => window.clearTimeout(timer);
  }, [confirmingId]);

  // #512 P1-37 phase 2 — window Escape listener বাদে shared focus trap:
  // tips modal খোলা থাকলে Escape → বন্ধ, header Close-এ initial focus, Tab containment।
  const tipsCloseRef = React.useRef<HTMLButtonElement>(null);
  const dialogRef = useDialogFocusTrap<HTMLDivElement>({
    active: tipsModalOpen,
    onEscape: () => setTipsModalOpen(false),
    initialFocusRef: tipsCloseRef,
  });

  const handleBuy = async (pkg: CreditPackage) => {
    if (pkg.kind !== 'topup') {
      setCheckoutError(
        L('প্ল্যান checkout এখনো কনফিগার করা নেই।', 'Plan checkout is not configured.')
      );
      return;
    }
    if (!onBuyPackage) return;
    if (confirmingId !== pkg.id) {
      setConfirmingId(pkg.id);
      setTopUpCheckout(null);
      setCheckoutError(null);
      return;
    }
    setConfirmingId(null);
    setBuyingId(pkg.id);
    setTopUpCheckout(null);
    setCheckoutError(null);
    try {
      const checkout = await onBuyPackage(pkg);
      if (!checkout || checkout.status !== 'pending') {
        setCheckoutError(
          L(
            'সার্ভার pending checkout নিশ্চিত করেনি। কোনো ক্রেডিট যোগ হয়নি।',
            'The server did not confirm a pending checkout. No credits were added.'
          )
        );
        return;
      }
      setTopUpCheckout({
        ...checkout,
        checkoutUrl: validateStripeCheckoutUrl(checkout.checkoutUrl),
      });
      toast.info(
        L('পেমেন্ট অপেক্ষমাণ', 'Payment pending'),
        L('পেমেন্ট নিশ্চিত হলে ক্রেডিট যোগ হবে।', 'Credits are added only after payment is confirmed.')
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : L('নিরাপদ checkout শুরু করা যায়নি।', 'Unable to start secure checkout.');
      setCheckoutError(message);
      toast.error(L('কেনা যায়নি', 'Checkout failed'), message);
    } finally {
      setBuyingId(null);
    }
  };

  const detected = useMemo(() => detectPoolProvider(rawKey, manifests), [rawKey, manifests]);
  const manualProvider = manifests.find((m) => m.id === manualProviderId) || null;
  const targetProvider = detected || manualProvider;
  const trimmed = rawKey.trim();
  const formatOk = targetProvider ? isKeyFormatValid(trimmed, targetProvider) : false;
  const canSubmit = Boolean(targetProvider && formatOk && !submitting);

  const contributedProviders = useMemo(
    () => new Set((myKeys || []).filter((k) => k.status === 'valid').map((k) => k.provider)),
    [myKeys]
  );
  const activeCount =
    quota?.valid_keys_count ?? (myKeys || []).filter((k) => k.status === 'valid').length;
  const dailyBonus = quota?.daily_bonus_tokens ?? 0;
  const progressPct = Math.min(100, Math.round((activeCount / MAX_ACTIVE_POOL_KEYS) * 100));
  const tipsProvider =
    manifests.find((m) => m.id === tipsProviderId) ||
    manifests.find((m) => !contributedProviders.has(m.id) && PROVIDER_KEY_GUIDES[m.id]) ||
    manifests[0] ||
    null;
  const tipsGuide = tipsProvider ? PROVIDER_KEY_GUIDES[tipsProvider.id] : undefined;
  const tipsUrl = tipsProvider
    ? providerKeyPageUrl(tipsProvider.id, tipsProvider.gmailAuthUrl)
    : '';
  const firstBonus = manifests[0]?.bonusTokensPerDay ?? 0;
  const plans = (packages || []).filter((p) => p.kind === 'plan');
  const topups = (packages || []).filter((p) => p.kind === 'topup');
  const periodLabel = (p: CreditPackage) =>
    p.billingPeriod === 'monthly'
      ? L('/মাস', '/mo')
      : p.billingPeriod === 'yearly'
        ? L('/বছর', '/yr')
        : '';
  const badgeLabel = (badge: string | null) =>
    badge === 'popular'
      ? L('জনপ্রিয়', 'Popular')
      : badge === 'bestValue'
        ? L('সেরা দাম', 'Best value')
        : badge;

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setRawKey(text.trim());
        setSubmitError(null);
      }
    } catch {
      toast.info(
        L('পেস্ট করুন', 'Paste manually'),
        L('Ctrl+V দিয়ে কী পেস্ট করুন।', 'Use Ctrl+V to paste the key.')
      );
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!targetProvider || !formatOk) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await poolService.contributeKey(targetProvider.id, trimmed);
      toast.success(
        L('কী যোগ হয়েছে', 'Key added'),
        L(
          `${targetProvider.name} — প্রতিদিন +${formatTokens(res.bonus_earned || targetProvider.bonusTokensPerDay)} টোকেন বোনাস`,
          `${targetProvider.name} — +${formatTokens(res.bonus_earned || targetProvider.bonusTokensPerDay)} bonus tokens / day`
        )
      );
      setRawKey('');
      setManualProviderId(null);
      setShowKey(false);
      await loadData();
    } catch (err: unknown) {
      setSubmitError(
        err instanceof Error ? err.message : L('কী যোগ করা যায়নি', 'Could not add key')
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemove = async (key: ContributedKey) => {
    setRemovingId(key.id);
    try {
      await poolService.removeKey(key.id);
      toast.success(L('কী সরানো হয়েছে', 'Key removed'));
      await loadData();
    } catch (err: unknown) {
      toast.error(
        L('সরানো যায়নি', 'Could not remove'),
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setRemovingId(null);
    }
  };

  if (isGuest) {
    return (
      <div className="max-w-xl mx-auto p-6 text-center text-sm text-slate-600 dark:text-slate-300">
        {L('লিমিট বাড়াতে আগে সাইন ইন করুন।', 'Sign in to boost your limit.')}
      </div>
    );
  }

  const monthlyUsed = currentTokensUsed ?? 0;
  const monthlyLimit = tokensLimit ?? 0;
  const hasMonthlyQuota = typeof tokensLimit === 'number' && tokensLimit > 0;
  const monthlyUsagePct = hasMonthlyQuota
    ? Math.min(100, Math.round((monthlyUsed / Math.max(1, monthlyLimit)) * 100))
    : 0;
  const showFreeSection = boostMode === 'free';
  const showPaidSection = boostMode === 'paid';

  return (
    <div
      data-testid="boost-limit-view"
      className="max-w-4xl mx-auto p-4 sm:p-6 space-y-5 overflow-y-auto h-full"
    >
      {/* ১. হিরো: মাসিক ক্রেডিট, দৈনিক ফ্রি বোনাস ও ফ্রি/পেইড সুইচার */}
      <section className="rounded-2xl border theme-admin-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 justify-between">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Zap className="w-5 h-5 text-amber-500" />
              {L('লিমিট বাড়ান', 'Boost your limit')}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 max-w-lg">
              {L(
                'একদম ফ্রি-তে নিজের Gmail AI কী যোগ করে দৈনিক বোনাস নিন অথবা প্রয়োজনমতো পেইড প্ল্যান ও ক্রেডিট প্যাক বেছে নিন।',
                'Boost for free with your own Gmail AI keys for daily bonus tokens, or upgrade with paid plans and credit packages.'
              )}
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {L('দৈনিক বোনাস', 'Daily bonus')}
              </div>
              <div
                data-testid="boost-daily-bonus"
                className="text-2xl font-bold tabular-nums text-amber-600 dark:text-amber-400"
              >
                {quota === null && !loading ? '—' : `+${formatTokens(dailyBonus)}`}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadData()}
              aria-label={L('রিফ্রেশ', 'Refresh')}
              className="p-2 rounded-lg border theme-admin-subtle hover:border-[var(--theme-accent)] cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Monthly Credits & Plan Progress Bar (when opened from Monthly Credits or logged-in account) */}
        {hasMonthlyQuota && (
          <div
            data-testid="boost-monthly-credits-summary"
            className="rounded-xl border theme-admin-subtle p-3 space-y-1.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <span>{L('মাসিক ক্রেডিট ব্যবহার', 'Monthly Credits Usage')}</span>
                {planTier && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--theme-accent-soft)] theme-accent-text">
                    {planTier}
                  </span>
                )}
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {formatTokens(monthlyUsed)} / {formatTokens(monthlyLimit)} ({monthlyUsagePct}%)
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-200/60 dark:bg-slate-800/70 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  monthlyUsagePct > 85 ? 'bg-amber-500' : 'bg-[var(--theme-accent)]'
                }`}
                style={{ width: `${monthlyUsagePct}%` }}
              />
            </div>
          </div>
        )}

        <div>
          <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1">
            <span>{L('সক্রিয় ফ্রি কী', 'Active free keys')}</span>
            <span className="tabular-nums">
              {activeCount}/{MAX_ACTIVE_POOL_KEYS}
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-200/60 dark:bg-slate-800/70 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-400 to-cyan-400 transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Free Boost vs Paid Plans Switcher (no redundant All tab) */}
        <div
          data-testid="boost-mode-switcher"
          role="tablist"
          aria-label={L('বুস্ট অপশন বাছাই করুন', 'Choose boost option')}
          className="flex flex-wrap items-center gap-1.5 pt-1"
        >
          {(
            [
              { id: 'free', label: L('একদম ফ্রি বুস্ট', 'Totally Free Boost') },
              { id: 'paid', label: L('পেইড প্ল্যান ও ক্রেডিট', 'Paid Plans & Credits') },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={boostMode === tab.id}
              data-testid={`boost-mode-${tab.id}`}
              onClick={() => setBoostMode(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                boostMode === tab.id
                  ? 'theme-btn-primary'
                  : 'border theme-admin-subtle hover:border-[var(--theme-accent)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {showFreeSection && (
        <>
          {/* Part 1 (Free / BYOK): পেইড প্ল্যানের আগে — নিজের ফ্রি কী দিয়ে লিমিট বাড়ানোর উৎসাহ */}
          <section
            data-testid="boost-part-free"
            className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.08] backdrop-blur-sm p-4 flex items-start gap-3"
          >
            <Gift className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                {L('ধাপ ১ · একদম ফ্রি', 'Step 1 · Totally free')}
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {L(
                  `টাকা ছাড়াই লিমিট বাড়ান — ২ মিনিটে একটা কী, প্রতিদিন +${formatTokens(firstBonus)} টোকেন`,
                  `Boost for free — one key in 2 minutes, +${formatTokens(firstBonus)} tokens every day`
                )}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {L(
                  'কার্ড লাগে না। নিজের Gmail দিয়ে নিচের যেকোনো প্রোভাইডারের ফ্রি কী নিন — যত বেশি কী, তত বেশি লিমিট।',
                  'No card needed. Grab a free key from any provider below with your Gmail — more keys, bigger limit.'
                )}
              </p>
            </div>
          </section>

          {/* ২. একটাই বক্স: কী পেস্ট করুন — প্রোভাইডার নিজে থেকেই চেনা হবে */}
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border theme-admin-card p-4 sm:p-5 space-y-3"
          >
            <label
              htmlFor="boost-key-input"
              className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2"
            >
              <KeyRound className="w-4 h-4 text-cyan-500" />
              {L('আপনার কী পেস্ট করুন', 'Paste your key')}
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  id="boost-key-input"
                  data-testid="boost-key-input"
                  type={showKey ? 'text' : 'password'}
                  value={rawKey}
                  onChange={(e) => {
                    setRawKey(e.target.value);
                    setSubmitError(null);
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={L('যেমন: AIzaSy… বা gsk_…', 'e.g. AIzaSy… or gsk_…')}
                  className="w-full pl-3 pr-10 py-2.5 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-cyan-400"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  aria-label={showKey ? L('লুকান', 'Hide') : L('দেখান', 'Show')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button
                type="button"
                onClick={() => void handlePaste()}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-cyan-400 cursor-pointer"
              >
                <ClipboardPaste className="w-4 h-4" />
                {L('পেস্ট', 'Paste')}
              </button>
              <button
                type="submit"
                data-testid="boost-submit"
                disabled={!canSubmit}
                className="inline-flex items-center gap-1.5 px-4 rounded-xl text-sm font-semibold bg-amber-500 text-white hover:bg-amber-600 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Zap className="w-4 h-4" />
                )}
                {L('যোগ করুন', 'Add')}
              </button>
            </div>

            {/* লাইভ ফিডব্যাক */}
            {trimmed.length > 0 && (
              <div data-testid="boost-detect-status" className="text-xs">
                {detected ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {L(`চেনা গেছে: ${detected.name}`, `Detected: ${detected.name}`)} ·{' '}
                    {maskPoolKey(trimmed)} · +{formatTokens(detected.bonusTokensPerDay)}/
                    {L('দিন', 'day')}
                  </span>
                ) : manualProvider ? (
                  formatOk ? (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      {manualProvider.name}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      {L(
                        `এটা ${manualProvider.name}-এর কী মনে হচ্ছে না`,
                        `This doesn't look like a ${manualProvider.name} key`
                      )}
                    </span>
                  )
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {L(
                      'কী চেনা যায়নি — নিচ থেকে প্রোভাইডার বেছে নিন।',
                      'Key not recognised — pick the provider below.'
                    )}
                  </span>
                )}
              </div>
            )}
            {submitError && (
              <div
                role="alert"
                className="text-xs rounded-lg px-3 py-2 bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30"
              >
                {submitError}
              </div>
            )}
            <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              {L(
                'কী সার্ভারে যাচাই করে এনক্রিপ্ট করে রাখা হয়। ব্রাউজারে কোথাও জমা থাকে না, কেউ দেখতে পায় না।',
                'Keys are verified and encrypted on the server. Never stored in your browser or shown to anyone.'
              )}
            </p>
          </form>

          {/* ৩. ফ্রি কী কোথায় পাবেন */}
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-500" />
              {L('ফ্রি কী কোথায় পাবেন', 'Where to get free keys')}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {L(
                '"কী নিন" চাপুন → নিজের Gmail দিয়ে লগইন → কী কপি করে উপরে পেস্ট করুন।',
                'Tap "Get key" → sign in with your Gmail → copy the key and paste it above.'
              )}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {manifests.map((m) => {
                const added = contributedProviders.has(m.id);
                const selected = targetProvider?.id === m.id;
                return (
                  <div
                    key={m.id}
                    data-testid={`boost-provider-${m.id}`}
                    className={`rounded-xl border p-3 flex flex-col gap-2 transition-colors ${
                      selected
                        ? 'border-[var(--theme-accent)] bg-[var(--theme-accent-soft)]'
                        : 'theme-admin-card'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xl leading-none" aria-hidden="true">
                          {m.logo}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {m.name}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {m.badge}
                          </div>
                        </div>
                      </div>
                      {added ? (
                        <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="w-3 h-3" />
                          {L('যোগ হয়েছে', 'Added')}
                        </span>
                      ) : (
                        <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 tabular-nums">
                          +{formatTokens(m.bonusTokensPerDay)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 mt-auto">
                      {providerKeyPageUrl(m.id, m.gmailAuthUrl) && (
                        <a
                          href={providerKeyPageUrl(m.id, m.gmailAuthUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setTipsProviderId(m.id)}
                          data-testid={`boost-get-key-${m.id}`}
                          className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-lg theme-btn-primary hover:opacity-90"
                        >
                          {L('কী নিন', 'Get key')}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {PROVIDER_KEY_GUIDES[m.id] && (
                        <button
                          type="button"
                          data-testid={`boost-how-${m.id}`}
                          onClick={() => {
                            setTipsProviderId(m.id);
                            setTipsModalOpen(true);
                          }}
                          aria-pressed={tipsModalOpen && tipsProvider?.id === m.id}
                          className={`inline-flex items-center gap-1 text-[11px] px-1.5 py-1 rounded-lg cursor-pointer ${
                            tipsModalOpen && tipsProvider?.id === m.id
                              ? 'text-amber-700 dark:text-amber-300 bg-amber-500/15'
                              : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          <Lightbulb className="w-3 h-3" />
                          {L('কীভাবে?', 'How?')}
                        </button>
                      )}
                      {!detected && trimmed.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setManualProviderId(m.id)}
                          className="text-[11px] text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                        >
                          {L('এটাই', 'This one')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* ৪. আমার যোগ করা কী */}
          <section className="rounded-2xl border theme-admin-card p-4 space-y-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {L('আমার যোগ করা কী', 'My added keys')}
            </h3>
            {loading && myKeys === null ? (
              <div className="text-xs text-slate-500 flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {L('লোড হচ্ছে…', 'Loading…')}
              </div>
            ) : myKeys === null ? (
              <div
                data-testid="boost-keys-unavailable"
                className="text-xs text-slate-500 dark:text-slate-400"
              >
                {L(
                  'তালিকা এখন আনা যায়নি — সার্ভার সংযোগ ঠিক হলে নিজেই দেখাবে।',
                  'Could not load the list right now — it will appear once the server is reachable.'
                )}
              </div>
            ) : myKeys.length === 0 ? (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {L('এখনো কোনো কী যোগ করেননি।', 'No keys added yet.')}
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {myKeys.map((k) => {
                  const m = manifests.find((x) => x.id === k.provider);
                  const ok = k.status === 'valid';
                  return (
                    <li key={k.id} className="py-2 flex items-center gap-3 text-xs">
                      <span aria-hidden="true">{m?.logo || '🔑'}</span>
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">
                          {m?.name || k.provider}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {k.key_hint || '••••'} · {new Date(k.created_at).toLocaleDateString()}
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                          ok
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {ok ? `+${formatTokens(k.bonus_weight)}` : L('অকার্যকর', 'Invalid')}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleRemove(k)}
                        disabled={removingId === k.id}
                        aria-label={L('কী সরান', 'Remove key')}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 disabled:opacity-40 cursor-pointer"
                      >
                        {removingId === k.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}

      {/* Part 2 (Paid): প্ল্যান ও ক্রেডিট প্যাকেজ — নাম/ক্রেডিট/দাম অ্যাডমিন ড্যাশবোর্ড থেকে (DB) */}
      {showPaidSection && (
        <section
          data-testid="boost-part-paid"
          className="rounded-2xl border theme-admin-card p-4 sm:p-5 space-y-3"
        >
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-violet-600 dark:text-violet-300">
              {L('ধাপ ২ · আরও দরকার?', 'Step 2 · Need more?')}
            </div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Crown className="w-4 h-4 text-violet-500" />
              {L('পেইড প্ল্যান ও ক্রেডিট প্যাকেজ', 'Paid plans & credit packages')}
            </h3>
          </div>
          {topUpCheckout && (
            <div
              data-testid="boost-checkout-pending"
              role="status"
              className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-2"
            >
              <p className="text-sm font-semibold text-amber-700 dark:text-amber-300">
                {L('পেমেন্ট অপেক্ষমাণ', 'Payment pending')}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {L(
                  `Checkout তৈরি হয়েছে ($${topUpCheckout.amountUsd.toFixed(2)})। পেমেন্ট নিশ্চিত না হওয়া পর্যন্ত কোনো ক্রেডিট যোগ হবে না।`,
                  `Checkout is ready for $${topUpCheckout.amountUsd.toFixed(2)}. Credits are not added until payment is confirmed.`
                )}
              </p>
              <a
                data-testid="boost-checkout-link"
                href={topUpCheckout.checkoutUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-700"
              >
                {L('নিরাপদ checkout-এ যান', 'Continue to secure checkout')}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}
          {checkoutError && (
            <p
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-400"
            >
              {checkoutError}
            </p>
          )}
          {packages === null && !packagesFailed ? (
            <div className="text-xs text-slate-500 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {L('লোড হচ্ছে…', 'Loading…')}
            </div>
          ) : packagesFailed && packages === null ? (
            <div data-testid="boost-packages-unavailable" className="text-xs text-slate-500">
              {L(
                'প্যাকেজ এখন আনা যায়নি — একটু পরে আবার দেখুন।',
                'Could not load packages right now — please check back shortly.'
              )}
            </div>
          ) : plans.length + topups.length === 0 ? (
            <div data-testid="boost-packages-empty" className="text-xs text-slate-500">
              {L('এই মুহূর্তে কোনো পেইড প্যাকেজ নেই।', 'No paid packages are available right now.')}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {[...plans, ...topups].map((pkg) => (
                <div
                  key={pkg.id}
                  data-testid={`boost-package-${pkg.id}`}
                  className={`rounded-xl border p-3.5 flex flex-col gap-2 ${
                    pkg.badge
                      ? 'border-[var(--theme-accent)] bg-[var(--theme-accent-soft)]'
                      : 'theme-admin-subtle'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {pkg.name}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        {pkg.kind === 'plan' ? L('প্ল্যান', 'Plan') : L('ক্রেডিট প্যাক', 'Credit pack')}
                      </div>
                    </div>
                    {pkg.badge && (
                      <span className="shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-violet-500/15 text-violet-700 dark:text-violet-300">
                        {badgeLabel(pkg.badge)}
                      </span>
                    )}
                  </div>
                  <div className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatPrice(pkg.priceUsd)}
                    <span className="text-xs font-medium text-slate-500">{periodLabel(pkg)}</span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    {formatCredits(pkg.credits)} {L('ক্রেডিট', 'credits')}
                    {pkg.billingPeriod === 'monthly' ? L(' প্রতি মাসে', ' per month') : ''}
                  </div>
                  {pkg.description && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {pkg.description}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={pkg.kind !== 'topup' || !onBuyPackage || buyingId !== null}
                    onClick={() => void handleBuy(pkg)}
                    data-testid={`boost-buy-${pkg.id}`}
                    className={`mt-auto inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                      confirmingId === pkg.id
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : 'bg-violet-600 text-white hover:bg-violet-700'
                    }`}
                  >
                    {buyingId === pkg.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShoppingCart className="w-3.5 h-3.5" />
                    )}
                    {pkg.kind === 'plan'
                      ? L('প্ল্যান checkout নেই', 'Plan checkout unavailable')
                      : confirmingId === pkg.id
                        ? L(
                            `নিশ্চিত করুন · ${formatPrice(pkg.priceUsd)}`,
                            `Confirm · ${formatPrice(pkg.priceUsd)}`
                          )
                        : L('নিরাপদ checkout', 'Secure checkout')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {advanced && (
        <section className="rounded-2xl border theme-admin-card" data-testid="boost-advanced">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            aria-expanded={showAdvanced}
            className="w-full flex items-center justify-between px-4 py-3 text-sm font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-500" />
              {L('নিজের কী ও ওয়েবহুক', 'My own keys & webhooks')}
            </span>
            {showAdvanced ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
          </button>
          {showAdvanced && (
            <div className="border-t border-slate-200 dark:border-slate-800">{advanced}</div>
          )}
        </section>
      )}

      {/* How? Guide Popup Modal — প্রোভাইডার কার্ড থেকে স্ক্রল না করেই পপআপে নির্দেশনা */}
      {tipsModalOpen && tipsProvider && tipsGuide && (
        <div
          ref={dialogRef}
          data-testid="boost-tips-modal"
          role="dialog"
          aria-modal="true"
          aria-label={L(
            `টিপস: ${tipsProvider.name}-এর কী`,
            `Tips: getting a ${tipsProvider.name} key`
          )}
          onClick={() => setTipsModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
        >
          <div
            data-testid="boost-tips-card"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-amber-300/60 dark:border-amber-500/35 bg-white dark:bg-slate-900 shadow-2xl p-5 space-y-3.5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-2xl leading-none" aria-hidden="true">
                  {tipsProvider.logo}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Lightbulb className="w-4 h-4 text-amber-500 shrink-0" />
                    <span className="truncate">
                      {L(
                        `টিপস: ${tipsProvider.name}-এর কী`,
                        `Tips: getting a ${tipsProvider.name} key`
                      )}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {tipsProvider.badge} · +{formatTokens(tipsProvider.bonusTokensPerDay)}/
                    {L('দিন', 'day')}
                  </p>
                </div>
              </div>
              <button
                ref={tipsCloseRef}
                type="button"
                data-testid="boost-tips-close"
                aria-label={L('বন্ধ করুন', 'Close')}
                onClick={() => setTipsModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ol className="list-decimal pl-5 space-y-1.5 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
              {tipsGuide.steps.map((step, i) => (
                <li key={i}>{bn ? step.bn : step.en}</li>
              ))}
            </ol>

            {tipsGuide.keyPrefix && (
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
                {L('সঠিক কী শুরু হয়: ', 'A correct key starts with: ')}
                <code className="font-mono font-semibold text-amber-700 dark:text-amber-300">
                  {tipsGuide.keyPrefix}
                </code>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setTipsModalOpen(false)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {L('বন্ধ করুন', 'Close')}
              </button>
              {tipsUrl && (
                <a
                  href={tipsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="boost-tips-link"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl theme-btn-primary text-xs font-semibold"
                >
                  {L('কী-এর পেজ খুলুন', 'Open the key page')}
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
