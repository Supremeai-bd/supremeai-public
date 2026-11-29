import type { ApiDeps } from '../app';
import { createRelayProxyRoutes } from '../edgeGatewayRelay';
export const createCaptchaConfigRoutes = (deps: ApiDeps = {}) =>
  createRelayProxyRoutes(deps, ['/api/auth/captcha-config']);
