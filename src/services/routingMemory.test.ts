import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clearRoutingMemory,
  extractSourceRecipe,
  findRoutingRecipe,
  loadRoutingMemory,
  recordRoutingOutcome,
  recordRoutingRecipe,
  routingSignature,
} from './routingMemory';

/**
 * বাংলা মন্তব্য: Tiny AI-এর routing memory — teacher-এর recipe unverified হিসেবে
 * জমে, successful reuse-এ verified হয় (self-learning loop)।
 */
describe('routing memory lifecycle', () => {
  beforeEach(() => {
    localStorage.clear();
    clearRoutingMemory();
  });
  afterEach(() => clearRoutingMemory());

  it('records an unverified recipe and finds it again by signature (word order free)', () => {
    const entry = recordRoutingRecipe({
      question: 'what did we discuss about ZXQWIDGET?',
      sources: ['history'],
      strategy: 'Past chats recorded the ZXQWIDGET export tests.',
      terms: ['zxqwidget', 'export'],
      confidence: 0.9,
    });
    expect(entry.status).toBe('unverified');

    // same content terms, different phrasing/order -> exact signature hit
    const found = findRoutingRecipe('tell me about ZXQWIDGET — did we discuss it?');
    expect(found?.id).toBe(entry.id);
    expect(found?.sources).toEqual(['history']);
  });

  it('finds by term overlap + signal similarity for related questions', () => {
    recordRoutingRecipe({
      question: 'do you remember where I live?',
      sources: ['memories'],
      strategy: 'The home city is saved as a memory.',
      terms: ['comilla'],
    });
    const found = findRoutingRecipe('where do I live?');
    expect(found?.sources).toEqual(['memories']);
    expect(findRoutingRecipe('what is the capital of France?')).toBeNull();
  });

  it('upserts by signature: sources/terms merge, uses preserved', () => {
    const first = recordRoutingRecipe({
      question: 'what did we discuss about ZXQWIDGET?',
      sources: ['history'],
      strategy: 'v1',
      terms: ['export'],
    });
    recordRoutingOutcome(first.id, true);
    const second = recordRoutingRecipe({
      question: 'ZXQWIDGET — what did we discuss?',
      sources: ['memories'],
      strategy: 'v2 better',
      terms: ['cartons'],
      confidence: 0.95,
    });
    expect(second.id).toBe(first.id);
    expect(second.sources).toEqual(expect.arrayContaining(['history', 'memories']));
    expect(second.terms).toEqual(expect.arrayContaining(['export', 'cartons']));
    expect(second.successes).toBe(1);
    expect(loadRoutingMemory()).toHaveLength(1);
  });

  it('promotes unverified -> verified after repeated successful reuse only', () => {
    const entry = recordRoutingRecipe({
      question: 'what is my current project stack?',
      sources: ['projects'],
      strategy: 'Project cards list the stack.',
    });
    recordRoutingOutcome(entry.id, true);
    expect(loadRoutingMemory()[0].status).toBe('unverified');
    recordRoutingOutcome(entry.id, false);
    expect(loadRoutingMemory()[0].status).toBe('unverified');
    recordRoutingOutcome(entry.id, true);
    const after = loadRoutingMemory()[0];
    expect(after.status).toBe('verified');
    expect(after.uses).toBe(3);
    expect(after.successes).toBe(2);
  });

  it('tolerates corrupt storage', () => {
    localStorage.setItem('supremeai_routing_memory_v1', '{not json');
    expect(loadRoutingMemory()).toEqual([]);
    expect(findRoutingRecipe('anything at all here')).toBeNull();
  });

  it('signature is stable for rephrasings with the same terms+signals', () => {
    expect(routingSignature('what did we discuss about ZXQWIDGET?')).toBe(
      routingSignature('tell me about ZXQWIDGET — did we discuss it?')
    );
  });
});

describe('extractSourceRecipe', () => {
  it('parses the fenced block and strips it from the visible answer', () => {
    const text = [
      'The ZXQWIDGET supports 40kg cartons.',
      '',
      '```supreme-source-recipe',
      JSON.stringify({
        sources: ['history', 'bogus'],
        strategy: 'Past chats recorded the ZXQWIDGET tests.',
        terms: ['ZXQWIDGET', 'cartons'],
        confidence: 0.9,
      }),
      '```',
    ].join('\n');
    const { recipe, cleanText } = extractSourceRecipe(text);
    expect(recipe?.sources).toEqual(['history']);
    expect(recipe?.terms).toEqual(['zxqwidget', 'cartons']);
    expect(recipe?.confidence).toBe(0.9);
    expect(cleanText).toBe('The ZXQWIDGET supports 40kg cartons.');
  });

  it('strips malformed blocks too, but leaves plain answers untouched', () => {
    const bad = 'Answer.\n\n```supreme-source-recipe\n{not json}\n```';
    const stripped = extractSourceRecipe(bad);
    expect(stripped.recipe).toBeNull();
    expect(stripped.cleanText).toBe('Answer.');

    const plain = extractSourceRecipe('Just an answer, no recipe.');
    expect(plain.recipe).toBeNull();
    expect(plain.cleanText).toBe('Just an answer, no recipe.');
  });
});
