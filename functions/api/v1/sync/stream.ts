/**
 * বাংলা মন্তব্য: Cloudflare Pages Edge-এ `/api/v1/sync/stream` SSE এন্ডপয়েন্ট।
 * কেবলমাত্র ডেডিকেটেড `SUPREMEAI_SYNC_HUB_URL` কনফিগার করা থাকলে আপস্ট্রিমে ফরওয়ার্ড করে
 * (Python API-তে অযথা 404 স্প্যাম এড়াতে) এবং `retry: 15000` সহ Edge স্ন্যাপশট স্ট্রিম পাঠায়।
 * নিরাপত্তা: URL query string থেকে কখনোই টোকেন গ্রহণ করা হয় না (শুধু হেডার)।
 */
import {
  PagesContext,
  applyCorsHeaders,
  fetchWithTimeout,
  handleCorsPreflight,
  resolveUpstreamOrigin,
} from '../../../_lib/edgeHelpers';

function extractHeaderToken(request: Request): string {
  const authHeader = (request.headers.get('Authorization') || '').trim();
  if (authHeader.startsWith('Bearer ')) return authHeader.slice(7).trim();
  return (request.headers.get('X-SupremeAI-Key') || '').trim();
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);

  const incomingUrl = new URL(request.url);
  const upstreamOrigin = resolveUpstreamOrigin(env);
  const syncHubOrigin = String(env?.SUPREMEAI_SYNC_HUB_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const bearer = extractHeaderToken(request);

  if (
    syncHubOrigin &&
    bearer &&
    !bearer.startsWith('tok_guest_') &&
    !bearer.startsWith('sk-supreme-guest')
  ) {
    try {
      const upstreamUrl = new URL(`${syncHubOrigin}/api/v1/sync/stream`);
      const upstreamRes = await fetchWithTimeout(
        upstreamUrl.toString(),
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${bearer}`,
            'X-SupremeAI-Key': bearer,
            'X-SupremeAI-Device': request.headers.get('X-SupremeAI-Device') || '',
            'X-SupremeAI-Platform': request.headers.get('X-SupremeAI-Platform') || '',
            Accept: 'text/event-stream',
          },
        },
        4500
      );
      if (upstreamRes.ok && upstreamRes.body) {
        const headers = new Headers({
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        applyCorsHeaders(headers, request.headers.get('Origin'), incomingUrl.origin, env);
        return new Response(upstreamRes.body, { status: 200, headers });
      }
    } catch {
      // Fallback to Edge SSE snapshot stream below
    }
  }

  // বাংলা মন্তব্য: `retry: 15000` যোগ করা হয়েছে যাতে স্ন্যাপশট স্ট্রিম বন্ধ হলে ক্লায়েন্ট ১.৫s টাইট লুপে না পড়ে
  const headers = new Headers({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
  });
  applyCorsHeaders(headers, request.headers.get('Origin'), incomingUrl.origin, env);

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(
        encoder.encode(
          `retry: 15000\nevent: connected\ndata: ${JSON.stringify({
            status: bearer ? 'edge-bridge' : 'guest',
            retryMs: 15000,
            serverTimestamp: Date.now(),
          })}\n\n`
        )
      );

      if (bearer && !bearer.startsWith('tok_guest_') && !bearer.startsWith('sk-supreme-guest')) {
        try {
          const prefRes = await fetchWithTimeout(
            `${upstreamOrigin}/api/v1/user/preferences`,
            {
              method: 'GET',
              headers: {
                Authorization: `Bearer ${bearer}`,
                'X-SupremeAI-Key': bearer,
                Accept: 'application/json',
              },
            },
            4500
          );
          if (prefRes.ok) {
            const prefJson = (await prefRes.json().catch(() => null)) as {
              preferences?: Record<string, unknown>;
            } | null;
            const domains = prefJson?.preferences?.__sync_domains;
            if (domains && typeof domains === 'object') {
              for (const envItem of Object.values(domains as Record<string, unknown>)) {
                if (envItem && typeof envItem === 'object') {
                  controller.enqueue(
                    encoder.encode(`event: sync\ndata: ${JSON.stringify(envItem)}\n\n`)
                  );
                }
              }
            }
          }
        } catch {
          // Ignore snapshot fetch failure
        }
      }
      controller.close();
    },
  });

  return new Response(body, { status: 200, headers });
}
