import React from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, IconButton } from '../../ui/Button';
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
    {/* বাংলা মন্তব্য: compact রিফ্রেশ আগে নামহীন icon বাটন ছিল — এখন IconButton-এর label বাধ্যতামূলক। */}
    {compact || !refreshLabel ? (
      <IconButton
        label={refreshLabel ?? 'Refresh'}
        icon={<RefreshCw className="w-3.5 h-3.5" />}
        onClick={onRefresh}
        loading={loading}
      />
    ) : (
      <Button icon={<RefreshCw className="w-3.5 h-3.5" />} onClick={onRefresh} loading={loading}>
        {refreshLabel}
      </Button>
    )}
  </div>
);
