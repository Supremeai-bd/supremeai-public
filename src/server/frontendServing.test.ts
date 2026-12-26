// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { mountFrontend, registerErrorHandler } from './frontendServing';
import { HSTS_HEADER_VALUE } from '../shared/securityHeaders';

// বাংলা মন্তব্য: #1277 — Node-served (ZCode/Z.ai preview) ডকুমেন্টে HSTS থাকতে হবে;
// Cloudflare পথের _headers STS-এর সাথে duplicate নয় (এই path Express-only)।
describe('mountFrontend production security headers', () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  const serve = async (indexHtml: string, url: string, extraFiles?: Record<string, string>) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'frontend-serving-'));
    roots.push(root);
    fs.mkdirSync(path.join(root, 'dist'));
    fs.writeFileSync(path.join(root, 'dist', 'index.html'), indexHtml);
    for (const [name, content] of Object.entries(extraFiles ?? {})) {
      fs.writeFileSync(path.join(root, 'dist', name), content);
    }
    const app = express();
    mountFrontend(app, { isProduction: true, rootDir: root });
    registerErrorHandler(app, true);
    const server = app.listen(0);
    try {
      const { port } = server.address() as AddressInfo;
      return await fetch(`http://127.0.0.1:${port}${url}`);
    } finally {
      server.close();
    }
  };

  it('sets HSTS (and CSP with nonce) on document responses', async () => {
    const res = await serve(
      '<!doctype html><meta name="csp-nonce" content="testnonce123"><title>SPA</title>',
      '/settings/appearance'
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('strict-transport-security')).toBe(HSTS_HEADER_VALUE);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('content-security-policy')).toContain("'nonce-testnonce123'");
  });

  it('sets HSTS even when index.html has no CSP nonce (CSP stays unset)', async () => {
    const res = await serve('<!doctype html><title>SPA</title>', '/');
    expect(res.status).toBe(200);
    expect(res.headers.get('strict-transport-security')).toBe(HSTS_HEADER_VALUE);
    expect(res.headers.get('content-security-policy')).toBeNull();
  });

  it('does not set document headers on static assets', async () => {
    const res = await serve(
      '<!doctype html><meta name="csp-nonce" content="testnonce123"><title>SPA</title>',
      '/app.js',
      { 'app.js': 'console.log(1);' }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('strict-transport-security')).toBeNull();
    expect(res.headers.get('content-security-policy')).toBeNull();
  });
});
