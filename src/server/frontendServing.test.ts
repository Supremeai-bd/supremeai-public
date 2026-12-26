// @vitest-environment node
/**
 * frontendServing production headers (issue #1277) — the Node/ZCode preview
 * path must emit the shared HSTS value on document AND static responses.
 * Cloudflare Pages already sends HSTS at platform level; this pins the Node
 * path so the preview host stops reporting strictTransportSecurity:false.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';

import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { HSTS_HEADER_VALUE } from '../shared/securityHeaders';
import { mountFrontend } from './frontendServing';

describe('mountFrontend production security headers', () => {
  let rootDir: string;
  let server: Server | undefined;
  let baseUrl: string;

  beforeEach(async () => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frontend-serving-'));
    const distDir = path.join(rootDir, 'dist');
    fs.mkdirSync(distDir);
    fs.writeFileSync(
      path.join(distDir, 'index.html'),
      '<html><head><meta name="csp-nonce" content="testnonce123"></head><body>hi</body></html>',
    );
    fs.writeFileSync(path.join(distDir, 'hello.txt'), 'hello');
    const app = express();
    mountFrontend(app, { isProduction: true, rootDir });
    server = app.listen(0);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('server did not bind');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => {
      if (!server) return resolve();
      server.close(() => resolve());
    });
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  it('serves the shared HSTS value and nonce CSP on documents', async () => {
    const res = await fetch(`${baseUrl}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('strict-transport-security')).toBe(HSTS_HEADER_VALUE);
    expect(res.headers.get('content-security-policy')).toContain("'nonce-testnonce123'");
  });

  it('serves HSTS on static assets too', async () => {
    const res = await fetch(`${baseUrl}/hello.txt`);
    expect(res.status).toBe(200);
    expect(res.headers.get('strict-transport-security')).toBe(HSTS_HEADER_VALUE);
  });
});
