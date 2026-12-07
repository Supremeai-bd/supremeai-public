import React from 'react';
import type { PendingTaskApproval } from '../../shared/agentTypes';
import { useI18n } from '../../utils/i18n';
import { isBanglaAppLanguage } from '../../utils/appLanguage';
import { TaskApprovalCard } from './TaskApprovalCard';

interface SessionTaskApprovalProps {
  approval: PendingTaskApproval;
  activeSessionId: string;
  sourceSessionExists: boolean;
  onSelectSession: (id: string) => void;
  onApprove: () => void;
  onSkip: () => void;
  onCancel: () => void;
}

// বাংলা মন্তব্য: অন্য কথোপকথনের অনুমোদন ভুল প্রসঙ্গে কার্যকর না করে মূল চ্যাটে ফিরে যেতে বলা হয়।
export const SessionTaskApproval: React.FC<SessionTaskApprovalProps> = ({
  approval,
  activeSessionId,
  sourceSessionExists,
  onSelectSession,
  onApprove,
  onSkip,
  onCancel,
}) => {
  const { lang } = useI18n();
  const isBn = isBanglaAppLanguage(lang);
  const sourceSessionId = approval.sessionId;
  if (sourceSessionId && sourceSessionId !== activeSessionId) {
    return (
      <div className="w-full max-w-2xl mx-auto rounded-2xl border border-amber-500/30 bg-white/95 dark:bg-slate-900/95 p-4 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-800 dark:text-slate-100">
        <p>
          {sourceSessionExists
            ? isBn
              ? 'অন্য একটি চ্যাটে আপনার অনুমোদন অপেক্ষা করছে।'
              : 'An action is awaiting your approval in another chat.'
            : isBn
              ? 'যে চ্যাটে অনুমোদন চাওয়া হয়েছিল সেটি আর নেই।'
              : 'The chat for this pending action no longer exists.'}
        </p>
        {sourceSessionExists ? (
          <button
            type="button"
            onClick={() => onSelectSession(sourceSessionId)}
            className="min-h-11 px-3 rounded-xl border border-amber-500/40 font-semibold hover:bg-amber-500/10 focus-visible:outline-2 focus-visible:outline-[var(--theme-accent)] cursor-pointer"
          >
            {isBn ? 'সেই চ্যাটে যান' : 'Go to that chat'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onCancel}
            className="min-h-11 px-3 rounded-xl border border-amber-500/40 font-semibold hover:bg-amber-500/10 focus-visible:outline-2 focus-visible:outline-[var(--theme-accent)] cursor-pointer"
          >
            {isBn ? 'অপেক্ষমাণ কাজ বাতিল করুন' : 'Discard pending action'}
          </button>
        )}
      </div>
    );
  }
  return (
    <TaskApprovalCard
      approval={approval}
      onApprove={onApprove}
      onSkip={onSkip}
      onCancel={onCancel}
    />
  );
};
