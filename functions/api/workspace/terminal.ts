/**
 * Cloudflare Pages Edge entry for `POST /api/workspace/terminal`
 * (docs/HONO_MIGRATION.md; Issue #582। W3: terminal + project-run।)
 *
 * পুরনো Edge-শেল (189 লাইন) এখন shared Hono route-এর Edge default —
 * honoAdapter (path-routes + origin allowlist + rate-limit + CORS + ৪০৫)।
 * POST নয় → 405; auth নেই → 401 `{error, exitCode:1}`; Edge shell চলে
 * (help/pwd/whoami/date/echo/health/ping + non-HTTP ping → 200 exitCode:1;
 * অন্য command → 126 requires Node host)। Node: workspace/host shell
 * (`src/server/workspaceTerminalNode.ts`) install হয়।
 */
export { onRequestViaHono as onRequest } from '../../_lib/honoAdapter';
