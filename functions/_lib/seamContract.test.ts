/**
 * functions/_lib/seamContract.test.ts
 * à¦¬à¦¾à¦‚à¦²à¦¾ à¦®à¦¨à§à¦¤à¦¬à§à¦¯ (#810): à¦ªà¦¾à¦¬à¦²à¦¿à¦• Pages relay-à¦à¦° edge_to_gateway seam à¦šà§à¦•à§à¦¤à¦¿-à¦Ÿà§‡à¦¸à§à¦Ÿ â€”
 * à¦ªà§à¦°à¦¾à¦‡à¦­à§‡à¦Ÿ à¦à¦œ `infrastructure/edge-gateway/src/seamContract.test.ts`-à¦à¦° à¦ªà¦¾à¦¬à¦²à¦¿à¦• à¦®à¦¿à¦°à¦°à¥¤
 * à¦à¦• à¦®à§à¦¯à¦¾à¦Ÿà§à¦°à¦¿à¦•à§à¦¸, à¦¦à§à¦‡ à¦ªà¦¾à¦¶à§‡ à¦…à§à¦¯à¦¾à¦¸à¦¾à¦°à§à¦Ÿ (#1872 doctrine): `config/edge-backend-seam-contract.json`
 * à¦¹à¦²à§‹ à¦à¦•à¦®à¦¾à¦¤à§à¦° à¦¸à¦¤à§à¦¯-à¦¸à§‚à¦¤à§à¦° â€” à¦à¦‡ à¦Ÿà§‡à¦¸à§à¦Ÿ à¦®à§à¦¯à¦¾à¦Ÿà§à¦°à¦¿à¦•à§à¦¸ à¦¥à§‡à¦•à§‡à¦‡ allow/deny/stamp/strip à¦ªà¦¡à¦¼à§‡;
 * à¦®à§à¦¯à¦¾à¦Ÿà§à¦°à¦¿à¦•à§à¦¸ à¦¬à¦¦à¦²à¦¾à¦²à§‡ à¦Ÿà§‡à¦¸à§à¦Ÿ-à¦•à§‹à¦¡ à¦¨à¦¯à¦¼, à¦šà§à¦•à§à¦¤à¦¿à¦‡ à¦¨à¦¤à§à¦¨ à¦¸à¦¤à§à¦¯à¥¤
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildUpstreamForwardHeaders,
  relayPagesToEdgeGateway,
  type PagesContext,
} from './edgeHelpers';

const seamContract = JSON.parse(
  readFileSync(resolve(__dirname, '../../config/edge-backend-seam-contract.json'), 'utf-8')
) as {
  hops: {
    edge_to_gateway: {
      forward_allowlist: string[];
      stripped_before_upstream: string[];
      deny: string[];
      stamps: Record<string, string>;
    };
  };
  flows: string[];
};

const INCOMING = new URL('https://supremeai-studio.pages.dev/v1/chat/completions');

describe('seam contract matrix â€” public Pages relay agrees with config/edge-backend-seam-contract.json', () => {
  it('forwards exactly the matrix allowlist and never a matrix-denied header', () => {
    const allow = seamContract.hops.edge_to_gateway.forward_allowlist;
    const deny = seamContract.hops.edge_to_gateway.deny;

    // Given: à¦ªà§à¦°à¦¤à¦¿à¦Ÿà¦¿ allowlist à¦“ à¦ªà§à¦°à¦¤à¦¿à¦Ÿà¦¿ denied à¦¹à§‡à¦¡à¦¾à¦° à¦¬à¦¹à¦¨ à¦•à¦°à¦¾ à¦•à§à¦²à¦¾à¦¯à¦¼à§‡à¦¨à§à¦Ÿ-à¦°à¦¿à¦•à§‹à¦¯à¦¼à§‡à¦¸à§à¦Ÿ
    const headers: Record<string, string> = {};
    for (const name of allow) headers[name] = `val-${name}`;
    for (const name of deny) headers[name] = `spoof-${name}`;
    headers['x-forwarded-host'] = 'spoofed.invalid'; // à¦•à§à¦²à¦¾à¦¯à¦¼à§‡à¦¨à§à¦Ÿ-à¦¦à¦¾à¦¬à¦¿à¦•à§ƒà¦¤ stamp-à¦‡à¦¨à¦ªà§à¦Ÿ

    const out = buildUpstreamForwardHeaders(new Request(INCOMING, { headers }), INCOMING);

    // Then: allowlist à¦¸à¦¾à¦°à¦«à§‡à¦¸ à¦•à§à¦°à¦¸ à¦•à¦°à§‡ â€” à¦¤à¦¬à§‡ user-agent à¦ªà¦¾à¦¬à¦²à¦¿à¦• WAF-exception-à¦ edge-à¦¸à§à¦Ÿà§à¦¯à¦¾à¦®à§à¦ªà¦¡
    for (const name of allow) {
      if (name === 'user-agent') continue; // à¦¨à¦¿à¦šà§‡à¦° UA-à¦…à§à¦¯à¦¾à¦¸à¦¾à¦°à§à¦Ÿà§‡ à¦ªà¦¿à¦¨ à¦•à¦°à¦¾
      expect(out.get(name), `allowlist ${name}`).toBe(`val-${name}`);
    }
    expect(out.get('user-agent')).toBe('SupremeAI-Pages-Proxy/1.0');

    // And: à¦•à§‹à¦¨à§‹ denied à¦¹à§‡à¦¡à¦¾à¦° (à¦¬à¦¾ à¦•à§à¦²à¦¾à¦¯à¦¼à§‡à¦¨à§à¦Ÿ-à¦¸à§à¦ªà§à¦«à¦¡ stamp) à¦•à§à¦°à¦¸ à¦•à¦°à§‡ à¦¨à¦¾ â€” à¦•à§‹à¦¨à§‹ à¦²à¦¿à¦•, à¦•à§‹à¦¨à§‹ à¦¸à§à¦ªà§à¦« à¦¨à§‡à¦‡
    for (const name of deny) {
      expect(out.get(name), `deny ${name}`).toBeNull();
    }
    expect(out.get('x-forwarded-host')).toBe('supremeai-studio.pages.dev');
    expect(out.get('x-forwarded-proto')).toBe('https');
  });

  it('stamps X-Forwarded-For from cf-connecting-ip first, else first hop of x-forwarded-for â€” client chains never cross raw', () => {
    // Given: CF-Connecting-IP + à¦®à¦¾à¦²à§à¦Ÿà¦¿-à¦¹à¦ª X-Forwarded-For
    const withCf = new Request(INCOMING, {
      headers: { 'cf-connecting-ip': '9.9.9.9', 'x-forwarded-for': '1.1.1.1, 2.2.2.2' },
    });
    // Then: CF à¦œà§‡à¦¤à§‡ à¦à¦¬à¦‚ à¦•à§‡à¦¬à¦² à¦à¦• à¦¹à¦ª à¦«à¦°à¦“à¦¯à¦¼à¦¾à¦°à§à¦¡ à¦¹à¦¯à¦¼
    expect(buildUpstreamForwardHeaders(withCf, INCOMING).get('x-forwarded-for')).toBe('9.9.9.9');

    // Given: CF à¦¹à§‡à¦¡à¦¾à¦° à¦¨à§‡à¦‡, à¦®à¦¾à¦²à§à¦Ÿà¦¿-à¦¹à¦ª à¦šà§‡à¦‡à¦¨
    const withXff = new Request(INCOMING, {
      headers: { 'x-forwarded-for': '1.1.1.1, 2.2.2.2' },
    });
    // Then: à¦•à§‡à¦¬à¦² à¦ªà§à¦°à¦¥à¦® à¦¹à¦ª à¦¯à¦¾à¦¯à¦¼ (loop-hardening; gateway-à¦à¦° LAST-hop doctrine à¦¸à§à¦ªà§à¦«-à¦ªà§à¦°à¦®à¦¾à¦£)
    expect(buildUpstreamForwardHeaders(withXff, INCOMING).get('x-forwarded-for')).toBe('1.1.1.1');

    // And: à¦•à§à¦²à¦¾à¦¯à¦¼à§‡à¦¨à§à¦Ÿ XFF à¦¨à¦¾ à¦¦à¦¿à¦²à§‡ à¦¸à§à¦Ÿà§à¦¯à¦¾à¦®à§à¦ª-à¦‡ à¦¨à§‡à¦‡ (edge à¦¨à¦¿à¦œà§‡ à¦¥à§‡à¦•à§‡ à¦•à¦¿à¦›à§ à¦¬à¦¾à¦¨à¦¾à¦¯à¦¼ à¦¨à¦¾)
    expect(
      buildUpstreamForwardHeaders(new Request(INCOMING), INCOMING).get('x-forwarded-for')
    ).toBeNull();
  });

  it('strips x-turnstile-token before upstream on every proxied request (#787 strip doctrine â€” matrix stripped class)', () => {
    // Given: à¦•à§à¦²à¦¾à¦¯à¦¼à§‡à¦¨à§à¦Ÿ-à¦ªà¦¾à¦ à¦¾à¦¨à§‹ à¦Ÿà¦¾à¦°à§à¦¨à¦¸à§à¦Ÿà¦¾à¦‡à¦² à¦Ÿà§‹à¦•à§‡à¦¨ (à¦à¦œ à¦ªà¦¡à¦¼à§‡; enforceAuthCaptcha à¦¯à¦¾à¦šà¦¾à¦‡ à¦•à¦°à§‡)
    const out = buildUpstreamForwardHeaders(
      new Request(INCOMING, {
        headers: { 'x-turnstile-token': 'cf-token-raw', authorization: 'Bearer t', cookie: 'c=1' },
      }),
      INCOMING
    );
    // Then: raw à¦Ÿà§‹à¦•à§‡à¦¨ à¦•à¦–à¦¨à§‹ à¦¸à§€à¦®à¦¾à¦¨à§à¦¤ à¦ªà¦¾à¦° à¦¹à¦¯à¦¼ à¦¨à¦¾ â€” allowlist-à¦‡ à¦à¦Ÿà¦¿ à¦¥à¦¾à¦®à¦¾à¦¯à¦¼
    expect(out.get('x-turnstile-token')).toBeNull();
    expect(out.get('authorization')).toBe('Bearer t');
    // And: à¦®à§à¦¯à¦¾à¦Ÿà§à¦°à¦¿à¦•à§à¦¸ à¦¸à§à¦Ÿà§à¦°à¦¿à¦ª-à¦¶à§à¦°à§‡à¦¨à¦¿à¦Ÿà¦¿ à¦¨à¦¿à¦œà§‡à¦° à¦¶à§à¦°à§‡à¦£à¦¿à¦¤à§‡ à¦°à§‡à¦•à¦°à§à¦¡ à¦•à¦°à§‡
    expect(seamContract.hops.edge_to_gateway.stripped_before_upstream.join(' ')).toContain(
      'x-turnstile-token'
    );
  });

  it('drops arbitrary client X-* headers the old denylist model leaked (x-evil-header regression)', () => {
    const out = buildUpstreamForwardHeaders(
      new Request(INCOMING, {
        headers: {
          'x-evil-header': 'should-not-leak',
          'x-csrf-token': 'should-not-leak',
          'x-device-fingerprint': 'should-not-leak',
          'sec-ch-ua': '"Chromium"',
          'sec-fetch-site': 'same-origin',
          connection: 'keep-alive',
        },
      }),
      INCOMING
    );
    expect(out.get('x-evil-header')).toBeNull();
    expect(out.get('x-csrf-token')).toBeNull();
    expect(out.get('x-device-fingerprint')).toBeNull();
    expect(out.get('sec-ch-ua')).toBeNull();
    expect(out.get('sec-fetch-site')).toBeNull();
    expect(out.get('connection')).toBeNull();
  });
});

describe('seam contract â€” relayed request as observed at the fetch boundary (2-hop smoke)', () => {
  it('sends the matrix allowlist upstream to the edge gateway and nothing else', async () => {
    // Given: capture-recording mock fetch
    let capturedUrl = '';
    let capturedHeaders: Headers | null = null;
    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      capturedHeaders = new Headers(init?.headers);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const allow = seamContract.hops.edge_to_gateway.forward_allowlist;
    const deny = seamContract.hops.edge_to_gateway.deny;
    const headers: Record<string, string> = {};
    for (const name of allow) headers[name] = `val-${name}`;
    for (const name of deny) headers[name] = `spoof-${name}`;
    headers['x-forwarded-for'] = '1.1.1.1, 2.2.2.2';
    headers['cf-connecting-ip'] = '9.9.9.9';

    const context: PagesContext = {
      request: new Request(INCOMING, { method: 'POST', headers, body: JSON.stringify({ hi: 1 }) }),
      env: { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge-gateway.example' },
    };

    // When: relay à¦¸à§€à¦®à¦¾à¦¨à§à¦¤ à¦ªà¦¾à¦° à¦¹à¦¯à¦¼
    const res = await relayPagesToEdgeGateway(context, mockFetch);
    expect(res?.status).toBe(200);
    expect(capturedHeaders).not.toBeNull();

    // Then: à¦Ÿà¦¾à¦°à§à¦—à§‡à¦Ÿ à¦°à¦¿à¦œà¦²à¦­à¦¡ à¦—à§‡à¦Ÿà¦“à¦¯à¦¼à§‡-à¦…à¦°à¦¿à¦œà¦¿à¦¨
    expect(capturedUrl.startsWith('https://edge-gateway.example')).toBe(true);

    // And: à¦¸à§€à¦®à¦¾à¦¨à§à¦¤à§‡ allowlist-à¦¸à¦¾à¦°à¦«à§‡à¦¸à¦‡ à¦—à§‡à¦›à§‡ (user-agent edge-à¦¸à§à¦Ÿà§à¦¯à¦¾à¦®à§à¦ªà¦¡)
    for (const name of allow) {
      if (name === 'user-agent') continue;
      expect(capturedHeaders!.get(name), `boundary allowlist ${name}`).toBe(`val-${name}`);
    }
    expect(capturedHeaders!.get('user-agent')).toBe('SupremeAI-Pages-Proxy/1.0');
    // And: denied à¦¹à§‡à¦¡à¦¾à¦° à¦“ à¦•à§à¦²à¦¾à¦¯à¦¼à§‡à¦¨à§à¦Ÿ XFF-à¦šà§‡à¦‡à¦¨ à¦ªà§à¦°à¦¥à¦®-à¦¹à¦ª-à¦¸à§à¦Ÿà§à¦¯à¦¾à¦®à§à¦ª à¦›à¦¾à¦¡à¦¼à¦¾ à¦¯à¦¾à¦¯à¦¼ à¦¨à¦¾
    for (const name of deny) {
      expect(capturedHeaders!.get(name), `boundary deny ${name}`).toBeNull();
    }
    expect(capturedHeaders!.get('x-forwarded-for')).toBe('9.9.9.9');
    expect(capturedHeaders!.get('x-forwarded-host')).toBe('supremeai-studio.pages.dev');
  });

  it('matrix flows registry stays honest (login+turnstile present)', () => {
    const flowSet = new Set(seamContract.flows);
    expect(flowSet.has('login+turnstile')).toBe(true);
  });
});
