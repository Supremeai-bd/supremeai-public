// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as gv from '../geminiVision';
import { classifyVisionHttpError } from '../../shared/visionRouting';
import { createChatRoutes } from '../../api/routes/chat';
import { createChatNodeBackend } from '../chatNodeBackend';
import { classifySseBuffer, registerStreamRoutes, type StreamContext } from './stream';

const ENV_KEYS = [
  'GEMINI_API_KEY',
  'STEALTH_WEBHOOK_URL',
  'STEALTH_WEBHOOK_SECRET',
  'SUPREMEAI_BACKEND_URL',
] as const;
const savedEnv: Record<string, string | undefined> = {};
let server: http.Server;
let base = '';

function buildCtx(overrides: Partial<StreamContext> = {}): StreamContext {
  return {
    isIpBlocked: () => false,
    platformConfig: {
      defaultModelId: 'supreme-spark',
      maintenanceMode: false,
      modelPolicies: {},
    },
    customerDirectory: [],
    runtimeFeatureFlags: { enable_multimodal_vision: true, enable_rag_grounding: true },
    SUPPORTED_MODELS: { 'supreme-spark': { name: 'Spark' }, 'supreme-core': { name: 'Core' } },
    TIER_RANK: { Free: 0, Pro: 1 },
    verifyBearerIdentity: async () => null,
    verifyAdminAuthorization: async () => ({ ok: false }),
    resolveServerAutoModel: gv.resolveServerAutoModel,
    resolveUpstreamGeminiModel: gv.resolveUpstreamGeminiModel,
    isUnmappedBrandEngine: gv.isUnmappedBrandEngine,
    buildGeminiPartsFromMessage: gv.buildGeminiPartsFromMessage,
    buildGeminiGenerateConfig: gv.buildGeminiGenerateConfig,
    collectGroundingSourcesAndUsage: gv.collectGroundingSourcesAndUsage,
    executeFreeVisionCascade: vi.fn(async ({ res }) => {
      res.status(200).end('vision-cascade');
    }),
    extractTextFromMessageContent: gv.extractTextFromMessageContent,
    messageHasActualImage: gv.messageHasActualImage,
    messageHasVisionOrAttachment: gv.messageHasVisionOrAttachment,
    countImagesInMessages: gv.countImagesInMessages,
    resolveReasoningEffort: gv.resolveReasoningEffort,
    detectBengaliOrBanglish: () => false,
    classifyVisionHttpError,
    ...overrides,
  };
}

async function post(path: string, body: unknown) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/**
 * বাংলা মন্তব্য: `/api/chat`-এর HTTP স্তর এখন শেয়ার্ড Hono route — সেটা Express
 * server-এ আর থাকে না, তাই Node backend (`createChatNodeBackend`) দিয়ে সরাসরি request করি।
 */
function postChat(ctx: StreamContext, body: unknown): Promise<Response> {
  return createChatRoutes({ chatBackend: createChatNodeBackend(ctx) }).request('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeAll(async () => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  const app = express();
  app.use(express.json());
  registerStreamRoutes(app, buildCtx());
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('stream routes (no provider keys configured)', () => {
  it('POST /api/chat rejects an empty message list', async () => {
    const res = await postChat(buildCtx(), { messages: [] });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'Messages array is required and must not be empty.',
    });
  });

  /**
   * বাংলা মন্তব্য: আগে এই টেস্ট আসল আচরণটাই lock করে রেখেছিল — provider কনফিগার না থাকলে
   * সার্ভার ব্যবহারকারীর প্রশ্ন echo করে একটা নকল markdown উত্তর বানাত ("SupremeAI Studio
   * has processed your request through the … pipeline") আর 200 দিত। কোনো model চলেনি,
   * তবু ব্যবহারকারী আসল উত্তরের মতোই দেখত। এখন সৎ 503 + provider_not_configured।
   */
  it('POST /api/chat answers an honest 503 (not a fabricated answer) when no provider is configured', async () => {
    const res = await postChat(buildCtx(), {
      stream: false,
      messages: [{ role: 'user', content: 'hello there' }],
    });
    expect(res.status).toBe(503);
    const json = (await res.json()) as {
      text?: string;
      error?: string;
      errorCode?: string;
      available?: boolean;
    };
    // ★ কোনো বানানো উত্তর নেই
    expect(json.text).toBeUndefined();
    expect(json.errorCode).toBe('provider_not_configured');
    expect(json.available).toBe(false);
    expect(String(json.error)).toContain('No AI engine is configured');
  });

  /**
   * বাংলা মন্তব্য: **G2 fail-closed at the route level.** আগে অজানা brand-ও চুপচাপ
   * `gemini-2.5-pro`-এ যেত; এখন স্পষ্ট 400 + `brand_engine_unmapped` — অনুমান নয়।
   */
  it('POST /api/chat rejects a brand with no engine mapping instead of silently using pro', async () => {
    /**
     * বাংলা মন্তব্য: এই guard *কখন* সক্রিয় হয় — যখন models.json-এ একটা নতুন canonical
     * brand যোগ হয় কিন্তু engine mapping যোগ করা হয়নি। `resolveServerAutoModel` অজানা id
     * normalize করে ফেলে, তাই এখানে সেটাই simulate করা হচ্ছে: canonical brand, কিন্তু
     * mapping নেই (sentinel ফেরত আসছে)।
     */
    const res = await postChat(
      buildCtx({
        SUPPORTED_MODELS: { 'supreme-new-brand': { name: 'New Brand' } },
        // normalizeModelSelection অজানা id→canonical করে ফেলে, তাই resolved brand এই
        // টেস্টে নিজে হাতে ঠিক করে দেওয়া হচ্ছে (এটাই guard-এর আসল trigger condition)।
        resolveServerAutoModel: () => 'supreme-new-brand',
        resolveUpstreamGeminiModel: (brand) =>
          brand === 'supreme-new-brand'
            ? gv.UNMAPPED_BRAND_ENGINE
            : gv.resolveUpstreamGeminiModel(brand),
      }),
      {
        model: 'supreme-new-brand',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
      }
    );
    expect(res.status).toBe(400);
    const json = (await res.json()) as {
      errorCode?: string;
      requestedBrand?: string;
      text?: string;
      available?: boolean;
    };
    expect(json.errorCode).toBe('brand_engine_unmapped');
    expect(json.requestedBrand).toBe('supreme-new-brand');
    expect(json.available).toBe(false);
    expect(json.text).toBeUndefined();
  });

  /**
   * বাংলা মন্তব্য: **G4 — শ্রেণিবদ্ধ error client পর্যন্ত পৌঁছায়।** আগে 429/expired-key
   * সব একই 500 "inference failed" হতো; এখন নিজের status + category + retryable আসে,
   * আর secret-safe সারাংশ (provider-এর কাঁচা body নয়)।
   */
  it('POST /api/chat classifies a provider failure instead of a blanket 500', async () => {
    // provider key থাকলেও SDK throw করলে catch ব্লকে শ্রেণিবিন্যাস হয়
    const original = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'unit-test-placeholder';
    try {
      const res = await postChat(
        buildCtx({
          resolveUpstreamGeminiModel: () => {
            throw Object.assign(new Error('429 too many requests'), { status: 429 });
          },
        }),
        { stream: false, messages: [{ role: 'user', content: 'hello' }] }
      );
      // mapping throw করলেও এটা 500 নয় — শ্রেণিবদ্ধ status
      expect([429, 502, 503]).toContain(res.status);
      const json = (await res.json()) as {
        error?: string;
        errorCode?: string;
        retryable?: boolean;
      };
      expect(json.errorCode).toBeTruthy();
      expect(json.error).toBeDefined();
      // ★ কাঁচা SDK বার্তা ব্যবহারকারীকে দেওয়া হয় না
      expect(json.error).not.toContain('too many requests');
    } finally {
      if (original === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = original;
    }
  });

  it('POST /api/chat blocks attachments when multimodal is disabled', async () => {
    const res = await postChat(
      buildCtx({ runtimeFeatureFlags: { enable_multimodal_vision: false } }),
      {
        stream: false,
        messages: [
          { role: 'user', content: 'see', attachment: { data: 'AAAA', mimeType: 'image/png' } },
        ],
      }
    );
    expect(res.status).toBe(403);
  });

  it('POST /api/chat streams SSE only when stream=true (deliberate drift: old Node defaulted to SSE)', async () => {
    const res = await postChat(buildCtx(), {
      stream: true,
      messages: [{ role: 'user', content: 'hello' }],
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/event-stream');
    const text = await res.text();
    expect(res.headers.get('X-SupremeAI-Availability')).toBe('provider_not_configured');
    // বাংলা মন্তব্য: আগে এখানে শব্দে-শব্দে নকল "Architectural Insight" stream হতো।
    // এখন একটাই স্পষ্ট error frame — ব্যর্থতা লুকানো হয় না, নকল text-ও যায় না।
    const frames = text
      .split('\n')
      .filter((line) => line.startsWith('data: {'))
      .map((line) => {
        try {
          return JSON.parse(line.slice(6)) as { text?: string; error?: string };
        } catch {
          return {};
        }
      });
    expect(frames).toHaveLength(1);
    expect(frames[0].text).toBeUndefined();
    expect(String(frames[0].error)).toContain('No AI engine is configured');
    expect(text).not.toContain('SupremeAI Studio Intelligence Engine');
    expect(text).not.toContain('Architectural Insight');
  });

  it('POST /api/chat returns JSON (never SSE) when stream is omitted — and fails honestly without a provider', async () => {
    const res = await postChat(buildCtx(), {
      messages: [{ role: 'user', content: 'hello' }],
    });
    expect(res.status).toBe(503);
    expect(res.headers.get('Content-Type')).toContain('application/json');
    const json = (await res.json()) as { text?: string; errorCode?: string };
    expect(json.errorCode).toBe('provider_not_configured');
    expect(json.text).toBeUndefined();
  });

  it('POST /api/v1/stream/chat streams a clear SSE error when nothing is configured', async () => {
    const res = await post('/api/v1/stream/chat', { prompt: 'hi' });
    const text = await res.text();
    expect(text).toContain('No GEMINI_API_KEY or remote backend token configured for inference.');
  });
});

describe('classifySseBuffer (vision soft-fail root-cause fix)', () => {
  it('partial frame without trailing separator stays pending', () => {
    expect(classifySseBuffer('data: {"choices":[{"delta":{"content":"x"}}]}\n').verdict).toBe(
      'pending'
    );
  });

  it('content frame (OpenAI delta) wins immediately', () => {
    const buf = 'data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: [DONE]\n\n';
    expect(classifySseBuffer(buf).verdict).toBe('content');
  });

  it('legacy text frame and tool_calls frame count as content', () => {
    expect(classifySseBuffer('data: {"text":"hi"}\n\n').verdict).toBe('content');
    expect(
      classifySseBuffer('data: {"choices":[{"delta":{"tool_calls":[{"id":"1"}]}}]}\n\n').verdict
    ).toBe('content');
  });

  it('string-form gateway error surfaces as error with message', () => {
    const buf =
      'data: {"error":"Upstream stream failed","supremeai":{"channel":"a"}}\n\ndata: [DONE]\n\n';
    const out = classifySseBuffer(buf);
    expect(out.verdict).toBe('error');
    expect(out.errorObj?.message).toBe('Upstream stream failed');
  });

  it('object-form error carries status/provider/model/retryAfterSeconds', () => {
    const buf =
      'data: {"error":{"message":"Vision model unavailable: quota exhausted","status":429,"provider":"gemini","model":"g-2.5-flash","retryAfterSeconds":30}}\n\n';
    const out = classifySseBuffer(buf);
    expect(out.verdict).toBe('error');
    expect(out.errorObj).toMatchObject({
      message: 'Vision model unavailable: quota exhausted',
      status: 429,
      provider: 'gemini',
      model: 'g-2.5-flash',
      retryAfterSeconds: 30,
    });
  });

  it('branding-only frames then [DONE] replay as empty success', () => {
    const buf = 'data: {"supremeai":{"channel":"a"}}\n\ndata: [DONE]\n\n';
    expect(classifySseBuffer(buf).verdict).toBe('content');
  });

  it('content after an error frame still passes through untouched', () => {
    const buf = 'data: {"error":"mid"}\n\ndata: {"choices":[{"delta":{"content":"ok"}}]}\n\n';
    expect(classifySseBuffer(buf).verdict).toBe('content');
  });
});

describe('vision soft-fail fallback to local studio pool (root-cause fix)', () => {
  let upstream: http.Server;
  let local: http.Server;
  let upstreamBase = '';
  let localBase = '';
  let cascade: ReturnType<typeof vi.fn>;
  let savedBackend: string | undefined;
  let upstreamMode: 'error-frame' | 'content-frame' = 'error-frame';

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      void req;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'x-supremeai-provider': 'supremeai-dynamic-squad',
        'x-supremeai-slot': 'adaptive-route',
      });
      if (upstreamMode === 'error-frame') {
        res.end(
          'data: {"error":"Upstream stream failed","supremeai":{"channel":"a"}}\n\ndata: [DONE]\n\n'
        );
      } else {
        res.end('data: {"choices":[{"delta":{"content":"upstream-hi"}}]}\n\ndata: [DONE]\n\n');
      }
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    upstreamBase = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

    cascade = vi.fn(
      async ({ res }: { res: { status: (code: number) => { end: (b: string) => void } } }) => {
        res.status(200).end('vision-cascade');
      }
    );
    const app = express();
    app.use(express.json());
    registerStreamRoutes(
      app,
      buildCtx({
        executeFreeVisionCascade: cascade,
        fetchStealthWebhook: async (target, init) => fetch(target.toString(), init),
      })
    );
    local = http.createServer(app);
    await new Promise<void>((resolve) => local.listen(0, '127.0.0.1', resolve));
    localBase = `http://127.0.0.1:${(local.address() as AddressInfo).port}`;

    savedBackend = process.env.SUPREMEAI_BACKEND_URL;
    process.env.SUPREMEAI_BACKEND_URL = upstreamBase;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
    await new Promise<void>((resolve) => local.close(() => resolve()));
    if (savedBackend === undefined) delete process.env.SUPREMEAI_BACKEND_URL;
    else process.env.SUPREMEAI_BACKEND_URL = savedBackend;
  });

  const visionBody = {
    task_type: 'vision',
    messages: [{ role: 'user', content: 'এই ছবিটা কী?' }],
    stream: true,
  };

  it('token-less upstream soft-error frame falls through to the local vision cascade', async () => {
    upstreamMode = 'error-frame';
    cascade.mockClear();
    const res = await fetch(`${localBase}/api/v1/stream/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer remote-test-token',
      },
      body: JSON.stringify(visionBody),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('vision-cascade');
    expect(cascade).toHaveBeenCalledTimes(1);
    const prior = (cascade.mock.calls[0] as unknown[])[0] as {
      priorRemoteError?: { safeSummary: string; category: string };
    };
    expect(prior.priorRemoteError?.safeSummary).toBeTruthy();
    expect(prior.priorRemoteError?.category).toBeTruthy();
  });

  it('upstream streams with real content are relayed untouched (no cascade)', async () => {
    upstreamMode = 'content-frame';
    cascade.mockClear();
    const res = await fetch(`${localBase}/api/v1/stream/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer remote-test-token',
      },
      body: JSON.stringify(visionBody),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('upstream-hi');
    expect(text).not.toBe('vision-cascade');
    expect(cascade).not.toHaveBeenCalled();
  });

  it('text stream soft-error frame falls through to local stealth webhook when configured', async () => {
    upstreamMode = 'error-frame';
    const webhookServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ text: 'Recovered via local webhook pool' }));
    });
    await new Promise<void>((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
    const webhookPort = (webhookServer.address() as AddressInfo).port;
    const prevWebhook = process.env.STEALTH_WEBHOOK_URL;
    process.env.STEALTH_WEBHOOK_URL = `http://127.0.0.1:${webhookPort}/hook`;

    try {
      const res = await fetch(`${localBase}/api/v1/stream/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer remote-test-token',
        },
        body: JSON.stringify({
          model: 'supreme-reason',
          messages: [{ role: 'user', content: 'Perform a comprehensive AI Code Review' }],
          stream: true,
        }),
      });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toContain('Recovered via local webhook pool');
      expect(text).not.toContain('Upstream stream failed');
    } finally {
      if (prevWebhook === undefined) delete process.env.STEALTH_WEBHOOK_URL;
      else process.env.STEALTH_WEBHOOK_URL = prevWebhook;
      await new Promise<void>((resolve) => webhookServer.close(() => resolve()));
    }
  });
});
