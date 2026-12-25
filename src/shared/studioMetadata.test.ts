// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function meta(attribute: 'property' | 'name', value: string): string | undefined {
  const pattern = new RegExp(`<meta[^>]*${attribute}="${value}"[^>]*content="([^"]+)"`, 'i');
  return pattern.exec(html)?.[1];
}

function pngSize(file: string): [number, number] {
  const data = fs.readFileSync(path.join(root, 'public', file));
  expect(data.subarray(1, 4).toString()).toBe('PNG');
  return [data.readUInt32BE(16), data.readUInt32BE(20)];
}

describe('Studio public metadata and compatibility assets', () => {
  it('uses absolute, matching social URLs and an existing image', () => {
    expect(meta('property', 'og:url')).toBe('https://supremeai-studio.pages.dev/');
    expect(meta('name', 'twitter:url')).toBe(meta('property', 'og:url'));
    expect(meta('property', 'og:image')).toBe('https://supremeai-studio.pages.dev/og-image.png');
    expect(meta('name', 'twitter:image')).toBe(meta('property', 'og:image'));
    expect(pngSize('og-image.png')).toEqual([1279, 720]);
  });

  it('serves the legacy icon aliases and all manifest icon paths', () => {
    expect(fs.readFileSync(path.join(root, 'public', 'favicon.ico')).subarray(0, 4)).toEqual(
      Buffer.from([0, 0, 1, 0])
    );
    expect(pngSize('icon-192.png')).toEqual([192, 192]);
    expect(pngSize('apple-touch-icon.png')).toEqual([180, 180]);
    const manifest = JSON.parse(
      fs.readFileSync(path.join(root, 'public', 'manifest.json'), 'utf8')
    ) as { icons: { src: string }[] };
    for (const icon of manifest.icons) {
      expect(fs.existsSync(path.join(root, 'public', icon.src.replace(/^\//, '')))).toBe(true);
    }
    expect(fs.existsSync(path.join(root, 'public', 'robots.txt'))).toBe(true);
  });
});
