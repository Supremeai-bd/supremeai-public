import { describe, expect, it } from 'vitest';
import { normalizeAssistantMarkdownLinks } from './chatMarkdownNormalizer';

describe('normalizeAssistantMarkdownLinks (#353)', () => {
  it('repairs [++url++label], [++label++url], [++url++], and swapped (label)[url] syntax', () => {
    const input = [
      'সূত্র: [++https://www.thedailystar.net/news++The Daily Star]',
      'বিকল্প: [++Prothom Alo++https://www.prothomalo.com/bangladesh]',
      'সরাসরি: [++https://bdnews24.com++]',
      'উল্টো ব্র্যাকেট: (BBC Bangla)[https://www.bbc.com/bengali]',
    ].join('\n');

    expect(normalizeAssistantMarkdownLinks(input)).toBe(
      [
        'সূত্র: [The Daily Star](https://www.thedailystar.net/news)',
        'বিকল্প: [Prothom Alo](https://www.prothomalo.com/bangladesh)',
        'সরাসরি: [https://bdnews24.com](https://bdnews24.com)',
        'উল্টো ব্র্যাকেট: [BBC Bangla](https://www.bbc.com/bengali)',
      ].join('\n')
    );
  });

  it('leaves fenced code blocks, inline code spans, and unsafe schemes untouched', () => {
    const input = [
      'Inline `[++https://example.com++Literal]` stays literal.',
      '```md',
      '[++https://example.com++InsideFence]',
      '```',
      'Unsafe: [++javascript:alert(1)++Click]',
    ].join('\n');

    expect(normalizeAssistantMarkdownLinks(input)).toBe(input);
  });
});
