/**
 * Node wiring for the shared admin-incidents Hono route (W5, #582)।
 *
 * `requireAdminMiddleware` / `resolveAuditActor` / `recordAudit` তিনটোই server.ts-এর
 * startServer closure-এ তৈরি হয় (mount-এর পরে) — তাই এখানে install করা হয়
 * (workspaceNodeDeps-এর holder pattern)। app.ts প্রতি request-এ holder-এর ফিল্ড
 * পড়ে, তাই install আগে route mount হলেও কোনো সমস্যা হয় না।
 *
 * বাংলা মন্তব্য: L358-এর Express guard Hono-mounted `/api/admin/incidents` দেখে না
 * (mountApiOnExpress সেটার আগেই বসে) — তাই auth অবশ্যই এই in-route adapter-এ।
 */
import type { ApiContext } from '../api/app';
import type { AdminIncidentsDeps } from '../api/routes/adminIncidents';
import { adaptExpressGuard } from './workspaceNodeDeps';

/** startServer install করার আগে খালি থাকে — প্রতি request-ে পড়া হয় বলে দেরীতেও কাজ করে। */
export const nodeAdminIncidentsDeps: AdminIncidentsDeps = {};

export function installAdminIncidentsNodeDeps(ctx: {
  guard: Parameters<typeof adaptExpressGuard>[0];
  resolveAuditActor: (req?: never, explicitActor?: unknown) => string;
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: never
  ) => unknown;
}): void {
  const guard = adaptExpressGuard(ctx.guard);
  Object.assign(nodeAdminIncidentsDeps, {
    authenticate: (c: ApiContext) => guard(c.req.raw),
    resolveActor: (c: ApiContext) =>
      // resolveAuditActor শুধু headers.authorization/cookie পড়ে — plain Request-এর
      // Headers instance নয়, তাই Express-style plain object দিই।
      ctx.resolveAuditActor(
        {
          headers: {
            authorization: c.req.header('authorization') || '',
            cookie: c.req.header('cookie') || '',
          },
        } as never,
        undefined
      ),
    recordAudit: (
      actor: string,
      action: string,
      resource: string,
      details: string,
      request?: Request
    ) => {
      // plain Request-এ `.ip` নেই → forwarded header থেকে IP; getClientIp এটাই পড়ে।
      const ip = String(
        (request && request.headers.get('x-forwarded-for')) ||
          (request && request.headers.get('x-real-ip')) ||
          ''
      )
        .split(',')[0]
        .trim();
      return ctx.recordAudit(actor, action, resource, details, { ip } as never);
    },
  });
}
