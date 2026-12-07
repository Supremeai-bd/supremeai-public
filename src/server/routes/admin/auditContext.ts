import type { Request } from 'express';

/**
 * Admin audit context — Express-side share (W7)।
 *
 * আগে `customers.ts`-এ ছিল; customers/platform Hono-তে সরে গেছে কিন্তু
 * `providers.ts` / `system.ts` এখনো Express — তাদের জন্য টাইপটি এখানে
 * (type-only, runtime নেই)।
 */
export interface AdminAuditContext {
  resolveAuditActor: (req?: Request, explicitActor?: unknown) => string;
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: Request
  ) => unknown;
}
