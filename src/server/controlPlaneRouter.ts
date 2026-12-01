import crypto from 'crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import { DEFAULT_BACKEND_ORIGIN, DEFAULT_MCP_TOWER_ORIGIN } from '../config/platformEndpoints';
import {
  ADMIN_STEP_UP_HEADER,
  mintStepUpToken,
  resolveStepUpSecret,
  verifyStepUpToken,
} from '../shared/adminStepUp';
import { isPrivateOrReservedIpLiteral } from '../shared/ipClassifier';
import { getTopologyActionDef, isValidTopologyAction } from '../shared/topologyActions';
import { routeRateLimit } from './httpGuards';
import { isSupabaseAdminConfigured, supabaseRestRequest } from './supabaseRest';
import { verifyTotpToken } from './totp';

/**
 * বাংলা মন্তব্য (Rule 10 Repo Hygiene):
 * পুরোনো ২,২৮০-লাইনের প্রাইভেট Control Plane ডাটাবেস/টুলস লজিক প্রাইভেট `Supremeai-bd/supremeai`
 * (`infrastructure/edge-gateway/src/routes/controlPlane.ts` ও কোর গেটওয়ে)-তে স্থানান্তরিত হয়েছে।
 * এই থিন রাউটারটি কেবল লোকাল Step-Up 2FA/Passkey গেট ও SSRF-নিরাপদ হেলথ প্রোব যাচাই করে এবং বাকি সব
 * `/api/admin/control-plane/*` রিকোয়েস্ট `registerFederationProxy`-এর মাধ্যমে প্রাইভেট গেটওয়েতে রিলে করে।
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
}

const MCP_TOWER_ORIGIN =
  process.env.SUPREMEAI_MCP_TOWER_ORIGIN?.trim() || DEFAULT_MCP_TOWER_ORIGIN;
const BACKEND_GATEWAY_URL =
  process.env.SUPREMEAI_BACKEND_URL?.trim() || DEFAULT_BACKEND_ORIGIN;

function timingSafeCompareText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isSafeProbeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      isPrivateOrReservedIpLiteral(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function probeWithTimeout(url: string, timeoutMs = 5000): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { method: 'GET', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function registerControlPlaneRoutes(app: Express, deps: ControlPlaneRouterDeps): void {
  const { recordAudit, isIpBlocked } = deps;
  const controlPlaneLimiter = routeRateLimit(120, { scope: 'area' });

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

  app.post(
    '/api/admin/control-plane/step-up/verify',
    controlPlaneLimiter,
    async (req: Request, res: Response) => {
      const method =
        req.body?.method === 'totp' ? 'totp' : req.body?.method === 'passkey' ? 'passkey' : null;
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
      const actor = String(req.headers['x-admin-email'] || req.body?.actor || 'admin')
        .trim()
        .toLowerCase();

      if (!method || !code) {
        res
          .status(400)
          .json({ error: 'Verification method (totp or passkey) and code are required.' });
        return;
      }

      if (method === 'totp') {
        const totpSecret = (
          process.env.ADMIN_TOTP_SECRET ||
          process.env.SUPREMEAI_ADMIN_TOTP_SECRET ||
          ''
        ).trim();
        if (!totpSecret) {
          res.status(400).json({
            error:
              'Admin TOTP secret is not configured on this runtime. Use Passkey verification or configure ADMIN_TOTP_SECRET.',
          });
          return;
        }
        const verified = verifyTotpToken(totpSecret, code);
        if (!verified.valid) {
          recordAudit(
            actor,
            'ADMIN_STEP_UP_FAILED',
            'Control Plane',
            `TOTP failed (${verified.reason})`,
            req
          );
          res.status(403).json({ error: 'Invalid 6-digit TOTP verification code.' });
          return;
        }
      } else {
        const configuredPasskeys = [
          process.env.ADMIN_PASSKEY,
          process.env.ADMIN_KEY,
          process.env.SUPREMEAI_ADMIN_KEY,
          process.env.SUPERADMIN_KEY,
          process.env.MCP_ADMIN_KEY,
        ]
          .filter(Boolean)
          .map((k) => String(k).trim())
          .filter(Boolean);

        if (configuredPasskeys.length === 0) {
          res.status(503).json({ error: 'No admin passkey is configured on this runtime.' });
          return;
        }
        const matched = configuredPasskeys.some((candidate) =>
          timingSafeCompareText(code, candidate)
        );
        if (!matched) {
          recordAudit(actor, 'ADMIN_STEP_UP_FAILED', 'Control Plane', 'Passkey mismatch', req);
          res.status(403).json({ error: 'Invalid admin passkey.' });
          return;
        }
      }

      const signingSecret = resolveStepUpSecret(process.env);
      if (!signingSecret) {
        res.status(503).json({
          error: 'Step-up signing secret is not configured on this runtime.',
        });
        return;
      }

      const session = await mintStepUpToken({
        actor,
        method,
        secret: signingSecret,
      });
      recordAudit(actor, 'ADMIN_STEP_UP_VERIFIED', 'Control Plane', `Verified via ${method}`, req);
      res.json({ success: true, session });
    }
  );

  app.post(
    '/api/admin/control-plane/topology-action',
    controlPlaneLimiter,
    async (req: Request, res: Response, next: NextFunction) => {
      const nodeId = typeof req.body?.nodeId === 'string' ? req.body.nodeId.trim() : '';
      const actionId = req.body?.actionId;
      const reason =
        typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 400) : '';
      const actor = String(req.headers['x-admin-email'] || req.body?.actor || 'admin')
        .trim()
        .toLowerCase();

      if (!/^[a-zA-Z0-9._-]{1,64}$/.test(nodeId)) {
        res.status(400).json({ error: 'Valid nodeId is required.' });
        return;
      }
      if (!isValidTopologyAction(actionId)) {
        res.status(400).json({ error: 'Unsupported topology actionId.' });
        return;
      }

      const def = getTopologyActionDef(actionId);
      if (def.requiresReason && reason.length < 4) {
        res.status(400).json({
          error: 'Operator reason (at least 4 characters) is required for this action.',
        });
        return;
      }

      if (def.requiresStepUp && !(req as Request & { verifiedStepUp?: boolean }).verifiedStepUp) {
        res.status(403).json({
          error: 'Step-up verification is required for medium and high risk actions.',
          requiresStepUp: true,
        });
        return;
      }

      if (def.id !== 'probe') {
        next();
        return;
      }

      // বাংলা মন্তব্য: SSRF প্রতিরোধে ক্লায়েন্টের পাঠানো targetUrl সম্পূর্ণ উপেক্ষা করে ক্যানোনিকাল নোড প্রোব করা হয়
      const probeTargetByNode: Record<string, string> = {
        'tower-mcp': `${MCP_TOWER_ORIGIN}/health`,
        'eco-mcp': `${MCP_TOWER_ORIGIN}/health`,
        'render-mcp': `${MCP_TOWER_ORIGIN}/health`,
        'svc-api': `${BACKEND_GATEWAY_URL}/health`,
        'eco-gateway': `${BACKEND_GATEWAY_URL}/health`,
        'render-api': `${BACKEND_GATEWAY_URL}/health`,
        'svc-primary': `${BACKEND_GATEWAY_URL}/health`,
        'eco-core': `${BACKEND_GATEWAY_URL}/health`,
        'render-core': `${BACKEND_GATEWAY_URL}/health`,
      };
      const rawTarget = probeTargetByNode[nodeId] || `${BACKEND_GATEWAY_URL}/health`;
      if (!isSafeProbeUrl(rawTarget)) {
        res.status(400).json({ error: 'Target probe URL is not allowed.' });
        return;
      }

      const started = Date.now();
      try {
        const probeRes = await probeWithTimeout(rawTarget, 5000);
        const latencyMs = Date.now() - started;
        const probeStatus: 'healthy' | 'degraded' | 'offline' = probeRes.ok
          ? latencyMs > 2500
            ? 'degraded'
            : 'healthy'
          : probeRes.status >= 500
            ? 'offline'
            : 'degraded';
        const message = `Live probe returned HTTP ${probeRes.status} in ${latencyMs}ms.`;
        recordAudit(actor, 'TOPOLOGY_PROBE', nodeId, message, req);
        res.json({
          success: true,
          outcome: 'executed',
          mode: 'execute',
          nodeId,
          actionId: def.id,
          message,
          latencyMs,
          httpStatus: probeRes.status,
          probeStatus,
        });
      } catch (err: unknown) {
        const latencyMs = Date.now() - started;
        const detail = err instanceof Error ? err.message : 'Probe failed';
        res.json({
          success: true,
          outcome: 'executed',
          mode: 'execute',
          nodeId,
          actionId: def.id,
          message: `Probe unreachable (${detail})`,
          latencyMs,
          httpStatus: 0,
          probeStatus: 'offline',
        });
      }
    }
  );

  app.post(
    '/api/admin/control-plane/memory/wipe',
    controlPlaneLimiter,
    async (req: Request, res: Response) => {
      const requestedDryRun = Boolean(req.body?.dryRun);
      const idempotencyKey =
        typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '';
      if (!requestedDryRun && idempotencyKey.length < 8) {
        res.status(400).json({
          error: 'Live mutations require an idempotencyKey (min 8 chars).',
        });
        return;
      }
      if (!requestedDryRun && !(req as Request & { verifiedStepUp?: boolean }).verifiedStepUp) {
        res.status(412).json({
          error:
            'Safety Mode (dry-run-hitl): GDPR Quarantine Wipe requires verified Step-Up authentication.',
          requiresStepUp: true,
          safetyMode: 'dry-run-hitl',
        });
        return;
      }
      if (requestedDryRun) {
        res.json({
          success: true,
          dryRun: true,
          message: 'Dry-Run: Quarantined memory purge validated.',
        });
        return;
      }
      if (isSupabaseAdminConfigured()) {
        await supabaseRestRequest(
          'memories?status=eq.quarantined',
          'DELETE',
          undefined,
          'return=minimal'
        ).catch(() => null);
      }
      const actor = String(req.headers['x-admin-email'] || req.body?.actor || 'admin').trim();
      recordAudit(actor, 'MEMORY_GDPR_WIPE', 'memory-sidecar', 'Purged quarantined items', req);
      res.json({ success: true, removed: 0, entries: [] });
    }
  );
}
