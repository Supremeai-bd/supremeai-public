import {
  createAdminPagesRelay,
  handleCorsPreflight,
  jsonEdgeResponse,
  relayPagesToEdgeGateway,
  timingSafeEqualStrings,
  type PagesContext,
} from '../../_lib/edgeHelpers';

const adminRelay = createAdminPagesRelay();

/** W7 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/admin/*`)। */
export async function onRequest(
  context: PagesContext,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);

  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  if (path === '/api/admin/auth/verify' && request.method === 'POST') {
    const relayed = await relayPagesToEdgeGateway(context, fetchImpl);
    if (relayed) return relayed;

    const configured = String(env?.ADMIN_PASSKEY || env?.ADMIN_KEY || '').trim();
    if (!configured) {
      return jsonEdgeResponse(
        {
          success: false,
          authenticated: false,
          error: 'Admin access is not configured. Set ADMIN_PASSKEY in the environment.',
        },
        503,
        request,
        undefined,
        env
      );
    }

    const body = (await request.json().catch(() => ({}))) as { passkey?: unknown };
    const submitted = typeof body.passkey === 'string' ? body.passkey.trim() : '';
    if (!submitted) {
      return jsonEdgeResponse(
        { success: false, error: 'Passkey is required.' },
        400,
        request,
        undefined,
        env
      );
    }
    if (!timingSafeEqualStrings(submitted, configured)) {
      return jsonEdgeResponse(
        { success: false, error: 'Invalid administrator passkey. Access denied.' },
        401,
        request,
        undefined,
        env
      );
    }
    return jsonEdgeResponse(
      { success: true, authenticated: true, role: 'admin' },
      200,
      request,
      undefined,
      env
    );
  }

  return adminRelay(context, fetchImpl);
}
