import { Hono } from 'hono';
import { timingSafeEqualStrings } from '../../../functions/_lib/edgeHelpers';
import type { ApiDeps, ApiEnv } from '../app';
import { relayToEdgeGateway } from '../edgeGatewayRelay';

/** W7 hard-cut — `/api/internal/alerts` ইনজেস্ট টোকেন যাচাই করে `supremeai-core-edge`-এ রিলে করে। */
export function createInternalAlertsRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const app = new Hono<ApiEnv>();

  app.all('/api/internal/alerts', async (c) => {
    const authHeader = (c.req.header('Authorization') || '').trim();
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!bearer) {
      return c.json({ error: 'Bearer alert ingest token is required.' }, 401);
    }
    const expected = String(c.env?.ALERT_INGEST_TOKEN || '').trim();
    if (!expected) {
      return c.json({ error: 'ALERT_INGEST_TOKEN is not configured.' }, 503);
    }
    if (!timingSafeEqualStrings(bearer, expected)) {
      return c.json({ error: 'Invalid alert ingest token.' }, 403);
    }
    return relayToEdgeGateway(c, deps);
  });

  return app;
}
