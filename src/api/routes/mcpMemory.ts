import type { ApiDeps } from '../app';
import { createRelayProxyRoutes } from '../edgeGatewayRelay';
export const createMcpMemoryRoutes = (deps: ApiDeps = {}) =>
  createRelayProxyRoutes(deps, ['/api/mcp/memory', '/api/mcp/memory/*', '/api/user/mcp-sync', '/api/user/mcp-sync/*']);
