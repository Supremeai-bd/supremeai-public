import type { ApiDeps } from '../app';
import { createRelayProxyRoutes } from '../edgeGatewayRelay';

/** W1 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/telemetry/client-error`)। */
export const createTelemetryRoutes = (deps: ApiDeps = {}) =>
  createRelayProxyRoutes(deps, ['/api/telemetry/client-error']);
