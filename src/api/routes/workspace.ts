/**
 * Workspace routes — `/api/workspace/gmail-session` + `/api/workspace/browser-vault`
 * (docs/HONO_MIGRATION.md; Issue #582। বাকি workspace/* — proxy, schedules, terminal,
 * project-run, home-relay — পরের PR-তে, এই ফাইলেই যোগ হবে)।
 *
 * WHY
 *   দুই runtime-এ দুই স্বাধীন কপি ছিল আর contract আলাদা হয়ে গিয়েছিল:
 *   - Node (`src/server/routes/workspace/{gmailSession,browserVault}.ts`): session auth
 *     (server.ts L525-এর `requireAuthMiddleware`), gmail secret tmpfile-ফলব্যাকসহ,
 *     vault in-memory Map (owner-keyed)।
 *   - Edge (প্রতিটি Pages ফাইল আলাদা): gmail-এ কোনো auth নেই (cookie-ই session),
 *     vault core `/api/v1/user/preferences`-এ relay করে, `persistenceConfigured`/
 *     `mode:'memory-only'` সহ সমৃদ্ধ JSON।
 *
 * সিদ্ধান্ত (superset contract + injected Node deps)
 *   - HTTP স্তর এখানে: ৬০০/মিনিট/IP (পুরোনো Node area limiter-এর সমতুল্য), প্রতি রুটে
 *     method fallback (OPTIONS → 204 + Allow, নইলে 405), no-store।
 *   - `deps.requireWorkspaceAuth` (শুধু Node — `requireAuthMiddleware` অ্যাডাপ্টার) সব
 *     workspace রুটের আগে চলে; Edge-এ অনুপস্থিত → আগের মতোই (route-নিজস্ব যাচাই)।
 *   - gmail: Edge-এর সমৃদ্ধ JSON ক্যাননিকাল (superset — ক্লায়েন্ট শুধু `authenticated`/
 *     `accessToken` পড়ে); secret Node-এ ইনজেক্ট (env+tmpfile), Edge-এ `readEnv` চেইন;
 *     isHttps দুই runtime-এ একই header-ভিত্তিক যুক্তি (পুরোনো Node socket-ভিত্তিকটা
 *     বাতিল — ফল এক: local http → Lax, proxy https → Secure/Partitioned)।
 *   - vault: identity + store inject হয় — Node: `resolveAuthenticatedEmail` + owner-keyed
 *     in-memory Map (403 cross-owner, 404 missing); Edge: non-guest bearer + core-relay
 *     store। validation/redaction/response শেয়ার্ড (এক কপি)।
 *
 * ইচ্ছাকৃত drift (পুরোনো কপির তুলনায়)
 *   - GET `?domain=` এখন `.includes()` (Edge-এর মতো; Node আগে exact মিল করত — ক্লায়েন্ট
 *     নিজেও strict filter করে, তাই ফল এক)।
 *   - DELETE-এ id বাধ্যতামূলক (Node-এর মতো 400; Edge আগে id ছাড়া no-op success দিত —
 *     ক্লায়েন্ট সবসময় `?id=` পাঠায়)।
 *   - POST response এখন `{success, entry, entries}` (Edge-এর superset; Node আগে
 *     `entries` দিত না)। DELETE response `{success, id, deletedId}` (দুই নামই)।
 *   - Edge-এ এখন ৬০০/মিনিট/IP limiter (আগে ছিল না)।
 */
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { readEnv, type ApiContext, type ApiEnv } from '../app';
import { fetchWithTimeout, resolveUpstreamOrigin } from '../../../functions/_lib/edgeHelpers';
import {
  buildGmailSessionSetCookie,
  GMAIL_SESSION_COOKIE_NAME,
  GMAIL_SESSION_TTL_SECONDS,
  parseCookieFromHeader,
  sealGmailSessionCookie,
  unsealGmailSessionCookie,
} from '../../shared/gmailSessionCrypto';
import { createSlidingWindowRateLimiter, extractClientIp } from '../../shared/requestGuard';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const VAULT_401 = 'Authenticated user session is required to access the credential vault.';

/** Node-এর vault record (Edge relay-এও এই shape মানে)। */
export interface VaultRecord {
  id: string;
  domain: string;
  mode: 'session' | 'credentials';
  label?: string;
  cookieCount?: number;
  usernameHint?: string;
  encryptedPayload: string;
  iv: string;
  algorithm: string;
  createdAt: string;
  updatedAt: string;
  ownerEmail?: string;
  [key: string]: unknown;
}

/**
 * vault storage — identity ফরম্যাট store-নির্দিষ্ট:
 * Node = owner email (Map key), Edge = পুরো `Authorization` header (core relay)।
 */
export interface BrowserVaultStore {
  load(identity: string): Promise<{
    ok: boolean;
    status: number;
    entries: unknown[];
    error?: string;
  }>;
  upsert(
    identity: string,
    record: VaultRecord
  ): Promise<{
    ok: boolean;
    status: number;
    entries?: unknown[];
    error?: string;
  }>;
  remove(
    identity: string,
    id: string
  ): Promise<{
    ok: boolean;
    status: number;
    error?: string;
  }>;
}

export interface WorkspaceDeps {
  /**
   * Node: `requireAuthMiddleware` অ্যাডাপ্টার (Bearer / X-SupremeAI-Key → verifyBearerIdentity)।
   * Edge: অনুপস্থিত — প্রতিটি রুট নিজের যাচাই চালায় (পুরোনো Pages ফাইলের মতো)।
   */
  requireWorkspaceAuth?: (request: Request) => Promise<Response | null>;
  /** gmail sealing secret — Node: env+tmpfile; না দিলে `readEnv` চেইন (Edge)। */
  gmailSealingSecret?: () => string;
  /** vault identity — Node: `resolveAuthenticatedEmail`; না দিলে non-guest bearer (Edge)। */
  resolveVaultIdentity?: (request: Request) => Promise<string | null>;
  /** vault store — Node: owner-keyed in-memory Map; না দিলে core-preferences relay (Edge)। */
  browserVaultStore?: BrowserVaultStore;
}

/** Edge-এর মতো header-ভিত্তিক HTTPS সনাক্তকরণ (দুই runtime-এ একই)。 */
function requestIsHttps(request: Request): boolean {
  const url = new URL(request.url);
  const forwardedProto = (request.headers.get('x-forwarded-proto') || '').toLowerCase();
  const forwardedHeader = (request.headers.get('forwarded') || '').toLowerCase();
  const origin = (request.headers.get('origin') || '').toLowerCase();
  const referer = (request.headers.get('referer') || '').toLowerCase();
  return (
    url.protocol === 'https:' ||
    forwardedProto.includes('https') ||
    forwardedHeader.includes('proto=https') ||
    origin.startsWith('https://') ||
    referer.startsWith('https://')
  );
}

function defaultGmailSecret(c: ApiContext): string {
  return (
    readEnv(c, 'GMAIL_SESSION_SECRET') ||
    readEnv(c, 'AUTH_SECRET') ||
    readEnv(c, 'ADMIN_JWT_SECRET') ||
    readEnv(c, 'SESSION_SECRET') ||
    ''
  );
}

/** Edge-এর ডিফল্ট: non-gest bearer হলে পুরো Authorization header (relay store সেটাই ব্যবহার করে)। */
async function defaultVaultIdentity(request: Request): Promise<string | null> {
  const authHeader = (request.headers.get('authorization') || '').trim();
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer || bearer.startsWith('tok_guest_') || bearer.startsWith('sk-supreme-guest')) {
    return null;
  }
  return authHeader;
}

/** redaction — দুই কপির একটিমাত্র সংস্করণ (payload/iv সবসময় লুকানো, `hasEncryptedSecret` সবসময়)। */
function redactVaultEntry(
  entry: Record<string, unknown>,
  includeEncrypted: boolean
): Record<string, unknown> {
  const hasEncryptedSecret = Boolean(entry.encryptedPayload && entry.iv);
  if (includeEncrypted) {
    return { ...entry, hasEncryptedSecret };
  }
  const { encryptedPayload: _ep, iv: _iv, ...safe } = entry;
  return { ...safe, hasEncryptedSecret };
}

/** Edge default store — core `/api/v1/user/preferences` read-modify-write relay。 */
function createEdgeVaultStore(c: ApiContext): BrowserVaultStore {
  const env = (c.env ?? {}) as Record<string, string | undefined>;
  const origin = resolveUpstreamOrigin(env);
  const loadFromCore = async (
    authHeader: string
  ): Promise<{ ok: boolean; status: number; entries: unknown[]; error?: string }> => {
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
          entries: [],
          error: 'Could not verify user vault session.',
        };
      }
      const data = (await res.json().catch(() => null)) as {
        preferences?: { browser_vault_entries?: unknown[] };
      } | null;
      const remote = data?.preferences?.browser_vault_entries;
      return { ok: true, status: 200, entries: Array.isArray(remote) ? remote : [] };
    } catch {
      return {
        ok: false,
        status: 502,
        entries: [],
        error: 'Could not verify user vault session.',
      };
    }
  };
  const saveToCore = async (
    authHeader: string,
    entries: unknown[],
    errorLabel: string
  ): Promise<{ ok: boolean; status: number; entries?: unknown[]; error?: string }> => {
    try {
      const res = await fetchWithTimeout(
        `${origin}/api/v1/user/preferences`,
        {
          method: 'POST',
          headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
          body: JSON.stringify({ browser_vault_entries: entries }),
        },
        5500
      );
      if (!res.ok) {
        return {
          ok: false,
          status: res.status === 401 || res.status === 403 ? res.status : 502,
          error: errorLabel,
        };
      }
      return { ok: true, status: 200, entries };
    } catch {
      return { ok: false, status: 502, error: errorLabel };
    }
  };
  return {
    load: (identity) => loadFromCore(identity),
    upsert: async (identity, record) => {
      const loaded = await loadFromCore(identity);
      if (!loaded.ok) return loaded;
      const entries = [...loaded.entries];
      const idx = entries.findIndex(
        (e) => typeof e === 'object' && e !== null && (e as { id?: unknown }).id === record.id
      );
      if (idx >= 0) {
        entries[idx] = record;
      } else {
        entries.unshift(record);
      }
      return saveToCore(identity, entries, 'Failed to persist vault entry.');
    },
    remove: async (identity, id) => {
      const loaded = await loadFromCore(identity);
      if (!loaded.ok) {
        return { ok: false, status: loaded.status, error: loaded.error };
      }
      const entries = id
        ? loaded.entries.filter((e) => {
            return !(typeof e === 'object' && e !== null && (e as { id?: unknown }).id === id);
          })
        : loaded.entries;
      return saveToCore(identity, entries, 'Failed to delete vault entry.');
    },
  };
}

/** method fallback — Express-এর auto-OPTIONS + 405 (রুট-নির্দিষ্ট বার্তা অক্ষত)। */
function allowMethods(
  app: Hono<ApiEnv>,
  path: string,
  allow: string,
  notAllowedBody: Record<string, string>
): void {
  app.all(path, (c) => {
    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204, { Allow: allow, ...NO_STORE });
    }
    return c.json(notAllowedBody, 405, { Allow: allow, ...NO_STORE });
  });
}

export function createWorkspaceRoutes(deps: WorkspaceDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  // বাংলা মন্তব্য: পুরোনো Node area limiter (`routeRateLimit(600, {scope:'area'})`)-এর সমতুল্য;
  // Edge-এ নতুন। bodyWriteLimiter (Node, non-GET ৬০/মিনিট) mount-এর আগেই আলাদা থাকে।
  const limiter = createSlidingWindowRateLimiter({ maxEvents: 600, windowMs: 60_000 });
  app.use('/api/workspace/*', async (c, next) => {
    const limit = limiter(extractClientIp(c.req.raw.headers));
    if (!limit.allowed) {
      return c.json({ error: 'Too many requests. Please wait a moment and retry.' }, 429, {
        ...NO_STORE,
        'Retry-After': String(limit.retryAfterSec),
      });
    }
    if (deps.requireWorkspaceAuth) {
      const denied = await deps.requireWorkspaceAuth(c.req.raw);
      if (denied) return denied;
    }
    await next();
  });

  // ─── /api/workspace/gmail-session ───────────────────────────────────────
  const gmailPath = '/api/workspace/gmail-session';
  const gmailAllow = 'GET, POST, DELETE';
  const gmailSecret = (c: ApiContext): string =>
    (deps.gmailSealingSecret?.() || defaultGmailSecret(c)).trim();
  const clearCookie = (isHttps: boolean): string => buildGmailSessionSetCookie('', 0, isHttps);

  app.get(gmailPath, async (c) => {
    const isHttps = requestIsHttps(c.req.raw);
    const secret = gmailSecret(c);
    const hasSecret = secret.length >= 16;
    const rawCookie = parseCookieFromHeader(c.req.header('cookie'), GMAIL_SESSION_COOKIE_NAME);
    if (!rawCookie) {
      return c.json({ authenticated: false, persistenceConfigured: hasSecret }, 401, NO_STORE);
    }
    if (!hasSecret) {
      c.header('Set-Cookie', clearCookie(isHttps));
      return c.json({ authenticated: false, persistenceConfigured: false }, 401, NO_STORE);
    }
    const payload = await unsealGmailSessionCookie(rawCookie, secret);
    if (!payload) {
      c.header('Set-Cookie', clearCookie(isHttps));
      return c.json({ authenticated: false }, 401, NO_STORE);
    }
    const requestedUid = (c.req.query('uid') || '').trim();
    if (requestedUid && payload.uid && payload.uid !== requestedUid) {
      return c.json({ authenticated: false }, 401, NO_STORE);
    }
    return c.json(
      {
        authenticated: true,
        accessToken: payload.accessToken,
        email: payload.email,
        uid: payload.uid,
        expiresAt: payload.exp,
      },
      200,
      NO_STORE
    );
  });

  app.post(gmailPath, async (c) => {
    const isHttps = requestIsHttps(c.req.raw);
    const secret = gmailSecret(c);
    const hasSecret = secret.length >= 16;
    let body: { accessToken?: unknown; uid?: unknown; email?: unknown };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: 'Invalid JSON payload.' }, 400, NO_STORE);
    }
    const accessToken = typeof body?.accessToken === 'string' ? body.accessToken.trim() : '';
    if (!accessToken) {
      return c.json({ error: 'accessToken is required.' }, 400, NO_STORE);
    }
    if (!hasSecret) {
      return c.json(
        { ok: false, persisted: false, persistenceConfigured: false, mode: 'memory-only' },
        200,
        NO_STORE
      );
    }
    const sealed = await sealGmailSessionCookie(
      {
        accessToken,
        uid: typeof body.uid === 'string' ? body.uid.trim() : '',
        email: typeof body.email === 'string' ? body.email.trim() : '',
      },
      secret
    );
    if (!sealed) {
      return c.json({ error: 'Session encryption unavailable.' }, 500, NO_STORE);
    }
    c.header('Set-Cookie', buildGmailSessionSetCookie(sealed, GMAIL_SESSION_TTL_SECONDS, isHttps));
    return c.json(
      { ok: true, persisted: true, expiresAt: Date.now() + GMAIL_SESSION_TTL_SECONDS * 1000 },
      200,
      NO_STORE
    );
  });

  app.delete(gmailPath, (c) => {
    c.header('Set-Cookie', clearCookie(requestIsHttps(c.req.raw)));
    return c.json({ ok: true }, 200, NO_STORE);
  });
  allowMethods(app, gmailPath, gmailAllow, { error: 'Method not allowed.' });

  // ─── /api/workspace/browser-vault ───────────────────────────────────────
  const vaultPaths = ['/api/workspace/browser-vault', '/api/workspace/browser-vault/:id'];
  const vaultAllow = 'GET, POST, DELETE';
  const vaultStore = (c: ApiContext): BrowserVaultStore =>
    deps.browserVaultStore ?? createEdgeVaultStore(c);
  const vaultIdentity = async (c: ApiContext): Promise<string | null> =>
    (deps.resolveVaultIdentity ?? defaultVaultIdentity)(c.req.raw);

  const loadVaultEntries = async (
    c: ApiContext,
    identity: string
  ): Promise<{ ok: boolean; status: number; entries: unknown[]; error?: string }> => {
    try {
      return await vaultStore(c).load(identity);
    } catch (err) {
      return {
        ok: false,
        status: 502,
        entries: [],
        error: err instanceof Error ? err.message : 'Vault upstream error',
      };
    }
  };

  const handleVaultGet = async (c: ApiContext): Promise<Response> => {
    const identity = await vaultIdentity(c);
    if (!identity) {
      return c.json({ error: VAULT_401 }, 401, NO_STORE);
    }
    const includeEncrypted = c.req.query('includeEncrypted') === '1';
    const domainFilter = (c.req.query('domain') || '').trim().toLowerCase();
    const loaded = await loadVaultEntries(c, identity);
    if (!loaded.ok) {
      return c.json(
        { error: loaded.error || 'Could not verify user vault session.' },
        loaded.status as ContentfulStatusCode,
        NO_STORE
      );
    }
    const filtered = domainFilter
      ? loaded.entries.filter((e) =>
          String(typeof e === 'object' && e !== null ? (e as { domain?: unknown }).domain : '')
            .toLowerCase()
            .includes(domainFilter)
        )
      : loaded.entries;
    return c.json(
      {
        entries: filtered.map((e) =>
          redactVaultEntry(e as Record<string, unknown>, includeEncrypted)
        ),
      },
      200,
      NO_STORE
    );
  };

  const handleVaultPost = async (c: ApiContext): Promise<Response> => {
    const identity = await vaultIdentity(c);
    if (!identity) {
      return c.json({ error: VAULT_401 }, 401, NO_STORE);
    }
    const includeEncrypted = c.req.query('includeEncrypted') === '1';
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    if (
      typeof body.domain !== 'string' ||
      !body.domain.trim() ||
      typeof body.encryptedPayload !== 'string' ||
      typeof body.iv !== 'string'
    ) {
      return c.json({ error: 'domain, encryptedPayload, and iv are required.' }, 400, NO_STORE);
    }
    const now = new Date().toISOString();
    const id =
      typeof body.id === 'string' && body.id.trim() ? body.id.trim() : `vault_${Date.now()}`;
    const record: VaultRecord = {
      ...body,
      id,
      domain: body.domain.trim().toLowerCase(),
      mode: body.mode === 'credentials' ? 'credentials' : 'session',
      label: String(body.label || body.domain)
        .trim()
        .slice(0, 64),
      cookieCount: typeof body.cookieCount === 'number' ? body.cookieCount : undefined,
      usernameHint: typeof body.usernameHint === 'string' ? body.usernameHint : undefined,
      encryptedPayload: body.encryptedPayload,
      iv: body.iv,
      algorithm: typeof body.algorithm === 'string' ? body.algorithm : 'AES-256-GCM',
      createdAt: typeof body.createdAt === 'string' && body.createdAt.trim() ? body.createdAt : now,
      updatedAt: now,
    };
    let saved: Awaited<ReturnType<BrowserVaultStore['upsert']>>;
    try {
      saved = await vaultStore(c).upsert(identity, record);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Vault upstream error' },
        502,
        NO_STORE
      );
    }
    if (!saved.ok) {
      return c.json(
        { error: saved.error || 'Failed to persist vault entry.' },
        saved.status as ContentfulStatusCode,
        NO_STORE
      );
    }
    const all = saved.entries ?? [record];
    return c.json(
      {
        success: true,
        entry: redactVaultEntry(record as unknown as Record<string, unknown>, includeEncrypted),
        entries: all.map((e) => redactVaultEntry(e as Record<string, unknown>, includeEncrypted)),
      },
      200,
      NO_STORE
    );
  };

  const handleVaultDelete = async (c: ApiContext): Promise<Response> => {
    const identity = await vaultIdentity(c);
    if (!identity) {
      return c.json({ error: VAULT_401 }, 401, NO_STORE);
    }
    const bodyId = await c.req
      .json()
      .then((b) =>
        typeof (b as { id?: unknown })?.id === 'string' ? (b as { id: string }).id : ''
      )
      .catch(() => '');
    const id = (c.req.query('id') || c.req.param('id') || bodyId || '').trim();
    if (!id) {
      return c.json({ error: 'id parameter is required.' }, 400, NO_STORE);
    }
    let removed: Awaited<ReturnType<BrowserVaultStore['remove']>>;
    try {
      removed = await vaultStore(c).remove(identity, id);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Vault upstream error' },
        502,
        NO_STORE
      );
    }
    if (!removed.ok) {
      return c.json(
        { error: removed.error || 'Failed to delete vault entry.' },
        removed.status as ContentfulStatusCode,
        NO_STORE
      );
    }
    return c.json({ success: true, id, deletedId: id }, 200, NO_STORE);
  };

  // GET/POST শুধু base path-এ (পুরোনো Express contract); DELETE দুই জায়গায় (`?id=` ও `/:id`)।
  app.get(vaultPaths[0], handleVaultGet);
  app.post(vaultPaths[0], handleVaultPost);
  for (const path of vaultPaths) {
    app.delete(path, handleVaultDelete);
    allowMethods(app, path, vaultAllow, { error: 'Method not allowed' });
  }

  return app;
}
