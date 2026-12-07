import { Hono } from 'hono';
import { getPlanSpec } from '../../config/plans';
import type { PlanTier } from '../../types';
import type { ServerCustomerRecord, ServerUser } from '../../server/userDirectory';
import type { AdminToolAccessDeps } from './adminToolAccess';
import { createAdminDispatchHandler } from './honoRouteKit';

/**
 * Admin Customers — Customer Directory CRUD (live Supabase + local snapshot)
 * (Hono port, W7 #582)।
 *
 * পুরনো Express `routes/admin/customers.ts`-এর হুবহু twin: GET (live merge
 * বা local-snapshot), POST (plan-spec defaults), PATCH (rbac/eligibility
 * sync — `usersDb` reassignment setter-এর মাধ্যমে), DELETE (directory
 * reassignment)। Node/Edge contract: Node-only (Edge `/api/admin/*`
 * relay-first)। Supabase creds, area-guard ও audit সব injected — holder
 * `server/adminPlatformNodeDeps.ts`। `customerDirectory`/`usersDb`
 * getter/setter passthrough (server.ts-এর `let` binding reassignment-এও
 * সঠিক থাকে)।
 */
export interface AdminCustomersDeps extends Omit<AdminToolAccessDeps, 'supabase'> {
  customerDirectory: ServerCustomerRecord[];
  usersDb: ServerUser[];
  /** শুধু creds + health (raw `fetch` লাগে auth.users merge-এ)। */
  supabase?: {
    isConfigured: () => boolean;
    resolveCreds: () => { url: string; key: string } | null;
  };
}

type RbacRole = 'admin' | 'super_admin' | 'developer' | 'user';

const AREA_RATE = { windowMs: 60_000, max: 600 } as const;

const fetchSupabaseLiveUsers = async (
  d: AdminCustomersDeps
): Promise<ServerCustomerRecord[] | null> => {
  const creds = d.supabase?.resolveCreds() ?? null;
  if (!creds) return null;
  const { url, key } = creds;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' };
  try {
    const safeSupabaseProbe = async (
      label: string,
      targetUrl: string
    ): Promise<globalThis.Response | null> => {
      try {
        return await fetch(targetUrl, {
          headers,
          signal: AbortSignal.timeout(6500),
        });
      } catch (err: unknown) {
        console.warn(
          `[admin:customers] Supabase ${label} fetch failed:`,
          err instanceof Error ? err.message : String(err)
        );
        return null;
      }
    };

    const [authRes, custRes] = await Promise.all([
      safeSupabaseProbe('auth.users', `${url}/auth/v1/admin/users?per_page=100`),
      safeSupabaseProbe(
        'public.customers',
        `${url}/rest/v1/customers?select=id,name,email,tier,status,mrr,tokens_used,token_limit,connected_repos,joined_date,last_active,github_handle,region,is_developer_eligible&order=created_at.desc&limit=100`
      ),
    ]);
    if (!authRes?.ok && !custRes?.ok) return null;

    const custRows: Array<Record<string, unknown>> = custRes?.ok
      ? ((await custRes.json().catch(() => [])) as Array<Record<string, unknown>>)
      : [];
    const byEmail = new Map<string, Record<string, unknown>>();
    for (const c of Array.isArray(custRows) ? custRows : []) {
      const em = String(c.email || '')
        .trim()
        .toLowerCase();
      if (em) byEmail.set(em, c);
    }

    const authData: unknown = authRes?.ok ? await authRes.json().catch(() => ({})) : {};
    const users: unknown[] = Array.isArray((authData as { users?: unknown[] })?.users)
      ? (authData as { users: unknown[] }).users
      : [];

    const merged: ServerCustomerRecord[] = [];
    const seenEmails = new Set<string>();

    users.forEach((uRaw, idx) => {
      const u = uRaw as Record<string, unknown>;
      const meta = (u.user_metadata as Record<string, unknown>) || {};
      const appMeta = (u.app_metadata as Record<string, unknown>) || {};
      const email = String(u.email || 'unknown@user').trim();
      const lowerEmail = email.toLowerCase();
      seenEmails.add(lowerEmail);
      const cust = byEmail.get(lowerEmail);
      merged.push({
        id: String(cust?.id || u.id || `u_${idx}`),
        name:
          String(cust?.name || meta.full_name || meta.name || '').trim() ||
          email.split('@')[0] ||
          `User ${idx + 1}`,
        email,
        tier: String(cust?.tier || appMeta.tier || meta.plan || 'Free') as PlanTier,
        status: (u.banned_until
          ? 'suspended'
          : String(cust?.status || 'active')) as ServerCustomerRecord['status'],
        mrr: Number(cust?.mrr ?? 0) || 0,
        tokensUsed: Number(cust?.tokens_used ?? appMeta.tokens_used ?? 0) || 0,
        tokenLimit: Number(cust?.token_limit ?? appMeta.token_limit ?? 0) || 0,
        connectedRepos: Number(cust?.connected_repos ?? meta.connected_repos ?? 0) || 0,
        joinedDate: String(
          cust?.joined_date || (u.created_at ? String(u.created_at).slice(0, 10) : '')
        ),
        lastActive: String(
          cust?.last_active ||
            (u.last_sign_in_at ? new Date(String(u.last_sign_in_at)).toLocaleDateString() : 'Never')
        ),
        githubHandle: cust?.github_handle ? String(cust.github_handle) : undefined,
        region: String(cust?.region || meta.region || 'Global'),
        isDeveloperEligible: Boolean(
          cust?.is_developer_eligible ?? appMeta.is_developer ?? meta.is_developer
        ),
        isAdminEligible: Boolean(appMeta.is_admin || meta.is_admin),
      } as ServerCustomerRecord);
    });

    for (const c of Array.isArray(custRows) ? custRows : []) {
      const email = String(c.email || '').trim();
      if (!email || seenEmails.has(email.toLowerCase())) continue;
      merged.push({
        id: String(c.id || ''),
        name: String(c.name || email.split('@')[0]),
        email,
        tier: String(c.tier || 'Free') as PlanTier,
        status: String(c.status || 'active') as ServerCustomerRecord['status'],
        mrr: Number(c.mrr ?? 0) || 0,
        tokensUsed: Number(c.tokens_used ?? 0) || 0,
        tokenLimit: Number(c.token_limit ?? 0) || 0,
        connectedRepos: Number(c.connected_repos ?? 0) || 0,
        joinedDate: String(c.joined_date || ''),
        lastActive: String(c.last_active || 'Never'),
        githubHandle: c.github_handle ? String(c.github_handle) : undefined,
        region: String(c.region || 'Global'),
        isDeveloperEligible: Boolean(c.is_developer_eligible),
        isAdminEligible: false,
      } as ServerCustomerRecord);
    }

    return merged;
  } catch {
    return null;
  }
};

export function createAdminCustomersRoutes(
  deps: AdminCustomersDeps | (() => AdminCustomersDeps)
): Hono {
  const app = new Hono();

  const handle = createAdminDispatchHandler<AdminCustomersDeps>({
    deps,
    defaultRateLimit: AREA_RATE,
    run: async (c, d, { resolveActor, audit, path, method }) => {
      // GET /api/admin/customers — live Supabase merge বা local snapshot।
      if (path === '/api/admin/customers' && method === 'GET') {
        const liveUsers = await fetchSupabaseLiveUsers(d);
        if (liveUsers !== null) {
          return c.json({ customers: liveUsers, provenance: 'live-supabase', configured: true });
        }
        const hasSupabase = d.supabase?.isConfigured() ?? false;
        return c.json({
          customers: d.customerDirectory,
          provenance: 'local-snapshot',
          configured: hasSupabase,
        });
      }

      // POST /api/admin/customers — create (plan-spec defaults) + audit।
      if (path === '/api/admin/customers' && method === 'POST') {
        const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const body: Record<string, unknown> = raw || {};
        if (!body.name || !body.email) {
          return c.json({ error: 'Customer name and email are required.' }, 400);
        }
        const tier: PlanTier =
          body.tier === 'Enterprise' || body.tier === 'Free' ? (body.tier as PlanTier) : 'Pro';
        const planSpec = getPlanSpec(tier);
        const newCust: ServerCustomerRecord = {
          id: `cust_${String(Date.now()).slice(-4)}`,
          name: String(body.name).trim(),
          email: String(body.email).trim().toLowerCase(),
          tier,
          status:
            body.status === 'suspended' || body.status === 'past_due'
              ? (body.status as ServerCustomerRecord['status'])
              : 'active',
          mrr: typeof body.mrr === 'number' ? (body.mrr as number) : planSpec.monthlyPriceUsd,
          tokensUsed: typeof body.tokensUsed === 'number' ? (body.tokensUsed as number) : 0,
          tokenLimit:
            typeof body.tokenLimit === 'number'
              ? (body.tokenLimit as number)
              : planSpec.monthlyTokensLimit,
          connectedRepos:
            typeof body.connectedRepos === 'number' ? (body.connectedRepos as number) : 0,
          joinedDate: new Date().toISOString().slice(0, 10),
          lastActive: 'Just now',
          githubHandle: body.githubHandle as string | undefined,
          region: (body.region as string) || 'Global',
          isDeveloperEligible: Boolean(body.isDeveloperEligible || body.isAdminEligible),
          isAdminEligible: Boolean(
            body.isAdminEligible || body.rbacRole === 'admin' || body.rbacRole === 'super_admin'
          ),
          rbacRole:
            (body.rbacRole as RbacRole) ||
            (body.isAdminEligible ? 'admin' : body.isDeveloperEligible ? 'developer' : 'user'),
        };
        d.customerDirectory.unshift(newCust);
        audit(
          resolveActor(c.req.raw, body.actor),
          'CUSTOMER_CREATE',
          `Customer: ${newCust.email}`,
          `Created ${newCust.tier} account (${newCust.status})`,
          c.req.raw
        );
        return c.json({ success: true, customer: newCust, customers: d.customerDirectory });
      }

      // PATCH /api/admin/customers/:id — partial update + rbac sync (setter)।
      if (path.startsWith('/api/admin/customers/') && method === 'PATCH') {
        const id = String(c.req.param('id') ?? '');
        const idx = d.customerDirectory.findIndex((x) => x.id === id);
        if (idx === -1) {
          return c.json({ error: 'Customer not found' }, 404);
        }
        const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const updates: Record<string, unknown> = raw || {};
        const validRbacRoles = new Set<RbacRole>(['admin', 'super_admin', 'developer', 'user']);
        const patch: Partial<ServerCustomerRecord> = {};
        if (typeof updates.name === 'string') patch.name = updates.name.trim();
        if (typeof updates.email === 'string') patch.email = updates.email.trim().toLowerCase();
        if (updates.tier === 'Free' || updates.tier === 'Pro' || updates.tier === 'Enterprise') {
          patch.tier = updates.tier;
        }
        if (
          updates.status === 'active' ||
          updates.status === 'past_due' ||
          updates.status === 'suspended'
        ) {
          patch.status = updates.status;
        }
        if (typeof updates.mrr === 'number' && Number.isFinite(updates.mrr))
          patch.mrr = updates.mrr;
        if (typeof updates.tokensUsed === 'number' && Number.isFinite(updates.tokensUsed)) {
          patch.tokensUsed = updates.tokensUsed;
        }
        if (typeof updates.tokenLimit === 'number' && Number.isFinite(updates.tokenLimit)) {
          patch.tokenLimit = updates.tokenLimit;
        }
        if (typeof updates.connectedRepos === 'number' && Number.isFinite(updates.connectedRepos)) {
          patch.connectedRepos = updates.connectedRepos;
        }
        if (typeof updates.joinedDate === 'string') patch.joinedDate = updates.joinedDate;
        if (typeof updates.lastActive === 'string') patch.lastActive = updates.lastActive;
        if (typeof updates.githubHandle === 'string' || updates.githubHandle === undefined) {
          if ('githubHandle' in updates) patch.githubHandle = updates.githubHandle;
        }
        if (typeof updates.region === 'string') patch.region = updates.region;
        if (typeof updates.isDeveloperEligible === 'boolean') {
          patch.isDeveloperEligible = updates.isDeveloperEligible;
        }
        if (typeof updates.isAdminEligible === 'boolean') {
          patch.isAdminEligible = updates.isAdminEligible;
        }
        if (
          typeof updates.rbacRole === 'string' &&
          validRbacRoles.has(updates.rbacRole as RbacRole)
        ) {
          patch.rbacRole = updates.rbacRole as RbacRole;
        }

        const nextAdmin =
          typeof patch.isAdminEligible === 'boolean'
            ? patch.isAdminEligible
            : patch.rbacRole === 'admin' || patch.rbacRole === 'super_admin'
              ? true
              : patch.rbacRole === 'user' || patch.rbacRole === 'developer'
                ? false
                : undefined;

        if (typeof nextAdmin === 'boolean') {
          patch.isAdminEligible = nextAdmin;
          if (nextAdmin) {
            patch.isDeveloperEligible = true;
          }
        }

        const previousEmail = d.customerDirectory[idx]!.email.toLowerCase();
        d.customerDirectory[idx] = { ...d.customerDirectory[idx]!, ...patch };
        if (
          typeof patch.isDeveloperEligible === 'boolean' ||
          typeof nextAdmin === 'boolean' ||
          typeof patch.rbacRole === 'string'
        ) {
          const targetEmail = previousEmail;
          // Reassignment via setter — server.ts-এর `let usersDb` binding সঠিক থাকে।
          d.usersDb = d.usersDb.map((u) => {
            if (u.email.toLowerCase() !== targetEmail) return u;
            const nextDev =
              typeof patch.isDeveloperEligible === 'boolean'
                ? patch.isDeveloperEligible
                : u.isDeveloperEligible;
            return {
              ...u,
              ...(typeof patch.isDeveloperEligible === 'boolean'
                ? { isDeveloperEligible: patch.isDeveloperEligible }
                : {}),
              ...(typeof nextAdmin === 'boolean'
                ? {
                    isAdminEligible: nextAdmin,
                    role: nextAdmin ? 'admin' : 'user',
                    rbacRole: nextAdmin ? 'admin' : nextDev ? 'developer' : 'user',
                    isDeveloperEligible: nextAdmin || nextDev,
                  }
                : {}),
              ...(typeof patch.rbacRole === 'string' ? { rbacRole: patch.rbacRole } : {}),
            };
          });
        }
        audit(
          resolveActor(c.req.raw, updates.actor),
          'CUSTOMER_UPDATE',
          `Customer: ${d.customerDirectory[idx]!.email}`,
          `Updated ${Object.keys(patch).join(', ')}`,
          c.req.raw
        );
        return c.json({
          success: true,
          customer: d.customerDirectory[idx],
          customers: d.customerDirectory,
        });
      }

      // DELETE /api/admin/customers/:id — directory reassignment (setter)।
      if (path.startsWith('/api/admin/customers/') && method === 'DELETE') {
        const id = String(c.req.param('id') ?? '');
        const target = d.customerDirectory.find((x) => x.id === id);
        if (!target) {
          return c.json({ error: 'Customer not found' }, 404);
        }
        d.customerDirectory = d.customerDirectory.filter((x) => x.id !== id);
        audit(
          resolveActor(c.req.raw),
          'CUSTOMER_DELETE',
          `Customer: ${target.email}`,
          'Removed customer record from platform directory',
          c.req.raw
        );
        return c.json({ success: true, customers: d.customerDirectory });
      }

      return c.json({ success: false, error: 'Not found.' }, 404);
    },
  });

  app.on('GET', '/api/admin/customers', handle);
  app.on('POST', '/api/admin/customers', handle);
  app.on('PATCH', '/api/admin/customers/:id', handle);
  app.on('DELETE', '/api/admin/customers/:id', handle);
  return app;
}
