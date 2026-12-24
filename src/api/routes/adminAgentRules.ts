/**
 * Admin Agent Rules — rules.yml / AGENTS.md update-proposal queue (OA-002)।
 *
 * Backend contract (private core `apps/core/api/routes/admin_agent_rules.py`,
 * prefix `/admin-api/agent-rules`, Supabase `agent_rule_updates`, nightly
 * `apply-agent-rule-proposals` job):
 *   GET  /summary                 → SSOT path/version + proposal counts
 *   GET  /proposals?status=…      → proposal rows (proposed|applied|rejected)
 *   POST /proposals               → queue a rule update (deduped by content sha)
 *   POST /proposals/{id}/status   → applied|rejected flip (+ optional auto-PR)
 *
 * Transport: ব্রাউজার একটাই same-origin path দেখে `/api/admin/agent-rules/*`;
 * এখানে path-map করে core-এ পাঠানো হয় (`/admin-api/agent-rules/*`)। core-এর
 * নিজস্ব admin gate browser gateway-টোকেন চেনে না (প্রাইভেট edge-এর
 * `coreAdminBridge` নথি), তাই caller যাচাই করার পর সার্ভিস টোকেন
 * (`SUPREMEAI_API_TOKEN` / `SUPREMEAI_API_KEY` — core সেটাকে system-admin
 * হিসেবে চেনে) দিয়ে ডাকা হয়। টোকেন না থাকলে fail-closed 503; টোকেন কখনো
 * ব্রাউজারে বা রেসপন্সে যায় না।
 *
 * - **Node:** `createAdminAgentRulesRoutes` — in-route guard (server.ts L358-এর
 *   Express guard Hono path দেখে না) + mutation audit; holder
 *   `server/adminAgentRulesNodeDeps.ts` install করে।
 * - **Edge:** `functions/api/admin/agent-rules/[[path]].ts` — nested Pages route
 *   parent `functions/api/admin/[[path]].ts` relay-এর আগেই পায় (control-plane
 *   প্রিসেডেন্স); `authorizeAdminRequest` তারপর এই shared core। edge-gateway
 *   relay নয় — সেখানে agent-rules রাউট নেই (404 dead-end)।
 */
import { Hono } from 'hono';
import type { ApiContext, ApiEnv } from '../app';
import { createGuardedHandler } from './honoRouteKit';
import { resolveMeshServiceOrigin } from '../../config/endpoints';

const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 60;
/** core free-plan cold-start ধৈর্য — প্রাইভেট edge `coreAdminBridge`-এর মানই (25s)। */
const CORE_TIMEOUT_MS = 25_000;

const API_PREFIX = '/api/admin/agent-rules';
const CORE_PREFIX = '/admin-api/agent-rules';
const RULE_KEY_RE = /^[a-z0-9_]{3,60}$/;
const MUTATION_STATUSES = new Set(['applied', 'rejected']);

export interface CoreLink {
  origin: string;
  token: string;
}

/**
 * env record → core origin + service token। origin: `SUPREMEAI_CORE_URL` না
 * থাকলে mesh-derivation (primary-node-5xso); token: `SUPREMEAI_API_TOKEN` →
 * `SUPREMEAI_API_KEY` (coreAdminBridge ক্রম)।
 */
export function resolveAgentRulesCoreLink(env?: Record<string, string | undefined>): CoreLink {
  const configured = String(env?.SUPREMEAI_CORE_URL || '').trim();
  const origin = (configured || resolveMeshServiceOrigin('supremeai-primary-node-5xso')).replace(
    /\/+$/,
    ''
  );
  const token = String(env?.SUPREMEAI_API_TOKEN || env?.SUPREMEAI_API_KEY || '').trim();
  return { origin, token };
}

interface RouteMatch {
  /** core-এর path + query string। */
  target: string;
  allow: string[];
  /** mutation হলে audit action (Node)। */
  auditAction?: 'agent-rules.proposal.create' | 'agent-rules.proposal.status';
}

type RouteMatchResult =
  | { kind: 'route'; match: RouteMatch }
  | { kind: 'method-not-allowed'; allow: string[] }
  | { kind: 'not-found' }
  | { kind: 'foreign' };

function matchRoute(pathname: string, search: string, method: string): RouteMatchResult {
  if (pathname !== API_PREFIX && !pathname.startsWith(`${API_PREFIX}/`)) {
    return { kind: 'foreign' };
  }
  const suffix = pathname.slice(API_PREFIX.length);
  if (suffix === '/summary') {
    return method === 'GET'
      ? { kind: 'route', match: { target: `${CORE_PREFIX}/summary`, allow: ['GET'] } }
      : { kind: 'method-not-allowed', allow: ['GET'] };
  }
  if (suffix === '/proposals') {
    if (method === 'GET') {
      return {
        kind: 'route',
        match: { target: `${CORE_PREFIX}/proposals${search}`, allow: ['GET', 'POST'] },
      };
    }
    if (method === 'POST') {
      return {
        kind: 'route',
        match: {
          target: `${CORE_PREFIX}/proposals`,
          allow: ['GET', 'POST'],
          auditAction: 'agent-rules.proposal.create',
        },
      };
    }
    return { kind: 'method-not-allowed', allow: ['GET', 'POST'] };
  }
  const statusMatch = /^\/proposals\/([A-Za-z0-9_-]{1,64})\/status$/.exec(suffix);
  if (statusMatch) {
    if (method !== 'POST') return { kind: 'method-not-allowed', allow: ['POST'] };
    return {
      kind: 'route',
      match: {
        target: `${CORE_PREFIX}/proposals/${statusMatch[1]}/status`,
        allow: ['POST'],
        auditAction: 'agent-rules.proposal.status',
      },
    };
  }
  return { kind: 'not-found' };
}

/** JSON object parse — নষ্ট JSON হলে `null` (কারণ আলাদা করে ফেরত দিই)। */
function tryParseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    return (JSON.parse(raw) ?? {}) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Backend pydantic contract-এর হালকা প্রি-চেক — নষ্ট body নষ্ট upstream call বাঁায়। */
function validateCreateBody(
  raw: string
):
  | { ok: true; body: { rule_key: string; title: string; rule_text: string } }
  | { ok: false; error: string } {
  const body = tryParseJsonObject(raw);
  if (!body) return { ok: false, error: 'Request body must be JSON.' };
  const ruleKey = String(body.rule_key ?? '');
  if (!RULE_KEY_RE.test(ruleKey)) {
    return {
      ok: false,
      error: 'rule_key must be 3–60 chars of a-z, 0-9 and underscore (snake_case).',
    };
  }
  const title = String(body.title ?? '');
  if (title.length < 3 || title.length > 200) {
    return { ok: false, error: 'title must be 3–200 characters.' };
  }
  const ruleText = String(body.rule_text ?? '');
  if (ruleText.length < 10 || ruleText.length > 4000) {
    return { ok: false, error: 'rule_text must be 10–4000 characters.' };
  }
  return { ok: true, body: { rule_key: ruleKey, title, rule_text: ruleText } };
}

function validateStatusBody(
  raw: string
): { ok: true; body: { status: string; applied_pr?: number } } | { ok: false; error: string } {
  const body = tryParseJsonObject(raw);
  if (!body) return { ok: false, error: 'Request body must be JSON.' };
  const status = String(body.status ?? '');
  if (!MUTATION_STATUSES.has(status)) {
    return { ok: false, error: "status must be 'applied' or 'rejected'." };
  }
  if (body.applied_pr === undefined || body.applied_pr === null) {
    return { ok: true, body: { status } };
  }
  const pr = Number(body.applied_pr);
  if (!Number.isInteger(pr) || pr < 1) {
    return { ok: false, error: 'applied_pr must be a positive integer.' };
  }
  return { ok: true, body: { status, applied_pr: pr } };
}

export interface AdminAgentRulesRequestDeps {
  env?: Record<string, string | undefined>;
  /** Node: process.env reader (lazy) — না দিলে `env` record থেকে পড়া হয়। */
  respond?: (body: unknown, status: number) => Response;
  resolveCoreLink?: () => CoreLink;
  fetchImpl?: typeof fetch;
  /** Mutation audit — Node দেয়; Edge-এ নেই (সেখানে Supabase rowই ট্রেইল)। */
  audit?: (action: string, resource: string, details: string) => void;
}

/**
 * `/api/admin/agent-rules/*` → core `/admin-api/agent-rules/*` একটিমাত্র
 * runtime-neutral forwarder (Node ও Edge উভয় ব্যবহার করে)।
 * নিজের path না হলে `null` — অন্য রাউট বাকি থাকে।
 */
export async function handleAdminAgentRulesRequest(
  request: Request,
  deps: AdminAgentRulesRequestDeps = {}
): Promise<Response | null> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const matched = matchRoute(url.pathname, url.search, method);
  if (matched.kind === 'foreign') return null;
  const respond =
    deps.respond ?? ((body: unknown, status: number) => Response.json(body, { status }));

  if (matched.kind === 'not-found') {
    return respond({ error: 'Not found.' }, 404);
  }
  if (matched.kind === 'method-not-allowed') {
    return respond({ error: 'Method not allowed.', allow: matched.allow.join(', ') }, 405);
  }

  const link = deps.resolveCoreLink ? deps.resolveCoreLink() : resolveAgentRulesCoreLink(deps.env);
  if (!link.token) {
    return respond(
      { error: 'Core service token not configured (SUPREMEAI_API_TOKEN / SUPREMEAI_API_KEY).' },
      503
    );
  }

  let bodyText: string | undefined;
  if (method === 'POST') {
    const raw = await request.text();
    const validated =
      matched.match.auditAction === 'agent-rules.proposal.create'
        ? validateCreateBody(raw)
        : validateStatusBody(raw);
    if (!validated.ok) return respond({ error: validated.error }, 400);
    bodyText = JSON.stringify(validated.body);
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  let upstream: Response;
  try {
    upstream = await fetchImpl(`${link.origin}${matched.match.target}`, {
      method,
      headers: {
        Authorization: `Bearer ${link.token}`,
        Accept: 'application/json',
        ...(bodyText !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: bodyText,
      signal: AbortSignal.timeout(CORE_TIMEOUT_MS),
    });
  } catch {
    return respond(
      { error: 'SupremeAI core unreachable (it may be waking up) — try again shortly.' },
      504
    );
  }

  const text = await upstream.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return respond(
      { error: `Core returned a non-JSON response (HTTP ${upstream.status}).` },
      upstream.ok ? 502 : upstream.status >= 500 ? 502 : upstream.status
    );
  }

  if (upstream.ok && matched.match.auditAction && deps.audit) {
    const row = (parsed ?? {}) as { proposal_id?: string };
    const resource = String(row.proposal_id || 'unknown');
    const details =
      matched.match.auditAction === 'agent-rules.proposal.create'
        ? 'queued rule proposal'
        : `status → ${(parsed as { new_status?: string })?.new_status || 'updated'}`;
    deps.audit(matched.match.auditAction, resource, details);
  }
  return respond(parsed, upstream.status);
}

export interface AdminAgentRulesDeps {
  rateLimit?: { windowMs: number; max: number; scope?: string };
  authenticate?: (c: ApiContext) => Promise<Response | null>;
  resolveCoreLink?: () => CoreLink;
  fetchImpl?: typeof fetch;
  resolveAuditActor?: (request?: Request, explicitActor?: unknown) => string;
  recordAudit?: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    request?: Request
  ) => unknown;
}

/** Node Hono mount — auth/rate-limit in-route (W3.5 নিয়ম)। */
export function createAdminAgentRulesRoutes(
  deps: AdminAgentRulesDeps | (() => AdminAgentRulesDeps) = {}
): Hono<ApiEnv> {
  const guarded = createGuardedHandler({
    deps,
    defaultRateLimit: { windowMs: RATE_WINDOW_MS, max: RATE_MAX },
    run: async (c, d) => {
      const env = (c.env ?? {}) as Record<string, string | undefined>;
      const actor = d.resolveAuditActor ? d.resolveAuditActor(c.req.raw) : 'admin';
      const res = await handleAdminAgentRulesRequest(c.req.raw, {
        env,
        resolveCoreLink: d.resolveCoreLink,
        fetchImpl: d.fetchImpl,
        respond: (body, status) => Response.json(body, { status }),
        audit: d.recordAudit
          ? (action, resource, details) => {
              d.recordAudit!(actor, action, resource, details, c.req.raw);
            }
          : undefined,
      });
      return res ?? Response.json({ error: 'Not found.' }, { status: 404 });
    },
  });

  const app = new Hono<ApiEnv>();
  app.all('/api/admin/agent-rules', guarded);
  app.all('/api/admin/agent-rules/summary', guarded);
  app.all('/api/admin/agent-rules/proposals', guarded);
  app.all('/api/admin/agent-rules/proposals/:id/status', guarded);
  return app;
}
