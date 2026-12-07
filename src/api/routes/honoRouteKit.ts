/**
 * Hono admin route-এর ছোট্ট shared kit (W5) — যাতে প্রতিটি route file-এ একই
 * JSON/respond/guard sequence আবার না লেখা হয় (jscpd clone নয়, এক সোর্স)।
 */
import type { z } from 'zod';
import type { ApiContext } from '../app';
import { checkRouteRateLimit } from './routeRateLimit';

export function defaultRespond(body: Record<string, unknown>, status: number): globalThis.Response {
  return globalThis.Response.json(body, { status });
}

export function methodNotAllowed(allow: string[]): globalThis.Response {
  return globalThis.Response.json(
    { success: false, error: 'Method not allowed.' },
    { status: 405, headers: { Allow: allow.join(', '), 'Content-Type': 'application/json' } }
  );
}

/**
 * সব Hono admin wrapper-এর প্রথম দুই ধাপ: per-area rate limit → injected auth
 * (L358 guard Hono path দেখে না) → `run` (core dispatch)।
 */
export async function runGuardedRoute(
  c: ApiContext,
  opts: {
    rateLimit: { windowMs: number; max: number; scope?: string };
    authenticate?: (c: ApiContext) => Promise<globalThis.Response | null>;
  },
  run: () => Promise<globalThis.Response>
): Promise<globalThis.Response> {
  const limited = checkRouteRateLimit(c, opts.rateLimit);
  if (limited) return limited;
  if (opts.authenticate) {
    const denied = await opts.authenticate(c);
    if (denied) return denied;
  }
  return run();
}

/**
 * wrapper factory — deps resolve + rate/auth guard + core call এক জায়গায়
 * (প্রতিটি admin route file-এ একই scaffolding আবার না লেখার জন্য)।
 */
export function createGuardedHandler<
  Deps extends {
    rateLimit?: { windowMs: number; max: number; scope?: string };
    authenticate?: (c: ApiContext) => Promise<globalThis.Response | null>;
  },
>(opts: {
  deps: Deps | (() => Deps);
  defaultRateLimit: { windowMs: number; max: number; scope?: string };
  /** W9: এক handler-এ দুই path-group ভিন্ন রেট (admin 600 vs parity 60)। */
  rateLimitFor?: (c: ApiContext) => { windowMs: number; max: number; scope?: string };
  run: (c: ApiContext, d: Deps) => Promise<globalThis.Response>;
}): (c: ApiContext) => Promise<globalThis.Response> {
  const resolve = (): Deps => (typeof opts.deps === 'function' ? opts.deps() : opts.deps);
  return async (c) => {
    const d = resolve();
    return runGuardedRoute(
      c,
      {
        rateLimit: opts.rateLimitFor?.(c) ?? d.rateLimit ?? opts.defaultRateLimit,
        authenticate: d.authenticate,
      },
      () => opts.run(c, d)
    );
  };
}

/**
 * W7: `createGuardedHandler` + audit-helpers + path/method dispatch একসাথে
 * (customers/platform-এর পুরনো ১০-লাইন scaffolding clone — jscpd hint মতো
 * এক সোর্সে)। `run` পায় `dispatch` = {resolveActor, audit, path, method}।
 */
export type DispatchDeps = {
  rateLimit?: { windowMs: number; max: number; scope?: string };
  authenticate?: (c: ApiContext) => Promise<globalThis.Response | null>;
  resolveAuditActor?: (request?: Request, explicitActor?: unknown) => string;
  recordAudit?: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    request?: Request
  ) => unknown;
};

export function createAdminDispatchHandler<Deps extends DispatchDeps>(opts: {
  deps: Deps | (() => Deps);
  defaultRateLimit: { windowMs: number; max: number; scope?: string };
  rateLimitFor?: (c: ApiContext) => { windowMs: number; max: number; scope?: string };
  run: (
    c: ApiContext,
    d: Deps,
    dispatch: {
      resolveActor: (request?: Request, explicitActor?: unknown) => string;
      audit: (
        actor: string,
        action: string,
        resource: string,
        details: string,
        request?: Request
      ) => void;
      path: string;
      method: string;
    }
  ) => Promise<globalThis.Response>;
}): (c: ApiContext) => Promise<globalThis.Response> {
  return createGuardedHandler<Deps>({
    deps: opts.deps,
    defaultRateLimit: opts.defaultRateLimit,
    rateLimitFor: opts.rateLimitFor,
    run: (c, d) => {
      const { resolveActor, audit } = createAdminAuditHelpers(d);
      return opts.run(c, d, { resolveActor, audit, path: c.req.path, method: c.req.method });
    },
  });
}

export function createAdminAuditHelpers(d: {
  resolveAuditActor?: (request?: Request, explicitActor?: unknown) => string;
  recordAudit?: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    request?: Request
  ) => void;
}) {
  const resolveActor = (request?: Request, explicitActor?: unknown): string =>
    d.resolveAuditActor
      ? d.resolveAuditActor(request, explicitActor)
      : typeof explicitActor === 'string' && explicitActor.trim()
        ? explicitActor.trim()
        : 'admin';
  const audit = (
    actor: string,
    action: string,
    resource: string,
    details: string,
    request?: Request
  ): void => {
    d.recordAudit?.(actor, action, resource, details, request);
  };
  return { resolveActor, audit };
}

export function formatZodValidationFailure(zodError: z.ZodError) {
  const issues = zodError.issues.slice(0, 10).map((issue) => ({
    path: issue.path.join('.') || '(root)',
    message: issue.message,
  }));
  const first = issues[0];
  return {
    success: false as const,
    error: first
      ? `Invalid request body: ${first.path} — ${first.message}`
      : 'Invalid request body.',
    issues,
  };
}

/**
 * Express `parseBody`-এর Web-Request সংস্করণ (W6): body একবার পড়ে zod validate,
 * ব্যর্থ হলে পুরোনো শেপ `{success:false, error, issues}` (400) সহ response।
 */
export async function parseZodJsonBody<T extends z.ZodTypeAny>(
  c: ApiContext,
  schema: T
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: globalThis.Response }> {
  const raw = await c.req.json().catch(() => null);
  const result = schema.safeParse(raw ?? {});
  if (!result.success) {
    return {
      ok: false,
      response: globalThis.Response.json(formatZodValidationFailure(result.error), { status: 400 }),
    };
  }
  return { ok: true, data: result.data };
}
