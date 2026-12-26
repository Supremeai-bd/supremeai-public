import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { chatService, VisionRequestError } from './chatService';
import { resolveApiUrl } from '../config/env';
import type { ChatMessage } from '../types';

function createSseStream(frames: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(encoder.encode(frame));
      }
      controller.close();
    },
  });
}

describe('chatService', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('forwards multimodal vision parts, run_config, and tuning params while parsing SSE metadata', async () => {
    let capturedBody: any = null;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        createSseStream([
          'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
          'data: {"choices":[{"delta":{"content":"world"}}]}\n\n',
          'data: {"groundingSources":[{"title":"Example","uri":"https://example.com"}],"tokenUsage":{"promptTokens":25,"candidateTokens":10,"totalTokens":35}}\n\n',
          'data: [DONE]\n\n',
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      );
    });

    const imgAttachment = {
      name: 'diagram.png',
      mimeType: 'image/png',
      data: 'data:image/png;base64,iVBORw0KGgo=',
    };
    const messages: ChatMessage[] = [
      {
        id: 'm1',
        role: 'user',
        content: 'Analyze this diagram',
        timestamp: 1000,
        attachment: imgAttachment,
      },
    ];

    const chunks: string[] = [];
    let metaReceived: any = null;
    let doneText = '';

    await chatService.streamChat({
      model: 'supreme-spark',
      messages,
      temperature: 0.7,
      topP: 0.95,
      maxTokens: 2048,
      thinkingBudget: 1024,
      runConfig: {
        thinkingLevel: 'XHIGH',
        enableSearchGrounding: true,
        responseMimeType: 'text/plain',
        jsonSchemaText: '',
        agentLoopEnabled: true,
      },
      onChunk: (c) => chunks.push(c),
      onMeta: (m) => {
        metaReceived = m;
      },
      onDone: (full) => {
        doneText = full;
      },
      onError: (err) => {
        throw err;
      },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe(resolveApiUrl('/api/v1/stream/chat'));
    expect(capturedBody.model).toBe('supreme-spark');
    expect(capturedBody.task_type).toBe('vision');
    expect(capturedBody.prompt).toBeUndefined();
    expect(capturedBody.temperature).toBe(0.7);
    expect(capturedBody.top_p).toBe(0.95);
    expect(capturedBody.max_tokens).toBe(2048);
    expect(capturedBody.thinking_budget).toBe(1024);

    const userMsg = capturedBody.messages.find((m: any) => m.role === 'user');
    expect(Array.isArray(userMsg.content)).toBe(true);
    expect(userMsg.content).toEqual([
      { type: 'text', text: 'Analyze this diagram' },
      {
        type: 'image_url',
        image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' },
      },
    ]);
    expect(userMsg.attachment).toEqual(imgAttachment);
    expect(userMsg.parts[1].inlineData).toEqual({
      mimeType: 'image/png',
      data: 'iVBORw0KGgo=',
    });
    expect(capturedBody.run_config).toEqual({
      thinking_level: 'XHIGH',
      google_search: true,
      response_mime_type: 'text/plain',
    });

    expect(chunks.join('')).toBe('Hello world');
    expect(doneText).toBe('Hello world');
    expect(metaReceived?.groundingSources).toEqual([
      { title: 'Example', uri: 'https://example.com' },
    ]);
    expect(metaReceived?.tokenUsage?.totalTokens).toBe(35);
  });

  it('embeds plain and base64 text attachments cleanly without corrupting source code', async () => {
    let capturedBody: any = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        createSseStream([
          'data: {"choices":[{"delta":{"content":"Reviewed."}}]}\n\n',
          'data: [DONE]\n\n',
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      );
    });

    await chatService.streamChat({
      model: 'supreme-spark',
      messages: [
        {
          id: 'm2',
          role: 'user',
          content: 'Review this script',
          timestamp: 2000,
          attachment: {
            name: 'script.py',
            mimeType: 'text/x-python',
            data: 'print("hello world")',
          },
        },
      ],
      onChunk: () => {},
      onDone: () => {},
      onError: (err) => {
        throw err;
      },
    });

    expect(capturedBody.task_type).toBe('chat');
    const userMsg = capturedBody.messages.find((m: any) => m.role === 'user');
    expect(userMsg.content).toContain('Review this script');
    expect(userMsg.content).toContain('[Attached Document: script.py (text/x-python)]');
    expect(userMsg.content).toContain('print("hello world")');
  });

  /**
   * বাংলা মন্তব্য (root-fix regression): আপলোডের সময় মাপা পিক্সেল-তথ্য (`visualFacts`)
   * এখন প্রম্পটে যায় — আগে ছবির রঙ/উজ্জ্বলতা/লেআউট কিছুই মডেল দেখত না, শুধু "লেখা পড়ো"।
   */
  it('injects measured pixel facts into the vision prompt without decoding the image again', async () => {
    let capturedBody: any = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        createSseStream([
          'data: {"choices":[{"delta":{"content":"The photo is dark blue."}}]}\n\n',
          'data: [DONE]\n\n',
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      );
    });

    const img = {
      name: 'night-sky.png',
      mimeType: 'image/png',
      data: 'data:image/png;base64,AAA=',
      visualFacts:
        '[MEASURED IMAGE FACTS — computed from actual pixels of "night-sky.png"; use as ground truth, do not re-guess]\n- likely kind: photo\n- dominant palette: #101030 (82%)',
    };

    await chatService.streamChat({
      model: 'supreme-core',
      messages: [
        { id: 'm4', role: 'user', content: 'এই ছবিটা দেখো', timestamp: 4000, attachment: img },
      ],
      onChunk: () => {},
      onDone: () => {},
      onError: (err) => {
        throw err;
      },
    });

    const userMsg = capturedBody.messages.find((m: any) => m.role === 'user');
    const textPart = Array.isArray(userMsg.content)
      ? userMsg.content.find((p: any) => p.type === 'text')?.text
      : userMsg.content;
    expect(textPart).toContain('[MEASURED IMAGE FACTS');
    expect(textPart).toContain('#101030');
    expect(textPart).toContain('এই ছবিটা দেখো');
  });

  it('forwards multiple image attachments as inlineData parts with default analysis prompt when text is empty', async () => {
    let capturedBody: any = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        createSseStream([
          'data: {"choices":[{"delta":{"content":"Compared both images."}}]}\n\n',
          'data: [DONE]\n\n',
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      );
    });

    const img1 = { name: 'before.png', mimeType: 'image/png', data: 'data:image/png;base64,AAA=' };
    const img2 = { name: 'after.jpg', mimeType: 'image/jpeg', data: 'data:image/jpeg;base64,BBB=' };

    await chatService.streamChat({
      model: 'supreme-core',
      messages: [
        {
          id: 'm3',
          role: 'user',
          content: '',
          timestamp: 3000,
          attachment: img1,
          attachments: [img1, img2],
        },
      ],
      onChunk: () => {},
      onDone: () => {},
      onError: (err) => {
        throw err;
      },
    });

    expect(capturedBody.task_type).toBe('vision');
    const userMsg = capturedBody.messages.find((m: any) => m.role === 'user');
    expect(Array.isArray(userMsg.content)).toBe(true);
    expect(userMsg.content).toHaveLength(3);
    // বাংলা মন্তব্য (root-fix): ডিফল্ট ভিশন-প্রম্পট এখন scene-first — আগে "transcribe
    // visible text" দিয়ে শুরু হতো, তাই লেখা-কম ছবিতে OCR-মতো উত্তর আসত।
    expect(userMsg.content[0]).toEqual({
      type: 'text',
      text: expect.stringContaining('First describe what the image actually shows'),
    });
    expect(userMsg.content[0].text).not.toContain('transcribing any visible text accurately');
    expect(userMsg.content[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'data:image/png;base64,AAA=' },
    });
    expect(userMsg.content[2]).toEqual({
      type: 'image_url',
      image_url: { url: 'data:image/jpeg;base64,BBB=' },
    });
    expect(userMsg.attachment).toEqual(img1);
    expect(userMsg.attachments).toEqual([img1, img2]);
    expect(userMsg.parts).toHaveLength(3);
    expect(userMsg.parts[0].text).toContain('First describe what the image actually shows');
    expect(userMsg.parts[1].inlineData).toEqual({ mimeType: 'image/png', data: 'AAA=' });
    expect(userMsg.parts[2].inlineData).toEqual({ mimeType: 'image/jpeg', data: 'BBB=' });
  });

  it('forwards derived reasoning_effort and extracts API Pool routeMeta and firstTokenMs latency', async () => {
    let capturedBody: any = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(
        createSseStream([
          'data: {"model":"supreme-reason","supremeai":{"provider":"supremeai-dynamic-squad","engine":"groq-pool","badge":"API Pool"},"choices":[{"delta":{"content":"Deep reasoning answer"}}]}\n\n',
          'data: [DONE]\n\n',
        ]),
        {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream',
            'X-SupremeAI-Provider': 'supremeai-dynamic-squad',
            'X-SupremeAI-Slot': 'slot-groq-1',
            'X-SupremeAI-Tier': 'Fast API Pool',
          },
        }
      );
    });

    const metaEvents: any[] = [];
    await chatService.streamChat({
      model: 'auto',
      messages: [
        {
          id: 'm4',
          role: 'user',
          content: 'Analyze distributed consensus tradeoffs',
          timestamp: 4000,
        },
      ],
      runConfig: {
        thinkingLevel: 'HIGH',
        enableSearchGrounding: false,
        responseMimeType: 'text/plain',
        jsonSchemaText: '',
        agentLoopEnabled: false,
      },
      onChunk: () => {},
      onMeta: (m) => {
        metaEvents.push(m);
      },
      onDone: () => {},
      onError: (err) => {
        throw err;
      },
    });

    expect(capturedBody.model).toBe('auto');
    expect(capturedBody.reasoning_effort).toBe('high');
    expect(capturedBody.thinking_budget).toBe(8192);

    const finalRoute = metaEvents.at(-1)?.routeMeta;
    expect(finalRoute).toBeDefined();
    expect(finalRoute.poolType).toBe('api-pool');
    expect(finalRoute.provider).toBe('supremeai-dynamic-squad');
    expect(finalRoute.engine).toBe('groq-pool');
    expect(finalRoute.servedModel).toBe('supreme-reason');
    expect(finalRoute.thinkingLevel).toBe('HIGH');
    expect(finalRoute.reasoningEffort).toBe('high');
    expect(typeof finalRoute.firstTokenMs).toBe('number');
    expect(finalRoute.firstTokenMs).toBeGreaterThanOrEqual(1);
  });

  it('identifies Webhook relay routes from X-SupremeAI-Provider header and supremeai-web', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        createSseStream([
          'data: {"choices":[{"delta":{"content":"Webhook response"}}]}\n\n',
          'data: [DONE]\n\n',
        ]),
        {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream',
            'X-SupremeAI-Provider': 'stealth-webhook',
            'X-SupremeAI-Tier': 'Web Relay',
          },
        }
      );
    });

    let latestMeta: any = null;
    await chatService.streamChat({
      model: 'supremeai-web',
      messages: [
        {
          id: 'm5',
          role: 'user',
          content: 'Latest updates today',
          timestamp: 5000,
        },
      ],
      runConfig: {
        thinkingLevel: 'MEDIUM',
        enableSearchGrounding: true,
        responseMimeType: 'text/plain',
        jsonSchemaText: '',
        agentLoopEnabled: false,
      },
      onChunk: () => {},
      onMeta: (m) => {
        if (m.routeMeta) latestMeta = m.routeMeta;
      },
      onDone: () => {},
      onError: (err) => {
        throw err;
      },
    });

    expect(latestMeta?.poolType).toBe('webhook');
    expect(latestMeta?.provider).toBe('stealth-webhook');
    expect(latestMeta?.reasoningEffort).toBe('medium');
  });
  it.each(['es', 'ar', 'it', 'zh-hant-tw', 'bn-ctg'])(
    'keeps selected %s in the request and response policy',
    async (language) => {
      const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(createSseStream(['data: [DONE]\n\n']), {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      );
      await chatService.streamChat({
        model: 'supreme-spark',
        language,
        messages: [{ id: 'locale', role: 'user', content: 'Hello', timestamp: 1 }],
        onChunk: vi.fn(),
        onDone: vi.fn(),
        onError: (error) => {
          throw error;
        },
      });
      const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
      expect(body.language).toBe(language);
      expect(body.language_pref).toBe(language);
      const directives = body.messages
        .filter((m: { role: string }) => m.role === 'system')
        .map((m: { content: string }) => m.content)
        .join('\n');
      expect(directives).toContain(language);
      expect(directives).not.toContain(
        'Always respond clearly, naturally, and authoritatively in English'
      );
    }
  );

  it('automatically recovers via /api/chat alternate model slot when SSE returns a token-less Upstream stream failed frame', async () => {
    const calledModels: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (url === resolveApiUrl('/api/v1/stream/chat')) {
        return new Response(
          createSseStream([
            'data: {"error":"Upstream stream failed","supremeai":{"channel":"a"}}\n\n',
            'data: [DONE]\n\n',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        );
      }
      if (url === resolveApiUrl('/api/chat')) {
        calledModels.push(String(body.model || ''));
        if (body.model === 'supreme-reason') {
          return new Response(JSON.stringify({ error: 'Upstream stream failed' }), {
            status: 502,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            text: 'Security & Architecture Review: all checks evaluated cleanly.',
            model: 'supreme-core',
            source: 'gateway-fallback',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const chunks: string[] = [];
    let finalOut = '';
    await chatService.streamChat({
      model: 'supreme-reason',
      messages: [
        {
          id: 'rev1',
          role: 'user',
          content:
            'Perform a comprehensive AI Code Review for the repository "supremeai". Check for security vulnerabilities.',
          timestamp: 1000,
        },
      ],
      onChunk: (c) => chunks.push(c),
      onDone: (full) => {
        finalOut = full;
      },
      onError: (err) => {
        throw err;
      },
    });

    expect(fetchSpy).toHaveBeenCalled();
    expect(calledModels).toEqual(['supreme-reason', 'supreme-core']);
    expect(chunks.join('')).toContain('Security & Architecture Review');
    expect(finalOut).toContain('Security & Architecture Review');
  });

  // বাংলা মন্তব্য: HTTP 500-ও failover পাবে (502/503/504-এর মতো) — transient upstream
  // 500 সরাসরি হার্ড এরর হবে না; সব লেন ব্যর্থ হলেই human-friendly বার্তা।
  it('recovers from an HTTP 500 via the sync /api/chat fallback instead of erroring', async () => {
    // সাইন-ইন টোকেন থাকলে failover guest-token mint-এর দরকার হয় না (mock fetch-এ
    // অপ্রত্যাশিত URL throw করলে পুরো failover try/catch-এ আটকে যেত)।
    localStorage.setItem('supremeai_access_token', 'test-token');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === resolveApiUrl('/api/chat')) {
        return new Response(JSON.stringify({ text: 'fallback answer after 500' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/stream/chat')) {
        return new Response(JSON.stringify({ error: { message: 'boom' } }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const chunks: string[] = [];
    let finalOut = '';
    let errorMessage = '';
    await chatService.streamChat({
      model: 'supremeai-api',
      messages: [{ id: 'q500', role: 'user', content: 'what do u know about me', timestamp: 1000 }],
      language: 'en',
      onChunk: (c) => chunks.push(c),
      onDone: (full) => {
        finalOut = full;
      },
      onError: (err) => {
        errorMessage = err.message;
      },
    });

    expect(errorMessage).toBe('');
    expect(chunks.join('')).toContain('fallback answer after 500');
    expect(finalOut).toContain('fallback answer after 500');
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/api/chat'))).toBe(true);
  });

  it('surfaces a friendly message only after every lane returns HTTP 500', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(JSON.stringify({ error: { message: 'kaboom' } }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    let errorMessage = '';
    await chatService.streamChat({
      model: 'supremeai-api',
      messages: [
        { id: 'q500b', role: 'user', content: 'what do u know about me', timestamp: 1000 },
      ],
      language: 'en',
      onChunk: () => {},
      onDone: () => {},
      onError: (err) => {
        errorMessage = err.message;
      },
    });

    expect(errorMessage).toContain('temporary error');
    expect(errorMessage).toContain('HTTP 500');
    expect(errorMessage).toContain('kaboom');
    expect(errorMessage).not.toContain('Upstream API Gateway returned');
  });

  it('forwards Tiny Brain semantic_intent + brain_planner_mode only when supplied', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body || '{}')));
      return new Response(createSseStream(['data: [DONE]\n\n']), {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });
    const messages: ChatMessage[] = [
      { id: 'm-brain', role: 'user', content: 'hello brain', timestamp: 1000 },
    ];

    await chatService.streamChat({
      model: 'supreme-spark',
      messages,
      semanticIntent: { goal: 'generate_image', confidence: 0.9 },
      brainPlannerMode: 'shadow',
      onChunk: () => {},
      onDone: () => {},
      onError: (err) => {
        throw err;
      },
    });
    expect(bodies[0]?.semantic_intent).toEqual({ goal: 'generate_image', confidence: 0.9 });
    expect(bodies[0]?.brain_planner_mode).toBe('shadow');

    bodies.length = 0;
    await chatService.streamChat({
      model: 'supreme-spark',
      messages,
      onChunk: () => {},
      onDone: () => {},
      onError: (err) => {
        throw err;
      },
    });
    expect(bodies[0]?.semantic_intent).toBeUndefined();
    expect(bodies[0]?.brain_planner_mode).toBeUndefined();
  });

  // বাংলা (#1129 B): ছবিহীন turn-এ legacy "Vision model unavailable" quota ফ্রেম
  // এলেও vision লেবেল বসে না — text classifier-এর সৎ quota summary যায়।
  it('labels a text-turn quota stream error as quota, never vision (#1129 B)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(
          createSseStream([
            'data: {"error":{"message":"Vision model unavailable: Gemini API quota exhausted or rate-limited","status":429}}\n\n',
            'data: [DONE]\n\n',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
    );
    let captured: unknown = null;
    await chatService.streamChat({
      model: 'supreme-spark',
      messages: [{ id: 'mt1', role: 'user', content: 'hello', timestamp: 5000 }],
      onChunk: () => {},
      onDone: () => {},
      onError: (err) => {
        captured = err;
      },
    });
    expect(captured).toBeInstanceOf(VisionRequestError);
    const meta = (captured as VisionRequestError).meta;
    expect(meta.category).toBe('quota_rate_limit');
    expect(meta.ocrSuggested).toBe(false);
    expect((captured as Error).message).not.toContain('Vision');
  });

  it('keeps the vision quota label when the turn actually sent an image (#1129 B control)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(
          createSseStream([
            'data: {"error":{"message":"Vision model unavailable: Gemini API quota exhausted or rate-limited","status":429}}\n\n',
            'data: [DONE]\n\n',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
    );
    let captured: unknown = null;
    await chatService.streamChat({
      model: 'supreme-spark',
      messages: [
        {
          id: 'mt2',
          role: 'user',
          content: 'look',
          timestamp: 6000,
          attachment: { name: 'a.png', mimeType: 'image/png', data: 'data:image/png;base64,AAA=' },
        },
      ],
      onChunk: () => {},
      onDone: () => {},
      onError: (err) => {
        captured = err;
      },
    });
    expect(captured).toBeInstanceOf(VisionRequestError);
    const meta = (captured as VisionRequestError).meta;
    expect(meta.category).toBe('quota_rate_limit');
    expect((captured as Error).message).toContain('Vision model unavailable');
  });
});
