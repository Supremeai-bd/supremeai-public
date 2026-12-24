/**
 * Node adapter — Hono API-কে চলমান Express সার্ভারে mount করা।
 *
 * মাইগ্রেশন চলাকালীন Express-ই Node-এর হোস্ট থাকছে (Vite middleware, বাকি
 * পুরনো রুট)। শুধু Hono-তে সরানো পাথগুলো (`listApiPaths`) এখানে mount হয়;
 * বাকি সব আগের মতো Express-এ যায়। সব রুট সরানো শেষ হলে Express বাদ দিয়ে
 * সরাসরি `@hono/node-server`-এর `serve()` ব্যবহার করা যাবে।
 *
 * ⚠️ ক্রম গুরুত্বপূর্ণ: এটা `express.json()`-এর **আগে** mount করতে হবে,
 * নইলে body stream আগেই পড়া হয়ে যায় আর Hono খালি body পায়। কিন্তু body-না-পড়া
 * guard (write-flood rate-limit) Hono-র **আগে** থাকতে হবে — নইলে Hono রুটগুলো সেই
 * সুরক্ষা ছাড়াই চলে (Issue #591 অডিটে পাওয়া ফাঁক)। WAF IP-blocklist `isBlocked` দিয়ে আসে।
 */

import type { Express, Request, Response } from 'express';
import { getRequestListener } from '@hono/node-server';
import type { Hono } from 'hono';
import { createApiApp, listApiPaths, type ApiBindings, type ApiDeps, type ApiEnv } from './app';
import { nodeSyncBackend } from '../server/syncHub';
import { nodeChatBackend } from '../server/chatNodeBackend';
import {
  nodeBrowserLiveDeps,
  nodeBrowserProxyDeps,
  nodeBrowserSchedulesDeps,
  nodeWorkspaceDeps,
} from '../server/workspaceNodeDeps';
import { nodeWorkspaceTerminalDeps } from '../server/workspaceTerminalNode';
import { nodeAdminIncidentsDeps } from '../server/adminIncidentsNodeDeps';
import { nodeControlPlaneDeps } from '../server/controlPlaneNodeDeps';
import { nodeAdminSecurityDeps, nodeAdminToolAccessDeps } from '../server/adminSecurityNodeDeps';
import { nodeAdminAgentRulesDeps } from '../server/adminAgentRulesNodeDeps';
import { nodeAdminCustomersDeps, nodeAdminPlatformDeps } from '../server/adminPlatformNodeDeps';
import { nodeAdminProvidersDeps } from '../server/adminProvidersNodeDeps';
import { nodeAdminSystemDeps } from '../server/adminSystemNodeDeps';
import { nodeAdminDbGovernanceDeps } from '../server/adminDbGovernanceNodeDeps';

export interface MountApiOptions {
  api?: Hono<ApiEnv>;
  fetch?: ApiDeps['fetch'];
  fetchGatewayJson?: ApiDeps['fetchGatewayJson'];
  getPlatformConfig?: ApiDeps['getPlatformConfig'];
  getLlmLatencySnapshot?: ApiDeps['getLlmLatencySnapshot'];
  openTtsSocket?: ApiDeps['openTtsSocket'];
  synthesizeCloudTts?: ApiDeps['synthesizeCloudTts'];
  /** ডিফল্ট `nodeSyncBackend` — `registerPreferencesRoutes` পরে আসল hub বসায় (late binding)। */
  syncBackend?: ApiDeps['syncBackend'];
  /**
   * ডিফল্ট `nodeChatBackend` — `registerStreamRoutes` আসল ctx দিয়ে install করে
   * (late binding; syncHub-এর মতোই)। না বসলে proxy 503 — Edge-রেলে পড়ে নয়,
   * কারণ Node-এ governance বাধ্যতামূলক।
   */
  chatBackend?: ApiDeps['chatBackend'];
  /**
   * ডিফল্ট `nodeWorkspaceDeps` — `installWorkspaceNodeDeps` (server.ts startServer)
   * ফিল্ডগুলো ভরে (late binding; chat-এর মতোই)।
   */
  workspace?: ApiDeps['workspace'];
  browserProxy?: ApiDeps['browserProxy'];
  browserSchedules?: ApiDeps['browserSchedules'];
  browserLive?: ApiDeps['browserLive'];
  terminal?: ApiDeps['terminal'];
  /**
   * `/api/admin/incidents` (W5): default holder `nodeAdminIncidentsDeps` — installed
   * by server.ts startServer (auth guard adapter + resolveAuditActor + recordAudit,
   * late binding like syncBackend). Empty until install => auth-less (unit harness).
   */
  adminIncidents?: ApiDeps['adminIncidents'];
  /**
   * `/api/admin/control-plane` তিনটি লোকাল রাউট (W5): ডিফল্ট holder
   * `nodeControlPlaneDeps` — `registerControlPlaneRoutes` (server.ts L566) install
   * করে (auth + audit + TOTP + federation defer, late binding)। খালি থাকলে auth-less।
   */
  controlPlane?: ApiDeps['controlPlane'];
  /** W6 admin security + tool-access holders (server.ts install করে)। */
  adminSecurity?: ApiDeps['adminSecurity'];
  adminToolAccess?: ApiDeps['adminToolAccess'];
  /** OA-002 agent-rules holder (server.ts install করে)। */
  adminAgentRules?: ApiDeps['adminAgentRules'];
  /** W7 admin customers + platform holders (server.ts install করে)। */
  adminCustomers?: ApiDeps['adminCustomers'];
  adminPlatform?: ApiDeps['adminPlatform'];
  /** W8 admin providers holder (server.ts install করে)। */
  adminProviders?: ApiDeps['adminProviders'];
  /** W9 admin system holder (server.ts install করে)। */
  adminSystem?: ApiDeps['adminSystem'];
  /** W10 admin DB governance holder (server.ts install করে)। */
  adminDbGovernance?: ApiDeps['adminDbGovernance'];
  /** ডিফল্ট `process.env` — হ্যান্ডলার `readEnv()` দিয়ে পড়ে। */
  env?: ApiBindings;
  /**
   * বাংলা মন্তব্য: Node-এর in-memory WAF IP-blocklist। Express রুটগুলো আগে থেকেই
   * `isIpBlocked` দেখত; Hono-তে সরানো রুট যেন সেই সুরক্ষা না হারায়, তাই mount-স্তরে।
   */
  isBlocked?: (req: Request) => boolean;
}

export const WAF_BLOCKED_ERROR = 'Request rejected by platform WAF IP blacklist.';

export function mountApiOnExpress(app: Express, options: MountApiOptions = {}): string[] {
  // বাংলা মন্তব্য: callback না থাকলেও Node-এর canonical source রাখা; Edge-এর source আলাদা থাকে।
  const api =
    options.api ??
    createApiApp({
      fetch: options.fetch,
      fetchGatewayJson: options.fetchGatewayJson ?? (async () => null),
      getPlatformConfig: options.getPlatformConfig,
      getLlmLatencySnapshot: options.getLlmLatencySnapshot,
      openTtsSocket: options.openTtsSocket,
      synthesizeCloudTts: options.synthesizeCloudTts,
      // বাংলা মন্তব্য: Node সবসময় reverse proxy-র পেছনে — যাচাই করা forwarded host বিশ্বাসযোগ্য
      trustForwardedHost: true,
      syncBackend: options.syncBackend ?? nodeSyncBackend,
      // বাংলা মন্তব্য: Node-এর /api/chat backend — registerStreamRoutes install করে;
      // Edge (honoAdapter) এটা পায় না → core relay।
      chatBackend: options.chatBackend ?? nodeChatBackend,
      workspace: options.workspace ?? nodeWorkspaceDeps,
      browserProxy: options.browserProxy ?? nodeBrowserProxyDeps,
      browserSchedules: options.browserSchedules ?? nodeBrowserSchedulesDeps,
      browserLive: options.browserLive ?? nodeBrowserLiveDeps,
      terminal: options.terminal ?? nodeWorkspaceTerminalDeps,
      // W5: holder — server.ts startServer install করে (late binding; খালি থাকলেও
      // route mount থাকে, auth ফিল্ড প্রতি request-এ পড়া হয়)।
      adminIncidents: options.adminIncidents ?? nodeAdminIncidentsDeps,
      controlPlane: options.controlPlane ?? nodeControlPlaneDeps,
      adminSecurity: options.adminSecurity ?? nodeAdminSecurityDeps,
      adminToolAccess: options.adminToolAccess ?? nodeAdminToolAccessDeps,
      adminAgentRules: options.adminAgentRules ?? nodeAdminAgentRulesDeps,
      adminCustomers: options.adminCustomers ?? nodeAdminCustomersDeps,
      adminPlatform: options.adminPlatform ?? nodeAdminPlatformDeps,
      adminProviders: options.adminProviders ?? nodeAdminProvidersDeps,
      adminSystem: options.adminSystem ?? nodeAdminSystemDeps,
      adminDbGovernance: options.adminDbGovernance ?? nodeAdminDbGovernanceDeps,
      // বাংলা মন্তব্য: Node-ই transcribe/avatar-এর upstream; নিজের কাছে relay নয়
      selfIsUpstream: true,
    });
  const env = options.env ?? (process.env as ApiBindings);
  const paths = listApiPaths(api);
  if (paths.length === 0) return paths;

  const listener = getRequestListener((request) => api.fetch(request, env));
  app.all(paths, (req: Request, res: Response) => {
    if (options.isBlocked?.(req)) {
      res.status(403).json({ error: WAF_BLOCKED_ERROR });
      return;
    }
    // বাংলা মন্তব্য: listener নিজেই error ধরে 500 দেয়; promise ফেলে রাখা নিরাপদ
    void listener(req, res);
  });
  return paths;
}
