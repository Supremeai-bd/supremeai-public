import React, { useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { controlCenterService } from '../../services/controlCenterService';
import { toast } from '../../stores/useToastStore';

// বাংলা মন্তব্য: Telegram ops console — FinOps Omnichannel ট্যাব ভাঙার পর Alerts-এর অংশ
// (খরচ → Usage Limits, cron → Task Queue; এই ট্যাবটি আর নেই)।
export const TelegramOpsConsole: React.FC = () => {
  const { telegramLogs, loadFinOpsAndOmnichannel, requestGuardedAction } = useControlCenterStore();
  const [telegramInput, setTelegramInput] = useState('');

  useEffect(() => {
    void loadFinOpsAndOmnichannel();
  }, [loadFinOpsAndOmnichannel]);

  const sendTelegramCommand = (payload: string) => {
    const trimmed = payload.trim();
    if (!trimmed) return;
    requestGuardedAction({
      title: 'Dispatch Telegram Ops Command',
      description: 'Send command or operational broadcast via MCP Telegram notification relay.',
      impactSummary: `Payload: ${trimmed}\nTarget: Ops Command Channel`,
      riskLevel: trimmed === '/stop' ? 'critical' : 'medium',
      onExecute: async (gate) => {
        const res = await controlCenterService.dispatchTelegram(trimmed, gate);
        if (res.dryRun) {
          toast.info('Dry-Run Preview', res.message || 'Telegram dispatch validated.');
        } else {
          setTelegramInput('');
          await loadFinOpsAndOmnichannel();
          toast.success('Telegram Dispatched', `"${trimmed}" relayed to Ops Channel.`);
        }
      },
    });
  };

  return (
    <div className="space-y-4">
      <h3 className="text-sm font-bold text-slate-900 dark:text-white">Telegram Ops Console</h3>
      <div className="space-y-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
              Quick Commands:
            </span>
            {['/status', '/runway', '/stop'].map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => sendTelegramCommand(cmd)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  cmd === '/stop'
                    ? 'border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                    : 'border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {cmd}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendTelegramCommand(telegramInput);
            }}
            className="flex flex-wrap items-center gap-3"
          >
            <input
              type="text"
              value={telegramInput}
              onChange={(e) => setTelegramInput(e.target.value)}
              placeholder="Send custom Telegram command or founder alert..."
              className="flex-1 min-w-[240px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              disabled={!telegramInput.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg theme-btn-primary text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Dispatch</span>
            </button>
          </form>
        </div>

        <div className="border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
          {telegramLogs.map((log) => (
            <div key={log.id} className="p-4 flex items-center justify-between gap-4 text-xs">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {log.chatTarget}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-500">{log.direction}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-400">{log.timestamp}</span>
                </div>
                <div className="font-mono text-slate-700 dark:text-slate-300 break-words">
                  {log.commandOrMessage}
                </div>
              </div>
              <span className="text-emerald-600 dark:text-emerald-400 font-medium whitespace-nowrap shrink-0">
                {log.delivered ? 'Delivered' : 'Queued'}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
