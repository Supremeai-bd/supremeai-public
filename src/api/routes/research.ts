import { Hono } from 'hono';
import type { ApiDeps, ApiEnv } from '../app';
import { isEdgeGatewayConfigured, relayToEdgeGateway } from '../edgeGatewayRelay';

/**
 * `/api/research/*` — প্রাইভেট এজ গেটওয়ে (`supremeai-core-edge`) রিলে।
 * বাংলা মন্তব্য: `SUPREMEAI_EDGE_GATEWAY_URL` না থাকলে লোকাল/অফলাইন ডেভেলপমেন্টে
 * `GET /api/research/history` খালি তালিকা (`200 []`) দেয়; বাকি রুটগুলো fail-closed `503` দেয়।
 */
export function createResearchRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();

  routes.get('/api/research/history', (c) => {
    if (isEdgeGatewayConfigured(c)) return relayToEdgeGateway(c, deps);
    return c.json([], 200);
  });

  routes.all('/api/research/deep', (c) => relayToEdgeGateway(c, deps));
  routes.all('/api/research/history', (c) => relayToEdgeGateway(c, deps));
  routes.all('/api/research/*', (c) => relayToEdgeGateway(c, deps));

  return routes;
}
