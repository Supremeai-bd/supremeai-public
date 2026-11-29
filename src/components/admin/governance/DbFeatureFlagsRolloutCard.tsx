import React, { useCallback, useEffect, useState } from 'react';
import { Flag, Plus, RefreshCw, Save } from 'lucide-react';
import { adminDbGovernanceService, type GovernanceStorageSource } from '../../../services/adminDbGovernanceService';
import type { DbFeatureFlagItem } from '../../../types/adminDbGovernance';
import { guardAdminAction, adminWriteErrorMessage } from '../../../utils/adminGuard';
import { toast } from '../../../stores/useToastStore';

// বাংলা মন্তব্য: public.feature_flags টেবিলের সাথে সরাসরি ক্যানারি রোলআউট (rollout_percentage) ও ইউজার টার্গেটিং।
export const DbFeatureFlagsRolloutCard: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [storage, setStorage] = useState<GovernanceStorageSource>('memory');
  const [flags, setFlags] = useState<DbFeatureFlagItem[]>([]);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminDbGovernanceService.fetchFeatureFlags();
      setStorage(res.storage);
      setFlags(res.flags || []);
    } catch (err) {
      toast.error('Feature Flags', adminWriteErrorMessage(err, 'ফিচার ফ্ল্যাগ লোড করা যায়নি।'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveFlag = (flag: DbFeatureFlagItem) => {
    guardAdminAction({
      title: `Save DB Feature Flag: ${flag.feature_name}`,
      description: 'পারসিস্টেন্ট ফিচার ফ্ল্যাগ ও ক্যানারি রোলআউট শতাংশ ডাটাবেসে সেভ হবে।',
      impactSummary: `feature=${flag.feature_name}\nenabled=${flag.enabled}\nrollout=${flag.rollout_percentage}%`,
      riskLevel: 'medium',
      run: async () => {
        await adminDbGovernanceService.upsertFeatureFlag(flag);
        toast.success('Flag Saved', `${flag.feature_name} (${flag.rollout_percentage}%) saved.`);
        await load();
      },
    });
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim().replace(/\s+/g, '_').toLowerCase();
    if (!clean) return;
    handleSaveFlag({
      feature_name: clean,
      enabled: true,
      rollout_percentage: 100,
      allowed_users: [],
      description: newDesc.trim(),
    });
    setNewName('');
    setNewDesc('');
  };

  return (
    <div
      data-testid="db-feature-flags-rollout-card"
      className="p-6 rounded-2xl bg-white/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Flag className="w-4 h-4 text-emerald-500" />
            <span>Persistent Canary Rollout Flags (`public.feature_flags`)</span>
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Survives restarts — configure gradual rollout percentage (0–100%) and targeted allowlist
            users.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-slate-400">source: {storage}</span>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <form onSubmit={handleCreate} className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="feature_key_slug"
          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
        />
        <input
          type="text"
          value={newDesc}
          onChange={(e) => setNewDesc(e.target.value)}
          placeholder="Short description..."
          className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
        />
        <button
          type="submit"
          disabled={!newName.trim()}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add DB Flag</span>
        </button>
      </form>

      <div className="space-y-2.5">
        {flags.map((flag, idx) => (
          <div
            key={flag.feature_name}
            className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
          >
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={flag.enabled}
                  onChange={(e) =>
                    setFlags((prev) =>
                      prev.map((f, i) => (i === idx ? { ...f, enabled: e.target.checked } : f))
                    )
                  }
                  aria-label={`Enable ${flag.feature_name}`}
                />
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  {flag.feature_name}
                </span>
              </div>
              {flag.description && <p className="text-[11px] text-slate-500">{flag.description}</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                <span>Rollout %</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={flag.rollout_percentage}
                  onChange={(e) =>
                    setFlags((prev) =>
                      prev.map((f, i) =>
                        i === idx
                          ? {
                              ...f,
                              rollout_percentage: Math.max(
                                0,
                                Math.min(100, Number(e.target.value) || 0)
                              ),
                            }
                          : f
                      )
                    )
                  }
                  className="w-16 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs"
                />
              </label>
              <button
                type="button"
                onClick={() => handleSaveFlag(flag)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-cyan-600 text-white text-[11px] font-semibold cursor-pointer"
              >
                <Save className="w-3 h-3" />
                <span>Save</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
