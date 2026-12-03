/**
 * বাংলা মন্তব্য: locale syntax/menu/formatting-এর leaf SSOT; provider voice capability আলাদা।
 * নতুন DB locale persist/hydrate হতে আর static allowlist বাড়াতে হয় না।
 */
import type { AppLanguage } from '../types';
import { dialectProfileFor } from '../config/dialectProfiles';
import type { DialectProfile } from '../config/dialectProfiles';

export const APP_LANGUAGE_OPTIONS: Array<{
  id: AppLanguage;
  label: string;
  nativeLabel: string;
  description: string;
  badge: string;
}> = [
  {
    id: 'en',
    label: 'English',
    nativeLabel: 'English',
    description: 'Interface and AI chat/voice replies default to English.',
    badge: 'EN',
  },
  {
    id: 'bn',
    label: 'Bangla (Bengali)',
    nativeLabel: 'বাংলা',
    description: 'ইন্টারফেস এবং AI চ্যাট ও ভয়েস উত্তর বাংলায় থাকবে।',
    badge: 'বাং',
  },
  {
    id: 'bn-ctg',
    label: 'Chittagonian (Chatgaiya)',
    nativeLabel: 'চাটগাঁইয়া',
    description: 'চট্টগ্রামের আঞ্চলিক ভাষায় ইন্টারফেস ও AI উত্তর।',
    badge: 'CTG',
  },
  {
    id: 'bn-syl',
    label: 'Sylheti',
    nativeLabel: 'সিলেটি',
    description: 'সিলেটের আঞ্চলিক ভাষায় ইন্টারফেস ও AI উত্তর।',
    badge: 'SYL',
  },
  {
    id: 'bn-raj',
    label: 'Rajshahi (Varendri)',
    nativeLabel: 'রাজশাহী',
    description: 'রাজশাহীর আঞ্চলিক ভাষায় ইন্টারফেস ও AI উত্তর।',
    badge: 'RAJ',
  },
  {
    id: 'bn-nkh',
    label: 'Noakhali (Noakhailla)',
    nativeLabel: 'নোয়াখাইল্যা',
    description: 'নোয়াখালীর আঞ্চলিক ভাষায় ইন্টারফেস ও AI উত্তর।',
    badge: 'NKH',
  },
  {
    id: 'es',
    label: 'Spanish',
    nativeLabel: 'Español',
    description: 'Interfaz y respuestas de IA en español.',
    badge: 'ES',
  },
  {
    id: 'fr',
    label: 'French',
    nativeLabel: 'Français',
    description: 'Interface et réponses IA en français.',
    badge: 'FR',
  },
  {
    id: 'ar',
    label: 'Arabic',
    nativeLabel: 'العربية',
    description: 'الواجهة وردود الذكاء الاصطناعي باللغة العربية.',
    badge: 'AR',
  },
  {
    id: 'hi',
    label: 'Hindi',
    nativeLabel: 'हिन्दी',
    description: 'इंटरफ़ेस और AI उत्तर हिन्दी में।',
    badge: 'HI',
  },
  {
    id: 'zh',
    label: 'Chinese (Simplified)',
    nativeLabel: '简体中文',
    description: '界面和 AI 回复使用简体中文。',
    badge: 'ZH',
  },
  {
    id: 'ja',
    label: 'Japanese',
    nativeLabel: '日本語',
    description: 'インターフェースとAIの応答を日本語にします。',
    badge: 'JA',
  },
  {
    id: 'de',
    label: 'German',
    nativeLabel: 'Deutsch',
    description: 'Oberfläche und KI-Antworten auf Deutsch.',
    badge: 'DE',
  },
  {
    id: 'pt',
    label: 'Portuguese',
    nativeLabel: 'Português',
    description: 'Interface e respostas de IA em português.',
    badge: 'PT',
  },
];

// বাংলা মন্তব্য: এটি bootstrap menu, provider capability allowlist নয়; DB থেকে নতুন code যোগ হয়।
export const SUPPORTED_APP_LANGUAGE_CODES = APP_LANGUAGE_OPTIONS.map((option) => option.id);
const APP_LANGUAGE_CODE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/;

/**
 * বাংলা মন্তব্য: ইনপুট মানটি বৈধ অ্যাপ ভাষা বা ডায়ালেক্ট কোড কি না তা যাচাই করে।
 */
export function isSupportedAppLanguage(raw: unknown): raw is AppLanguage {
  return typeof raw === 'string' && APP_LANGUAGE_CODE.test(raw.trim().toLowerCase());
}

/** বাংলা মন্তব্য: syntactically valid saved code রাখি; এটি provider support-এর দাবি নয়। */
export function normalizeSupportedLanguage(
  raw: unknown,
  fallback: AppLanguage = 'en'
): AppLanguage {
  if (typeof raw !== 'string') return fallback;
  const code = raw.trim().toLowerCase();
  return APP_LANGUAGE_CODE.test(code) ? (code as AppLanguage) : fallback;
}

/** বাংলা মন্তব্য: কেবল legacy bilingual notices/OCR-এর adapter; chat reply locale নয়। */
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
  return (
    `\n\n[DIALECT-VOICE — speech-style setting, NOT a topic]\n` +
    `ভাষা-সেটিং: বাংলা > ${profile.nativeLabel} (${profile.englishLabel})। এটি কেবল বাচনভঙ্গি/উচ্চারণের সেটিং — বিষয়বস্তু নয়।\n` +
    `1) NEVER set or mention this region, city, its people or landmarks in replies/stories unless the user explicitly asks about the region. Dialect = HOW you speak, not WHERE content happens.\n` +
    `2) গল্প, কবিতা, অবতার-সংলাপ, আড্ডা: সংলাপ ও বর্ণনা এই ডায়ালেক্টের টানে লেখো (বাংলা হরফে)। শব্দ-রূপ: ${profile.styleGuide}\n` +
    `3) কোড, ডিবাগ, টেকনিক্যাল ব্যাখ্যা, অফিসিয়াল সামারি: পরিষ্কার প্রমিত বাংলা — ডায়ালেক্ট মেশাবে না।`
  );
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

/** বাংলা মন্তব্য: selected locale-এর script থেকে document direction; নতুন locale-এ আলাদা তালিকা নয়। */
export function textDirectionFor(raw: unknown): 'rtl' | 'ltr' {
  try {
    const script = new Intl.Locale(htmlLangFor(raw)).maximize().script || '';
    return ['Arab', 'Hebr', 'Thaa', 'Nkoo', 'Adlm', 'Rohg', 'Syrc'].includes(script)
      ? 'rtl'
      : 'ltr';
  } catch {
    return 'ltr';
  }
}

/** বাংলা মন্তব্য: UI-এর নির্বাচিত code-ই text/live reply policy; voice support আলাদা capability। */
export function responseLanguageInstructionFor(raw: unknown): string {
  const code = normalizeSupportedLanguage(raw);
  let label: string = code;
  try {
    label = new Intl.DisplayNames(['en'], { type: 'language' }).of(htmlLangFor(code)) || code;
  } catch {
    /* বাংলা মন্তব্য: custom dialect code-এ validated code-ই যথেষ্ট। */
  }
  return (
    `Selected response language: ${label} (${code}). Respond and speak naturally in this language by default. Follow another language only when the user explicitly requests it. Keep code syntax, identifiers and commands unchanged.` +
    dialectInstructionFor(code)
  );
}

/** বাংলা মন্তব্য: database-এ dictionary যোগ হলে selector-এ নতুন code আসবে; locale file নয়। */
export function registerAvailableLanguages(codes: unknown): void {
  if (!Array.isArray(codes)) return;
  for (const code of codes) {
    if (!isSupportedAppLanguage(code)) continue;
    const id = normalizeSupportedLanguage(code);
    if (APP_LANGUAGE_OPTIONS.some((option) => option.id === id)) continue;
    let label: string = id;
    let nativeLabel: string = id;
    try {
      label = new Intl.DisplayNames(['en'], { type: 'language' }).of(id) || id;
      nativeLabel = new Intl.DisplayNames([id], { type: 'language' }).of(id) || id;
    } catch {
      /* বাংলা মন্তব্য: browser locale metadata না জানলে raw code দেখাবে। */
    }
    APP_LANGUAGE_OPTIONS.push({
      id,
      label,
      nativeLabel,
      description: label,
      badge: id.toUpperCase(),
    });
  }
}
