import {
  PagesContext,
  authorizeAdminRequest,
  handleCorsPreflight,
  jsonEdgeResponse,
  resolveUpstreamOrigin,
  verifyUpstreamSession,
} from '../_lib/edgeHelpers';
import { withAdminAudit } from '../_lib/adminAudit';

const VALID_RATINGS = new Set(['great', 'good', 'okay', 'needs_work']);

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);

  const method = request.method.toUpperCase();
  if (method === 'GET') {
    const auth = await authorizeAdminRequest(request, env);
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
    return jsonEdgeResponse({ feedback: [] }, 200, request, undefined, env);
  }

  if (method !== 'POST') {
    return jsonEdgeResponse({ error: 'Method not allowed' }, 405, request, undefined, env);
  }

  return withAdminAudit(context, async (audit) => {
    const body = (await request
      .clone()
      .json()
      .catch(() => ({}))) as {
      rating?: unknown;
      suggestion?: unknown;
      userEmail?: unknown;
      developerMode?: unknown;
    };

    let callerEmail: string | null = null;
    if (request.headers.get('Authorization') || request.headers.get('X-SupremeAI-Key')) {
      const session = await verifyUpstreamSession(request, resolveUpstreamOrigin(env));
      if (session.valid && !session.isGuest && session.email) {
        callerEmail = session.email;
      }
    }

    const rawRating = typeof body.rating === 'string' ? body.rating : '';
    const rating = (VALID_RATINGS.has(rawRating) ? rawRating : 'good') as
      | 'great'
      | 'good'
      | 'okay'
      | 'needs_work';
    const suggestion = String(body.suggestion || '')
      .trim()
      .slice(0, 1000);
    const userEmail =
      callerEmail ||
      String(body.userEmail || 'anonymous@user.local')
        .trim()
        .slice(0, 160);

    audit.actor = userEmail;
    audit.details = `Survey (${rating})${suggestion ? `: ${suggestion.slice(0, 200)}` : ''}`;

    return jsonEdgeResponse(
      {
        success: true,
        entry: {
          id: `fb_${Date.now()}`,
          rating,
          suggestion,
          userEmail,
          developerMode: Boolean(body.developerMode),
          createdAt: new Date().toISOString(),
        },
      },
      200,
      request,
      undefined,
      env
    );
  });
}
