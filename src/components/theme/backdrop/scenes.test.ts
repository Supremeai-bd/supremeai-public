import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME_OPTIONS, LIVE_THEMES } from '../../../data/themePresets';
import { MIST_PRESETS } from './presets';
import {
  AURORA_PALETTES,
  CHAT_SCRIM_OPACITY_MAP,
  MATRIX_GLYPHS,
  MATRIX_PALETTES,
  SCRIM_OPACITY_MAP,
  STAR_POSITIONS,
} from './scenes';

describe('backdrop scene/preset data', () => {
  it('প্রতিটি mist key একটি আসল photo theme ও image reference নির্দেশ করে', () => {
    for (const [key, preset] of Object.entries(MIST_PRESETS)) {
      const theme = LIVE_THEMES.find((item) => item.id === key);
      expect(theme, key).toBeDefined();
      expect(theme?.previewImage, key).toMatch(/\.(jpg|png|webp)(\?.*)?$/);
      expect(preset.yMin).toBeGreaterThanOrEqual(0);
      expect(preset.yMax).toBeGreaterThan(preset.yMin);
      expect(preset.yMax).toBeLessThanOrEqual(1);
      expect(preset.speedScale).toBeGreaterThan(0);
      expect(preset.count).toBeGreaterThan(0);
      for (const opacity of [preset.opacityLight, preset.opacityDark]) {
        expect(opacity).toBeGreaterThan(0);
        expect(opacity).toBeLessThanOrEqual(1);
      }
    }
    expect(Object.keys(MIST_PRESETS)).toHaveLength(7);
  });

  it('default palette keys registry-তে আছে এবং RGB channel বৈধ', () => {
    expect(MATRIX_PALETTES).toHaveProperty(DEFAULT_THEME_OPTIONS.cyberPalette!);
    expect(AURORA_PALETTES).toHaveProperty(DEFAULT_THEME_OPTIONS.auroraPalette!);
    const colors = [
      ...Object.values(AURORA_PALETTES).flat(),
      ...Object.values(MATRIX_PALETTES).flatMap((palette) => [
        palette.darkPrimary,
        palette.darkSecondary,
        palette.lightPrimary,
        palette.lightSecondary,
      ]),
      ...Object.values(MIST_PRESETS).flatMap((preset) => [preset.rgbLight, preset.rgbDark]),
    ];
    for (const color of colors) {
      expect(color).toMatch(/^\d+, \d+, \d+$/);
      for (const channel of color.split(', ').map(Number)) {
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(255);
      }
    }
  });

  it('star positions ও scrim intensity-এর range অক্ষত থাকে', () => {
    expect(STAR_POSITIONS).toHaveLength(10);
    expect(MATRIX_GLYPHS).toContain('01');
    for (const star of STAR_POSITIONS) {
      expect(parseFloat(star.top)).toBeGreaterThanOrEqual(0);
      expect(parseFloat(star.top)).toBeLessThanOrEqual(100);
      expect(parseFloat(star.left)).toBeGreaterThanOrEqual(0);
      expect(parseFloat(star.left)).toBeLessThanOrEqual(100);
      expect(star.size).toBeGreaterThan(0);
    }
    expect(SCRIM_OPACITY_MAP.subtle).toBeLessThan(SCRIM_OPACITY_MAP.balanced);
    expect(SCRIM_OPACITY_MAP.balanced).toBeLessThan(SCRIM_OPACITY_MAP.focus);
    expect(SCRIM_OPACITY_MAP.focus).toBeLessThanOrEqual(1);
    // non-chat tabs-এ scenic theme দৃশ্যমান থাকবে — default (balanced) অতিরিক্ত ঘন নয়।
    expect(SCRIM_OPACITY_MAP.balanced).toBeLessThanOrEqual(0.35);
    // chat clarity toggle অনুভবযোগ্য: subtle পুরো transparent, balanced ডিফল্ট লুক
    // (0.12) অপরিবর্তিত, focus স্পষ্টভাবে ঘন।
    expect(CHAT_SCRIM_OPACITY_MAP.subtle).toBe(0);
    expect(CHAT_SCRIM_OPACITY_MAP.balanced).toBe(0.12);
    expect(CHAT_SCRIM_OPACITY_MAP.balanced).toBeLessThan(CHAT_SCRIM_OPACITY_MAP.focus);
  });
});
