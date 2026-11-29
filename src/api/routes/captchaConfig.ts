import type { ApiDeps } from '../app';
import { createRelayProxyRoutes } from '../edgeGatewayRelay';

/** W1 hard-cut — ক্যানোনিক্যাল উৎস: `supremeai-core-edge` (`/api/auth/captcha-config`)। */
export const createCaptchaConfigRoutes = (deps: ApiDeps = {}) =>
  createRelayProxyRoutes(deps, ['/api/auth/captcha-config']);
