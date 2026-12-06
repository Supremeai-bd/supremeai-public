/**
 * Runtime-neutral speech text helpers — browser, Node ও Cloudflare Worker তিন জায়গাতেই চলে।
 * বাংলা মন্তব্য (Hono `/api/tts` migration): এগুলো আগে `src/utils/speechUtils.ts`-এ ছিল, যেটা
 * safeStorage/preferences sync-bus টানে — Worker bundle-এ ঢোকানো যায় না, তাই Edge কপিতে এই
 * ফাংশনগুলোর আলাদা (এবং পিছিয়ে পড়া) নকল ছিল। এখন এক কপি; speechUtils এখান থেকে re-export করে।
 * নিয়ম: এখানে storage, window, process বা node:* চলবে না।
 */
import type { AppLanguage } from '../types';
import type { LiveVoiceName } from '../hooks/useLiveVoiceSession';
import { TTS_INTL_VOICES, normalizeTtsLanguage } from './ttsLanguages';
import { isBanglaAppLanguage } from '../utils/appLanguage';

export interface SpeechSegment {
  text: string;
  lang: 'bn-BD' | 'en-US';
}

/**
 * Segments speech strictly at sentence/paragraph boundaries so inline English
 * technical identifiers (e.g. `gateway/api`, `auth shield`, `core`) inside a
 * Bengali sentence stay on ONE single unified voice — preventing mid-sentence
 * male/female voice ping-pong on Android & Neural TTS.
 */
export function splitByScriptSegments(text: string): SpeechSegment[] {
  const clean = text.trim();
  if (!clean) return [];

  const messageHasBengali = /[\u0980-\u09FF]/.test(clean) || detectBengaliOrBanglish(clean);
  if (!messageHasBengali) {
    return [{ text: clean, lang: 'en-US' }];
  }

  // Split only at sentence/line breaks, never mid-sentence around Latin words
  const sentences = clean
    .split(/\n+|(?<=[।.!?])\s+/g)
    .map((s) => s.trim())
    .filter(Boolean);

  const segments: SpeechSegment[] = [];
  for (const sentence of sentences) {
    const sentenceHasBengali =
      /[\u0980-\u09FF]/.test(sentence) || detectBengaliOrBanglish(sentence);
    const latinWordsCount = (sentence.match(/[A-Za-z]{2,}/g) || []).length;
    const isLongPureEnglishParagraph =
      !sentenceHasBengali && sentence.length >= 100 && latinWordsCount >= 12;

    const lang: 'bn-BD' | 'en-US' = isLongPureEnglishParagraph ? 'en-US' : 'bn-BD';
    const prev = segments[segments.length - 1];
    if (prev && prev.lang === lang) {
      prev.text = `${prev.text} ${sentence}`;
    } else {
      segments.push({ text: sentence, lang });
    }
  }

  return segments.length > 0 ? segments : [{ text: clean, lang: 'bn-BD' }];
}

export function chunkSpeechSegment(text: string, maxChars: number = 220): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const chunks: string[] = [];
  let remaining = clean;
  while (remaining.length > maxChars) {
    const slice = remaining.slice(0, maxChars);
    let splitAt = Math.max(
      slice.lastIndexOf('।'),
      slice.lastIndexOf('. '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('? '),
      slice.lastIndexOf(', ')
    );
    if (splitAt < maxChars * 0.4) {
      splitAt = slice.lastIndexOf(' ');
    }
    if (splitAt <= 0) {
      splitAt = maxChars;
    } else {
      splitAt += 1;
    }
    const piece = remaining.slice(0, splitAt).trim();
    if (piece) chunks.push(piece);
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export type BanglaAccentId = 'bn-bd' | 'bn-in';

export const DEFAULT_BANGLA_ACCENT: BanglaAccentId = 'bn-bd';

export const DEFAULT_VOICE_PITCH = 1.0;
export const MIN_VOICE_PITCH = 0.6;
export const MAX_VOICE_PITCH = 1.6;

export function normalizeBanglaAccent(raw: unknown): BanglaAccentId {
  return raw === 'bn-in' ? 'bn-in' : 'bn-bd';
}

export function clampVoicePitch(pitch: number): number {
  if (!Number.isFinite(pitch)) return DEFAULT_VOICE_PITCH;
  return Math.min(MAX_VOICE_PITCH, Math.max(MIN_VOICE_PITCH, Math.round(pitch * 100) / 100));
}

/**
 * Converts client pitch multiplier (0.60 .. 1.60, default 1.00) into an SSML
 * relative pitch percentage string accepted by Edge Neural TTS (e.g. "+15%", "-15%", "+0%").
 */
export function voicePitchToSsml(pitch: number): string {
  const safe = clampVoicePitch(pitch);
  const deltaPct = Math.max(-35, Math.min(35, Math.round((safe - 1.0) * 50)));
  if (deltaPct === 0) return '+0%';
  return deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`;
}

const INTERNATIONAL_EDGE_VOICES = TTS_INTL_VOICES;

export function resolveEdgeNeuralVoice(
  text: string,
  preferredPersona: LiveVoiceName,
  language: AppLanguage,
  banglaAccent: BanglaAccentId = DEFAULT_BANGLA_ACCENT
): { voice: string; lang: string } {
  const hasBengaliScript = /[\u0980-\u09FF]/.test(text);
  const isBanglaFamily = isBanglaAppLanguage(language);
  const isRegionalBanglaDialect = language.startsWith('bn-');
  const preferMale =
    preferredPersona === 'Puck' || preferredPersona === 'Charon' || preferredPersona === 'Fenrir';
  const accent = normalizeBanglaAccent(banglaAccent);

  // Respect explicit international language selection first unless text actually contains Bengali script
  const intlVoice = INTERNATIONAL_EDGE_VOICES[normalizeTtsLanguage(language)];
  if (intlVoice && !isBanglaFamily && !hasBengaliScript) {
    return {
      voice: preferMale ? intlVoice.male : intlVoice.female,
      lang: intlVoice.lang,
    };
  }

  if (
    hasBengaliScript ||
    (isBanglaFamily && !/[A-Za-z]{2,}/.test(text)) ||
    (isBanglaFamily && detectBengaliOrBanglish(text))
  ) {
    if (accent === 'bn-in' && isBanglaFamily && !isRegionalBanglaDialect) {
      return {
        voice: preferMale ? 'bn-IN-BashkarNeural' : 'bn-IN-TanishaaNeural',
        lang: 'bn-IN',
      };
    }
    return {
      voice: preferMale ? 'bn-BD-PradeepNeural' : 'bn-BD-NabanitaNeural',
      lang: 'bn-BD',
    };
  }

  return {
    voice: preferMale ? 'en-US-AndrewMultilingualNeural' : 'en-US-AvaMultilingualNeural',
    lang: 'en-US',
  };
}

const BANGLISH_MARKER_REGEX =
  /\b(kemon|kmn|acho|aso|accho|tumi|apni|tui|amake|tomake|apnake|kothay|kivabe|kibhabe|bhalo|valo|dhonnobad|nomoshkar|korbo|korte|korchi|koro|parbo|parchi|parce|parbe|hocche|hobe|hoye|geche|amader|tomader|apnar|tomar|bolen|bolun|bolte|bolchi|likho|lekho|shuno|janau|jano|lagbe|parina|janina|bujhi|bujhte|achha|accha|khobor|obostha|bangla|bengali|banglate|banglay|banglai)\b/i;

const EXPLICIT_BENGALI_REQUEST_REGEX =
  /\b(in\s+bangla|in\s+bengali|reply\s+in\s+bangla|respond\s+in\s+bangla|speak\s+bangla|speak\s+bengali)\b/i;

export function detectBengaliOrBanglish(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  if (/[\u0980-\u09FF]/.test(clean)) return true;
  if (EXPLICIT_BENGALI_REQUEST_REGEX.test(clean)) return true;
  return BANGLISH_MARKER_REGEX.test(clean);
}
