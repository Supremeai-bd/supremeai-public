import {
  createAdminPagesRelay,
  jsonEdgeResponse,
  normalizeFallbackPathname,
  type AdminAuthorization,
  type PagesContext,
} from '../../../_lib/edgeHelpers';
import { handleControlPlaneRequest } from '../../../../src/api/routes/adminControlPlane';

/**
 * W7 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/admin/control-plane/*`)।
 *
 * W5 (#582): `step-up/verify` ও `topology-action`-এর fallback এখন একটিমাত্র shared
 * core-তে (`src/api/routes/adminControlPlane.ts`) — Node-এর সাথে এক সোর্স। Gateway
 * relay + admin auth এখানেই থাকে (createAdminPagesRelay); `memory/wipe` আগের মতোই
 * এখানে নেই (relay/null → 503 — gateway-ই মালিক)।
 *
 * Edge-এর নিজের axis দুটো inject হয়: non-probe অ্যাকশন execute নয়, **event record**
 * (পুরোনো fallback আচরণ — federation নেই এখানে), আর probe এখন relay-এর fetchImpl
 * দিয়ে সত্যি চলে (পুরোনো fake "recorded" সাপেক্ষে superset)।
 */
async function handleControlPlaneEdgeFallback(
  context: PagesContext,
  auth: AdminAuthorization,
  fetchImpl: typeof fetch
): Promise<Response | null> {
  const { request, env } = context;
  const pathname = normalizeFallbackPathname(context);
  if (
    pathname !== '/api/admin/control-plane/step-up/verify' &&
    pathname !== '/api/admin/control-plane/topology-action'
  ) {
    return null;
  }
  if (request.method !== 'POST') return null;

  return handleControlPlaneRequest(request, {
    env: (env ?? {}) as Record<string, string | undefined>,
    actor: auth.actor || undefined,
    respond: (body, status) => jsonEdgeResponse(body, status, request, undefined, env),
    probeFetch: fetchImpl,
    onNonExecute: async ({ def, nodeId, actor, body }) => {
      // পুরোনো Edge fallback-এর ঘটনা-রেকর্ড আচরণ — execution নয়।
      const nowIso = new Date().toISOString();
      const outcome = def.mode === 'queue' ? 'queued' : 'executed';
      const message = `Edge ${def.label} recorded for ${nodeId}.`;
      return jsonEdgeResponse(
        {
          success: true,
          outcome,
          mode: def.mode,
          nodeId,
          actionId: def.id,
          message,
          event: {
            id: `topo_${Date.now().toString(36)}`,
            nodeId,
            actionId: def.id,
            risk: def.risk,
            outcome,
            actor,
            reason: typeof body.reason === 'string' ? body.reason : undefined,
            message,
            createdAt: nowIso,
          },
        },
        200,
        request,
        undefined,
        env
      );
    },
  });
}

export const onRequest = createAdminPagesRelay(handleControlPlaneEdgeFallback);
