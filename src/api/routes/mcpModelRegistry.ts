import type { ApiDeps } from '../app';
import { createRelayProxyRoutes } from '../edgeGatewayRelay';
export const createMcpModelRegistryRoutes = (deps: ApiDeps = {}) =>
  createRelayProxyRoutes(deps, ['/api/admin/mcp-models', '/api/admin/mcp-models/*']);
