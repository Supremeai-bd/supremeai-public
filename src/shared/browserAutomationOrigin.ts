/** Normalize trusted browser-backend configuration before sending a bearer. */
export function normalizeBrowserAutomationOrigin(value: string | undefined): string {
  const raw = (value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (!url.hostname || url.username || url.password || url.search || url.hash) return '';
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    const local = new Set(['localhost', '127.0.0.1', '[::1]']);
    // Render redirects HTTP to HTTPS. Fetch with redirect:'error' must never
    // send a bearer to that first HTTP hop (nor fail on the redirect).
    if (url.protocol === 'http:' && !local.has(url.hostname.toLowerCase())) {
      url.protocol = 'https:';
    }
    return url.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}
