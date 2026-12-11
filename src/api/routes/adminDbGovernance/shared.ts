import { Hono } from 'hono';
import { createAdminDispatchHandler, type DispatchDeps } from '../honoRouteKit';

const AREA_RATE = { windowMs: 60_000, max: 600 } as const;

export interface AdminDbGovernanceDeps extends DispatchDeps {
  /** injected — পুরনো route সরাসরি supabaseRest import করত। */
  supabaseRestRequest: (
    pathAndQuery: string,
    method: string,
    body?: unknown,
    prefer?: string
  ) => Promise<unknown>;
}

const SAFE_ID_RE = /^[A-Za-z0-9._:@-]{1,128}$/;

export function isSafeId(val: unknown): val is string {
  return typeof val === 'string' && SAFE_ID_RE.test(val.trim());
}

export function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function sanitizeStringArray(val: unknown, maxItems = 50, maxLen = 120): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => String(item || '').trim())
    .filter((s) => s.length > 0 && s.length <= maxLen)
    .slice(0, maxItems);
}

export function numericIdOr400(
  raw: string | undefined,
  label: string
): number | globalThis.Response {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    return globalThis.Response.json(
      { success: false, error: `Valid numeric ${label} is required.` },
      { status: 400 }
    );
  }
  return id;
}

export function safeIdOr400(raw: string | undefined, label: string): string | globalThis.Response {
  const val = String(raw || '').trim();
  if (!isSafeId(val)) {
    return globalThis.Response.json(
      { success: false, error: `Valid ${label} is required.` },
      { status: 400 }
    );
  }
  return val;
}

type AdminRun = Parameters<typeof createAdminDispatchHandler<AdminDbGovernanceDeps>>[0]['run'];
type Dispatch = Parameters<AdminRun>[2] & {
  body: Record<string, unknown> | null;
  actorOf: () => string;
};

// বাংলা মন্তব্য: আগের একক rate/auth/deps/body/audit gate; resource router-এ নতুন auth lane নয়।
export function createGovernanceRouter(opts: {
  deps: AdminDbGovernanceDeps | (() => AdminDbGovernanceDeps);
  routes: ReadonlyArray<readonly [string, string]>;
  run: (
    c: Parameters<AdminRun>[0],
    d: AdminDbGovernanceDeps,
    dispatch: Dispatch
  ) => Promise<Response | null>;
}): Hono {
  const handler = createAdminDispatchHandler<AdminDbGovernanceDeps>({
    deps: opts.deps,
    defaultRateLimit: AREA_RATE,
    run: async (c, d, dispatch) => {
      const body =
        dispatch.method === 'GET'
          ? null
          : ((await c.req.json().catch(() => null)) as Record<string, unknown> | null);
      const actorOf = () => dispatch.resolveActor(c.req.raw, body?.actor);
      return (
        (await opts.run(c, d, { ...dispatch, body, actorOf })) ??
        Response.json({ success: false, error: 'Not found.' }, { status: 404 })
      );
    },
  });
  const app = new Hono();
  for (const [method, path] of opts.routes) app.on(method, path, handler);
  return app;
}
