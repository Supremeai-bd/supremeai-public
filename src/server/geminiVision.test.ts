// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildGeminiPartsFromMessage,
  buildGeminiGenerateConfig,
  resolveUpstreamGeminiModel,
  isUnmappedBrandEngine,
  buildRouteProvenance,
  resolveBrandEngineProfile,
  buildOpenAiVisionMessages,
  collectGroundingSourcesAndUsage,
  extractGeminiUsageForLedger,
  countImagesInMessages,
  extractSdkErrorMetadata,
  messageHasActualImage,
  messageHasVisionOrAttachment,
  resolveServerAutoModel,
  sanitizeAutoModelIntentHint,
  type IncomingChatMessage,
} from './geminiVision';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const TEXT_B64 = Buffer.from('hello from a file').toString('base64');

describe('geminiVision helpers', () => {
  it('detects images across content parts, attachments and inline parts', () => {
    expect(messageHasActualImage(null)).toBe(false);
    expect(
      messageHasActualImage({ attachments: [{ data: PNG, mimeType: 'image/png', name: 'a.png' }] })
    ).toBe(true);
    expect(
      messageHasActualImage({
        content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${PNG}` } }],
      })
    ).toBe(true);
    expect(messageHasActualImage({ parts: [{ inlineData: { data: PNG } }] })).toBe(true);
    expect(messageHasActualImage({ attachment: { data: TEXT_B64, mimeType: 'text/plain' } })).toBe(
      false
    );
    expect(
      messageHasVisionOrAttachment({ attachment: { data: TEXT_B64, mimeType: 'text/plain' } })
    ).toBe(true);
  });

  it('builds Gemini parts with de-duplicated inline data and decoded text files', () => {
    const msg: IncomingChatMessage = {
      role: 'user',
      content: [
        { type: 'text', text: 'What is this?' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG}` } },
      ],
      attachments: [
        { data: PNG, mimeType: 'image/png', name: 'dup.png' },
        { data: TEXT_B64, mimeType: 'text/plain', name: 'notes.txt' },
        null,
      ],
    };
    const parts = buildGeminiPartsFromMessage(msg);
    expect(parts[0]).toEqual({ text: 'What is this?' });
    expect(parts.filter((p) => p.inlineData)).toHaveLength(1);
    expect(parts.some((p) => p.text?.includes('[ATTACHED FILE: notes.txt]'))).toBe(true);
    expect(buildGeminiPartsFromMessage(undefined)).toEqual([{ text: '' }]);
  });

  /**
   * বাংলা মন্তব্য (root-fix): ক্লায়েন্টে মাপা পিক্সেল-তথ্য (visualFacts) সার্ভারে text part
   * হিসেবে পৌঁছায় — আগে ছবির রঙ/উজ্জ্বলতা/ধরন কিছুই মডেল দেখত না, শুধু "লেখা পড়ো" প্রম্পট।
   */
  it('passes measured pixel facts to both Gemini and OpenAI-style vision payloads', () => {
    const facts =
      '[MEASURED IMAGE FACTS — computed from actual pixels of "sky.png"; use as ground truth, do not re-guess]\n- likely kind: photo\n- dominant palette: #102040 (91%)';
    const msg: IncomingChatMessage = {
      role: 'user',
      content: 'Describe this',
      attachments: [{ data: PNG, mimeType: 'image/png', name: 'sky.png', visualFacts: facts }],
    };

    const geminiParts = buildGeminiPartsFromMessage(msg);
    expect(geminiParts.some((p) => p.text?.includes('MEASURED IMAGE FACTS'))).toBe(true);
    expect(geminiParts.some((p) => p.text?.includes('#102040'))).toBe(true);
    expect(geminiParts.some((p) => p.inlineData?.mimeType === 'image/png')).toBe(true);

    const openAiMsgs = buildOpenAiVisionMessages([msg], 'system');
    const userMsg = openAiMsgs.find((m) => m.role === 'user');
    const textPart = Array.isArray(userMsg?.content)
      ? userMsg.content.find((p) => p.type === 'text')?.text
      : userMsg?.content;
    expect(String(textPart)).toContain('MEASURED IMAGE FACTS');
    expect(String(textPart)).toContain('#102040');
  });

  it('never invents pixel facts for images that have none', () => {
    const msg: IncomingChatMessage = {
      role: 'user',
      content: 'what is here',
      attachments: [{ data: PNG, mimeType: 'image/png', name: 'plain.png' }],
    };
    const parts = buildGeminiPartsFromMessage(msg);
    expect(parts.some((p) => p.text?.includes('MEASURED IMAGE FACTS'))).toBe(false);
  });

  it('counts each distinct image once per message', () => {
    expect(
      countImagesInMessages([
        {
          attachments: [
            { data: PNG, mimeType: 'image/png' },
            { data: PNG, mimeType: 'image/png' },
          ],
        },
        { parts: [{ inlineData: { data: PNG, mimeType: 'image/png' } }] },
        null,
      ])
    ).toBe(2);
  });

  it('maps messages to OpenAI vision format', () => {
    const out = buildOpenAiVisionMessages(
      [
        { role: 'user', content: 'Describe', attachment: { data: PNG, mimeType: 'image/png' } },
        { role: 'assistant', content: 'Sure' },
        { role: 'tool', content: 'ignored' },
      ],
      'SYS'
    );
    expect(out[0]).toEqual({ role: 'system', content: 'SYS' });
    expect(out[1].role).toBe('user');
    expect(Array.isArray(out[1].content) && out[1].content[1]).toEqual({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${PNG}` },
    });
    expect(out[2]).toEqual({ role: 'assistant', content: 'Sure' });
    expect(out).toHaveLength(3);
  });

  it('collects grounding sources and token usage from a stream chunk', () => {
    const sources = new Map<string, { title: string; uri: string }>();
    const usage = collectGroundingSourcesAndUsage(
      {
        candidates: [
          {
            groundingMetadata: {
              groundingChunks: [
                { web: { uri: 'https://example.com/a', title: '' } },
                { web: { uri: 'javascript:alert(1)' } },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4, totalTokenCount: 7 },
      },
      sources,
      null
    );
    expect([...sources.values()]).toEqual([{ title: 'example.com', uri: 'https://example.com/a' }]);
    expect(usage).toEqual({ promptTokens: 3, candidateTokens: 4, totalTokens: 7 });
    expect(collectGroundingSourcesAndUsage(null, sources, usage)).toBe(usage);
  });

  it('keeps unknown raw Gemini usage counters distinct from explicit zero for the ledger', () => {
    expect(extractGeminiUsageForLedger({ promptTokenCount: 0, candidatesTokenCount: 9 })).toEqual({
      promptTokens: 0,
      candidateTokens: 9,
    });
    expect(extractGeminiUsageForLedger({ promptTokenCount: 4 })).toEqual({ promptTokens: 4 });
    expect(extractGeminiUsageForLedger(null)).toBeNull();
  });

  it('reads status and retry-after from SDK, fetch-style and plain errors', () => {
    const withHeaders = Object.assign(new Error('rate limited'), {
      status: 429,
      response: { headers: new Headers({ 'retry-after': '12' }) },
    });
    expect(extractSdkErrorMetadata(withHeaders)).toEqual({
      status: 429,
      retryAfterHeader: '12',
      message: 'rate limited',
    });
    expect(
      extractSdkErrorMetadata({ response: { status: 503, headers: { 'retry-after': '5' } } })
    ).toMatchObject({ status: 503, retryAfterHeader: '5' });
    expect(extractSdkErrorMetadata('boom')).toEqual({
      status: undefined,
      retryAfterHeader: null,
      message: 'boom',
    });
  });

  it('routes vision prompts to the core model in auto mode', () => {
    expect(
      resolveServerAutoModel('auto', [
        { role: 'user', content: 'hi', attachments: [{ data: PNG, mimeType: 'image/png' }] },
      ])
    ).toBe('supreme-core');
    expect(resolveServerAutoModel('auto', [{ role: 'user', content: 'hi' }])).toBe('supreme-spark');
  });

  it('structural multi-part floor keeps substantive prompts off spark', () => {
    // No frame wordlist hits this phrasing; structure alone (3 sentences,
    // a question, >60 chars) must keep it out of the spark tier.
    expect(
      resolveServerAutoModel('auto', [
        {
          role: 'user',
          content:
            'Give me a slug for this heading. Also give me a one-line summary of it? And a title-case variant too please.',
        },
      ])
    ).toBe('supreme-core');
    // Short single-clause prompts still route to spark.
    expect(resolveServerAutoModel('auto', [{ role: 'user', content: 'thanks!' }])).toBe(
      'supreme-spark'
    );
  });

  it('analyzer hint raises the auto tier floor but never lowers it', () => {
    const trivial: Array<{ role: string; content: string }> = [
      { role: 'user', content: 'thanks!' },
    ];
    expect(resolveServerAutoModel('auto', trivial)).toBe('supreme-spark');
    expect(resolveServerAutoModel('auto', trivial, { complexity: 'complex' })).toBe('supreme-deep');
    expect(resolveServerAutoModel('auto', trivial, { needs_web: true })).toBe('supremeai-web');
    expect(resolveServerAutoModel('auto', trivial, { goal: 'deep_research' })).toBe('supreme-deep');
    expect(resolveServerAutoModel('auto', trivial, { complexity: 'medium' })).toBe('supreme-core');
    // Server frame (reason) outranks a modest hint floor — never lowered.
    expect(
      resolveServerAutoModel(
        'auto',
        [{ role: 'user', content: 'explain the security architecture audit and threat model' }],
        { complexity: 'simple' }
      )
    ).toBe('supreme-reason');
    // Explicit client model choice is never overridden by the hint.
    expect(resolveServerAutoModel('supreme-spark', trivial, { complexity: 'complex' })).toBe(
      'supreme-spark'
    );
  });

  it('sanitizes malformed or abstaining analyzer hints to no floor', () => {
    const trivial: Array<{ role: string; content: string }> = [
      { role: 'user', content: 'thanks!' },
    ];
    expect(sanitizeAutoModelIntentHint(null)).toBeUndefined();
    expect(sanitizeAutoModelIntentHint('complex')).toBeUndefined();
    expect(sanitizeAutoModelIntentHint([1, 2])).toBeUndefined();
    expect(sanitizeAutoModelIntentHint({ complexity: 'extreme' })).toBeUndefined();
    expect(sanitizeAutoModelIntentHint({ complexity: 'complex', abstain: true })).toBeUndefined();
    expect(
      sanitizeAutoModelIntentHint({ complexity: 'complex', goal: 'live_web', needs_web: true })
    ).toEqual({ complexity: 'complex', goal: 'live_web', needsWeb: true });
    expect(resolveServerAutoModel('auto', trivial, { complexity: 'complex', abstain: true })).toBe(
      'supreme-spark'
    );
    expect(resolveServerAutoModel('auto', trivial, 'nonsense')).toBe('supreme-spark');
  });
});

/**
 * বাংলা মন্তব্য: **G2 রিগ্রেশন টেস্ট।** আগে `resolveUpstreamGeminiModel` দুটো argument-ই
 * ignore করে সবসময় 'gemini-2.5-pro' দিত — অর্থাৎ ৬টি আলাদা brand (Ultra-Fast → Deep)
 * আসলে একই engine-এ যেত, আর UI-তে ভুল `servedModel` দেখাত। এই টেস্টগুলো ঠিক সেটাই
 * ধরে রাখে: brand আলাদা হলে engine-ও আলাদা, আর ম্যাপিং না থাকলে fail closed।
 */
describe('G2 — brand → engine mapping is real, not a constant (#capability-audit)', () => {
  it('different brands resolve to different engines (the old constant bug)', () => {
    const spark = resolveUpstreamGeminiModel('supreme-spark');
    const core = resolveUpstreamGeminiModel('supreme-core');
    expect(spark).toBe('gemini-2.5-flash');
    expect(core).toBe('gemini-2.5-pro');
    // ★ মূল বাগ: আগে এই দুটো কখনো আলাদা হতো না
    expect(spark).not.toBe(core);
  });

  it('fails closed for an unknown brand instead of silently using pro', () => {
    const engine = resolveUpstreamGeminiModel('totally-made-up-model');
    expect(isUnmappedBrandEngine(engine)).toBe(true);
    expect(engine).not.toBe('gemini-2.5-pro');
  });

  it('reports truthful provenance: servedModel is the engine, requestedBrand is the brand', () => {
    const prov = buildRouteProvenance('supreme-spark');
    expect(prov.servedModel).toBe('gemini-2.5-flash');
    expect(prov.requestedBrand).toBe('supreme-spark');
    expect(prov.engine).toBe('gemini-2.5-flash');
    // ★ আগে servedModel-এ brand-এর নাম যেত, engine ভিন্ন হলেও
    expect(prov.servedModel).not.toBe('supreme-spark');
  });

  it('declares capability profiles that routing can consult', () => {
    const spark = resolveBrandEngineProfile('supreme-spark');
    const deep = resolveBrandEngineProfile('supreme-deep');
    expect(spark?.capabilities.defaultThinkingBudget).toBe(0);
    expect(deep?.capabilities.defaultThinkingBudget).toBeGreaterThan(0);
    expect(deep?.capabilities.contextTokens).toBeGreaterThanOrEqual(
      spark?.capabilities.contextTokens ?? 0
    );
    expect(resolveBrandEngineProfile('nope')).toBeNull();
  });
});

describe('Gemini 2.5 production defaults (#445)', () => {
  it('selects an existing Gemini family and uses budgets instead of unsupported thinkingLevel', () => {
    const model = resolveUpstreamGeminiModel('supreme-core');
    expect(model).toBe('gemini-2.5-pro');
    const config = buildGeminiGenerateConfig('system', 'supreme-core', { thinking_level: 'XHIGH' });
    expect(config.thinkingConfig).toEqual({ thinkingBudget: 16384 });
    expect(config.thinkingConfig).not.toHaveProperty('thinkingLevel');
    expect(
      buildGeminiGenerateConfig('system', 'supreme-core', undefined, { thinking_budget: 0 })
        .thinkingConfig
    ).toEqual({ thinkingBudget: 128 });
  });
});
