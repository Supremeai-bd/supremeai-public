// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UsageRecord } from './usageLedger';
import { executeFreeVisionCascade } from './geminiVision';

vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  return {
    ...actual,
    GoogleGenAI: class {
      models = {
        generateContentStream: async () =>
          (async function* () {
            yield {
              text: 'a visible object',
              usageMetadata: {
                promptTokenCount: 15,
                candidatesTokenCount: 9,
                totalTokenCount: 24,
                thoughtsTokenCount: 2,
              },
              candidates: [],
            };
          })(),
      };
    },
  };
});

afterEach(() => vi.unstubAllEnvs());

describe('free vision cascade usage ledger', () => {
  it('writes the actual candidate engine and measured Gemini tokens', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-vision-key');
    vi.stubEnv('GEMINI_VISION_MODEL', 'gemini-2.5-pro');
    vi.stubEnv('GEMINI_FALLBACK_VISION_MODEL', 'gemini-2.5-flash');
    vi.stubEnv('GROQ_API_KEY', '');
    vi.stubEnv('OPENROUTER_API_KEY', '');
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', '');
    vi.stubEnv('CLOUDFLARE_API_TOKEN', '');

    const records: UsageRecord[] = [];
    const frames: string[] = [];
    const res = {
      headersSent: false,
      writableEnded: false,
      setHeader: vi.fn(),
      flushHeaders: vi.fn(),
      write: vi.fn((frame: string) => {
        frames.push(frame);
        return true;
      }),
      end: vi.fn(() => {
        res.writableEnded = true;
        return res;
      }),
    };

    await executeFreeVisionCascade({
      messages: [{ role: 'user', content: 'What is in this image?' }],
      combinedSystem: 'Describe the image.',
      resolvedModel: 'supreme-core',
      tuning: {},
      imageCount: 1,
      effectiveThinkingLevel: 'MEDIUM',
      res: res as never,
      usageSink: { insert: (record) => void records.push(record) },
      userId: 'verified-user-1',
      conversationId: 'session-1',
      tier: 'Pro',
    });

    expect(frames.join('')).toContain('a visible object');
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      userId: 'verified-user-1',
      conversationId: 'session-1',
      tier: 'Pro',
      requestedBrand: 'supreme-core',
      servedEngine: 'gemini-2.5-pro',
      promptTokens: 15,
      candidateTokens: 9,
      thoughtTokens: 2,
      outcome: 'ok',
    });
  });
});
