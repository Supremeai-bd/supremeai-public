import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { routeRateLimit } from '../routeRateLimit';
import { getPlanSpec } from '../../config/plans';
import type { PlanTier } from '../../types';

const INVITABLE_ROLES = new Set<'Developer' | 'Reviewer' | 'Viewer'>([
  'Developer',
  'Reviewer',
  'Viewer',
]);
const PATCHABLE_ROLES = new Set<'Owner' | 'Developer' | 'Reviewer' | 'Viewer'>([
  'Owner',
  'Developer',
  'Reviewer',
  'Viewer',
]);

/**
 * User Team Management — `GET/POST/PATCH/DELETE /api/user/team*`
 *
 * WHY THIS FILE EXISTS
 *   Team CRUD (4 handlers + `userTeamStore`/`userTeamOwner`) lived inline
 *   in `server.ts` (~130 lines). Cohesive (single store, seat-limit via
 *   PlanSpec, owner-scoped) and has no other consumer. Moving it keeps the
 *   monolith shrinking.
 *
 * CONTRACT WITH server.ts
 *   - `userTeamStore` + `userTeamOwner` are OWNED here (no other route reads
 *     them; `projects` previously shared the file but not the store).
 *   - `customerDirectory` + `usersDb` are injected read-only for tier/name
 *     resolution; `resolveAuthenticatedEmail` is injected (closure over JWT).
 */

interface CustomerEntry {
  email: string;
  tier?: PlanTier;
  name?: string;
}

interface UsersDbEntry {
  email: string;
  plan?: PlanTier;
  name?: string;
  isAdminEligible?: boolean;
}

export interface TeamContext {
  customerDirectory: readonly CustomerEntry[];
  usersDb: readonly UsersDbEntry[];
  resolveAuthenticatedEmail: (req: Request) => Promise<string | null>;
}

export function registerTeamRoutes(app: Express, ctx: TeamContext): void {
  const userTeamOwner = new Map<string, string>();
  let userTeamStore: Array<{
    id: string;
    name: string;
    email: string;
    avatar: string;
    role: 'Owner' | 'Developer' | 'Reviewer' | 'Viewer';
    joinedDate: string;
    twoFactorEnabled: boolean;
    status: 'active' | 'invited';
  }> = [];

  const teamRateLimit = routeRateLimit(120);

  const resolveTierAndMembers = (rawEmail: string) => {
    const email = rawEmail.trim().toLowerCase();
    const customer = ctx.customerDirectory.find((c) => c.email.toLowerCase() === email);
    const matchedUser = ctx.usersDb.find((u) => u.email.toLowerCase() === email);
    const tier: PlanTier = customer?.tier || matchedUser?.plan || 'Free';
    const maxSeats = getPlanSpec(tier).maxSeats;
    let members = userTeamStore.filter((m) => (userTeamOwner.get(m.id) || '') === email);
    if (members.length === 0) {
      const displayName = matchedUser?.name || customer?.name || email.split('@')[0];
      const ownerId = `member_owner_${email}`;
      userTeamStore.push({
        id: ownerId,
        name: displayName,
        email,
        avatar: displayName.charAt(0).toUpperCase(),
        role: 'Owner',
        joinedDate: new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
        twoFactorEnabled: Boolean(matchedUser?.isAdminEligible),
        status: 'active',
      });
      userTeamOwner.set(ownerId, email);
      members = userTeamStore.filter((m) => (userTeamOwner.get(m.id) || '') === email);
    }
    return { email, tier, maxSeats, members };
  };

  app.get('/api/user/team', teamRateLimit, async (req: Request, res: Response) => {
    const rawEmail = await ctx.resolveAuthenticatedEmail(req);
    if (!rawEmail) {
      res.status(401).json({ error: 'Authentication is required.' });
      return;
    }
    const { members, maxSeats, tier } = resolveTierAndMembers(rawEmail);
    res.json({ members, maxSeats, tier });
  });

  app.post('/api/user/team', teamRateLimit, async (req: Request, res: Response) => {
    const rawEmail = await ctx.resolveAuthenticatedEmail(req);
    if (!rawEmail) {
      res.status(401).json({ error: 'Authentication is required.' });
      return;
    }
    const {
      email: reqEmail,
      tier,
      maxSeats,
      members: orgMembers,
    } = resolveTierAndMembers(rawEmail);
    if (orgMembers.length >= maxSeats) {
      res.status(403).json({ error: `Team seat limit (${maxSeats}) reached for ${tier} tier.` });
      return;
    }

    const email = String(req.body?.email || '')
      .trim()
      .toLowerCase();
    const rawRole = req.body?.role === undefined ? 'Developer' : req.body.role;
    if (
      typeof rawRole !== 'string' ||
      !INVITABLE_ROLES.has(rawRole as 'Developer' | 'Reviewer' | 'Viewer')
    ) {
      res
        .status(400)
        .json({ error: 'Invalid team invite role. Allowed: Developer, Reviewer, Viewer.' });
      return;
    }
    const role = rawRole as 'Developer' | 'Reviewer' | 'Viewer';
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Valid invite email is required.' });
      return;
    }
    if (orgMembers.some((m) => m.email.toLowerCase() === email)) {
      res.status(409).json({ error: 'Member already exists in workspace team.' });
      return;
    }
    const namePart = email.split('@')[0];
    const displayName = namePart.charAt(0).toUpperCase() + namePart.slice(1);
    const member = {
      id: `member_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      name: displayName,
      email,
      avatar: displayName.charAt(0).toUpperCase(),
      role,
      joinedDate: 'Just invited',
      twoFactorEnabled: false,
      status: 'invited' as const,
    };
    userTeamStore.push(member);
    userTeamOwner.set(member.id, reqEmail);
    res.status(201).json({
      success: true,
      member,
      members: userTeamStore.filter((m) => (userTeamOwner.get(m.id) || '') === reqEmail),
      maxSeats,
    });
  });

  app.patch('/api/user/team/:id', teamRateLimit, async (req: Request, res: Response) => {
    const rawOwner = await ctx.resolveAuthenticatedEmail(req);
    if (!rawOwner) {
      res.status(401).json({ error: 'Authentication is required.' });
      return;
    }
    const owner = rawOwner.trim().toLowerCase();
    const member = userTeamStore.find((m) => m.id === req.params.id);
    if (!member || (userTeamOwner.get(member.id) || '') !== owner) {
      res.status(404).json({ error: 'Team member not found' });
      return;
    }
    const role = req.body?.role;
    if (role !== undefined) {
      if (
        typeof role !== 'string' ||
        !PATCHABLE_ROLES.has(role as 'Owner' | 'Developer' | 'Reviewer' | 'Viewer')
      ) {
        res.status(400).json({ error: 'Invalid team role.' });
        return;
      }
      const nextRole = role as 'Owner' | 'Developer' | 'Reviewer' | 'Viewer';
      if (member.role === 'Owner' && nextRole !== 'Owner') {
        const ownerCount = userTeamStore.filter(
          (m) => (userTeamOwner.get(m.id) || '') === owner && m.role === 'Owner'
        ).length;
        if (ownerCount <= 1) {
          res.status(400).json({ error: 'Cannot demote the last workspace owner.' });
          return;
        }
      }
      member.role = nextRole;
    }
    res.json({
      success: true,
      member,
      members: userTeamStore.filter((m) => (userTeamOwner.get(m.id) || '') === owner),
    });
  });

  app.delete('/api/user/team/:id', teamRateLimit, async (req: Request, res: Response) => {
    const rawOwner = await ctx.resolveAuthenticatedEmail(req);
    if (!rawOwner) {
      res.status(401).json({ error: 'Authentication is required.' });
      return;
    }
    const owner = rawOwner.trim().toLowerCase();
    const target = userTeamStore.find((m) => m.id === req.params.id);
    if (!target || (userTeamOwner.get(target.id) || '') !== owner) {
      res.status(404).json({ error: 'Team member not found' });
      return;
    }
    if (target.role === 'Owner') {
      res.status(400).json({ error: 'Cannot remove workspace owner.' });
      return;
    }
    userTeamOwner.delete(target.id);
    userTeamStore = userTeamStore.filter((m) => m.id !== req.params.id);
    res.json({
      success: true,
      members: userTeamStore.filter((m) => (userTeamOwner.get(m.id) || '') === owner),
    });
  });
}
