import type { ApiDeps } from '../app';
import { createRelayProxyRoutes } from '../edgeGatewayRelay';
export const createFeedbackRoutes = (deps: ApiDeps = {}) =>
  createRelayProxyRoutes(deps, ['/api/feedback']);
