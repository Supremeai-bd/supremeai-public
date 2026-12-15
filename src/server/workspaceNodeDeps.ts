/**
 * Node deps for the shared workspace Hono routes (`src/api/routes/workspace.ts`)।
 *
 * WHY এখানে (Public-Thin): session auth (`requireAuthMiddleware`), `resolveAuthenticatedEmail`
 * এবং gmail secret-এর tmpfile ফলব্যাক — সব Node-only (fs, JWT/session closure)। Edge এগুলো
 * ছাড়াই চলে (তার নিজের bearer/cookie যাচাই route-এ default হিসেবে থাকে)।
 *
 * WIRING: `server.ts` mount-এর অনেক আগে (`mountApiOnExpress` L164) কিন্তু identity manager
 * তৈরির পরে — তাই chat/syncHub-এর মতো late binding: mount সবসময় `nodeWorkspaceDeps`
 * object reference পায়, `installWorkspaceNodeDeps` পরে তার ফিল্ড ভরে। listen-এর আগে install
 * বাধ্যতামূলক (startServer-এর ভেতরেই), তাই অনুপস্থিত উইন্ডো নেই।
 */
import type { NextFunction, Request as ExpressRequest, Response as ExpressResponse } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  mintSignedAssetToken,
  verifySignedAssetToken,
  type BrowserProxyDeps,
} from '../api/routes/browserProxy';
import type { BrowserLiveDeps } from '../api/routes/browserLive';
import {
  nodeValidateTargetUrl,
  type BrowserSchedulesDeps,
  type ScheduleStore,
  type StoredSchedule,
} from '../api/routes/browserSchedules';
import type { BrowserVaultStore, VaultRecord, WorkspaceDeps } from '../api/routes/workspace';
import { GoogleGenAI, Type } from '@google/genai';
import { getCronMinuteKey, matchesCronAtDate } from '../shared/cronMatcher';
import {
  buildScheduleEvaluationPrompt,
  extractHtmlTitle,
  extractReadablePageSnippet,
  type ScheduleRunStage,
} from '../shared/scheduleExecution';
import { isRestrictedProxyTarget, resolveAndCheckProxyTarget } from '../shared/serverSecurity';
import { assertNotKnownThreatUrl, checkKnownThreatSafe } from '../shared/urlThreatFeed';

export type ExpressGuard = (
  req: ExpressRequest,
  res: ExpressResponse,
  next: NextFunction
) => void | Promise<void>;
type ExpressEmailResolver = (req: ExpressRequest) => Promise<string | null>;
export type SafeFetchWithRedirectCheck = (
  initialUrl: string | URL,
  init?: RequestInit,
  isLocalRelative?: boolean,
  maxRedirects?: number,
  beforeRequest?: (target: URL) => Promise<void>
) => Promise<globalThis.Response>;

/**
 * `requireAuthMiddleware` (Bearer / X-SupremeAI-Key → verifyBearerIdentity) চালানো
 * Web Request-এর উপরে — headers-only shim; middleware যা response দিল সেটাই ফেরত।
 */
/**
 * workspace-guard identity — `requireAuthMiddleware` fake-req-এ
 * `authIdentity` সেট করে; guarded request-প্রতিটি সেটি এখানে WeakMap-এ
 * থাকে, যাতে admin-only project-run দ্বিতীয় একটি token verify ছাড়াই
 * identity পায় (টেস্ট নিজের resolver দিয়ে override করে)।
 */
const guardedIdentities = new WeakMap<Request, unknown>();

export function getGuardedAuthIdentity(request: Request): unknown {
  return guardedIdentities.get(request);
}

export function adaptExpressGuard(
  middleware: ExpressGuard
): (request: Request) => Promise<Response | null> {
  return (request) =>
    new Promise<Response | null>((resolve) => {
      const headers: Record<string, string> = {};
      request.headers.forEach((value, key) => {
        headers[key] = value;
      });
      const req = { headers } as unknown as ExpressRequest;
      let settled = false;
      const finish = (result: Response | null): void => {
        if (!settled) {
          settled = true;
          resolve(result);
        }
      };
      let status = 200;
      const res = {
        status(code: number) {
          status = code;
          return this;
        },
        json(body: unknown) {
          finish(Response.json(body, { status }));
          return this;
        },
      } as unknown as ExpressResponse;
      Promise.resolve()
        .then(() =>
          middleware(req, res, () => {
            // সফল auth: middleware আগে authIdentity সেট করে next() ডাকে — capture।
            const identity = (req as unknown as Record<string, unknown>).authIdentity;
            if (identity) guardedIdentities.set(request, identity);
            finish(null);
          })
        )
        .catch(() => finish(Response.json({ error: 'Authentication failed.' }, { status: 500 })));
    });
}

/** `resolveAuthenticatedEmail` — Express headers-only shim (সেটিই সে পড়ে)। */
function adaptEmailResolver(
  resolve: ExpressEmailResolver
): (request: Request) => Promise<string | null> {
  return async (request) => {
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headers[key] = value;
    });
    return resolve({ headers } as unknown as ExpressRequest);
  };
}

/** Ensures a private app-local directory (0700) instead of predictable shared /tmp paths. */
function ensurePrivateKeyFile(fileName: string): string {
  const dir = path.join(process.cwd(), '.studio-data');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyFilePath = path.join(dir, fileName);
  try {
    const lst = fs.lstatSync(keyFilePath);
    if (lst.isSymbolicLink()) {
      throw new Error(`Refusing symlink key file: ${keyFilePath}`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
  }
  return keyFilePath;
}

/**
 * gmail sealing secret: env chain first, otherwise atomic 0600 file in `.studio-data/`
 * (gitignored and protected from workspace file routes), never shared `/tmp`.
 */
function createGmailSealingSecret(): () => string {
  const fromEnv =
    process.env.GMAIL_SESSION_SECRET?.trim() ||
    process.env.ADMIN_JWT_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim();
  if (fromEnv) return () => fromEnv;
  if (process.env.NODE_ENV === 'production') {
    console.warn(
      '[SECURITY] GMAIL_SESSION_SECRET is unset in production; using private local key file.'
    );
  }
  return () => {
    let keyFilePath: string | null = null;
    try {
      keyFilePath = ensurePrivateKeyFile('gmail_session_seal.key');
      const existing = fs.readFileSync(keyFilePath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    } catch {
      // File does not exist yet or is unreadable — create atomically below
    }
    const generated = crypto.randomBytes(32).toString('hex');
    if (!keyFilePath) return generated;
    try {
      fs.writeFileSync(keyFilePath, generated, { mode: 0o600, flag: 'wx' });
      return generated;
    } catch {
      try {
        const winner = fs.readFileSync(keyFilePath, 'utf8').trim();
        if (winner.length >= 32) return winner;
      } catch {
        // Fallback to ephemeral in-memory secret
      }
      return generated;
    }
  };
}

/** পুরোনো `expressVaultStore` — owner-keyed in-memory Map, cross-owner 403, missing 404। */
function createInMemoryVaultStore(): BrowserVaultStore {
  const store = new Map<string, VaultRecord>();
  return {
    load: async (identity) => {
      const entries = Array.from(store.values()).filter((r) => (r.ownerEmail || '') === identity);
      return { ok: true, status: 200, entries };
    },
    upsert: async (identity, record) => {
      const existing = store.get(record.id);
      if (existing && existing.ownerEmail && existing.ownerEmail !== identity) {
        return {
          ok: false,
          status: 403,
          error: 'Cannot overwrite another user vault entry.',
        };
      }
      const stamped: VaultRecord = { ...record, ownerEmail: identity };
      store.set(record.id, stamped);
      const safeId = stamped.id.replace(/[\r\n]/g, '').slice(0, 80);
      const safeDomain = stamped.domain.replace(/[\r\n]/g, '').slice(0, 120);
      console.info(
        '[BROWSER_VAULT_SAVE] id=%s domain=%s mode=%s',
        safeId,
        safeDomain,
        stamped.mode
      );
      const entries = Array.from(store.values()).filter((r) => (r.ownerEmail || '') === identity);
      return { ok: true, status: 200, entries };
    },
    remove: async (identity, id) => {
      const existing = store.get(id);
      if (!existing || (existing.ownerEmail || '') !== identity) {
        return { ok: false, status: 404, error: 'Vault entry not found.' };
      }
      store.delete(id);
      return { ok: true, status: 200 };
    },
  };
}

/**
 * W2 browser-proxy Node deps — পুরোনো `registerWorkspaceBrowserProxyRoutes`-এর
 * যা যা ছিল: auth = install-এ পাঠানো requireAuthMiddleware adapter (W3.5), DNS-aware SSRF,
 * `safeFetchWithRedirectCheck` (+signal), `http://127.0.0.1:${PORT}` local base,
 * host-inference parent origin।
 */
export function createNodeBrowserProxyDeps(opts: {
  PORT: number;
  safeFetchWithRedirectCheck: SafeFetchWithRedirectCheck;
  /**
   * W3.5 auth-fix: `mountApiOnExpress` (server.ts L161) Express workspace guard
   * (L522)-এর **আগে** register হয় → guard কখনো চলে না (mount আগে match করে,
   * next() ডাকে না)। তাই guard এখন রাউটের ভেতরে চলতে হবে (W1-এর workspace.ts
   * প্যাটার্ন)। টেস্ট optional রাখে; production install সবসময় পাঠায়।
   */
  requireAuthMiddleware?: ExpressGuard;
}): BrowserProxyDeps {
  const nodeAssetSecret =
    process.env.API_KEY_SIGNING_SECRET?.trim() ||
    process.env.AUTH_TOKEN_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    crypto.randomBytes(32).toString('hex');
  const guard = opts.requireAuthMiddleware ? adaptExpressGuard(opts.requireAuthMiddleware) : null;
  return {
    authenticate: guard
      ? async (c: { req: { raw: Request } }) => guard(c.req.raw)
      : async () => null,
    issueAssetToken: async (_c, rawToken) =>
      rawToken ? mintSignedAssetToken(nodeAssetSecret) : null,
    authenticateAsset: async (c, atToken) => {
      if (atToken.startsWith('pat1.')) {
        const valid = await verifySignedAssetToken(nodeAssetSecret, atToken);
        if (!valid) {
          return new Response(
            JSON.stringify({
              error: 'Asset authentication token is invalid or expired.',
              code: 'asset_token_invalid',
            }),
            { status: 401, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
          );
        }
        return null;
      }
      if (!guard) return null;
      const cookieHeader = c.req.raw.headers.get('Cookie') || '';
      if (!atToken && !cookieHeader) {
        return new Response(JSON.stringify({ error: 'Asset authentication token is required.' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
      const probe = new Request(c.req.raw.url, {
        headers: {
          ...(atToken ? { Authorization: `Bearer ${atToken}`, 'X-SupremeAI-Key': atToken } : {}),
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
        },
      });
      return guard(probe);
    },
    checkTarget: (parsed, isLocalRelative) => resolveAndCheckProxyTarget(parsed, isLocalRelative),
    checkRedirectTarget: (finalUrl) => {
      const check = isRestrictedProxyTargetForRedirect(finalUrl);
      return check;
    },
    fetchUpstream: (url, init, o) =>
      opts.safeFetchWithRedirectCheck(url, init, o.isLocalRelative, 5, (target) =>
        o.beforeRequest(target, o.isLocalRelative && target.origin === url.origin)
      ),
    localBaseOrigin: () => `http://127.0.0.1:${opts.PORT}`,
    parentOriginOf: (request) => {
      const origin = (request.headers.get('Origin') || '').trim();
      if (origin) return origin;
      const host = (
        request.headers.get('X-Forwarded-Host') ||
        request.headers.get('Host') ||
        ''
      ).trim();
      if (!host) return '';
      const proto = (
        (
          request.headers.get('X-Forwarded-Proto') ||
          new URL(request.url).protocol.replace(':', '') ||
          'http'
        ).split(',')[0] || 'http'
      ).trim();
      return `${proto}://${host}`;
    },
  };
}

function isRestrictedProxyTargetForRedirect(finalUrl: URL): {
  restricted: boolean;
  reason?: string;
} {
  return isRestrictedProxyTarget(finalUrl, false);
}

interface NodeScheduleStoreInstall {
  APP_VERSION: string;
  /** Optional override for persisted schedule directory (defaults to `.studio-data`)। */
  dataDir?: string;
  resolveAuthenticatedEmail: ExpressEmailResolver;
  isKnownThreatUrl?: (url: string | URL) => Promise<boolean>;
  safeFetchWithRedirectCheck: SafeFetchWithRedirectCheck;
}

/**
 * W2 browser-schedules Node store — পুরোনো `registerWorkspaceBrowserSchedulesRoutes` থেকে:
 * file persistence, owner map, 30s cron, `safeFetchWithRedirectCheck` probe,
 * Gemini SDK evaluation। `startCron` শুধু install চালায় (test factory চালায় না)।
 */
export function createNodeBrowserSchedulesDeps(
  install: NodeScheduleStoreInstall
): BrowserSchedulesDeps & {
  startCron: () => void;
} {
  const threatChecker = install.isKnownThreatUrl ?? checkKnownThreatSafe;
  const studioDataDir = install.dataDir ?? path.join(process.cwd(), '.studio-data');
  const schedulePersistFile = path.join(studioDataDir, 'browser-schedules.json');
  const scheduleStore = new Map<string, StoredSchedule>();
  const scheduleOwner = new Map<string, string>();
  const lastCronRunMinuteById = new Map<string, string>();

  const loadPersistedSchedules = (): void => {
    try {
      if (fs.existsSync(schedulePersistFile)) {
        const raw = fs.readFileSync(schedulePersistFile, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item?.id) {
              const rec = item as StoredSchedule;
              scheduleStore.set(String(rec.id), rec);
              if (rec.ownerEmail) {
                scheduleOwner.set(String(rec.id), String(rec.ownerEmail).toLowerCase());
              }
            }
          }
        }
      }
    } catch {
      // Ignore malformed schedule store file cleanly
    }
  };

  const persistSchedules = (): void => {
    try {
      fs.mkdirSync(studioDataDir, { recursive: true });
      fs.writeFileSync(
        schedulePersistFile,
        JSON.stringify(Array.from(scheduleStore.values()), null, 2),
        'utf-8'
      );
    } catch {
      // Non-fatal persistence failure
    }
  };

  const getScheduleOwner = (record?: StoredSchedule): string => {
    if (!record) return '';
    return (record.ownerEmail || scheduleOwner.get(record.id) || '').toLowerCase();
  };

  const ownerList = (owner: string): StoredSchedule[] =>
    Array.from(scheduleStore.values()).filter((s) => getScheduleOwner(s) === owner);

  const evaluateFetchedScheduleWithAi = async (params: {
    record: StoredSchedule;
    statusCode: number;
    pageTitle: string;
    rawBody: string;
  }): Promise<{ headline?: string; report?: string } | null> => {
    const activeApiKey = process.env.GEMINI_API_KEY?.trim() || '';
    if (!activeApiKey || activeApiKey === 'MY_GEMINI_API_KEY') return null;

    const pageText = extractReadablePageSnippet(params.rawBody, 3500);
    if (!pageText && !String(params.record.instruction || '').trim()) return null;

    try {
      const ai = new GoogleGenAI({
        apiKey: activeApiKey,
        httpOptions: {
          apiVersion: 'v1beta',
          headers: { 'User-Agent': 'aistudio-build' },
        },
      });
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-pro',
        contents: buildScheduleEvaluationPrompt({
          title: String(params.record.title || ''),
          targetUrl: String(params.record.targetUrl || ''),
          instruction: String(params.record.instruction || ''),
          pageTitle: params.pageTitle,
          statusCode: params.statusCode,
          pageText,
        }),
        config: {
          thinkingConfig: { thinkingBudget: 128 },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              report: { type: Type.STRING },
            },
            required: ['headline', 'report'],
          },
        },
      });
      const parsed = JSON.parse((response.text || '{}').trim()) as {
        headline?: string;
        report?: string;
      };
      return { headline: parsed.headline?.trim(), report: parsed.report?.trim() };
    } catch (err: unknown) {
      console.warn(
        '[workspace:schedules] Gemini schedule summary evaluation failed:',
        err instanceof Error ? err.message : String(err)
      );
      return null;
    }
  };

  const executeServerScheduleRecord = async (
    record: StoredSchedule,
    targetUrl: string
  ): Promise<StoredSchedule> => {
    const nowIso = new Date().toISOString();
    let status: 'ok' | 'error';
    let stage: ScheduleRunStage;
    let summary: string;
    let aiReport: string | undefined;

    try {
      const parsedTarget = new URL(targetUrl);
      const started = Date.now();
      const resp = await install.safeFetchWithRedirectCheck(
        parsedTarget,
        {
          method: 'GET',
          headers: {
            'User-Agent': `SupremeAI-Studio-Scheduler/${install.APP_VERSION}`,
            Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
          },
          signal: AbortSignal.timeout(8000),
        },
        false,
        5,
        (target) => assertNotKnownThreatUrl(target, false, threatChecker)
      );
      const latencyMs = Date.now() - started;
      const rawBody = await resp.text().catch(() => '');
      const pageTitle = extractHtmlTitle(rawBody, String(record.domain || 'web'));
      status = resp.ok ? 'ok' : 'error';
      stage = resp.ok ? 'fetched' : 'failed';
      // Audit 2026-11-24 (item 1.6): HTTP 200 ≠ instruction completed — stage আলাদা করে বলে।
      summary = resp.ok
        ? `Fetched HTTP ${resp.status} · ${pageTitle} · ${latencyMs}ms (no AI evaluation yet)`
        : `Fetch failed with HTTP ${resp.status} · ${latencyMs}ms`;

      if (resp.ok) {
        const evaluated = await evaluateFetchedScheduleWithAi({
          record,
          statusCode: resp.status,
          pageTitle,
          rawBody,
        });
        if (evaluated?.headline) {
          stage = 'analyzed';
          summary = `${evaluated.headline} (${latencyMs}ms)`;
        }
        if (evaluated?.report) {
          aiReport = evaluated.report.slice(0, 1400);
        }
      }
    } catch (err: unknown) {
      status = 'error';
      stage = 'failed';
      summary = err instanceof Error ? err.message : 'Request failed';
    }

    const updated: StoredSchedule = {
      ...record,
      lastRunAt: nowIso,
      lastRunStatus: status,
      lastRunStage: stage,
      lastRunSummary: summary.slice(0, 240),
      ...(aiReport ? { lastRunAiReport: aiReport } : {}),
      updatedAt: nowIso,
    };
    scheduleStore.set(String(record.id), updated);
    persistSchedules();
    return updated;
  };

  loadPersistedSchedules();

  const store: ScheduleStore = {
    list: async (owner, domainFilter) => ({
      ok: true,
      status: 200,
      schedules: ownerList(owner).filter(
        (s) =>
          !domainFilter ||
          String(s.domain || '')
            .toLowerCase()
            .includes(domainFilter)
      ),
    }),

    run: async (_owner, _schedules, record, requestedTargetUrl) => {
      const targetUrl = String(requestedTargetUrl || record.targetUrl || '').trim();
      const updated = await executeServerScheduleRecord(record, targetUrl);
      const success = updated.lastRunStatus === 'ok';
      return {
        success,
        persisted: true,
        status: success ? 'ok' : 'error',
        summary: String(updated.lastRunSummary || ''),
        ...(updated.lastRunAiReport ? { aiReport: updated.lastRunAiReport } : {}),
        schedule: updated,
        schedules: ownerList(_owner),
      };
    },

    create: async (owner, record) => {
      const existing = scheduleStore.get(String(record.id));
      if (existing && getScheduleOwner(existing) !== owner) {
        return {
          ok: false,
          status: 403,
          error: 'Cannot overwrite another user schedule.',
        };
      }
      const stamped: StoredSchedule = { ...record, ownerEmail: owner };
      scheduleStore.set(String(record.id), stamped);
      scheduleOwner.set(String(record.id), owner);
      persistSchedules();
      return { ok: true, schedule: stamped, schedules: ownerList(owner) };
    },

    update: async (owner, id, patch) => {
      const existing = scheduleStore.get(id);
      if (!existing || getScheduleOwner(existing) !== owner) {
        return { ok: false, status: 404, error: 'Schedule not found.' };
      }
      const updated: StoredSchedule = {
        ...existing,
        ...patch,
        id,
        updatedAt: new Date().toISOString(),
      };
      scheduleStore.set(id, updated);
      persistSchedules();
      return { ok: true, schedule: updated, schedules: ownerList(owner) };
    },

    remove: async (owner, id) => {
      const existing = scheduleStore.get(id);
      if (!existing || getScheduleOwner(existing) !== owner) {
        return { ok: false, status: 404, error: 'Schedule not found.' };
      }
      scheduleOwner.delete(id);
      scheduleStore.delete(id);
      persistSchedules();
      return { ok: true, schedules: ownerList(owner) };
    },
  };

  return {
    store,
    isKnownThreatUrl: threatChecker,
    resolveScheduleOwner: async (request) => {
      const raw = await install.resolveAuthenticatedEmail({
        headers: Object.fromEntries(request.headers.entries()),
      } as unknown as ExpressRequest);
      return raw ? raw.trim().toLowerCase() : null;
    },
    validateTargetUrl: nodeValidateTargetUrl,
    startCron: () => {
      const timer = setInterval(() => {
        const now = new Date();
        const minuteKey = getCronMinuteKey(now);
        for (const record of scheduleStore.values()) {
          if (!record.enabled || !record.cronExpression) continue;
          if (lastCronRunMinuteById.get(String(record.id)) === minuteKey) continue;
          if (matchesCronAtDate(String(record.cronExpression), now)) {
            lastCronRunMinuteById.set(String(record.id), minuteKey);
            void executeServerScheduleRecord(
              record,
              String(record.targetUrl || `https://${record.domain || ''}`)
            );
          }
        }
      }, 30000);
      timer.unref?.();
    },
  };
}

export interface WorkspaceNodeInstall {
  requireAuthMiddleware: ExpressGuard;
  resolveAuthenticatedEmail: ExpressEmailResolver;
  /** W2 browser-proxy + browser-schedules (late-bound getters — প্রতি request-এ পড়া হয়)। */
  PORT: number;
  APP_VERSION: string;
  safeFetchWithRedirectCheck: SafeFetchWithRedirectCheck;
}

/**
 * `server.ts` startServer-এ ডাকে (পুরোনো gmail/vault register কলগুলোর জায়গায়)।
 * mount আগেই `nodeWorkspaceDeps` reference পায় — এখানে সেই reference-এই ফিল্ড ভরা হয়।
 */
export function installWorkspaceNodeDeps(install: WorkspaceNodeInstall): void {
  Object.assign(nodeWorkspaceDeps, {
    requireWorkspaceAuth: adaptExpressGuard(install.requireAuthMiddleware),
    gmailSealingSecret: createGmailSealingSecret(),
    resolveVaultIdentity: adaptEmailResolver(install.resolveAuthenticatedEmail),
    browserVaultStore: createInMemoryVaultStore(),
  });

  // W2: browser-proxy + browser-schedules — holder-এ ভরা হয় (mount আগেই reference পেয়েছে)।
  Object.assign(
    nodeBrowserProxyDeps,
    createNodeBrowserProxyDeps({
      get PORT() {
        return install.PORT;
      },
      safeFetchWithRedirectCheck: install.safeFetchWithRedirectCheck,
      requireAuthMiddleware: install.requireAuthMiddleware,
    })
  );
  const schedulesDeps = createNodeBrowserSchedulesDeps({
    APP_VERSION: install.APP_VERSION,
    resolveAuthenticatedEmail: install.resolveAuthenticatedEmail,
    safeFetchWithRedirectCheck: install.safeFetchWithRedirectCheck,
  });
  const { startCron, ...schedulesPublic } = schedulesDeps;
  Object.assign(nodeBrowserSchedulesDeps, schedulesPublic);
  Object.assign(nodeBrowserLiveDeps, {
    checkTarget: (target: URL) => resolveAndCheckProxyTarget(target, false),
  });
  startCron();
}

/**
 * `mountApiOnExpress`-এর default `workspace` deps — reference সবসময় এক, ফিল্ডগুলো
 * install-এর পরে দৃশ্যমান (route প্রতি request-এ `deps.X` পড়ে, তাই late binding সঠিক)।
 */
export const nodeWorkspaceDeps: WorkspaceDeps = {};

/** `mountApiOnExpress`-এর default browser-proxy deps (late binding — একই pattern)। */
export const nodeBrowserProxyDeps: BrowserProxyDeps = {};

/** `mountApiOnExpress`-এর default browser-schedules deps (late binding — একই pattern)। */
export const nodeBrowserSchedulesDeps: BrowserSchedulesDeps = {};

/** `mountApiOnExpress`-এর default live-browser deps (late-bound configuration). */
export const nodeBrowserLiveDeps: BrowserLiveDeps = {};
