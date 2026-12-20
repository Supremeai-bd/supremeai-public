/**
 * Cloudflare Pages Edge entry for `/api/workspace/home-relay`
 * (docs/HONO_MIGRATION.md; Issue #582। W4: home-relay।)
 *
 * পুরনো ৪০৭-লাইনের Edge হ্যান্ডলার এখন shared Hono route-এ
 * (`src/api/routes/workspaceHomeRelay.ts`) — Edge ও Node দুটোই একই কোড
 * চালায়; Edge এখন honoAdapter one-liner। gateway relay + Supabase RLS path
 * + per-user enqueue limit অপরিবর্তিত।
 */
export { onRequestViaHono as onRequest } from '../../_lib/honoAdapter';
