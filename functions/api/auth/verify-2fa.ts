import {
  extractNonGuestBearer,
  guardEdgePostMethod,
  jsonEdgeResponse,
  onRequestViaEdgeGateway,
  type PagesContext,
} from '../../_lib/edgeHelpers';

/** W6 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/auth/verify-2fa`)। */
export async function onRequest(
  context: PagesContext,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const { request, env } = context;
  const methodResponse = guardEdgePostMethod(request, env);
  if (methodResponse) return methodResponse;

  if (!extractNonGuestBearer(request)) {
    return jsonEdgeResponse(
      { error: 'Authenticated user session is required before 2FA verification.' },
      401,
      request,
      undefined,
      env
    );
  }

  const body = (await request
    .clone()
    .json()
    .catch(() => ({}))) as { token?: unknown };
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!/^\d{6}$/.test(token)) {
    return jsonEdgeResponse(
      { success: false, error: 'Token must be a 6-digit code.' },
      400,
      request,
      undefined,
      env
    );
  }

  return onRequestViaEdgeGateway(context, fetchImpl);
}
