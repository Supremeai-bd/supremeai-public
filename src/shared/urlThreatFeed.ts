/**
 * URLhaus, OpenPhish, and PhishTank reputation lookup for user-supplied navigation targets.
 *
 * This is deliberately separate from the SSRF policy: SSRF asks whether a
 * target is routable; this cache asks whether an exact URL/host is listed as
 * malware or phishing. Feed data stays in process memory, is never persisted
 * or redistributed, refreshes every six hours, and is fail-open when a source
 * is unavailable. Matching normalizes IDNA, case, trailing dots, default
 * ports, and fragments; it never uses substring matching.
 */

export const URLHAUS_FEED_URL = 'https://urlhaus.abuse.ch/downloads/csv_recent/';
export const OPENPHISH_FEED_URL = 'https://openphish.com/feed.txt';
export const PHISHTANK_FEED_URL = 'https://data.phishtank.com/data/online-valid.csv';
export const URL_THREAT_FEED_TTL_MS = 6 * 60 * 60 * 1000;
export const URL_THREAT_FETCH_TIMEOUT_MS = 5_000;

const MAX_FEED_BYTES = 8 * 1024 * 1024;
const URLHAUS_MAX_ENTRIES = 200_000;
const OPENPHISH_MAX_ENTRIES = 50_000;
const PHISHTANK_MAX_ENTRIES = 100_000;
const MAX_THREAT_URL_LENGTH = 2_048;

export class KnownThreatUrlError extends Error {
  readonly code = 'known_threat_url';

  constructor() {
    super('The requested URL is listed in a malware or phishing threat feed.');
    this.name = 'KnownThreatUrlError';
  }
}

export interface UrlThreatFeedSource {
  id: string;
  url: string;
  maxEntries: number;
  parse: (text: string, maxEntries: number) => Set<string>;
}

export interface UrlThreatFeedOptions {
  fetch?: typeof fetch;
  now?: () => number;
  ttlMs?: number;
  timeoutMs?: number;
  feeds?: readonly UrlThreatFeedSource[];
}

interface FeedState {
  entries: Set<string>;
  hosts: Set<string>;
  attemptedAt: number | null;
  lastError: string | null;
  inFlight: Promise<void> | null;
}

const defaultFeeds: readonly UrlThreatFeedSource[] = [
  { id: 'urlhaus', url: URLHAUS_FEED_URL, maxEntries: URLHAUS_MAX_ENTRIES, parse: parseUrlhausCsv },
  {
    id: 'openphish',
    url: OPENPHISH_FEED_URL,
    maxEntries: OPENPHISH_MAX_ENTRIES,
    parse: parseOpenPhish,
  },
  {
    // No PhishTank account key: the public feed permits only a few downloads/day;
    // the shared six-hour TTL keeps this cache instance to at most four refresh attempts/day.
    id: 'phishtank',
    url: PHISHTANK_FEED_URL,
    maxEntries: PHISHTANK_MAX_ENTRIES,
    parse: parsePhishTankCsv,
  },
];

/** Canonical exact-match form; invalid or non-HTTP(S) values remain unknown. */
export function normalizeThreatUrl(rawUrl: string | URL | null | undefined): {
  url: string;
  host: string;
} | null {
  try {
    const raw = String(rawUrl ?? '').trim();
    if (!raw || raw.length > MAX_THREAT_URL_LENGTH) return null;
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;

    // URL handles IDNA/punycode and strips the default port. Explicitly remove
    // a trailing DNS root dot and fragment so both sides compare identically.
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!host) return null;
    parsed.hostname = host;
    parsed.hash = '';
    return { url: parsed.toString(), host };
  } catch {
    return null;
  }
}

function parseCsvRow(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        field += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      fields.push(field);
      field = '';
    } else {
      field += char;
    }
  }
  fields.push(field);
  return fields;
}

function addNormalizedEntry(out: Set<string>, candidate: string, maxEntries: number): void {
  if (out.size >= maxEntries) return;
  const normalized = normalizeThreatUrl(candidate);
  if (normalized) out.add(normalized.url);
}

function parseUrlhausCsv(text: string, maxEntries: number): Set<string> {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const columns = parseCsvRow(trimmed);
    if (columns.length < 3 || columns[0].trim().toLowerCase() === 'id') continue;
    addNormalizedEntry(out, columns[2].trim(), maxEntries);
    if (out.size >= maxEntries) break;
  }
  return out;
}

function parseOpenPhish(text: string, maxEntries: number): Set<string> {
  const out = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const candidate = line.trim();
    if (!candidate || candidate.startsWith('#')) continue;
    addNormalizedEntry(out, candidate, maxEntries);
    if (out.size >= maxEntries) break;
  }
  return out;
}

function parsePhishTankCsv(text: string, maxEntries: number): Set<string> {
  const out = new Set<string>();
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim());
  const header = lines.shift();
  if (!header) throw new Error('PhishTank response did not contain a CSV header.');
  const columns = parseCsvRow(header).map((column) => column.trim().toLowerCase());
  const urlIndex = columns.indexOf('url');
  const verifiedIndex = columns.indexOf('verified');
  const onlineIndex = columns.indexOf('online');
  if (urlIndex < 0 || verifiedIndex < 0 || onlineIndex < 0) {
    throw new Error('PhishTank response did not contain the expected CSV columns.');
  }

  for (const line of lines) {
    const row = parseCsvRow(line);
    if (
      row[verifiedIndex]?.trim().toLowerCase() !== 'yes' ||
      row[onlineIndex]?.trim().toLowerCase() !== 'yes'
    ) {
      continue;
    }
    addNormalizedEntry(out, row[urlIndex]?.trim() ?? '', maxEntries);
    if (out.size >= maxEntries) break;
  }
  return out;
}

function makeState(): FeedState {
  return {
    entries: new Set(),
    hosts: new Set(),
    attemptedAt: null,
    lastError: null,
    inFlight: null,
  };
}

function hostIndex(entries: Set<string>): Set<string> {
  const hosts = new Set<string>();
  for (const entry of entries) {
    const normalized = normalizeThreatUrl(entry);
    if (normalized) hosts.add(normalized.host);
  }
  return hosts;
}

async function readBoundedText(response: Response): Promise<string> {
  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_FEED_BYTES) {
    throw new Error('Threat feed exceeded the response size limit.');
  }

  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > MAX_FEED_BYTES) {
      throw new Error('Threat feed exceeded the response size limit.');
    }
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let byteLength = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > MAX_FEED_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error('Threat feed exceeded the response size limit.');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } finally {
    reader.releaseLock();
  }
}

async function fetchFeedText(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'text/plain,text/csv;q=0.9,*/*;q=0.1',
        'User-Agent':
          'SupremeAI-ThreatFeed/1.0 (URLhaus, OpenPhish, and PhishTank exact-membership; no redistribution)',
      },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Threat feed returned HTTP ${response.status}.`);
    return await readBoundedText(response);
  } finally {
    clearTimeout(timer);
  }
}

/** Create an isolated feed cache. Injection points keep TTL and outage tests hermetic. */
export function createUrlThreatFeed(options: UrlThreatFeedOptions = {}) {
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const now = options.now ?? (() => performance.now());
  const ttlMs = Math.max(1, options.ttlMs ?? URL_THREAT_FEED_TTL_MS);
  const timeoutMs = Math.max(1, options.timeoutMs ?? URL_THREAT_FETCH_TIMEOUT_MS);
  const feeds = options.feeds ?? defaultFeeds;
  const states = new Map<string, FeedState>(feeds.map((feed) => [feed.id, makeState()]));

  async function refreshSource(feed: UrlThreatFeedSource, force: boolean): Promise<void> {
    const state = states.get(feed.id)!;
    const attemptedAt = now();
    if (!force && state.attemptedAt !== null && attemptedAt - state.attemptedAt < ttlMs) {
      return;
    }
    if (state.inFlight) {
      await state.inFlight;
      return;
    }

    // Advance the attempt time before networking so concurrent callers and a
    // failed source cannot create a request storm.
    state.attemptedAt = attemptedAt;
    state.inFlight = (async () => {
      try {
        const text = await fetchFeedText(fetchImpl, feed.url, timeoutMs);
        const entries = feed.parse(text, feed.maxEntries);
        state.entries = entries;
        state.hosts = hostIndex(entries);
        state.lastError = null;
      } catch (error) {
        // Keep the previous snapshot (if any); an empty cache is just unknown.
        state.lastError = error instanceof Error ? error.name : 'FeedError';
      } finally {
        state.inFlight = null;
      }
    })();
    await state.inFlight;
  }

  async function refresh(force = false): Promise<void> {
    try {
      await Promise.all(feeds.map((feed) => refreshSource(feed, force)));
    } catch {
      // Advisory by contract: feed failures never become fetch failures.
    }
  }

  function isKnownThreatCached(rawUrl: string | URL | null | undefined): boolean {
    try {
      const normalized = normalizeThreatUrl(rawUrl);
      if (!normalized) return false;
      for (const state of states.values()) {
        if (state.entries.has(normalized.url) || state.hosts.has(normalized.host)) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  async function isKnownThreat(rawUrl: string | URL | null | undefined): Promise<boolean> {
    try {
      await refresh();
      return isKnownThreatCached(rawUrl);
    } catch {
      return false;
    }
  }

  function snapshot(): Record<
    string,
    { entries: number; hosts: number; ageMs: number | null; error: string | null }
  > {
    const current = now();
    return Object.fromEntries(
      [...states.entries()].map(([id, state]) => [
        id,
        {
          entries: state.entries.size,
          hosts: state.hosts.size,
          ageMs: state.attemptedAt === null ? null : Math.max(0, current - state.attemptedAt),
          error: state.lastError,
        },
      ])
    );
  }

  function reset(): void {
    for (const state of states.values()) {
      state.entries.clear();
      state.hosts.clear();
      state.attemptedAt = null;
      state.lastError = null;
      state.inFlight = null;
    }
  }

  return { refresh, isKnownThreat, isKnownThreatCached, snapshot, reset };
}

const defaultThreatFeed = createUrlThreatFeed();

/** Fetch TTL-expired feeds, then consult the current/stale in-memory snapshot. Never throws. */
export function checkKnownThreatSafe(rawUrl: string | URL | null | undefined): Promise<boolean> {
  return defaultThreatFeed.isKnownThreat(rawUrl).catch(() => false);
}

/** Custom adapters and outages obey the same fail-open contract as the default cache. */
export async function isKnownThreatUrlSafe(
  rawUrl: string | URL | null | undefined,
  checker: (url: string | URL) => Promise<boolean> = checkKnownThreatSafe
): Promise<boolean> {
  try {
    return await checker(rawUrl ?? '');
  } catch {
    return false;
  }
}

/** Throw a typed, safe-to-report error when a URL is known bad; skip local-relative routes. */
export async function assertNotKnownThreatUrl(
  rawUrl: string | URL,
  isLocalRelative = false,
  checker: (url: string | URL) => Promise<boolean> = checkKnownThreatSafe
): Promise<void> {
  if (isLocalRelative) return;
  if (await isKnownThreatUrlSafe(rawUrl, checker)) throw new KnownThreatUrlError();
}

/** Minimal snapshot for diagnostics/tests; threat URLs themselves are never exposed. */
export function getUrlThreatFeedSnapshot() {
  return defaultThreatFeed.snapshot();
}
