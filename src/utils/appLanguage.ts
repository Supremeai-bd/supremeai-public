/**
 * Supported app-language codes — a leaf module (no store / i18n imports) so the
 * stores can validate a saved language without a circular import.
 *
 * বাংলা: আগে customer store "bn" ছাড়া সব কিছুকে "en" বানিয়ে ফেলত — তাই চাটগাঁইয়া /
 * সিলেটি / রাজশাহী / নোয়াখাইল্যা বাছলেই সাথে সাথে ইংরেজিতে ফিরে যেত। এখন এই তালিকার
 * যেকোনো কোড যেমন আছে তেমনই সেভ থাকে; শুধু অচেনা মান হলে fallback।
 * `src/utils/i18n.ts`-এর APP_LANGUAGE_OPTIONS-এর সাথে মিল টেস্টে যাচাই করা হয়।
 */
import type { AppLanguage } from '../types';
import { dialectProfileFor } from '../config/dialectProfiles';
import type { DialectProfile } from '../config/dialectProfiles';

export const SUPPORTED_APP_LANGUAGE_CODES = [
  'en',
  'bn',
  'bn-ctg',
  'bn-syl',
  'bn-raj',
  'bn-nkh',
  'es',
  'fr',
  'ar',
  'hi',
  'zh',
  'ja',
  'de',
  'pt',
] as const;

const SUPPORTED = new Set<string>(SUPPORTED_APP_LANGUAGE_CODES);

/**
 * বাংলা মন্তব্য: ইনপুট মানটি বৈধ অ্যাপ ভাষা বা ডায়ালেক্ট কোড কি না তা যাচাই করে।
 */
export function isSupportedAppLanguage(raw: unknown): raw is AppLanguage {
  return typeof raw === 'string' && SUPPORTED.has(raw.trim().toLowerCase());
}

/** Returns the saved language when it is a supported code, otherwise `fallback`. */
export function normalizeSupportedLanguage(
  raw: unknown,
  fallback: AppLanguage = 'en'
): AppLanguage {
  if (typeof raw !== 'string') return fallback;
  const code = raw.trim().toLowerCase();
  return SUPPORTED.has(code) ? (code as AppLanguage) : fallback;
}

/** Language the chat/TTS backends understand: every Bangla variant is "bn". */
export function toChatLanguage(raw: unknown): 'en' | 'bn' {
  const code = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return code === 'bn' || code.startsWith('bn-') ? 'bn' : 'en';
}

/** Value for `<html lang>` — dialect codes are not valid BCP-47, so use the base. */
export function htmlLangFor(raw: unknown): string {
  const code = normalizeSupportedLanguage(raw);
  return code.startsWith('bn-') ? 'bn' : code;
}

/**
 * বাংলা মন্তব্য (root-fix): আগে অনেক জায়গায় `lang === 'bn'` কঠোর তুলনা ছিল — ফলে
 * 'bn-raj'/'bn-ctg' জাতীয় ডায়ালেক্ট কোড বাংলা নয় ধরে wsBridge 'en' দিত, live-voice
 * নোটিশ ইংরেজি হয়ে যেত। সব জায়গায় এই এক হেল্পার ব্যবহার হবে — leaf মডিউল, তাই
 * client/server দুই পাশেই নিরাপদে ইমপোর্ট করা যায়।
 */
export function isBanglaAppLanguage(raw: unknown): boolean {
  const code = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return code === 'bn' || code.startsWith('bn-');
}

/**
 * টেক্সট-চ্যাট সিস্টেম-প্রম্পটের ডায়ালেক্ট ব্লক (root-fix #dialect):
 * আগে শুধু "write naturally in that dialect" লিখা থাকত — তিন ফাঁক:
 *   (১) মডেল অঞ্চলের নাম কনটেন্টে ঢুকিয়ে দিত ("রাজশাহী শহরের গল্প"),
 *   (২) আসল ডায়ালেক্ট শব্দ/উদাহরণ না দিলে ভাষা থাকত প্রমিত,
 *   (৩) টেকনিক্যাল উত্তরেও ডায়ালেক্ট মিশত।
 * এখন ৩-স্তর নিয়ম: অ্যান্টি-লিক + ক্রিয়েটিভ/কথোপকথনে টেক্সট-লেভেল ডায়ালেক্ট
 * (রেজিস্ট্রির আসল শব্দভান্ডার) + টেকনিক্যালে প্রমিত বাংলা।
 */
export function dialectInstructionFor(raw: unknown): string {
  const profile = dialectProfileFor(raw);
  if (!profile) return '';
  return `\n\n[DIALECT-VOICE — speech-style setting, NOT a topic]\n` +
    `ভাষা-সেটিং: বাংলা > ${profile.nativeLabel} (${profile.englishLabel})। এটি কেবল বাচনভঙ্গি/উচ্চারণের সেটিং — বিষয়বস্তু নয়।\n` +
    `1) NEVER set or mention this region, city, its people or landmarks in replies/stories unless the user explicitly asks about the region. Dialect = HOW you speak, not WHERE content happens.\n` +
    `2) গল্প, কবিতা, অবতার-সংলাপ, আড্ডা: সংলাপ ও বর্ণনা এই ডায়ালেক্টের টানে লেখো (বাংলা হরফে)। শব্দ-রূপ: ${profile.styleGuide}\n` +
    `3) কোড, ডিবাগ, টেকনিক্যাল ব্যাখ্যা, অফিসিয়াল সামারি: পরিষ্কার প্রমিত বাংলা — ডায়ালেক্ট মেশাবে না।`;
}

/**
 * 3D avatar / live-voice সেশনের জন্য ভয়েস-ডেলিভারি নির্দেশ (root-fix):
 * আগে App.tsx লাইভ সেশনে ডায়ালেক্ট পাঠাতই না — তাই ভয়েস সবসময় প্রমিত বাংলায় পড়ত।
 * এখন এই এক্সপোর্ট সিস্টেম-ইনস্ট্রাকশনের সাথে যুক্ত হয় — ডায়ালেক্টের ছন্দ, গতি ও
 * উচ্চারণের নির্দেশ রেজিস্ট্রি থেকে স্বয়ংক্রিয়ভাবে আসে।
 */
export function dialectVoiceInstructionFor(raw: unknown): string {
  const profile = dialectProfileFor(raw);
  if (!profile) return '';
  return `\n\n[DIALECT VOICE DELIVERY] When speaking Bengali, use this regional delivery: ${profile.voiceDelivery}. Dialect words in the text are intentional — pronounce them as written; never silently convert them to standard Bengali.`;
}

export type { DialectProfile };

