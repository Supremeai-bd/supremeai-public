import React, { useEffect } from 'react';
import { useControlCenterStore } from '../../stores/useControlCenterStore';

// বাংলা মন্তব্য: Cost Guard mesh টেবিল — FinOps Omnichannel ট্যাব ভাঙার পর Usage Limits-এর অংশ।
export const FinOpsMeshTable: React.FC = () => {
  const finOpsMesh = useControlCenterStore((s) => s.finOpsMesh);
  const loadFinOpsAndOmnichannel = useControlCenterStore((s) => s.loadFinOpsAndOmnichannel);

  useEffect(() => {
    void loadFinOpsAndOmnichannel();
  }, [loadFinOpsAndOmnichannel]);

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-bold text-slate-900 dark:text-white">Cost Guard &amp; Mesh</h3>
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
              <th className="px-4 py-3 font-medium">Mesh Integration</th>
              <th className="px-4 py-3 font-medium">Provider</th>
              <th className="px-4 py-3 font-medium">Spend / Ceiling</th>
              <th className="px-4 py-3 font-medium">Detail</th>
              <th className="px-4 py-3 text-right font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {finOpsMesh.map((svc) => (
              <tr key={svc.id} className="h-11 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">
                  {svc.name}
                </td>
                <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">{svc.provider}</td>
                <td className="px-4 py-2.5 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                  ${svc.currentSpendUsd.toFixed(2)} / ${svc.monthlyBudgetUsd.toFixed(0)}
                </td>
                <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{svc.detail}</td>
                <td className="px-4 py-2.5 text-right font-medium capitalize">
                  <span
                    className={
                      svc.status === 'nominal'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : svc.status === 'degraded'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-600 dark:text-amber-400'
                    }
                  >
                    {svc.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
