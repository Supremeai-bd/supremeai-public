// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UsageRecord } from './usageLedger';
import { executeFreeVisionCascade, visionCooldownRegistry } from './geminiVision';

const visionMockState = vi.hoisted(() => ({ failModels: [] as string[] }));

vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  return {
    ...actual,
    GoogleGenAI: class {
      models = {
        generateContentStream: async ({ model }: { model?: string }) => {
          if (model && visionMockState.failModels.includes(model)) {
            throw new Error('429 resource exhausted');
          }
          return (async function* () {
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
          })();
        },
      };
    },
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  visionCooldownRegistry.clear();
  visionMockState.failModels = [];
});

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
      requestId: '22222222-2222-4222-8222-222222222222',
      usageSink: { insert: (record) => void records.push(record) },
      userId: 'verified-user-1',
      conversationId: 'session-1',
      tier: 'Pro',
    });

    expect(frames.join('')).toContain('a visible object');
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      requestId: '22222222-2222-4222-8222-222222222222',
      attemptIndex: 1,
      attemptKind: 'vision_candidate',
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

  it('correlates failed and successful vision candidates in attempt order', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-vision-key');
    vi.stubEnv('GEMINI_VISION_MODEL', 'gemini-2.5-pro');
    vi.stubEnv('GEMINI_FALLBACK_VISION_MODEL', 'gemini-2.5-flash');
    vi.stubEnv('GROQ_API_KEY', '');
    vi.stubEnv('OPENROUTER_API_KEY', '');
    vi.stubEnv('CLOUDFLARE_ACCOUNT_ID', '');
    vi.stubEnv('CLOUDFLARE_API_TOKEN', '');
    visionMockState.failModels = ['gemini-2.5-pro'];

    const records: UsageRecord[] = [];
    const res = {
      headersSent: false,
      writableEnded: false,
      setHeader: vi.fn(),
      flushHeaders: vi.fn(),
      write: vi.fn(() => true),
      end: vi.fn(() => {
        res.writableEnded = true;
        return res;
      }),
    };

    await executeFreeVisionCascade({
      messages: [{ role: 'user', content: 'Describe this image.' }],
      combinedSystem: 'Describe the image.',
      resolvedModel: 'supreme-core',
      tuning: {},
      imageCount: 1,
      effectiveThinkingLevel: 'MEDIUM',
      res: res as never,
      requestId: '33333333-3333-4333-8333-333333333333',
      startingAttemptIndex: 2,
      usageSink: { insert: (record) => void records.push(record) },
    });

    expect(records).toHaveLength(2);
    expect(records.map((record) => record.attemptIndex)).toEqual([2, 3]);
    expect(records.map((record) => record.requestId)).toEqual([
      '33333333-3333-4333-8333-333333333333',
      '33333333-3333-4333-8333-333333333333',
    ]);
    expect(records.map((record) => record.servedEngine)).toEqual([
      'gemini-2.5-pro',
      'gemini-2.5-flash',
    ]);
    expect(records.map((record) => record.outcome)).toEqual(['error:quota_rate_limit', 'ok']);
    expect(records.every((record) => record.attemptKind === 'vision_candidate')).toBe(true);
  });
});
