import type { Express, Request, Response } from 'express';
import { isSupabaseAdminConfigured, resolveSupabaseAdminCredentials } from '../../supabaseRest';
import { getPlanSpec } from '../../../config/plans';
import type { PlanTier } from '../../../types';

/**
 * Admin Customers — Customer Directory CRUD (live Supabase + local snapshot)
 *
 * WHY THIS FILE EXISTS
 *   `server.ts` grew to 11.5k lines with 39 admin route handlers in one
 *   function scope. The customer directory (GET/POST/PATCH/DELETE) is a
 *   cohesive read/write surface that touches only 7 shared names.
 *   Moving it out keeps the monolith shrinking while the split plan
 *   (docs/SERVER_TS_SPLIT_PLAN.md) progresses group by group.
 *
 * CONTRACT WITH server.ts
 *   Only shared mutable state and helpers are passed via `ctx`. The two
 *   Supabase helpers are intentionally owned here — they are used exclusively
 *   by this surface, so duplicating them would be waste, and importing them
 *   from the monolith would recreate the coupling this split removes.
 *   Mutations to `customerDirectory`/`usersDb` that originally used
 *   reassignment (`arr = arr.filter(...)`) are performed via the ctx
 *   getter/setter pair so the original `let` binding in server.ts stays
 *   in sync (Express registration order is unchanged — server.ts calls this
 *   exactly where the inline block used to sit).
 */

type RbacRole = 'admin' | 'super_admin' | 'developer' | 'user';

interface ServerCustomerRecord {
  id: string;
  name: string;
  email: string;
  tier: PlanTier;
  status: 'active' | 'past_due' | 'suspended';
  mrr: number;
  tokensUsed: number;
  tokenLimit: number;
  connectedRepos: number;
  joinedDate: string;
  lastActive: string;
  githubHandle?: string;
  region: string;
  isDeveloperEligible: boolean;
  isAdminEligible?: boolean;
  rbacRole?: RbacRole;
}

interface ServerUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: 'admin' | 'user';
  rbacRole?: RbacRole;
  isAdminEligible: boolean;
  isDeveloperEligible: boolean;
  adminUserId?: string;
  plan: PlanTier;
  createdAt: string;
  avatar?: string;
}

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

export interface AdminCustomersContext extends AdminAuditContext {
  customerDirectory: ServerCustomerRecord[];
  usersDb: ServerUser[];
}

const fetchSupabaseLiveUsers = async (): Promise<ServerCustomerRecord[] | null> => {
  const creds = resolveSupabaseAdminCredentials();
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

export function registerAdminCustomerRoutes(app: Express, ctx: AdminCustomersContext): void {
  // We keep mutable refs via ctx accessors: setters update the original `let`
  // bindings in server.ts, so a reassignment like `filter` stays coherent.
  // To avoid accidental shadowing, never destructure customerDirectory/usersDb
  // as plain values — always read/write through ctx.

  app.get('/api/admin/customers', async (_req: Request, res: Response) => {
    const liveUsers = await fetchSupabaseLiveUsers();
    if (liveUsers !== null) {
      res.json({ customers: liveUsers, provenance: 'live-supabase', configured: true });
      return;
    }
    const hasSupabase = isSupabaseAdminConfigured();
    res.json({
      customers: ctx.customerDirectory,
      provenance: 'local-snapshot',
      configured: hasSupabase,
    });
  });

  app.post('/api/admin/customers', (req: Request, res: Response) => {
    const body: Record<string, unknown> = (req.body as Record<string, unknown>) || {};
    if (!body.name || !body.email) {
      res.status(400).json({ error: 'Customer name and email are required.' });
      return;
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
      connectedRepos: typeof body.connectedRepos === 'number' ? (body.connectedRepos as number) : 0,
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
    ctx.customerDirectory.unshift(newCust);
    ctx.recordAudit(
      ctx.resolveAuditActor(req, body.actor),
      'CUSTOMER_CREATE',
      `Customer: ${newCust.email}`,
      `Created ${newCust.tier} account (${newCust.status})`,
      req
    );
    res.json({ success: true, customer: newCust, customers: ctx.customerDirectory });
  });

  app.patch('/api/admin/customers/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const idx = ctx.customerDirectory.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    const updates: Record<string, unknown> = (req.body as Record<string, unknown>) || {};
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
    if (typeof updates.mrr === 'number' && Number.isFinite(updates.mrr)) patch.mrr = updates.mrr;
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
    if (typeof updates.rbacRole === 'string' && validRbacRoles.has(updates.rbacRole as RbacRole)) {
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

    const previousEmail = ctx.customerDirectory[idx].email.toLowerCase();
    ctx.customerDirectory[idx] = { ...ctx.customerDirectory[idx], ...patch };
    if (
      typeof patch.isDeveloperEligible === 'boolean' ||
      typeof nextAdmin === 'boolean' ||
      typeof patch.rbacRole === 'string'
    ) {
      const targetEmail = previousEmail;
      // Reassignment via setter — keeps server.ts `let usersDb` binding in sync.
      ctx.usersDb = ctx.usersDb.map((u) => {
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
    ctx.recordAudit(
      ctx.resolveAuditActor(req, updates.actor),
      'CUSTOMER_UPDATE',
      `Customer: ${ctx.customerDirectory[idx].email}`,
      `Updated ${Object.keys(patch).join(', ')}`,
      req
    );
    res.json({
      success: true,
      customer: ctx.customerDirectory[idx],
      customers: ctx.customerDirectory,
    });
  });

  app.delete('/api/admin/customers/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const target = ctx.customerDirectory.find((c) => c.id === id);
    if (!target) {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    ctx.customerDirectory = ctx.customerDirectory.filter((c) => c.id !== id);
    ctx.recordAudit(
      ctx.resolveAuditActor(req),
      'CUSTOMER_DELETE',
      `Customer: ${target.email}`,
      'Removed customer record from platform directory',
      req
    );
    res.json({ success: true, customers: ctx.customerDirectory });
  });
}
