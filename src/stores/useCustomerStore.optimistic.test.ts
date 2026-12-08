// বাংলা মন্তব্য: customer workspace-এর optimistic mutation সার্ভার ব্যর্থ হলে আগের অবস্থায় ফেরে আর
// সৎ error toast দেখায় — আগে "Removed"/"Revoked" দেখিয়ে refresh-এ আইটেম ফিরে আসত (ভুল গিলে ফেলা)।
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiKeyService } from '../services/apiKeyService';
import { knowledgeService } from '../services/knowledgeService';
import { projectService } from '../services/projectService';
import { webhookService } from '../services/webhookService';
import type { ApiKeyItem, KnowledgeDoc, UserProject, WebhookItem } from '../types';
import { useCustomerStore } from './useCustomerStore';
import { toast } from './useToastStore';

const down = () => Promise.reject(new Error('backend unreachable (test fixture)'));

const KEYS = [
  { id: 'k1', name: 'one', status: 'active' },
  { id: 'k2', name: 'two', status: 'active' },
] as unknown as ApiKeyItem[];
const HOOKS = [{ id: 'wh1' }, { id: 'wh2' }] as unknown as WebhookItem[];
const DOCS = [{ id: 'd1', isGroundingActive: false }] as unknown as KnowledgeDoc[];
const PROJECTS = [{ id: 'p1' }, { id: 'p2' }] as unknown as UserProject[];

describe('useCustomerStore optimistic mutations are fail-honest', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useCustomerStore.setState({
      apiKeys: KEYS,
      webhooks: HOOKS,
      knowledgeDocs: DOCS,
      userProjects: PROJECTS,
    });
  });

  it('failed webhook delete restores the list and shows an error, not "Removed"', async () => {
    vi.spyOn(webhookService, 'deleteWebhook').mockImplementation(down);
    const info = vi.spyOn(toast, 'info');
    const error = vi.spyOn(toast, 'error');
    const pending = useCustomerStore.getState().deleteWebhook('wh1');
    expect(useCustomerStore.getState().webhooks).toHaveLength(1);
    await pending;
    expect(useCustomerStore.getState().webhooks.map((w) => w.id)).toEqual(['wh1', 'wh2']);
    expect(info).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      'Webhook Delete Failed',
      'backend unreachable (test fixture)'
    );
  });

  it('successful webhook delete keeps the removal and confirms after the server', async () => {
    vi.spyOn(webhookService, 'deleteWebhook').mockResolvedValue(true);
    const info = vi.spyOn(toast, 'info');
    await useCustomerStore.getState().deleteWebhook('wh1');
    expect(useCustomerStore.getState().webhooks.map((w) => w.id)).toEqual(['wh2']);
    expect(info).toHaveBeenCalledWith('Webhook Removed', 'Endpoint unregistered.');
  });

  it('failed API key revoke leaves the key active', async () => {
    vi.spyOn(apiKeyService, 'revokeApiKey').mockImplementation(down);
    await useCustomerStore.getState().revokeApiKey('k1');
    expect(useCustomerStore.getState().apiKeys.find((k) => k.id === 'k1')?.status).toBe('active');
  });

  it('failed API key delete restores the key', async () => {
    vi.spyOn(apiKeyService, 'deleteApiKey').mockImplementation(down);
    await useCustomerStore.getState().deleteApiKey('k2');
    expect(useCustomerStore.getState().apiKeys).toHaveLength(2);
  });

  it('failed API key update does not fake a local "rotated / healthy" success', async () => {
    vi.spyOn(apiKeyService, 'updateApiKey').mockImplementation(down);
    const success = vi.spyOn(toast, 'success');
    await useCustomerStore
      .getState()
      .updateApiKey('k1', { name: 'renamed', rawSecret: 'sk-new-secret-123456' });
    expect(useCustomerStore.getState().apiKeys.find((k) => k.id === 'k1')?.name).toBe('one');
    expect(success).not.toHaveBeenCalled();
  });

  it('failed grounding toggle flips back', async () => {
    vi.spyOn(knowledgeService, 'toggleGrounding').mockImplementation(down);
    await useCustomerStore.getState().toggleKnowledgeGrounding('d1');
    expect(useCustomerStore.getState().knowledgeDocs[0].isGroundingActive).toBe(false);
  });

  it('failed knowledge doc delete restores the doc', async () => {
    vi.spyOn(knowledgeService, 'deleteDoc').mockImplementation(down);
    await useCustomerStore.getState().deleteKnowledgeDoc('d1');
    expect(useCustomerStore.getState().knowledgeDocs).toHaveLength(1);
  });

  it('failed project disconnect restores the project', async () => {
    vi.spyOn(projectService, 'deleteProject').mockImplementation(down);
    await useCustomerStore.getState().deleteProject('p1');
    expect(useCustomerStore.getState().userProjects.map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('failed list fetch keeps the cached list instead of wiping it', async () => {
    vi.spyOn(webhookService, 'fetchWebhooks').mockImplementation(down);
    await useCustomerStore.getState().fetchWebhooks();
    expect(useCustomerStore.getState().webhooks).toHaveLength(2);
  });
});
