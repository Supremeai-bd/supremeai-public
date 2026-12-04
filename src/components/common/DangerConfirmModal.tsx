import React, { useId, useRef } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useDialogFocusTrap } from '../../hooks/useDialogFocusTrap';
import { useI18n } from '../../utils/i18n';

export interface DangerConfirmState {
  action: string;
  title: string;
  description: string;
  /** ঐচ্ছিক confirm বাটনের লেখা (যেমন "Delete chat"); না দিলে generic label। */
  confirmLabel?: string;
}

interface DangerConfirmModalProps {
  dangerConfirm: DangerConfirmState | null;
  isRunning: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Destructive-action confirmation dialog (Issue #512 P1).
 *
 * বাংলা মন্তব্য: আগে এখানে কোনো dialog semantics, focus trap, Escape বা focus
 * restore ছিল না — screen-reader ও keyboard ব্যবহারকারী overlay-এর পেছনে আটকে যেত।
 * এখন role="alertdialog" + aria-modal + labelledby/describedby; initial focus নিরাপদ
 * Cancel বাটনে (ভুল করে Enter চাপলে কিছু মুছে যাবে না); action চলাকালীন Escape/backdrop
 * বন্ধ থাকে যাতে pending destructive কাজ অর্ধেক অবস্থায় dialog হারিয়ে না যায়।
 */
export const DangerConfirmModal: React.FC<DangerConfirmModalProps> = ({
  dangerConfirm,
  isRunning,
  onCancel,
  onConfirm,
}) => {
  const open = dangerConfirm !== null;
  const titleId = useId();
  const descriptionId = useId();
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const { t } = useI18n();
  const dialogRef = useDialogFocusTrap<HTMLDivElement>({
    active: open,
    onEscape: isRunning ? undefined : onCancel,
    initialFocusRef: cancelRef,
  });

  if (!dangerConfirm) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        // বাংলা মন্তব্য: শুধু backdrop-এ (panel-এর বাইরে) চাপলে বাতিল; চলমান action-এ নয়।
        if (e.target === e.currentTarget && !isRunning) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        aria-busy={isRunning || undefined}
        tabIndex={-1}
        className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 border border-rose-200 dark:border-rose-900/60 shadow-xl space-y-4 focus:outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
            <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
            <h3 id={titleId} className="text-base font-bold text-slate-900 dark:text-white">
              {dangerConfirm.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={isRunning}
            aria-label={t.dialogCloseConfirmation}
            className="inline-flex items-center justify-center min-w-8 min-h-8 -m-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <p
          id={descriptionId}
          className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed"
        >
          {dangerConfirm.description}
        </p>
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            disabled={isRunning}
            className="min-h-10 px-4 py-2 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            {t.dialogCancel}
          </button>
          <button
            type="button"
            disabled={isRunning}
            onClick={onConfirm}
            className="min-h-10 px-4 py-2 rounded-xl text-sm font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-xs cursor-pointer disabled:opacity-50"
          >
            {isRunning ? t.dialogExecuting : (dangerConfirm.confirmLabel ?? t.dialogConfirmAction)}
          </button>
        </div>
      </div>
    </div>
  );
};
