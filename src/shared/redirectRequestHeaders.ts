/** বাংলা মন্তব্য: cross-origin redirect-এ session ও token header বাদ দিতে Node/Edge উভয়েই এটি ব্যবহার করে। */
const SENSITIVE_REDIRECT_HEADERS = new Set([
  'authorization',
  'cookie',
  'cookie2',
  'origin',
  'referer',
  'proxy-authorization',
  'x-supremeai-key',
  'x-supremeai-webhook-secret',
  'x-vault-cookie',
  'x-api-key',
  'x-admin-token',
  'x-admin-stepup-token',
]);

export function stripSensitiveHeadersOnCrossOriginRedirect(
  init: RequestInit,
  fromOrigin: string,
  toOrigin: string
): RequestInit {
  if (!init.headers || fromOrigin === toOrigin) return init;
  const source = new Headers(init.headers);
  const cleaned = new Headers();
  source.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (SENSITIVE_REDIRECT_HEADERS.has(lower) || lower.includes('token')) return;
    cleaned.set(key, value);
  });
  return { ...init, headers: cleaned };
}
