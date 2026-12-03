// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { executeSttProviderCascade, normalizeAudioInput } from './audioTranscription';

describe('Gemini speech fallback models', () => {
  it('falls back from Flash to Pro without exposing keys in URLs', async () => {
    const audio = normalizeAudioInput('data:audio/webm;base64,AQIDBA==');
    if (!audio.ok) throw new Error(audio.error);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(
        Response.json({ candidates: [{ content: { parts: [{ text: 'Hello' }] } }] })
      );
    const result = await executeSttProviderCascade({
      audio: audio.value,
      keys: { groqKeys: [], openaiKeys: [], geminiKeys: ['test-gemini-key'] },
      fetchImpl,
    });
    expect(result).toMatchObject({
      ok: true,
      source: 'gemini',
      model: 'gemini-2.5-pro',
      transcript: 'Hello',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
      '/v1beta/models/gemini-2.5-flash:generateContent',
      '/v1beta/models/gemini-2.5-pro:generateContent',
    ]);
    for (const [url, init] of fetchImpl.mock.calls) {
      expect(new URL(String(url)).search).toBe('');
      expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('test-gemini-key');
    }
  });
});
