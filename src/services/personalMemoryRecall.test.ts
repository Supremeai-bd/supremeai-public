import { describe, expect, it } from 'vitest';
import {
  buildLocalPersonalRecallAnswer,
  buildPersonalRecallGrounding,
  detectPersonalMemoryQuestion,
} from './personalMemoryRecall';
import type { SavedMemory } from './userMemoryService';
import type { UserMemoryProfile } from './intentOrchestrator';

const mem = (over: Partial<SavedMemory>): SavedMemory => ({
  id: 'm1',
  content: 'Prefers Bangla answers',
  kind: 'preference',
  source: 'chatgpt',
  sourceRef: null,
  createdBy: 'user',
  status: 'confirmed',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  ...over,
});

const profile = (over: Partial<UserMemoryProfile> = {}): UserMemoryProfile => ({
  preferredLanguage: 'bn',
  recentTopics: ['image-generation', 'news'],
  interactionCount: 42,
  developerAffinityScore: 3,
  updatedAt: Date.now(),
  ...over,
});

describe('detectPersonalMemoryQuestion', () => {
  it('matches the reported question and EN/BN/Banglish variants', () => {
    expect(detectPersonalMemoryQuestion('what do u know about me')).toBe(true);
    expect(detectPersonalMemoryQuestion('What do you know about me?')).toBe(true);
    expect(detectPersonalMemoryQuestion('tell me everything you remember about me')).toBe(true);
    expect(detectPersonalMemoryQuestion('আমার সম্পর্কে কী জানো?')).toBe(true);
    expect(detectPersonalMemoryQuestion('তুমি আমার সম্পর্কে কী মনে রেখেছো?')).toBe(true);
    expect(detectPersonalMemoryQuestion('amar somporke ki jano')).toBe(true);
    expect(detectPersonalMemoryQuestion('tumi amar ki jano')).toBe(true);
  });

  it('does not hijack normal chat or the save-memory command', () => {
    expect(detectPersonalMemoryQuestion('build a landing page for my shop')).toBe(false);
    expect(detectPersonalMemoryQuestion('what is the weather in Comilla?')).toBe(false);
    expect(detectPersonalMemoryQuestion('মনে রেখো যে আমি চা পছন্দ করি')).toBe(false);
    expect(detectPersonalMemoryQuestion('hi')).toBe(false);
  });
});

describe('buildPersonalRecallGrounding', () => {
  it('groups confirmed memories by source and stays honest when empty', () => {
    const grounding = buildPersonalRecallGrounding(
      [
        mem({}),
        mem({ id: 'm2', content: 'Lives in Comilla', source: 'claude' }),
        mem({ id: 'm3', content: 'Candidate only', status: 'candidate' }),
      ],
      profile()
    );
    expect(grounding).toContain('[PERSONAL RECALL');
    expect(grounding).toContain('Saved memories from ChatGPT:');
    expect(grounding).toContain('- Prefers Bangla answers');
    expect(grounding).toContain('Saved memories from Claude:');
    expect(grounding).toContain('- Lives in Comilla');
    expect(grounding).not.toContain('Candidate only');
    expect(grounding).toContain('image-generation');

    const empty = buildPersonalRecallGrounding([], null);
    expect(empty).toContain('No saved memories');
  });
});

describe('buildLocalPersonalRecallAnswer', () => {
  it('composes a grouped local answer in both languages', () => {
    const memories = [mem({}), mem({ id: 'm2', content: 'Lives in Comilla', source: 'claude' })];
    const en = buildLocalPersonalRecallAnswer(memories, profile(), 'en');
    expect(en).toContain("Here's what I know about you");
    expect(en).toContain('ChatGPT:');
    expect(en).toContain('- Prefers Bangla answers');
    expect(en).toContain('Claude:');
    expect(en).toContain('- Lives in Comilla');

    const bn = buildLocalPersonalRecallAnswer(memories, profile(), 'bn');
    expect(bn).toContain('আমি তোমার সম্পর্কে যা জানি');
    expect(bn).toContain('- Lives in Comilla');
  });

  it('gives an honest empty state instead of fabricating memories', () => {
    const en = buildLocalPersonalRecallAnswer([], null, 'en');
    expect(en).toContain("haven't saved anything about you yet");
    const bn = buildLocalPersonalRecallAnswer([], null, 'bn');
    expect(bn).toContain('কিছু সেভ করিনি');
    expect(bn).toContain('AI Memory');
  });
});
