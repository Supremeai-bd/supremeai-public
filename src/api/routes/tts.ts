import { Hono } from 'hono';
import type { ApiContext, ApiDeps, ApiEnv } from '../app';
import {
  EDGE_TTS_ORIGIN,
  EDGE_TTS_USER_AGENT,
  computeEdgeTtsSecMsGecInput,
  resolveEdgeTtsClientConfig,
} from '../../shared/edgeTtsConfig';
import { createSlidingWindowRateLimiter, extractClientIp } from '../../shared/requestGuard';
import {
  TTS_INTL_VOICES,
  googleTlForLocale,
  normalizeTtsLanguage,
} from '../../shared/ttsLanguages';
import {
  chunkSpeechSegment,
  clampVoicePitch,
  normalizeBanglaAccent,
  resolveEdgeNeuralVoice,
  splitByScriptSegments,
  voicePitchToSsml,
  type BanglaAccentId,
} from '../../shared/speechText';
import type { LiveVoiceName } from '../../hooks/useLiveVoiceSession';
import type { AppLanguage } from '../../types';

/**
 * Multilingual TTS — `POST /api/tts` + `POST /api/tts/edge` (Hono, Node + Cloudflare এক কপি)।
 *
 * বাংলা মন্তব্য — আগে দুই কপি ছিল এবং আচরণ আলাদা হয়ে গিয়েছিল:
 *   - Express (`src/server/routes/tts.ts`): `/api/tts` = Gemini SDK; `/api/tts/edge` = `ws` লাইব্রেরি।
 *   - Edge (`functions/api/tts/edge.ts`): `/api/tts` ও `/api/tts/edge` দুটোই free neural; নিজস্ব
 *     (পিছিয়ে পড়া) ভাষা-হেল্পার নকল; fallback-এ `audioBase64` শুধু প্রথম chunk (desktop bridge
 *     শুধু ওই ফিল্ড পড়ে → লম্বা লেখা কেটে যেত); engine নাম `cf-edge-ws` (CinematicAudioEngine
 *     `edge-ws` খোঁজে)।
 * এখন:
 *   - রানটাইম-নির্দিষ্ট অংশ inject হয় — `deps.openTtsSocket` (Node: `ws`; Edge: fetch Upgrade
 *     ডিফল্ট) আর `deps.synthesizeCloudTts` (শুধু Node দেয়; Gemini SDK public Edge bundle-এ নয়)।
 *   - কড়া নিয়মগুলো দুই রানটাইমেই: প্রতি IP মিনিটে ৩০ (আগে Node ৬০), 32 KiB body (413),
 *     MP3 chunk-প্রতি 4.5s timeout, অন্য method-এ 405, no-store।
 *   - superset response: `voice` + legacy `voiceName`, পূর্ণ `audioBase64`, `chunks`, `engine`।
 *   - Tauri `speech.rs`-এর canonical `voice` param এখন Node-এও মানা হয় (#1322/#437)।
 */

export const TTS_MAX_BODY_BYTES = 32 * 1024;
const NEURAL_MAX_CHARS = 1400;
const CLOUD_MAX_CHARS = 1800;
const WS_TIMEOUT_MS = 2600;
const MP3_CHUNK_TIMEOUT_MS = 4500;
const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const VALID_PERSONAS = new Set<LiveVoiceName>(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);
const EDGE_TTS_HTTPS_BASE =
  'https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1';
const MP3_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

/** Minimal WebSocket surface both runtimes can satisfy (`ws` and Workers WebSocket). */
export interface TtsSocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'error' | 'close', listener: () => void): void;
}

/** Opens an already-connected socket to the Edge Read-Aloud endpoint (https URL given). */
export type OpenTtsSocket = (
  httpsUrl: string,
  headers: Record<string, string>
) => Promise<TtsSocket>;

export interface CloudTtsInput {
  text: string;
  voiceName: LiveVoiceName;
  language: AppLanguage;
  pitch: number;
  accent: BanglaAccentId;
}

export interface CloudTtsResult {
  audioBase64: string;
  mimeType: string;
}

/** `null` = cloud TTS not configured on this runtime → serve the free neural tier instead. */
export type SynthesizeCloudTts = (input: CloudTtsInput) => Promise<CloudTtsResult | null>;

export interface TtsAudioChunk {
  audioBase64: string;
  mimeType: string;
  lang: string;
}

// বাংলা মন্তব্য: Tauri speech.rs ইতিমধ্যে রেজল্ভড voice string পাঠায় — ALLOWED_VOICES-এর সাথে sync।
const CANONICAL_EDGE_VOICES: Record<string, string> = {
  'bn-BD-NabanitaNeural': 'bn-BD',
  'bn-BD-PradeepNeural': 'bn-BD',
  'bn-IN-TanishaaNeural': 'bn-IN',
  'bn-IN-BashkarNeural': 'bn-IN',
  'en-US-AvaMultilingualNeural': 'en-US',
  'en-US-AndrewMultilingualNeural': 'en-US',
};
for (const entry of Object.values(TTS_INTL_VOICES)) {
  CANONICAL_EDGE_VOICES[entry.male] = entry.lang;
  CANONICAL_EDGE_VOICES[entry.female] = entry.lang;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let cursor = 0;
  for (const p of parts) {
    out.set(p, cursor);
    cursor += p.byteLength;
  }
  return out;
}

const XML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

export function escapeXml(input: string): string {
  return input.replace(/[&<>"']/g, (ch) => XML_ENTITIES[ch] ?? ch);
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Edge Read-Aloud binary frame: 2-byte big-endian header length, header text, payload.
 * Returns the audio payload when the header says `Path:audio`, else null.
 */
export function parseAudioFrame(bytes: Uint8Array): Uint8Array | null {
  if (bytes.byteLength < 2) return null;
  const payloadStart = 2 + ((bytes[0] << 8) | bytes[1]);
  if (payloadStart >= bytes.byteLength) return null;
  const header = new TextDecoder().decode(bytes.subarray(2, payloadStart));
  return header.includes('Path:audio') ? bytes.subarray(payloadStart) : null;
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data))
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return null;
}

/** বাংলা মন্তব্য: Workers ডিফল্ট — fetch Upgrade; Node-এর undici এটা দেয় না, তাই Node `ws` inject করে। */
const openViaFetchUpgrade: OpenTtsSocket = async (httpsUrl, headers) => {
  const resp = await fetch(httpsUrl, { headers: { ...headers, Upgrade: 'websocket' } });
  const ws = (
    resp as unknown as { webSocket?: TtsSocket & { accept?: () => void; binaryType?: string } }
  ).webSocket;
  if (!ws) throw new Error('WebSocket upgrade unavailable for Edge TTS');
  ws.accept?.();
  try {
    ws.binaryType = 'arraybuffer';
  } catch {
    // কিছু রানটাইমে read-only — frame তবুও ArrayBuffer/View হিসেবে আসে।
  }
  return ws;
};

async function synthesizeViaEdgeWs(
  text: string,
  voice: string,
  lang: string,
  ssmlPitch: string,
  env: Record<string, string | undefined>,
  open: OpenTtsSocket
): Promise<Uint8Array> {
  const { trustedClientToken, gecVersion } = resolveEdgeTtsClientConfig(env);
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(computeEdgeTtsSecMsGecInput(trustedClientToken))
  );
  const secMsGec = hex(new Uint8Array(digest)).toUpperCase();
  const requestId = crypto.randomUUID().replace(/-/g, '');
  const muid = hex(crypto.getRandomValues(new Uint8Array(16))).toUpperCase();
  const url =
    `${EDGE_TTS_HTTPS_BASE}?TrustedClientToken=${trustedClientToken}` +
    `&Sec-MS-GEC=${secMsGec}&Sec-MS-GEC-Version=${encodeURIComponent(gecVersion)}` +
    `&ConnectionId=${requestId}`;

  const ws = await open(url, {
    Pragma: 'no-cache',
    'Cache-Control': 'no-cache',
    'User-Agent': EDGE_TTS_USER_AGENT,
    Origin: EDGE_TTS_ORIGIN,
    Cookie: `muid=${muid};`,
  });

  return new Promise<Uint8Array>((resolve, reject) => {
    const parts: Uint8Array[] = [];
    let settled = false;
    const finish = (err: Error | null, data?: Uint8Array) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // already closed
      }
      if (err) reject(err);
      else resolve(data ?? new Uint8Array(0));
    };
    const timer = setTimeout(() => finish(new Error('Edge Neural TTS timed out')), WS_TIMEOUT_MS);

    ws.addEventListener('message', (event) => {
      if (typeof event.data === 'string') {
        if (event.data.includes('Path:turn.end')) {
          const merged = concatBytes(parts);
          if (merged.byteLength === 0) finish(new Error('Edge TTS returned empty audio'));
          else finish(null, merged);
        }
        return;
      }
      const bytes = toBytes(event.data);
      const audio = bytes ? parseAudioFrame(bytes) : null;
      if (audio) parts.push(audio);
    });
    ws.addEventListener('error', () => finish(new Error('Edge TTS WebSocket error')));
    ws.addEventListener('close', () => {
      const merged = concatBytes(parts);
      if (merged.byteLength > 0) finish(null, merged);
      else finish(new Error('Edge TTS closed before turn completion'));
    });

    const timestamp = new Date().toString();
    ws.send(
      `X-Timestamp:${timestamp}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
        JSON.stringify({
          context: {
            synthesis: {
              audio: {
                metadataoptions: { sentenceBoundaryEnabled: false, wordBoundaryEnabled: false },
                outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
              },
            },
          },
        })
    );
    // বাংলা মন্তব্য: একটিই voice — বাক্যের মাঝে voice/gender বদল নয়।
    const rate = lang === 'bn-BD' ? '-3%' : '+0%';
    const ssml =
      `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${lang}'>` +
      `<voice name='${voice}'><prosody pitch='${ssmlPitch}' rate='${rate}' volume='+0%'>` +
      `${escapeXml(text)}</prosody></voice></speak>`;
    ws.send(
      `X-RequestId:${requestId}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${timestamp}\r\nPath:ssml\r\n\r\n${ssml}`
    );
  });
}

async function synthesizeViaBilingualMp3(
  text: string,
  voiceLang: string,
  send: typeof fetch
): Promise<TtsAudioChunk[]> {
  // বাংলা মন্তব্য: বাংলা অংশ বাংলায়, বাকিটা নির্বাচিত ভাষায় (hi-IN, es-ES …) — সবসময় ইংরেজি নয়।
  const otherLocale = voiceLang.toLowerCase().startsWith('bn') ? 'en-US' : voiceLang;
  const jobs: Array<{ text: string; tl: string; lang: string }> = [];
  for (const seg of splitByScriptSegments(text)) {
    const lang = seg.lang === 'bn-BD' ? 'bn-BD' : otherLocale;
    for (const piece of chunkSpeechSegment(seg.text, 175)) {
      jobs.push({ text: piece, tl: googleTlForLocale(lang), lang });
    }
  }
  if (jobs.length === 0) throw new Error('No speakable text provided');

  const buffers: Uint8Array[] = new Array(jobs.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < jobs.length) {
      const idx = cursor++;
      const job = jobs[idx];
      const resp = await send(
        `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${job.tl}&q=${encodeURIComponent(job.text)}`,
        {
          headers: { 'User-Agent': MP3_USER_AGENT, Referer: 'https://translate.google.com/' },
          signal: AbortSignal.timeout(MP3_CHUNK_TIMEOUT_MS),
        }
      );
      if (!resp.ok) throw new Error(`TTS chunk HTTP ${resp.status}`);
      buffers[idx] = new Uint8Array(await resp.arrayBuffer());
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, () => worker()));
  return buffers.map((buf, idx) => ({
    audioBase64: bytesToBase64(buf),
    mimeType: 'audio/mpeg',
    lang: jobs[idx].lang,
  }));
}

interface ParsedTtsBody {
  text: string;
  persona: LiveVoiceName;
  directVoice: string;
  language: AppLanguage;
  pitch: number;
  accent: BanglaAccentId;
}

function parseBody(body: Record<string, unknown>): ParsedTtsBody {
  const personaRaw = typeof body.voiceName === 'string' ? body.voiceName.trim() : '';
  const voiceRaw = typeof body.voice === 'string' ? body.voice.trim() : '';
  const pitchRaw =
    typeof body.pitch === 'number' ? body.pitch : Number.parseFloat(String(body.pitch ?? '1'));
  return {
    text: typeof body.text === 'string' ? body.text.trim() : '',
    persona: VALID_PERSONAS.has(personaRaw as LiveVoiceName)
      ? (personaRaw as LiveVoiceName)
      : 'Zephyr',
    directVoice: CANONICAL_EDGE_VOICES[voiceRaw] ? voiceRaw : '',
    // বাংলা মন্তব্য: ডায়ালেক্ট (bn-*) ও আন্তর্জাতিক ভাষা দুটোই সংরক্ষিত (Issue #305)।
    language: normalizeTtsLanguage(body.language) as AppLanguage,
    pitch: clampVoicePitch(pitchRaw),
    accent: normalizeBanglaAccent(body.accent),
  };
}

async function synthesizeNeural(
  c: ApiContext,
  input: ParsedTtsBody,
  deps: ApiDeps
): Promise<Response> {
  const text = input.text.slice(0, NEURAL_MAX_CHARS);
  const resolved = input.directVoice
    ? { voice: input.directVoice, lang: CANONICAL_EDGE_VOICES[input.directVoice] }
    : resolveEdgeNeuralVoice(text, input.persona, input.language, input.accent);
  const ssmlPitch = voicePitchToSsml(input.pitch);
  const common = {
    mimeType: 'audio/mpeg',
    voice: resolved.voice,
    voiceName: resolved.voice,
    lang: resolved.lang,
    pitch: input.pitch,
    accent: input.accent,
    ssmlPitch,
    tier: 'edge-neural',
  };
  try {
    const audio = await synthesizeViaEdgeWs(
      text,
      resolved.voice,
      resolved.lang,
      ssmlPitch,
      (c.env ?? {}) as Record<string, string | undefined>,
      deps.openTtsSocket ?? openViaFetchUpgrade
    );
    const base64 = bytesToBase64(audio);
    return c.json(
      {
        ...common,
        audioBase64: base64,
        chunks: [{ audioBase64: base64, mimeType: 'audio/mpeg', lang: resolved.lang }],
        pitchAppliedServerSide: true,
        engine: 'edge-ws',
      },
      200,
      NO_STORE
    );
  } catch (wsErr) {
    console.warn('[tts] Edge WebSocket synthesis failed, falling back to bilingual MP3:', wsErr);
  }
  try {
    const chunks = await synthesizeViaBilingualMp3(text, resolved.lang, deps.fetch ?? fetch);
    // বাংলা মন্তব্য: পূর্ণ অডিও — শুধু audioBase64 পড়া caller (desktop bridge) যেন কাটা না শোনে।
    const full = concatBytes(
      chunks.map((ch) => Uint8Array.from(atob(ch.audioBase64), (x) => x.charCodeAt(0)))
    );
    return c.json(
      {
        ...common,
        voiceName: `${resolved.lang} Bilingual`,
        audioBase64: bytesToBase64(full),
        chunks,
        pitchAppliedServerSide: false,
        engine: 'free-bilingual-mp3',
      },
      200,
      NO_STORE
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Edge Neural TTS unavailable.';
    console.warn('[tts] neural TTS unavailable (client fails open):', message);
    return c.json({ error: message }, 503, NO_STORE);
  }
}

export function createTtsRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  // বাংলা মন্তব্য: ওপেন-প্রক্সি/কোটা অপব্যবহার রোধে প্রতি IP মিনিটে ৩০ (Issue #306) — দুই পাথ মিলিয়ে।
  const limiter = createSlidingWindowRateLimiter({
    maxEvents: 30,
    windowMs: 60_000,
    maxTrackedKeys: 4000,
  });

  const guard = async (c: ApiContext): Promise<ParsedTtsBody | Response> => {
    const origin = c.req.header('Origin');
    if (
      origin &&
      deps.isOriginAllowed &&
      !deps.isOriginAllowed(
        origin,
        new URL(c.req.url).origin,
        (c.env ?? {}) as Record<string, string | undefined>
      )
    ) {
      return c.json({ error: 'Origin is not permitted for TTS synthesis.' }, 403, NO_STORE);
    }
    const limit = limiter(extractClientIp(c.req.raw.headers));
    if (!limit.allowed) {
      return c.json(
        {
          error: 'TTS rate limit reached. Please wait before retrying.',
          retryAfterSec: limit.retryAfterSec,
        },
        429,
        { ...NO_STORE, 'Retry-After': String(limit.retryAfterSec) }
      );
    }
    const declared = Number(c.req.header('Content-Length') ?? '0');
    if (declared > TTS_MAX_BODY_BYTES)
      return c.json({ error: 'Payload too large.' }, 413, NO_STORE);
    const raw = await c.req.arrayBuffer();
    if (raw.byteLength > TTS_MAX_BODY_BYTES)
      return c.json({ error: 'Payload too large.' }, 413, NO_STORE);
    let body: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(raw) || '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      body = {};
    }
    const input = parseBody(body);
    if (!input.text) {
      return c.json({ error: 'Text is required for speech synthesis.' }, 400, NO_STORE);
    }
    return input;
  };

  app.post('/api/tts/edge', async (c) => {
    const input = await guard(c);
    return input instanceof Response ? input : synthesizeNeural(c, input, deps);
  });

  app.post('/api/tts', async (c) => {
    const input = await guard(c);
    if (input instanceof Response) return input;
    if (deps.synthesizeCloudTts) {
      try {
        const cloud = await deps.synthesizeCloudTts({
          text: input.text.slice(0, CLOUD_MAX_CHARS),
          voiceName: input.persona,
          language: input.language,
          pitch: input.pitch,
          accent: input.accent,
        });
        if (cloud) {
          return c.json(
            {
              audioBase64: cloud.audioBase64,
              mimeType: cloud.mimeType,
              voiceName: input.persona,
              pitch: input.pitch,
              accent: input.accent,
              pitchAppliedServerSide: false,
              tier: 'cloud-optional',
            },
            200,
            NO_STORE
          );
        }
      } catch (err) {
        // বাংলা মন্তব্য: configured cloud ব্যর্থ হলে নীরবে অন্য tier নয় — 502 (Node-এর আগের চুক্তি)।
        const message = err instanceof Error ? err.message : 'Cloud TTS failed.';
        console.error('[tts] cloud TTS failed:', err);
        return c.json({ error: message }, 502, NO_STORE);
      }
    }
    // বাংলা মন্তব্য: cloud tier নেই (Edge) বা key নেই (Node) → free neural tier (আগে Node 503 দিত)।
    return synthesizeNeural(c, input, deps);
  });

  for (const path of ['/api/tts', '/api/tts/edge']) {
    app.all(path, (c) =>
      c.json({ error: 'Method not allowed.' }, 405, { ...NO_STORE, Allow: 'POST' })
    );
  }

  return app;
}
