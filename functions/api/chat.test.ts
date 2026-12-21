// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { onRequest } from './chat';

describe('chat request validation', () => {
  it('preserves valid multimodal content and supplies the default role and model', async () => {
    using fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ choices: [{ message: { content: 'A reply' } }] }));
    const content = [{ type: 'text', text: 'Hello' }];
    const response = await onRequest({
      env: { SUPREMEAI_BACKEND_URL: 'https://backend.example.test' },
      request: new Request('https://example.test/api/chat', {
        method: 'POST',
        headers: { Authorization: 'Bearer test-user-session' },
        body: JSON.stringify({ messages: [{ content }], systemInstruction: ' Be brief. ' }),
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ text: 'A reply', model: 'supreme-spark' });
    const sentBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(sentBody).toMatchObject({
      messages: [
        { role: 'system', content: expect.stringContaining('Be brief.') },
        { role: 'user', content },
      ],
    });
    expect(sentBody.messages[0].content).toContain('[RUNTIME CONTEXT]');
    expect(sentBody.messages[0].content).toContain('Banglish');
  });

  it.each([
    '{',
    'null',
    '[]',
    '{}',
    '{"messages":[]}',
    '{"messages":[null]}',
    '{"messages":[{"content":[null]}]}',
    '{"messages":[{"content":"hello","role":123}]}',
    '{"messages":[{"content":"hello"}],"systemInstruction":42}',
    '{"messages":[{"content":"hello"}],"groundingContext":{}}',
  ])('returns 400 before calling the gateway for %s', async (body) => {
    using fetchSpy = vi.spyOn(globalThis, 'fetch');
    const response = await onRequest({
      request: new Request('https://example.test/api/chat', { method: 'POST', body }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: expect.any(String) });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('injects extractedText attachment grounding and runs MoA critic verification for supreme-deep', async () => {
    let callNum = 0;
    using fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      callNum += 1;
      return Response.json({
        choices: [
          {
            message: {
              content: callNum === 1 ? 'Draft answer' : 'Refined verified answer',
            },
          },
        ],
      });
    });

    const response = await onRequest({
      env: { SUPREMEAI_BACKEND_URL: 'https://backend.example.test' },
      request: new Request('https://example.test/api/chat', {
        method: 'POST',
        headers: { Authorization: 'Bearer test-user-session' },
        body: JSON.stringify({
          model: 'supreme-deep',
          messages: [
            {
              role: 'user',
              content: 'Summarize attached CSV',
              attachment: {
                name: 'metrics.csv',
                mimeType: 'text/csv',
                data: '',
                extractedText: 'Dataset Summary: 10 rows',
              },
            },
          ],
        }),
      }),
    });

    expect(response.status).toBe(200);
    const json = (await response.json()) as { text: string; moaVerified?: boolean };
    expect(json.text).toBe('Refined verified answer');
    expect(json.moaVerified).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const firstPayload = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(JSON.stringify(firstPayload.messages)).toContain('Dataset Summary: 10 rows');
  });
});
