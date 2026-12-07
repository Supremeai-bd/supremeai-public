import type { Express, NextFunction, Request, Response } from 'express';
import {
  ADMIN_STEP_UP_HEADER,
  resolveStepUpSecret,
  verifyStepUpToken,
} from '../shared/adminStepUp';
import { routeRateLimit } from './httpGuards';
import { installControlPlaneNodeDeps } from './controlPlaneNodeDeps';

/**
 * বাংলা মন্তব্য (Rule 10 Repo Hygiene):
 * পুরোনো ২,২৮০-লাইনের প্রাইভেট Control Plane ডাটাবেস/টুলস লজিক প্রাইভেট `Supremeai-bd/supremeai`
 * (`infrastructure/edge-gateway/src/routes/controlPlane.ts` ও কোর গেটওয়ে)-তে স্থানান্তরিত হয়েছে।
 *
 * W5 (#582): তিনটি লোকাল হ্যান্ডলার (`step-up/verify`, `topology-action`, `memory/wipe`)
 * এখন একটিমাত্র shared Hono core-তে (`src/api/routes/adminControlPlane.ts`) — Node ও Edge
 * এক সোর্স। এই ফাইলে থাকলো কেবল:
 *   1. Hono mount-এর আগে/পরে যেসব path এখনো Express-এ আছে (federation pass-through)-এর
 *      জন্য যে step-up gate + WAF + ১২০/মিনিট limiter (L566-এর ক্রম অপরিবর্তিত);
 *   2. shared route-র Node holder install (`installControlPlaneNodeDeps`) — auth guard,
 *      durable audit, TOTP verifier ও non-probe federation forwarder এখান থেকেই বসে
 *      (server.ts-এ কোনো নতুন লাইন ছাড়া, budget ৫৯১ অক্ষত)।
 */

export interface ControlPlaneRouterDeps {
  recordAudit: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    req?: Request
  ) => void;
  isIpBlocked: (req: Request) => boolean;
  /** prod: L358-এর গার্ড; না দিলে (হার্নেস) Hono route auth-less থাকে। */
  requireAdminMiddleware?: (req: Request, res: Response, next: NextFunction) => void;
}

export function registerControlPlaneRoutes(app: Express, deps: ControlPlaneRouterDeps): void {
  const { recordAudit, isIpBlocked } = deps;

  // shared Hono route-র Node wiring (late binding; mount L161-এ হয়ে গেছে, ফিল্ড প্রতি
  // request-এ পড়া হয়) — server.ts থেকে ডাক হয় ঠিক আগের জায়গায়।
  installControlPlaneNodeDeps({ guard: deps.requireAdminMiddleware, recordAudit });

  const controlPlaneLimiter = routeRateLimit(120, { scope: 'area' });

  // pass-through paths (ইমপ্লিমেন্ট নেই — federation proxy-তে যায়): আগের মতোই
  // WAF → step-up gate; Hono-তে সরানো তিনটি রাউট এটা দেখে না (নিজের in-route gate আছে)।
  app.use(
    '/api/admin/control-plane',
    controlPlaneLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      if (isIpBlocked(req)) {
        res.status(403).json({ error: 'Request rejected by WAF.' });
        return;
      }
      const rawStepUp = String(
        req.headers[ADMIN_STEP_UP_HEADER.toLowerCase()] || req.body?.stepUpToken || ''
      ).trim();
      if (!rawStepUp) {
        next();
        return;
      }
      const actor = String(req.headers['x-admin-email'] || req.body?.actor || '')
        .trim()
        .toLowerCase();
      const verified = await verifyStepUpToken(rawStepUp, {
        secret: resolveStepUpSecret(process.env),
        expectedActor: actor || undefined,
      });
      if (!verified.valid) {
        if (req.path === '/step-up/verify' || req.method === 'GET' || req.body?.dryRun) {
          next();
          return;
        }
        res.status(403).json({
          error:
            verified.reason === 'expired'
              ? 'Step-up verification expired. Please re-verify with TOTP or Admin Passkey.'
              : 'Invalid step-up verification token.',
          requiresStepUp: true,
          reason: verified.reason,
        });
        return;
      }
      (req as Request & { verifiedStepUp?: boolean }).verifiedStepUp = true;
      next();
    }
  );
}
