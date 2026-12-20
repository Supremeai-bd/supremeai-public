/**
 * বাংলা মন্তব্য: W4 হার্ড-কাট — `/api/pool/*` রুটগুলো এখন `supremeai-core-edge` ওয়ার্কারে হোস্ট করা।
 * পাবলিক ক্যাটালগ (`GET /api/pool/providers`) গেটওয়ে আনসেট থাকলেও লোকাল ম্যানিফেস্ট থেকে উত্তর দেয়।
 */

import { POOL_PROVIDER_MANIFESTS } from '../../../src/constants/poolProvidersManifest';
import {
  handleCorsPreflight,
  jsonEdgeResponse,
  onRequestViaEdgeGateway,
  relayPagesToEdgeGateway,
  resolveEdgeGatewayOrigin,
  resolveUpstreamOrigin,
  verifyUpstreamSession,
  type PagesContext,
  type UpstreamSessionVerification,
} from '../../_lib/edgeHelpers';

export async function onRequest(
  context: PagesContext,
  verifySession?: (req: Request, upstreamOrigin: string) => Promise<UpstreamSessionVerification>,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const { request, env = {} } = context;
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);

  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  if (path === '/api/pool/providers' && request.method === 'GET') {
    const relayed = await relayPagesToEdgeGateway(context, fetchImpl);
    if (relayed) return relayed;
    return jsonEdgeResponse(
      { providers: POOL_PROVIDER_MANIFESTS, source: 'edge' },
      200,
      request,
      undefined,
      env
    );
  }

  const verify = verifySession ?? verifyUpstreamSession;
  const authOrigin = resolveEdgeGatewayOrigin(env) || resolveUpstreamOrigin(env);
  const session = await verify(request, authOrigin).catch(
    () => ({ valid: false, isGuest: false }) as UpstreamSessionVerification
  );
  if (session.unavailable) {
    return jsonEdgeResponse(
      { detail: 'Session check is temporarily unavailable. Please retry.' },
      503,
      request,
      undefined,
      env
    );
  }
  const userId = session.user_id || session.email;
  if (!session.valid || session.isGuest || !userId) {
    return jsonEdgeResponse({ detail: 'Sign in to boost your limit.' }, 401, request, undefined, env);
  }

  return onRequestViaEdgeGateway(context, fetchImpl);
}
