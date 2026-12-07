/**
 * Node wiring for the W9 admin system (schema parity + LLM gateway) Hono
 * route (#582)।
 *
 * L358/L366 Express guard দুটোই Hono mount-এর পরে (L164) বসে থাকে →
 * in-route `authenticate` (admin পাথ ৬০০/মিনিট, `/api/schema-parity*`
 * ৬০/মিনিট) এখান থেকেই। Supabase introspection, `supabaseRestRequest` ও
 * Node-only `mcpHealthCollector` traffic — সব এখানেই (route
 * runtime-neutral)। shim-গুলো এক সোর্স — `adminPlatformNodeDeps.buildAdminShims`।
 * install startServer-এ; dbGovernance W10 পর্যন্ত Express-এ থাকে।
 */
import type { AdminSystemDeps } from '../api/routes/adminSystem';
import { AuditCtx, buildAdminShims } from './adminPlatformNodeDeps';
import { getRealGatewayTrafficSummary } from './mcpHealthCollector';
import {
  isSupabaseAdminConfigured,
  resolveSupabaseAdminCredentials,
  supabaseRestRequest,
} from './supabaseRest';
import { adaptExpressGuard } from './workspaceNodeDeps';

/** startServer install করার আগে খালি — প্রতি request-ে পড়া হয় বলে দেরীতেও কাজ করে। */
export const nodeAdminSystemDeps = {} as AdminSystemDeps;

export function installAdminSystemNodeDeps(
  ctx: {
    guard: Parameters<typeof adaptExpressGuard>[0];
  } & AuditCtx
): void {
  const guard = adaptExpressGuard(ctx.guard);
  Object.assign(nodeAdminSystemDeps, buildAdminShims(guard, ctx), {
    isSupabaseAdminConfigured,
    resolveSupabaseAdminCredentials,
    supabaseRestRequest,
    getRealGatewayTrafficSummary,
  });
}
