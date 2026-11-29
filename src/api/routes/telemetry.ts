import type { ApiDeps } from '../app';
import { createRelayProxyRoutes } from '../edgeGatewayRelay';
export const createTelemetryRoutes = (deps: ApiDeps = {}) =>
  createRelayProxyRoutes(deps, ['/api/telemetry/client-error']);
