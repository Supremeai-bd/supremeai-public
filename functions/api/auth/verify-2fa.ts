import {
  handleCorsPreflight,
  jsonEdgeResponse,
  onRequestViaEdgeGateway,
  type PagesContext,
} from '../../_lib/edgeHelpers';

/** W6 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`POST /api/auth/verify-2fa`)। */
export async function onRequest(
  context: PagesContext,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);
  if (request.method !== 'POST') {
    return jsonEdgeResponse({ error: 'Method not allowed' }, 405, request, undefined, env);
  }

  const rawAuth = (request.headers.get('Authorization') || '').trim();
  const sessionTok = rawAuth.startsWith('Bearer ') ? rawAuth.slice(7).trim() : '';
  if (!sessionTok || sessionTok.startsWith('tok_guest_') || sessionTok.startsWith('sk-supreme-guest')) {
    return jsonEdgeResponse(
      { success: false, verified: false, error: 'Authentication is required for 2FA verification.' },
      401,
      request,
      undefined,
      env
    );
  }

  const parsed = (await request
    .clone()
    .json()
    .catch(() => ({}))) as { token?: unknown };
  const otp = typeof parsed.token === 'string' ? parsed.token.trim() : '';
  if (!/^\d{6}$/.test(otp)) {
    return jsonEdgeResponse(
      {
        success: false,
        error: 'Invalid request body: token — Enter the 6-digit code from your authenticator app.',
        issues: [{ path: 'token', message: 'Enter the 6-digit code from your authenticator app.' }],
      },
      400,
      request,
      undefined,
      env
    );
  }

  return onRequestViaEdgeGateway(context, fetchImpl);
}
