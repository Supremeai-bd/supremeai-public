/**
 * Node wiring for the shared admin-security + admin-tool-access Hono routes
 * (W6, #582)।
 *
 * L358-এর Express `requireAdminMiddleware`/area-limit Hono-mounted
 * `/api/admin/{security,audit,tool-access/*}` দেখে না (mountApiOnExpress
 * সেটার আগেই বসে) — তাই area-guard `authenticate` হিসেবে in-route, আর
 * mutation-এর নিজস্ব `verifyAdminAuthorization`ও এখান থেকেই। Supabase
 * service-role কল `supabaseRest` থেকে (Node-only file) — route file
 * runtime-neutral থাকে। install startServer-এ (তখনই সব ctx ready);
 * app.ts প্রতি request-ে holder-এর ফিল্ড পড়ে।
 */
import type { ApiContext } from '../api/app';
import type { AdminSecurityDeps } from '../api/routes/adminSecurity';
import type { AdminToolAccessDeps, VerifyAdminResult } from '../api/routes/adminToolAccess';
import { createPlainRequestAudit, plainHeadersRequest } from './plainRequestAudit';
import { isSupabaseAdminConfigured, supabaseRestRequest } from './supabaseRest';
import { adaptExpressGuard } from './workspaceNodeDeps';

/** startServer install করার আগে খালি — প্রতি request-ে পড়া হয় বলে দেরীতেও কাজ করে। */
export const nodeAdminSecurityDeps: AdminSecurityDeps = {};
export const nodeAdminToolAccessDeps: AdminToolAccessDeps = {};

export function installAdminSecurityNodeDeps(ctx: {
  guard: Parameters<typeof adaptExpressGuard>[0];
  blockedIps: AdminSecurityDeps['blockedIps'];
  auditRecords: AdminSecurityDeps['auditRecords'];
  persistPlatformState: () => void;
  resolveAuditActor: (req?: never, explicitActor?: unknown) => string;
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: never
  ) => unknown;
  verifyAdminAuthorization: (req: never) => Promise<VerifyAdminResult>;
}): void {
  const guard = adaptExpressGuard(ctx.guard);
  const shared: AdminToolAccessDeps = {
    authenticate: (c: ApiContext) => guard(c.req.raw),
    verifyAdminAuthorization: (request: Request) =>
      ctx.verifyAdminAuthorization(plainHeadersRequest(request) as never),
    resolveAuditActor: (request?: Request, explicitActor?: unknown) =>
      ctx.resolveAuditActor(plainHeadersRequest(request) as never, explicitActor),
    recordAudit: createPlainRequestAudit(ctx.recordAudit),
    supabase: {
      isConfigured: isSupabaseAdminConfigured,
      rest: supabaseRestRequest,
    },
  };
  Object.assign(nodeAdminToolAccessDeps, shared);
  Object.assign(nodeAdminSecurityDeps, shared, {
    blockedIps: ctx.blockedIps,
    auditRecords: ctx.auditRecords,
    persistPlatformState: ctx.persistPlatformState,
  });
}
