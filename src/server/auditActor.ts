import type { Request } from 'express';
import { parseCookieHeader } from '../shared/serverSecurity';
import type { ServerUser } from './userDirectory';

/**
 * Audit actor resolution — `server.ts`-এর ছোট ক্লোজার থেকে extract করা,
 * যাতে priority নিয়ম unit-test করা যায় (P1 #588 #6)।
 *
 * বাংলা মন্তব্য: আগে explicitActor (request body-র `actor`) সবার আগে ছিল —
 * যেকোনো ক্লায়েন্ট spoof করে audit-এ নিজের নাম বসাতে পারত। এখন প্রাধিকার:
 * Bearer সেশন → admin cookie সেশন → explicitActor → 'system-operator'।
 */
export interface AuditActorDeps {
  verifySessionToken: (token: string) => { email: string } | null;
  activeAuthSessions: Map<string, string>;
  activeAdminSessions: Map<string, number>;
  getUsersDb: () => ServerUser[];
  /** admin cookie-র নাম (default: `supremeai_admin_session`)। */
  adminCookieName?: string;
}

export function createResolveAuditActor(
  deps: AuditActorDeps
): (req?: Request, explicitActor?: unknown) => string {
  const adminCookieName = deps.adminCookieName ?? 'supremeai_admin_session';
  return (req?: Request, explicitActor?: unknown): string => {
    const authHeader = String(req?.headers?.authorization || '').trim();
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const cookies = parseCookieHeader(req?.headers?.cookie);
    const cookieSession = cookies[adminCookieName] || '';
    const candidates = [bearer, cookieSession].filter(Boolean);

    for (const candidate of candidates) {
      const sessionUserId = deps.activeAuthSessions.get(candidate);
      const matchedUser = sessionUserId
        ? deps.getUsersDb().find((u) => u.id === sessionUserId)
        : undefined;
      if (matchedUser?.email) return matchedUser.email;
      const verifiedPayload = deps.verifySessionToken(candidate);
      if (verifiedPayload?.email) return verifiedPayload.email;
    }

    if (typeof explicitActor === 'string' && explicitActor.trim()) return explicitActor.trim();
    return 'system-operator';
  };
}
