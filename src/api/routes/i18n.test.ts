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
