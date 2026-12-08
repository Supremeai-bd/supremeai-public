/**
 * Node wiring for the W10 admin DB governance Hono route (#582)।
 *
 * L358 Express guard Hono path দেখে না → in-route `authenticate`
 * (৬০০/মিনিট area) এখান থেকেই। `supabaseRestRequest` injected (route
 * runtime-neutral); shim-গুলো এক সোর্স —
 * `adminPlatformNodeDeps.buildAdminShims`। install startServer-এ —
 * এটাই admin group-এর শেষ Express route (W7→W10 সমাপ্ত)।
 */
import type { AdminDbGovernanceDeps } from '../api/routes/adminDbGovernance';
import { AuditCtx, buildAdminShims } from './adminPlatformNodeDeps';
import { supabaseRestRequest } from './supabaseRest';
import { adaptExpressGuard } from './workspaceNodeDeps';

/** startServer install করার আগে খালি — প্রতি request-ে পড়া হয় বলে দেরীতেও কাজ করে। */
export const nodeAdminDbGovernanceDeps = {} as AdminDbGovernanceDeps;

export function installAdminDbGovernanceNodeDeps(
  ctx: {
    guard: Parameters<typeof adaptExpressGuard>[0];
  } & AuditCtx
): void {
  const guard = adaptExpressGuard(ctx.guard);
  Object.assign(nodeAdminDbGovernanceDeps, buildAdminShims(guard, ctx), {
    supabaseRestRequest,
  });
}
