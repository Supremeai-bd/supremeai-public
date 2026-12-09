/**
 * Admin Control Plane — step-up/verify + topology-action + memory/wipe-এর একটিমাত্র
 * core, দুই runtime ব্যবহার করে (W5, #582)।
 *
 * - **Node:** `createAdminControlPlaneRoutes` দিয়ে Hono-তে mount; server.ts L358-এর
 *   Express guard ও L566-এর stepUp MW Hono path দেখে না → auth ও step-up gate
 *   অবশ্যই in-route (W3.5 নিয়ম)। ঘরের বাইরের অ্যাকশন (non-probe) আগের মতোই
 *   federation gateway-তে যায় — `onNonExecute` inject।
 * - **Edge:** `functions/api/admin/control-plane/[[path]].ts` gateway relay + admin
 *   auth রেখে fallback-এ শুধু এই core-টুকু delegate করে; executor নেই বলে
 *   `onNonExecute` দেয় না → non-probe = সৎ 503 (আগের জাল "recorded" সাফল্য নয়),
 *   probe relay-এর fetchImpl দিয়ে সত্যি চলে।
 *
 * Superset contract (drift ফিক্স): topology step-up deny = **403** (client
 * `controlCenterService` 403+requiresStepUp-এ step-up modal খোলে — পুরোনো Edge 412
 * সেটা করত না); ভুল passkey = **403** (Node canonical, audit-সহ; পুরোনো Edge 401);
 * nodeId regex + requiresReason এখন Edge-ও মানে; TOTP Node-এর মতোই (Edge-এ
 * verifier না থাকলে 503)। memory/wipe কেবল Node (Edge আগের মতো relay/null)।
 */
import { Hono } from 'hono';
import type { ApiContext, ApiEnv } from '../app';
import { createGuardedHandler, defaultRespond, methodNotAllowed } from './honoRouteKit';
import { createSupabaseAdminFetch } from './adminIncidents';
import {
  ADMIN_STEP_UP_HEADER,
  mintStepUpToken,
  resolveStepUpSecret,
  verifyStepUpToken,
} from '../../shared/adminStepUp';
import { isPrivateOrReservedIpLiteral } from '../../shared/ipClassifier';
import {
  getTopologyActionDef,
  isValidTopologyAction,
  type TopologyActionDefinition,
} from '../../shared/topologyActions';
import { DEFAULT_BACKEND_ORIGIN, DEFAULT_MCP_TOWER_ORIGIN } from '../../generated/studioContracts';

const SAFE_NODE_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 120;

/** Buffer/WebCrypto ছাড়া isomorphic timing-safe compare (দুই runtime একই)। */
function timingSafeTextEqual(a: string, b: string): boolean {
  const left = String(a);
  const right = String(b);
  if (left.length !== right.length || left.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

// ─── SSRF-safe canonical probe (Node-এর পুরোনো ম্যাপ + গার্ড এখানে চলে এসেছে) ───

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

function buildProbeTarget(nodeId: string, env: Record<string, string | undefined>): string {
  const towerOrigin = (env.SUPREMEAI_MCP_TOWER_ORIGIN || '').trim() || DEFAULT_MCP_TOWER_ORIGIN;
  const backendOrigin = (env.SUPREMEAI_BACKEND_URL || '').trim() || DEFAULT_BACKEND_ORIGIN;
  // ক্লায়েন্টের targetUrl সম্পূর্ণ উপেক্ষা — শুধু canonical node→origin ম্যাপ (SSRF)।
  const probeTargetByNode: Record<string, string> = {
    'tower-mcp': `${towerOrigin}/health`,
    'eco-mcp': `${towerOrigin}/health`,
    'render-mcp': `${towerOrigin}/health`,
    'svc-api': `${backendOrigin}/health`,
    'eco-gateway': `${backendOrigin}/health`,
    'render-api': `${backendOrigin}/health`,
    'svc-primary': `${backendOrigin}/health`,
    'eco-core': `${backendOrigin}/health`,
    'render-core': `${backendOrigin}/health`,
  };
  return probeTargetByNode[nodeId] || `${backendOrigin}/health`;
}

interface ProbeResult {
  latencyMs: number;
  httpStatus: number;
  probeStatus: 'healthy' | 'degraded' | 'offline';
  message: string;
  /** true হলে fetch নিজে ব্যর্থ (audit হয় না — পুরোনো Node আচরণ)। */
  unreachable: boolean;
}

async function runProbe(rawTarget: string, fetchImpl: typeof fetch): Promise<ProbeResult> {
  const started = Date.now();
  try {
    const probeRes = await fetchImpl(rawTarget, {
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    });
    const latencyMs = Date.now() - started;
    const probeStatus: 'healthy' | 'degraded' | 'offline' = probeRes.ok
      ? latencyMs > 2500
        ? 'degraded'
        : 'healthy'
      : probeRes.status >= 500
        ? 'offline'
        : 'degraded';
    return {
      latencyMs,
      httpStatus: probeRes.status,
      probeStatus,
      message: `Live probe returned HTTP ${probeRes.status} in ${latencyMs}ms.`,
      unreachable: false,
    };
  } catch (err: unknown) {
    const latencyMs = Date.now() - started;
    const detail = err instanceof Error ? err.message : 'Probe failed';
    return {
      latencyMs,
      httpStatus: 0,
      probeStatus: 'offline',
      message: `Probe unreachable (${detail})`,
      unreachable: true,
    };
  }
}

// ─── Core deps ───

export interface ControlPlaneRequestDeps {
  /** secrets (ADMIN_PASSKEY/ADMIN_TOTP_SECRET/ADMIN_STEP_UP_SECRET/…) পড়ার জন্য। */
  env: Record<string, string | undefined>;
  /** Edge: `auth.actor`; না দিলে `x-admin-email` → `body.actor` → `admin` (Node নিয়ম)। */
  actor?: string;
  /** Edge: `jsonEdgeResponse` (request-id/security headers); না দিলে plain JSON। */
  respond?: (body: Record<string, unknown>, status: number) => globalThis.Response;
  /** Node: durable audit; Edge/হার্নেস: না দিলে no-op। */
  recordAudit?: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    request?: Request
  ) => unknown;
  /** Node: `verifyTotpToken` (node:crypto); Edge না দিলে totp → 503। */
  verifyTotp?: (secret: string, code: string) => { valid: boolean; reason?: string };
  /** Probe HTTP (Edge relay-এর fetchImpl; না দিলে global fetch)। */
  probeFetch?: typeof fetch;
  /**
   * `probe` বাদের অ্যাকশন: Node = federation gateway forward (পুরোনো `next()`)।
   * না দিলে (Edge/Pages) সৎ 503 — কিছু না করে সাফল্য দাবি নয়।
   */
  onNonExecute?: (args: {
    request: Request;
    body: Record<string, unknown>;
    def: TopologyActionDefinition;
    nodeId: string;
    actor: string;
    reason: string;
  }) => Promise<globalThis.Response>;
}

function deriveActor(request: Request, body: Record<string, unknown>, explicit?: string): string {
  return String(explicit || request.headers.get('x-admin-email') || body.actor || 'admin')
    .trim()
    .toLowerCase();
}

// ─── Step-up gate (পুরোনো Express MW-এর in-route সমতুল্য) ───

async function runStepUpGate(
  request: Request,
  body: Record<string, unknown>,
  deps: ControlPlaneRequestDeps,
  isVerifyPath: boolean
): Promise<{ verifiedStepUp: boolean; denied: globalThis.Response | null }> {
  const respond = deps.respond ?? defaultRespond;
  const rawStepUp = String(
    request.headers.get(ADMIN_STEP_UP_HEADER) || body.stepUpToken || ''
  ).trim();
  if (!rawStepUp) return { verifiedStepUp: false, denied: null };
  const actor = String(request.headers.get('x-admin-email') || body.actor || '')
    .trim()
    .toLowerCase();
  const verified = await verifyStepUpToken(rawStepUp, {
    secret: resolveStepUpSecret(deps.env),
    expectedActor: actor || undefined,
  });
  if (verified.valid) return { verifiedStepUp: true, denied: null };
  // verify-path/GET/dryRun অনুরোধ আগের মতোই অনুমোদিত (টোকেন ছাড়াও যায়)।
  if (isVerifyPath || request.method === 'GET' || body.dryRun) {
    return { verifiedStepUp: false, denied: null };
  }
  return {
    verifiedStepUp: false,
    denied: respond(
      {
        error:
          verified.reason === 'expired'
            ? 'Step-up verification expired. Please re-verify with TOTP or Admin Passkey.'
            : 'Invalid step-up verification token.',
        requiresStepUp: true,
        reason: verified.reason,
      },
      403
    ),
  };
}

// ─── Handlers ───

async function handleVerify(
  request: Request,
  body: Record<string, unknown>,
  deps: ControlPlaneRequestDeps,
  actor: string
): Promise<globalThis.Response> {
  const respond = deps.respond ?? defaultRespond;
  const audit = (action: string, resource: string, details: string): void =>
    void deps.recordAudit?.(actor, action, resource, details, request);

  const method = body.method === 'totp' ? 'totp' : body.method === 'passkey' ? 'passkey' : null;
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!method || !code) {
    return respond({ error: 'Verification method (totp or passkey) and code are required.' }, 400);
  }

  if (method === 'totp') {
    if (!deps.verifyTotp) {
      return respond(
        {
          error:
            'Step-up TOTP verification is not available on this runtime. Use Passkey verification.',
        },
        503
      );
    }
    const totpSecret = (
      deps.env.ADMIN_TOTP_SECRET ||
      deps.env.SUPREMEAI_ADMIN_TOTP_SECRET ||
      ''
    ).trim();
    if (!totpSecret) {
      return respond(
        {
          error:
            'Admin TOTP secret is not configured on this runtime. Use Passkey verification or configure ADMIN_TOTP_SECRET.',
        },
        400
      );
    }
    const verified = deps.verifyTotp(totpSecret, code);
    if (!verified.valid) {
      audit('ADMIN_STEP_UP_FAILED', 'Control Plane', `TOTP failed (${verified.reason})`);
      return respond({ error: 'Invalid 6-digit TOTP verification code.' }, 403);
    }
  } else {
    const configuredPasskeys = [
      deps.env.ADMIN_PASSKEY,
      deps.env.ADMIN_KEY,
      deps.env.SUPREMEAI_ADMIN_KEY,
      deps.env.SUPERADMIN_KEY,
      deps.env.MCP_ADMIN_KEY,
    ]
      .filter(Boolean)
      .map((k) => String(k).trim())
      .filter(Boolean);
    if (configuredPasskeys.length === 0) {
      return respond({ error: 'No admin passkey is configured on this runtime.' }, 503);
    }
    const matched = configuredPasskeys.some((candidate) => timingSafeTextEqual(code, candidate));
    if (!matched) {
      audit('ADMIN_STEP_UP_FAILED', 'Control Plane', 'Passkey mismatch');
      return respond({ error: 'Invalid admin passkey.' }, 403);
    }
  }

  const signingSecret = resolveStepUpSecret(deps.env);
  if (!signingSecret) {
    return respond({ error: 'Step-up signing secret is not configured on this runtime.' }, 503);
  }
  const session = await mintStepUpToken({ actor, method, secret: signingSecret });
  audit('ADMIN_STEP_UP_VERIFIED', 'Control Plane', `Verified via ${method}`);
  return respond({ success: true, session }, 200);
}

async function handleTopology(
  request: Request,
  body: Record<string, unknown>,
  deps: ControlPlaneRequestDeps,
  actor: string,
  verifiedStepUp: boolean
): Promise<globalThis.Response> {
  const respond = deps.respond ?? defaultRespond;
  const nodeId = typeof body.nodeId === 'string' ? body.nodeId.trim() : '';
  const actionId = body.actionId;
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 400) : '';

  if (!SAFE_NODE_ID_RE.test(nodeId)) {
    return respond({ error: 'Valid nodeId is required.' }, 400);
  }
  if (!isValidTopologyAction(actionId)) {
    return respond({ error: 'Unsupported topology actionId.' }, 400);
  }
  const def = getTopologyActionDef(actionId);
  if (def.requiresReason && reason.length < 4) {
    return respond(
      { error: 'Operator reason (at least 4 characters) is required for this action.' },
      400
    );
  }
  if (def.requiresStepUp && !verifiedStepUp) {
    // client এই 403+requiresStepUp দেখেই step-up session clear করে (controlCenterService)।
    return respond(
      {
        error: 'Step-up verification is required for medium and high risk actions.',
        requiresStepUp: true,
      },
      403
    );
  }

  if (def.id !== 'probe') {
    if (!deps.onNonExecute) {
      return respond({ error: 'Action executor is not available on this runtime.' }, 503);
    }
    return deps.onNonExecute({ request, body, def, nodeId, actor, reason });
  }

  const rawTarget = buildProbeTarget(nodeId, deps.env);
  if (!isSafeProbeUrl(rawTarget)) {
    return respond({ error: 'Target probe URL is not allowed.' }, 400);
  }
  const result = await runProbe(rawTarget, deps.probeFetch ?? fetch);
  if (!result.unreachable) {
    void deps.recordAudit?.(actor, 'TOPOLOGY_PROBE', nodeId, result.message, request);
  }
  return respond(
    {
      success: true,
      outcome: 'executed',
      mode: 'execute',
      nodeId,
      actionId: def.id,
      message: result.message,
      latencyMs: result.latencyMs,
      httpStatus: result.httpStatus,
      probeStatus: result.probeStatus,
    },
    200
  );
}

async function handleWipe(
  request: Request,
  body: Record<string, unknown>,
  deps: ControlPlaneRequestDeps,
  actor: string,
  verifiedStepUp: boolean
): Promise<globalThis.Response> {
  const respond = deps.respond ?? defaultRespond;
  const requestedDryRun = Boolean(body.dryRun);
  const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
  if (!requestedDryRun && idempotencyKey.length < 8) {
    return respond({ error: 'Live mutations require an idempotencyKey (min 8 chars).' }, 400);
  }
  if (!requestedDryRun && !verifiedStepUp) {
    return respond(
      {
        error:
          'Safety Mode (dry-run-hitl): GDPR Quarantine Wipe requires verified Step-Up authentication.',
        requiresStepUp: true,
        safetyMode: 'dry-run-hitl',
      },
      412
    );
  }
  if (requestedDryRun) {
    return respond(
      { success: true, dryRun: true, message: 'Dry-Run: Quarantined memory purge validated.' },
      200
    );
  }
  // বাংলা মন্তব্য: আগে Supabase কনফিগ না থাকলে/DELETE ব্যর্থ হলেও `success:true, removed:0`
  // ফেরত যেত — GDPR wipe কিছু না মুছেই "সফল"। এখন purge সত্যি চললে তবেই সাফল্য।
  const purge = await createSupabaseAdminFetch(() => deps.env)('memories?status=eq.quarantined', {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal,count=exact' },
  });
  if (!purge) {
    return respond(
      {
        error: 'Memory store is not configured or unreachable on this runtime; nothing was purged.',
      },
      503
    );
  }
  if (!purge.ok) {
    return respond(
      { error: `Memory store rejected the purge (HTTP ${purge.status}); nothing was purged.` },
      502
    );
  }
  // PostgREST `count=exact` → `Content-Range: */N`; না পেলে সংখ্যা দাবি করি না (জাল 0 নয়)।
  const removedMatch = /\/(\d+)$/.exec(purge.headers.get('content-range') || '');
  const removed = removedMatch ? Number(removedMatch[1]) : undefined;
  void deps.recordAudit?.(
    actor,
    'MEMORY_GDPR_WIPE',
    'memory-sidecar',
    removed === undefined ? 'Purged quarantined items' : `Purged ${removed} quarantined items`,
    request
  );
  return respond({ success: true, removed, entries: [] }, 200);
}

// ─── Core dispatch ───

/** incidents path না হলে `null` (defensive; wrappers আগেই path guard করে)। */
export async function handleControlPlaneRequest(
  request: Request,
  deps: ControlPlaneRequestDeps
): Promise<globalThis.Response | null> {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '');
  const isVerify = pathname === '/api/admin/control-plane/step-up/verify';
  const isTopology = pathname === '/api/admin/control-plane/topology-action';
  const isWipe = pathname === '/api/admin/control-plane/memory/wipe';
  if (!isVerify && !isTopology && !isWipe) return null;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const actor = deriveActor(request, body, deps.actor);

  if (request.method !== 'POST') return methodNotAllowed(['POST']);

  const gate = await runStepUpGate(request, body, deps, isVerify);
  if (gate.denied) return gate.denied;

  if (isVerify) return handleVerify(request, body, deps, actor);
  if (isTopology) return handleTopology(request, body, deps, actor, gate.verifiedStepUp);
  return handleWipe(request, body, deps, actor, gate.verifiedStepUp);
}

// ─── Hono wrapper (Node): rate-limit → admin auth → core ───

export interface ControlPlaneDeps {
  /**
   * L358-এর Express guard Hono-mounted path দেখে না → এখানে inject (W3.5)।
   * হার্নেস/ইউনিট টেস্টে না দিলে কোনো auth থাকবে না (পুরোনো unit-harness আচরণ)।
   */
  authenticate?: (c: ApiContext) => Promise<globalThis.Response | null>;
  recordAudit?: ControlPlaneRequestDeps['recordAudit'];
  verifyTotp?: ControlPlaneRequestDeps['verifyTotp'];
  onNonExecute?: ControlPlaneRequestDeps['onNonExecute'];
  /** টেস্টের জন্য probe HTTP inject; না দিলে global fetch। */
  probeFetch?: ControlPlaneRequestDeps['probeFetch'];
  /** টেস্টের জন্য; default 120 req/min per area (L566-এর 120/min বাক্য)। */
  rateLimit?: { windowMs: number; max: number };
}

export function createAdminControlPlaneRoutes(
  deps: ControlPlaneDeps | (() => ControlPlaneDeps) = {}
): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();
  const handle = createGuardedHandler({
    deps,
    defaultRateLimit: { windowMs: RATE_WINDOW_MS, max: RATE_MAX },
    run: async (c, d) => {
      const env = (c.env ?? {}) as Record<string, string | undefined>;
      const res = await handleControlPlaneRequest(c.req.raw, {
        env,
        recordAudit: d.recordAudit,
        verifyTotp: d.verifyTotp,
        onNonExecute: d.onNonExecute,
        probeFetch: d.probeFetch,
      });
      return res ?? c.json({ success: false, error: 'Not found.' }, 404);
    },
  });

  app.all('/api/admin/control-plane/step-up/verify', handle);
  app.all('/api/admin/control-plane/topology-action', handle);
  app.all('/api/admin/control-plane/memory/wipe', handle);
  return app;
}
