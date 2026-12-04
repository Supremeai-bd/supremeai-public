// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerAdminSecurityRoutes } from './security';

const realFetch = globalThis.fetch;
const SB_ORIGIN = 'https://sec-test.supabase.co';

describe('src/server/routes/admin/security — WAF blocklist, honest provenance & URI safety', () => {
  const blockedIps: Array<{ ip: string; reason: string; date: string }> = [];
  const auditRecords: Array<Record<string, unknown>> = [];
  const recordedAudits: Array<{ actor: string; action: string; resource: string }> = [];
  let persistCalls = 0;
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    registerAdminSecurityRoutes(app, {
      blockedIps,
      auditRecords,
      persistPlatformState: () => {
        persistCalls += 1;
      },
      resolveAuditActor: (_req, explicit) =>
        typeof explicit === 'string' && explicit.trim() ? explicit : 'admin@local',
      recordAudit: (actor, action, resource) => {
        recordedAudits.push({ actor, action, resource });
      },
    });
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    blockedIps.length = 0;
    auditRecords.length = 0;
    recordedAudits.length = 0;
    persistCalls = 0;
    vi.stubEnv('SUPABASE_URL', '');
    vi.stubEnv('SUPREMEAI_SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_URL', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('blocks & unblocks IPs (deduplicating), persists state, records audit, and rejects empty IP or malformed encoding with 400', async () => {
    const empty = await realFetch(`${baseUrl}/api/admin/security/block-ip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: '   ' }),
    });
    expect(empty.status).toBe(400);

    const add1 = await realFetch(`${baseUrl}/api/admin/security/block-ip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: '203.0.113.55', reason: 'brute force', actor: 'sec@ops' }),
    });
    expect(add1.status).toBe(200);
    expect(blockedIps).toHaveLength(1);
    expect(persistCalls).toBe(1);
    expect(recordedAudits[0]).toEqual({
      actor: 'sec@ops',
      action: 'WAF_BLOCK_IP',
      resource: 'IP: 203.0.113.55',
    });

    // Duplicate IP does not duplicate entry.
    await realFetch(`${baseUrl}/api/admin/security/block-ip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip: '203.0.113.55' }),
    });
    expect(blockedIps).toHaveLength(1);

    // Malformed & double-encoded percent-sequences return 400 instead of throwing URIError 500.
    const badUri = await realFetch(`${baseUrl}/api/admin/security/block-ip/%E0%A4%A`, {
      method: 'DELETE',
    });
    expect(badUri.status).toBe(400);
    const doubleEncodedBadUri = await realFetch(
      `${baseUrl}/api/admin/security/block-ip/%25E0%25A4%25A`,
      { method: 'DELETE' }
    );
    expect(doubleEncodedBadUri.status).toBe(400);

    const del = await realFetch(`${baseUrl}/api/admin/security/block-ip/203.0.113.55`, {
      method: 'DELETE',
    });
    expect(del.status).toBe(200);
    expect(blockedIps).toHaveLength(0);
  });

  it('reports runtime-memory provenance honestly when Supabase is configured but both queries fail', async () => {
    process.env.SUPABASE_URL = SB_ORIGIN;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb-service-key';
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input)).origin === SB_ORIGIN) {
        return new Response('unavailable', { status: 503 });
      }
      return realFetch(input, init);
    }) as unknown as typeof fetch;

    const res = await realFetch(`${baseUrl}/api/admin/security`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { provenance: string };
    expect(data.provenance).toBe('runtime-memory');

    const auditRes = (await (await realFetch(`${baseUrl}/api/admin/audit`)).json()) as {
      provenance: string;
    };
    expect(auditRes.provenance).toBe('runtime-memory');
  });

  it('classifies live Supabase security events and reports live-supabase provenance on success', async () => {
    process.env.SUPABASE_URL = SB_ORIGIN;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb-service-key';
    const nowIso = new Date().toISOString();
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      if (new URL(urlStr).origin === SB_ORIGIN) {
        if (urlStr.includes('audit_logs?')) {
          return new Response(
            JSON.stringify([
              {
                id: 'a1',
                actor: 'u@example.com',
                action: 'PROMPT_INJECTION_BLOCKED',
                details: 'jailbreak attempt',
                ip_address: '198.51.100.9',
                status: 'blocked',
                created_at: nowIso,
              },
              {
                id: 'a2',
                actor: 'u@example.com',
                action: 'NORMAL_VIEW',
                details: 'harmless read',
                status: 'ok',
                created_at: nowIso,
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return realFetch(input, init);
    }) as unknown as typeof fetch;

    const sec = (await (await realFetch(`${baseUrl}/api/admin/security`)).json()) as {
      provenance: string;
      securityEvents: Array<{ id: string; severity: string; category: string }>;
    };
    expect(sec.provenance).toBe('live-supabase');
    expect(sec.securityEvents).toEqual([
      expect.objectContaining({
        id: 'a1',
        severity: 'critical',
        category: 'prompt_injection',
      }),
    ]);

    const audit = (await (await realFetch(`${baseUrl}/api/admin/audit`)).json()) as {
      provenance: string;
      auditRecords: Array<{ id: string }>;
    };
    expect(audit.provenance).toBe('live-supabase');
    expect(audit.auditRecords).toHaveLength(2);
  });
});
