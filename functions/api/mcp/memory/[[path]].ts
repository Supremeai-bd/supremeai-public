/**
 * Cloudflare Pages Edge wrapper — `/api/mcp/memory` ও `/api/mcp/memory/:token`
 * (একক উৎস: `src/api/routes/mcpMemory.ts`)।
 */
import { onRequestViaHono } from '../../../_lib/honoAdapter';

export const onRequest = onRequestViaHono;
