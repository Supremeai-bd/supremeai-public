/**
 * Cloudflare Pages Pages Function for the Live Remote Browser workspace
 * routes — `/api/workspace/browser-live` and every subpath
 * (`/api/workspace/browser-live/sessions`, `/control`, `/saved-sessions`,
 * `/profiles`, `/sessions/:sessionId`, `/saved-sessions/:savedSessionId`, …).
 *
 * Why this file exists (permanent fix, 2026-12): the frontend calls
 * `/api/workspace/browser-live/...`, which is only served by the Node
 * workspace app (`src/api/node.ts` → `routes/browserLive.ts`). The generic
 * `/api/[[path]].ts` proxy forwards to the upstream (edge gateway / core
 * backend), which never serves the workspace route — so the deployed
 * environment answered with a bare 404 ("Live browser request failed
 * (HTTP 404)"). Generic-proxy-first routing can't fix this: the fallback
 * origins do not host the route either.
 *
 * This catch-all Pages function lets the shared Hono app serve the
 * browser-live routes in the edge, the same way the other workspace
 * Pages functions serve theirs (e.g. `terminal.ts`):
 *
 *   export { onRequestViaHono as onRequest } from '../../../_lib/honoAdapter';
 *
 * The route logic (bearer auth, rate limit, SSRF target validation, owner
 * catalog proxying to `/api/browser/automation/*`, 502/404 mapping) is
 * unchanged — it is the exact same code the Node runtime serves.
 */

export { onRequestViaHono as onRequest } from '../../../_lib/honoAdapter';
