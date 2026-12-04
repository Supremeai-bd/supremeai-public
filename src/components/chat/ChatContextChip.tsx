import React from 'react';
import { MessageSquare } from 'lucide-react';
import type { ModelDetail } from '../../types';
import { useCustomerStore } from '../../stores/useCustomerStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { isAutoModelRoutingActive } from '../../utils/modelRouting';
import { useI18n } from '../../utils/i18n';

interface ChatContextChipProps {
  title?: string;
  activeModel: ModelDetail;
  isGeneratingTitle?: boolean;
}

/**
 * বাংলা মন্তব্য (#512): সাধারণ chat-এ header-এ স্থায়ী, সংক্ষিপ্ত title + model context।
 * মোবাইলে sidebar বন্ধ থাকে, তাই কোন কথোপকথন/মডেলে আছেন তা আগে কোথাও দেখা যেত না।
 * Model label empty-state-এর একই নিয়মে (Auto routing হলে "SupremeAI · Auto")।
 */
export const ChatContextChip: React.FC<ChatContextChipProps> = ({
  title,
  activeModel,
  isGeneratingTitle = false,
}) => {
  const { t } = useI18n();
  const savedAutoRouting = useCustomerStore((s) => s.userSettings.autoModelRouting);
  const currentRole = useAuthStore((s) => s.currentRole);
  const modelLabel = isAutoModelRoutingActive(savedAutoRouting, currentRole)
    ? t.autoModelTitle
    : activeModel.name;
  const displayTitle = isGeneratingTitle ? t.generatingTitleLabel : title?.trim() || t.newChat;

  return (
    <div
      data-testid="chat-context-chip"
      title={`${displayTitle} · ${modelLabel}`}
      className="min-w-0 max-w-full inline-flex items-center gap-1.5 px-2.5 py-1 sm:py-1.5 min-h-9 sm:min-h-0 rounded-xl text-xs backdrop-blur-md border bg-white/80 dark:bg-slate-900/80 border-slate-200/80 dark:border-slate-800 shadow-xs"
    >
      <MessageSquare className="w-3.5 h-3.5 shrink-0 theme-accent-text" aria-hidden="true" />
      {/* aria-label generic div-এ নির্ভরযোগ্য নয় — screen reader-এর জন্য পূর্ণ বাক্য sr-only-তে। */}
      <span className="sr-only">
        {t.chatContextLabel.replace('{title}', displayTitle).replace('{model}', modelLabel)}
      </span>
      {/* মোবাইলে দুই সারি (title / model) — একসারিতে দুটোই "S…"-এ কেটে যেত; sm+ এ একসারি। */}
      <span
        aria-hidden="true"
        className="min-w-0 flex flex-col sm:flex-row sm:items-center sm:gap-1.5 leading-tight"
      >
        <span className="min-w-0 truncate font-medium text-slate-800 dark:text-slate-100">
          {displayTitle}
        </span>
        <span className="hidden sm:inline shrink-0 text-slate-400 dark:text-slate-500">·</span>
        <span className="min-w-0 sm:max-w-[9rem] truncate text-[11px] sm:text-xs text-slate-600 dark:text-slate-300">
          {modelLabel}
        </span>
      </span>
    </div>
  );
};
