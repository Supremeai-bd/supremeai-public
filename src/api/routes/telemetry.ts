import { Hono } from 'hono';
import type { ApiDeps, ApiEnv } from '../app';
import { relayToEdgeGateway } from '../edgeGatewayRelay';

/**
 * Client error sink — `POST /api/telemetry/client-error` — W1a cut
 * (mirror-decommission, Issue #996 P1.1)।
 *
 * আগে এখানে ৮ KB লিমিট + scrubbing লজিকের একটি কপি ছিল — প্রাইভেট এজ
 * গেটওয়ের হুবহু প্রতিলিপি (cross-repo clone watch-এ রেজিস্টার্ড pair)।
 * কপিটি মোছা হয়েছে; সিঙ্কের একমাত্র কপি এখন গেটওয়েতে। ব্রাউজার রিপোর্টার
 * fire-and-forget পাঠায়, কখনো retry করে না — গেটওয়ে 204/413/405 যা দেয়
 * তাই অবিকৃত ব্রাউজারে পৌঁছায় (relay পাস-থ্রু)।
 */
export function createTelemetryRoutes(deps: ApiDeps = {}): Hono<ApiEnv> {
  const routes = new Hono<ApiEnv>();

  routes.all('/api/telemetry/client-error', (c) => relayToEdgeGateway(c, deps));

  return routes;
}
