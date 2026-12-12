import { normalizeProxyInputUrl } from '../../../stores/useWorkspaceStore';
import { safeStorage } from '../../../utils/safeStorage';

export interface BrowserBookmark {
  id: string;
  label: string;
  url: string;
}

export const BROWSER_BOOKMARKS_STORAGE_KEY = 'supremeai_browser_bookmarks_v1';

function deriveBookmarkLabel(url: string, explicitLabel?: string): string {
  const cleaned = (explicitLabel || '').trim();
  if (cleaned) return cleaned.slice(0, 48);
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, '') || url;
  } catch {
    return url.slice(0, 40);
  }
}

export function loadBrowserBookmarks(): BrowserBookmark[] {
  try {
    const raw = safeStorage.getItem(BROWSER_BOOKMARKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is BrowserBookmark =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.url === 'string' &&
          item.url.trim().length > 0
      )
      .map((item) => ({
        id: item.id,
        label: deriveBookmarkLabel(item.url, item.label),
        url: item.url.trim(),
      }));
  } catch {
    return [];
  }
}

export function saveBrowserBookmarks(bookmarks: BrowserBookmark[]): void {
  try {
    safeStorage.setItem(BROWSER_BOOKMARKS_STORAGE_KEY, JSON.stringify(bookmarks));
  } catch {
    // Ignore quota or storage restriction errors
  }
}

export function upsertBrowserBookmark(
  bookmarks: BrowserBookmark[],
  rawUrl: string,
  explicitLabel?: string
): BrowserBookmark[] {
  const normalized = normalizeProxyInputUrl(rawUrl);
  if (!normalized) return bookmarks;
  const label = deriveBookmarkLabel(normalized, explicitLabel);
  const existingIdx = bookmarks.findIndex((b) => b.url === normalized);
  if (existingIdx >= 0) {
    const next = [...bookmarks];
    next[existingIdx] = { ...next[existingIdx], label };
    saveBrowserBookmarks(next);
    return next;
  }
  const next = [
    ...bookmarks,
    {
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label,
      url: normalized,
    },
  ];
  saveBrowserBookmarks(next);
  return next;
}

export function removeBrowserBookmark(
  bookmarks: BrowserBookmark[],
  urlOrId: string
): BrowserBookmark[] {
  const next = bookmarks.filter((b) => b.id !== urlOrId && b.url !== urlOrId);
  saveBrowserBookmarks(next);
  return next;
}

// বাংলা মন্তব্য: HTTP error মানেই bot challenge নয়; নিশ্চিত কারণ না থাকলে অনুমান দেখাব না।
export function classifyBrowserResponse(
  statusCode: number | null,
  url: string,
  html: string
): 'challenge' | 'rate-limited' | 'forbidden' | 'bad-request' | null {
  if (
    /\/sorry\/|\/cdn-cgi\/challenge-platform/i.test(url) ||
    /anomaly-modal|g-recaptcha|Our systems have detected unusual traffic/i.test(html)
  )
    return 'challenge';
  if (statusCode === 429) return 'rate-limited';
  if (statusCode === 403) return 'forbidden';
  if (statusCode === 400) return 'bad-request';
  return null;
}
