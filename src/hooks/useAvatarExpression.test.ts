import { describe, expect, it } from 'vitest';
import { analyzeAvatarExpression } from './useAvatarExpression';

describe('analyzeAvatarExpression (structural signals)', () => {
  it('keeps connecting and empty states unchanged', () => {
    expect(analyzeAvatarExpression('anything', { isConnecting: true })).toMatchObject({
      expression: 'thinking',
      intensity: 0.65,
      matchedKeywords: ['connecting'],
    });
    expect(analyzeAvatarExpression('')).toMatchObject({ expression: 'neutral', intensity: 0 });
    expect(analyzeAvatarExpression('', { isStreaming: true })).toMatchObject({
      expression: 'thinking',
      matchedKeywords: ['streaming-init'],
    });
  });

  it('reads celebration from emoji and exclamation energy, in any language', () => {
    const emoji = analyzeAvatarExpression('All done 🎉🎉');
    expect(emoji.expression).toBe('joyful');
    expect(emoji.matchedKeywords).toContain('emoji');

    const bn = analyzeAvatarExpression('হয়ে গেছে!');
    expect(bn.expression).toBe('joyful');
    expect(bn.matchedKeywords).toContain('exclamations');

    const excited = analyzeAvatarExpression('It works!!');
    expect(excited.expression).toBe('joyful');
    expect(excited.matchedKeywords).toContain('excited-punctuation');
  });

  it('never counts ASCII digits as emoji', () => {
    const result = analyzeAvatarExpression('42% faster across 12 rows in 300ms');
    expect(result.expression).not.toBe('joyful');
    expect(result.expression).toBe('analytical');
    expect(result.matchedKeywords).toContain('numeric-metrics');
  });

  it('reads code fences and identifier density as analytical', () => {
    const fenced = analyzeAvatarExpression('```ts\nconst data = fetchData("/api/users");\n```');
    expect(fenced.expression).toBe('analytical');
    expect(fenced.matchedKeywords).toContain('code-fence');

    const identifiers = analyzeAvatarExpression(
      'The useAvatarExpression hook in LiveVoicePanel.tsx cut latency by 42%'
    );
    expect(identifiers.expression).toBe('analytical');
    expect(identifiers.matchedKeywords).toContain('identifier-dense');
  });

  it('reads markdown structure and acronym density as analytical', () => {
    const md = analyzeAvatarExpression('# Summary\n- first point\n- second point\n- third point');
    expect(md.expression).toBe('analytical');
    expect(md.matchedKeywords).toContain('markdown-structure');

    const acronyms = analyzeAvatarExpression('The HTTP API uses JSON over TLS with CORS enabled.');
    expect(acronyms.expression).toBe('analytical');
    expect(acronyms.matchedKeywords).toContain('acronym-dense');
  });

  it('reads questions, ellipsis and streaming mid-sentence as thinking', () => {
    const question = analyzeAvatarExpression('How does this work?');
    expect(question.expression).toBe('thinking');
    expect(question.matchedKeywords).toContain('question-marks');

    const ellipsis = analyzeAvatarExpression('Let me see...');
    expect(ellipsis.expression).toBe('thinking');
    expect(ellipsis.matchedKeywords).toContain('ellipsis');

    const streaming = analyzeAvatarExpression('Let me look into the deployment pipeline status', {
      isStreaming: true,
    });
    expect(streaming.expression).toBe('thinking');
    expect(streaming.matchedKeywords).toContain('streaming-mid-sentence');
  });

  it('keeps plain prose neutral even when it discusses technical topics', () => {
    // Intentional Tier-2 tradeoff: topic vocabulary no longer drives the
    // avatar; only structure (code, markdown, metrics, identifiers) does.
    const prose = analyzeAvatarExpression(
      'The database query latency metrics improved after the refactor.'
    );
    expect(prose.expression).toBe('neutral');
    expect(prose.matchedKeywords).toEqual([]);
  });

  it('prioritizes analytical over joyful when both code and emoji are present', () => {
    const mixed = analyzeAvatarExpression('```ts\nconst x = 1;\n```\nDone 🎉');
    expect(mixed.expression).toBe('analytical');
    expect(mixed.matchedKeywords).toContain('code-fence');
  });
});
