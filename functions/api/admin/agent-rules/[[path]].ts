/**
 * OA-002 — `/api/admin/agent-rules/*` → core `/admin-api/agent-rules/*`।
 *
 * nested Pages route: `functions/api/admin/[[path]].ts`-এর generic
 * edge-gateway relay-এর আগেই পায় (control-plane `[[path]]` প্রিসেডেন্স)।
 * relay করা হয় না কারণ edge-gateway-তে agent-rules রাউট নেই — সেখানকার
 * admin-dispatch 404 `X-Edge-Gateway-Unmatched` হেডার ছাড়ে না, তাই local
 * fallback-ও কখনো চলত না (dead-end)। এখানে:
 *   ১) `authorizeAdminRequest` — বাকি সব edge admin রাউটের একই অ্যাডমিন-গেট;
 *   ২) shared core (`src/api/routes/adminAgentRules.ts`) — caller-এর
 *      gateway টোকেন core চেনে না, তাই সার্ভিস টোকেন দিয়ে forward (fail-closed)।
 * audit: Pages-এ audit store নেই — Supabase row (`created_by`, `updated_at`)
 *ই এখানকার ট্রেইল; Node canonical audit নিজে ধরে।
 */
import {
  authorizeAdminRequest,
  handleCorsPreflight,
  jsonEdgeResponse,
  resolveEdgeGatewayOrigin,
  resolveUpstreamOrigin,
} from '../../../_lib/edgeHelpers';
import { handleAdminAgentRulesRequest } from '../../../../src/api/routes/adminAgentRules';

interface AgentRulesPagesContext {
  request: Request;
  env?: Record<string, string | undefined>;
}

export const onRequest = async (
  context: AgentRulesPagesContext,
  fetchImpl: typeof fetch = fetch
): Promise<Response> => {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);

  const origin = resolveEdgeGatewayOrigin(env) || resolveUpstreamOrigin(env);
  const auth = await authorizeAdminRequest(request, env, origin);
  if (!auth.isAdmin) {
    return jsonEdgeResponse(
      {
        error: auth.hasToken
          ? 'Administrator elevation is required.'
          : 'Administrator authentication is required.',
      },
      auth.hasToken ? 403 : 401,
      request,
      undefined,
      env
    );
  }

  const handled = await handleAdminAgentRulesRequest(request, {
    env,
    respond: (body, status) => jsonEdgeResponse(body, status, request, undefined, env),
    fetchImpl,
  });
  return handled ?? jsonEdgeResponse({ error: 'Not found.' }, 404, request, undefined, env);
};
