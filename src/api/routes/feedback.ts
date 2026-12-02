import { Hono } from 'hono';
import { authorizeAdminRequest } from '../../../functions/_lib/edgeHelpers';
import type { ApiDeps, ApiEnv } from '../app';
import { relayToEdgeGateway } from '../edgeGatewayRelay';

/**
 * বাংলা মন্তব্য: W1b / P4 হার্ড-কাট — `/api/feedback` সম্পূর্ণভাবে `supremeai-core-edge` ওয়ার্কারে হোস্ট করা।
 */
export function createFeedbackRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();

  routes.get('/api/feedback', async (c) => {
    const verdict = await authorizeAdminRequest(c.req.raw, c.env ?? {});
    if (!verdict.isAdmin) {
      const status = verdict.hasToken ? 403 : 401;
      const message = verdict.hasToken
        ? 'Administrator elevation is required.'
        : 'Administrator authentication is required.';
      return c.json({ error: message }, status, { 'Cache-Control': 'no-store' });
    }
    return relayToEdgeGateway(c, deps);
  });

  routes.post('/api/feedback', (c) => relayToEdgeGateway(c, deps));

  routes.all('/api/feedback', (c) =>
    c.json({ error: 'Method not allowed' }, 405, { Allow: 'GET, POST' })
  );

  return routes;
}
