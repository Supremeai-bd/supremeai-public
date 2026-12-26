/**
 * Single source of truth for response security headers + the web CSP.
 *
 * Before this module, each serving path invented its own headers:
 * Cloudflare static got a strict nonce CSP via `public/_headers`, Pages
 * Functions got five headers from `functions/_middleware.ts`, and the Node
 * (Express) server set only nosniff/Referrer/Permissions — so XSS and
 * clickjacking defenses silently depended on which host served the app.
 * All three paths now import from here; `public/_headers` carries the same
 * CSP text with the `__CSP_NONCE__` placeholder Vite replaces at build
 * (parity is pinned by securityHeaders.test.ts).
 */

import { DEFAULT_BACKEND_ORIGIN, DEFAULT_WEB_STUDIO_URL } from '../generated/studioContracts';

// বাংলা মন্তব্য: CSP-র platform wildcard গুলো (Render/Pages suffix) SSOT origin থেকে
// derive করা — handwritten src/ ফাইলে deployment host literal রাখা audit guardrail-এ নিষিদ্ধ
// (auditIssuesBatch2 #299), তাই suffix runtime-এ URL থেকে বের করা হয়।
function hostSuffix(origin: string): string {
  try {
    const hostname = new URL(origin).hostname;
    const dot = hostname.indexOf('.');
    return dot > 0 ? hostname.slice(dot + 1) : hostname;
  } catch {
    return origin;
  }
}
const RENDER_HOST_SUFFIX = hostSuffix(DEFAULT_BACKEND_ORIGIN);
const PAGES_HOST_SUFFIX = hostSuffix(DEFAULT_WEB_STUDIO_URL);

export const BASELINE_SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'microphone=(self), camera=(self), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
};

export const HSTS_HEADER_VALUE = 'max-age=63072000; includeSubDomains; preload';

/**
 * Build the Content-Security-Policy for HTML documents.
 *
 * Tightened vs. the previous `connect-src https: wss:` wildcard (which let
 * any https origin receive exfiltrated data): connections are now limited to
 * first-party infrastructure (Render/Pages/Supabase wildcards), GitHub,
 * Google/Firebase APIs, and Turnstile. `img-src`/`media-src` stay broad
 * because the studio legitimately embeds arbitrary remote media/user images.
 * `script-src` keeps the three CDNs that Pyodide/worker runtimes load from
 * plus `'wasm-unsafe-eval'` (required by Pyodide/TensorFlow WASM).
 *
 * @param nonce Per-build CSP nonce injected into the HTML by Vite
 *   (see vite.config.ts createWebCspNoncePlugin). Omit only for documents
 *   that contain no inline script (JSON/API responses must not use this).
 */
export function buildContentSecurityPolicy(nonce?: string): string {
  const noncePart = nonce ? ` 'nonce-${nonce}'` : '';
  return [
    `default-src 'self'`,
    `script-src 'self'${noncePart} 'wasm-unsafe-eval' https://unpkg.com https://cdn.jsdelivr.net https://esm.sh https://challenges.cloudflare.com https://accounts.google.com https://apis.google.com`,
    // Bengali: #1273 — first-party constant <style> blocks (WorkspaceTipsAndSurvey
    // keyframes, admin graph animations) are rendered by React without a nonce,
    // so pin their exact sha256 hashes here. securityHeaders.test.ts recomputes
    // the hashes from source and fails CI if the CSS text drifts.
    `style-src 'self'${noncePart} 'sha256-0dRZQxHL7MSmqiSOAjPf00PKpNgb36G86AKBhnDD3E0=' 'sha256-oqIpuTzO8C5nQrkdEYrTnWkh9ppE+eyFDHCn87xcbF8=' https://fonts.googleapis.com https://accounts.google.com`,
    `font-src 'self' data: https://fonts.gstatic.com`,
    `img-src 'self' data: blob: https:`,
    `media-src 'self' data: blob: https:`,
    `connect-src 'self' https://*.supabase.co https://*.${RENDER_HOST_SUFFIX} https://*.${PAGES_HOST_SUFFIX} https://api.github.com https://github.com https://objects.githubusercontent.com https://*.googleapis.com https://*.firebaseapp.com https://*.firebasedatabase.app https://challenges.cloudflare.com https://accounts.google.com https://apis.google.com wss://*.${RENDER_HOST_SUFFIX} wss://*.${PAGES_HOST_SUFFIX}`,
    `frame-src 'self' blob: data: https://*.firebaseapp.com https://challenges.cloudflare.com https://accounts.google.com`,
    `worker-src 'self' blob:`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self' https://checkout.stripe.com https://github.com https://gitlab.com https://accounts.google.com`,
    `frame-ancestors 'self' vscode-webview:`,
    `upgrade-insecure-requests`,
  ].join('; ');
}
