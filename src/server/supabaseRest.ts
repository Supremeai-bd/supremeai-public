/* eslint-disable @typescript-eslint/no-explicit-any */
// Minimal Supabase PostgREST client (service-role). Returns null when Supabase
// is not configured; throws on non-2xx so callers can fall back to local state.
export function resolveSupabaseAdminCredentials(): { url: string; key: string } | null {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.SUPREMEAI_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  )
    .trim()
    .replace(/\/$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  return { url, key };
}

export function isSupabaseAdminConfigured(): boolean {
  return resolveSupabaseAdminCredentials() !== null;
}

export async function supabaseRestRequest(
  pathAndQuery: string,
  method: string,
  body?: unknown,
  prefer = 'return=minimal'
): Promise<any> {
  const creds = resolveSupabaseAdminCredentials();
  if (!creds) return null;
  const res = await fetch(`${creds.url}/rest/v1/${pathAndQuery}`, {
    method,
    headers: {
      apikey: creds.key,
      Authorization: `Bearer ${creds.key}`,
      'Content-Type': 'application/json',
      Prefer: prefer,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok)
    throw new Error(`Supabase ${method} ${pathAndQuery.split('?')[0]} -> HTTP ${res.status}`);
  if (res.status === 204) return null;
  const text = (await res.text()).trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (err: unknown) {
    console.warn(
      `[supabase:rest] Non-JSON response for ${method} ${pathAndQuery.split('?')[0]}:`,
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}
