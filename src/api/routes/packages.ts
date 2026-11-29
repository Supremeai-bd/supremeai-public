import type { ApiDeps } from '../app';
import { createRelayProxyRoutes } from '../edgeGatewayRelay';

/** W2 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/packages`)। */
export const createPackagesRoutes = (deps: ApiDeps = {}) =>
  createRelayProxyRoutes(deps, ['/api/packages']);
