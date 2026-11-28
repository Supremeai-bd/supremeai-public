import { Hono } from 'hono';
import {
  authorizeAdminRequest,
  resolveUpstreamOrigin,
  verifyUpstreamSession,
} from '../../../functions/_lib/edgeHelpers';
import { withAdminAudit } from '../../../functions/_lib/adminAudit';
import type { ApiDeps, ApiEnv } from '../app';

type FeedbackRating = 'great' | 'good' | 'okay' | 'needs_work';

interface FeedbackEntry {
  id: string;
  rating: FeedbackRating;
  suggestion: string;
  userEmail: string;
  developerMode: boolean;
  createdAt: string;
}

const VALID_RATINGS = new Set<FeedbackRating>(['great', 'good', 'okay', 'needs_work']);
const MAX_FEEDBACK_ENTRIES = 100;
const feedbackSubmissions: FeedbackEntry[] = [];

/**
 * বাংলা মন্তব্য: একীভূত প্রোডাক্ট ফিডব্যাক রুট (`GET /api/feedback` ও `POST /api/feedback`) —
 * Node ও Cloudflare Edge উভয় রানটাইমে অভিন্ন আচরণ, বাউন্ডেড স্টোর এবং অ্যাডমিন অডিট ট্রেইল।
 */
export function createFeedbackRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();

  routes.get('/api/feedback', async (c) => {
    const env = c.env ?? {};
    if (deps.verifyAdminWebRequest) {
      const localAuth = await deps.verifyAdminWebRequest(c.req.raw);
      if (localAuth.ok) {
        return c.json({ feedback: feedbackSubmissions }, 200, { 'Cache-Control': 'no-store' });
      }
      if (localAuth.status && localAuth.status !== 401) {
        return c.json({ error: localAuth.error || 'Forbidden' }, 403, {
          'Cache-Control': 'no-store',
        });
      }
    }

    const edgeAuth = await authorizeAdminRequest(c.req.raw, env);
    if (!edgeAuth.isAdmin) {
      return c.json(
        {
          error: edgeAuth.hasToken
            ? 'Administrator elevation is required.'
            : 'Administrator authentication is required.',
        },
        edgeAuth.hasToken ? 403 : 401,
        { 'Cache-Control': 'no-store' }
      );
    }

    return c.json({ feedback: feedbackSubmissions }, 200, { 'Cache-Control': 'no-store' });
  });

  routes.post('/api/feedback', async (c) => {
    const request = c.req.raw;
    const env = c.env ?? {};
    return withAdminAudit({ request, env }, async (audit) => {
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
      if (deps.resolveWebCallerEmail) {
        callerEmail = await deps.resolveWebCallerEmail(request);
      }
      if (
        !callerEmail &&
        !deps.fetch &&
        (request.headers.get('Authorization') || request.headers.get('X-SupremeAI-Key'))
      ) {
        const session = await verifyUpstreamSession(request, resolveUpstreamOrigin(env));
        if (session.valid && !session.isGuest && session.email) {
          callerEmail = session.email;
        }
      }

      const rawRating = typeof body.rating === 'string' ? (body.rating as FeedbackRating) : 'good';
      const rating: FeedbackRating = VALID_RATINGS.has(rawRating) ? rawRating : 'good';
      const suggestion = String(body.suggestion || '')
        .trim()
        .slice(0, 1000);
      const userEmail =
        callerEmail ||
        String(body.userEmail || 'anonymous@user.local')
          .trim()
          .slice(0, 160);

      const entry: FeedbackEntry = {
        id: `fb_${Date.now()}`,
        rating,
        suggestion,
        userEmail,
        developerMode: Boolean(body.developerMode),
        createdAt: new Date().toISOString(),
      };
      feedbackSubmissions.unshift(entry);
      if (feedbackSubmissions.length > MAX_FEEDBACK_ENTRIES) {
        feedbackSubmissions.length = MAX_FEEDBACK_ENTRIES;
      }

      const details = `Survey (${rating})${suggestion ? `: ${suggestion.slice(0, 200)}` : ''}`;
      audit.actor = userEmail;
      audit.details = details;
      deps.recordWebAudit?.(
        userEmail,
        'PRODUCT_FEEDBACK',
        `Survey (${rating})`,
        suggestion || 'Quick pulse rating submitted'
      );

      return new Response(JSON.stringify({ success: true, entry }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    });
  });

  routes.all('/api/feedback', (c) =>
    c.json({ error: 'Method not allowed' }, 405, { Allow: 'GET, POST' })
  );

  return routes;
}
