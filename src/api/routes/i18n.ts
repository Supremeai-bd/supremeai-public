import { Hono } from 'hono';
import { resolveServerBackendOrigin } from '../../config/endpoints';
import type { ApiDeps, ApiEnv } from '../app';
import { readEnv } from '../app';
import { EN_DICT } from '../../locales/en';
import { BN_DICT } from '../../locales/bn';
import {
  isBanglaAppLanguage,
  isSupportedAppLanguage,
  normalizeSupportedLanguage,
} from '../../utils/appLanguage';

async function fetchFromSupabase(
  supabaseUrl: string,
  supabaseKey: string,
  lang: string,
  fetchFn: typeof fetch
): Promise<Record<string, string> | null> {
  try {
    const url = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/ui_translations?lang_code=eq.${encodeURIComponent(lang)}&select=translations&limit=1`;
    const res = await fetchFn(url, {
      method: 'GET',
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ translations?: Record<string, string> }>;
    if (Array.isArray(rows) && rows.length > 0 && rows[0]?.translations) {
      return rows[0].translations;
    }
    return null;
  } catch {
    return null;
  }
}

async function saveToSupabase(
  supabaseUrl: string,
  supabaseKey: string,
  lang: string,
  translations: Record<string, string>,
  fetchFn: typeof fetch
): Promise<void> {
  try {
    const url = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/ui_translations`;
    await fetchFn(url, {
      method: 'POST',
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        lang_code: lang,
        translations,
        updated_at: new Date().toISOString(),
      }),
    });
  } catch {
    // Non-fatal: still return the translated dictionary to the client
  }
}

async function translateViaLlm(
  dict: Record<string, string>,
  targetLang: string,
  apiKey: string,
  endpoint: string,
  model: string,
  fetchFn: typeof fetch
): Promise<Record<string, string> | null> {
  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `You are a UI localization engine. Translate the JSON values from English to language code "${targetLang}". If "${targetLang}" is a Bangladeshi regional dialect (e.g. bn-ctg = Chittagonian, bn-syl = Sylheti, bn-raj = Rajshahi, bn-nkh = Noakhali), translate naturally into Bengali script using that region's authentic spoken dialect. Preserve all JSON keys, placeholders (like {count}, {{name}}), and markdown/emoji intact. Return ONLY valid JSON.`,
          },
          {
            role: 'user',
            content: JSON.stringify(dict),
          },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const merged: Record<string, string> = { ...dict };
    for (const key of Object.keys(dict)) {
      if (typeof parsed[key] === 'string' && parsed[key].trim()) {
        merged[key] = parsed[key] as string;
      }
    }
    return merged;
  } catch {
    return null;
  }
}

export function createI18nRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const router = new Hono<ApiEnv>();
  const fetchFn = deps.fetch ?? fetch;

  // বাংলা মন্তব্য: private/read-only Supabase dictionary index-এর পাতলা relay; AI generation নয়।
  router.get('/api/i18n/languages', async (c) => {
    const url = readEnv(c, 'SUPABASE_URL') || readEnv(c, 'VITE_SUPABASE_URL');
    const key =
      readEnv(c, 'SUPABASE_ANON_KEY') ||
      readEnv(c, 'VITE_SUPABASE_ANON_KEY') ||
      readEnv(c, 'SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !key) return c.json({ error: 'Language catalog unavailable' }, 503);
    try {
      const res = await fetchFn(
        `${url.replace(/\/+$/, '')}/rest/v1/ui_translations?select=lang_code&order=lang_code&limit=1000`,
        {
          headers: { apikey: key, Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (!res.ok) return c.json({ error: 'Language catalog unavailable' }, 503);
      const rows: unknown = await res.json();
      if (!Array.isArray(rows)) return c.json({ error: 'Language catalog unavailable' }, 503);
      const languages = [
        ...new Set(
          rows
            .map((row) => row?.lang_code)
            .filter(isSupportedAppLanguage)
            .map((code) => normalizeSupportedLanguage(code))
        ),
      ];
      return c.json({ languages, source: 'database' }, 200, {
        'Cache-Control': 'public, max-age=300',
      });
    } catch {
      return c.json({ error: 'Language catalog unavailable' }, 503);
    }
  });

  router.get('/api/i18n/:lang', async (c) => {
    const lang = (c.req.param('lang') || 'en').trim().toLowerCase();
    if (!isSupportedAppLanguage(lang)) {
      return c.json({ error: 'Invalid language code' }, 400);
    }

    if (lang === 'en') {
      return c.json({ lang: 'en', translations: EN_DICT, source: 'builtin' });
    }

    // বাংলা মন্তব্য (2027-01-01 audit): হাতে-লেখা bn ক্যাটালগ আগে কখনো serve হত না —
    // বাংলা ব্যবহারকারী LLM auto-translation পেত। base ভাষা হিসেবে bn এখন
    // DB cache ও auto-translate-এর আগে static catalog থেকেই আসে।
    // bn-* উপভাষা এখানে নয়: তাদের নিজের dialect cache/auto-translate আগে (নিচে fallback দেখুন)।
    if (isBanglaAppLanguage(lang) && !lang.startsWith('bn-')) {
      return c.json({
        lang,
        translations: { ...EN_DICT, ...BN_DICT },
        source: 'static',
        complete: true,
        persisted: true,
      });
    }

    const supabaseUrl = readEnv(c, 'SUPABASE_URL') || readEnv(c, 'VITE_SUPABASE_URL');
    const supabaseKey =
      readEnv(c, 'SUPABASE_SERVICE_ROLE_KEY') ||
      readEnv(c, 'SUPABASE_ANON_KEY') ||
      readEnv(c, 'VITE_SUPABASE_ANON_KEY');

    // 1. Check Supabase DB cache first
    if (supabaseUrl && supabaseKey) {
      const cached = await fetchFromSupabase(supabaseUrl, supabaseKey, lang, fetchFn);
      if (cached) {
        return c.json({
          lang,
          translations: { ...EN_DICT, ...cached },
          source: 'database',
        });
      }
    }

    // 2. Auto-translate via LLM if not in DB
    // বাংলা মন্তব্য (#2566/#2596): প্রথমে SupremeAI Gateway (SUPREMEAI_API_KEY_CHAT / SUPREMEAI_API_KEY)
    // ব্যবহার হবে; না থাকলে বা আনরিচেবল হলে কেবল fallback হিসেবে Groq/OpenAI চলবে।
    const supremeKey = readEnv(c, 'SUPREMEAI_API_KEY_CHAT') || readEnv(c, 'SUPREMEAI_API_KEY');
    const gatewayOrigin = (
      readEnv(c, 'SUPREMEAI_GATEWAY_URL') ||
      resolveServerBackendOrigin(c.env as Record<string, string | undefined>)
    ).replace(/\/+$/, '');
    const groqKey = readEnv(c, 'GROQ_API_KEY');
    const openaiKey = readEnv(c, 'OPENAI_API_KEY');
    let translated: Record<string, string> | null = null;

    if (supremeKey) {
      translated = await translateViaLlm(
        EN_DICT,
        lang,
        supremeKey,
        `${gatewayOrigin}/v1/chat/completions`,
        'auto',
        fetchFn
      );
    }

    if (!translated && groqKey) {
      translated = await translateViaLlm(
        EN_DICT,
        lang,
        groqKey,
        'https://api.groq.com/openai/v1/chat/completions',
        'llama-3.3-70b-versatile',
        fetchFn
      );
    } else if (!translated && openaiKey) {
      translated = await translateViaLlm(
        EN_DICT,
        lang,
        openaiKey,
        'https://api.openai.com/v1/chat/completions',
        'gpt-4o-mini',
        fetchFn
      );
    }

    if (translated) {
      if (supabaseUrl && supabaseKey) {
        await saveToSupabase(supabaseUrl, supabaseKey, lang, translated, fetchFn);
      }
      return c.json({
        lang,
        translations: translated,
        source: 'auto-translated',
      });
    }

    // 3. বাংলা মন্তব্য (dialect root-fix): bn-* উপভাষার DB cache বা auto-translate কিছুই
    // না থাকলে ইংরেজি নয় — উপভাষা-ভাষীর ভিত্তি প্রমিত বাংলাই (same bug class as raw `=== 'bn'`).
    if (isBanglaAppLanguage(lang)) {
      return c.json({
        lang,
        translations: { ...EN_DICT, ...BN_DICT },
        source: 'static',
        complete: true,
        persisted: true,
      });
    }

    // 4. Fallback to English if no LLM key is configured
    return c.json({
      lang,
      translations: EN_DICT,
      source: 'fallback-en',
    });
  });

  return router;
}
