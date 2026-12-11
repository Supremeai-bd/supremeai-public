// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const codeFamily = 'Noto Sans Bengali Code';
const mono =
  css
    .match(/--font-mono:\s*([^;]+);/)?.[1]
    .split(',')
    .map((family) => family.trim().replace(/['"]/g, '')) ?? [];
const codeFace =
  [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)]
    .map((match) => match[1])
    .find((face) => face.includes(`font-family: '${codeFamily}'`)) ?? '';

// বাংলা মন্তব্য: jsdom glyph মাপে না; browser CDP-তে selected font ও Latin width-ও যাচাই করি।
describe('shared code typography (#946)', () => {
  it('keeps Latin monospace first, Bengali before generic fallback, and generic last', () => {
    expect(mono[0]).toBe('JetBrains Mono');
    expect(mono).toContain(codeFamily);
    expect(mono.indexOf(codeFamily)).toBeLessThan(mono.indexOf('monospace'));
    expect(mono.at(-1)).toBe('monospace');
    // বাংলা মন্তব্য: unscoped face-এর ASCII space/punctuation code-এর Latin metrics বদলে দেয়।
    expect(mono).not.toContain('Noto Sans Bengali');
  });

  it('restricts the code alias to Bengali so ASCII spaces, digits and punctuation stay monospace', () => {
    expect(codeFace).toMatch(/unicode-range:\s*U\+0980-09FF\s*;/i);
    expect(codeFace).toMatch(/font-display:\s*swap\s*;/);
    expect(codeFace).toMatch(/font-weight:\s*400\s*;/);
  });

  it('reuses the exact already-registered local regular font binary, without a new preload', () => {
    const asset = codeFace.match(/url\(['"]?([^)'"\s]+)['"]?\)/)?.[1];
    expect(asset).toBe(
      '@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-400-normal.woff2'
    );
    expect(readFileSync(require.resolve(asset!)).length).toBeGreaterThan(0);
    const bodyFace = readFileSync(
      require.resolve('@fontsource/noto-sans-bengali/bengali-400.css'),
      'utf8'
    );
    expect(bodyFace).toContain('./files/noto-sans-bengali-bengali-400-normal.woff2');
    for (const weight of [400, 500, 600, 700]) {
      expect(css).toContain(`@import '@fontsource/noto-sans-bengali/bengali-${weight}.css';`);
    }
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    expect(html).not.toMatch(/<link\b[^>]*rel=["']preload["'][^>]*noto-sans-bengali/i);
  });
});
