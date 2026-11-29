import type { ApiDeps } from '../app';
import { createRelayProxyRoutes } from '../edgeGatewayRelay';
export const createResearchRoutes = (deps: ApiDeps = {}) =>
  createRelayProxyRoutes(deps, ['/api/research/deep', '/api/research/history', '/api/research/*']);
