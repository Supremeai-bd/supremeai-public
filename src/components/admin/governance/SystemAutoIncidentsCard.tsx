import React, { useCallback, useEffect, useState } from 'react';
import { Activity, ArrowUpRight } from 'lucide-react';
import { adminDbGovernanceService, type GovernanceStorageSource } from '../../../services/adminDbGovernanceService';
import type { SystemAutoIncidentItem } from '../../../types/adminDbGovernance';
import { adminWriteErrorMessage } from '../../../utils/adminGuard';
import { toast } from '../../../stores/useToastStore';
import { GovernanceSectionHeader } from './GovernanceSectionHeader';

interface SystemAutoIncidentsCardProps {
  onEscalateToWarRoom?: (inc: SystemAutoIncidentItem) => void;
}

// বাংলা মন্তব্য: অটো-হিলার কর্তৃক লগকৃত public.system_incidents ফিঙ্গারপ্রিন্ট ও রেমিডিয়েশন ইতিহাস।
export const SystemAutoIncidentsCard: React.FC<SystemAutoIncidentsCardProps> = ({
  onEscalateToWarRoom,
}) => {
  const [loading, setLoading] = useState(false);
  const [storage, setStorage] = useState<GovernanceStorageSource>('memory');
  const [items, setItems] = useState<SystemAutoIncidentItem[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminDbGovernanceService.fetchSystemIncidents();
      setStorage(res.storage);
      setItems(res.systemIncidents || []);
    } catch (err) {
      toast.error('Auto-Healer Incidents', adminWriteErrorMessage(err, 'ডেটা লোড করা যায়নি।'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div
      data-testid="system-auto-incidents-card"
      className="rounded-xl border theme-admin-panel p-4 space-y-3"
    >
      <GovernanceSectionHeader
        title={
          <>
            <Activity className="w-4 h-4 text-cyan-500" />
            <span className="font-semibold text-slate-900 dark:text-white">
              Auto-Healer Telemetry (`public.system_incidents` · {items.length})
            </span>
          </>
        }
        storage={storage}
        loading={loading}
        onRefresh={() => void load()}
        refreshLabel="Sync Auto-Healer"
      />

      {items.length === 0 ? (
        <div className="text-xs text-slate-500 py-2">
          No automated remediation incidents recorded in `public.system_incidents`.
        </div>
      ) : (
        <div className="divide-y divide-[var(--theme-admin-border)]">
          {items.slice(0, 8).map((inc) => (
            <div
              key={inc.id}
              className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {inc.incident_type || inc.id}
                  </span>
                  <span className="px-1.5 py-0.5 rounded theme-admin-subtle font-mono text-[10px]">
                    {inc.is_auto_resolved ? 'auto-resolved' : 'unresolved'}
                  </span>
                  <span className="text-[10px] uppercase font-bold text-amber-600 dark:text-amber-400">
                    {inc.severity || 'medium'}
                  </span>
                </div>
                {inc.remediation_log && (
                  <p className="text-[11px] text-slate-500 truncate">
                    Remediation: {inc.remediation_log}
                  </p>
                )}
              </div>
              {onEscalateToWarRoom && !inc.is_auto_resolved && (
                <button
                  type="button"
                  onClick={() => onEscalateToWarRoom(inc)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border theme-admin-subtle text-[11px] font-semibold shrink-0 cursor-pointer"
                >
                  <span>Promote to Ticket</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
