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
 * probe relay-এর fetchImpl দিয়ে সত্যি চলে। non-probe অ্যাকশনের executor এখানে নেই —
 * জাল "recorded" সাফল্যের বদলে shared core-এর সৎ 503।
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
    // বাংলা মন্তব্য: আগে এখানে non-probe অ্যাকশন (restart/rollback/…) কিছুই না করে
    // `success:true` "Edge … recorded" দিত। এখানে কোনো executor নেই, তাই onNonExecute
    // দেওয়া হয় না → shared core সৎ 503 ("Action executor is not available") দেয়।
  });
}

export const onRequest = createAdminPagesRelay(handleControlPlaneEdgeFallback);
