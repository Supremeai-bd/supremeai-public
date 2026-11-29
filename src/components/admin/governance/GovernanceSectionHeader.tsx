import React from 'react';
import { RefreshCw } from 'lucide-react';
import type { GovernanceStorageSource } from '../../../services/adminDbGovernanceService';

interface GovernanceSectionHeaderProps {
  title: React.ReactNode;
  storage: GovernanceStorageSource;
  loading: boolean;
  onRefresh: () => void;
  refreshLabel?: string;
  compact?: boolean;
}

// বাংলা মন্তব্য: গভর্ন্যান্স সাব-প্যানেলগুলোর অভিন্ন সোর্স ব্যাজ ও রিফ্রেশ টুলবার।
export const GovernanceSectionHeader: React.FC<GovernanceSectionHeaderProps> = ({
  title,
  storage,
  loading,
  onRefresh,
  refreshLabel,
  compact = false,
}) => (
  <div className="flex flex-wrap items-center justify-between gap-2">
    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
      {title}
      <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
        source: {storage}
      </span>
    </div>
    <button
      type="button"
      onClick={onRefresh}
      disabled={loading}
      className={
        compact
          ? 'p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer'
          : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium cursor-pointer'
      }
    >
      <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
      {refreshLabel ? <span>{refreshLabel}</span> : null}
    </button>
  </div>
);
