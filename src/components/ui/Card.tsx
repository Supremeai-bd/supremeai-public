import React from 'react';

/**
 * Shared surface (#512 P2 — Button/Card/Dialog primitives).
 * বাংলা মন্তব্য: admin card-গুলো এতদিন `bg-white dark:bg-slate-900` লিখত, আর index.css-এর
 * `.admin-theme-scope div.bg-white.rounded-xl …` জাতীয় utility-class matching সেটাকে theme glass-এ
 * বদলাত — element tag বা class ক্রম বদলালেই override ফসকে যেত (ভঙ্গুর)। এখন surface নিজেই বিদ্যমান semantic
 * class (`theme-admin-card` / `theme-admin-subtle`, index.css) বহন করে — নতুন CSS নয়, একই token।
 * পুরনো override সব consumer migrate হওয়ার পরেই সরানো হবে (governanceSurfaceRatchet.test.ts দেখুন)।
 */

export type CardTone = 'card' | 'subtle';
export type CardPadding = 'none' | 'sm' | 'md' | 'lg';
type CardElement = 'div' | 'section' | 'article' | 'aside' | 'li' | 'form';

const TONE: Record<CardTone, string> = {
  card: 'theme-admin-card',
  subtle: 'theme-admin-subtle',
};

const PADDING: Record<CardPadding, string> = {
  none: '',
  sm: 'p-3',
  md: 'p-4',
  lg: 'p-5',
};

export function cardClasses(tone: CardTone = 'card', padding: CardPadding = 'none'): string {
  return `${TONE[tone]} rounded-xl border ${PADDING[padding]}`.trim();
}

export interface CardProps extends React.HTMLAttributes<HTMLElement> {
  as?: CardElement;
  tone?: CardTone;
  padding?: CardPadding;
  /** `as="form"` হলে onSubmit টাইপ-নিরাপদে পাস করা যায়। */
  onSubmit?: React.FormEventHandler<HTMLElement>;
}

export function Card({
  as: Element = 'div',
  tone = 'card',
  padding = 'none',
  className = '',
  children,
  ...rest
}: CardProps) {
  return (
    <Element className={`${cardClasses(tone, padding)} ${className}`.trim()} {...rest}>
      {children}
    </Element>
  );
}
