import { useEffect, useState } from 'react';
import { AppLanguage } from '../types';
import { resolveApiUrl } from '../config/env';
import { useAppPreferencesStore } from '../stores/useAppPreferencesStore';
import { EN_DICT } from '../locales/en';
import type { TranslationKeys } from '../locales/en';
import { safeStorage } from './safeStorage';
import { getSyncAuthToken } from '../sync/realtimeSync';
import { registerAvailableLanguages } from './appLanguage';

export type { TranslationKeys };
export { EN_DICT } from '../locales/en';

export { APP_LANGUAGE_OPTIONS } from './appLanguage';

// বাংলা মন্তব্য: ফ্রন্টএন্ড বান্ডিলে শুধু EN_DICT থাকে; অন্য যেকোনো ভাষা DB/Auto-Translate থেকে লোড হয়।
const DYNAMIC_TRANSLATIONS: Record<string, Record<TranslationKeys, string>> = {
  en: EN_DICT,
};

const listeners = new Set<() => void>();
const inflightLoads = new Map<string, Promise<void>>();
// বাংলা মন্তব্য: disk cache থাকলেও প্রতি session-এ একবার DB/API revalidation চাই।
const refreshedLanguages = new Set<string>();
export type DictionaryStatus = 'idle' | 'loading' | 'ready' | 'partial' | 'unsaved' | 'unavailable';
const dictionaryStatuses = new Map<string, DictionaryStatus>();
// বাংলা মন্তব্য: render fallback এবং সত্যিকারের translated key আলাদা রাখা হয়।
const loadedTranslations = new Map<string, Record<string, string>>();
export function getDictionaryStatus(lang: string): DictionaryStatus {
  return lang === 'en' ? 'ready' : (dictionaryStatuses.get(lang) ?? 'idle');
}
function setDictionaryStatus(lang: string, status: DictionaryStatus) {
  dictionaryStatuses.set(lang, status);
  listeners.forEach((cb) => cb());
}

let catalogLoaded = false;
let catalogLoad: Promise<void> | null = null;

/** বাংলা মন্তব্য: DB dictionary index একবার/session পড়ি; offline bootstrap menu অক্ষত। */
export async function loadAvailableLanguages(): Promise<void> {
  if (catalogLoaded) return;
  if (catalogLoad) return catalogLoad;
  catalogLoad = (async () => {
    try {
      const response = await fetch(resolveApiUrl('/api/i18n/languages'));
      if (!response.ok) return;
      const data = await response.json();
      if (data?.source !== 'database' || !Array.isArray(data.languages)) return;
      registerAvailableLanguages(data.languages);
      catalogLoaded = true;
      listeners.forEach((cb) => cb());
    } catch {
      // বাংলা মন্তব্য: catalog failure UI boot আটকায় না; পরে mount-এ retry।
    } finally {
      catalogLoad = null;
    }
  })();
  return catalogLoad;
}

function validDictionary(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (!entries.length || entries.some(([, text]) => typeof text !== 'string')) return null;
  // বাংলা মন্তব্য: অজানা key বাদ; React render-এ object/array ঢুকতে পারবে না।
  return Object.fromEntries(
    entries.filter(([key, text]) => Object.hasOwn(EN_DICT, key) && text.trim())
  );
}

function readCachedDict(lang: string): Record<string, string> | null {
  try {
    const raw = safeStorage.getItem(`supremeai_i18n_cache_${lang}`);
    const parsed = raw ? validDictionary(JSON.parse(raw)) : null;
    return parsed;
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
    loadedTranslations.set(code, localCached);
    DYNAMIC_TRANSLATIONS[code] = { ...EN_DICT, ...localCached };
    listeners.forEach((cb) => cb());
  }

  const job = (async () => {
    setDictionaryStatus(code, 'loading');
    let status: DictionaryStatus = 'unavailable';
    try {
      // বাংলা মন্তব্য: backfill-এর জন্য existing account token; guest credential তৈরি নয়।
      const token = getSyncAuthToken();
      const res = await fetch(resolveApiUrl(`/api/i18n/${encodeURIComponent(code)}`), {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'same-origin',
        cache: 'no-store',
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        lang?: string;
        source?: string;
        translations?: unknown;
        complete?: boolean;
        persisted?: boolean;
      } | null;
      // বাংলা মন্তব্য: fallback-en সফল অনুবাদ নয়; পুরোনো local text রেখে পরের switch-এ retry।
      if (data?.lang !== code || (data.source !== 'database' && data.source !== 'auto-translated'))
        return;
      const dictionary = validDictionary(data.translations);
      if (!dictionary || !Object.keys(dictionary).length) return;

      const combined = { ...loadedTranslations.get(code), ...dictionary };
      loadedTranslations.set(code, combined);
      DYNAMIC_TRANSLATIONS[code] = { ...EN_DICT, ...combined };
      // বাংলা মন্তব্য: পুরোনো DB read durable, কিন্তু metadata-বিহীন generated result durable নয়।
      const persisted =
        data.persisted === true || (data.source === 'database' && data.persisted === undefined);
      const complete =
        data.complete === true &&
        Object.keys(EN_DICT).every((key) => Object.hasOwn(dictionary, key));
      status = !persisted ? 'unsaved' : complete ? 'ready' : 'partial';
      if (status === 'ready') refreshedLanguages.add(code);
      if (persisted) {
        // বাংলা মন্তব্য: unsaved preview কখনো পরের durable partial cache-এ ঢুকবে না।
        const durable = { ...readCachedDict(code), ...dictionary };
        safeStorage.setItem(`supremeai_i18n_cache_${code}`, JSON.stringify(durable));
      }
    } catch {
      // বাংলা মন্তব্য: offline-এ cached ভাষা থাকবে; সফল refresh না হলে retry বন্ধ নয়।
    } finally {
      inflightLoads.delete(code);
      setDictionaryStatus(code, status);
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
    loadedTranslations.set(code, cached);
    DYNAMIC_TRANSLATIONS[code] = { ...EN_DICT, ...cached };
    return DYNAMIC_TRANSLATIONS[code];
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
    void loadAvailableLanguages();
    registerAvailableLanguages([language]);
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
    dictionaryStatus: getDictionaryStatus(language),
  };
}
