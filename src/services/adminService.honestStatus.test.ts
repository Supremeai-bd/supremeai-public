// বাংলা মন্তব্য (2026-12-07 audit P1 — honest live status): লাইভ মোডে ব্যাকএন্ড ব্যর্থ হলে
// অ্যাডমিন/বিলিং সার্ভিস কখনো INITIAL_* সিড/ডেমো ডেটা ফেরত দেবে না — ত্রুটি উপরে যাবে, যাতে
// store আগের আসল ক্যাশ রাখে আর ব্যাজে DEGRADED/"লাইভ নয়" দেখায়। সাথে সোর্স-র‍্যাচেট:
// adminService.ts-এ প্রতিটি INITIAL_ ব্যবহার অবশ্যই `if (env.isMockEnabled) { … }` ব্লকের ভেতরে।
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { down } = vi.hoisted(() => ({
  down: () => Promise.reject(new Error('backend unreachable (test fixture)')),
}));

vi.mock('./apiClient', () => ({
  apiClient: { get: vi.fn(down), post: vi.fn(down), patch: vi.fn(down), delete: vi.fn(down) },
}));
vi.mock('./federationBridge', () => ({
  ensureFederationFresh: vi.fn(() => Promise.resolve()),
  getFederationData: vi.fn(() => undefined),
  unwrapCollection: (payload: unknown, keys: string[]) => {
    if (Array.isArray(payload)) return payload;
    for (const key of keys) {
      const value = (payload as Record<string, unknown> | undefined)?.[key];
      if (Array.isArray(value)) return value;
    }
    return [];
  },
}));

import { env } from '../config/env';
import { adminService } from './adminService';
import { billingService } from './billingService';

describe('admin dashboards never show seed data as live status', () => {
  beforeEach(() => {
    env.isMockEnabled = false;
  });

  const liveReads: Array<[string, () => Promise<unknown>]> = [
    ['fetchOverview', () => adminService.fetchOverview()],
    ['fetchMcpServices', () => adminService.fetchMcpServices({ force: true })],
    ['fetchFeatureFlags', () => adminService.fetchFeatureFlags()],
    ['fetchSecurityEvents', () => adminService.fetchSecurityEvents()],
    ['fetchSchemaParity', () => adminService.fetchSchemaParity()],
    ['fetchLlmGatewayRoutes', () => adminService.fetchLlmGatewayRoutes()],
    ['fetchAuditRecords', () => adminService.fetchAuditRecords()],
    ['fetchProviders', () => adminService.fetchProviders()],
    ['fetchSwarmWorkers', () => adminService.fetchSwarmWorkers()],
    ['fetchQueueJobs', () => adminService.fetchQueueJobs()],
    ['billing.fetchInvoices', () => billingService.fetchInvoices()],
    ['billing.fetchWallet', () => billingService.fetchWallet()],
  ];

  it.each(liveReads)('%s rejects (no fallback) when the backend is down', async (_name, call) => {
    await expect(call()).rejects.toThrow(/backend unreachable/);
  });

  it('every INITIAL_* reference in adminService.ts sits inside an env.isMockEnabled block', () => {
    const source = readFileSync(join(__dirname, 'adminService.ts'), 'utf8');
    const offenders: number[] = [];
    let depth = 0;
    const mockBlockDepths: number[] = [];
    let pendingMockBlock = false;
    source.split('\n').forEach((line, index) => {
      const code = line.replace(/\/\/.*$/, '');
      if (/if \(env\.isMockEnabled\)/.test(code)) pendingMockBlock = true;
      const usesSeed =
        /\bINITIAL_[A-Z_]+/.test(code) && !/^\s*(import|INITIAL_[A-Z_]+,|}\s*from)/.test(code);
      for (const ch of code) {
        if (ch === '{') {
          depth += 1;
          if (pendingMockBlock) {
            mockBlockDepths.push(depth);
            pendingMockBlock = false;
          }
        } else if (ch === '}') {
          if (mockBlockDepths.at(-1) === depth) mockBlockDepths.pop();
          depth -= 1;
        }
      }
      if (usesSeed && mockBlockDepths.length === 0) offenders.push(index + 1);
    });
    expect(
      offenders,
      `INITIAL_* used outside mock mode at adminService.ts lines ${offenders.join(', ')}`
    ).toEqual([]);
  });
});
