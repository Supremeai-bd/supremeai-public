import type { ApiDeps } from '../app';
import { createRelayProxyRoutes } from '../edgeGatewayRelay';

/** W3 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/share/*`)। */
export const createShareRoutes = (deps: ApiDeps = {}) =>
  createRelayProxyRoutes(deps, [
    '/api/share/:id',
    '/api/share/artifact',
    '/api/share/generate',
    '/api/share/*',
  ]);
