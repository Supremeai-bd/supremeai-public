import type { Express, Request, Response } from 'express';
import { resolveEdgeGatewayOrigin } from '../../../functions/_lib/edgeHelpers';
import type { AgentExecuteResponse } from '../../shared/agentTypes';
import { AGENT_EXECUTE_TIMEOUT_MS, clampPositiveTimeoutMs } from '../../utils/longTaskRuntime';
import { routeRateLimit } from '../routeRateLimit';

export interface AgentExecuteContext {
  isIpBlocked: (req: Request) => boolean;
  // বাংলা মন্তব্য: অটোনোমাস এজেন্ট রিকোয়েস্টে অনুমোদিত ব্যবহারকারী যাচাইয়ের হুক
  resolveAuthenticatedEmail?: (req: Request) => Promise<string | null>;
  safeFetchWithRedirectCheck?: (
    initialUrl: string | URL,
    init?: RequestInit,
    isLocalRelative?: boolean,
    maxRedirects?: number
  ) => Promise<globalThis.Response>;
  fetchImpl?: typeof fetch;
}

/**
 * বাংলা মন্তব্য: W5 হার্ড-কাট — অটোনোমাস এজেন্ট টুল-লুপ এখন এককভাবে `supremeai-core-edge`
 * (`/api/agent/execute`) ওয়ার্কারে চলে। লোকাল Node স্টুডিওতে WAF ও সেশন গার্ডের পরে এজ গেটওয়েতে
 * রিলে করা হয়, আর গেটওয়ে আনসেট থাকলে গ্রেসফুল `fallback_chat` ফেরত দেওয়া হয়।
 */
export function registerAgentExecuteRoutes(app: Express, ctx: AgentExecuteContext): void {
  const agentRateLimit = routeRateLimit(30);
  const fetchImpl = ctx.fetchImpl ?? fetch;

  app.post('/api/agent/execute', agentRateLimit, async (req: Request, res: Response) => {
    try {
      if (ctx.isIpBlocked(req)) {
        res.status(403).json({ error: 'Request rejected by platform WAF IP blacklist.' });
        return;
      }

      if (ctx.resolveAuthenticatedEmail) {
        const callerEmail = await ctx.resolveAuthenticatedEmail(req);
        if (!callerEmail) {
          res
            .status(401)
            .json({ error: 'Authentication is required for autonomous agent execution.' });
          return;
        }
      }

      const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      if (!rawPrompt) {
        res.status(400).json({ error: 'prompt is required.' });
        return;
      }

      const edgeOrigin = resolveEdgeGatewayOrigin(
        process.env as Record<string, string | undefined>
      );
      if (!edgeOrigin) {
        const fallback: AgentExecuteResponse = {
          status: 'fallback_chat',
          reason: 'no_gemini_key',
        };
        res.json(fallback);
        return;
      }

      const headers = new Headers({
        'Content-Type': 'application/json',
        Accept: 'application/json',
      });
      for (const name of ['authorization', 'x-supremeai-key', 'cookie']) {
        const val = req.header(name);
        if (val) headers.set(name, val);
      }

      const timeoutMs = clampPositiveTimeoutMs(
        process.env.SUPREMEAI_AGENT_TIMEOUT_MS,
        AGENT_EXECUTE_TIMEOUT_MS
      );
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      const onClose = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.on('close', onClose);

      try {
        const upstream = await fetchImpl(`${edgeOrigin}/api/agent/execute`, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify(req.body ?? {}),
        });
        const text = await upstream.text();
        if (!res.writableEnded) {
          res
            .status(upstream.status)
            .type(upstream.headers.get('content-type') || 'application/json')
            .send(text);
        }
      } catch {
        if (res.writableEnded) return;
        res
          .status(timedOut ? 504 : 502)
          .json({ error: timedOut ? 'Agent execution timed out.' : 'Edge gateway unreachable.' });
      } finally {
        clearTimeout(timer);
        res.off('close', onClose);
      }
    } catch {
      if (!res.writableEnded) {
        res.status(502).json({ error: 'Edge gateway unreachable.' });
      }
    }
  });
}
