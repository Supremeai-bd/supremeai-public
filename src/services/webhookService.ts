import { apiClient } from './apiClient';
import { env } from '../config/env';
import { WebhookItem } from '../types';
import { INITIAL_WEBHOOKS } from '../data/customerWorkspaceData';

export const webhookService = {
  async fetchWebhooks(): Promise<WebhookItem[]> {
    if (env.isMockEnabled) {
      return INITIAL_WEBHOOKS;
    }
    const res = await apiClient.get<{ webhooks: WebhookItem[] }>('/api/user/webhooks');
    if (res && Array.isArray(res.webhooks)) {
      return res.webhooks;
    }
    throw new Error('Unexpected /api/user/webhooks response from server');
  },

  async createWebhook(
    newWebhook: Omit<WebhookItem, 'id' | 'lastTriggered' | 'failureCount'>
  ): Promise<WebhookItem> {
    const fallbackItem: WebhookItem = {
      ...newWebhook,
      id: `wh_${Date.now()}`,
      lastTriggered: 'Never',
      failureCount: 0,
    };
    if (env.isMockEnabled) {
      return fallbackItem;
    }
    const res = await apiClient.post<{ webhook?: WebhookItem }>('/api/user/webhooks', {
      name: newWebhook.name,
      url: newWebhook.url,
      events: newWebhook.events,
      secret: newWebhook.secret,
      active: newWebhook.active,
    });
    if (res && res.webhook) {
      return {
        ...fallbackItem,
        ...res.webhook,
        name: res.webhook.name || newWebhook.name,
      };
    }
    throw new Error('Server did not return a created webhook');
  },

  async deleteWebhook(id: string): Promise<boolean> {
    if (env.isMockEnabled) {
      return true;
    }
    await apiClient.delete(`/api/user/webhooks/${encodeURIComponent(id)}`);
    return true;
  },

  async testWebhook(
    id: string
  ): Promise<{ success: boolean; status_code?: number; error?: string }> {
    if (env.isMockEnabled) {
      return { success: true, status_code: 200 };
    }
    try {
      const res = await apiClient.post<{ success: boolean; status_code?: number; error?: string }>(
        `/api/user/webhooks/${encodeURIComponent(id)}/test`,
        {}
      );
      // বাংলা: খালি উত্তর মানে সফল নয় — আগে এখানে ভুয়া "HTTP 200 OK" দেখাত।
      return (
        res ?? {
          success: false,
          status_code: 0,
          error: 'Empty response from webhook test endpoint',
        }
      );
    } catch (err: unknown) {
      return {
        success: false,
        status_code: 0,
        error: err instanceof Error ? err.message : 'Connection failed',
      };
    }
  },
};
