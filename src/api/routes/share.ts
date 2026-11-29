import type { ApiDeps } from '../app';
import { createRelayProxyRoutes } from '../edgeGatewayRelay';
export const createShareRoutes = (deps: ApiDeps = {}) =>
  createRelayProxyRoutes(deps, ['/api/share/generate', '/api/share/artifact', '/api/share/*']);
