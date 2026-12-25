import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateChatImage } from './chatImageService';

describe('generateChatImage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts prompt/aspect and returns the data URL', async () => {
    let sentBody = '';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      sentBody = String(init?.body ?? '');
      return Response.json({
        dataUrl: 'data:image/png;base64,aGVsbG8=',
        mimeType: 'image/png',
        model: 'gemini-2.5-flash-image',
      });
    });

    const result = await generateChatImage({ prompt: 'a flower', aspectRatio: '9:16' });
    expect(result.dataUrl).toContain('base64');
    expect(result.model).toBe('gemini-2.5-flash-image');
    expect(JSON.parse(sentBody)).toEqual({ prompt: 'a flower', aspectRatio: '9:16' });
  });

  it('throws the honest server error so callers can fall back', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ error: 'Image generation is not configured on the server.' }, { status: 503 })
    );
    await expect(generateChatImage({ prompt: 'a flower' })).rejects.toThrow('not configured');
  });
});
