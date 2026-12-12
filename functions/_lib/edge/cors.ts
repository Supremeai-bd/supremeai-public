// বাংলা মন্তব্য (#2114): edgeHelpers.ts ভাঙার অংশ — CORS header নীতি
// (allowed-origin তালিকা, preflight ও response header apply) এখন আলাদা মডিউল।
// পুরনো পাথের importer-রা এখনও `../edgeHelpers` (barrel) থেকেই পায় — zero-diff।

// বাংলা মন্তব্য: Web, Desktop (Windows WebView2 `http://tauri.localhost`), Android Tauri/WebViewAssetLoader, এবং VS Code Webview অরিজিন অনুমোদিত
const DEFAULT_ALLOWED_EDGE_ORIGINS = [
  'https://supremeai-studio.pages.dev',
  'https://supremeai.studio',
  'https://www.supremeai.studio',
  'https://tauri.localhost',
  'http://tauri.localhost',
  'tauri://localhost',
  'https://appassets.androidplatform.net',
  'http://appassets.androidplatform.net',
  'https://ipc.localhost',
  'http://ipc.localhost',
  'capacitor://localhost',
  'ionic://localhost',
];

export function isAllowedEdgeOrigin(
  requestOrigin: string | null | undefined,
  incomingOrigin: string,
  env?: Record<string, string | undefined>
): boolean {
  const clean = String(requestOrigin || '').trim();
  if (!clean) return true;
  if (clean === incomingOrigin) return true;
  if (DEFAULT_ALLOWED_EDGE_ORIGINS.includes(clean)) return true;
  if (
    clean.startsWith('vscode-webview://') ||
    clean.startsWith('tauri://') ||
    clean.startsWith('capacitor://') ||
    clean.startsWith('ionic://')
  ) {
    return true;
  }

  const extra = (env?.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (extra.includes(clean)) return true;

  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase();
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (host === 'localhost' ||
        host === '127.0.0.1' ||
        host === 'tauri.localhost' ||
        host.endsWith('.tauri.localhost') ||
        host === 'appassets.androidplatform.net')
    ) {
      return true;
    }
    if (
      parsed.protocol === 'https:' &&
      (host.endsWith('.supremeai-studio.pages.dev') || host.endsWith('.supremeai.studio'))
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function applyCorsHeaders(
  headers: Headers,
  requestOrigin: string | null | undefined,
  incomingOrigin?: string,
  env?: Record<string, string | undefined>
): void {
  const cleanOrigin = String(requestOrigin || '').trim();
  const baseOrigin = String(incomingOrigin || '').trim();
  const effectiveOrigin = cleanOrigin || baseOrigin;

  headers.set('Vary', 'Origin');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-SupremeAI-Key, X-Admin-Token, X-Admin-StepUp-Token, Accept, Cache-Control, X-Vault-Cookie, X-Turnstile-Token, X-Device-Fingerprint, X-CSRF-Token, X-Request-ID, X-Correlation-ID, Idempotency-Key'
  );
  headers.set(
    'Access-Control-Expose-Headers',
    'X-SupremeAI-Provider, X-SupremeAI-Slot, X-SupremeAI-Tier, X-SupremeAI-Cache'
  );

  if (effectiveOrigin && isAllowedEdgeOrigin(cleanOrigin, baseOrigin, env)) {
    headers.set('Access-Control-Allow-Origin', effectiveOrigin);
    headers.set('Access-Control-Allow-Credentials', 'true');
  } else {
    headers.delete('Access-Control-Allow-Origin');
    headers.delete('Access-Control-Allow-Credentials');
  }
}

export function handleCorsPreflight(
  request: Request,
  env?: Record<string, string | undefined>
): Response {
  const incomingUrl = new URL(request.url);
  const requestOrigin = request.headers.get('Origin');
  const headers = new Headers({ 'Access-Control-Max-Age': '86400' });
  applyCorsHeaders(headers, requestOrigin, incomingUrl.origin, env);
  return new Response(null, { status: 204, headers });
}
