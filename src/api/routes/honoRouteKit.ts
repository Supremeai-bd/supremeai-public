/**
 * Hono admin route-এর ছোট্ট shared kit (W5) — যাতে প্রতিটি route file-এ একই
 * JSON/respond/guard sequence আবার না লেখা হয় (jscpd clone নয়, এক সোর্স)।
 */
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
    rateLimit: { windowMs: number; max: number };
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
    rateLimit?: { windowMs: number; max: number };
    authenticate?: (c: ApiContext) => Promise<globalThis.Response | null>;
  },
>(opts: {
  deps: Deps | (() => Deps);
  defaultRateLimit: { windowMs: number; max: number };
  run: (c: ApiContext, d: Deps) => Promise<globalThis.Response>;
}): (c: ApiContext) => Promise<globalThis.Response> {
  const resolve = (): Deps => (typeof opts.deps === 'function' ? opts.deps() : opts.deps);
  return async (c) => {
    const d = resolve();
    return runGuardedRoute(
      c,
      { rateLimit: d.rateLimit ?? opts.defaultRateLimit, authenticate: d.authenticate },
      () => opts.run(c, d)
    );
  };
}
