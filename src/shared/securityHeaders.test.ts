// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BASELINE_SECURITY_HEADERS,
  HSTS_HEADER_VALUE,
  buildContentSecurityPolicy,
} from './securityHeaders';

// বাংলা মন্তব্য: তিন serving path (Cloudflare _headers, Pages middleware, Node)
// একই policy ব্যবহার করে — এই টেস্ট drift ধরলে লাল হবে।

describe('securityHeaders — shared baseline + CSP policy', () => {
  it('baseline covers frame, sniffing, referrer, permissions, and COOP', () => {
    expect(BASELINE_SECURITY_HEADERS['X-Frame-Options']).toBe('SAMEORIGIN');
    expect(BASELINE_SECURITY_HEADERS['X-Content-Type-Options']).toBe('nosniff');
    expect(BASELINE_SECURITY_HEADERS['Cross-Origin-Opener-Policy']).toBe(
      'same-origin-allow-popups'
    );
    expect(Object.keys(BASELINE_SECURITY_HEADERS)).toContain('Permissions-Policy');
    expect(Object.keys(BASELINE_SECURITY_HEADERS)).toContain('Referrer-Policy');
    expect(HSTS_HEADER_VALUE).toContain('includeSubDomains');
  });

  it('CSP no longer allows arbitrary https/wss connection targets', () => {
    const csp = buildContentSecurityPolicy('test-nonce');
    const connectSrc = csp.split('; ').find((directive) => directive.startsWith('connect-src '));
    expect(connectSrc).toBeDefined();
    // Bare scheme wildcards (`https:` / `wss:` as standalone tokens) must not return.
    expect(connectSrc).not.toMatch(/(^| )https:( |$)/);
    expect(connectSrc).not.toMatch(/(^| )wss:( |$)/);
    expect(connectSrc).toContain('https://*.supabase.co');
    expect(connectSrc).toContain('https://api.github.com');
  });

  it('style-src pins the vendor inline-style hash (#1273)', () => {
    const csp = buildContentSecurityPolicy('abc123');
    const styleSrc = csp.split('; ').find((d) => d.startsWith('style-src '));
    expect(styleSrc).toBeDefined();
    expect(styleSrc).toContain("'sha256-0dRZQxHL7MSmqiSOAjPf00PKpNgb36G86AKBhnDD3E0='");
    expect(styleSrc).toContain("'unsafe-hashes'");
    expect(styleSrc).not.toContain("'unsafe-inline'");
  });

  it('CSP embeds the build nonce and keeps object-src none', () => {
    const csp = buildContentSecurityPolicy('abc123');
    expect(csp).toContain(`script-src 'self' 'nonce-abc123'`);
    expect(csp).toContain(`object-src 'none'`);
    expect(csp).toContain(`frame-ancestors 'self' vscode-webview:`);
  });

  it('public/_headers CSP byte-matches the shared policy (placeholder nonce)', () => {
    const headersPath = path.join(process.cwd(), 'public', '_headers');
    const text = fs.readFileSync(headersPath, 'utf8');
    const cspLine = text
      .split('\n')
      .find((line) => line.trim().startsWith('Content-Security-Policy:'));
    expect(cspLine).toBeDefined();
    const fileCsp = cspLine!.trim().replace(/^Content-Security-Policy:\s*/, '');
    expect(fileCsp).toBe(buildContentSecurityPolicy('__CSP_NONCE__'));
  });
});
