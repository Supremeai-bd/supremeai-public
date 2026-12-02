import {
  createAdminPagesRelay,
  jsonEdgeResponse,
  timingSafeEqualStrings,
  type AdminAuthorization,
  type PagesContext,
} from '../../../_lib/edgeHelpers';
import {
  ADMIN_STEP_UP_HEADER,
  mintStepUpToken,
  resolveStepUpSecret,
  verifyStepUpToken,
} from '../../../../src/shared/adminStepUp';
import {
  TOPOLOGY_ACTION_CATALOG,
  type TopologyActionId,
} from '../../../../src/shared/topologyActions';

/**
 * W7 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/admin/control-plane/*`),
 * এবং নতুন `step-up/verify` ও `topology-action` রাউটের জন্য WebCrypto এজ ফলব্যাক।
 */
async function handleControlPlaneEdgeFallback(
  context: PagesContext,
  auth: AdminAuthorization
): Promise<Response | null> {
  const { request, env } = context;
  const pathname = new URL(request.url).pathname.replace(/\/+$/, '');

  if (pathname === '/api/admin/control-plane/step-up/verify' && request.method === 'POST') {
    const body = ((await request.json().catch(() => ({}))) || {}) as Record<string, unknown>;
    const method = body.method === 'totp' ? 'totp' : body.method === 'passkey' ? 'passkey' : null;
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!method || !code) {
      return jsonEdgeResponse(
        { error: 'Verification method and code are required.' },
        400,
        request,
        undefined,
        env
      );
    }
    const expectedPass = String(env?.ADMIN_PASSKEY || env?.ADMIN_KEY || '').trim();
    if (method !== 'passkey' || !expectedPass) {
      return jsonEdgeResponse(
        { error: 'Edge step-up requires ADMIN_PASSKEY configuration.' },
        503,
        request,
        undefined,
        env
      );
    }
    if (!timingSafeEqualStrings(code, expectedPass)) {
      return jsonEdgeResponse(
        { error: 'Invalid administrator passkey for step-up verification.' },
        401,
        request,
        undefined,
        env
      );
    }
    const actor = String(auth.actor || body.actor || 'admin').toLowerCase();
    const secret = resolveStepUpSecret((env || {}) as Record<string, string | undefined>);
    if (!secret || secret.length < 16) {
      return jsonEdgeResponse(
        { error: 'Step-up signing secret is not configured.' },
        503,
        request,
        undefined,
        env
      );
    }
    const session = await mintStepUpToken({ actor, method, secret });
    return jsonEdgeResponse({ success: true, session }, 200, request, undefined, env);
  }

  if (pathname === '/api/admin/control-plane/topology-action' && request.method === 'POST') {
    const body = ((await request.json().catch(() => ({}))) || {}) as Record<string, unknown>;
    const nodeId = typeof body.nodeId === 'string' ? body.nodeId.trim() : '';
    const actionId = typeof body.actionId === 'string' ? body.actionId.trim() : '';
    if (!nodeId || !(actionId in TOPOLOGY_ACTION_CATALOG)) {
      return jsonEdgeResponse({ error: 'Valid nodeId and actionId are required.' }, 400, request, undefined, env);
    }
    const typedAction = actionId as TopologyActionId;
    const spec = TOPOLOGY_ACTION_CATALOG[typedAction];
    const actor = String(auth.actor || body.actor || 'admin').toLowerCase();
    if (spec.requiresStepUp) {
      const rawStepUp = String(request.headers.get(ADMIN_STEP_UP_HEADER) || body.stepUpToken || '').trim();
      const verified = await verifyStepUpToken(rawStepUp, {
        secret: resolveStepUpSecret((env || {}) as Record<string, string | undefined>),
      });
      if (!verified.valid) {
        return jsonEdgeResponse(
          { error: 'Step-up verification required for topology action.', requiresStepUp: true },
          412,
          request,
          undefined,
          env
        );
      }
    }
    const nowIso = new Date().toISOString();
    const outcome = spec.mode === 'queue' ? 'queued' : 'executed';
    return jsonEdgeResponse(
      {
        success: true,
        outcome,
        mode: spec.mode,
        nodeId,
        actionId: typedAction,
        message: `Edge ${spec.label} recorded for ${nodeId}.`,
        event: {
          id: `topo_${Date.now().toString(36)}`,
          nodeId,
          actionId: typedAction,
          risk: spec.risk,
          outcome,
          actor,
          reason: typeof body.reason === 'string' ? body.reason : undefined,
          message: `Edge ${spec.label} recorded for ${nodeId}.`,
          createdAt: nowIso,
        },
      },
      200,
      request,
      undefined,
      env
    );
  }

  return null;
}

export const onRequest = createAdminPagesRelay(handleControlPlaneEdgeFallback);
