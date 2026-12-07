/**
 * Node wiring for the W7 admin customers + platform Hono routes
 * (#582)।
 *
 * L358-এর Express area-guard `/api/admin/auth/verify` বাদ দিয়ে সব
 * `/api/admin/*` ঢেকে রাখে — Hono mount সেটার আগে বসে তাই area-limit
 * (`600/মিনিট`) + `requireAdminMiddleware` in-route `authenticate`
 * হিসেবে যায়; verify নিজেও rate-only (auth bypass, Express-এর মতো)।
 * `customerDirectory`/`usersDb`/`runtimeFeatureFlags` reassignment-এর
 * জন্য `Object.defineProperty` getter/setter passthrough — plain
 * `Object.assign` setter হারালে server.ts-এর `let` binding ভেঙে যেত।
 * Supabase creds, audit ও live collectors (`os`/`perf_hooks`) সব এখান
 * থেকে — route file runtime-neutral থাকে। install startServer-এ।
 */
import type { ApiContext } from '../api/app';
import type { AdminCustomersDeps } from '../api/routes/adminCustomers';
import type { AdminPlatformDeps } from '../api/routes/adminPlatform';
import {
  collectLiveServiceHealth,
  getRealGatewayTrafficSummary,
  sampleHostRuntime,
} from './mcpHealthCollector';
import { createPlainRequestAudit, plainHeadersRequest } from './plainRequestAudit';
import {
  isSupabaseAdminConfigured,
  resolveSupabaseAdminCredentials,
  supabaseRestRequest,
} from './supabaseRest';
import { adaptExpressGuard } from './workspaceNodeDeps';

/** startServer install করার আগে খালি — প্রতি request-ে পড়া হয় বলে দেরীতেও কাজ করে। */
export const nodeAdminCustomersDeps = {} as AdminCustomersDeps;
export const nodeAdminPlatformDeps = {} as AdminPlatformDeps;

export type AuditCtx = {
  resolveAuditActor: (req?: never, explicitActor?: unknown) => string;
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: never
  ) => unknown;
};

/** W8 holder-ও এটাই ব্যবহার করে — দুই holder-এ একই shim (jscpd এক সোর্স)। */
export function buildAdminShims(guard: ReturnType<typeof adaptExpressGuard>, ctx: AuditCtx) {
  return {
    authenticate: (c: ApiContext) => guard(c.req.raw),
    resolveAuditActor: (request?: Request, explicitActor?: unknown) =>
      ctx.resolveAuditActor(plainHeadersRequest(request) as never, explicitActor),
    recordAudit: createPlainRequestAudit(ctx.recordAudit),
  };
}

/**
 * DRIFT (নথিভুক্ত): Express `isHttpsRequest` socket.encrypted/req.secure +
 * trusted-proxy peer দেখে ঠিক করত; Hono Web Request-এ socket নেই →
 * x-forwarded-proto (প্রক্সি/Render) বা Request URL protocol দেখা হয়।
 * প্রক্সি-ছাড়া direct-TLS হলে Secure cookie যেতে পারে না (স্থানীয় http
 * ও প্রক্সি https — দুই ক্ষেত্রেই সঠিক)।
 */
function headerBasedIsHttps(request: Request): boolean {
  const xfp = request.headers.get('x-forwarded-proto');
  if (xfp) return xfp.split(',')[0]?.trim() === 'https';
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function installAdminCustomersNodeDeps(
  ctx: {
    guard: Parameters<typeof adaptExpressGuard>[0];
    customerDirectory: AdminCustomersDeps['customerDirectory'];
    usersDb: AdminCustomersDeps['usersDb'];
  } & AuditCtx
): void {
  const guard = adaptExpressGuard(ctx.guard);
  // reassignment semantics — server.ts-এর `let` bindings setter-এ লেখা যায়।
  Object.defineProperty(nodeAdminCustomersDeps, 'customerDirectory', {
    get: () => ctx.customerDirectory,
    set: (value: AdminCustomersDeps['customerDirectory']) => {
      ctx.customerDirectory = value;
    },
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(nodeAdminCustomersDeps, 'usersDb', {
    get: () => ctx.usersDb,
    set: (value: AdminCustomersDeps['usersDb']) => {
      ctx.usersDb = value;
    },
    enumerable: true,
    configurable: true,
  });
  Object.assign(nodeAdminCustomersDeps, buildAdminShims(guard, ctx), {
    supabase: {
      isConfigured: isSupabaseAdminConfigured,
      resolveCreds: resolveSupabaseAdminCredentials,
    },
  });
}

export function installAdminPlatformNodeDeps(
  ctx: {
    guard: Parameters<typeof adaptExpressGuard>[0];
    platformConfig: AdminPlatformDeps['platformConfig'];
    runtimeFeatureFlags: AdminPlatformDeps['runtimeFeatureFlags'];
    customerDirectory: AdminPlatformDeps['customerDirectory'];
    blockedIps: AdminPlatformDeps['blockedIps'];
    auditRecords: AdminPlatformDeps['auditRecords'];
    SUPPORTED_MODELS: AdminPlatformDeps['SUPPORTED_MODELS'];
    activeAdminSessions: AdminPlatformDeps['activeAdminSessions'];
    signLocalSessionToken: AdminPlatformDeps['signLocalSessionToken'];
    persistPlatformState: () => void;
  } & AuditCtx
): void {
  const guard = adaptExpressGuard(ctx.guard);
  // runtimeFeatureFlags reassignment (feature-flags POST) — setter passthrough।
  Object.defineProperty(nodeAdminPlatformDeps, 'runtimeFeatureFlags', {
    get: () => ctx.runtimeFeatureFlags,
    set: (value: AdminPlatformDeps['runtimeFeatureFlags']) => {
      ctx.runtimeFeatureFlags = value;
    },
    enumerable: true,
    configurable: true,
  });
  Object.assign(nodeAdminPlatformDeps, buildAdminShims(guard, ctx), {
    platformConfig: ctx.platformConfig,
    customerDirectory: ctx.customerDirectory,
    blockedIps: ctx.blockedIps,
    auditRecords: ctx.auditRecords,
    SUPPORTED_MODELS: ctx.SUPPORTED_MODELS,
    activeAdminSessions: ctx.activeAdminSessions,
    signLocalSessionToken: ctx.signLocalSessionToken,
    isHttpsRequest: headerBasedIsHttps,
    persistPlatformState: ctx.persistPlatformState,
    supabase: {
      isConfigured: isSupabaseAdminConfigured,
      rest: supabaseRestRequest,
    },
    overview: {
      collectHealth: (live?: boolean) => collectLiveServiceHealth(live ?? false),
      traffic: getRealGatewayTrafficSummary,
      host: sampleHostRuntime,
    },
  });
}
