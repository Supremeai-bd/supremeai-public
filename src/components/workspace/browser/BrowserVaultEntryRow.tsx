import type { ReactNode } from 'react';
import { Trash2 } from 'lucide-react';

type BrowserVaultEntryRowProps = {
  icon: ReactNode;
  domain: string;
  detail: ReactNode;
  action: ReactNode;
  onDelete: () => void;
  deleteLabel: string;
};

export function BrowserVaultEntryRow({
  icon,
  domain,
  detail,
  action,
  onDelete,
  deleteLabel,
}: BrowserVaultEntryRowProps) {
  return (
    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
      <div className="min-w-0 flex-1 flex items-center gap-2">
        {icon}
        <span className="font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
          {domain}
        </span>
        {detail}
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {action}
        <button
          type="button"
          onClick={onDelete}
          title={deleteLabel}
          aria-label={deleteLabel}
          className="p-1 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
