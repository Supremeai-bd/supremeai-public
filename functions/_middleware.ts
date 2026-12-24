/**
 * Applies the same baseline security headers to every Pages Function response
 * that `public/_headers` applies to static assets.
 *
 * The response body is passed through as a stream, so SSE endpoints
 * (`/api/v1/stream/chat`, `.../stream`) keep working.
 */

import type { PagesContext } from './_lib/edgeHelpers';
import { BASELINE_SECURITY_HEADERS, HSTS_HEADER_VALUE } from '../src/shared/securityHeaders';

/** Shapes used by Pages Functions middleware (not yet exported by the lib). */
interface MiddlewareContext extends PagesContext {
  next: () => Promise<Response>;
}

// বাংলা মন্তব্য: baseline + HSTS এখন shared policy থেকে (Node/_headers-এর সাথে parity)।
// CSP এখানে বসানো হয় না: এই middleware মূলত API JSON stream করে, আর nonce ছাড়া
// policy inline-script-ওয়ালা HTML (যেমন OAuth popup) ভেঙে দিত; static ডকুমেন্টের
// CSP আসে public/_headers থেকে, যার টেক্সট shared policy-র সাথে test-এ pin করা।
const SECURITY_HEADERS: Record<string, string> = {
  ...BASELINE_SECURITY_HEADERS,
  'Strict-Transport-Security': HSTS_HEADER_VALUE,
};

export async function onRequest(context: MiddlewareContext): Promise<Response> {
  const response = await context.next();
  const headers = new Headers(response.headers);

  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
