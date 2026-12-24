/**
 * Node wiring for the shared admin-agent-rules Hono route (OA-002)।
 *
 * `server.ts` L358-এর Express `requireAdminMiddleware` Hono-mounted
 * `/api/admin/agent-rules/*` দেখে না (mountApiOnExpress সেটার আগেই বসে) — তাই
 * area-guard `authenticate` হিসেবে in-route, আর mutation audit নিজের থেকেই।
 * core origin/token প্রতি request-ে `process.env` থেকে (install-পরবর্তী
 * .env পরিবর্তনও ধরে)। install startServer-এ (তখনই সব ctx ready);
 * app.ts প্রতি request-ে holder-এর ফিল্ড পড়ে।
 */
import type { ApiContext } from '../api/app';
import type { AdminAgentRulesDeps } from '../api/routes/adminAgentRules';
import { resolveAgentRulesCoreLink } from '../api/routes/adminAgentRules';
import { createPlainRequestAudit, plainHeadersRequest } from './plainRequestAudit';
import { adaptExpressGuard } from './workspaceNodeDeps';

/** startServer install করার আগে খালি — প্রতি request-ে পড়া হয় বলে দেরীতেও কাজ করে। */
export const nodeAdminAgentRulesDeps: AdminAgentRulesDeps = {};

export function installAdminAgentRulesNodeDeps(
  expressGuardFactory: Parameters<typeof adaptExpressGuard>[0],
  resolveAuditActor: (req?: never, explicitActor?: unknown) => string,
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: never
  ) => unknown
): void {
  const guard = adaptExpressGuard(expressGuardFactory);
  Object.assign(nodeAdminAgentRulesDeps, {
    authenticate: (c: ApiContext) => guard(c.req.raw),
    resolveCoreLink: () =>
      resolveAgentRulesCoreLink(process.env as Record<string, string | undefined>),
    resolveAuditActor: (request?: Request, explicitActor?: unknown) =>
      resolveAuditActor(plainHeadersRequest(request) as never, explicitActor),
    recordAudit: createPlainRequestAudit(recordAudit),
  });
}
