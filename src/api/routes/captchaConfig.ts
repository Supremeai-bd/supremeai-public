import { Hono } from 'hono';
import type { ApiDeps, ApiEnv } from '../app';
import { relayToEdgeGateway } from '../edgeGatewayRelay';

/**
 * GET /api/auth/captcha-config — W1a cut (mirror-decommission, Issue #996 P1.1)।
 *
 * আগে এখানে Turnstile env-পড়ার লজিকের একটি কপি বাস করত (প্রাইভেট এজ
 * গেটওয়ের হুবহু প্রতিলিপি — cross-repo clone watch-এ রেজিস্টার্ড pair)।
 * কপিটি মোছা হয়েছে; রুট এখন edge-gateway-relay-তে সোপা দেয় — লজিকের
 * একমাত্র কপি প্রাইভেট গেটওয়েতে (`supremeai-core-edge`)।
 * যাচাই: গেটওয়ের নিজস্ব স্যুট — infrastructure/edge-gateway (app.test.ts)।
 */
export function createCaptchaConfigRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();

  routes.all('/api/auth/captcha-config', (c) => relayToEdgeGateway(c, deps));

  return routes;
}
