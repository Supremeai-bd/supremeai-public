import React from 'react';
import { Loader2 } from 'lucide-react';

/**
 * Shared action button (#512 P2 — Button/Card/Dialog primitives).
 * বাংলা মন্তব্য: admin panel-গুলোতে প্রতিটি বাটন নিজের মতো রং/সাইজ বানাত — cyan/emerald/slate মিশ্রণ,
 * ২০–২২px উচ্চতা (WCAG 2.2 target-size 24px-এর নিচে), আর icon-only বাটনে নাম ছিল না। এখানে একবারই:
 * - variant মানে অর্থ (primary = theme accent, danger = ধ্বংসাত্মক, success = সক্রিয় করা) — রং নয়;
 * - সবচেয়ে ছোট সাইজও ন্যূনতম 28px উঁচু; icon-only বাটন `label` ছাড়া টাইপ-চেকই হয় না;
 * - default `type="button"` — form-এর ভেতরে ভুল করে submit হয় না;
 * - `loading` হলে aria-busy + disabled, spinner reduced-motion-এ ঘোরে না।
 */

export type ButtonVariant =
  'primary' | 'secondary' | 'success' | 'danger' | 'danger-outline' | 'warning-outline' | 'ghost';

export type ButtonSize = 'sm' | 'md';

const BASE =
  'inline-flex items-center justify-center gap-1.5 shrink-0 rounded-lg font-semibold cursor-pointer select-none transition-colors disabled:cursor-not-allowed disabled:opacity-50';

// বাংলা মন্তব্য: bg-rose-600/bg-emerald-600 রাখা হয়েছে কারণ index.css-এর ink override এগুলোকে
// ইচ্ছাকৃতভাবে বাদ দেয় (:not(.bg-rose-600) ইত্যাদি) — সাদা লেখা থিম-রঙে বদলে যায় না।
const VARIANT: Record<ButtonVariant, string> = {
  primary: 'theme-btn-primary',
  secondary: 'border theme-admin-subtle hover:brightness-105',
  success: 'bg-emerald-600 hover:bg-emerald-700 text-white',
  danger: 'bg-rose-600 hover:bg-rose-700 text-white',
  'danger-outline':
    'border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-500/10',
  'warning-outline':
    'border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10',
  ghost: 'text-[var(--theme-ui-text-secondary)] hover:bg-[var(--theme-admin-card-subtle)]',
};

const SIZE: Record<ButtonSize, string> = {
  sm: 'min-h-7 px-2.5 text-[11px]',
  md: 'min-h-8 px-3 text-xs',
};

const ICON_SIZE: Record<ButtonSize, string> = {
  sm: 'size-7',
  md: 'size-8',
};

export function buttonClasses(
  variant: ButtonVariant = 'secondary',
  size: ButtonSize = 'md',
  pressed?: boolean
): string {
  // বাংলা মন্তব্য: toggle chip (aria-pressed) চাপা অবস্থায় থিমের accent surface নেয়।
  const tone = pressed ? 'border theme-accent-active' : VARIANT[variant];
  return `${BASE} ${SIZE[size]} ${tone}`;
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** চলমান কাজ: বাটন নিষ্ক্রিয় ও aria-busy; icon-এর জায়গায় spinner। */
  loading?: boolean;
  /** Leading icon (decorative — accessible name আসে children থেকে)। */
  icon?: React.ReactNode;
  /** Toggle chip — aria-pressed সেট করে ও সক্রিয় style দেয়। */
  pressed?: boolean;
}

function renderIcon(icon: React.ReactNode, loading: boolean, size: ButtonSize) {
  const dim = size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5';
  if (loading) return <Loader2 aria-hidden="true" className={`${dim} motion-safe:animate-spin`} />;
  if (!icon) return null;
  return (
    <span aria-hidden="true" className="inline-flex shrink-0">
      {icon}
    </span>
  );
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    loading = false,
    icon,
    pressed,
    type = 'button',
    disabled,
    className = '',
    children,
    ...rest
  },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-pressed={pressed}
      className={`${buttonClasses(variant, size, pressed)} ${className}`.trim()}
      {...rest}
    >
      {renderIcon(icon, loading, size)}
      {children}
    </button>
  );
});

export interface IconButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'children' | 'aria-label'
> {
  /** বাধ্যতামূলক accessible name — aria-label ও tooltip (title) দুটোই এখান থেকে। */
  label: string;
  icon: React.ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    label,
    icon,
    variant = 'secondary',
    size = 'md',
    loading = false,
    type = 'button',
    disabled,
    className = '',
    title,
    ...rest
  },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={title ?? label}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`${BASE} ${ICON_SIZE[size]} ${VARIANT[variant]} ${className}`.trim()}
      {...rest}
    >
      {loading ? (
        <Loader2 aria-hidden="true" className="w-3.5 h-3.5 motion-safe:animate-spin" />
      ) : (
        <span aria-hidden="true" className="inline-flex">
          {icon}
        </span>
      )}
    </button>
  );
});
