import { Hono } from 'hono';
import { z } from 'zod';
import type { ApiContext, ApiDeps, ApiEnv } from '../app';
import { readEnv } from '../app';
import { createSlidingWindowRateLimiter, extractClientIp } from '../../shared/requestGuard';
import { SYNC_DOMAINS, SYNC_PLATFORMS } from '../../shared/platformCatalog';
import { resolveUpstreamOrigin } from '../../../functions/_lib/edgeHelpers';

/**
 * Cross-platform sync — `GET/POST/PUT /api(/v1)/sync/state` + `GET /api(/v1)/sync/stream` (Hono, এক কপি)।
 *
 * বাংলা মন্তব্য — আগে দুই কপি ছিল এবং আচরণ আলাদা হয়ে গিয়েছিল:
 *   - Express (`src/server/routes/sync.ts`): আসল stateful hub (লোকাল vault + Supabase + SSE fan-out)।
 *     কিন্তু zod enum হাতে লেখা ছিল — contract-এর `voice_avatar` 400 পেত, contract-বহির্ভূত `workspace`
 *     গ্রহণ হতো; stream device/platform পড়ত শুধু `x-device-id`/`x-sync-platform` বা query থেকে, অথচ
 *     web ও VS Code পাঠায় `X-SupremeAI-Device`/`X-SupremeAI-Platform` — ফলে নিজের পরিবর্তন নিজের কাছেই
 *     echo হতো; token query string (`?token=`) থেকেও নিত (access log-এ লিক)।
 *   - Edge (`functions/api/v1/sync/*`): sync hub relay → নইলে `/api/v1/user/preferences` bridge; কোনো body
 *     validation ছিল না।
 * এখন:
 *   - রানটাইম-নির্দিষ্ট store inject হয় — `deps.syncBackend` (Node: `src/server/syncHub.ts`)। না দিলে
 *     (Edge) আগের hub relay + preferences bridge।
 *   - domain যাচাই contract (`SYNC_DOMAINS`) থেকে; token শুধু header-এ; device/platform: body →
 *     `X-SupremeAI-*` → পুরোনো `X-Device-Id`/`X-Sync-Platform` → query।
 *   - প্রতি IP মিনিটে ২৪০ (Node-এর আগের সীমা), body 15 MiB (Node-এর express.json সীমা) → 413,
 *     ভাঙা JSON 400, অন্য method 405, JSON response no-store।
 */

export const SYNC_MAX_BODY_BYTES = 15 * 1024 * 1024;
const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  'X-Accel-Buffering': 'no',
} as const;
const HEARTBEAT_MS = 25_000;
const SNAPSHOT_RETRY_MS = 15_000;
const UPSTREAM_TIMEOUT_MS = 4500;
const PREFERENCES_TIMEOUT_MS = 5000;
const STATE_PATHS = ['/api/v1/sync/state', '/api/sync/state'];
const STREAM_PATHS = ['/api/v1/sync/stream', '/api/sync/stream'];

export type SyncDomain = (typeof SYNC_DOMAINS)[number];
export type SyncPlatform = (typeof SYNC_PLATFORMS)[number];

export interface SyncEnvelope<T = unknown> {
  v?: 1;
  protocolVersion: '1.0.0';
  domain: SyncDomain;
  deviceId: string;
  platform: SyncPlatform;
  updatedAt: number;
  revision: number;
  payload: T;
}

export interface SyncSnapshot {
  envelopes: SyncEnvelope[];
  preferences: Record<string, unknown>;
  /** শুধু Node দেয় (ব্যবহারকারীর নিজের identity); Edge-এ token hash অর্থহীন বলে বাদ। */
  userId?: string;
  source?: string;
}

export interface SyncSubscriber {
  deviceId: string;
  platform: SyncPlatform;
  /** একটি সম্পূর্ণ SSE frame লেখে; ব্যর্থ হলে throw করে (hub তখন subscriber সরায়)। */
  send(frame: string): void;
}

export interface SyncSubscription {
  activeDevices: number;
  unsubscribe(): void;
}

/** Sync store — Node hub বা Edge preferences bridge, দুটোই এই চুক্তি মানে। */
export interface SyncBackend {
  /** null = guest/অজানা (local-only উত্তর)। */
  resolveUserKey(token: string): Promise<string | null>;
  snapshot(userKey: string): Promise<SyncSnapshot>;
  upsert(
    userKey: string,
    envelope: SyncEnvelope
  ): Promise<{ accepted: boolean; envelope: SyncEnvelope }>;
  /** থাকলে stream খোলা থাকে ও live fan-out হয় (Node); না থাকলে snapshot পাঠিয়ে বন্ধ (Edge)। */
  subscribe?(userKey: string, subscriber: SyncSubscriber): SyncSubscription;
}

const VALID_DOMAINS = new Set<string>(SYNC_DOMAINS);
const VALID_PLATFORMS = new Set<string>(SYNC_PLATFORMS);

const syncEnvelopeBodySchema = z.object({
  v: z.number().int().optional(),
  protocolVersion: z.string().trim().max(32).optional(),
  domain: z.string().trim().max(64),
  deviceId: z.string().trim().max(128).optional(),
  platform: z.string().trim().max(32).optional(),
  updatedAt: z.number().finite().optional(),
  revision: z.number().int().nonnegative().optional(),
  payload: z.unknown(),
});

export function normalizeSyncPlatform(raw: unknown): SyncPlatform {
  const clean = String(raw || '')
    .trim()
    .toLowerCase();
  return VALID_PLATFORMS.has(clean) ? (clean as SyncPlatform) : 'web';
}

export function isGuestSyncToken(token: string): boolean {
  return !token || token.startsWith('tok_guest_') || token.startsWith('sk-supreme-guest');
}

export function sseFrame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** বাংলা মন্তব্য: শুধু header — URL query-র token access log-এ লিক হয়, তাই কখনো নয়। */
function extractSyncToken(c: ApiContext): string {
  const auth = (c.req.header('Authorization') || '').trim();
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return (c.req.header('X-SupremeAI-Key') || '').trim();
}

function readDeviceId(c: ApiContext, fromBody?: string): string {
  return String(
    fromBody ||
      c.req.header('X-SupremeAI-Device') ||
      c.req.header('X-Device-Id') ||
      c.req.query('device_id') ||
      ''
  )
    .trim()
    .slice(0, 128);
}

function readPlatform(c: ApiContext, fromBody?: string): SyncPlatform {
  return normalizeSyncPlatform(
    fromBody ||
      c.req.header('X-SupremeAI-Platform') ||
      c.req.header('X-Sync-Platform') ||
      c.req.query('platform')
  );
}

/** Web, Desktop, Android ও VS Code — দুই ফরম্যাটের ক্লায়েন্টের জন্য domain-keyed snapshot field। */
function buildSnapshotFields(envelopes: SyncEnvelope[]): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const env of envelopes) {
    fields[env.domain] =
      env.domain === 'theme' || env.domain === 'preferences' || env.domain === 'models'
        ? { updatedAt: env.updatedAt, data: env.payload }
        : { updatedAt: env.updatedAt, items: env.payload, data: env.payload };
  }
  return fields;
}

type ParsedEnvelope = { ok: true; envelope: SyncEnvelope } | { ok: false; response: Response };

async function parseEnvelope(c: ApiContext, now: number): Promise<ParsedEnvelope> {
  const declared = Number(c.req.header('Content-Length') ?? '0');
  if (declared > SYNC_MAX_BODY_BYTES) {
    return { ok: false, response: c.json({ error: 'Sync payload too large.' }, 413, NO_STORE) };
  }
  const raw = await c.req.text();
  if (new TextEncoder().encode(raw).byteLength > SYNC_MAX_BODY_BYTES) {
    return { ok: false, response: c.json({ error: 'Sync payload too large.' }, 413, NO_STORE) };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw || 'null');
  } catch {
    return { ok: false, response: c.json({ error: 'Invalid JSON body' }, 400, NO_STORE) };
  }
  const result = syncEnvelopeBodySchema.safeParse(json ?? {});
  if (!result.success) {
    const issues = result.error.issues.slice(0, 10).map((issue) => ({
      path: issue.path.join('.') || '(root)',
      message: issue.message,
    }));
    const first = issues[0];
    return {
      ok: false,
      response: c.json(
        {
          success: false,
          error: first
            ? `Invalid request body: ${first.path} — ${first.message}`
            : 'Invalid request body.',
          issues,
        },
        400,
        NO_STORE
      ),
    };
  }
  const body = result.data;
  if (!VALID_DOMAINS.has(body.domain)) {
    return {
      ok: false,
      response: c.json({ error: `Unsupported sync domain: ${body.domain}` }, 400, NO_STORE),
    };
  }
  const ts = Number(body.updatedAt);
  return {
    ok: true,
    envelope: {
      v: 1,
      protocolVersion: '1.0.0',
      domain: body.domain as SyncDomain,
      deviceId: readDeviceId(c, body.deviceId) || `dev-${now}`,
      platform: readPlatform(c, body.platform),
      updatedAt: Number.isFinite(ts) && ts > 0 ? ts : now,
      revision: body.revision ?? 1,
      payload: body.payload ?? {},
    },
  };
}

// ── Edge ডিফল্ট backend: `/api/v1/user/preferences`-এর `__sync_domains` + isolate ক্যাশ ─────────

const edgeBridgeCache = new Map<string, Record<string, SyncEnvelope>>();
const EDGE_BRIDGE_CACHE_MAX = 2000;

async function sha256Short(input: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf))
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function trimOrigin(value: string | undefined): string {
  return String(value || '')
    .trim()
    .replace(/\/+$/, '');
}

function authHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'X-SupremeAI-Key': token, Accept: 'application/json' };
}

export function createEdgeSyncBridge(
  c: ApiContext,
  send: typeof fetch,
  token: string
): SyncBackend {
  const preferencesUrl = `${resolveUpstreamOrigin(c.env as Record<string, string | undefined>)}/api/v1/user/preferences`;
  let remotePreferences: Record<string, unknown> = {};

  const load = async (cacheKey: string): Promise<Record<string, SyncEnvelope>> => {
    const domains: Record<string, SyncEnvelope> = { ...(edgeBridgeCache.get(cacheKey) || {}) };
    try {
      const res = await send(preferencesUrl, {
        method: 'GET',
        headers: authHeaders(token),
        signal: AbortSignal.timeout(PREFERENCES_TIMEOUT_MS),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          preferences?: Record<string, unknown>;
        } | null;
        if (json?.preferences && typeof json.preferences === 'object') {
          remotePreferences = json.preferences;
          const stored = json.preferences.__sync_domains;
          if (stored && typeof stored === 'object') {
            for (const [dom, env] of Object.entries(stored as Record<string, SyncEnvelope>)) {
              if (
                env &&
                typeof env === 'object' &&
                (!domains[dom] || Number(env.updatedAt || 0) >= domains[dom].updatedAt)
              ) {
                domains[dom] = env;
              }
            }
          }
        }
      }
    } catch {
      // বাংলা মন্তব্য: preferences অনুপলব্ধ হলে isolate ক্যাশই ভরসা
    }
    return domains;
  };

  const remember = (cacheKey: string, domains: Record<string, SyncEnvelope>) => {
    if (!edgeBridgeCache.has(cacheKey) && edgeBridgeCache.size >= EDGE_BRIDGE_CACHE_MAX) {
      const oldest = edgeBridgeCache.keys().next().value;
      if (oldest !== undefined) edgeBridgeCache.delete(oldest);
    }
    edgeBridgeCache.set(cacheKey, domains);
  };

  return {
    resolveUserKey: async (t) => (isGuestSyncToken(t) ? null : sha256Short(t)),
    async snapshot(cacheKey) {
      const domains = await load(cacheKey);
      remember(cacheKey, domains);
      return {
        envelopes: Object.values(domains).sort((a, b) => a.updatedAt - b.updatedAt),
        preferences: remotePreferences,
        source: 'edge-preferences-bridge',
      };
    },
    async upsert(cacheKey, envelope) {
      const domains = await load(cacheKey);
      const prev = domains[envelope.domain];
      const accepted = !prev || envelope.updatedAt >= prev.updatedAt;
      if (accepted) {
        domains[envelope.domain] = envelope;
        remember(cacheKey, domains);
        const preferencesPatch =
          envelope.domain === 'preferences' &&
          envelope.payload &&
          typeof envelope.payload === 'object'
            ? (envelope.payload as Record<string, unknown>)
            : {};
        try {
          await send(preferencesUrl, {
            method: 'POST',
            headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
            body: JSON.stringify({ __sync_domains: domains, ...preferencesPatch }),
            signal: AbortSignal.timeout(PREFERENCES_TIMEOUT_MS),
          });
        } catch {
          // বাংলা মন্তব্য: isolate ক্যাশে সর্বশেষ envelope থেকে যায়
        }
      }
      return { accepted, envelope: domains[envelope.domain] };
    },
  };
}

// ── Route ─────────────────────────────────────────────────────────────────────────────────

export function createSyncRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  const send = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const limiter = createSlidingWindowRateLimiter({
    maxEvents: 240,
    windowMs: 60_000,
    maxTrackedKeys: 8000,
  });

  const backendFor = (c: ApiContext, token: string): SyncBackend =>
    deps.syncBackend ?? createEdgeSyncBridge(c, send, token);
  /** Edge-এ ডেডিকেটেড hub কনফিগার থাকলে আগে সেখানে (Python API-তে 404 স্প্যাম এড়াতে শুধু তখনই)। */
  const hubOrigin = (c: ApiContext) =>
    deps.syncBackend ? '' : trimOrigin(readEnv(c, 'SUPREMEAI_SYNC_HUB_URL'));

  const guard = (c: ApiContext): Response | null => {
    const limit = limiter(extractClientIp(c.req.raw.headers));
    if (limit.allowed) return null;
    return c.json({ error: 'Sync rate limit reached. Please retry shortly.' }, 429, {
      ...NO_STORE,
      'Retry-After': String(limit.retryAfterSec),
    });
  };

  const unavailable = (c: ApiContext, err: unknown) =>
    c.json(
      { error: err instanceof Error ? err.message : 'Sync service unavailable.' },
      503,
      NO_STORE
    );

  const handleState = async (c: ApiContext) => {
    const blocked = guard(c);
    if (blocked) return blocked;
    const method = c.req.method;
    const isWrite = method === 'POST' || method === 'PUT';
    const token = extractSyncToken(c);
    if (isGuestSyncToken(token)) {
      return c.json(
        isWrite
          ? { status: 'guest-local-only', synced: false }
          : { status: 'guest', envelopes: [], preferences: {}, serverTimestamp: now() },
        200,
        NO_STORE
      );
    }

    let parsed: SyncEnvelope | null = null;
    if (isWrite) {
      const result = await parseEnvelope(c, now());
      if (!result.ok) return result.response;
      parsed = result.envelope;
    }

    const hub = hubOrigin(c);
    if (hub) {
      try {
        const upstream = await send(`${hub}/api/v1/sync/state`, {
          method,
          headers: isWrite
            ? { ...authHeaders(token), 'Content-Type': 'application/json' }
            : authHeaders(token),
          body: isWrite ? JSON.stringify(parsed) : undefined,
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
        if (upstream.ok) {
          const data = await upstream.json().catch(() => null);
          if (data && typeof data === 'object') return c.json(data, 200, NO_STORE);
        }
      } catch {
        // বাংলা মন্তব্য: hub ঘুমন্ত/অনুপলব্ধ — নিচে preferences bridge
      }
    }

    try {
      const backend = backendFor(c, token);
      const userKey = await backend.resolveUserKey(token);
      if (!userKey) {
        return c.json(
          isWrite
            ? { status: 'guest-local-only', synced: false }
            : { status: 'guest', envelopes: [], preferences: {}, serverTimestamp: now() },
          200,
          NO_STORE
        );
      }
      if (!parsed) {
        const snap = await backend.snapshot(userKey);
        const envelopes = [...snap.envelopes].sort((a, b) => a.updatedAt - b.updatedAt);
        return c.json(
          {
            status: 'ok',
            ...(snap.userId ? { userId: snap.userId } : {}),
            ...buildSnapshotFields(envelopes),
            envelopes,
            preferences: snap.preferences,
            serverTimestamp: now(),
            ...(snap.source ? { source: snap.source } : {}),
          },
          200,
          NO_STORE
        );
      }
      const result = await backend.upsert(userKey, parsed);
      return c.json(
        {
          status: 'ok',
          synced: true,
          accepted: result.accepted,
          envelope: result.envelope,
          serverTimestamp: now(),
        },
        200,
        NO_STORE
      );
    } catch (err) {
      return unavailable(c, err);
    }
  };

  const handleStream = async (c: ApiContext) => {
    const blocked = guard(c);
    if (blocked) return blocked;
    const token = extractSyncToken(c);
    const deviceId = readDeviceId(c);
    const platform = readPlatform(c);

    const hub = hubOrigin(c);
    if (hub && !isGuestSyncToken(token)) {
      try {
        const upstream = await send(`${hub}/api/v1/sync/stream`, {
          method: 'GET',
          headers: {
            ...authHeaders(token),
            'X-SupremeAI-Device': deviceId,
            'X-SupremeAI-Platform': platform,
            Accept: 'text/event-stream',
          },
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
        if (upstream.ok && upstream.body) {
          return new Response(upstream.body, { status: 200, headers: SSE_HEADERS });
        }
      } catch {
        // বাংলা মন্তব্য: hub অনুপলব্ধ — নিচে snapshot stream
      }
    }

    let backend: SyncBackend;
    let userKey: string | null = null;
    try {
      backend = backendFor(c, token);
      userKey = isGuestSyncToken(token) ? null : await backend.resolveUserKey(token);
    } catch (err) {
      return unavailable(c, err);
    }

    const encoder = new TextEncoder();
    let cleanup = () => {};
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        const write = (frame: string) => {
          if (closed) throw new Error('stream closed');
          controller.enqueue(encoder.encode(frame));
        };
        const finish = () => {
          if (closed) return;
          closed = true;
          cleanup();
          try {
            controller.close();
          } catch {
            // ইতিমধ্যে বন্ধ
          }
        };

        if (!userKey) {
          write(
            `retry: ${SNAPSHOT_RETRY_MS}\n` +
              sseFrame('connected', {
                status: 'guest',
                retryMs: SNAPSHOT_RETRY_MS,
                serverTimestamp: now(),
              })
          );
          finish();
          return;
        }

        if (!backend.subscribe) {
          // বাংলা মন্তব্য: Edge — live fan-out নেই; snapshot পাঠিয়ে বন্ধ, `retry` দিয়ে টাইট লুপ ঠেকানো
          write(
            `retry: ${SNAPSHOT_RETRY_MS}\n` +
              sseFrame('connected', {
                status: 'edge-bridge',
                retryMs: SNAPSHOT_RETRY_MS,
                serverTimestamp: now(),
              })
          );
          try {
            const snap = await backend.snapshot(userKey);
            for (const env of snap.envelopes) write(sseFrame('sync', env));
          } catch {
            // snapshot ব্যর্থ হলেও connected frame যথেষ্ট
          }
          finish();
          return;
        }

        const subscription = backend.subscribe(userKey, { deviceId, platform, send: write });
        const heartbeat = setInterval(() => {
          try {
            write(`: heartbeat ${now()}\n\n`);
          } catch {
            finish();
          }
        }, HEARTBEAT_MS);
        cleanup = () => {
          clearInterval(heartbeat);
          subscription.unsubscribe();
        };
        c.req.raw.signal?.addEventListener('abort', finish, { once: true });

        write(
          sseFrame('connected', {
            status: 'connected',
            platform,
            activeDevices: subscription.activeDevices,
            serverTimestamp: now(),
          })
        );
        // সংযোগের সাথে সাথে বর্তমান স্টেট — নতুন খোলা অ্যাপ সঙ্গে সঙ্গে সিঙ্ক হয়
        try {
          const snap = await backend.snapshot(userKey);
          for (const env of snap.envelopes) write(sseFrame('sync', env));
        } catch {
          // non-fatal
        }
      },
      cancel() {
        cleanup();
      },
    });
    return new Response(body, { status: 200, headers: SSE_HEADERS });
  };

  const methodNotAllowed = (c: ApiContext, allow: string) =>
    c.json({ error: 'Method not allowed' }, 405, { ...NO_STORE, Allow: allow });

  for (const path of STATE_PATHS) {
    app.on(['GET', 'POST', 'PUT'], path, handleState);
    app.all(path, (c) => methodNotAllowed(c, 'GET, POST, PUT'));
  }
  for (const path of STREAM_PATHS) {
    app.get(path, handleStream);
    app.all(path, (c) => methodNotAllowed(c, 'GET'));
  }
  return app;
}
