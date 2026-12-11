// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as gv from '../geminiVision';
import { classifyVisionHttpError } from '../../shared/visionRouting';
import type { StreamContext } from './stream';
import { registerStreamRoutes } from './stream';
import { createChatRoutes } from '../../api/routes/chat';
import { createChatNodeBackend } from '../chatNodeBackend';
import type { UsageRecord } from '../usageLedger';

/**
 * বাংলা মন্তব্য: Phase 0 → 1 plan Step 1-এর integration proof। `chatService`-এর primary
 * path `/api/v1/stream/chat` এবং JSON fallback `/api/chat` — দুটোই এই Node process-এ চলে;
 * দুই path-ই ledger লেখে। Provider stub, কিন্তু route/gateway/backend/sink boundary বাস্তব।
 */

const records: UsageRecord[] = [];
let failSink = false;
let failProviderStream = false;
let nonStreamUsageMetadata: unknown = {
  promptTokenCount: 20,
  candidatesTokenCount: 5,
  totalTokenCount: 25,
};

const fakeStream = async function* () {
  if (failProviderStream) throw new Error('429 resource exhausted');
  yield {
    text: 'hello',
    usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7, totalTokenCount: 18 },
    candidates: [],
  };
};

// Preserve the SDK's non-client exports and stub only provider methods.
vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  return {
    ...actual,
    GoogleGenAI: class {
      models = {
        generateContentStream: () => fakeStream(),
        generateContent: async () => ({
          text: 'plain answer',
          candidates: [],
          usageMetadata: nonStreamUsageMetadata,
        }),
      };
    },
  };
});

const savedEnv = { ...process.env };
let chatApp: ReturnType<typeof createChatRoutes>;
let streamServer: http.Server;
let streamBase = '';
let streamContext: StreamContext;

function ctx(overrides: Partial<StreamContext> = {}): StreamContext {
  return {
    isIpBlocked: () => false,
    platformConfig: { defaultModelId: 'supreme-spark', maintenanceMode: false, modelPolicies: {} },
    customerDirectory: [],
    runtimeFeatureFlags: { enable_multimodal_vision: true, enable_rag_grounding: true },
    SUPPORTED_MODELS: { 'supreme-spark': { name: 'Spark' }, 'supreme-core': { name: 'Core' } },
    TIER_RANK: { Free: 0, Pro: 1, Enterprise: 2 },
    verifyBearerIdentity: async (token) =>
      token === 'tok_valid-test-token'
        ? { email: 'pro@example.test', isAdmin: false, tier: 'Pro', userId: 'user_42' }
        : null,
    verifyAdminAuthorization: async () => ({ ok: false }),
    resolveServerAutoModel: (requestedModel) =>
      requestedModel === 'supremeai-web' ? 'supremeai-web' : 'supreme-core',
    resolveUpstreamGeminiModel: () => 'gemini-2.5-pro',
    isUnmappedBrandEngine: gv.isUnmappedBrandEngine,
    buildGeminiPartsFromMessage: gv.buildGeminiPartsFromMessage,
    buildGeminiGenerateConfig: gv.buildGeminiGenerateConfig,
    collectGroundingSourcesAndUsage: gv.collectGroundingSourcesAndUsage,
    executeFreeVisionCascade: vi.fn(async ({ res }) => {
      res.status(200).end('vision');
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

beforeAll(async () => {
  process.env.GEMINI_API_KEY = 'test-key-for-ledger';
  delete process.env.STEALTH_WEBHOOK_URL;
  delete process.env.SUPREMEAI_BACKEND_URL;
  streamContext = ctx({
    usageSink: {
      insert: async (record) => {
        if (failSink) throw new Error('ledger down');
        records.push(record);
      },
    },
    isKnownThreatUrl: async () => false,
    // বাংলা মন্তব্য: webhook route-এ DNS/reputation guard আলাদা পরীক্ষা হয়; এই ledger fixture শুধু HTTP response contract মক করে।
    fetchStealthWebhook: async (url, init, beforeRequest) => {
      await beforeRequest(url);
      return globalThis.fetch(url, init);
    },
  });
  chatApp = createChatRoutes({ chatBackend: createChatNodeBackend(streamContext) });

  const expressApp = express();
  expressApp.use(express.json());
  registerStreamRoutes(expressApp, streamContext);
  streamServer = http.createServer(expressApp);
  await new Promise<void>((resolve) => streamServer.listen(0, '127.0.0.1', resolve));
  const address = streamServer.address() as AddressInfo;
  streamBase = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => streamServer.close(() => resolve()));
  process.env = savedEnv;
});

async function postChat(body: unknown, headers: Record<string, string> = {}) {
  const res = await chatApp.request('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, text };
}

async function postPrimaryStream(body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${streamBase}/api/v1/stream/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, text: await res.text() };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('usage ledger covers the real Node completion paths', () => {
  it('records provider-measured usage on the /api/chat streaming path', async () => {
    records.length = 0;
    const { status } = await postChat({
      stream: true,
      messages: [{ role: 'user', content: 'hello there' }],
    });
    await settle();
    expect(status).toBe(200);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      promptTokens: 11,
      candidateTokens: 7,
      requestedBrand: 'supreme-core',
      servedEngine: 'gemini-2.5-pro',
      outcome: 'ok',
      tier: 'Free',
    });
  });

  it('records JSON fallback completions and verified user/tier/session metadata', async () => {
    records.length = 0;
    const { status } = await postChat(
      {
        session_id: 'session_pro_123',
        messages: [{ role: 'user', content: 'hello there' }],
      },
      { Authorization: 'Bearer tok_valid-test-token' }
    );
    await settle();
    expect(status).toBe(200);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      promptTokens: 20,
      candidateTokens: 5,
      userId: 'user_42',
      conversationId: 'session_pro_123',
      tier: 'Pro',
      firstTokenMs: null,
    });
  });

  it('preserves explicit zero but keeps absent provider counters null', async () => {
    records.length = 0;
    nonStreamUsageMetadata = { promptTokenCount: 0 };
    const { status } = await postChat({ messages: [{ role: 'user', content: 'hello there' }] });
    nonStreamUsageMetadata = {
      promptTokenCount: 20,
      candidatesTokenCount: 5,
      totalTokenCount: 25,
    };
    await settle();
    expect(status).toBe(200);
    expect(records[0]?.promptTokens).toBe(0);
    expect(records[0]?.candidateTokens).toBeNull();
  });

  it('records a provider failure without presenting it as a successful completion', async () => {
    records.length = 0;
    failProviderStream = true;
    const { status, text } = await postPrimaryStream({
      model: 'supreme-core',
      stream: true,
      messages: [{ role: 'user', content: 'hello there' }],
    });
    failProviderStream = false;
    await settle();
    expect(status).toBe(200); // SSE headers already sent; failure is an SSE error frame
    expect(text).toContain('error');
    expect(records).toHaveLength(1);
    expect(records[0]?.outcome).toMatch(/^error:/);
  });

  it('records MoA primary and critic calls as correlated provider attempts', async () => {
    records.length = 0;
    const { status } = await postChat({
      run_config: { moa_verify: true },
      messages: [{ role: 'user', content: 'Check this short answer.' }],
    });
    await settle();
    expect(status).toBe(200);
    expect(records).toHaveLength(2);
    const primary = records.find((record) => record.attemptKind === 'completion');
    const critic = records.find((record) => record.attemptKind === 'moa_critic');
    expect(primary).toMatchObject({
      attemptIndex: 1,
      servedEngine: 'gemini-2.5-pro',
      promptTokens: 20,
      outcome: 'ok',
    });
    expect(critic).toMatchObject({
      requestId: primary?.requestId,
      attemptIndex: 2,
      servedEngine: 'gemini-2.5-pro',
      promptTokens: 20,
      outcome: 'ok',
    });
  });

  it('records the primary /api/v1/stream/chat local Gemini path', async () => {
    records.length = 0;
    const { status, text } = await postPrimaryStream({
      session_id: 'session_primary_789',
      model: 'supreme-core',
      stream: true,
      messages: [{ role: 'user', content: 'hello there' }],
    });
    await settle();
    expect(status).toBe(200);
    expect(text).toContain('hello');
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      promptTokens: 11,
      candidateTokens: 7,
      requestedBrand: 'supreme-core',
      servedEngine: 'gemini-2.5-pro',
      conversationId: 'session_primary_789',
      outcome: 'ok',
    });
  });

  it('records a failed webhook relay and correlated local fallback as separate attempts', async () => {
    records.length = 0;
    const webhookUrl = 'https://usage-ledger-webhook.invalid/run';
    process.env.STEALTH_WEBHOOK_URL = webhookUrl;
    const realFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const calledUrl =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (calledUrl === webhookUrl) return new Response('', { status: 503 });
        return realFetch(input, init);
      })
    );

    try {
      const { status, text } = await postPrimaryStream({
        model: 'supremeai-web',
        stream: true,
        messages: [{ role: 'user', content: 'hello there' }],
      });
      await settle();
      expect(status).toBe(200);
      expect(text).toContain('hello');
      expect(records).toHaveLength(2);
      expect(records[0]).toMatchObject({
        attemptIndex: 1,
        attemptKind: 'webhook_relay',
        servedEngine: 'webhook-relay',
        outcome: 'error:provider_unavailable',
        promptTokens: null,
      });
      expect(records[1]).toMatchObject({
        requestId: records[0]?.requestId,
        attemptIndex: 2,
        attemptKind: 'completion',
        servedEngine: 'gemini-2.5-pro',
        outcome: 'ok',
        promptTokens: 11,
      });
    } finally {
      vi.unstubAllGlobals();
      delete process.env.STEALTH_WEBHOOK_URL;
    }
  });

  it('blocks a threat-listed webhook redirect before fetching it and falls back to Gemini', async () => {
    records.length = 0;
    const webhookUrl = 'https://relay.example.test/run';
    const threatUrl = 'https://phish.example.test/landing';
    process.env.STEALTH_WEBHOOK_URL = webhookUrl;
    const originalThreatChecker = streamContext.isKnownThreatUrl;
    const originalWebhookFetcher = streamContext.fetchStealthWebhook;
    const threatChecker = vi.fn(
      async (target: string | URL) => new URL(target).hostname === 'phish.example.test'
    );
    const webhookFetcher = vi.fn(
      async (target: URL, init: RequestInit, beforeRequest: (target: URL) => Promise<void>) => {
        await beforeRequest(target);
        await beforeRequest(new URL(threatUrl));
        return globalThis.fetch(target, init);
      }
    );
    streamContext.isKnownThreatUrl = threatChecker;
    streamContext.fetchStealthWebhook = webhookFetcher;

    const realFetch = globalThis.fetch;
    const fetchSpy = vi.fn(realFetch);
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const { status, text } = await postPrimaryStream({
        model: 'supremeai-web',
        stream: true,
        messages: [{ role: 'user', content: 'hello there' }],
      });
      await settle();
      expect(status).toBe(200);
      expect(text).toContain('hello');
      expect(webhookFetcher).toHaveBeenCalledOnce();
      expect(threatChecker).toHaveBeenCalledWith(new URL(webhookUrl));
      expect(threatChecker).toHaveBeenCalledWith(new URL(threatUrl));
      expect(fetchSpy).not.toHaveBeenCalledWith(webhookUrl, expect.anything());
      expect(fetchSpy).not.toHaveBeenCalledWith(threatUrl, expect.anything());
      expect(records[0]).toMatchObject({
        attemptKind: 'webhook_relay',
        outcome: 'error:known_threat_url',
      });
      expect(records[1]).toMatchObject({ attemptKind: 'completion', outcome: 'ok' });
    } finally {
      vi.unstubAllGlobals();
      delete process.env.STEALTH_WEBHOOK_URL;
      streamContext.isKnownThreatUrl = originalThreatChecker;
      streamContext.fetchStealthWebhook = originalWebhookFetcher;
    }
  });

  it('still completes the answer when the ledger sink fails', async () => {
    records.length = 0;
    failSink = true;
    const { status, text } = await postChat({
      stream: true,
      messages: [{ role: 'user', content: 'hello there' }],
    });
    failSink = false;
    expect(status).toBe(200);
    expect(text).toContain('hello');
    expect(records).toHaveLength(0);
  });
});
