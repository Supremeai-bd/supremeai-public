import { Hono } from 'hono';
import { readEnv, type ApiContext, type ApiDeps, type ApiEnv } from '../app';
import { createRelayProxyRoutes, relayToEdgeGateway } from '../edgeGatewayRelay';

function hasAuthCredentials(c: ApiContext): boolean {
  const auth = (c.req.header('Authorization') || '').trim();
  const apiKey = (c.req.header('X-SupremeAI-Key') || c.req.header('X-API-Key') || '').trim();
  return Boolean((auth.startsWith('Bearer ') && auth.slice(7).trim()) || apiKey);
}

interface McpSyncGatewayState {
  clients?: unknown[];
  slug?: string | null;
  vanityEndpoint?: string | null;
  serverEndpoint?: string | null;
  quarantineEnabled?: boolean;
}

async function respondProjectedMcpSyncState(
  c: ApiContext,
  deps: ApiDeps,
  project: (payload: McpSyncGatewayState) => Record<string, unknown>
): Promise<Response> {
  if (!hasAuthCredentials(c)) {
    return c.json({ error: 'Authentication required.' }, 401);
  }
  const origin = (readEnv(c, 'SUPREMEAI_EDGE_GATEWAY_URL') || '').replace(/\/+$/, '');
  if (!origin) {
    return c.json({ error: 'SUPREMEAI_EDGE_GATEWAY_URL is not configured.' }, 503);
  }
  const send = deps.fetch ?? fetch;
  const headers = new Headers({ Accept: 'application/json' });
  const auth = c.req.header('Authorization');
  const key = c.req.header('X-SupremeAI-Key');
  if (auth) headers.set('Authorization', auth);
  if (key) headers.set('X-SupremeAI-Key', key);

  let stateRes: Response;
  try {
    stateRes = await send(`${origin}/api/user/mcp-sync`, { method: 'GET', headers });
  } catch {
    return c.json({ error: 'Edge gateway unreachable.' }, 502);
  }

  if (!stateRes.ok) {
    return new Response(await stateRes.arrayBuffer(), {
      status: stateRes.status,
      headers: { 'Content-Type': stateRes.headers.get('Content-Type') || 'application/json' },
    });
  }

  const payload = ((await stateRes.json().catch(() => ({}))) || {}) as McpSyncGatewayState;
  return c.json(project(payload));
}

function relayAuthenticatedMcpSync(c: ApiContext, deps: ApiDeps): Response | Promise<Response> {
  if (!hasAuthCredentials(c)) {
    return c.json({ error: 'Authentication required.' }, 401);
  }
  return relayToEdgeGateway(c, deps);
}

export const createMcpMemoryRoutes = (deps: ApiDeps = {}): Hono<ApiEnv> => {
  const routes = new Hono<ApiEnv>();

  const handleGetClients = (c: ApiContext) =>
    respondProjectedMcpSyncState(c, deps, (payload) => ({
      success: true,
      clients: Array.isArray(payload.clients) ? payload.clients : [],
      slug: payload.slug ?? null,
      serverEndpoint: payload.serverEndpoint ?? null,
    }));

  routes.get('/api/user/mcp-sync/clients', handleGetClients);
  routes.post('/api/user/mcp-sync/clients', (c) => relayAuthenticatedMcpSync(c, deps));
  routes.delete('/api/user/mcp-sync/clients/:id', (c) => relayAuthenticatedMcpSync(c, deps));

  routes.get('/api/user/mcp-sync/policy', (c) =>
    respondProjectedMcpSyncState(c, deps, (payload) => ({
      success: true,
      quarantineEnabled: Boolean(payload.quarantineEnabled),
    }))
  );

  routes.get('/api/user/mcp-sync/slug', (c) =>
    respondProjectedMcpSyncState(c, deps, (payload) => ({
      success: true,
      slug: payload.slug ?? null,
      vanityEndpoint: payload.vanityEndpoint ?? null,
    }))
  );

  routes.all('/api/user/mcp-sync', (c) => relayAuthenticatedMcpSync(c, deps));

  routes.all('/api/user/mcp-sync/*', (c) => {
    const pathname = new URL(c.req.url).pathname;
    if (c.req.method === 'GET' && pathname === '/api/user/mcp-sync/clients/') {
      return handleGetClients(c);
    }
    return relayAuthenticatedMcpSync(c, deps);
  });

  routes.route(
    '/',
    createRelayProxyRoutes(deps, ['/api/mcp/memory', '/api/mcp/memory/*'])
  );

  return routes;
};
