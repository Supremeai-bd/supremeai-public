import React, { useEffect } from 'react';
import { Play, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { controlCenterService } from '../../services/controlCenterService';
import { toast } from '../../stores/useToastStore';

// বাংলা মন্তব্য: Cron scheduler — FinOps Omnichannel ট্যাব ভাঙার পর Task Queue-এর অংশ।
export const CronScheduleTable: React.FC = () => {
  const { cronTasks, loadFinOpsAndOmnichannel, requestGuardedAction } = useControlCenterStore();

  useEffect(() => {
    void loadFinOpsAndOmnichannel();
  }, [loadFinOpsAndOmnichannel]);

  const triggerCron = (id: string, name: string, schedule: string) => {
    requestGuardedAction({
      title: `Trigger Scheduled Task: ${name}`,
      description: 'Run cron maintenance sweep immediately outside its regular cadence.',
      impactSummary: `Task ID: ${id}\nCron: ${schedule}`,
      riskLevel: 'medium',
      onExecute: async (gate) => {
        const res = await controlCenterService.triggerCronTask(id, gate);
        if (res.dryRun) {
          toast.info('Dry-Run Preview', res.message || 'Cron trigger validated.');
        } else {
          await loadFinOpsAndOmnichannel();
          toast.success('Sweep Executed', `${name} completed.`);
        }
      },
    });
  };

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-bold text-slate-900 dark:text-white">Cron Scheduler</h3>
      <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
              <th className="px-4 py-3 font-medium">Scheduled Job</th>
              <th className="px-4 py-3 font-medium">Cron Expression</th>
              <th className="px-4 py-3 font-medium">Category</th>
              <th className="px-4 py-3 font-medium">Last Run / Next</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {cronTasks.map((task) => (
              <tr key={task.id} className="h-11 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white">
                  {task.name}
                </td>
                <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                  {task.schedule}
                </td>
                <td className="px-4 py-2.5 font-mono text-slate-500">{task.category}</td>
                <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500">
                  {task.lastRunAt} · Next {task.nextRunIn}
                </td>
                <td className="px-4 py-2.5">
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
                      task.lastStatus === 'ok'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {task.lastStatus === 'ok' ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5" />
                    )}
                    {task.lastStatus === 'ok' ? 'Nominal' : 'Attention'}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-right">
                  <button
                    type="button"
                    onClick={() => triggerCron(task.id, task.name, task.schedule)}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    <span>Run Sweep</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
