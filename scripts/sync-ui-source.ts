import { pathToFileURL } from 'node:url';
import { EN_DICT } from '../src/locales/en.ts';

// বাংলা মন্তব্য: deployment tool শুধু canonical UI asset sync করে; অনুবাদ/core logic নয়।
export async function syncUiSource(
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const base = env.SUPABASE_URL?.trim().replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!base || !key) throw new Error('Source sync requires private deployment configuration');
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Prefer: 'resolution=merge-duplicates',
  };
  const write = await fetchImpl(`${base}/rest/v1/ui_translations?on_conflict=lang_code`, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      lang_code: 'en',
      translations: EN_DICT,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!write.ok) throw new Error(`Source dictionary write rejected (${write.status})`);
  const read = await fetchImpl(
    `${base}/rest/v1/ui_translations?lang_code=eq.en&select=translations&limit=1`,
    {
      headers,
      signal: AbortSignal.timeout(8000),
    }
  );
  if (!read.ok) throw new Error(`Source dictionary readback rejected (${read.status})`);
  const rows = (await read.json()) as Array<{ translations?: Record<string, string> }>;
  const actual = Array.isArray(rows) ? rows[0]?.translations : undefined;
  if (
    !actual ||
    Object.keys(actual).length !== Object.keys(EN_DICT).length ||
    Object.entries(EN_DICT).some(([name, text]) => actual[name] !== text)
  ) {
    throw new Error('Source dictionary readback mismatch');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // বাংলা মন্তব্য: default dry-run; explicit --write ছাড়া DB mutation নয়, secret log হয় না।
  if (!process.argv.includes('--write')) {
    console.log(
      `Dry run: canonical English dictionary has ${Object.keys(EN_DICT).length} keys; use --write in the private deployment environment.`
    );
  } else {
    syncUiSource(process.env).then(
      () => console.log('Source dictionary saved and read back successfully.'),
      (error: Error) => {
        console.error(error.message);
        process.exitCode = 1;
      }
    );
  }
}
