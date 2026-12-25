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

  it('falls through to the free tier when the server route is unavailable', async () => {
    const seenUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.startsWith('/api/media/generate-image')) {
        return Response.json({ error: 'not configured' }, { status: 503 });
      }
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0x00]), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    });

    const result = await generateChatImage({ prompt: 'a flower', aspectRatio: '9:16' });
    expect(result.mimeType).toBe('image/jpeg');
    expect(result.dataUrl).toContain('data:image/jpeg;base64,');
    expect(result.model).toContain('free tier');
    expect(seenUrls).toHaveLength(2);
    expect(seenUrls[1]).toContain('image.pollinations.ai/prompt/');
    expect(seenUrls[1]).toContain('width=720&height=1280');
  });

  it('throws the honest server error so callers can fall back', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ error: 'Image generation is not configured on the server.' }, { status: 503 })
    );
    await expect(generateChatImage({ prompt: 'a flower' })).rejects.toThrow('not configured');
  });
});
