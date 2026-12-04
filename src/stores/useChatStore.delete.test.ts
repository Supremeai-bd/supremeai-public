import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// বাংলা মন্তব্য (#512): deleteConversation() reject করে না, `false` দেয় — আগের
// `.catch(() => {})` তাই ব্যর্থতা গিলে ফেলত। এই টেস্ট নিশ্চিত করে signed-in ব্যর্থতা দৃশ্যমান।
const deleteConversation = vi.hoisted(() => vi.fn<(id: string) => Promise<boolean>>());

vi.mock('../services/conversationService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/conversationService')>();
  return {
    ...actual,
    conversationService: { ...actual.conversationService, deleteConversation },
  };
});

import { useChatStore } from './useChatStore';
import { useToastStore } from './useToastStore';
import type { ChatSession } from '../types';

const session = (id: string): ChatSession =>
  ({
    id,
    title: `Chat ${id}`,
    createdAt: 1,
    updatedAt: 1,
    model: 'auto',
    roleId: 'general',
    messages: [],
  }) as unknown as ChatSession;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const warningTitles = () =>
  useToastStore
    .getState()
    .toasts.filter((t) => t.type === 'warning')
    .map((t) => t.title);

describe('useChatStore.deleteSession remote failure visibility (#512)', () => {
  beforeEach(() => {
    localStorage.clear();
    useToastStore.setState({ toasts: [] });
    useChatStore.setState({ sessions: [session('a'), session('b')], activeSessionId: 'a' });
    deleteConversation.mockReset();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('warns a signed-in user when the server copy could not be deleted', async () => {
    localStorage.setItem('supremeai_access_token', 'token');
    deleteConversation.mockResolvedValue(false);

    useChatStore.getState().deleteSession('a');
    await flush();

    expect(useChatStore.getState().sessions.map((s) => s.id)).toEqual(['b']);
    expect(useChatStore.getState().activeSessionId).toBe('b');
    expect(warningTitles()).toContain('Cloud delete failed');
  });

  it('treats a rejected request the same as a failed delete', async () => {
    localStorage.setItem('supremeai_access_token', 'token');
    deleteConversation.mockRejectedValue(new Error('network'));

    useChatStore.getState().deleteSession('a');
    await flush();

    expect(warningTitles()).toContain('Cloud delete failed');
  });

  it('stays quiet on success and for guests without a remote copy', async () => {
    localStorage.setItem('supremeai_access_token', 'token');
    deleteConversation.mockResolvedValue(true);
    useChatStore.getState().deleteSession('a');
    await flush();
    expect(warningTitles()).toEqual([]);

    localStorage.removeItem('supremeai_access_token');
    deleteConversation.mockResolvedValue(false);
    useChatStore.getState().deleteSession('b');
    await flush();
    expect(warningTitles()).toEqual([]);
  });
});
