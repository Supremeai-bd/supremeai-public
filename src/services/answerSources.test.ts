import { describe, expect, it } from 'vitest';
import {
  buildCollectedGrounding,
  detectQuestionSignals,
  executeAnswerSourcePlan,
  fallbackAnswerSourcePlan,
  presentCollectedLocally,
  questionTerms,
  sanitizeAnswerSources,
  type AnswerSourceContext,
} from './answerSources';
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

const PROFILE: UserMemoryProfile = {
  preferredLanguage: 'bn',
  recentTopics: ['image-generation', 'news'],
  interactionCount: 42,
  developerAffinityScore: 3,
  updatedAt: Date.now(),
};

const CTX = (over: Partial<AnswerSourceContext> = {}): AnswerSourceContext => ({
  question: 'what did we discuss about ZXQWIDGET?',
  memories: [mem({}), mem({ id: 'm2', content: 'Lives in Comilla', source: 'claude' })],
  profile: PROFILE,
  sessions: [
    {
      id: 's-old',
      title: 'Export planning',
      messages: [
        { role: 'user', content: 'Can ZXQWIDGET handle 40kg cartons?', timestamp: 1000 },
        {
          role: 'assistant',
          content: 'Yes, the ZXQWIDGET line supports 40kg cartons.',
          timestamp: 2000,
        },
      ],
    },
    {
      id: 's-current',
      title: 'Current chat',
      messages: [
        { role: 'user', content: 'what did we discuss about ZXQWIDGET?', timestamp: 3000 },
      ],
    },
  ],
  currentSessionId: 's-current',
  projects: [
    {
      id: 'p1',
      name: 'ZXQWIDGET Portal',
      description: 'Export dashboard',
      language: 'TypeScript',
    },
    { id: 'p2', name: 'Bakery Site', description: 'Cafe menu', language: 'HTML' },
  ],
  ...over,
});

describe('detectQuestionSignals — generic features, no phrase templates', () => {
  it('recognises the reported question in EN/BN/Banglish', () => {
    expect(detectQuestionSignals('what do u know about me').selfKnowledge).toBe(true);
    expect(detectQuestionSignals('What do you remember about me?').selfKnowledge).toBe(true);
    expect(detectQuestionSignals('আমার সম্পর্কে কী জানো?').selfKnowledge).toBe(true);
    expect(detectQuestionSignals('tumi amar ki jano').selfKnowledge).toBe(true);
  });

  it('does not fire on ordinary requests that merely contain first person', () => {
    expect(detectQuestionSignals('give me a poem about the sea').selfKnowledge).toBe(false);
    expect(detectQuestionSignals('মনে রেখো যে আমি চা পছন্দ করি').selfKnowledge).toBe(false);
    expect(detectQuestionSignals('build a landing page for my shop').selfKnowledge).toBe(false);
  });

  it('detects past / project / temporal references', () => {
    expect(detectQuestionSignals('what did we discuss about the invoice?').pastRef).toBe(true);
    expect(detectQuestionSignals('আমার প্রজেক্টটা কেমন চলছে?').projectRef).toBe(true);
    expect(detectQuestionSignals('what is the weather today?').temporalRef).toBe(true);
    expect(detectQuestionSignals('write a short poem').pastRef).toBe(false);
  });
});

describe('fallbackAnswerSourcePlan + sanitizeAnswerSources', () => {
  it('routes by signal type', () => {
    expect(fallbackAnswerSourcePlan('what do u know about me')).toEqual(['memories', 'profile']);
    expect(fallbackAnswerSourcePlan('what did we discuss about the invoice?')).toContain('history');
    expect(fallbackAnswerSourcePlan('show my project list')).toContain('projects');
    expect(fallbackAnswerSourcePlan('what is the weather today?')).toContain('web');
    expect(fallbackAnswerSourcePlan('write a haiku about rain')).toEqual([]);
  });

  it('sanitizes analyzer output: absent -> null, unknown ids dropped, order normalized', () => {
    expect(sanitizeAnswerSources(undefined)).toBeNull();
    expect(sanitizeAnswerSources('memories')).toBeNull();
    expect(sanitizeAnswerSources(['history', 'bogus', 'memories', 'history'])).toEqual([
      'memories',
      'history',
    ]);
    expect(sanitizeAnswerSources([])).toEqual([]);
  });
});

describe('questionTerms', () => {
  it('keeps content terms and drops stopwords in EN/BN/Banglish', () => {
    expect(questionTerms('what did we discuss about ZXQWIDGET?')).toEqual(['zxqwidget']);
    expect(questionTerms('আমার সম্পর্কে কী জানো?')).toEqual([]);
    expect(questionTerms('Tell me about Comilla weather today')).toContain('comilla');
  });
});

describe('executeAnswerSourcePlan', () => {
  it('collects matching history from OTHER sessions, never the current one', () => {
    const collected = executeAnswerSourcePlan(['history'], CTX());
    expect(collected).toHaveLength(1);
    expect(collected[0].source).toBe('history');
    expect(collected[0].items.join('\n')).toContain('ZXQWIDGET');
    expect(collected[0].items.join('\n')).toContain('Export planning');
    expect(collected[0].items.join('\n')).not.toContain('what did we discuss');
  });

  it('memories: scored when terms match, wholesale only for self-knowledge questions', () => {
    const scored = executeAnswerSourcePlan(
      ['memories'],
      CTX({ question: 'do you remember that I live in Comilla?' })
    );
    expect(scored[0]?.items.join('\n')).toContain('Lives in Comilla');
    expect(scored[0]?.items.join('\n')).not.toContain('Prefers Bangla answers');

    const wholesale = executeAnswerSourcePlan(
      ['memories', 'profile'],
      CTX({ question: 'what do u know about me' })
    );
    const joined = wholesale.map((c) => c.items.join('\n')).join('\n');
    expect(joined).toContain('Prefers Bangla answers');
    expect(joined).toContain('image-generation');
  });

  it('projects: only term-matching projects are collected', () => {
    const collected = executeAnswerSourcePlan(['projects'], CTX());
    expect(collected[0]?.items.join('\n')).toContain('ZXQWIDGET Portal');
    expect(collected[0]?.items.join('\n')).not.toContain('Bakery Site');
  });

  it('recipe extraTerms let collectors match synonyms the question never used', () => {
    const collected = executeAnswerSourcePlan(
      ['memories'],
      CTX({ question: 'where do I live?', extraTerms: ['comilla'] })
    );
    expect(collected[0]?.items.join('\n')).toContain('Lives in Comilla');
  });

  it('web is planned but never collected client-side', () => {
    expect(executeAnswerSourcePlan(['web'], CTX())).toEqual([]);
  });
});

describe('grounding + local presenter', () => {
  it('builds a labelled grounding block, undefined when nothing collected', () => {
    expect(buildCollectedGrounding([])).toBeUndefined();
    const grounding = buildCollectedGrounding(executeAnswerSourcePlan(['history'], CTX()));
    expect(grounding).toContain("[INFORMATION COLLECTED FROM THE USER'S OWN DATA");
    expect(grounding).toContain('[Source: Past conversations]');
    expect(grounding).toContain('ZXQWIDGET');
  });

  it('presents collected info locally in EN and BN, grouped by source', () => {
    const collected = executeAnswerSourcePlan(['memories', 'history'], CTX());
    const en = presentCollectedLocally(collected, 'en');
    expect(en).toContain('Here is what I found in your own data');
    expect(en).toContain('Past conversations:');
    expect(en).toContain('ZXQWIDGET');

    const bn = presentCollectedLocally(
      executeAnswerSourcePlan(['memories'], CTX({ question: 'what do u know about me' })),
      'bn'
    );
    expect(bn).toContain('আমি তোমার নিজের ডাটা থেকে যা পেয়েছি');
    expect(bn).toContain('সেভ করা memory:');
    expect(bn).toContain('Prefers Bangla answers');
  });
});
