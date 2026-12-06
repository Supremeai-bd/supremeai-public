import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * বাংলা মন্তব্য (#512 P2 migration ratchet): যে ফোল্ডার shared Button/Card-এ migrate হয়েছে, সেখানে
 * আবার raw `<button>` বা `.admin-theme-scope` utility-matching-নির্ভর card surface (div/section-এ
 * bg-white / dark:bg-slate-900) ফিরে এলে টেস্ট লাল হবে। তালিকা কেবল বাড়বে; সব consumer migrate
 * হলে index.css-এর পুরনো `.admin-theme-scope div.bg-white…` override সরানো নিরাপদ।
 */
const MIGRATED_DIRS = ['src/components/admin/governance'];

// বাংলা মন্তব্য: শুধু surface element — input/select-এর নিজস্ব field রং এই নিয়মের বাইরে।
const SURFACE_TAG = /<(div|section|article|li|form)\b[^<]*?className=(?:"([^"]*)"|\{`([^`]*)`\})/g;
const LEGACY_SURFACE = /(?:^|\s)(?:bg-white(?:\/\d+)?|dark:bg-slate-900(?:\/\d+)?)(?:\s|$)/;

function sourceFiles(): Array<{ file: string; text: string }> {
  return MIGRATED_DIRS.flatMap((dir) =>
    readdirSync(dir)
      .filter((f) => f.endsWith('.tsx') && !f.includes('.test.'))
      .map((f) => ({ file: join(dir, f), text: readFileSync(join(dir, f), 'utf8') }))
  );
}

describe('shared primitive migration ratchet (#512)', () => {
  it('covers real files', () => {
    expect(sourceFiles().length).toBeGreaterThanOrEqual(10);
  });

  it('migrated panels use <Button>/<IconButton>, not raw <button>', () => {
    const offenders = sourceFiles()
      .filter(({ text }) => /<button\b/.test(text))
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });

  it('migrated panels use <Card> instead of override-dependent bg-white/slate-900 surfaces', () => {
    const offenders: string[] = [];
    for (const { file, text } of sourceFiles()) {
      for (const m of text.matchAll(SURFACE_TAG)) {
        const cls = m[2] ?? m[3] ?? '';
        if (LEGACY_SURFACE.test(cls)) offenders.push(`${file}: <${m[1]} className="${cls}">`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the ratchet actually detects a legacy surface', () => {
    const sample = '<div className="rounded-xl border bg-white dark:bg-slate-900 p-4">';
    const m = [...sample.matchAll(SURFACE_TAG)][0];
    expect(m).toBeDefined();
    expect(LEGACY_SURFACE.test(m[2] ?? '')).toBe(true);
  });
});
