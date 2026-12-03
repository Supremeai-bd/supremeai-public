import { useEffect, useState } from 'react';
import { AppLanguage } from '../types';
import { resolveApiUrl } from '../config/env';
import { useAppPreferencesStore } from '../stores/useAppPreferencesStore';
import { EN_DICT } from '../locales/en';
import type { TranslationKeys } from '../locales/en';
import { safeStorage } from './safeStorage';

export type { TranslationKeys };
export { EN_DICT } from '../locales/en';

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

// বাংলা মন্তব্য: ফ্রন্টএন্ড বান্ডিলে শুধু EN_DICT থাকে; অন্য যেকোনো ভাষা DB/Auto-Translate থেকে লোড হয়।
const DYNAMIC_TRANSLATIONS: Record<string, Record<TranslationKeys, string>> = {
  en: EN_DICT,
};

const listeners = new Set<() => void>();
const inflightLoads = new Map<string, Promise<void>>();
// বাংলা মন্তব্য: disk cache থাকলেও প্রতি session-এ একবার DB/API revalidation চাই।
const refreshedLanguages = new Set<string>();

function validDictionary(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (!entries.length || entries.some(([, text]) => typeof text !== 'string')) return null;
  // বাংলা মন্তব্য: অজানা key বাদ; React render-এ object/array ঢুকতে পারবে না।
  return Object.fromEntries(entries.filter(([key]) => Object.hasOwn(EN_DICT, key)));
}

function readCachedDict(lang: string): Record<TranslationKeys, string> | null {
  try {
    const raw = safeStorage.getItem(`supremeai_i18n_cache_${lang}`);
    const parsed = raw ? validDictionary(JSON.parse(raw)) : null;
    return parsed ? { ...EN_DICT, ...parsed } : null;
  } catch {
    return null;
  }
}

export async function loadLanguageDictionary(lang: string): Promise<void> {
  const code = (lang || 'en').trim().toLowerCase();
  if (code === 'en' || refreshedLanguages.has(code)) return;
  if (inflightLoads.has(code)) return inflightLoads.get(code);

  const localCached = readCachedDict(code);
  if (localCached && !DYNAMIC_TRANSLATIONS[code]) {
    DYNAMIC_TRANSLATIONS[code] = localCached;
    listeners.forEach((cb) => cb());
  }

  const job = (async () => {
    try {
      const res = await fetch(resolveApiUrl(`/api/i18n/${encodeURIComponent(code)}`));
      if (!res.ok) return;
      const data = (await res.json()) as {
        lang?: string;
        source?: string;
        translations?: unknown;
      } | null;
      // বাংলা মন্তব্য: fallback-en সফল অনুবাদ নয়; পুরোনো local text রেখে পরের switch-এ retry।
      if (data?.lang !== code || (data.source !== 'database' && data.source !== 'auto-translated'))
        return;
      const dictionary = validDictionary(data.translations);
      if (!dictionary || !Object.keys(dictionary).length) return;

      DYNAMIC_TRANSLATIONS[code] = { ...EN_DICT, ...dictionary };
      refreshedLanguages.add(code);
      // বাংলা মন্তব্য: missing-key English fallback শুধু render-এ; translated cache-এ নয়।
      safeStorage.setItem(`supremeai_i18n_cache_${code}`, JSON.stringify(dictionary));
      listeners.forEach((cb) => cb());
    } catch {
      // বাংলা মন্তব্য: offline-এ cached ভাষা থাকবে; সফল refresh না হলে retry বন্ধ নয়।
    } finally {
      inflightLoads.delete(code);
    }
  })();

  inflightLoads.set(code, job);
  return job;
}

export const TRANSLATIONS: Record<string, Record<TranslationKeys, string>> = DYNAMIC_TRANSLATIONS;

export function getTranslation(lang?: AppLanguage): Record<TranslationKeys, string> {
  const code = (lang || 'en').trim().toLowerCase();
  if (code === 'en') return EN_DICT;
  if (DYNAMIC_TRANSLATIONS[code]) return DYNAMIC_TRANSLATIONS[code];
  const cached = readCachedDict(code);
  if (cached) {
    DYNAMIC_TRANSLATIONS[code] = cached;
    return cached;
  }
  return EN_DICT;
}

export function useI18n() {
  const language = useAppPreferencesStore((s) => s.language || 'en');
  const setLanguage = useAppPreferencesStore((s) => s.setLanguage);
  const [, setTick] = useState(0);

  useEffect(() => {
    const onUpdate = () => setTick((n) => n + 1);
    listeners.add(onUpdate);
    if (language && language !== 'en') {
      void loadLanguageDictionary(language);
    }
    return () => {
      listeners.delete(onUpdate);
    };
  }, [language]);

  return {
    lang: language,
    setLanguage,
    t: getTranslation(language),
  };
}
