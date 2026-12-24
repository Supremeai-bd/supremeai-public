/**
 * Browser schedules route — `/api/workspace/browser-schedules` (+ `/run`)
 * (docs/HONO_MIGRATION.md; Issue #582। W2: browser-proxy + browser-schedules।)
 *
 * WHY
 *   দুই runtime-এ দুই স্বাধীন কপি ছিল (~414+472 লাইন) এবং storage/executable-ই আলাদা:
 *   - Node (`src/server/routes/workspace/browserSchedules.ts`): owner-scoped local
 *     file store (`.studio-data/browser-schedules.json`), ৩০-সেকেন্ড cron timer,
 *     `safeFetchWithRedirectCheck` + Gemini SDK, strict create/patch validations।
 *   - Edge (Pages ফাইল): core `/api/v1/user/preferences` relay (per-session),
 *     `safeEdgeFetch` probe + Gemini REST / upstream-LLM fallback, lax create।
 *
 * সিদ্ধান্ত (superset contract + injected store)
 *   - HTTP স্তর এখানে: OPTIONS → 204 + Allow; অন্য অবৈধ method → 405; owner resolve
 *     (Edge default: non-guest bearer; Node: `resolveAuthenticatedEmail`) → null → 401
 *     'Authenticated user session is required to manage schedules.'; outer catch → 502।
 *   - `deps.store` — Edge default: preferences relay + probe + AI (ফাইলের ভেতরেই);
 *     Node: owner-keyed file map + cron + safeFetch + Gemini SDK (install-এ inject)।
 *   - Validations strictest (দুই runtime-এ একই): domain+vaultEntryId 400, lastRunStatus
 *     enum 400, targetUrl SSRF 400, PATCH whitelist + status/stage enum 400,
 *     DELETE id-বাধ্যতামূলক 400, id-এ random suffix (same-ms unique)।
 *   - Responses superset: run → Edge-এর সমৃদ্ধ shape (`persisted`/`status`/`summary`/
 *     `schedule`/`schedules`); create/patch → `schedule` + `schedules` দুটোই;
 *     delete → `{success, id, schedules}`। Node tests শুধু পুরনো চাবি পড়ে — অক্ষত।
 *   - GET `?domain=` `.includes()` (W1 vault-এর সিদ্ধান্তের সাথে সামঞ্জস্য)।
 *
 * ইচ্ছাকৃত drift (পুরোনো কপির তুলনায়)
 *   - Edge create এখন normalized record বানায় (আগে `...body` raw spread); client সবসময়
 *     পূর্ণ known-shape পাঠায়।
 *   - Edge PATCH এখন whitelist-সীমিত (আগে যেকোনো field merge); client শুধু whitelisted
 *     field পাঠায়।
 *   - Node 401 বার্তা এখন Edge-এর সমৃদ্ধ বার্তা (tests শুধু status পিন করে)।
 *   - Node GET `?domain=` exact → `.includes()`; POST response-এ এখন `schedules`-ও আছে।
 *   - run response এখন দুই runtime-এ Edge-এর shape (Node-এ আগে ছিল না)।
 */
import { Hono } from 'hono';
import { resolveServerBackendOrigin } from '../../config/endpoints';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ApiContext, ApiEnv } from '../app';
import {
  extractLlmCompletionText,
  fetchWithTimeout,
  isRestrictedEdgeHost,
  resolveUpstreamOrigin,
  safeEdgeFetch,
} from '../../../functions/_lib/edgeHelpers';
import {
  buildScheduleEvaluationPrompt,
  extractHtmlTitle,
  extractReadablePageSnippet,
  type ScheduleRunStage,
} from '../../shared/scheduleExecution';
import { isRestrictedProxyTarget } from '../../shared/serverSecurity';
import {
  assertNotKnownThreatUrl,
  checkKnownThreatSafe,
  KnownThreatUrlError,
} from '../../shared/urlThreatFeed';
import {
  allowMethods,
  loadCorePreferences,
  nonGuestBearerIdentity,
  saveCorePreferences,
} from '../../shared/honoWorkspaceCommon';

const NO_STORE = { 'Cache-Control': 'no-store' } as const;
const VALID_RUN_STATUSES = new Set(['idle', 'ok', 'error']);
const VALID_RUN_STAGES = new Set<ScheduleRunStage>(['fetched', 'analyzed', 'failed']);
const SCHEDULE_401 = 'Authenticated user session is required to manage schedules.';

/** canonical record — Node-এর normalized shape (Edge-ও এটাই মানে)। */
export interface StoredSchedule {
  id: string;
  title?: string;
  domain?: string;
  targetUrl?: string;
  vaultEntryId?: string;
  vaultMode?: 'session' | 'credentials';
  cadence?: 'hourly' | 'daily' | 'weekly' | 'custom';
  cronExpression?: string;
  instruction?: string;
  enabled?: boolean;
  lastRunAt?: string | null;
  lastRunStatus?: 'idle' | 'ok' | 'error';
  lastRunStage?: ScheduleRunStage;
  lastRunSummary?: string;
  lastRunAiReport?: string;
  ownerEmail?: string;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export interface ScheduleListResult {
  ok: boolean;
  status: number;
  schedules: StoredSchedule[];
  error?: string;
}

export interface ScheduleRunOutcome {
  success: boolean;
  persisted: boolean;
  status: 'ok' | 'error';
  summary: string;
  aiReport?: string;
  schedule?: StoredSchedule;
  schedules?: StoredSchedule[];
  /** `persisted: false` হলে upstream status (401/403 → সেটা, নইলে 502)। */
  persistStatus?: number;
  error?: string;
}

export interface ScheduleWriteResult {
  ok: boolean;
  status?: number;
  error?: string;
  schedule?: StoredSchedule;
  schedules?: StoredSchedule[];
}

/**
 * storage + execution — প্রতিটি runtime নিজের কপি চালায়; HTTP skeleton এখানে শেয়ার্ড।
 * list প্রতি request-এ একবার (Edge-এর run-এর fetch-count পুরনো সাথে হুবহু মেলে: load+probe+save = 3)।
 */
export interface ScheduleStore {
  list(owner: string, domainFilter: string): Promise<ScheduleListResult>;
  run(
    owner: string,
    schedules: StoredSchedule[],
    record: StoredSchedule,
    requestedTargetUrl: string
  ): Promise<ScheduleRunOutcome>;
  create(owner: string, record: StoredSchedule): Promise<ScheduleWriteResult>;
  update(owner: string, id: string, patch: Partial<StoredSchedule>): Promise<ScheduleWriteResult>;
  remove(owner: string, id: string): Promise<ScheduleWriteResult>;
}

export interface BrowserSchedulesDeps {
  /**
   * identity — Node: `resolveAuthenticatedEmail` (email); Edge default: non-guest
   * bearer → পুরো Authorization header (relay store সেটাই ব্যবহার করে)।
   */
  resolveScheduleOwner?: (request: Request) => Promise<string | null>;
  /** storage — না দিলে Edge preferences relay (প্রতি request-এ `c` দিয়ে তৈরি)। */
  store?: ScheduleStore;
  /** targetUrl validation — Edge default: `isRestrictedEdgeHost`; Node: `isRestrictedProxyTarget`। */
  validateTargetUrl?: (rawUrl: string) => { valid: boolean; reason?: string };
  /** URLhaus/OpenPhish/PhishTank-এর normalized exact URL/host lookup; feed outage হলে fail-open। */
  isKnownThreatUrl?: (url: string | URL) => Promise<boolean>;
}

/** Edge default validation — host classification (Edge DNS resolve করতে পারে না)। */
function defaultEdgeValidateTargetUrl(rawUrl: string): { valid: boolean; reason?: string } {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, reason: 'Only http:// and https:// protocols are supported.' };
    }
    if (isRestrictedEdgeHost(parsed.hostname)) {
      return {
        valid: false,
        reason: 'Schedule target URL points to a restricted or invalid address.',
      };
    }
    return { valid: true };
  } catch {
    return {
      valid: false,
      reason: 'Schedule target URL points to a restricted or invalid address.',
    };
  }
}

/** Node default validation — DNS-aware guard (install inject করে; testও এটাই ব্যবহার করে)। */
export function nodeValidateTargetUrl(rawUrl: string): { valid: boolean; reason?: string } {
  try {
    const check = isRestrictedProxyTarget(new URL(rawUrl), false);
    return check.restricted
      ? { valid: false, reason: check.reason || 'Restricted schedule target URL.' }
      : { valid: true };
  } catch {
    return { valid: false, reason: 'Invalid schedule target URL.' };
  }
}

/** Edge default store — core `/api/v1/user/preferences` read-modify-write relay + probe + AI। */
function createEdgeScheduleStore(
  c: ApiContext,
  isKnownThreatUrl: (url: string | URL) => Promise<boolean>
): ScheduleStore {
  const env = (c.env ?? {}) as Record<string, string | undefined>;
  const origin = resolveUpstreamOrigin(env);

  const loadList = async (authHeader: string): Promise<ScheduleListResult> => {
    const loaded = await loadCorePreferences(origin, authHeader);
    if (!loaded.ok) {
      return {
        ok: false,
        status: loaded.status,
        schedules: [],
        error: 'Could not verify user schedule session.',
      };
    }
    const remote = (
      loaded.data as { preferences?: { browser_schedules?: StoredSchedule[] } } | null
    )?.preferences?.browser_schedules;
    return { ok: true, status: 200, schedules: Array.isArray(remote) ? remote : [] };
  };

  const saveList = async (
    authHeader: string,
    schedules: StoredSchedule[],
    errorLabel: string
  ): Promise<{ ok: boolean; status: number; error?: string }> => {
    const saved = await saveCorePreferences(origin, authHeader, { browser_schedules: schedules });
    if (!saved.ok) {
      return { ok: false, status: saved.status, error: errorLabel };
    }
    return { ok: true, status: 200 };
  };

  const evaluateWithAi = async (params: {
    authHeader: string;
    target: StoredSchedule;
    targetUrl: string;
    statusCode: number;
    pageTitle: string;
    rawBody: string;
  }): Promise<{ headline?: string; report?: string } | null> => {
    const pageText = extractReadablePageSnippet(params.rawBody, 3500);
    const instruction = String(params.target.instruction || '').trim();
    if (!pageText && !instruction) return null;

    const evalPrompt = buildScheduleEvaluationPrompt({
      title: String(params.target.title || params.target.domain || 'Web Check'),
      targetUrl: params.targetUrl,
      instruction,
      pageTitle: params.pageTitle,
      statusCode: params.statusCode,
      pageText,
    });

    const parseJson = (raw: string): { headline?: string; report?: string } | null => {
      const clean = raw
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
      if (!clean) return null;
      try {
        const parsed = JSON.parse(clean) as { headline?: string; report?: string };
        return { headline: parsed.headline?.trim(), report: parsed.report?.trim() };
      } catch {
        return null;
      }
    };

    // বাংলা মন্তব্য (#2566/#2596): প্রথমে SupremeAI Gateway (SUPREMEAI_API_KEY) দিয়ে
    // শিডিউল রিপোর্ট ইভ্যালুয়েট করা হবে; অনুপলব্ধ হলে আগের Gemini fallback চালু থাকবে।
    const supremeKey = (
      (env as Record<string, string | undefined>).SUPREMEAI_API_KEY_AUDIT ||
      (env as Record<string, string | undefined>).SUPREMEAI_API_KEY ||
      ''
    ).trim();
    const gatewayOrigin = (
      (env as Record<string, string | undefined>).SUPREMEAI_GATEWAY_URL ||
      resolveServerBackendOrigin(env as Record<string, string | undefined>)
    )
      .trim()
      .replace(/\/+$/, '');
    if (supremeKey) {
      try {
        const gwRes = await fetchWithTimeout(`${gatewayOrigin}/v1/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${supremeKey}`,
            'X-SupremeAI-Key': supremeKey,
          },
          body: JSON.stringify({
            model: 'auto',
            temperature: 0.1,
            max_tokens: 512,
            messages: [
              {
                role: 'system',
                content:
                  'Return ONLY a JSON object with keys "headline" (string) and "report" (string). No markdown fences.',
              },
              { role: 'user', content: evalPrompt },
            ],
          }),
        });
        if (gwRes.ok) {
          const gwData = (await gwRes.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const parsed = parseJson(gwData.choices?.[0]?.message?.content || '');
          if (parsed?.headline && parsed?.report) return parsed;
        }
      } catch {
        // fall through to direct Gemini fallback if configured
      }
    }

    const geminiKey = env.GEMINI_API_KEY?.trim();
    if (geminiKey && geminiKey !== 'MY_GEMINI_API_KEY') {
      try {
        const geminiRes = await fetchWithTimeout(
          'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': 'aistudio-build',
              // Issue #1323: API key শুধু header-এ (?key= নয় — logs/Referer leak বন্ধ)।
              'x-goog-api-key': geminiKey,
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: evalPrompt }] }],
              generationConfig: {
                thinkingConfig: { thinkingBudget: 128 },
                responseMimeType: 'application/json',
                responseSchema: {
                  type: 'OBJECT',
                  properties: {
                    headline: { type: 'STRING' },
                    report: { type: 'STRING' },
                  },
                  required: ['headline', 'report'],
                },
              },
            }),
          },
          6500
        );
        if (geminiRes.ok) {
          const gJson = (await geminiRes.json().catch(() => null)) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          } | null;
          const parsed = parseJson(gJson?.candidates?.[0]?.content?.parts?.[0]?.text || '');
          if (parsed) return parsed;
        }
      } catch (err: unknown) {
        console.warn(
          '[edge:schedules] Gemini schedule evaluation failed; falling back to upstream LLM:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }

    try {
      const text = await extractLlmCompletionText(
        origin,
        {
          Authorization: params.authHeader,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        { model: 'supreme-spark', messages: [{ role: 'user', content: evalPrompt }] },
        7000
      );
      return parseJson(text);
    } catch (err: unknown) {
      console.warn(
        '[edge:schedules] Upstream schedule evaluation failed:',
        err instanceof Error ? err.message : String(err)
      );
      return null;
    }
  };

  return {
    list: (owner, domainFilter) =>
      loadList(owner).then((listed) => ({
        ...listed,
        schedules: domainFilter
          ? listed.schedules.filter((s) =>
              String(s.domain || '')
                .toLowerCase()
                .includes(domainFilter)
            )
          : listed.schedules,
      })),

    run: async (owner, schedules, record, requestedTargetUrl) => {
      const list = [...schedules];
      const idx = list.findIndex((s) => s.id === record.id);
      if (idx < 0) {
        return {
          success: false,
          persisted: false,
          status: 'error',
          summary: 'Schedule not found.',
          error: 'Schedule not found.',
          persistStatus: 404,
        };
      }
      const target = list[idx];
      const targetUrl = String(requestedTargetUrl || target.targetUrl || '').trim();
      const now = new Date().toISOString();
      let runStatus: 'ok' | 'error' = 'error';
      let runStage: ScheduleRunStage = 'failed';
      let runSummary = 'Restricted or invalid target URL';
      let runAiReport: string | undefined;

      if (targetUrl && defaultEdgeValidateTargetUrl(targetUrl).valid) {
        const started = Date.now();
        try {
          const probe = await safeEdgeFetch(
            targetUrl,
            { method: 'GET' },
            7000,
            5,
            (redirectTarget) => assertNotKnownThreatUrl(redirectTarget, false, isKnownThreatUrl)
          );
          const latencyMs = Date.now() - started;
          const rawBody = await probe.text().catch(() => '');
          const pageTitle = extractHtmlTitle(rawBody, String(target.domain || 'web'));
          runStatus = probe.ok ? 'ok' : 'error';
          runStage = probe.ok ? 'fetched' : 'failed';
          runSummary = probe.ok
            ? `Fetched HTTP ${probe.status} · ${pageTitle} · ${latencyMs}ms (no AI evaluation yet)`
            : `Fetch failed with HTTP ${probe.status} · ${latencyMs}ms`;

          if (probe.ok) {
            const evaluated = await evaluateWithAi({
              authHeader: owner,
              target,
              targetUrl,
              statusCode: probe.status,
              pageTitle,
              rawBody,
            });
            if (evaluated?.headline) {
              runStage = 'analyzed';
              runSummary = `${evaluated.headline} (${latencyMs}ms)`;
            }
            if (evaluated?.report) {
              runAiReport = evaluated.report.slice(0, 1400);
            }
          }
        } catch (err: unknown) {
          runStatus = 'error';
          runStage = 'failed';
          runSummary = err instanceof Error ? err.message : 'Fetch failed';
        }
      }

      list[idx] = {
        ...target,
        lastRunAt: now,
        lastRunStatus: runStatus,
        lastRunStage: runStage,
        lastRunSummary: runSummary.slice(0, 240),
        ...(runAiReport ? { lastRunAiReport: runAiReport } : {}),
        updatedAt: now,
      };

      const saved = await saveList(owner, list, 'Failed to persist schedule run results.');
      if (!saved.ok) {
        return {
          success: false,
          persisted: false,
          status: runStatus,
          summary: runSummary,
          error: saved.error || 'Failed to persist schedule run results.',
          persistStatus: saved.status,
        };
      }
      return {
        success: runStatus === 'ok',
        persisted: true,
        status: runStatus,
        summary: runSummary,
        ...(runAiReport ? { aiReport: runAiReport } : {}),
        schedule: list[idx],
        schedules: list,
      };
    },

    create: async (owner, record) => {
      const loaded = await loadList(owner);
      if (!loaded.ok) return { ok: false, status: loaded.status, error: loaded.error };
      const list = [...loaded.schedules];
      const idx = list.findIndex((s) => s.id === record.id);
      if (idx >= 0) {
        list[idx] = record;
      } else {
        list.unshift(record);
      }
      const saved = await saveList(owner, list, 'Failed to persist schedule updates.');
      if (!saved.ok) return { ok: false, status: saved.status, error: saved.error };
      return { ok: true, schedule: record, schedules: list };
    },

    update: async (owner, id, patch) => {
      const loaded = await loadList(owner);
      if (!loaded.ok) return { ok: false, status: loaded.status, error: loaded.error };
      const list = [...loaded.schedules];
      const idx = list.findIndex((s) => s.id === id);
      if (idx < 0) return { ok: false, status: 404, error: 'Schedule not found.' };
      const updated: StoredSchedule = {
        ...list[idx],
        ...patch,
        id,
        updatedAt: new Date().toISOString(),
      };
      list[idx] = updated;
      const saved = await saveList(owner, list, 'Failed to persist schedule updates.');
      if (!saved.ok) return { ok: false, status: saved.status, error: saved.error };
      return { ok: true, schedule: updated, schedules: list };
    },

    remove: async (owner, id) => {
      const loaded = await loadList(owner);
      if (!loaded.ok) return { ok: false, status: loaded.status, error: loaded.error };
      const list = [...loaded.schedules];
      const idx = list.findIndex((s) => s.id === id);
      if (idx < 0) return { ok: false, status: 404, error: 'Schedule not found.' };
      list.splice(idx, 1);
      const saved = await saveList(owner, list, 'Failed to persist schedule updates.');
      if (!saved.ok) return { ok: false, status: saved.status, error: saved.error };
      return { ok: true, schedules: list };
    },
  };
}

/** random id suffix — Web Crypto দুই runtime-এই আছে (same-ms uniqueness pinned test)। */
function generateScheduleId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(4));
  const rand = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `sched_${Date.now()}_${rand}`;
}

export function createBrowserSchedulesRoutes(deps: BrowserSchedulesDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  const resolveOwner = deps.resolveScheduleOwner ?? nonGuestBearerIdentity;
  const validateTargetUrl = deps.validateTargetUrl ?? defaultEdgeValidateTargetUrl;
  const threatChecker = deps.isKnownThreatUrl ?? checkKnownThreatSafe;
  const storeOf = (c: ApiContext): ScheduleStore =>
    deps.store ?? createEdgeScheduleStore(c, threatChecker);

  const mapListError = (c: ApiContext, listed: ScheduleListResult): Response =>
    c.json(
      { error: listed.error || 'Could not verify user schedule session.' },
      (listed.status === 401 || listed.status === 403
        ? listed.status
        : 502) as ContentfulStatusCode,
      NO_STORE
    );

  const requireOwner = async (c: ApiContext): Promise<string | Response> => {
    const owner = await resolveOwner(c.req.raw);
    if (!owner) return c.json({ error: SCHEDULE_401 }, 401, NO_STORE);
    return owner;
  };

  /** run flow — `/run` path ও base `action=run` দুটোতেই (পুরনো Node/Edge উভয় contract)। */
  const handleRun = async (
    c: ApiContext,
    owner: string,
    store: ScheduleStore
  ): Promise<Response> => {
    let body: Record<string, unknown>;
    try {
      body = (await c.req.json()) as Record<string, unknown>;
    } catch {
      body = {};
    }
    const targetId = String(c.req.query('id') || body.id || '').trim();
    if (!targetId) {
      return c.json({ error: 'Schedule not found.' }, 404, NO_STORE);
    }
    const listed = await store.list(owner, '');
    if (!listed.ok) return mapListError(c, listed);
    const record = listed.schedules.find((s) => s.id === targetId);
    if (!record) {
      return c.json({ error: 'Schedule not found.' }, 404, NO_STORE);
    }
    const requestedTargetUrl = String(body.targetUrl || record.targetUrl || '').trim();
    if (requestedTargetUrl) {
      const targetCheck = validateTargetUrl(requestedTargetUrl);
      if (!targetCheck.valid) {
        return c.json(
          {
            error:
              targetCheck.reason ||
              'Schedule target URL points to a restricted or invalid address.',
          },
          400,
          NO_STORE
        );
      }
      try {
        await assertNotKnownThreatUrl(new URL(requestedTargetUrl), false, threatChecker);
      } catch (error) {
        if (error instanceof KnownThreatUrlError) {
          return c.json({ error: error.message, code: error.code }, 403, NO_STORE);
        }
        throw error;
      }
    }
    const outcome = await store.run(owner, listed.schedules, record, requestedTargetUrl);
    if (!outcome.persisted) {
      const status =
        outcome.persistStatus === 401 || outcome.persistStatus === 403
          ? outcome.persistStatus
          : outcome.persistStatus === 404
            ? 404
            : 502;
      if (status === 404) {
        return c.json({ error: outcome.error || 'Schedule not found.' }, 404, NO_STORE);
      }
      return c.json(
        {
          success: false,
          persisted: false,
          status: outcome.status,
          summary: outcome.summary,
          error: outcome.error || 'Failed to persist schedule run results.',
        },
        status as ContentfulStatusCode,
        NO_STORE
      );
    }
    return c.json(
      {
        success: outcome.success,
        persisted: true,
        status: outcome.status,
        summary: outcome.summary,
        ...(outcome.aiReport ? { aiReport: outcome.aiReport } : {}),
        schedule: outcome.schedule,
        schedules: outcome.schedules ?? [],
      },
      200,
      NO_STORE
    );
  };

  // ─── GET list ────────────────────────────────────────────────────────────
  app.get('/api/workspace/browser-schedules', async (c) => {
    const ownerOr = await requireOwner(c);
    if (ownerOr instanceof Response) return ownerOr;
    const store = storeOf(c);
    const domainFilter = (c.req.query('domain') || '').trim().toLowerCase();
    const listed = await store.list(ownerOr, domainFilter);
    if (!listed.ok) return mapListError(c, listed);
    return c.json({ schedules: listed.schedules }, 200, NO_STORE);
  });

  // ─── POST run (separate path) ────────────────────────────────────────────
  const runPath = '/api/workspace/browser-schedules/run';
  app.post(runPath, async (c) => {
    const ownerOr = await requireOwner(c);
    if (ownerOr instanceof Response) return ownerOr;
    try {
      return await handleRun(c, ownerOr, storeOf(c));
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Schedule upstream error' },
        502,
        NO_STORE
      );
    }
  });
  allowMethods(app, runPath, 'POST', { error: 'Method not allowed' });

  // ─── POST create / action=run ────────────────────────────────────────────
  const basePath = '/api/workspace/browser-schedules';
  app.post(basePath, async (c) => {
    const ownerOr = await requireOwner(c);
    if (ownerOr instanceof Response) return ownerOr;
    const store = storeOf(c);
    try {
      let body: Partial<StoredSchedule> & { action?: string };
      try {
        body = (await c.req.json()) as typeof body;
      } catch {
        body = {};
      }
      if (body.action === 'run') {
        return await handleRun(c, ownerOr, store);
      }
      if (typeof body.domain !== 'string' || !body.domain.trim() || !body.vaultEntryId) {
        return c.json({ error: 'domain and vaultEntryId are required.' }, 400, NO_STORE);
      }
      if (
        body.lastRunStatus !== undefined &&
        (typeof body.lastRunStatus !== 'string' || !VALID_RUN_STATUSES.has(body.lastRunStatus))
      ) {
        return c.json({ error: 'Invalid lastRunStatus value.' }, 400, NO_STORE);
      }
      const domain = body.domain.trim();
      const rawTargetUrl = String(body.targetUrl || `https://${domain}`).trim();
      const targetCheck = validateTargetUrl(rawTargetUrl);
      if (!targetCheck.valid) {
        return c.json(
          {
            error:
              targetCheck.reason ||
              'Schedule target URL points to a restricted or invalid address.',
          },
          400,
          NO_STORE
        );
      }
      try {
        await assertNotKnownThreatUrl(new URL(rawTargetUrl), false, threatChecker);
      } catch (error) {
        if (error instanceof KnownThreatUrlError) {
          return c.json({ error: error.message, code: error.code }, 403, NO_STORE);
        }
        throw error;
      }
      const now = new Date().toISOString();
      const id =
        typeof body.id === 'string' && body.id.trim() ? body.id.trim() : generateScheduleId();
      const record: StoredSchedule = {
        ...body,
        id,
        title: String(body.title || `${domain} task`)
          .trim()
          .slice(0, 80),
        domain: domain.toLowerCase(),
        targetUrl: rawTargetUrl,
        vaultEntryId: String(body.vaultEntryId),
        vaultMode: body.vaultMode === 'credentials' ? 'credentials' : 'session',
        cadence:
          body.cadence === 'hourly' || body.cadence === 'weekly' || body.cadence === 'custom'
            ? body.cadence
            : 'daily',
        cronExpression: String(body.cronExpression || '0 8 * * *')
          .trim()
          .slice(0, 64),
        instruction: String(body.instruction || '')
          .trim()
          .slice(0, 1200),
        enabled: body.enabled !== false,
        lastRunAt: body.lastRunAt ?? null,
        lastRunStatus: body.lastRunStatus ?? 'idle',
        lastRunSummary: body.lastRunSummary,
        createdAt:
          typeof body.createdAt === 'string' && body.createdAt.trim() ? body.createdAt : now,
        updatedAt: now,
      };
      const created = await store.create(ownerOr, record);
      if (!created.ok) {
        return c.json(
          { error: created.error || 'Failed to persist schedule updates.' },
          (created.status ?? 502) as ContentfulStatusCode,
          NO_STORE
        );
      }
      return c.json(
        { success: true, schedule: created.schedule ?? record, schedules: created.schedules ?? [] },
        200,
        NO_STORE
      );
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Schedule upstream error' },
        502,
        NO_STORE
      );
    }
  });

  // ─── PATCH (base + /:id) ─────────────────────────────────────────────────
  const patchPaths = [basePath, `${basePath}/:id`];
  for (const patchPath of patchPaths) {
    app.patch(patchPath, async (c) => {
      const ownerOr = await requireOwner(c);
      if (ownerOr instanceof Response) return ownerOr;
      const store = storeOf(c);
      try {
        let body: Partial<StoredSchedule>;
        try {
          body = (await c.req.json()) as typeof body;
        } catch {
          body = {};
        }
        const id = String(c.req.param('id') || c.req.query('id') || body.id || '').trim();
        if (!id) {
          return c.json({ error: 'Schedule not found.' }, 404, NO_STORE);
        }
        if (
          body.lastRunStatus !== undefined &&
          (typeof body.lastRunStatus !== 'string' || !VALID_RUN_STATUSES.has(body.lastRunStatus))
        ) {
          return c.json({ error: 'Invalid lastRunStatus value.' }, 400, NO_STORE);
        }
        if (
          body.lastRunStage !== undefined &&
          (typeof body.lastRunStage !== 'string' || !VALID_RUN_STAGES.has(body.lastRunStage))
        ) {
          return c.json({ error: 'Invalid lastRunStage value.' }, 400, NO_STORE);
        }
        // whitelist merge (পুরনো Node) — client শুধু এই field পাঠায়।
        const patch: Partial<StoredSchedule> = {
          ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
          ...(body.lastRunAt !== undefined ? { lastRunAt: body.lastRunAt } : {}),
          ...(body.lastRunStatus ? { lastRunStatus: body.lastRunStatus } : {}),
          ...(body.lastRunStage ? { lastRunStage: body.lastRunStage } : {}),
          ...(typeof body.lastRunSummary === 'string'
            ? { lastRunSummary: body.lastRunSummary.slice(0, 500) }
            : {}),
          ...(typeof body.lastRunAiReport === 'string'
            ? { lastRunAiReport: body.lastRunAiReport.slice(0, 1400) }
            : {}),
        };
        const updated = await store.update(ownerOr, id, patch);
        if (!updated.ok) {
          return c.json(
            { error: updated.error || 'Failed to persist schedule updates.' },
            (updated.status ?? 502) as ContentfulStatusCode,
            NO_STORE
          );
        }
        return c.json(
          {
            success: true,
            schedule: updated.schedule,
            schedules: updated.schedules ?? [],
          },
          200,
          NO_STORE
        );
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : 'Schedule upstream error' },
          502,
          NO_STORE
        );
      }
    });
  }

  // ─── DELETE (base + /:id) ────────────────────────────────────────────────
  for (const deletePath of patchPaths) {
    app.delete(deletePath, async (c) => {
      const ownerOr = await requireOwner(c);
      if (ownerOr instanceof Response) return ownerOr;
      const store = storeOf(c);
      try {
        const bodyId = await c.req
          .json()
          .then((b) =>
            typeof (b as { id?: unknown })?.id === 'string' ? (b as { id: string }).id : ''
          )
          .catch(() => '');
        const id = String(c.req.param('id') || c.req.query('id') || bodyId || '').trim();
        if (!id) {
          return c.json({ error: 'id parameter is required.' }, 400, NO_STORE);
        }
        const removed = await store.remove(ownerOr, id);
        if (!removed.ok) {
          return c.json(
            { error: removed.error || 'Failed to persist schedule updates.' },
            (removed.status ?? 502) as ContentfulStatusCode,
            NO_STORE
          );
        }
        return c.json({ success: true, id, schedules: removed.schedules ?? [] }, 200, NO_STORE);
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : 'Schedule upstream error' },
          502,
          NO_STORE
        );
      }
    });
  }

  // method fallback — Express-এর auto-OPTIONS + 405 (রুট-নির্দিষ্ট বার্তা অক্ষত)।
  allowMethods(app, basePath, 'GET, POST, PATCH, DELETE', { error: 'Method not allowed' });
  allowMethods(app, `${basePath}/:id`, 'PATCH, DELETE', { error: 'Method not allowed' });

  return app;
}
