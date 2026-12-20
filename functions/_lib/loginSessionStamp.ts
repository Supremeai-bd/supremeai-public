/**
 * বাংলা মন্তব্য: লগইন সেশনে আসল ডিভাইস ও IP বসানো (`stamp_login_session` RPC)।
 */

import { buildSupabaseEdgeHeaders } from './edgeHelpers';

type Env = Record<string, string | undefined> | undefined;

const LOGIN_PATHS = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/register',
  '/api/auth/login',
  '/api/auth/register',
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isLoginSessionRoute(method: string, pathname: string): boolean {
  if (method.toUpperCase() !== 'POST') return false;
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return LOGIN_PATHS.has(normalized);
}

export function extractLoginUserId(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const user = (b.user && typeof b.user === 'object' ? b.user : {}) as Record<string, unknown>;
  const id = String(b.user_id || user.id || '');
  return UUID_RE.test(id) ? id : null;
}

export async function stampLoginSession(
  env: Env,
  request: Request,
  upstreamResponse: Response,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  try {
    const dbUrl = String(env?.SUPABASE_URL || env?.VITE_SUPABASE_URL || '')
      .trim()
      .replace(/\/+$/, '');
    const serviceKey = String(env?.SUPABASE_SERVICE_ROLE_KEY || env?.SUPABASE_SECRET_KEY || '').trim();
    if (!dbUrl || !serviceKey || !upstreamResponse.ok) return false;

    const userId = extractLoginUserId(await upstreamResponse.json().catch(() => null));
    if (!userId) return false;
    const ua = (request.headers.get('user-agent') || '').slice(0, 512);
    const clientIp = request.headers.get('cf-connecting-ip') || '';
    if (!ua && !clientIp) return false;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const rpcRes = await fetchImpl(`${dbUrl}/rest/v1/rpc/stamp_login_session`, {
        method: 'POST',
        headers: buildSupabaseEdgeHeaders(serviceKey),
        body: JSON.stringify({ p_user: userId, p_user_agent: ua, p_ip: clientIp }),
        signal: ctrl.signal,
      });
      if (!rpcRes.ok) {
        console.warn(`[edge:session-stamp] stamp_login_session RPC returned HTTP ${rpcRes.status}`);
      }
      return rpcRes.ok;
    } finally {
      clearTimeout(timer);
    }
  } catch (err: unknown) {
    console.warn(
      '[edge:session-stamp] Failed to stamp login session:',
      err instanceof Error ? err.message : String(err)
    );
    return false;
  }
}
