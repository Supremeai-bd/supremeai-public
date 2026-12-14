import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractJsonObjectFromText, generateStoryboardFromIdea } from './aiStoryboardGenerator';

// বাংলা মন্তব্য: AI স্টোরিবোর্ড জেনারেটর (`/api/chat` রেসপন্স পার্সিং ও অফলাইন স্মার্ট টেমপ্লেট ফলব্যাক) টেস্ট।

describe('aiStoryboardGenerator', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('extracts JSON objects from fenced or mixed LLM text', () => {
    const fenced = 'Here is your storyboard:\n```json\n{"brandName":"CAFE","scenes":[]}\n```';
    expect(extractJsonObjectFromText(fenced)).toBe('{"brandName":"CAFE","scenes":[]}');

    const plain = 'Sure! {"brandName":"TEST"} Hope that helps.';
    expect(extractJsonObjectFromText(plain)).toBe('{"brandName":"TEST"}');
  });

  it('parses structured /api/chat JSON responses into normalized VideoProjectSpec', async () => {
    const mockAiSpec = {
      brandName: 'DHAKA BREW',
      campaignTitle: 'Dhaka Brew Launch',
      sloganPrimary: 'PURE ARABICA.',
      sloganSecondary: 'BREWED FRESH.',
      aspectRatio: '9:16',
      musicMood: 'calm',
      scenes: [
        {
          id: 's1',
          title: '01. Hook',
          startSec: 0,
          endSec: 6,
          visualMode: 'product-showcase',
          headline: 'FRESH COFFEE DAILY',
          voiceoverBn: 'প্রতিদিন তাজা কফির স্বাদ নিন ঢাকা ব্রিউতে।',
          accentHex: '#f59e0b',
          secondaryHex: '#fb7185',
        },
      ],
    };

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          text: '```json\n' + JSON.stringify(mockAiSpec) + '\n```',
          model: 'supreme-fast',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const res = await generateStoryboardFromIdea({
      idea: 'ঢাকা ব্রিউ কফি শপের জন্য রিলস বানাও',
      aspectRatio: '9:16',
    });

    expect(res.source).toBe('ai');
    expect(res.spec.brandName).toBe('DHAKA BREW');
    expect(res.spec.scenes).toHaveLength(1);
    expect(res.spec.scenes[0].visualMode).toBe('product-showcase');
  });

  it('falls back gracefully to smart Bangla storyboard when /api/chat returns 503 or fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'provider_not_configured' }), { status: 503 })
    );

    const res = await generateStoryboardFromIdea({
      idea: 'আমাদের নতুন অনলাইন শপ "Bangla Cart"-এর ২৫% ছাড়ের প্রমো ভিডিও',
      aspectRatio: '16:9',
    });

    expect(res.source).toBe('smart-template');
    expect(res.spec.aspectRatio).toBe('16:9');
    expect(res.spec.brandName).toBe('BANGLA CART');
    expect(res.spec.scenes.length).toBeGreaterThanOrEqual(4);
    expect(res.spec.scenes.every((s) => s.voiceoverBn.length > 0)).toBe(true);
  });
});
