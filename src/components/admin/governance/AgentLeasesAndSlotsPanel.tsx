import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Unlock, Ban, CheckCircle2 } from 'lucide-react';
import { adminDbGovernanceService, type GovernanceStorageSource } from '../../../services/adminDbGovernanceService';
import type { AgentLeaseItem, ClientSlotItem } from '../../../types/adminDbGovernance';
import { guardAdminAction, adminWriteErrorMessage } from '../../../utils/adminGuard';
import { toast } from '../../../stores/useToastStore';
import { GovernanceSectionHeader } from './GovernanceSectionHeader';

// বাংলা মন্তব্য: স্টাক/অরফান agent_leases ফোর্স-রিলিজ (Lease Gate আনব্লক) ও client_slots নিয়ন্ত্রণ।
export const AgentLeasesAndSlotsPanel: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [storage, setStorage] = useState<GovernanceStorageSource>('memory');
  const [agentLeases, setAgentLeases] = useState<AgentLeaseItem[]>([]);
  const [clientSlots, setClientSlots] = useState<ClientSlotItem[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminDbGovernanceService.fetchSlots();
      setStorage(res.storage);
      setAgentLeases(res.agentLeases || []);
      setClientSlots(res.clientSlots || []);
    } catch (err) {
      toast.error('Slots & Leases', adminWriteErrorMessage(err, 'স্লট ডেটা লোড করা যায়নি।'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReleaseLease = (lease: AgentLeaseItem) => {
    guardAdminAction({
      title: `Force-Release Lease: ${lease.slot_id}`,
      description: 'স্টাক থাকা এজেন্ট স্লট লিজ রিলিজ হবে যাতে CI Lease Gate নতুন PR ব্লক না করে।',
      impactSummary: `slot_id=${lease.slot_id}\nagent=${lease.agent_name}\nissue=#${lease.issue_number ?? 'none'}`,
      riskLevel: 'high',
      run: async () => {
        await adminDbGovernanceService.forceReleaseAgentLease(lease.slot_id);
        toast.success('Lease Released', `${lease.slot_id} force-released.`);
        await load();
      },
    });
  };

  const handleClientSlotAction = (
    slot: ClientSlotItem,
    action: 'suspend' | 'activate' | 'rotate'
  ) => {
    guardAdminAction({
      title: `Client Slot ${slot.slot_id}: ${action.toUpperCase()}`,
      description: `এক্সটার্নাল ক্লায়েন্ট স্লট "${slot.slot_name}" এর স্ট্যাটাস/ক্রেডেনশিয়াল আপডেট হবে।`,
      impactSummary: `slot_id=${slot.slot_id}\naction=${action}`,
      riskLevel: action === 'activate' ? 'medium' : 'high',
      run: async () => {
        await adminDbGovernanceService.updateClientSlot(slot.slot_id, action);
        toast.success('Client Slot Updated', `${slot.slot_id} -> ${action}.`);
        await load();
      },
    });
  };

  return (
    <div data-testid="agent-leases-slots-panel" className="space-y-5">
      <GovernanceSectionHeader
        title={
          <span className="font-mono text-slate-500">
            {agentLeases.length} active lease(s) · {clientSlots.length} client slot(s)
          </span>
        }
        storage={storage}
        loading={loading}
        onRefresh={() => void load()}
        refreshLabel="Refresh Slots"
      />

      {/* Live Agent Leases */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
        <div className="px-4 py-3 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Live Agent Slot Leases (public.agent_leases)
          </h3>
          <span className="text-[11px] text-slate-500">CI Lease Gate SSOT</span>
        </div>
        {agentLeases.length === 0 ? (
          <div className="p-5 text-center text-xs text-slate-500">
            No active or stuck agent slot leases right now.
          </div>
        ) : (
          agentLeases.map((lease) => (
            <div
              key={lease.slot_id}
              className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
            >
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">
                    {lease.slot_id}
                  </span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {lease.agent_name}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px]">
                    {lease.state}
                  </span>
                  {lease.issue_number && (
                    <span className="font-mono text-slate-500">#{lease.issue_number}</span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 font-mono">
                  lane={lease.lane || 'default'} · branch={lease.branch_name || '—'} · expires=
                  {lease.expires_at || '—'}
                </div>
              </div>
              <button
                type="button"
                data-testid={`force-release-lease-${lease.slot_id}`}
                onClick={() => handleReleaseLease(lease)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shrink-0 cursor-pointer"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Force Release</span>
              </button>
            </div>
          ))
        )}
      </div>

      {/* Provisioned Client Slots */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
        <div className="px-4 py-3 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            External Client Slots (public.client_slots)
          </h3>
        </div>
        {clientSlots.length === 0 ? (
          <div className="p-5 text-center text-xs text-slate-500">
            No external client slots provisioned yet.
          </div>
        ) : (
          clientSlots.map((slot) => (
            <div
              key={slot.slot_id}
              className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold">{slot.slot_id}</span>
                  <span className="font-medium text-slate-900 dark:text-white">
                    {slot.slot_name}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                      slot.status === 'active'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {slot.status}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 font-mono">
                  tenant={slot.tenant_id || 'default'} · role={slot.role}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {slot.status === 'active' ? (
                  <button
                    type="button"
                    onClick={() => handleClientSlotAction(slot, 'suspend')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-[11px] font-medium cursor-pointer"
                  >
                    <Ban className="w-3 h-3" />
                    <span>Suspend</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleClientSlotAction(slot, 'activate')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white text-[11px] font-medium cursor-pointer"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Activate</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleClientSlotAction(slot, 'rotate')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium cursor-pointer"
                >
                  <KeyRound className="w-3 h-3" />
                  <span>Rotate</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
