import React, { useCallback, useEffect, useState } from 'react';
import { Ban, CheckCircle2, Coins } from 'lucide-react';
import { adminDbGovernanceService, type GovernanceStorageSource } from '../../../services/adminDbGovernanceService';
import type {
  CommunityContributedKeyItem,
  UserBonusQuotaItem,
} from '../../../types/adminDbGovernance';
import { guardAdminAction, adminWriteErrorMessage } from '../../../utils/adminGuard';
import { toast } from '../../../stores/useToastStore';
import { GovernanceSectionHeader } from './GovernanceSectionHeader';

// বাংলা মন্তব্য: Community BYOK Pool (user_contributed_api_keys — encrypted_key ছাড়া) ও বোনাস কোটা মডারেশন।
export const CommunityPoolModerationPanel: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [storage, setStorage] = useState<GovernanceStorageSource>('memory');
  const [keys, setKeys] = useState<CommunityContributedKeyItem[]>([]);
  const [quotas, setQuotas] = useState<UserBonusQuotaItem[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminDbGovernanceService.fetchCommunityKeys();
      setStorage(res.storage);
      setKeys(res.keys || []);
      setQuotas(res.quotas || []);
    } catch (err) {
      toast.error('Community Pool', adminWriteErrorMessage(err, 'পুল ডেটা লোড করা যায়নি।'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleModerate = (
    item: CommunityContributedKeyItem,
    status: 'active' | 'revoked' | 'rate_limited'
  ) => {
    guardAdminAction({
      title: `Moderate Community Key (${item.provider} ...${item.key_hint})`,
      description: 'কমিউনিটি কন্ট্রিবিউটেড কী-র স্ট্যাটাস ও বোনাস কোটা এলিজিবিলিটি আপডেট হবে।',
      impactSummary: `id=${item.id}\nprovider=${item.provider}\nstatus=${status}`,
      riskLevel: status === 'revoked' ? 'high' : 'medium',
      run: async () => {
        await adminDbGovernanceService.moderateCommunityKey(item.id, { status });
        toast.success('Community Key Updated', `Key ...${item.key_hint} marked ${status}.`);
        await load();
      },
    });
  };

  return (
    <div data-testid="community-pool-moderation-panel" className="space-y-4">
      <GovernanceSectionHeader
        title={
          <span className="font-mono text-slate-500">
            {keys.length} contributed key(s) · {quotas.length} bonus quota row(s)
          </span>
        }
        storage={storage}
        loading={loading}
        onRefresh={() => void load()}
        refreshLabel="Refresh Pool"
      />

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
        <div className="px-4 py-3 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Contributed BYOK Keys (`user_contributed_api_keys` — secret never exposed)
          </h3>
        </div>
        {keys.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No user-contributed API keys in the community pool yet.
          </div>
        ) : (
          keys.map((k) => (
            <div
              key={k.id}
              className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-bold uppercase text-cyan-600 dark:text-cyan-400">
                    {k.provider}
                  </span>
                  <span className="font-mono">••••{k.key_hint}</span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                    {k.status}
                  </span>
                  <span className="text-slate-500">weight: {k.bonus_weight}x</span>
                </div>
                <div className="text-[11px] text-slate-500 font-mono">
                  user={k.user_id} · fp={k.key_fingerprint} · verified=
                  {k.last_verified_at || 'never'}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {k.status !== 'active' && (
                  <button
                    type="button"
                    onClick={() => handleModerate(k, 'active')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-medium cursor-pointer"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Activate</span>
                  </button>
                )}
                {k.status !== 'revoked' && (
                  <button
                    type="button"
                    onClick={() => handleModerate(k, 'revoked')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-[11px] font-medium cursor-pointer"
                  >
                    <Ban className="w-3 h-3" />
                    <span>Revoke</span>
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {quotas.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
          <div className="px-4 py-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            <Coins className="w-3.5 h-3.5 text-amber-500" />
            <span>Active Contributor Bonus Quotas ({quotas.length})</span>
          </div>
          {quotas.map((q) => (
            <div key={q.user_id} className="p-3 flex items-center justify-between text-xs font-mono">
              <span>{q.user_id}</span>
              <span>
                {q.valid_keys_count} active key(s) · +{q.daily_bonus_tokens.toLocaleString()} daily
                tokens
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
