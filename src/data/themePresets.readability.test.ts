// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  getThemeChatTokens,
  getThemeSurfaces,
  getThemeTokens,
  type LiveThemeId,
} from './themePresets';

// বাংলা মন্তব্য: theme text/accent readability regression — একবার measured
// contrast ভবিষ্যতের palette edit-এ নিঃশব্দে হারিয়ে যেন না যায়।
// (মূল audit: screenshot-ভিত্তিক Agent Orbit bright-center সমস্যা + Midnight Peaks light ink bug।)

const luminance = (hex: string): number => {
  const c = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(c.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const rgbOf = (value: string): { r: number; g: number; b: number; a: number } => {
  const m = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (!m) throw new Error(`not rgba: ${value}`);
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: Number(m[4] ?? 1) };
};

const hexOf = ({ r, g, b }: { r: number; g: number; b: number }): string =>
  `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

// surfaceStrong (alpha ~0.92) কে সাদা/মাঝারি backdrop-এর ওপর composite করা — conservative approx
const strongAsHex = (theme: LiveThemeId, scheme: 'light' | 'dark'): string => {
  const { r, g, b, a } = rgbOf(getThemeSurfaces(theme, scheme).surfaceStrong);
  const base = scheme === 'light' ? 255 : 24;
  return hexOf({
    r: a * r + (1 - a) * base,
    g: a * g + (1 - a) * base,
    b: a * b + (1 - a) * base,
  });
};

describe('theme text readability', () => {
  it('midnight-peaks light scheme uses dark ink on its light surfaces', () => {
    const chat = getThemeChatTokens('midnight-peaks', 'light');
    const bg = strongAsHex('midnight-peaks', 'light');
    expect(contrast(chat.textPrimary, bg)).toBeGreaterThanOrEqual(7);
    expect(contrast(chat.textSecondary, bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(chat.textMuted, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['amber-canyon', 'emerald-highlands', 'misty-fjords'] as const)(
    '%s light accent text stays ≥4.5:1 on its strong surface',
    (theme) => {
      const { accent } = getThemeTokens(theme, 'light');
      expect(contrast(accent, strongAsHex(theme, 'light'))).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(['agent-orbit', 'neural-core'] as const)(
    '%s dark scrim stays strong enough over its bright-center photo',
    (theme) => {
      const { a } = rgbOf(getThemeSurfaces(theme, 'dark').scrimOverlay);
      expect(a).toBeGreaterThanOrEqual(0.7);
    },
  );

  it('keeps primary chat ink ≥7:1 on strong surfaces for every theme/scheme', () => {
    const themes: LiveThemeId[] = [
      'alpine-dunes',
      'misty-fjords',
      'emerald-highlands',
      'amber-canyon',
      'midnight-peaks',
      'nebula',
      'cyberpunk',
      'aurora-borealis',
      'oceanic-horizon',
      'solar-meadow',
      'cyber-studio',
      'celestial-lake',
      'sahara-sun',
      'agent-orbit',
      'neural-core',
    ];
    for (const theme of themes) {
      for (const scheme of ['light', 'dark'] as const) {
        const chat = getThemeChatTokens(theme, scheme);
        expect(
          contrast(chat.textPrimary, strongAsHex(theme, scheme)),
          `${theme}/${scheme}`,
        ).toBeGreaterThanOrEqual(7);
      }
    }
  });
});
