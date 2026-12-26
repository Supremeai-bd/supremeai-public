// @vitest-environment node
import { createHash } from 'node:crypto';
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

  // বাংলা মন্তব্য (#1273): React-rendered constant <style> ব্লকগুলোর (nonce ছাড়া)
  // sha256 CSP-তে pin করা আছে — CSS text বদলালে এই টেস্ট লাল হয়ে hash আপডেট
  // করতে বাধ্য করবে, নীরবে style block হওয়া আটকায়।
  it('CSP pins sha256 hashes of first-party constant <style> blocks (#1273)', () => {
    const csp = buildContentSecurityPolicy('__CSP_NONCE__');
    const styleBlockFiles = [
      'src/components/chat/WorkspaceTipsAndSurvey.tsx',
      'src/components/admin/graph/graphCanvasShared.tsx',
    ];
    for (const file of styleBlockFiles) {
      const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
      const marker = '<style>{`';
      const start = source.indexOf(marker);
      expect(start, file).toBeGreaterThanOrEqual(0);
      const end = source.indexOf('`}</style>', start);
      expect(end, file).toBeGreaterThan(start);
      const cssText = source.slice(start + marker.length, end);
      const hash = createHash('sha256').update(cssText, 'utf8').digest('base64');
      expect(csp).toContain(`'sha256-${hash}'`);
    }
  });
});
