import { describe, expect, it } from 'vitest';
import { findActiveParagraph, splitReadingParagraphs } from './readingParagraphs';

describe('splitReadingParagraphs', () => {
  it('splits on blank lines into trimmed blocks', () => {
    const parts = splitReadingParagraphs('First para.\n\nSecond para.\n\n\nThird para.');
    expect(parts).toEqual(['First para.', 'Second para.', 'Third para.']);
  });

  it('keeps a blank line inside a fenced code block from splitting the block', () => {
    const content = [
      'Intro text.',
      '',
      '```ts',
      'const a = 1;',
      '',
      'const b = 2;',
      '```',
      '',
      'Outro text.',
    ].join('\n');
    const parts = splitReadingParagraphs(content);
    // ফাঁকা লাইন ফেন্সের ভেতরে থাকলেও ব্লক ভাঙে না — ৩টা ব্লক: intro, code, outro
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('Intro text.');
    expect(parts[1]).toContain('const a = 1;');
    expect(parts[1]).toContain('const b = 2;');
    expect(parts[2]).toBe('Outro text.');
  });

  it('returns a single unit when there are no blank lines', () => {
    expect(splitReadingParagraphs('one\ntwo\nthree')).toEqual(['one\ntwo\nthree']);
  });

  it('ignores leading/trailing whitespace-only content', () => {
    expect(splitReadingParagraphs('\n\nAlpha.\n\n')).toEqual(['Alpha.']);
  });
});

describe('findActiveParagraph', () => {
  const paragraphs = [
    'The quick brown fox jumps over the lazy dog near the river bank today.',
    'SupremeAI Core handles high throughput agent orchestration workloads.',
    'বাংলা অনুচ্ছেদটিতে কোড়া লেখা আরও কিছু বিবরণ দেওয়া হয়েছে এখানে।',
  ];

  it('returns -1 for null/empty segment', () => {
    expect(findActiveParagraph(paragraphs, null)).toBe(-1);
    expect(findActiveParagraph(paragraphs, '   ')).toBe(-1);
  });

  it('finds the paragraph containing the segment prefix words', () => {
    expect(findActiveParagraph(paragraphs, 'SupremeAI Core handles high')).toBe(1);
    expect(findActiveParagraph(paragraphs, 'বাংলা অনুচ্ছেদটিতে কোড়া')).toBe(2);
  });

  it('matches despite markdown symbols and punctuation in the paragraph', () => {
    const md = ['# Title', '', 'The **quick** brown [fox](https://x.test) jumps.'];
    const parts = splitReadingParagraphs(md.join('\n'));
    expect(findActiveParagraph(parts, 'the quick brown fox')).toBe(1);
  });

  it('matches a short segment (fewer than 8 words)', () => {
    expect(findActiveParagraph(paragraphs, 'quick brown fox')).toBe(0);
  });

  it('returns -1 when the segment does not occur in any paragraph', () => {
    expect(findActiveParagraph(paragraphs, 'entirely different words here now')).toBe(-1);
  });
});
