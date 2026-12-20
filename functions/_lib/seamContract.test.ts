/**
 * functions/_lib/seamContract.test.ts
 * বাংলা মন্তব্য (#810): পাবলিক Pages relay-এর edge_to_gateway seam চুক্তি-টেস্ট —
 * প্রাইভেট এজ `infrastructure/edge-gateway/src/seamContract.test.ts`-এর পাবলিক মিরর।
 * এক ম্যাট্রিক্স, দুই পাশে অ্যাসার্ট (#1872 doctrine): `config/edge-backend-seam-contract.json`
 * হলো একমাত্র সত্য-সূত্র — এই টেস্ট ম্যাট্রিক্স থেকেই allow/deny/stamp/strip পড়ে;
 * ম্যাট্রিক্স বদলালে টেস্ট-কোড নয়, চুক্তিই নতুন সত্য।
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

describe('seam contract matrix — public Pages relay agrees with config/edge-backend-seam-contract.json', () => {
  it('forwards exactly the matrix allowlist and never a matrix-denied header', () => {
    const allow = seamContract.hops.edge_to_gateway.forward_allowlist;
    const deny = seamContract.hops.edge_to_gateway.deny;

    // Given: প্রতিটি allowlist ও প্রতিটি denied হেডার বহন করা ক্লায়েন্ট-রিকোয়েস্ট
    const headers: Record<string, string> = {};
    for (const name of allow) headers[name] = `val-${name}`;
    for (const name of deny) headers[name] = `spoof-${name}`;
    headers['x-forwarded-host'] = 'spoofed.invalid'; // ক্লায়েন্ট-দাবিকৃত stamp-ইনপুট

    const out = buildUpstreamForwardHeaders(new Request(INCOMING, { headers }), INCOMING);

    // Then: allowlist সারফেস ক্রস করে — তবে user-agent পাবলিক WAF-exception-এ edge-স্ট্যাম্পড
    for (const name of allow) {
      if (name === 'user-agent') continue; // নিচের UA-অ্যাসার্টে পিন করা
      expect(out.get(name), `allowlist ${name}`).toBe(`val-${name}`);
    }
    expect(out.get('user-agent')).toBe('SupremeAI-Pages-Proxy/1.0');

    // And: কোনো denied হেডার (বা ক্লায়েন্ট-স্পুফড stamp) ক্রস করে না — কোনো লিক, কোনো স্পুফ নেই
    for (const name of deny) {
      expect(out.get(name), `deny ${name}`).toBeNull();
    }
    expect(out.get('x-forwarded-host')).toBe('supremeai-studio.pages.dev');
    expect(out.get('x-forwarded-proto')).toBe('https');
  });

  it('stamps X-Forwarded-For from cf-connecting-ip first, else first hop of x-forwarded-for — client chains never cross raw', () => {
    // Given: CF-Connecting-IP + মাল্টি-হপ X-Forwarded-For
    const withCf = new Request(INCOMING, {
      headers: { 'cf-connecting-ip': '9.9.9.9', 'x-forwarded-for': '1.1.1.1, 2.2.2.2' },
    });
    // Then: CF জেতে এবং কেবল এক হপ ফরওয়ার্ড হয়
    expect(buildUpstreamForwardHeaders(withCf, INCOMING).get('x-forwarded-for')).toBe('9.9.9.9');

    // Given: CF হেডার নেই, মাল্টি-হপ চেইন
    const withXff = new Request(INCOMING, {
      headers: { 'x-forwarded-for': '1.1.1.1, 2.2.2.2' },
    });
    // Then: কেবল প্রথম হপ যায় (loop-hardening; gateway-এর LAST-hop doctrine স্পুফ-প্রমাণ)
    expect(buildUpstreamForwardHeaders(withXff, INCOMING).get('x-forwarded-for')).toBe('1.1.1.1');

    // And: ক্লায়েন্ট XFF না দিলে স্ট্যাম্প-ই নেই (edge নিজে থেকে কিছু বানায় না)
    expect(
      buildUpstreamForwardHeaders(new Request(INCOMING), INCOMING).get('x-forwarded-for')
    ).toBeNull();
  });

  it('strips x-turnstile-token before upstream on every proxied request (#787 strip doctrine — matrix stripped class)', () => {
    // Given: ক্লায়েন্ট-পাঠানো টার্নস্টাইল টোকেন (এজ পড়ে; enforceAuthCaptcha যাচাই করে)
    const out = buildUpstreamForwardHeaders(
      new Request(INCOMING, {
        headers: { 'x-turnstile-token': 'cf-token-raw', authorization: 'Bearer t', cookie: 'c=1' },
      }),
      INCOMING
    );
    // Then: raw টোকেন কখনো সীমান্ত পার হয় না — allowlist-ই এটি থামায়
    expect(out.get('x-turnstile-token')).toBeNull();
    expect(out.get('authorization')).toBe('Bearer t');
    // And: ম্যাট্রিক্স স্ট্রিপ-শ্রেনিটি নিজের শ্রেণিতে রেকর্ড করে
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

describe('seam contract — relayed request as observed at the fetch boundary (2-hop smoke)', () => {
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

    // When: relay সীমান্ত পার হয়
    const res = await relayPagesToEdgeGateway(context, mockFetch);
    expect(res?.status).toBe(200);
    expect(capturedHeaders).not.toBeNull();

    // Then: টার্গেট রিজলভড গেটওয়ে-অরিজিন
    expect(new URL(capturedUrl).origin).toBe('https://edge-gateway.example');

    // And: সীমান্তে allowlist-সারফেসই গেছে (user-agent edge-স্ট্যাম্পড)
    for (const name of allow) {
      if (name === 'user-agent') continue;
      expect(capturedHeaders!.get(name), `boundary allowlist ${name}`).toBe(`val-${name}`);
    }
    expect(capturedHeaders!.get('user-agent')).toBe('SupremeAI-Pages-Proxy/1.0');
    // And: denied হেডার ও ক্লায়েন্ট XFF-চেইন প্রথম-হপ-স্ট্যাম্প ছাড়া যায় না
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
