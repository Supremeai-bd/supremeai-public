import {
  handleCorsPreflight,
  jsonEdgeResponse,
  onRequestViaEdgeGateway,
  type PagesContext,
} from '../../../_lib/edgeHelpers';

/** W6 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/auth/totp/*`)। */
export async function onRequest(
  context: PagesContext,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);

  const authHeader = (request.headers.get('Authorization') || '').trim();
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer || bearer.startsWith('tok_guest_') || bearer.startsWith('sk-supreme-guest')) {
    return jsonEdgeResponse(
      { error: 'Authenticated administrator session is required for TOTP operations.' },
      401,
      request,
      undefined,
      env
    );
  }

  const subPath = new URL(request.url).pathname.replace(/^\/api\/auth\/totp\/?/, '').trim();
  if (subPath === 'confirm' && request.method === 'POST') {
    const payload = (await request
      .clone()
      .json()
      .catch(() => ({}))) as { token?: unknown };
    const code = typeof payload.token === 'string' ? payload.token.trim() : '';
    if (!/^\d{6}$/.test(code)) {
      return jsonEdgeResponse(
        { success: false, error: 'Enter a valid 6-digit code from your authenticator app.' },
        400,
        request,
        undefined,
        env
      );
    }
  }

  return onRequestViaEdgeGateway(context, fetchImpl);
}
