import { Hono } from 'hono';
import { authorizeAdminRequest } from '../../../functions/_lib/edgeHelpers';
import type { ApiDeps, ApiEnv } from '../app';
import { relayToEdgeGateway } from '../edgeGatewayRelay';

/**
 * বাংলা মন্তব্য: W1 হার্ড-কাট — `/api/feedback` এখন `supremeai-core-edge` ওয়ার্কারে হোস্ট করা।
 * অ্যাডমিন-শুধু `GET /api/feedback` রিকোয়েস্টে গেটওয়ে কলের আগেই দ্রুত RBAC গার্ড রাখা হয়েছে।
 */
export function createFeedbackRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();

  routes.get('/api/feedback', async (c) => {
    const env = c.env ?? {};
    if (deps.verifyAdminWebRequest) {
      const localAuth = await deps.verifyAdminWebRequest(c.req.raw);
      if (!localAuth.ok && localAuth.status && localAuth.status !== 401) {
        return c.json({ error: localAuth.error || 'Forbidden' }, 403, {
          'Cache-Control': 'no-store',
        });
      }
      if (localAuth.ok) {
        return relayToEdgeGateway(c, deps);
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
    return relayToEdgeGateway(c, deps);
  });

  routes.post('/api/feedback', (c) => relayToEdgeGateway(c, deps));

  routes.all('/api/feedback', (c) =>
    c.json({ error: 'Method not allowed' }, 405, { Allow: 'GET, POST' })
  );

  return routes;
}
