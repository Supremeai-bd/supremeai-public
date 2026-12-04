// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { EDITOR_PALETTES, workspaceEditorTheme } from './workspaceEditorTheme';

const luminance = (hex: string) => {
  const n = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255);
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

// বাংলা মন্তব্য (#512): editor-এর প্রতিটি token রং দুই scheme-এই WCAG AA (4.5:1) পূরণ করবে।
describe('workspace editor palettes', () => {
  for (const [scheme, palette] of Object.entries(EDITOR_PALETTES)) {
    it(`${scheme}: text, gutter and every syntax token reach 4.5:1`, () => {
      expect(contrast(palette.text, palette.background)).toBeGreaterThanOrEqual(7);
      expect(contrast(palette.gutterText, palette.gutterBackground)).toBeGreaterThanOrEqual(4.5);
      for (const [token, color] of Object.entries(palette.tokens)) {
        const ratio = contrast(color, palette.background);
        expect({ token, ok: ratio >= 4.5 }).toEqual({ token, ok: true });
      }
      // focus ring অ-টেক্সট UI component — 3:1 (WCAG 1.4.11)
      expect(contrast(palette.focusRing, palette.background)).toBeGreaterThanOrEqual(3);
    });
  }

  it('memoizes one extension per scheme so reconfigure is cheap', () => {
    expect(workspaceEditorTheme('light')).toBe(workspaceEditorTheme('light'));
    expect(workspaceEditorTheme('light')).not.toBe(workspaceEditorTheme('dark'));
  });
});
