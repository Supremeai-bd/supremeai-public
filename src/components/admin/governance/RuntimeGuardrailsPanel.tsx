import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, Plus } from 'lucide-react';
import { adminDbGovernanceService, type GovernanceStorageSource } from '../../../services/adminDbGovernanceService';
import type { DbGuardrailItem } from '../../../types/adminDbGovernance';
import { guardAdminAction, adminWriteErrorMessage } from '../../../utils/adminGuard';
import { toast } from '../../../stores/useToastStore';
import { GovernanceSectionHeader } from './GovernanceSectionHeader';

// বাংলা মন্তব্য: public.guardrails টেবিলের রানটাইম Prompt/Output/Tool গার্ডরেইল নিয়ম তৈরি ও অ্যাক্টিভেশন।
export const RuntimeGuardrailsPanel: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [storage, setStorage] = useState<GovernanceStorageSource>('memory');
  const [guardrails, setGuardrails] = useState<DbGuardrailItem[]>([]);
  const [layerName, setLayerName] = useState('prompt_injection_shield');
  const [priority, setPriority] = useState(10);
  const [ruleJson, setRuleJson] = useState('{"action":"block","pattern":"ignore previous instructions"}');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminDbGovernanceService.fetchGuardrails();
      setStorage(res.storage);
      setGuardrails(res.guardrails || []);
    } catch (err) {
      toast.error('Guardrails', adminWriteErrorMessage(err, 'গার্ডরেইল লোড করা যায়নি।'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(ruleJson) as Record<string, unknown>;
    } catch {
      toast.error('Invalid JSON', 'rule_definition অবশ্যই বৈধ JSON হতে হবে।');
      return;
    }

    guardAdminAction({
      title: `Create Runtime Guardrail: ${layerName}`,
      description: 'নতুন পারসিস্টেন্ট AI গার্ডরেইল লেয়ার ডাটাবেসে যুক্ত হবে।',
      impactSummary: `layer=${layerName}\npriority=${priority}`,
      riskLevel: 'medium',
      run: async () => {
        await adminDbGovernanceService.createGuardrail({
          layer_name: layerName.trim(),
          priority,
          is_active: true,
          rule_definition: parsed,
        });
        toast.success('Guardrail Created', `${layerName} added.`);
        await load();
      },
    });
  };

  const handleToggle = (g: DbGuardrailItem) => {
    guardAdminAction({
      title: `${g.is_active ? 'Disable' : 'Enable'} Guardrail: ${g.layer_name}`,
      description: 'গার্ডরেইল লেয়ারটির সক্রিয় অবস্থা আপডেট হবে।',
      impactSummary: `id=${g.id}\nlayer=${g.layer_name}\nis_active=${!g.is_active}`,
      riskLevel: g.is_active ? 'high' : 'medium',
      run: async () => {
        await adminDbGovernanceService.updateGuardrail(g.id, { is_active: !g.is_active });
        toast.success('Guardrail Updated', `${g.layer_name} ${!g.is_active ? 'enabled' : 'disabled'}.`);
        await load();
      },
    });
  };

  return (
    <div data-testid="runtime-guardrails-panel" className="space-y-4">
      <GovernanceSectionHeader
        title={
          <>
            <ShieldAlert className="w-4 h-4 text-rose-500" />
            <span>Persistent Runtime Guardrails (`public.guardrails`)</span>
          </>
        }
        storage={storage}
        loading={loading}
        onRefresh={() => void load()}
        refreshLabel="Refresh"
      />

      <form
        onSubmit={handleCreate}
        className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3 text-xs"
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <label className="space-y-1">
            <span className="text-[11px] text-slate-500">Layer Name</span>
            <input
              type="text"
              value={layerName}
              onChange={(e) => setLayerName(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] text-slate-500">Priority (Lower runs first)</span>
            <input
              type="number"
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value) || 10)}
              className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Guardrail Rule</span>
            </button>
          </div>
        </div>
        <label className="block space-y-1">
          <span className="text-[11px] text-slate-500">Rule Definition (JSON)</span>
          <input
            type="text"
            value={ruleJson}
            onChange={(e) => setRuleJson(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono"
          />
        </label>
      </form>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
        {guardrails.length === 0 ? (
          <div className="p-5 text-center text-xs text-slate-500">
            No persistent guardrails configured yet.
          </div>
        ) : (
          guardrails.map((g) => (
            <div
              key={g.id}
              className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    {g.layer_name}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                    P{g.priority}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                      g.is_active
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                    }`}
                  >
                    {g.is_active ? 'ACTIVE' : 'DISABLED'}
                  </span>
                </div>
                <pre className="text-[11px] font-mono text-slate-500 truncate">
                  {JSON.stringify(g.rule_definition)}
                </pre>
              </div>
              <button
                type="button"
                onClick={() => handleToggle(g)}
                className="px-3 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs font-medium shrink-0 cursor-pointer"
              >
                {g.is_active ? 'Disable' : 'Enable'}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
