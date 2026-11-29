import type { ApiDeps } from '../app';
import { createRelayProxyRoutes } from '../edgeGatewayRelay';
export const createPasskeyRoutes = (deps: ApiDeps = {}) =>
  createRelayProxyRoutes(deps, ['/api/auth/passkey/*']);
