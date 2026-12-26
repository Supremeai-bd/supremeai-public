// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp, type ApiDeps } from './app';
import { parseIntentJson, toFaceTraits, TRANSCRIBE_MAX_BODY_BYTES } from './routes/media';

/**
 * বাংলা মন্তব্য: `/api/transcribe` ও `/api/intent/analyze` unified Hono route — দুই রানটাইমের
 * আচরণ (Node: লোকাল STT, maintenance; Edge: core relay → cascade) এক জায়গায় যাচাই।
 */

const AUDIO = btoa('fake-audio-binary-content-1234567890');
const GROQ = 'gsk_test_key_123456789';
let ipSeq = 0;

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://studio.example${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer tok_user',
      'X-Real-IP': `10.0.0.${++ipSeq}`,
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function geminiReply(intent: unknown, fenced = false) {
  const text = fenced ? `\`\`\`json\n${JSON.stringify(intent)}\n\`\`\`` : JSON.stringify(intent);
  return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('POST /api/transcribe (unified)', () => {
  it('Node (selfIsUpstream) skips the upstream relay and runs the STT cascade with latencyMs', async () => {
    const calls: string[] = [];
    const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return Response.json({ text: 'হ্যালো' });
    }) as unknown as typeof fetch;
    const app = createApiApp({ fetch: fetchStub, selfIsUpstream: true });
    const res = await app.fetch(post('/api/transcribe', { audioData: AUDIO }), {
      GROQ_API_KEY: GROQ,
      SUPREMEAI_CORE_URL: 'https://core.example',
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const json = (await res.json()) as Record<string, unknown>;
    expect(json).toMatchObject({ transcript: 'হ্যালো', source: 'groq' });
    expect(typeof json.latencyMs).toBe('number');
    expect(calls.some((u) => new URL(u).host === 'core.example')).toBe(false);
  });

  it('Edge relays to core /api/transcribe first and falls back to the cascade when it fails', async () => {
    const ok = vi.fn(async (input: RequestInfo | URL) =>
      String(input) === 'https://core.example/api/transcribe'
        ? Response.json({ text: 'from core', model: 'core-stt' })
        : new Response(null, { status: 500 })
    ) as unknown as typeof fetch;
    const relayed = await createApiApp({ fetch: ok }).fetch(
      post('/api/transcribe', { audioData: AUDIO, language: 'bn' }),
      { SUPREMEAI_CORE_URL: 'https://core.example' }
    );
    expect(await relayed.json()).toMatchObject({
      transcript: 'from core',
      model: 'core-stt',
      source: 'upstream',
    });

    const down = vi.fn(async (input: RequestInfo | URL) =>
      new URL(String(input)).host === 'core.example'
        ? new Response(null, { status: 502 })
        : Response.json({ text: 'cascade text' })
    ) as unknown as typeof fetch;
    const fallback = await createApiApp({ fetch: down }).fetch(
      post('/api/transcribe', { audioData: AUDIO }),
      { SUPREMEAI_CORE_URL: 'https://core.example', GROQ_API_KEY: GROQ }
    );
    expect(await fallback.json()).toMatchObject({ transcript: 'cascade text', source: 'groq' });
  });

  it('apply করে voice-intelligence: hallucination safai, noSpeech flag আর dialect→base language hint', async () => {
    const seenBodies: Array<Record<string, unknown>> = [];
    const fetchStub = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') seenBodies.push(JSON.parse(init.body));
      return Response.json({ text: 'ধন্যবাদ।' });
    }) as unknown as typeof fetch;
    const app = createApiApp({ fetch: fetchStub, selfIsUpstream: true });

    // বাংলা মন্তব্য: শুধু-হ্যালুসিনেশন ট্রান্সক্রিপ্ট → খালি transcript + noSpeech=true
    const hallucinated = await app.fetch(
      post('/api/transcribe', { audioData: AUDIO, language: 'bn-ctg' }),
      { GROQ_API_KEY: GROQ }
    );
    expect(hallucinated.status).toBe(200);
    expect(await hallucinated.json()).toMatchObject({
      transcript: '',
      source: 'groq',
      cleaned: true,
      noSpeech: true,
    });

    // বাংলা মন্তব্য: অডিও ফর্ম-ডেটা (multipart) যায়, তাই language hint সরাসরি বডিতে নেই —
    // resolveSttLanguageHint-এর প্রকাশ্য আচরণ shared voiceIntent টেস্টে আলাদা যাচাই করা আছে।
    expect(fetchStub).toHaveBeenCalledOnce();
    expect(seenBodies).toHaveLength(0);
  });

  it('filler/স্টটার থাকলে পরিষ্কার transcript ফেরত দেয় (cleaned=true, noSpeech=false)', async () => {
    const fetchStub = vi.fn(async () =>
      Response.json({ text: 'um, আমি আমি একটা অ্যাপ বানাতে চাই' })
    ) as unknown as typeof fetch;
    const app = createApiApp({ fetch: fetchStub, selfIsUpstream: true });
    const res = await app.fetch(post('/api/transcribe', { audioData: AUDIO }), {
      GROQ_API_KEY: GROQ,
    });
    expect(await res.json()).toMatchObject({
      transcript: 'আমি একটা অ্যাপ বানাতে চাই',
      cleaned: true,
      noSpeech: false,
    });
  });

  it('validates input: 400 bad JSON / empty audio, 413 oversize, 503 without keys (placeholder Gemini key ignored)', async () => {
    const app = createApiApp({ selfIsUpstream: true });
    expect((await app.fetch(post('/api/transcribe', '{bad'), {})).status).toBe(400);
    expect((await app.fetch(post('/api/transcribe', { audioData: '  ' }), {})).status).toBe(400);
    const big = await app.fetch(
      post('/api/transcribe', 'x', { 'Content-Length': String(TRANSCRIBE_MAX_BODY_BYTES + 1) }),
      {}
    );
    expect(big.status).toBe(413);
    const noKeys = await app.fetch(post('/api/transcribe', { audioData: AUDIO }), {
      GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
    });
    expect(noKeys.status).toBe(503);
  });
});

describe('POST /api/intent/analyze (unified)', () => {
  it('uses Gemini REST with the full dashboard-action schema and tolerates ```json fences', async () => {
    let sent: { body?: string; headers?: HeadersInit } = {};
    const fetchStub = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent = { body: String(init?.body), headers: init?.headers };
      return geminiReply({ primaryGoal: 'dashboard_action', dashboardAction: 'new_chat' }, true);
    }) as unknown as typeof fetch;
    const res = await createApiApp({ fetch: fetchStub }).fetch(
      post('/api/intent/analyze', {
        prompt: 'notun chat kholo',
        recentTurns: [null, 'bad', { role: 'assistant', content: 'Hi' }],
        memorySummary: 'Prefers Bangla',
      }),
      { GEMINI_API_KEY: 'real-gemini-key' }
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      source: 'gemini',
      intent: { primaryGoal: 'dashboard_action', dashboardAction: 'new_chat' },
    });
    const body = JSON.parse(sent.body || '{}');
    expect(body.generationConfig.responseSchema.properties.dashboardAction.enum).toContain(
      'switch_lang_bn'
    );
    const userText = body.contents[0].parts[0].text as string;
    // বাংলা মন্তব্য: null/string turn বাদ — শুধু আসল object turn থাকে
    expect(userText).toContain('Recent Conversation:\nassistant: Hi');
    expect(userText).not.toContain('user: \n');
    expect(new Headers(sent.headers).get('x-goog-api-key')).toBe('real-gemini-key');
  });

  it('semantic contract v2: schema advertises brain fields; route clamps confidence and drops unknown features/goals', async () => {
    let sentBody = '';
    const fetchStub = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sentBody = String(init?.body);
      return geminiReply({
        primaryGoal: 'chat',
        brainGoal: 'ai_lab.animate_image',
        confidence: 1.7,
        abstain: 'yes',
        semanticFeatures: ['animate_image', 'bogus_feature', 'animate_image', 'generate_image'],
        preferredCapabilities: ['image_generate', 'bad name!', 'image_generate'],
      });
    }) as unknown as typeof fetch;
    const res = await createApiApp({ fetch: fetchStub }).fetch(
      post('/api/intent/analyze', { prompt: 'make this photo move like a movie' }),
      { GEMINI_API_KEY: 'real-gemini-key' }
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { source: string; intent: Record<string, unknown> };
    expect(json.intent).toEqual({
      primaryGoal: 'chat',
      brainGoal: 'ai_lab.animate_image',
      confidence: 1,
      semanticFeatures: ['animate_image', 'generate_image'],
      preferredCapabilities: ['image_generate'],
    });
    const schemaProps = JSON.parse(sentBody).generationConfig.responseSchema.properties;
    expect(schemaProps.brainGoal).toBeDefined();
    expect(schemaProps.confidence).toBeDefined();
    expect(schemaProps.semanticFeatures).toBeDefined();
    expect(schemaProps.preferredCapabilities).toBeDefined();
    expect(schemaProps.preferredResponseStyle.enum).toEqual(['concise', 'detailed']);
    expect(sentBody).toContain('preferredResponseStyle');
  });

  it('analyzer schema carries the generate_image goal and actionPayload pass-through', async () => {
    let sentBody = '';
    const fetchStub = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sentBody = String(init?.body);
      return geminiReply({
        primaryGoal: 'generate_image',
        dashboardAction: 'none',
        actionPayload: JSON.stringify({ prompt: 'a red rose', aspectRatio: '16:9' }),
      });
    }) as unknown as typeof fetch;
    const res = await createApiApp({ fetch: fetchStub }).fetch(
      post('/api/intent/analyze', { prompt: 'create a image of a flower' }),
      { GEMINI_API_KEY: 'real-gemini-key' }
    );
    expect(res.status).toBe(200);
    const body = JSON.parse(sentBody || '{}');
    expect(body.generationConfig.responseSchema.properties.primaryGoal.enum).toContain(
      'generate_image'
    );
    expect(body.generationConfig.responseSchema.properties.actionPayload).toEqual({
      type: 'STRING',
    });
    const json = (await res.json()) as {
      intent?: { primaryGoal?: string; actionPayload?: string };
    };
    expect(json.intent?.primaryGoal).toBe('generate_image');
    expect(json.intent?.actionPayload).toContain('a red rose');
  });

  it('voice=true ইনপুট পরিষ্কার করে, ভয়েস-হিন্ট পাঠায় এবং খালি ট্রান্সক্রিপ্টে 400 নয় — noSpeech', async () => {
    let sentBody = '';
    const fetchStub = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sentBody = String(init?.body);
      return geminiReply({ primaryGoal: 'chat' });
    }) as unknown as typeof fetch;
    const app = createApiApp({ fetch: fetchStub });

    const res = await app.fetch(
      post('/api/intent/analyze', {
        prompt: 'um, আমি আমি একটা অ্যাপ বানাতে চাই',
        voice: true,
        language: 'bn-ctg',
      }),
      { GEMINI_API_KEY: 'real-gemini-key' }
    );
    expect(res.status).toBe(200);
    const userText = (JSON.parse(sentBody).contents[0].parts[0].text as string) || '';
    // বাংলা মন্তব্য: filler/স্টটার সরানো, ভয়েস-উৎস ও language hint মডেলকে দেওয়া
    expect(userText).toContain('আমি একটা অ্যাপ বানাতে চাই');
    expect(userText).not.toContain('um,');
    expect(userText).toContain('Input Source: SPEECH');
    expect(userText).toContain('App Language: bn');

    // বাংলা মন্তব্য: শুধু-হ্যালুসিনেশন ভয়েস প্রম্পট → 400 নয়, সৎ noSpeech সংকেত
    const silent = await app.fetch(
      post('/api/intent/analyze', { prompt: 'ধন্যবাদ।', voice: true }),
      { GEMINI_API_KEY: 'real-gemini-key' }
    );
    expect(silent.status).toBe(200);
    expect(await silent.json()).toEqual({ source: 'heuristic', noSpeech: true });
  });

  it('falls back to the core gateway, then to heuristic; blank prompt is 400', async () => {
    const app = createApiApp({
      fetch: vi.fn(async () => new Response(null, { status: 500 })) as unknown as typeof fetch,
    });
    const gateway = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) =>
        String(input) === 'https://core.example/v1/chat/completions'
          ? Response.json({ choices: [{ message: { content: '{"primaryGoal":"live_web"}' } }] })
          : new Response(null, { status: 503 })
      );
    const env = { GEMINI_API_KEY: 'real-gemini-key', SUPREMEAI_CORE_URL: 'https://core.example' };
    const viaGateway = await app.fetch(
      post('/api/intent/analyze', { prompt: 'aajker khobor' }),
      env
    );
    expect(await viaGateway.json()).toEqual({
      source: 'gemini',
      intent: { primaryGoal: 'live_web' },
    });

    gateway.mockImplementation(async () => new Response(null, { status: 503 }));
    const heuristic = await app.fetch(post('/api/intent/analyze', { prompt: 'hello there' }), env);
    expect(await heuristic.json()).toEqual({ source: 'heuristic' });

    const blank = await app.fetch(post('/api/intent/analyze', { prompt: '   ' }), env);
    expect(blank.status).toBe(400);
  });
});

describe('POST /api/avatar/analyze-face (unified)', () => {
  const IMAGE = 'data:image/png;base64,iVBORw0KGgo=';

  it('validates like Node: 400 for blank / empty data URL / non-image MIME; no key → fallback', async () => {
    const app = createApiApp({ selfIsUpstream: true });
    for (const payload of [
      {},
      { imageData: '   ' },
      { imageData: 'data:image/jpeg;base64,' },
      { imageData: 'AAAA', mimeType: 'text/html' },
    ]) {
      const res = await app.fetch(post('/api/avatar/analyze-face', payload), {});
      expect(res.status).toBe(400);
    }
    const res = await app.fetch(post('/api/avatar/analyze-face', { imageData: IMAGE }), {});
    expect(await res.json()).toEqual({ fallback: true, faceFound: false });
  });

  it('Edge accepts only a canonical core reply, otherwise uses Gemini Vision with the head-only schema', async () => {
    const env = { GEMINI_API_KEY: 'real-gemini-key', SUPREMEAI_CORE_URL: 'https://core.example' };
    const canonical = vi.fn(async () =>
      Response.json({ faceFound: true, faceBox: { x: 0.1 } })
    ) as unknown as typeof fetch;
    const relayed = await createApiApp({ fetch: canonical }).fetch(
      post('/api/avatar/analyze-face', { imageData: IMAGE }),
      env
    );
    expect(await relayed.json()).toEqual({ faceFound: true, faceBox: { x: 0.1 } });

    let geminiBody: Record<string, unknown> = {};
    const nonCanonical = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).host === 'core.example') return Response.json({ face: null });
      geminiBody = JSON.parse(String(init?.body));
      return geminiReply({
        faceFound: true,
        genderCue: 'female',
        hairStyle: 'long',
        skinHex: '#c68',
      });
    }) as unknown as typeof fetch;
    const viaGemini = await createApiApp({ fetch: nonCanonical }).fetch(
      post('/api/avatar/analyze-face', { imageData: IMAGE, mimeType: 'image/PNG; charset=x' }),
      env
    );
    expect(await viaGemini.json()).toMatchObject({
      fallback: false,
      faceFound: true,
      genderCue: 'female',
      hairStyle: 'long',
      skinHex: '#c68',
      hasGlasses: false,
    });
    const contents = geminiBody.contents as Array<{ parts: Array<Record<string, unknown>> }>;
    expect(contents[0].parts[0]).toEqual({
      inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' },
    });
    expect(String(contents[0].parts[1].text)).toContain('ONLY the head/face');
    const config = geminiBody.generationConfig as Record<string, unknown>;
    expect(config.responseSchema).toBeTruthy();
  });

  it('Node never relays to itself and Gemini failure degrades to the fallback contract', async () => {
    const seen: string[] = [];
    const failing = vi.fn(async (input: RequestInfo | URL) => {
      seen.push(new URL(String(input)).host);
      return new Response(null, { status: 500 });
    }) as unknown as typeof fetch;
    const res = await createApiApp({ fetch: failing, selfIsUpstream: true }).fetch(
      post('/api/avatar/analyze-face', { imageData: IMAGE }),
      { GEMINI_API_KEY: 'real-gemini-key', SUPREMEAI_CORE_URL: 'https://core.example' }
    );
    expect(await res.json()).toEqual({ fallback: true, faceFound: false });
    expect(seen).toEqual(['generativelanguage.googleapis.com']);
    expect(toFaceTraits({ genderCue: 'robot', hairStyle: 'spiky' })).toMatchObject({
      faceFound: false,
      genderCue: 'male',
      hairStyle: 'short',
    });
  });
});

describe('shared guards', () => {
  it('405 with Allow, Node maintenance 503, 429 after 60 requests per IP per endpoint', async () => {
    const plain = createApiApp();
    const get = await plain.fetch(new Request('https://studio.example/api/transcribe'), {});
    expect(get.status).toBe(405);
    expect(get.headers.get('Allow')).toBe('POST');

    const deps: ApiDeps = {
      getPlatformConfig: () => ({ maintenanceMode: true, maintenanceMessage: 'Upgrade' }),
    };
    const maint = await createApiApp(deps).fetch(post('/api/intent/analyze', { prompt: 'x' }), {});
    expect(maint.status).toBe(503);
    expect(await maint.json()).toEqual({ error: 'Upgrade' });

    const limited = createApiApp({ selfIsUpstream: true });
    const sameIp = { 'X-Real-IP': '203.0.113.9' };
    for (let i = 0; i < 60; i++) {
      await limited.fetch(post('/api/transcribe', { audioData: '' }, sameIp), {});
    }
    const over = await limited.fetch(post('/api/transcribe', { audioData: '' }, sameIp), {});
    expect(over.status).toBe(429);
    expect(over.headers.get('Retry-After')).toBeTruthy();
    // বাংলা মন্তব্য: আলাদা endpoint-এর বাকেট আলাদা
    const otherBucket = await limited.fetch(
      post('/api/intent/analyze', { prompt: '' }, sameIp),
      {}
    );
    expect(otherBucket.status).toBe(400);
  });

  it('parseIntentJson rejects arrays and garbage', () => {
    expect(parseIntentJson('```\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseIntentJson('[1,2]')).toBeNull();
    expect(parseIntentJson('not json')).toBeNull();
  });
});

describe('POST /api/media/screenshots (OA-005 hosting)', () => {
  const PNG_DATA_URL = `data:image/png;base64,${btoa('fake-screenshot-bytes-001')}`;
  const SB_ENV = {
    SUPABASE_URL: 'https://sb-test.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  };
  const authed = (headers: Record<string, string> = {}) => ({
    Authorization: 'Bearer test-user-session',
    ...headers,
  });

  it('rejects anonymous sessions with 401 before touching body or storage', async () => {
    const app = createApiApp({ selfIsUpstream: true });
    const res = await app.fetch(
      new Request('https://studio.example/api/media/screenshots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Real-IP': '10.7.0.1' },
        body: JSON.stringify({ dataUrl: PNG_DATA_URL }),
      }),
      SB_ENV
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      error: expect.stringContaining('signed-in user session'),
    });
  });

  it('rejects guest sessions (upstream probe says plan=guest) with 401', async () => {
    const probe = vi.fn(async () =>
      Response.json({ email: 'visitor@example.com', plan: 'guest', role: 'user' })
    );
    vi.stubGlobal('fetch', probe);
    const app = createApiApp({ selfIsUpstream: true });
    const res = await app.fetch(
      post(
        '/api/media/screenshots',
        { dataUrl: PNG_DATA_URL },
        { Authorization: 'Bearer tok_guest_probe' }
      ),
      SB_ENV
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: expect.stringContaining('Guest') });
    expect(probe).toHaveBeenCalled();
  });

  it('uploads the decoded frame to Supabase Storage and returns the public URL', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.endsWith('/storage/v1/bucket')) return new Response(null, { status: 409 });
      return Response.json({ Key: 'stored' }, { status: 200 });
    }) as unknown as typeof fetch;
    const app = createApiApp({ fetch: fetchStub, selfIsUpstream: true });
    const res = await app.fetch(
      post(
        '/api/media/screenshots',
        { dataUrl: PNG_DATA_URL, pageUrl: 'https://bbc.com/bengali', source: 'browser-satellite' },
        authed()
      ),
      SB_ENV
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.bucket).toBe('chat-screenshots');
    expect(json.mimeType).toBe('image/png');
    expect(String(json.url)).toMatch(
      /^https:\/\/sb-test\.supabase\.co\/storage\/v1\/object\/public\/chat-screenshots\/session\/\d{4}-\d{2}-\d{2}\/.+\.png$/
    );
    expect(String(json.path)).toContain('chat-screenshots/session/');
    // bucket ensure (409 tolerated) + object upload
    expect(calls).toHaveLength(2);
    const upload = calls[1];
    expect(upload.url).toContain('/storage/v1/object/chat-screenshots/session/');
    const uploadHeaders = new Headers(upload.init?.headers);
    expect(uploadHeaders.get('Content-Type')).toBe('image/png');
    expect(uploadHeaders.get('Authorization')).toBe('Bearer service-role-key');
    expect(JSON.parse(uploadHeaders.get('x-metadata') || '{}')).toEqual({
      page_url: 'https://bbc.com/bengali',
      source: 'browser-satellite',
    });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it('validates input: 400 non-data-URL, 503 missing Supabase env, 405 GET', async () => {
    const app = createApiApp({ selfIsUpstream: true });
    const bad = await app.fetch(
      post(
        '/api/media/screenshots',
        { dataUrl: 'https://cdn.example/shot.png' },
        authed({ 'X-Real-IP': '10.7.0.4' })
      ),
      SB_ENV
    );
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: expect.stringContaining('data:image/png') });

    const unconfigured = await app.fetch(
      post(
        '/api/media/screenshots',
        { dataUrl: PNG_DATA_URL },
        authed({ 'X-Real-IP': '10.7.0.5' })
      ),
      {}
    );
    expect(unconfigured.status).toBe(503);
    expect(await unconfigured.json()).toMatchObject({
      error: expect.stringContaining('SUPABASE_URL'),
    });

    const get = await app.fetch(
      new Request('https://studio.example/api/media/screenshots', { headers: authed() })
    );
    expect(get.status).toBe(405);
    expect(get.headers.get('Allow')).toBe('POST');
  });

  it('maps upstream session-probe outages to 503 (fail-closed)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('core down');
      })
    );
    const app = createApiApp({ selfIsUpstream: true });
    const res = await app.fetch(
      post(
        '/api/media/screenshots',
        { dataUrl: PNG_DATA_URL },
        { Authorization: 'Bearer tok_probe_down', 'X-Real-IP': '10.7.0.6' }
      ),
      SB_ENV
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      error: expect.stringContaining('Session verification'),
    });
  });
});

describe('POST /api/media/generate-image (chat image generation)', () => {
  it('returns data URL from Gemini flash-image inlineData with aspect config', async () => {
    let sent: { body?: string; headers?: HeadersInit } = {};
    const fetchStub = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent = { body: String(init?.body), headers: init?.headers };
      return Response.json({
        candidates: [
          {
            content: {
              parts: [{ inlineData: { data: 'aGVsbG8=', mimeType: 'image/png' } }],
            },
          },
        ],
      });
    }) as unknown as typeof fetch;
    const res = await createApiApp({ fetch: fetchStub }).fetch(
      post('/api/media/generate-image', { prompt: 'a flower', aspectRatio: '9:16' }),
      { GEMINI_API_KEY: 'real-gemini-key' }
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      dataUrl: 'data:image/png;base64,aGVsbG8=',
      mimeType: 'image/png',
      model: 'gemini-2.5-flash-image',
    });
    const body = JSON.parse(sent.body || '{}');
    expect(body.generationConfig.responseModalities).toEqual(['IMAGE']);
    expect(body.generationConfig.imageConfig).toEqual({ aspectRatio: '9:16' });
    expect(new Headers(sent.headers).get('x-goog-api-key')).toBe('real-gemini-key');
  });

  it('honestly 503s without a real key and 400s without a prompt', async () => {
    const app = createApiApp({});
    const noPrompt = await app.fetch(post('/api/media/generate-image', {}), {
      GEMINI_API_KEY: 'real-gemini-key',
    });
    expect(noPrompt.status).toBe(400);

    const noKey = await app.fetch(post('/api/media/generate-image', { prompt: 'a flower' }), {
      GEMINI_API_KEY: 'MY_GEMINI_API_KEY',
    });
    expect(noKey.status).toBe(503);
    expect(await noKey.json()).toMatchObject({
      error: expect.stringContaining('not configured'),
    });
  });

  it('502s when the provider returns no image', async () => {
    const fetchStub = vi.fn(async () =>
      Response.json({ candidates: [{ content: { parts: [{ text: 'no image' }] } }] })
    ) as unknown as typeof fetch;
    const res = await createApiApp({ fetch: fetchStub }).fetch(
      post('/api/media/generate-image', { prompt: 'a flower' }),
      { GEMINI_API_KEY: 'real-gemini-key' }
    );
    expect(res.status).toBe(502);
  });
});
