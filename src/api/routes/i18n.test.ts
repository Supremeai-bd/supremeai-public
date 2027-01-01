import { describe, expect, it, vi } from 'vitest';
import { createI18nRoutes } from './i18n';
import { BN_DICT } from '../../locales/bn';

// বাংলা মন্তব্য: catalog শুধু DB-র language code relay করে; secret বা translation generator নয়।
describe('database language discovery', () => {
  it('reads language codes from the existing public-read dictionary table', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json([
          { lang_code: 'en' },
          { lang_code: 'it' },
          { lang_code: 'zh-hant-tw' },
          { lang_code: '../bad' },
          { lang_code: 'it' },
        ])
      );
    const app = createI18nRoutes({ fetch: fetcher });
    const result = await app.request(
      '/api/i18n/languages',
      {},
      {
        SUPABASE_URL: 'https://database.example.test/',
        SUPABASE_ANON_KEY: 'fixture-only',
      }
    );
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({
      languages: ['en', 'it', 'zh-hant-tw'],
      source: 'database',
    });
    expect(String(fetcher.mock.calls[0][0])).toContain('/rest/v1/ui_translations?select=lang_code');
  });
  it('reports an unavailable database rather than claiming an empty successful catalog', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 503 }));
    const result = await createI18nRoutes({ fetch: fetcher }).request(
      '/api/i18n/languages',
      {},
      {
        SUPABASE_URL: 'https://database.example.test',
        SUPABASE_ANON_KEY: 'fixture-only',
      }
    );
    expect(result.status).toBe(503);
  });

  // বাংলা মন্তব্য (2027-01-01 audit): base ভাষা bn এখন static catalog থেকে — DB/auto-translate-এর আগে।
  it('serves the hand-written Bengali catalog statically, before any database or auto-translation', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const app = createI18nRoutes({ fetch: fetcher });
    const result = await app.request(
      '/api/i18n/bn',
      {},
      { SUPABASE_URL: 'https://database.example.test/', SUPABASE_ANON_KEY: 'fixture-only' }
    );
    expect(result.status).toBe(200);
    const body = await result.json();
    expect(body.source).toBe('static');
    expect(body.complete).toBe(true);
    expect(body.translations.newChat).toBe(BN_DICT.newChat);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

// বাংলা মন্তব্য (dialect root-fix): raw `lang === 'bn'` গার্ড ভাঙে এবং bn-* উপভাষাকে বাদ দেয়।
describe('Bangla dialect dictionaries', () => {
  const env = { SUPABASE_URL: 'https://database.example.test/', SUPABASE_ANON_KEY: 'fixture-only' };

  it('keeps a regional dialect cache ahead of standard Bangla', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json([{ translations: { newChat: 'নুৱান চেট' } }]));
    const result = await createI18nRoutes({ fetch: fetcher }).request('/api/i18n/bn-ctg', {}, env);
    expect(result.status).toBe(200);
    const body = await result.json();
    expect(body.lang).toBe('bn-ctg');
    expect(body.source).toBe('database');
    expect(body.translations.newChat).toBe('নুৱান চেট');
    expect(String(fetcher.mock.calls[0][0])).toContain('lang_code=eq.bn-ctg');
  });

  it('falls back to the static Bangla catalog for a dialect, never to English', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json([]));
    const result = await createI18nRoutes({ fetch: fetcher }).request('/api/i18n/bn-syl', {}, env);
    expect(result.status).toBe(200);
    const body = await result.json();
    expect(body.lang).toBe('bn-syl');
    expect(body.source).toBe('static');
    expect(body.complete).toBe(true);
    expect(body.translations.newChat).toBe(BN_DICT.newChat);
    // only the dictionary lookup; no auto-translation request is attempted without a key
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('still answers English for other languages without any translation source', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json([]));
    const result = await createI18nRoutes({ fetch: fetcher }).request('/api/i18n/fr', {}, env);
    const body = await result.json();
    expect(body.source).toBe('fallback-en');
    expect(body.translations).toEqual((await import('../../locales/en')).EN_DICT);
  });
});
