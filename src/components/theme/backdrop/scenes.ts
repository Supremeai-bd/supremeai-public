import type { ScrimIntensity } from '../../../data/themePresets';

// বাংলা মন্তব্য: renderer থেকে আলাদা স্থির scene data; কোনো DOM বা store dependency নেই।
export const STAR_POSITIONS = [
  { top: '8%', left: '14%', size: 2, delay: 0 },
  { top: '12%', left: '34%', size: 1.5, delay: 1.2 },
  { top: '6%', left: '58%', size: 2.5, delay: 0.6 },
  { top: '16%', left: '76%', size: 1.5, delay: 1.9 },
  { top: '10%', left: '89%', size: 2, delay: 0.4 },
  { top: '22%', left: '22%', size: 1.5, delay: 2.3 },
  { top: '19%', left: '47%', size: 2, delay: 1.5 },
  { top: '25%', left: '66%', size: 1.5, delay: 0.8 },
  { top: '14%', left: '93%', size: 1.5, delay: 2.8 },
  { top: '28%', left: '8%', size: 2, delay: 1.1 },
];

export const MATRIX_GLYPHS =
  '01アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンABCDEF0123456789#$%';

export const MATRIX_PALETTES = {
  'neon-emerald': {
    darkPrimary: '34, 255, 136',
    darkSecondary: '255, 42, 212',
    lightPrimary: '4, 120, 87',
    lightSecondary: '192, 38, 211',
    darkFade: 'rgba(2, 10, 7, 0.14)',
    lightFade: 'rgba(232, 252, 243, 0.22)',
  },
  'cyber-cyan': {
    darkPrimary: '0, 240, 255',
    darkSecondary: '168, 85, 247',
    lightPrimary: '2, 132, 199',
    lightSecondary: '124, 58, 237',
    darkFade: 'rgba(4, 10, 22, 0.14)',
    lightFade: 'rgba(232, 246, 255, 0.22)',
  },
  'synth-amber': {
    darkPrimary: '251, 191, 36',
    darkSecondary: '244, 63, 94',
    lightPrimary: '194, 65, 12',
    lightSecondary: '225, 29, 72',
    darkFade: 'rgba(18, 7, 10, 0.14)',
    lightFade: 'rgba(255, 245, 235, 0.22)',
  },
} as const;

export const AURORA_PALETTES = {
  'polar-emerald': ['16, 185, 129', '6, 182, 212', '139, 92, 246'],
  'cosmic-violet': ['168, 85, 247', '99, 102, 241', '236, 72, 153'],
  'solar-crimson': ['244, 63, 94', '245, 158, 11', '20, 184, 166'],
} as const;

// বাংলা মন্তব্য: non-chat tabs-এর scrim — আগে 0.42/0.72/0.94 ছিল যা scenic themeকে
// ধোঁয়াটে flat background-এ তুলে দিত (settings/overview ইত্যাদি)। chat view-এর
// transparent feel বজায় রেখে ছোট টেক্সটের legibility-র জন্য মৃদু veil + blur রাখা হয়েছে।
export const SCRIM_OPACITY_MAP: Record<ScrimIntensity, number> = {
  subtle: 0.14,
  balanced: 0.3,
  focus: 0.58,
};

// বাংলা মন্তব্য: chat view-এর scrim — transparent feel বজায় রেখেও Backdrop Clarity
// toggle অনুভবযোগ্য হবে। subtle = পুরোপুরি transparent (scenic নির্বিঘ্ন), balanced
// (default) = হালকা veil (আগের ডিফল্ট লুক অপরিবর্তিত), focus = স্পষ্ট veil + blur।
export const CHAT_SCRIM_OPACITY_MAP: Record<ScrimIntensity, number> = {
  subtle: 0,
  balanced: 0.12,
  focus: 0.36,
};
