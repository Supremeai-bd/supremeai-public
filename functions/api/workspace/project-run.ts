/**
 * Cloudflare Pages Edge entry for `POST /api/workspace/project-run`
 * (docs/HONO_MIGRATION.md; Issue #582। W3: terminal + project-run।)
 *
 * পুরনো Edge gate (46 লাইন) এখন shared Hono route-এর Edge default —
 * honoAdapter; সবসময় `{supported:false, runtimeEnv:'cloudflare-pages-edge',
 * …requires the Node.js Studio Server…}` (কখনোই execute করে না)।
 * Node: `ALLOW_UNSANDBOXED_PROJECT_RUN` env flag + admin identity
 * (workspace guard WeakMap) + stdin-pipe sandbox runner
 * (`src/server/workspaceTerminalNode.ts`) install হয়।
 */
export { onRequestViaHono as onRequest } from '../../_lib/honoAdapter';
