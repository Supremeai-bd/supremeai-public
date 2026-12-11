// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  assertNotKnownThreatUrl,
  createUrlThreatFeed,
  KnownThreatUrlError,
  normalizeThreatUrl,
  OPENPHISH_FEED_URL,
  PHISHTANK_FEED_URL,
  URLHAUS_FEED_URL,
} from './urlThreatFeed';

function textResponse(text: string, status = 200): Response {
  return new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

function fixtureFetch(
  overrides: { urlhaus?: string; openphish?: string; phishtank?: string } = {}
) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === URLHAUS_FEED_URL) {
      return textResponse(
        overrides.urlhaus ??
          '# comment\nid,dateadded,url,url_status\n1,2026-01-01,"https://Bad.Example.:443/login#x",online\n'
      );
    }
    if (url === OPENPHISH_FEED_URL) {
      return textResponse(overrides.openphish ?? 'https://phish.example.test/sign-in\n');
    }
    if (url === PHISHTANK_FEED_URL) {
      return textResponse(
        overrides.phishtank ??
          [
            'phish_id,url,phish_detail_url,submission_time,verified,verification_time,online,target',
            '1,"https://tank.example.test/login?return=a,b",https://detail.example/1,2026-01-01T00:00:00Z,yes,2026-01-01T00:00:00Z,yes,"Example, Inc."',
            '2,https://offline.example.test/,https://detail.example/2,2026-01-01T00:00:00Z,yes,2026-01-01T00:00:00Z,no,Example',
            '3,https://unverified.example.test/,https://detail.example/3,2026-01-01T00:00:00Z,no,2026-01-01T00:00:00Z,yes,Example',
          ].join('\n')
      );
    }
    throw new Error(`Unexpected feed URL: ${url}`);
  });
}

describe('URL threat-feed normalization and exact membership', () => {
  it('normalizes IDNA, case, trailing dots, default ports and fragments', () => {
    expect(normalizeThreatUrl('HTTPS://Bäd.Example.:443/login#fragment')).toEqual({
      url: 'https://xn--bd-via.example/login',
      host: 'xn--bd-via.example',
    });
    expect(normalizeThreatUrl('http://Example.test:80')).toEqual({
      url: 'http://example.test/',
      host: 'example.test',
    });
    expect(normalizeThreatUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeThreatUrl('https://user:pass@example.test/')).toBeNull();
  });

  it('matches normalized known-bad URLs and hosts but never substring lookalikes', async () => {
    const fetch = fixtureFetch();
    const feed = createUrlThreatFeed({ fetch: fetch as typeof globalThis.fetch, now: () => 10 });

    expect(await feed.isKnownThreat('https://bad.example/login')).toBe(true);
    expect(await feed.isKnownThreat('https://BAD.EXAMPLE.:443/other/path')).toBe(true);
    expect(await feed.isKnownThreat('https://phish.example.test/another-page')).toBe(true);
    expect(await feed.isKnownThreat('https://tank.example.test/login?return=a,b')).toBe(true);
    expect(await feed.isKnownThreat('https://offline.example.test/')).toBe(false);
    expect(await feed.isKnownThreat('https://unverified.example.test/')).toBe(false);
    expect(await feed.isKnownThreat('https://notbad.example/')).toBe(false);
    expect(await feed.isKnownThreat('https://bad.example.attacker.test/')).toBe(false);
    expect(feed.snapshot().phishtank).toMatchObject({ entries: 1, hosts: 1 });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('fails open when feeds are down and throttles retry attempts for the TTL', async () => {
    const fetch = vi.fn(async () => {
      throw new Error('feed offline');
    });
    let clock = 1_000;
    const feed = createUrlThreatFeed({
      fetch: fetch as typeof globalThis.fetch,
      now: () => clock,
      ttlMs: 100,
    });

    expect(await feed.isKnownThreat('https://unknown.example/')).toBe(false);
    expect(await feed.isKnownThreat('https://unknown.example/again')).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(feed.snapshot().urlhaus.error).toBe('Error');
    expect(feed.snapshot().phishtank.error).toBe('Error');

    clock += 101;
    expect(await feed.isKnownThreat('https://unknown.example/')).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it('keeps the last good snapshot when a refresh fails', async () => {
    const fetch = fixtureFetch();
    let clock = 0;
    const feed = createUrlThreatFeed({
      fetch: fetch as typeof globalThis.fetch,
      now: () => clock,
      ttlMs: 100,
    });
    expect(await feed.isKnownThreat('https://bad.example/')).toBe(true);

    clock = 101;
    fetch.mockImplementation(async (input) => {
      if (String(input) === PHISHTANK_FEED_URL) return textResponse('<html>rate limited</html>');
      throw new Error('network failure');
    });
    expect(await feed.isKnownThreat('https://bad.example/')).toBe(true);
    expect(await feed.isKnownThreat('https://tank.example.test/another')).toBe(true);
    expect(feed.snapshot().urlhaus.error).toBe('Error');
    expect(feed.snapshot().phishtank.error).toBe('Error');
  });

  it('does not fetch the feeds repeatedly for parallel requests', async () => {
    const pending = new Map<string, (response: Response) => void>();
    const fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      return new Promise<Response>((resolve) => pending.set(url, resolve));
    });
    const feed = createUrlThreatFeed({ fetch: fetch as typeof globalThis.fetch, now: () => 1 });
    const first = feed.isKnownThreat('https://bad.example/');
    const second = feed.isKnownThreat('https://bad.example/');
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect([...pending.keys()].sort()).toEqual(
      [OPENPHISH_FEED_URL, PHISHTANK_FEED_URL, URLHAUS_FEED_URL].sort()
    );

    for (const resolveFeed of pending.values()) {
      resolveFeed(textResponse('# empty fixture\n'));
    }
    await Promise.all([first, second]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('throws only for a confirmed known threat and skips local-relative targets', async () => {
    const checker = vi.fn(async () => true);
    await expect(
      assertNotKnownThreatUrl('https://bad.example/', false, checker)
    ).rejects.toBeInstanceOf(KnownThreatUrlError);
    await expect(assertNotKnownThreatUrl('/api/health', true, checker)).resolves.toBeUndefined();
    expect(checker).toHaveBeenCalledTimes(1);
  });
});
