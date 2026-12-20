/**
 * Cloudflare Pages Edge wrapper — `/api/auth/passkey/*` (একক উৎস: `src/api/routes/passkey.ts`)।
 */
import { onRequestViaHono } from '../../../_lib/honoAdapter';

export const onRequest = onRequestViaHono;
