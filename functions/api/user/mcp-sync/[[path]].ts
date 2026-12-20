/**
 * Cloudflare Pages Edge wrapper — `/api/user/mcp-sync/*`
 * (একক উৎস: `src/api/routes/mcpMemory.ts`)।
 */
import { onRequestViaHono } from '../../../_lib/honoAdapter';

export const onRequest = onRequestViaHono;
