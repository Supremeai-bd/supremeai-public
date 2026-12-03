/**
 * অভিন্ন স্পিচ-টু-টেক্সট (STT) ক্যাসকেড ইঞ্জিন (Cloudflare Edge + Express Server)।
 *
 * বাংলা মন্তব্য: ভয়েস মেসেজ ট্রান্সক্রিপশনের জন্য Groq Whisper (`whisper-large-v3-turbo`),
 * OpenAI Whisper (`whisper-1`), এবং Google Gemini (`gemini-2.5-flash` -> `gemini-2.5-pro`)
 * ডায়নামিক ক্যাসকেড চালায়। পূর্বের অকার্যকর `gemini-3.5-transcribe` মডেল রেফারেন্স সরিয়ে
 * আসল মাল্টিমোডাল মডেল ব্যবহার করা হয়েছে; `gemini-2.0-flash` ফলব্যাক deprecated হওয়ায়
 * সরিয়ে `gemini-2.5-pro` দিয়ে প্রতিস্থাপন করা হয়েছে (Issue #1323)।
 */

export const MAX_AUDIO_BASE64_CHARS = 16_000_000; // ~12 MB decoded audio budget

const ALLOWED_AUDIO_MIMES: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/flac': 'flac',
};

export interface NormalizedAudioInput {
  base64Data: string;
  bytes: Uint8Array;
  mimeType: string;
  fileName: string;
}

export interface SttProviderKeys {
  groqKeys: string[];
  openaiKeys: string[];
  geminiKeys: string[];
}

export interface SttCascadeSuccess {
  ok: true;
  transcript: string;
  model: string;
  source: 'groq' | 'openai' | 'gemini';
}

export interface SttCascadeFailure {
  ok: false;
  status: number;
  error: string;
}

export type SttCascadeOutcome = SttCascadeSuccess | SttCascadeFailure;

// বাংলা মন্তব্য: এনভায়রনমেন্ট বা কন্টেক্সট ম্যাপ থেকে একাধিক প্রোভাইডার কী (পুলসহ) সংগ্রহ করা
export function collectSttProviderKeys(
  env?: Record<string, string | undefined>
): SttProviderKeys {
  const source = env || {};
  const extract = (prefixes: string[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    const pushKey = (raw?: string) => {
      if (!raw) return;
      for (const part of raw.split(',')) {
        const clean = part.trim().replace(/^['"]|['"]$/g, '');
        if (clean.length >= 12 && !seen.has(clean)) {
          seen.add(clean);
          out.push(clean);
        }
      }
    };

    for (const prefix of prefixes) {
      pushKey(source[prefix]);
      pushKey(source[`${prefix}S`]);
      for (let i = 1; i <= 10; i++) {
        pushKey(source[`${prefix}_${i}`]);
      }
    }
    return out;
  };

  return {
    groqKeys: extract(['GROQ_API_KEY']),
    openaiKeys: extract(['OPENAI_API_KEY']),
    geminiKeys: extract(['GEMINI_API_KEY', 'GOOGLE_API_KEY']),
  };
}

// বাংলা মন্তব্য: ইনকামিং base64 অডিও ও MIME টাইপ যাচাই এবং বাইটে রূপান্তর করা
export function normalizeAudioInput(
  rawAudioData: unknown,
  rawMimeType?: unknown
): { ok: true; value: NormalizedAudioInput } | { ok: false; status: number; error: string } {
  if (typeof rawAudioData !== 'string' || !rawAudioData.trim()) {
    return {
      ok: false,
      status: 400,
      error: 'Missing or invalid base64 "audioData" string.',
    };
  }

  const trimmed = rawAudioData.trim();
  const commaIdx = trimmed.indexOf(',');
  const base64Data = (
    trimmed.startsWith('data:') && commaIdx >= 0 ? trimmed.slice(commaIdx + 1) : trimmed
  ).replace(/\s+/g, '');

  if (!base64Data) {
    return {
      ok: false,
      status: 400,
      error: 'Empty base64 "audioData" payload.',
    };
  }
  if (base64Data.length > MAX_AUDIO_BASE64_CHARS) {
    return {
      ok: false,
      status: 413,
      error: 'Audio payload exceeds maximum 12 MB transcription limit.',
    };
  }

  const headerMimeMatch = trimmed.startsWith('data:')
    ? /^data:([^;,]+)/i.exec(trimmed)
    : null;
  const candidateMime = String(rawMimeType || headerMimeMatch?.[1] || 'audio/webm')
    .split(';')[0]
    .trim()
    .toLowerCase();

  const normalizedMime =
    candidateMime === 'audio/mp3'
      ? 'audio/mpeg'
      : candidateMime === 'audio/x-wav'
        ? 'audio/wav'
        : candidateMime === 'audio/x-m4a' || candidateMime === 'audio/m4a'
          ? 'audio/mp4'
          : ALLOWED_AUDIO_MIMES[candidateMime]
            ? candidateMime
            : 'audio/webm';

  const ext = ALLOWED_AUDIO_MIMES[normalizedMime] || 'webm';

  try {
    let bytes: Uint8Array;
    if (typeof Buffer !== 'undefined') {
      bytes = new Uint8Array(Buffer.from(base64Data, 'base64'));
    } else {
      const binary = atob(base64Data);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
    }
    if (bytes.byteLength === 0) {
      return { ok: false, status: 400, error: 'Decoded audio buffer is empty.' };
    }
    return {
      ok: true,
      value: {
        base64Data,
        bytes,
        mimeType: normalizedMime,
        fileName: `voice-input.${ext}`,
      },
    };
  } catch {
    return { ok: false, status: 400, error: 'Invalid base64 encoding in "audioData".' };
  }
}

async function transcribeViaWhisperCompatible(
  endpointUrl: string,
  apiKey: string,
  model: string,
  audio: NormalizedAudioInput,
  language: string | undefined,
  fetchImpl: typeof fetch
): Promise<{ ok: boolean; transcript: string; error?: string }> {
  const form = new FormData();
  const safeCopy = new Uint8Array(audio.bytes.byteLength);
  safeCopy.set(audio.bytes);
  const blob = new Blob([safeCopy.buffer], { type: audio.mimeType });
  form.append('file', blob, audio.fileName);
  form.append('model', model);
  form.append('response_format', 'json');
  const isoLang = String(language || '')
    .trim()
    .toLowerCase()
    .split('-')[0];
  if (isoLang && /^[a-z]{2}$/.test(isoLang)) {
    form.append('language', isoLang);
  }

  const res = await fetchImpl(endpointUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    return {
      ok: false,
      transcript: '',
      error: `HTTP ${res.status}: ${errText.slice(0, 200)}`,
    };
  }

  const payload = (await res.json().catch(() => null)) as { text?: string } | null;
  const text = String(payload?.text || '').trim();
  return text
    ? { ok: true, transcript: text }
    : { ok: false, transcript: '', error: 'Empty Whisper transcript.' };
}

const GEMINI_STT_MODELS = ['gemini-2.5-flash', 'gemini-2.5-pro'] as const; // Issue #1323: gemini-2.0-flash deprecated, replaced with a confirmed-working fallback

async function transcribeViaGeminiFlash(
  apiKey: string,
  audio: NormalizedAudioInput,
  language: string | undefined,
  fetchImpl: typeof fetch
): Promise<{ ok: boolean; transcript: string; model?: string; error?: string }> {
  const langHint =
    String(language || '')
      .toLowerCase()
      .startsWith('bn')
      ? 'The speaker may speak in Bengali (বাংলা), English, or mixed Banglish — preserve Bengali words in বাংলা script.'
      : 'Preserve the exact spoken language (Bengali in বাংলা script, English in English).';

  let lastErr = 'Gemini transcription failed.';
  for (const model of GEMINI_STT_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: audio.mimeType,
                  data: audio.base64Data,
                },
              },
              {
                text: `Transcribe the spoken words in this audio accurately verbatim. ${langHint} Output ONLY the transcribed text with zero extra commentary. If there is only silence, output an empty string.`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      lastErr = `${model} HTTP ${res.status}: ${errText.slice(0, 180)}`;
      continue;
    }

    const data = (await res.json().catch(() => null)) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    } | null;
    const text = (data?.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || '')
      .join('')
      .trim();
    if (text) {
      return { ok: true, transcript: text, model };
    }
    lastErr = `${model} returned empty transcript.`;
  }

  return { ok: false, transcript: '', error: lastErr };
}

// বাংলা মন্তব্য: উপলব্ধ সব STT প্রোভাইডারে ক্রমানুসারে ট্রান্সক্রিপশন চেষ্টা করে (Groq -> OpenAI -> Gemini)
export async function executeSttProviderCascade(options: {
  audio: NormalizedAudioInput;
  keys: SttProviderKeys;
  language?: string;
  fetchImpl?: typeof fetch;
}): Promise<SttCascadeOutcome> {
  const { audio, keys, language, fetchImpl = fetch } = options;
  const totalKeys =
    keys.groqKeys.length + keys.openaiKeys.length + keys.geminiKeys.length;

  if (totalKeys === 0) {
    return {
      ok: false,
      status: 503,
      error:
        'Audio transcription service unavailable: configure GROQ_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY.',
    };
  }

  let lastError = 'All configured STT providers failed.';

  for (const groqKey of keys.groqKeys.slice(0, 2)) {
    try {
      const res = await transcribeViaWhisperCompatible(
        'https://api.groq.com/openai/v1/audio/transcriptions',
        groqKey,
        'whisper-large-v3-turbo',
        audio,
        language,
        fetchImpl
      );
      if (res.ok) {
        return {
          ok: true,
          transcript: res.transcript,
          model: 'whisper-large-v3-turbo',
          source: 'groq',
        };
      }
      if (res.error) lastError = res.error;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  for (const openaiKey of keys.openaiKeys.slice(0, 2)) {
    try {
      const res = await transcribeViaWhisperCompatible(
        'https://api.openai.com/v1/audio/transcriptions',
        openaiKey,
        'whisper-1',
        audio,
        language,
        fetchImpl
      );
      if (res.ok) {
        return {
          ok: true,
          transcript: res.transcript,
          model: 'whisper-1',
          source: 'openai',
        };
      }
      if (res.error) lastError = res.error;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  for (const geminiKey of keys.geminiKeys.slice(0, 2)) {
    try {
      const res = await transcribeViaGeminiFlash(geminiKey, audio, language, fetchImpl);
      if (res.ok) {
        return {
          ok: true,
          transcript: res.transcript,
          model: res.model || 'gemini-2.5-flash',
          source: 'gemini',
        };
      }
      if (res.error) lastError = res.error;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    ok: false,
    status: 502,
    error: `Audio transcription failed across providers (${lastError}).`,
  };
}
