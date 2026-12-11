// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildGeminiGenerateConfig,
  buildGeminiPartsFromMessage,
  buildOpenAiVisionMessages,
  messageHasActualImage,
  resolveUpstreamGeminiModel,
  type IncomingChatMessage,
} from './promptBuilder';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('vision prompt builder', () => {
  it('builds Gemini parts from text, images, and readable attachments without duplicating inline data', () => {
    const message: IncomingChatMessage = {
      role: 'user',
      content: [
        { type: 'text', text: 'Describe this image.' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG}` } },
      ],
      attachments: [
        { data: PNG, mimeType: 'image/png', name: 'duplicate.png' },
        {
          data: Buffer.from('notes from a file').toString('base64'),
          mimeType: 'text/plain',
          name: 'notes.txt',
        },
      ],
    };

    const parts = buildGeminiPartsFromMessage(message);

    expect(parts[0]).toEqual({ text: 'Describe this image.' });
    expect(parts.filter((part) => part.inlineData)).toHaveLength(1);
    expect(parts.some((part) => part.text?.includes('[ATTACHED FILE: notes.txt]'))).toBe(true);
  });

  it('maps supported roles and attachments to OpenAI-compatible vision messages', () => {
    const messages = buildOpenAiVisionMessages(
      [
        {
          role: 'user',
          content: 'What is shown?',
          attachment: { data: PNG, mimeType: 'image/png' },
        },
        { role: 'assistant', content: 'I can help.' },
        { role: 'tool', content: 'not forwarded' },
      ],
      'System prompt'
    );

    expect(messages).toEqual([
      { role: 'system', content: 'System prompt' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'What is shown?' },
          { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG}` } },
        ],
      },
      { role: 'assistant', content: 'I can help.' },
    ]);
  });

  it('detects actual image payloads and keeps model-specific generation defaults', () => {
    expect(messageHasActualImage({ attachments: [{ data: PNG, mimeType: 'image/png' }] })).toBe(
      true
    );
    expect(
      messageHasActualImage({ attachments: [{ data: 'dGV4dA==', mimeType: 'text/plain' }] })
    ).toBe(false);

    expect(resolveUpstreamGeminiModel('supreme-spark')).toBe('gemini-2.5-flash');
    expect(
      buildGeminiGenerateConfig('system', 'supreme-core', { thinking_level: 'XHIGH' })
        .thinkingConfig
    ).toEqual({ thinkingBudget: 16384 });
  });
});
