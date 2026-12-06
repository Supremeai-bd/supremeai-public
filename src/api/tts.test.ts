// @vitest-environment node
// বাংলা মন্তব্য: unified Hono `/api/tts*` — Edge (inject ছাড়া) ও Node (inject সহ) দুই রূপ এক কপিতে।
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp, type ApiDeps } from './app';
import {
  TTS_MAX_BODY_BYTES,
  bytesToBase64,
  escapeXml,
  parseAudioFrame,
  type OpenTtsSocket,
  type TtsSocket,
} from './routes/tts';
import { onRequest as edgeTts } from '../../functions/api/tts/edge';

const ORIGIN = 'https://supremeai-studio.pages.dev';
const TRANSLATE = 'https://translate.google.com';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Edge Read-Aloud binary frame: 2-byte header length + header + payload. */
function audioFrame(payload: number[]): ArrayBuffer {
  const header = new TextEncoder().encode('X-RequestId:x\r\nPath:audio\r\n');
  const out = new Uint8Array(2 + header.length + payload.length);
  out[0] = header.length >> 8;
  out[1] = header.length & 0xff;
  out.set(header, 2);
  out.set(payload, 2 + header.length);
  return out.buffer;
}

/** Fake connected socket: replies with two audio frames then turn.end. */
function fakeSocketOpener(sent: string[] = []): OpenTtsSocket {
  return async () => {
    const listeners: Record<string, Array<(ev?: { data: unknown }) => void>> = {};
    const socket: TtsSocket = {
      send(data) {
        sent.push(data);
        if (data.includes('Path:ssml')) {
          queueMicrotask(() => {
            listeners.message?.forEach((fn) => fn({ data: audioFrame([1, 2]) }));
            listeners.message?.forEach((fn) => fn({ data: audioFrame([3]) }));
            listeners.message?.forEach((fn) => fn({ data: 'Path:turn.end\r\n' }));
          });
        }
      },
      close() {},
      addEventListener: ((type: string, fn: (ev?: { data: unknown }) => void) => {
        (listeners[type] ??= []).push(fn);
      }) as TtsSocket['addEventListener'],
    };
    return socket;
  };
}

const failingSocket: OpenTtsSocket = async () => {
  throw new Error('ws offline');
};

function post(app: ReturnType<typeof createApiApp>, path: string, body: unknown, headers = {}) {
  return app.request(
    `${ORIGIN}${path}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
    {}
  );
}

function mp3Fetch(bytes: number[][] = [[0x49, 0x44, 0x33]]): typeof fetch {
  let i = 0;
  return vi.fn(async (input: RequestInfo | URL) => {
    if (new URL(String(input)).origin !== TRANSLATE) throw new Error('unexpected fetch');
    return new Response(new Uint8Array(bytes[i++ % bytes.length]), { status: 200 });
  }) as unknown as typeof fetch;
}

describe('unified /api/tts* Hono route', () => {
  it('neural success: parses audio frames, applies SSML pitch server-side, escapes XML', async () => {
    const sent: string[] = [];
    const app = createApiApp({ openTtsSocket: fakeSocketOpener(sent) });
    const res = await post(app, '/api/tts/edge', { text: 'a < b & "c"', pitch: 1.2 });
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.engine).toBe('edge-ws');
    expect(body.pitchAppliedServerSide).toBe(true);
    expect(body.audioBase64).toBe(bytesToBase64(new Uint8Array([1, 2, 3])));
    expect(body.voice).toBe(body.voiceName);
    expect(body.ssmlPitch).toBe('+10%');
    const ssml = sent.find((m) => m.includes('Path:ssml')) ?? '';
    expect(ssml).toContain('a &lt; b &amp; &quot;c&quot;');
    expect(ssml).toContain("pitch='+10%'");
  });

  it('honours a canonical Tauri voice string and ignores unknown ones', async () => {
    const app = createApiApp({ openTtsSocket: fakeSocketOpener() });
    const direct = (await (
      await post(app, '/api/tts/edge', { text: 'hello', voice: 'bn-IN-BashkarNeural' })
    ).json()) as { voice: string; lang: string };
    expect(direct).toMatchObject({ voice: 'bn-IN-BashkarNeural', lang: 'bn-IN' });

    const unknown = (await (
      await post(app, '/api/tts/edge', { text: 'hello', voice: 'evil<voice>' })
    ).json()) as { voice: string };
    expect(unknown.voice).toBe('en-US-AvaMultilingualNeural');
  });

  it('MP3 fallback returns the FULL audio in audioBase64 (desktop bridge reads only that field)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = createApiApp({
      openTtsSocket: failingSocket,
      fetch: mp3Fetch([
        [1, 1],
        [2, 2],
      ]),
    });
    const long = `${'আমি বাংলায় কথা বলি। '.repeat(12)}`;
    const body = (await (await post(app, '/api/tts/edge', { text: long })).json()) as {
      engine: string;
      audioBase64: string;
      chunks: Array<{ audioBase64: string }>;
    };
    expect(body.engine).toBe('free-bilingual-mp3');
    expect(body.chunks.length).toBeGreaterThan(1);
    const joined = body.chunks.map((c) => atob(c.audioBase64)).join('');
    expect(atob(body.audioBase64)).toBe(joined);
  });

  it('returns 503 when both neural engines fail', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = createApiApp({
      openTtsSocket: failingSocket,
      fetch: vi.fn(async () => new Response('no', { status: 429 })) as unknown as typeof fetch,
    });
    expect((await post(app, '/api/tts/edge', { text: 'hi' })).status).toBe(503);
  });

  it('/api/tts: cloud tier when injected; neural tier when absent (Edge) or not configured', async () => {
    const cloud: ApiDeps['synthesizeCloudTts'] = vi.fn(async () => ({
      audioBase64: 'QUJD',
      mimeType: 'audio/wav',
    }));
    const withCloud = createApiApp({
      synthesizeCloudTts: cloud,
      openTtsSocket: fakeSocketOpener(),
    });
    const c1 = (await (await post(withCloud, '/api/tts', { text: 'hi' })).json()) as {
      tier: string;
    };
    expect(c1.tier).toBe('cloud-optional');

    const edge = createApiApp({ openTtsSocket: fakeSocketOpener() });
    const c2 = (await (await post(edge, '/api/tts', { text: 'hi' })).json()) as { tier: string };
    expect(c2.tier).toBe('edge-neural');

    const notConfigured = createApiApp({
      synthesizeCloudTts: async () => null,
      openTtsSocket: fakeSocketOpener(),
    });
    const c3 = (await (await post(notConfigured, '/api/tts', { text: 'hi' })).json()) as {
      tier: string;
    };
    expect(c3.tier).toBe('edge-neural');
  });

  it('a configured cloud tier that fails returns 502 instead of silently switching tiers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = createApiApp({
      synthesizeCloudTts: async () => {
        throw new Error('quota');
      },
      openTtsSocket: fakeSocketOpener(),
    });
    const res = await post(app, '/api/tts', { text: 'hi' });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'quota' });
  });

  it('validation: 400 empty/malformed, 413 oversize, 405 other methods', async () => {
    const app = createApiApp({ openTtsSocket: fakeSocketOpener() });
    expect((await post(app, '/api/tts/edge', { text: '   ' })).status).toBe(400);
    expect((await post(app, '/api/tts/edge', '{not json')).status).toBe(400);
    expect((await post(app, '/api/tts', '[1,2]')).status).toBe(400);
    const huge = await post(app, '/api/tts/edge', { text: 'x'.repeat(TTS_MAX_BODY_BYTES + 10) });
    expect(huge.status).toBe(413);
    const get = await app.request(`${ORIGIN}/api/tts`, { method: 'GET' }, {});
    expect(get.status).toBe(405);
    expect(get.headers.get('Allow')).toBe('POST');
  });

  it('rate-limits each client IP to 30 requests per minute across both paths', async () => {
    const app = createApiApp({ openTtsSocket: fakeSocketOpener() });
    const ip = { 'cf-connecting-ip': '203.0.113.9' };
    for (let i = 0; i < 30; i++) {
      const path = i % 2 ? '/api/tts' : '/api/tts/edge';
      expect((await post(app, path, { text: 'hi' }, ip)).status).toBe(200);
    }
    const limited = await post(app, '/api/tts/edge', { text: 'hi' }, ip);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(
      (await post(app, '/api/tts/edge', { text: 'hi' }, { 'cf-connecting-ip': '203.0.113.10' }))
        .status
    ).toBe(200);
  });

  it('origin allowlist is enforced only when the adapter injects it (Edge), with 403', async () => {
    const app = createApiApp({
      openTtsSocket: fakeSocketOpener(),
      isOriginAllowed: (origin) => origin === ORIGIN,
    });
    expect(
      (await post(app, '/api/tts/edge', { text: 'hi' }, { Origin: 'https://evil.example' })).status
    ).toBe(403);
    expect((await post(app, '/api/tts/edge', { text: 'hi' }, { Origin: ORIGIN })).status).toBe(200);
    // Node: no injection → origin is not checked (unchanged behaviour)
    const node = createApiApp({ openTtsSocket: fakeSocketOpener() });
    expect(
      (await post(node, '/api/tts/edge', { text: 'hi' }, { Origin: 'https://evil.example' })).status
    ).toBe(200);
  });

  it('Pages adapter: disallowed origin → 403; text required → 400', async () => {
    const res = await edgeTts({
      request: new Request(`${ORIGIN}/api/tts/edge`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'hi' }),
      }),
      env: {},
    });
    expect(res.status).toBe(403);
    const empty = await edgeTts({
      request: new Request(`${ORIGIN}/api/tts/edge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.7' },
        body: JSON.stringify({ text: '' }),
      }),
      env: {},
    });
    expect(empty.status).toBe(400);
  });

  it('frame parser and XML escaping helpers', () => {
    expect(parseAudioFrame(new Uint8Array(audioFrame([9, 8])))).toEqual(new Uint8Array([9, 8]));
    expect(parseAudioFrame(new Uint8Array([0]))).toBeNull();
    expect(escapeXml(`<'&">`)).toBe('&lt;&apos;&amp;&quot;&gt;');
  });
});
