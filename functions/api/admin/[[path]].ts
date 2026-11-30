import {
  createAdminPagesRelay,
  handleCorsPreflight,
  jsonEdgeResponse,
  relayPagesToEdgeGateway,
  timingSafeEqualStrings,
  type EdgeBindings,
  type PagesContext,
} from '../../_lib/edgeHelpers';

const adminRelay = createAdminPagesRelay();

async function evaluateLocalAdminPasskey(request: Request, env?: EdgeBindings): Promise<Response> {
  const expectedPasskey = String(env?.ADMIN_PASSKEY || env?.ADMIN_KEY || '').trim();
  if (!expectedPasskey) {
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
  const payload = (await request.json().catch(() => null)) as { passkey?: unknown } | null;
  const candidate = typeof payload?.passkey === 'string' ? payload.passkey.trim() : '';
  if (!candidate) {
    return jsonEdgeResponse(
      { success: false, error: 'Passkey is required.' },
      400,
      request,
      undefined,
      env
    );
  }
  if (!timingSafeEqualStrings(candidate, expectedPasskey)) {
    return jsonEdgeResponse(
      { success: false, error: 'Invalid administrator passkey. Access denied.' },
      401,
      request,
      undefined,
      env
    );
  }
  return jsonEdgeResponse(
    { success: true, authenticated: true, role: 'admin', source: 'edge-passkey' },
    200,
    request,
    undefined,
    env
  );
}

/** W7 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/admin/*`)। */
export async function onRequest(
  context: PagesContext,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);

  const normalizedPath = new URL(request.url).pathname.replace(/\/+$/, '');
  if (normalizedPath === '/api/admin/auth/verify' && request.method === 'POST') {
    return (
      (await relayPagesToEdgeGateway(context, fetchImpl)) ??
      evaluateLocalAdminPasskey(request, env)
    );
  }

  return adminRelay(context, fetchImpl);
}
