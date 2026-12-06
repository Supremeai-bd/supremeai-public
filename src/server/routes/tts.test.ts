// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { generateContentMock, wsShouldFail } = vi.hoisted(() => ({
  generateContentMock: vi.fn(),
  wsShouldFail: { value: true },
}));

vi.mock('@google/genai', () => ({
  Modality: { AUDIO: 'AUDIO' },
  GoogleGenAI: class {
    models = { generateContent: generateContentMock };
  },
}));

vi.mock('ws', async () => {
  const { EventEmitter } = await import('node:events');
  class MockWebSocket extends EventEmitter {
    static OPEN = 1;
    static CONNECTING = 0;
    readyState = 0;
    constructor() {
      super();
      queueMicrotask(() => {
        if (wsShouldFail.value) {
          this.emit('error', new Error('ws offline'));
        }
      });
    }
    binaryType = 'nodebuffer';
    send() {}
    close() {}
    terminate() {}
  }
  return { WebSocket: MockWebSocket };
});

import { mountApiOnExpress } from '../../api/node';
import { createGeminiCloudTts, openNodeTtsSocket } from '../ttsNodeDeps';

const realFetch = globalThis.fetch;
const TRANSLATE_ORIGIN = 'https://translate.google.com';

// বাংলা মন্তব্য: Express-এর পুরনো `routes/tts.ts` এখন unified Hono রুট (`src/api/routes/tts.ts`);
// এই টেস্ট Node-এর আসল wiring — mountApiOnExpress + Node deps (ws, Gemini) — একই তিন কেসে যাচাই করে।
describe('Node /api/tts wiring — cloud Gemini TTS & Edge bilingual fallback (unified Hono route)', () => {
  let blocked = false;
  let srv: http.Server;
  let url = '';

  beforeAll(async () => {
    const app = express();
    mountApiOnExpress(app, {
      isBlocked: () => blocked,
      openTtsSocket: openNodeTtsSocket,
      synthesizeCloudTts: createGeminiCloudTts(),
    });
    srv = http.createServer(app);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => srv.close(() => r()));
  });

  beforeEach(() => {
    blocked = false;
    wsShouldFail.value = true;
    generateContentMock.mockReset();
    vi.stubEnv('GEMINI_API_KEY', '');
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('enforces WAF block (403), text required (400); placeholder GEMINI_API_KEY serves the free neural tier', async () => {
    blocked = true;
    expect((await realFetch(`${url}/api/tts`, { method: 'POST' })).status).toBe(403);
    expect((await realFetch(`${url}/api/tts/edge`, { method: 'POST' })).status).toBe(403);

    blocked = false;
    expect(
      (
        await realFetch(`${url}/api/tts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: '   ' }),
        })
      ).status
    ).toBe(400);

    // বাংলা মন্তব্য: আগে 503 দিত; এখন Edge-এর মতো key না থাকলে free neural tier (ws ব্যর্থ → MP3)।
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).origin === TRANSLATE_ORIGIN) {
        return new Response(new Uint8Array([0x49, 0x44, 0x33]), { status: 200 });
      }
      return realFetch(input, init);
    }) as unknown as typeof fetch;
    vi.stubEnv('GEMINI_API_KEY', 'MY_GEMINI_API_KEY');
    const neural = await realFetch(`${url}/api/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hello' }),
    });
    expect(neural.status).toBe(200);
    const neuralBody = (await neural.json()) as { tier: string; engine: string };
    expect(neuralBody.tier).toBe('edge-neural');
    expect(neuralBody.engine).toBe('free-bilingual-mp3');
    expect(generateContentMock).not.toHaveBeenCalled();
  });

  it('normalizes unknown voiceName to Zephyr on /api/tts and returns 502 on empty model audio', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'live-key');
    generateContentMock.mockResolvedValueOnce({
      candidates: [
        { content: { parts: [{ inlineData: { data: 'QUJD', mimeType: 'audio/wav' } }] } },
      ],
    });

    const ok = (await (
      await realFetch(`${url}/api/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Hello SupremeAI', voiceName: 'UnknownVoice', pitch: 5 }),
      })
    ).json()) as { audioBase64: string; voiceName: string; tier: string };
    expect(ok.audioBase64).toBe('QUJD');
    expect(ok.voiceName).toBe('Zephyr');
    expect(ok.tier).toBe('cloud-optional');

    generateContentMock.mockResolvedValueOnce({ candidates: [] });
    expect(
      (
        await realFetch(`${url}/api/tts`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: 'Empty check' }),
        })
      ).status
    ).toBe(502);
  });

  it('falls back from Edge WebSocket to free bilingual MP3 and returns 503 if fallback fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).origin === TRANSLATE_ORIGIN) {
        return new Response(new Uint8Array([0x49, 0x44, 0x33]), { status: 200 });
      }
      return realFetch(input, init);
    }) as unknown as typeof fetch;

    const ok = (await (
      await realFetch(`${url}/api/tts/edge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: 'Welcome to SupremeAI Studio today. আজকে আবহাওয়া অনেক সুন্দর এবং শান্ত।',
          language: 'bn-BD',
        }),
      })
    ).json()) as { engine: string; audioBase64: string; chunks: Array<{ lang: string }> };
    expect(ok.engine).toBe('free-bilingual-mp3');
    expect(ok.chunks.length).toBeGreaterThanOrEqual(1);
    expect(ok.audioBase64.length).toBeGreaterThan(0);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).origin === TRANSLATE_ORIGIN) {
        return new Response('blocked', { status: 429 });
      }
      return realFetch(input, init);
    }) as unknown as typeof fetch;

    expect(
      (
        await realFetch(`${url}/api/tts/edge`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: 'Offline check' }),
        })
      ).status
    ).toBe(503);
  });
});
