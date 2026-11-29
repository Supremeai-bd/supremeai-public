import React, { useCallback, useEffect, useState } from 'react';
import { Fingerprint, Ban, RotateCcw } from 'lucide-react';
import { adminDbGovernanceService, type GovernanceStorageSource } from '../../../services/adminDbGovernanceService';
import type { UserPasskeyAdminItem } from '../../../types/adminDbGovernance';
import { guardAdminAction, adminWriteErrorMessage } from '../../../utils/adminGuard';
import { toast } from '../../../stores/useToastStore';
import { GovernanceSectionHeader } from './GovernanceSectionHeader';

// বাংলা মন্তব্য: হারিয়ে যাওয়া বা কম্প্রোমাইজড হার্ডওয়্যার WebAuthn Passkey (`user_passkeys`) রিভোক/রিস্টোর সেকশন।
export const WebAuthnPasskeysCard: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [storage, setStorage] = useState<GovernanceStorageSource>('memory');
  const [passkeys, setPasskeys] = useState<UserPasskeyAdminItem[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminDbGovernanceService.fetchPasskeys();
      setStorage(res.storage);
      setPasskeys(res.passkeys || []);
    } catch (err) {
      toast.error('Passkeys', adminWriteErrorMessage(err, 'পাসকী তালিকা লোড করা যায়নি।'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggleRevoke = (pk: UserPasskeyAdminItem) => {
    const nextRevoked = !pk.revoked;
    guardAdminAction({
      title: `${nextRevoked ? 'Revoke' : 'Restore'} WebAuthn Passkey`,
      description: `ডিভাইস "${pk.device_name || pk.credential_id}" এর পাসকী অ্যাক্সেস আপডেট হবে।`,
      impactSummary: `user_id=${pk.user_id}\ncredential_id=${pk.credential_id}\nrevoked=${nextRevoked}`,
      riskLevel: 'high',
      run: async () => {
        await adminDbGovernanceService.setPasskeyRevoked(pk.credential_id, nextRevoked);
        toast.success('Passkey Updated', `Passkey ${nextRevoked ? 'revoked' : 'restored'}.`);
        await load();
      },
    });
  };

  return (
    <div
      data-testid="webauthn-passkeys-card"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800"
    >
      <div className="px-4 py-3">
        <GovernanceSectionHeader
          title={
            <>
              <Fingerprint className="w-4 h-4 text-cyan-500" />
              <span className="font-bold uppercase tracking-wider">
                Registered WebAuthn Passkeys (`public.user_passkeys` · {passkeys.length})
              </span>
            </>
          }
          storage={storage}
          loading={loading}
          onRefresh={() => void load()}
          compact
        />
      </div>

      {passkeys.length === 0 ? (
        <div className="p-5 text-center text-xs text-slate-500">
          No hardware WebAuthn passkeys registered in `user_passkeys`.
        </div>
      ) : (
        passkeys.map((pk) => (
          <div
            key={pk.credential_id}
            className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
          >
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {pk.device_name || 'Hardware Passkey'}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                  {pk.role}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                    pk.revoked
                      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {pk.revoked ? 'REVOKED' : 'ACTIVE'}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-500 truncate">
                user={pk.user_id} · counter={pk.counter} · id={pk.credential_id.slice(0, 18)}…
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleToggleRevoke(pk)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium shrink-0 cursor-pointer ${
                pk.revoked
                  ? 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  : 'border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400'
              }`}
            >
              {pk.revoked ? (
                <>
                  <RotateCcw className="w-3 h-3" />
                  <span>Restore</span>
                </>
              ) : (
                <>
                  <Ban className="w-3 h-3" />
                  <span>Revoke</span>
                </>
              )}
            </button>
          </div>
        ))
      )}
    </div>
  );
};
