import { describe, expect, it, vi } from 'vitest';
import {
  extractMemoriesFromInboxMessage,
  extractMemoriesFromInboxMessageSmart,
  type InboxMessageParams,
} from './inboxMemoryExtractor';
import type { SavedMemory } from '../services/userMemoryService';

/**
 * বাংলা মন্তব্য: LLM-first inbox extraction — classifier injected, তাই
 * fetch mock ছাড়াই semantic path যাচাই হয়; ব্যর্থ হলে sync keyword
 * path-এর হুবহু fallback নিশ্চিত করা হয়।
 */
const BASE: InboxMessageParams = {
  channel: 'Gmail',
  sender: 'Tanvir Ahmed',
  subject: 'Q4 numbers',
  messageId: 'gm_1',
  body: 'Could you put together the quarterly numbers before we speak on Friday?',
};

function existingMemory(content: string): SavedMemory {
  return {
    id: 'mem_existing',
    content,
    kind: 'fact',
    source: 'chatgpt',
    sourceRef: null,
    createdBy: 'user',
    status: 'confirmed',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

describe('extractMemoriesFromInboxMessageSmart', () => {
  it('discovers a paraphrased task the keyword templates miss', async () => {
    const classify = vi.fn(async () =>
      [
        '```json',
        JSON.stringify([
          {
            content: 'Tanvir Ahmed asked to put together the quarterly numbers before Friday',
            kind: 'task',
          },
        ]),
        '```',
      ].join('\n')
    );
    const result = await extractMemoriesFromInboxMessageSmart(BASE, classify);
    expect(classify).toHaveBeenCalledTimes(1);
    expect(result.some((c) => c.kind === 'task' && c.content.includes('quarterly'))).toBe(true);
    expect(result[0]?.kind).toBe('contact');
    expect(result[0]?.sourceRef).toBe('Gmail:gm_1');
  });

  it('LLM kind wins over the keyword classification', async () => {
    const params: InboxMessageParams = {
      ...BASE,
      body: 'We decided to launch the enterprise tier at forty nine dollars.',
    };
    const classify = vi.fn(async () =>
      JSON.stringify([
        { content: 'Launch pricing is set at $49 for the enterprise tier', kind: 'fact' },
      ])
    );
    const result = await extractMemoriesFromInboxMessageSmart(params, classify);
    expect(result.map((c) => c.kind)).toContain('fact');
    expect(result.map((c) => c.kind)).not.toContain('decision');
  });

  it('drops kinds outside the inbox whitelist', async () => {
    const classify = vi.fn(async () =>
      JSON.stringify([
        { content: 'A perfectly valid length piece of text', kind: 'doc_chunk' },
        { content: 'Sender prefers short bullet updates', kind: 'preference' },
      ])
    );
    const result = await extractMemoriesFromInboxMessageSmart(BASE, classify);
    expect(result.map((c) => c.kind)).not.toContain('doc_chunk');
    expect(result.map((c) => c.kind)).toContain('preference');
  });

  it('falls back to the exact sync keyword result when the classifier throws', async () => {
    const sync = extractMemoriesFromInboxMessage(BASE);
    const result = await extractMemoriesFromInboxMessageSmart(BASE, async () => {
      throw new Error('gateway down');
    });
    expect(result).toEqual(sync);
  });

  it('falls back on malformed JSON and on an empty LLM array', async () => {
    const sync = extractMemoriesFromInboxMessage(BASE);
    expect(await extractMemoriesFromInboxMessageSmart(BASE, async () => 'not json at all')).toEqual(
      sync
    );
    expect(await extractMemoriesFromInboxMessageSmart(BASE, async () => '[]')).toEqual(sync);
  });

  it('falls back when every LLM item is already saved (dedupe)', async () => {
    const content = 'Tanvir Ahmed asked to put together the quarterly numbers before Friday';
    const params: InboxMessageParams = { ...BASE, existingMemories: [existingMemory(content)] };
    const sync = extractMemoriesFromInboxMessage(params);
    const result = await extractMemoriesFromInboxMessageSmart(params, async () =>
      JSON.stringify([{ content, kind: 'task' }])
    );
    expect(result).toEqual(sync);
  });

  it('returns the sync result when no classifier is injected', async () => {
    const sync = extractMemoriesFromInboxMessage(BASE);
    expect(await extractMemoriesFromInboxMessageSmart(BASE)).toEqual(sync);
  });
});
