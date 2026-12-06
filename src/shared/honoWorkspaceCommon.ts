/**
 * Workspace Edge-default helpers — দুই shared Hono route file-এর মধ্যে এক কপি
 * (docs/HONO_MIGRATION.md; Issue #582। W2 jscpd gate: workspace.ts ↔ browserSchedules.ts
 * clone চারটা এখানে কেন্দ্রীভূত)।
 *
 * - `nonGuestBearerIdentity`: Edge-এর identity gate (guest bearer বাদ) — gmail/vault
 *   store identity ও schedules owner resolver দুটোই এটাই ব্যবহার করে।
 * - `loadCorePreferences` / `saveCorePreferences`: core `/api/v1/user/preferences`
 *   relay-এর fetch + 401/403/502 status mapping (vault entries ও schedules দুই ক্ষেত্রেই
 *   হুবহু একই ছিল)।
 * - `allowMethods`: Hono method fallback (OPTIONS → 204 + Allow, নইলে 405)।
 */
import type { Hono } from 'hono';
import type { ApiEnv } from '../api/app';
import { fetchWithTimeout } from '../../functions/_lib/edgeHelpers';

/** Edge identity gate — non-gest bearer হলে পুরো Authorization header, নইলে null। */
export async function nonGuestBearerIdentity(request: Request): Promise<string | null> {
  const authHeader = (request.headers.get('authorization') || '').trim();
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer || bearer.startsWith('tok_guest_') || bearer.startsWith('sk-supreme-guest')) {
    return null;
  }
  return authHeader;
}

export interface CorePreferencesLoad {
  ok: boolean;
  status: number;
  data: unknown;
}

/** core preferences GET — status mapping: 401/403 যেমন, বাকি 502 (দুই store-এ একই)। */
export async function loadCorePreferences(
  origin: string,
  authHeader: string
): Promise<CorePreferencesLoad> {
  try {
    const res = await fetchWithTimeout(
      `${origin}/api/v1/user/preferences`,
      { headers: { Authorization: authHeader, Accept: 'application/json' } },
      5500
    );
    if (!res.ok) {
      return {
        ok: false,
        status: res.status === 401 || res.status === 403 ? res.status : 502,
        data: null,
      };
    }
    const data = (await res.json().catch(() => null)) as unknown;
    return { ok: true, status: 200, data };
  } catch {
    return { ok: false, status: 502, data: null };
  }
}

/** core preferences POST — caller নিজের error label/extra shape যোগ করে। */
export async function saveCorePreferences(
  origin: string,
  authHeader: string,
  payload: unknown
): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await fetchWithTimeout(
      `${origin}/api/v1/user/preferences`,
      {
        method: 'POST',
        headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      5500
    );
    if (!res.ok) {
      return { ok: false, status: res.status === 401 || res.status === 403 ? res.status : 502 };
    }
    return { ok: true, status: 200 };
  } catch {
    return { ok: false, status: 502 };
  }
}

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/** method fallback — Express-এর auto-OPTIONS + 405 (রুট-নির্দিষ্ট বার্তা অক্ষত)। */
/**
 * workspace shell-এর সামান্য builtins (pwd/whoami/date/echo) — দুই runtime-এর
 * মান আলাদা (spec দিয়ে আসে), কাঠামো অভিন্ন → একই কপি jscpd ধরত (W3 terminal)।
 * help/health/ping/cat আলাদা কারণ তাদের আচরণ ও টেক্সট দুই shell-এ ভিন্ন।
 */
export function runShellBuiltins(
  cmd: string,
  args: string[],
  spec: { pwd: string; whoami: string },
  headers?: Record<string, string>
): Response | null {
  const out = (body: unknown): Response =>
    Response.json(body, headers ? { headers } : undefined);
  if (cmd === 'pwd') return out({ exitCode: 0, stdout: spec.pwd });
  if (cmd === 'whoami') return out({ exitCode: 0, stdout: spec.whoami });
  if (cmd === 'date') return out({ exitCode: 0, stdout: new Date().toUTCString() });
  if (cmd === 'echo') return out({ exitCode: 0, stdout: args.join(' ') });
  return null;
}

export function allowMethods(
  app: Hono<ApiEnv>,
  path: string,
  allow: string,
  notAllowedBody: Record<string, unknown>
): void {
  app.all(path, (c) => {
    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204, { Allow: allow, ...NO_STORE });
    }
    return c.json(notAllowedBody, 405, { Allow: allow, ...NO_STORE });
  });
}
