// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  ADMIN_GLASS_READABILITY_FLOOR,
  getThemeUiTokens,
  withMinimumAlpha,
  type LiveThemeId,
} from './themePresets';

const alphaOf = (rgba: string) => Number(rgba.match(/,\s*([\d.]+)\s*\)$/)?.[1]);

// বাংলা মন্তব্য (#512): admin glass opacity readability floor — rendered পরিমাপ থেকে নেওয়া মান যেন
// ভবিষ্যতের palette edit-এ নিঃশব্দে হারিয়ে না যায়।
describe('admin glass readability floor', () => {
  it('raises only the alpha channel and leaves other formats untouched', () => {
    expect(withMinimumAlpha('rgba(246, 250, 255, 0.20)', 0.5)).toBe('rgba(246, 250, 255, 0.5)');
    expect(withMinimumAlpha('rgba(1, 2, 3, 0.8)', 0.5)).toBe('rgba(1, 2, 3, 0.8)');
    expect(withMinimumAlpha('#ffffff', 0.5)).toBe('#ffffff');
  });

  for (const [themeId, schemes] of Object.entries(ADMIN_GLASS_READABILITY_FLOOR)) {
    for (const [scheme, floor] of Object.entries(schemes ?? {})) {
      for (const tone of ['adaptive', 'monochrome'] as const) {
        it(`${themeId} ${scheme} (${tone}) card/subtle/header ≥ ${floor}`, () => {
          const tokens = getThemeUiTokens(themeId as LiveThemeId, scheme as 'light' | 'dark', tone);
          expect(alphaOf(tokens.adminCard)).toBeGreaterThanOrEqual(floor!);
          expect(alphaOf(tokens.adminHeader)).toBeGreaterThanOrEqual(floor!);
          expect(alphaOf(tokens.adminCardSubtle)).toBeGreaterThanOrEqual(floor!);
        });
      }
    }
  }

  it('keeps airy glass on themes that already measured ≥ 5:1', () => {
    expect(ADMIN_GLASS_READABILITY_FLOOR.nebula).toBeUndefined();
    expect(alphaOf(getThemeUiTokens('nebula', 'dark').adminCard)).toBeLessThan(0.4);
    expect(alphaOf(getThemeUiTokens('cyber-studio', 'light').adminCard)).toBeLessThan(0.4);
  });
});
