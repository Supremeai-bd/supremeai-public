import { Hono } from 'hono';
import type { ApiDeps, ApiEnv } from '../app';
import { relayToEdgeGateway } from '../edgeGatewayRelay';

export function createMcpMemoryRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  const relay = async (c: any) => {
    const relayed = await relayToEdgeGateway(c, deps);
    if (relayed) return relayed;
    return c.json({ error: 'SUPREMEAI_EDGE_GATEWAY_URL is not configured.' }, 503);
  };
  routes.all('/api/mcp/memory', relay);
  routes.all('/api/mcp/memory/*', relay);
  routes.all('/api/user/mcp-sync', relay);
  routes.all('/api/user/mcp-sync/*', relay);
  return routes;
}
