/**
 * বাংলা মন্তব্য (#2226 A4/A7): public edge-এর network-policy contract parity test।
 *
 * `packages/contracts/network-policy.json` একটাই সত্য-সূত্র — public cors reader
 * ঠিক contract-এর মতোই enforce করে। Python পাশ: `tests/test_network_policy_parity.py`,
 * private edge পাশ: `infrastructure/edge-gateway/src/lib/networkPolicyParity.test.ts`।
 */
import { describe, expect, it } from 'vitest';
import networkPolicy from '../../../packages/contracts/network-policy.json';
import { applyCorsHeaders, isAllowedEdgeOrigin, handleCorsPreflight } from './cors';

describe('network-policy contract parity — public edge (#2226 A4/A7)', () => {
  it('CORS allowed origins enforced exactly per contract', () => {
    for (const origin of networkPolicy.cors.allowedOrigins) {
      expect(isAllowedEdgeOrigin(origin, 'https://supremeai-studio.pages.dev'), origin).toBe(true);
    }
    expect(isAllowedEdgeOrigin('https://evil-attacker.example', 'https://x.example')).toBe(false);
    for (const prefix of networkPolicy.cors.originPrefixes) {
      expect(isAllowedEdgeOrigin(`${prefix}//app`, 'https://x.example'), prefix).toBe(true);
    }
    // env allowlist অক্ষুণ্ণ
    expect(
      isAllowedEdgeOrigin('https://custom.example', 'https://x.example', {
        ALLOWED_ORIGINS: 'https://custom.example',
      })
    ).toBe(true);
  });

  it('CORS header matrix matches the contract byte-for-byte', () => {
    const headers = new Headers();
    applyCorsHeaders(headers, 'https://supremeai.studio', 'https://supremeai-studio.pages.dev');
    expect(headers.get('Access-Control-Allow-Headers')).toBe(
      networkPolicy.cors.allowedHeaders.join(', ')
    );
    expect(headers.get('Access-Control-Expose-Headers')).toBe(
      networkPolicy.cors.exposedHeaders.join(', ')
    );
    expect(headers.get('Access-Control-Allow-Methods')).toBe(networkPolicy.cors.allowedMethods);
  });

  it('preflight applies security headers per contract flag', () => {
    const res = handleCorsPreflight(
      new Request('https://supremeai-studio.pages.dev/api/x', {
        method: 'OPTIONS',
        headers: { Origin: 'https://supremeai.studio' },
      })
    );
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Max-Age')).toBe(
      String(networkPolicy.cors.maxAgeSeconds)
    );
    if (networkPolicy.cors.preflightApplySecurityHeaders) {
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    }
  });

  it('contract schema guard', () => {
    expect(networkPolicy.schemaVersion).toBe('1.0.0');
    expect(networkPolicy.trustedHost.requireHttps).toBe(true);
  });
});
