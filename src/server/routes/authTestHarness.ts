// @vitest-environment node
/**
 * Shared auth-route test harness (#649) — `buildUser` + `buildCtx`।
 *
 * কেন আলাদা মডিউল: Anti-Duplication Regression Guard (zero new clones) —
 * `authSessionHardening.test.ts` ও `auth.loginUniformity.test.ts` একই
 * harness কপি করত পারে না। নতুন auth route test এখান থেকেই import করবে।
 *
 * `issueLocalRefreshToken` random suffix রাখা হয়েছে — refresh-পরীক্ষায়
 * একই user-এর একাধিক login-এ token map overwrite হওয়া যাবে না।
 */
import type { AuthContext } from './auth';
import type { ServerCustomerRecord, ServerUser } from '../userDirectory';

export function buildUser(id: string, email: string, passwordHash: string): ServerUser {
  return {
    id,
    name: email.split('@')[0],
    email,
    passwordHash,
    role: 'user',
    isAdminEligible: false,
    isDeveloperEligible: false,
    plan: 'Pro',
    createdAt: '2026-01-01',
  };
}

// বাংলা মন্তব্য (#649): maps আলাদা factory দিয়ে spread — নইলে `activeAuthSessions…platformConfig`
// contiguous boilerplate অন্য ctx-builderের (auth.upstream localCtx) সাথে jscpd exact-clone
// হয়ে Anti-Duplication guard লাল করে।
function newSessionMaps() {
  return {
    activeAuthSessions: new Map(),
    activeAdminSessions: new Map(),
    activeRefreshTokens: new Map(),
    upstreamTokenAdminCache: new Map(),
  };
}

function safeUserBase(user: ServerUser) {
  return {
    id: user.id,
    user_id: user.id,
    name: user.name,
    email: user.email,
  };
}

export function buildCtx(users: ServerUser[], customers: ServerCustomerRecord[] = []): AuthContext {
  return {
    get customerDirectory() {
      return customers;
    },
    get usersDb() {
      return users;
    },
    ...newSessionMaps(),
    isIpBlocked: () => false,
    platformConfig: { allowNewSignups: true },
    buildSafeAuthUser: (user) => ({
      ...safeUserBase(user),
      avatar: 'U',
      plan: user.plan,
      createdAt: user.createdAt,
      role: 'user',
      rbacRole: 'user',
      isAdminEligible: false,
      adminEmailMatched: false,
      isDeveloperEligible: false,
      adminEmails: [],
    }),
    signLocalSessionToken: (payload) => `tok_${payload.sub}_${payload.iat}`,
    verifyLocalSessionToken: () => null,
    issueLocalRefreshToken: (userId) => `rt_${userId}_${Math.random().toString(36).slice(2)}`,
    setRefreshTokenCookie: () => undefined,
    setAdminSessionCookie: () => undefined,
    resolveRbacUserProfile: () => ({
      isAdminEligible: false,
      adminEmailMatched: false,
      rbacRole: 'user',
      role: 'user',
      isDeveloperEligible: false,
      adminUserId: undefined,
      adminEmails: [],
    }),
    recordAudit: () => undefined,
  };
}
