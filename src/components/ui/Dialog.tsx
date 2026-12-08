import React from 'react';
import { useDialogFocusTrap } from '../../hooks/useDialogFocusTrap';

/**
 * Shared dialog surface (#512 P2 — Button/Card/Dialog primitives)।
 * বাংলা মন্তব্য: #512 phase 2-তে প্রতিটি `role="dialog"` consumer নিজের মতো backdrop/aria/trap
 * হাতে লিখত — এখন সবই `useDialogFocusTrap` ব্যবহার করে। এই primitive নতুন (এবং সহজ) dialog-এর
 * জন্য: backdrop + panel + semantics (role/aria-modal/label) + Escape/focus-trap এক জায়গায়,
 * যাতে কেউ আর semantics হাতে টানা না পারে। "unused speculative library নয়" — NodeLogsModal
 * এর প্রথম real consumer; জটিল/থিম-নির্ভর dialog নিজের markup রাখতে পারে (hook-ই যথেষ্ট)।
 *
 * - `active: open` + Escape → `onClose` (busy কোনো অবস্থা নয় — বন্ধ করাই নিরাপদ);
 * - `initialFocusRef` না দিলে panel-এর প্রথম focusable-এ focus (hook fallback);
 * - overlay `role="presentation"` + click-to-close (চাইলে `closeOnOverlay={false}`);
 * - panel-এ click stopPropagation — panel ক্লিকে backdrop বন্ধ হয় না।
 */
export interface DialogProps {
  open: boolean;
  onClose: () => void;
  /** শিরোনাম heading-এর id — aria-labelledby হিসেবে বসে (preferred)। */
  labelledBy?: string;
  /** heading না থাকলে accessible name (কমপক্ষে একটি দিন)। */
  label?: string;
  children: React.ReactNode;
  /** Panel surface classes — consumer-ই থিম অনুযায়ী দেয় (required: রূপ এক ফর্মায় আটকানো যায় না)। */
  className: string;
  /** Backdrop classes; default = সাধারণ modal backdrop। */
  overlayClassName?: string;
  /** default true — backdrop ক্লিকে onClose (শুধু যখন সেটাই বিদ্যমান আচরণ)। */
  closeOnOverlay?: boolean;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  overlayTestId?: string;
  testId?: string;
}

export const Dialog: React.FC<DialogProps> = ({
  open,
  onClose,
  labelledBy,
  label,
  children,
  className,
  overlayClassName,
  closeOnOverlay = true,
  initialFocusRef,
  overlayTestId,
  testId,
}) => {
  const dialogRef = useDialogFocusTrap<HTMLDivElement>({
    active: open,
    onEscape: onClose,
    initialFocusRef,
  });

  if (!open) return null;

  return (
    <div
      data-testid={overlayTestId}
      role="presentation"
      className={
        overlayClassName ??
        'fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4'
      }
      onClick={closeOnOverlay ? onClose : undefined}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={labelledBy ? undefined : label}
        data-testid={testId}
        onClick={(e) => e.stopPropagation()}
        className={className}
      >
        {children}
      </div>
    </div>
  );
};
