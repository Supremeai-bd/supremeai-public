import { Hono } from 'hono';
import { CANONICAL_SERVER_MODELS, DEFAULT_MODEL_ID } from '../../shared/platformCatalog';
import type { ApiDeps, ApiEnv } from '../app';

// বাংলা মন্তব্য: Node পুরনো cached gateway callback দেয়; Edge callback দেয় না, তাই network ছাড়াই catalog ফেরে।
export function createModelsRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();
  routes.get('/api/models', async (c) => {
    let remote: Record<string, unknown> | null = null;
    for (const path of ['/api/v1/models', '/v1/models']) {
      try {
        const data = await deps.fetchGatewayJson?.(path);
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          remote = data as Record<string, unknown>;
          break;
        }
      } catch {
        // বাংলা মন্তব্য: /api/v1/models না থাকলে canonical /v1/models-এ ফলব্যাক, তাও না হলে canonical catalog।
      }
    }
    let remoteModels: Record<string, unknown> | null = null;
    if (remote?.models && typeof remote.models === 'object' && !Array.isArray(remote.models)) {
      remoteModels = remote.models as Record<string, unknown>;
    } else if (Array.isArray(remote?.data)) {
      const mapped: Record<string, unknown> = {};
      for (const item of remote.data) {
        if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
          mapped[(item as { id: string }).id] = item;
        }
      }
      if (Object.keys(mapped).length > 0) remoteModels = mapped;
    }
    const hasRemoteMap = Boolean(remoteModels);
    return c.json({
      models: hasRemoteMap
        ? { ...CANONICAL_SERVER_MODELS, ...remoteModels }
        : CANONICAL_SERVER_MODELS,
      defaultModel:
        (hasRemoteMap && (remote?.defaultModel || remote?.default_model)) || DEFAULT_MODEL_ID,
      source: hasRemoteMap
        ? 'gateway+canonical'
        : deps.fetchGatewayJson
          ? 'canonical'
          : 'edge-studio',
    });
  });
  // বাংলা মন্তব্য: Hono GET থেকে HEAD সামলায়; অন্য method-এ Edge-এর বিদ্যমান 405 রাখা।
  routes.all('/api/models', (c) =>
    c.json({ error: 'Method not allowed' }, 405, { Allow: 'GET, HEAD' })
  );
  return routes;
}
