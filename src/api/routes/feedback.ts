import { Hono } from 'hono';
import type { ApiDeps, ApiEnv } from '../app';
import { relayToEdgeGateway } from '../edgeGatewayRelay';

export function createFeedbackRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  routes.all('/api/feedback', async (c) => {
    const relayed = await relayToEdgeGateway(c, deps);
    if (relayed) return relayed;
    return c.json({ error: 'SUPREMEAI_EDGE_GATEWAY_URL is not configured.' }, 503);
  });
  return routes;
}
