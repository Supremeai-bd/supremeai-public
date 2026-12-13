// বাংলা মন্তব্য (2026-12-08 audit follow-up — honest errors): লাইভ মোডে সার্ভার ব্যর্থ হলে
// customer workspace service-গুলো আর `[]` / `false` / `null` ফেরত দিয়ে ভুল লুকাবে না —
// ত্রুটি store পর্যন্ত যাবে, যাতে store ক্যাশ রাখে, optimistic বদল ফিরিয়ে নেয় আর সৎ toast দেখায়।
// আগে: fetchWebhooks ব্যর্থ হলে "কোনো webhook নেই" দেখাত; delete ব্যর্থ হলেও "Removed" দেখিয়ে
// refresh-এ আইটেম ফিরে আসত; testWebhook খালি উত্তরে ভুয়া "HTTP 200 OK" দেখাত।
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { down, apiClient } = vi.hoisted(() => {
  const down = () => Promise.reject(new Error('backend unreachable (test fixture)'));
  return {
    down,
    apiClient: {
      get: vi.fn(down),
      post: vi.fn(down),
      patch: vi.fn(down),
      delete: vi.fn(down),
      request: vi.fn(down),
    },
  };
});

vi.mock('./apiClient', () => ({ apiClient }));

import { env } from '../config/env';
import { apiKeyService } from './apiKeyService';
import { knowledgeService } from './knowledgeService';
import { projectService } from './projectService';
import { webhookService } from './webhookService';
import type { UserProject } from '../types';

const SOURCE_PROJECT = {
  id: 'p1',
  name: 'demo',
  description: '',
  repoUrl: 'https://github.com/acme/demo',
  branch: 'main',
  language: 'TypeScript',
  buildStatus: 'passing',
} as unknown as UserProject;

describe('customer workspace services surface server failures', () => {
  beforeEach(() => {
    env.isMockEnabled = false;
    for (const fn of Object.values(apiClient)) fn.mockImplementation(down);
  });

  const failingCalls: Array<[string, () => Promise<unknown>]> = [
    ['webhookService.fetchWebhooks', () => webhookService.fetchWebhooks()],
    ['webhookService.deleteWebhook', () => webhookService.deleteWebhook('wh_1')],
    ['knowledgeService.fetchUserDocs', () => knowledgeService.fetchUserDocs()],
    ['knowledgeService.toggleGrounding', () => knowledgeService.toggleGrounding('d1', true)],
    ['knowledgeService.deleteDoc', () => knowledgeService.deleteDoc('d1')],
    ['knowledgeService.search', () => knowledgeService.search('q')],
    [
      'knowledgeService.seedDocument',
      () => knowledgeService.seedDocument({ title: 't', content: 'c' }),
    ],
    ['knowledgeService.ask', () => knowledgeService.ask('q')],
    ['projectService.fetchProjects', () => projectService.fetchProjects()],
    ['projectService.forkProject', () => projectService.forkProject(SOURCE_PROJECT)],
    ['projectService.deleteProject', () => projectService.deleteProject('p1')],
    ['apiKeyService.fetchApiKeys', () => apiKeyService.fetchApiKeys()],
    ['apiKeyService.updateApiKey', () => apiKeyService.updateApiKey('k1', { name: 'x' })],
    ['apiKeyService.revokeApiKey', () => apiKeyService.revokeApiKey('k1')],
    ['apiKeyService.deleteApiKey', () => apiKeyService.deleteApiKey('k1')],
  ];

  it.each(failingCalls)(
    '%s rejects instead of returning an empty/false fallback',
    async (_name, call) => {
      await expect(call()).rejects.toThrow('backend unreachable');
    }
  );

  it.each([
    ['webhooks', () => webhookService.fetchWebhooks()],
    ['knowledge docs', () => knowledgeService.fetchUserDocs()],
    ['projects', () => projectService.fetchProjects()],
    ['api keys', () => apiKeyService.fetchApiKeys()],
  ])('a malformed %s payload is an error, not "you have none"', async (_name, call) => {
    apiClient.get.mockResolvedValueOnce({ unexpected: true });
    await expect(call()).rejects.toThrow(/Unexpected .* response/);
  });

  it('testWebhook never reports success for an empty response', async () => {
    apiClient.post.mockResolvedValueOnce(undefined);
    const res = await webhookService.testWebhook('wh_1');
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Empty response/);
  });

  it('testWebhook reports transport failure honestly', async () => {
    const res = await webhookService.testWebhook('wh_1');
    expect(res).toMatchObject({ success: false, status_code: 0 });
  });

  it('build status stays "unknown" (not passing) when the server is unreachable', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network unreachable'));
    const res = await projectService.fetchBuildStatus(SOURCE_PROJECT.repoUrl, 'main');
    expect(res.buildStatus).toBe('unknown');
    vi.restoreAllMocks();
  });
});

describe('source ratchet: no silent empty fallbacks in customer services', () => {
  const files = [
    'apiKeyService.ts',
    'knowledgeService.ts',
    'projectService.ts',
    'webhookService.ts',
  ];
  it.each(files)('%s has no catch that returns [] / false / null', (file) => {
    const src = readFileSync(join(__dirname, file), 'utf-8');
    expect(src).not.toMatch(/catch\s*(\([^)]*\))?\s*\{\s*return\s+(\[\]|false|null)\s*;/);
  });
});
