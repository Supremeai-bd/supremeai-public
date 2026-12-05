import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UniversalInboxPanel } from './UniversalInboxPanel';
import {
  gmailAdapter,
  instagramAdapter,
  messengerAdapter,
  setInboxAdapter,
  telegramAdapter,
  whatsappAdapter,
} from '../../adapters/inbox/registry';
import { useChatStore } from '../../stores/useChatStore';
import type { InboxAdapter } from '../../../packages/contracts/inbox-adapter';

afterEach(() => {
  cleanup();
  setInboxAdapter('gmail', gmailAdapter);
  setInboxAdapter('telegram', telegramAdapter);
  setInboxAdapter('whatsapp', whatsappAdapter);
  setInboxAdapter('messenger', messengerAdapter);
  setInboxAdapter('instagram', instagramAdapter);
});

const stubAdapter = (
  channel: 'telegram' | 'whatsapp' | 'messenger' | 'instagram',
  items: Awaited<ReturnType<InboxAdapter['list']>>
): InboxAdapter => ({
  channel,
  mode: channel === 'telegram' ? 'cloud-oauth' : 'local-webview',
  isAvailable: async () => ({ ok: true }),
  list: async () => items,
  detail: async (id) => {
    const found = items.find((i) => i.id === id) ?? items[0];
    return { ...found, body: `${found.snippet} (full)` };
  },
});

describe('UniversalInboxPanel — All Chats ও সোশ্যাল/মেসেজিং চ্যানেল', () => {
  it('Gmail, Telegram, WhatsApp, Messenger ও Instagram সব চ্যানেল একটাই টপ ট্যাব বারে দেখায় এবং ডুপ্লিকেট ফিল্টার রো থাকে না', () => {
    render(<UniversalInboxPanel />);
    for (const id of ['all', 'gmail', 'telegram', 'whatsapp', 'messenger', 'instagram']) {
      expect(screen.getByTestId(`inbox-tab-${id}`)).toBeInTheDocument();
    }
    expect(screen.queryByTestId('inbox-channel-filters')).toBeNull();
    expect(screen.queryByText(/Local Desktop\/APK Sandbox Required/)).toBeNull();
  });

  it('All Chats ট্যাবে SupremeAI + Telegram + WhatsApp সব প্ল্যাটফর্মের চ্যাট একসাথে দেখায় এবং টপ ট্যাব দিয়ে ফিল্টার করে', async () => {
    useChatStore.setState({
      sessions: [
        {
          id: 's-1',
          title: 'Deploy checklist',
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_000_500,
          model: 'auto',
          roleId: 'auto',
          messages: [{ id: 'm1', role: 'user', content: 'Check release', timestamp: 1 }],
        },
      ],
      activeSessionId: 's-1',
    });

    setInboxAdapter(
      'telegram',
      stubAdapter('telegram', [
        {
          id: 'telegram:101',
          channel: 'telegram',
          sender: 'Rafiq (TG)',
          subject: 'Telegram · Ops Group',
          snippet: 'Server deploy green',
          timestamp: '2026-11-28T10:00:00Z',
          unread: true,
        },
      ])
    );
    setInboxAdapter(
      'whatsapp',
      stubAdapter('whatsapp', [
        {
          id: 'whatsapp:202',
          channel: 'whatsapp',
          sender: 'Nadia (WA)',
          subject: 'WhatsApp · Client',
          snippet: 'Invoice approved!',
          timestamp: '2026-11-28T11:00:00Z',
          unread: false,
        },
      ])
    );

    const openChat = vi.fn();
    render(<UniversalInboxPanel onOpenChat={openChat} />);

    // Defaults to "All Chats" combining SupremeAI + external channels in one unified tab bar
    expect(screen.getByTestId('inbox-all-chats-view')).toBeInTheDocument();
    for (const id of [
      'all',
      'supremeai',
      'gmail',
      'telegram',
      'whatsapp',
      'messenger',
      'instagram',
    ]) {
      expect(screen.getByTestId(`inbox-tab-${id}`)).toBeInTheDocument();
    }

    await waitFor(() => {
      expect(screen.getByTestId('inbox-entry-ai:s-1')).toBeInTheDocument();
      expect(screen.getByTestId('inbox-entry-ext:telegram:telegram:101')).toBeInTheDocument();
      expect(screen.getByTestId('inbox-entry-ext:whatsapp:whatsapp:202')).toBeInTheDocument();
    });

    // Filtering to Telegram via top tab shows only Telegram message
    fireEvent.click(screen.getByTestId('inbox-tab-telegram'));
    expect(screen.getByTestId('inbox-entry-ext:telegram:telegram:101')).toBeInTheDocument();
    expect(screen.queryByTestId('inbox-entry-ext:whatsapp:whatsapp:202')).toBeNull();
    expect(screen.queryByTestId('inbox-entry-ai:s-1')).toBeNull();

    // Filtering to AI Chats via top tab lets user open the AI chat directly
    fireEvent.click(screen.getByTestId('inbox-tab-supremeai'));
    expect(screen.getByTestId('inbox-entry-ai:s-1')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('inbox-open-ai-chat-btn'));
    expect(openChat).toHaveBeenCalledWith('s-1');
  });

  it('কোনো চ্যানেলে এখনো মেসেজ না থাকলে সৎ সিঙ্ক বার্তা দেখায় (কোনো ভুয়া মেসেজ নয়)', () => {
    render(<UniversalInboxPanel />);
    fireEvent.click(screen.getByTestId('inbox-tab-whatsapp'));
    expect(screen.getByTestId('inbox-channel-empty-whatsapp')).toBeInTheDocument();
  });
});
