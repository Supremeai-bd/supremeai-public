// @vitest-environment node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServerIdentityManager, getSessionSigningSecret } from '../userDirectory';
import { createNodeWorkspaceTerminalDeps } from '../workspaceTerminalNode';
import { registerKnowledgeRoutes } from './knowledge';
import { registerBillingRoutes } from './billing';

describe('security hardening regressions', () => {
  const originalCwd = process.cwd();
  const originalAuthSecret = process.env.AUTH_TOKEN_SECRET;
  const originalSessionSecret = process.env.SESSION_SECRET;
  const tempDirs: string[] = [];

  afterEach(() => {
    process.chdir(originalCwd);
    if (originalAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
    else process.env.AUTH_TOKEN_SECRET = originalAuthSecret;
    if (originalSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSessionSecret;
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  it('stores fallback session signing key under private .studio-data/ instead of os.tmpdir()', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'supremeai-keytest-'));
    tempDirs.push(tmp);
    delete process.env.AUTH_TOKEN_SECRET;
    delete process.env.SESSION_SECRET;
    process.chdir(tmp);

    const secret = getSessionSigningSecret();
    expect(secret.length).toBeGreaterThanOrEqual(64);
    const keyPath = path.join(tmp, '.studio-data', 'session_signing.key');
    expect(fs.existsSync(keyPath)).toBe(true);
    expect(fs.readFileSync(keyPath, 'utf8').trim()).toBe(secret);
    expect(getSessionSigningSecret()).toBe(secret);
  });

  it('readWorkspaceFile rejects directories (400) and missing files (404)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'supremeai-wstest-'));
    tempDirs.push(tmp);
    fs.mkdirSync(path.join(tmp, 'subdir'));
    fs.writeFileSync(path.join(tmp, 'hello.txt'), 'hello world', 'utf8');
    process.chdir(tmp);

    const deps = createNodeWorkspaceTerminalDeps({
      mcpClusterServices: () => [],
      PORT: () => 3000,
      apiKey: () => 'k',
      resolveIdentity: () => null,
    });

    const dirRes = await deps.readWorkspaceFile!('subdir');
    expect(dirRes.status).toBe(400);

    const missingRes = await deps.readWorkspaceFile!('nope.txt');
    expect(missingRes.status).toBe(404);

    const okRes = await deps.readWorkspaceFile!('hello.txt');
    expect(okRes.status).toBe(200);
    await expect(okRes.json()).resolves.toMatchObject({ content: 'hello world', lang: 'txt' });
  });

  it('generates collision-free UUID IDs for knowledge docs and billing top-up invoices', async () => {
    const app = express();
    app.use(express.json());
    registerKnowledgeRoutes(app, {
      resolveAuthenticatedEmail: async () => 'u@example.com',
    });
    registerBillingRoutes(app, {
      customerDirectory: [],
      usersDb: [],
      verifyBearerIdentity: async () => ({ email: 'u@example.com' }),
      resolveAuthenticatedEmail: async () => 'u@example.com',
      getRequestUserEmail: () => 'u@example.com',
      verifyAdminAuthorization: async () => ({ ok: false, status: 403, error: 'not admin' }),
      resolveAuditActor: () => 'u@example.com',
      recordAudit: () => undefined,
      fetchGatewayJson: async () => null,
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const [d1, d2] = await Promise.all([
        fetch(`${base}/api/user/knowledge`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'A' }),
        }).then((r) => r.json() as Promise<{ document: { id: string } }>),
        fetch(`${base}/api/user/knowledge`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: 'B' }),
        }).then((r) => r.json() as Promise<{ document: { id: string } }>),
      ]);
      expect(d1.document.id).toMatch(/^doc_[0-9a-f-]{36}$/);
      expect(d2.document.id).toMatch(/^doc_[0-9a-f-]{36}$/);
      expect(d1.document.id).not.toBe(d2.document.id);

      vi.stubEnv('ALLOW_DIRECT_BILLING_TOPUP', 'true');
      const [i1, i2] = await Promise.all([
        fetch(`${base}/api/billing/add-funds`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount: 10 }),
        }).then((r) => r.json() as Promise<{ invoice: { id: string; invoiceNumber: string } }>),
        fetch(`${base}/api/billing/add-funds`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount: 10 }),
        }).then((r) => r.json() as Promise<{ invoice: { id: string; invoiceNumber: string } }>),
      ]);
      expect(i1.invoice.id).toMatch(/^inv_topup_[0-9a-f-]{36}$/);
      expect(i2.invoice.id).toMatch(/^inv_topup_[0-9a-f-]{36}$/);
      expect(i1.invoice.id).not.toBe(i2.invoice.id);
      expect(i1.invoice.invoiceNumber).not.toBe(i2.invoice.invoiceNumber);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('desktop-release-manifest embeds companion .sig signature when present', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'supremeai-manifest-'));
    tempDirs.push(tmp);
    const deskDir = path.join(tmp, 'release-artifacts', 'release-desktop-windows');
    fs.mkdirSync(deskDir, { recursive: true });
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ version: '2.5.0' }));
    const exeName = 'SupremeAI_2.5.0_x64-setup.exe';
    fs.writeFileSync(path.join(deskDir, exeName), 'binary-payload');
    fs.writeFileSync(path.join(deskDir, `${exeName}.sig`), 'MINISIGN-SIG-DATA\n');

    const scriptPath = path.join(originalCwd, 'scripts', 'desktop-release-manifest.mjs');
    execFileSync(process.execPath, [scriptPath], {
      cwd: tmp,
      env: {
        ...process.env,
        GITHUB_REPOSITORY: 'Supremeai-bd/supremeai-public',
        RELEASE_TAG: 'v2.5.0',
      },
    });
    const manifestPath = path.join(tmp, 'latest-desktop.json');
    const outPath = fs.existsSync(manifestPath)
      ? manifestPath
      : path.join(tmp, 'release-artifacts', 'latest-desktop.json');
    const manifest = JSON.parse(fs.readFileSync(outPath, 'utf8')) as {
      platforms: { 'windows-x86_64': { signature?: string } };
      downloads: { checksums: { windowsExeSignature?: string } };
    };
    expect(manifest.platforms['windows-x86_64'].signature).toBe('MINISIGN-SIG-DATA');
    expect(manifest.downloads.checksums.windowsExeSignature).toBe('MINISIGN-SIG-DATA');
  });

  it('enforces live directory demotion, suspension, and passkey session revocation', async () => {
    const users = [
      {
        id: 'u_demoted',
        name: 'Demoted',
        email: 'demoted@example.com',
        passwordHash: 'x',
        role: 'user' as const,
        plan: 'Pro' as const,
        createdAt: '2026-01-01',
        rbacRole: 'user' as const,
        isAdminEligible: false,
      },
    ];
    const customers = [
      {
        id: 'c_susp',
        name: 'Susp',
        email: 'susp@example.com',
        company: 'Co',
        tier: 'Pro' as const,
        status: 'suspended' as const,
        mrrUsd: 0,
        tokensUsedThisMonth: 0,
        tokenQuotaMonthly: 1000,
        apiKeysCount: 0,
        joinedDate: '2026-01-01',
        lastActive: 'now',
        region: 'us',
        isDeveloperEligible: false,
      },
    ];
    const identity = createServerIdentityManager({
      getUsersDb: () => users,
      getCustomerDirectory: () => customers,
      isHttpsRequest: () => false,
    });

    const staleAdminToken = identity.signLocalSessionToken({
      sub: 'u_demoted',
      email: 'demoted@example.com',
      iat: Date.now(),
      role: 'admin',
    });
    const demoted = await identity.verifyBearerIdentity(staleAdminToken);
    expect(demoted?.isAdmin).toBe(false);

    const suspendedToken = identity.signLocalSessionToken({
      sub: 'c_susp',
      email: 'susp@example.com',
      iat: Date.now(),
      role: 'user',
    });
    expect(await identity.verifyBearerIdentity(suspendedToken)).toBeNull();

    const passkeyToken = identity.signLocalSessionToken({
      sub: 'admin_passkey',
      email: 'operator@example.com',
      iat: Date.now(),
      role: 'admin',
    });
    expect(await identity.verifyBearerIdentity(passkeyToken)).toBeNull();
    identity.activeAdminSessions.set(passkeyToken, Date.now() + 60_000);
    expect((await identity.verifyBearerIdentity(passkeyToken))?.isAdmin).toBe(true);
  });
});
