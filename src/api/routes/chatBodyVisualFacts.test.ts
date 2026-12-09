// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { validateChatBody } from './chat';

describe('validateChatBody — measured image facts', () => {
  it('accepts visualFacts on an image attachment (client-computed pixel facts)', () => {
    const out = validateChatBody({
      messages: [
        {
          role: 'user',
          content: 'describe',
          attachment: {
            name: 'a.png',
            mimeType: 'image/png',
            data: 'data:image/png;base64,AAA=',
            visualFacts: '[MEASURED IMAGE FACTS] dominant #102040',
          },
        },
      ],
    });
    expect(out.ok).toBe(true);
  });

  it('rejects a non-string visualFacts instead of silently dropping it', () => {
    const out = validateChatBody({
      messages: [
        {
          role: 'user',
          content: 'describe',
          attachment: { name: 'a.png', mimeType: 'image/png', data: 'x', visualFacts: { bad: 1 } },
        },
      ],
    });
    expect(out.ok).toBe(false);
  });
});
