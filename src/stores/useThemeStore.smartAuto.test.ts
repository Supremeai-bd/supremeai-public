import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME_OPTIONS,
  LIVE_THEMES,
  resolveSmartScheme,
  useThemeStore,
} from './useThemeStore';
import {
  ADMIN_GLASS_READABILITY_FLOOR,
  getThemeTokens,
  getThemeUiTokens,
} from '../data/themePresets';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function parseRgbaOrHex(color: string): [number, number, number, number] {
  if (color.startsWith('#')) {
    const [r, g, b] = hexToRgb(color);
    return [r, g, b, 1];
  }
  const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
  if (!match) throw new Error(`Unsupported color format: ${color}`);
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] ? Number(match[4]) : 1];
}

function compositeOver(
  fg: [number, number, number, number],
  bg: [number, number, number]
): [number, number, number] {
  const a = fg[3];
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(rgb1: [number, number, number], rgb2: [number, number, number]): number {
  const l1 = relativeLuminance(rgb1);
  const l2 = relativeLuminance(rgb2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const DARK = LIVE_THEMES.find((t) => t.recommendedScheme === 'dark')!;
const LIGHT = LIVE_THEMES.find((t) => t.recommendedScheme === 'light')!;
const BOTH = LIVE_THEMES.find((t) => t.recommendedScheme === 'both')!;

describe('smart theme-based Auto', () => {
  beforeEach(() => {
    localStorage.clear();
    useThemeStore.setState({
      themeMode: 'system',
      osPrefersDark: false,
      liveTheme: BOTH.id,
      resolvedScheme: 'light',
      themeOptions: { ...DEFAULT_THEME_OPTIONS },
      previewSnapshot: null,
    });
  });
  afterEach(() => useThemeStore.setState({ previewSnapshot: null }));

  it('dark/light themes use their best mode; "both" themes follow the OS', () => {
    expect(resolveSmartScheme(DARK.id, false)).toBe('dark');
    expect(resolveSmartScheme(LIGHT.id, true)).toBe('light');
    expect(resolveSmartScheme(BOTH.id, true)).toBe('dark');
    expect(resolveSmartScheme(BOTH.id, false)).toBe('light');
  });

  it('switching theme switches the mode and the dark class automatically', () => {
    useThemeStore.getState().setLiveTheme(DARK.id);
    expect(useThemeStore.getState().resolvedScheme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    useThemeStore.getState().setLiveTheme(LIGHT.id);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('OS changes only move "both" themes', () => {
    useThemeStore.getState().setLiveTheme(LIGHT.id);
    useThemeStore.getState().setOsPrefersDark(true, false);
    expect(useThemeStore.getState().resolvedScheme).toBe('light');
    useThemeStore.getState().setLiveTheme(BOTH.id);
    expect(useThemeStore.getState().resolvedScheme).toBe('dark');
  });

  it('legacy remote "dark" mode collapses to Auto', () => {
    useThemeStore.getState().applyRemoteThemeConfig({ themeMode: 'dark', liveTheme: LIGHT.id });
    expect(useThemeStore.getState().themeMode).toBe('system');
    expect(useThemeStore.getState().resolvedScheme).toBe('light');
  });

  it('voice "dark mode" picks a theme that looks best in dark', () => {
    useThemeStore.getState().setLiveTheme(LIGHT.id);
    useThemeStore.getState().setThemeMode('dark');
    expect(useThemeStore.getState().resolvedScheme).toBe('dark');
  });

  it('auto-rotated themes stay local (no PATCH) and are ignored while previewing', () => {
    useThemeStore.getState().setLiveTheme(LIGHT.id);
    useThemeStore.getState().beginThemePreview();
    useThemeStore.getState().applyAutoRotatedTheme(DARK.id);
    expect(useThemeStore.getState().liveTheme).toBe(LIGHT.id);
    useThemeStore.getState().undoThemePreview();
    useThemeStore.getState().applyAutoRotatedTheme(DARK.id);
    expect(useThemeStore.getState().liveTheme).toBe(DARK.id);
    expect(useThemeStore.getState().resolvedScheme).toBe('dark');
    expect(JSON.parse(localStorage.getItem('supremeai_studio_theme_v3')!).liveTheme).toBe(DARK.id);
  });

  it('remote autoRotate is validated; unknown values keep the current mode', () => {
    useThemeStore.getState().applyRemoteThemeConfig({ autoRotate: 'daily' });
    expect(useThemeStore.getState().autoRotate).toBe('daily');
    useThemeStore.getState().applyRemoteThemeConfig({ autoRotate: 'weekly' as unknown as 'daily' });
    expect(useThemeStore.getState().autoRotate).toBe('daily');
    useThemeStore.getState().setAutoRotate('off');
    expect(JSON.parse(localStorage.getItem('supremeai_studio_theme_v3')!).autoRotate).toBe('off');
  });

  it('remote sync during a preview updates the Undo target, not the screen', () => {
    useThemeStore.getState().beginThemePreview();
    useThemeStore.getState().setLiveTheme(DARK.id);
    useThemeStore.getState().applyRemoteThemeConfig({ liveTheme: LIGHT.id });
    expect(useThemeStore.getState().liveTheme).toBe(DARK.id);
    useThemeStore.getState().undoThemePreview();
    expect(useThemeStore.getState().liveTheme).toBe(LIGHT.id);
  });

  it('uses high-contrast opposing-temperature neutral inks (zero same-hue washout), ultra-transparent cards, and WCAG AAA contrast across all live themes', () => {
    for (const theme of LIVE_THEMES) {
      for (const scheme of ['light', 'dark'] as const) {
        const ui = getThemeUiTokens(theme.id, scheme, 'adaptive');
        const accent = getThemeTokens(theme.id, scheme);
        const backdrop: [number, number, number] =
          scheme === 'dark' ? [8, 12, 24] : [244, 248, 252];
        const cardRgba = parseRgbaOrHex(ui.adminCard);
        const cardRgb = compositeOver(cardRgba, backdrop);
        const primaryRgb = hexToRgb(ui.uiTextPrimary);
        const mutedRgb = hexToRgb(ui.uiTextMuted);

        // Card surfaces should feel seamlessly transparent like the Chat tab — unless the rendered
        // scenic-photo measurement (#512) set a readability floor for this theme/scheme.
        // বাংলা মন্তব্য: flat backdrop-এ মাপা contrast photo-র উপর মিথ্যা আশ্বাস দিত; floor-এর বেশি নয়।
        const floor = ADMIN_GLASS_READABILITY_FLOOR[theme.id]?.[scheme];
        const maxAlpha = floor
          ? floor
          : theme.id === 'midnight-peaks' && scheme === 'light'
            ? 0.55
            : 0.3;
        expect(cardRgba[3], `${theme.id} (${scheme}) card alpha`).toBeLessThanOrEqual(maxAlpha);

        // Primary ink must stay crisp low-chroma neutral (chroma <= 28) — never same-hue orange/green washout
        const chroma = Math.max(...primaryRgb) - Math.min(...primaryRgb);
        expect(chroma, `${theme.id} (${scheme}) anti-washout ink chroma`).toBeLessThanOrEqual(28);

        expect(
          contrastRatio(primaryRgb, cardRgb),
          `${theme.id} (${scheme}) primary text contrast (AAA+)`
        ).toBeGreaterThanOrEqual(10);
        expect(
          contrastRatio(mutedRgb, cardRgb),
          `${theme.id} (${scheme}) muted text contrast (AA+)`
        ).toBeGreaterThanOrEqual(5.5);

        if (scheme === 'light') {
          expect(
            contrastRatio(hexToRgb(accent.accent), [255, 255, 255]),
            `${theme.id} (light) accent contrast on white`
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }

    useThemeStore.getState().setLiveTheme('solar-meadow');
    const rootStyle = document.documentElement.style;
    expect(rootStyle.getPropertyValue('--theme-ui-text')).toBe('#111827');
    expect(rootStyle.getPropertyValue('--theme-admin-card')).toContain('0.18)');
  });
});
