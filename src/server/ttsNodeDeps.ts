import { GoogleGenAI, Modality } from '@google/genai';
import { WebSocket } from 'ws';
import { buildBanglaSpeechStylePrompt, detectBengaliOrBanglish } from '../utils/speechUtils';
import type { OpenTtsSocket, SynthesizeCloudTts, TtsSocket } from '../api/routes/tts';

/**
 * Node-only TTS deps for the unified Hono `/api/tts*` routes (`src/api/routes/tts.ts`).
 * বাংলা মন্তব্য: রুট-লজিক Hono-তে এক কপি; এখানে শুধু যা Worker-এ চলে না —
 *   - `ws` লাইব্রেরি (Node-এর undici fetch WebSocket Upgrade ও custom Origin/Cookie header দেয় না);
 *   - Gemini SDK cloud tier (Edge bundle-এ provider SDK ঢোকানো হয় না; key শুধু Node env-এ)।
 */

const SOCKET_OPEN_TIMEOUT_MS = 2600;

export const openNodeTtsSocket: OpenTtsSocket = (httpsUrl, headers) =>
  new Promise<TtsSocket>((resolve, reject) => {
    const ws = new WebSocket(httpsUrl.replace(/^https:/, 'wss:'), { headers });
    ws.binaryType = 'arraybuffer';
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error('Edge Neural TTS socket open timed out'));
    }, SOCKET_OPEN_TIMEOUT_MS);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve({
        send: (data) => ws.send(data),
        close: () => ws.close(),
        addEventListener: ((
          type: 'message' | 'error' | 'close',
          listener: (ev?: unknown) => void
        ) => {
          if (type === 'message') {
            ws.on('message', (data: ArrayBuffer | Buffer, isBinary: boolean) =>
              // বাংলা মন্তব্য: binaryType=arraybuffer হলে text frame-ও ArrayBuffer — তাই UTF-8 decode।
              listener({
                data: isBinary ? data : Buffer.from(data as ArrayBuffer).toString('utf8'),
              })
            );
          } else {
            ws.on(type, () => listener());
          }
        }) as TtsSocket['addEventListener'],
      });
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err instanceof Error ? err : new Error('Edge Neural TTS WebSocket error'));
    });
  });

const PLACEHOLDER_KEYS = new Set(['', 'MY_GEMINI_API_KEY']);

/** Gemini neural TTS (cloud-optional tier). Returns null when no key is configured. */
export function createGeminiCloudTts(
  readKey: () => string | undefined = () => process.env.GEMINI_API_KEY
): SynthesizeCloudTts {
  return async ({ text, voiceName, language, accent }) => {
    const apiKey = readKey()?.trim() ?? '';
    if (PLACEHOLDER_KEYS.has(apiKey)) return null;

    const client = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: 'v1beta', headers: { 'User-Agent': 'aistudio-build' } },
    });
    const hasBengali = /[\u0980-\u09FF]/.test(text) || detectBengaliOrBanglish(text);
    const style = buildBanglaSpeechStylePrompt({
      pitch: 1.0,
      accent,
      hasBengali,
      hasLatin: /[A-Za-z]/.test(text),
      language,
    });
    const response = await client.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [{ text, speechMetadata: { style } } as unknown as Record<string, unknown>],
        },
      ],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
      },
    });
    const inline = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
    if (!inline?.data) throw new Error('TTS model returned empty audio.');
    return { audioBase64: inline.data, mimeType: inline.mimeType || 'audio/wav' };
  };
}
