/**
 * UniversalInboxPanel — Local-First Universal Executive Inbox (Wave 4+).
 *
 * বাংলা মন্তব্য: কোনো ভুয়া/হার্ডকোডেড মেসেজ নেই (Zero Mock Theater)।
 * ১. "All Chats" ট্যাবে SupremeAI AI চ্যাট + Gmail + Telegram + WhatsApp + Messenger + Instagram
 *    সব প্ল্যাটফর্মের কথোপকথন একসাথে দেখা ও ফিল্টার করা যায়।
 * ২. Gmail চলে অফিশিয়াল Google OAuth (`gmailOAuthService.ts`) দিয়ে, আর Telegram / WhatsApp /
 *    Messenger / Instagram চলে `supremeai-bd/supremeai` Gateway ও Android Notification Bridge
 *    অ্যাডাপ্টার (`gatewayChannelAdapter.ts`) দিয়ে।
 * ৩. "AI Draft Reply" আসল `/v1/chat/completions` কল করে উত্তর ড্রাফট করে — ইউজার নিজে না
 *    পাঠানো পর্যন্ত কিছুই অটো-সেন্ড হয় না।
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Bot,
  Brain,
  Check,
  Copy,
  ExternalLink,
  LogOut,
  Mail,
  MessageCircle,
  MessageSquare,
  Pin,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { DEFAULT_GATEWAY_URL } from '../../bridge/desktopBridge';
import {
  SAVED_MEMORIES_UPDATED_EVENT,
  buildSavedMemoriesPrompt,
  getCachedSavedMemories,
  userMemoryService,
  type SavedMemory,
} from '../../services/userMemoryService';
import { extractMemoriesFromInboxMessage } from '../../utils/inboxMemoryExtractor';
import { toast } from '../../stores/useToastStore';
import {
  clearExpiredGmailSession,
  connectGmailWithGooglePopup,
  disconnectGmailAccount,
  getGmailCachedEmail,
  getGmailCachedToken,
  subscribeGmailAuthState,
} from '../../services/gmailOAuthService';
import { getInboxAdapter, listRegisteredChannels } from '../../adapters/inbox/registry';
import {
  sendGatewayInboxReply,
  type GatewaySocialChannel,
} from '../../adapters/inbox/gatewayChannelAdapter';
import { useChatStore } from '../../stores/useChatStore';
import { useI18n } from '../../utils/i18n';
import { SegmentedControl } from '../ui/SegmentedControl';
import { InboxAiChats, chatSnippet, sortInboxChats } from './InboxAiChats';
import type { ChatSession } from '../../types';
import type {
  InboxAvailability,
  InboxItem,
  InboxItemDetail,
} from '../../../packages/contracts/inbox-adapter';
import { safeStorage } from '../../utils/safeStorage';

export type ChannelType = 'gmail' | 'telegram' | 'whatsapp' | 'messenger' | 'instagram';
export type InboxFilterType = 'all' | 'supremeai' | ChannelType;
export type InboxSourceMode = 'all' | 'ai' | 'external';

/** Contract-backed item shape (packages/contracts/inbox-adapter.ts). */
export type UnifiedInboxItem = InboxItem;

interface ChannelMetaInfo {
  label: string;
  badgeClass: string;
  description: string;
}

const CHANNEL_META: Record<ChannelType, ChannelMetaInfo> = {
  gmail: {
    label: 'Gmail',
    badgeClass: 'bg-red-500/10 text-red-500 border-red-500/20',
    description: 'Official Google OAuth inbox sync',
  },
  telegram: {
    label: 'Telegram',
    badgeClass: 'bg-sky-500/10 text-sky-500 border-sky-500/20',
    description: 'SupremeAI Gateway Telegram Bot & Bridge',
  },
  whatsapp: {
    label: 'WhatsApp',
    badgeClass: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
    description: 'SupremeAI Gateway & Android Notification Bridge',
  },
  messenger: {
    label: 'Messenger',
    badgeClass: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
    description: 'SupremeAI Gateway & Android Notification Bridge',
  },
  instagram: {
    label: 'Instagram',
    badgeClass: 'bg-pink-500/10 text-pink-500 border-pink-500/20',
    description: 'SupremeAI Gateway & Android Notification Bridge',
  },
};

type UnifiedListEntry =
  | {
      kind: 'ai';
      key: string;
      channel: 'supremeai';
      session: ChatSession;
      sender: string;
      subject: string;
      snippet: string;
      timestamp: string;
      sortTs: number;
      isPinned: boolean;
      messageCount: number;
    }
  | {
      kind: 'external';
      key: string;
      channel: ChannelType;
      item: UnifiedInboxItem;
      sender: string;
      subject: string;
      snippet: string;
      timestamp: string;
      sortTs: number;
      isPinned: false;
    };

function getGatewayBase(): string {
  const fromEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as { env?: Record<string, string | undefined> }).env
          ?.VITE_SUPREMEAI_GATEWAY_URL
      : undefined;
  return (fromEnv || DEFAULT_GATEWAY_URL || '').replace(/\/+$/, '');
}

function parseTimestampMs(raw: string): number {
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatShortTime(ts: number, now: number): string {
  if (!ts) return '';
  const date = new Date(ts);
  if (now - ts < 86_400_000 && date.getDate() === new Date(now).getDate()) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export interface UniversalInboxPanelProps {
  /** When given, the inbox includes SupremeAI chats ("All Chats" & "AI Chats" tabs) and opens them with this. */
  onOpenChat?: (sessionId: string) => void;
}

export const UniversalInboxPanel: React.FC<UniversalInboxPanelProps> = ({ onOpenChat }) => {
  const { t } = useI18n();
  const availableChannels = listRegisteredChannels();
  const sessions = useChatStore((s) => s.sessions);

  const [gmailToken, setGmailToken] = useState<string | null>(() => getGmailCachedToken());
  const [gmailEmail, setGmailEmail] = useState<string | null>(() => getGmailCachedEmail());
  const [isConnectingGmail, setIsConnectingGmail] = useState(false);

  // বাংলা মন্তব্য: ফুল ইনবক্সে ডিফল্ট "All Chats" (সব প্ল্যাটফর্ম একসাথে); ব্রাউজার এমবেডে শুধু "external"।
  const [source, setSource] = useState<InboxSourceMode>(() => (onOpenChat ? 'all' : 'external'));
  const showDedicatedAiChats = Boolean(onOpenChat) && source === 'ai';
  const includeAiInStream = Boolean(onOpenChat) && source === 'all';

  const [items, setItems] = useState<UnifiedInboxItem[]>([]);
  const [channelStatus, setChannelStatus] = useState<Partial<Record<ChannelType, InboxAvailability>>>(
    {}
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<InboxItemDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [activeFilter, setActiveFilter] = useState<InboxFilterType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [replyDraft, setReplyDraft] = useState('');
  const [isDraftingAi, setIsDraftingAi] = useState(false);
  const [isSendingBridgeReply, setIsSendingBridgeReply] = useState(false);
  const [bridgeReplySent, setBridgeReplySent] = useState(false);
  const [copiedReply, setCopiedReply] = useState(false);
  const [savedMemories, setSavedMemories] = useState<SavedMemory[]>(() => getCachedSavedMemories());
  const [isSavingMemory, setIsSavingMemory] = useState(false);
  const [memorySavedCount, setMemorySavedCount] = useState<number | null>(null);

  useEffect(() => {
    const syncSaved = () => setSavedMemories(getCachedSavedMemories());
    window.addEventListener(SAVED_MEMORIES_UPDATED_EVENT, syncSaved);
    return () => window.removeEventListener(SAVED_MEMORIES_UPDATED_EVENT, syncSaved);
  }, []);

  const loadAllChannelMessages = useCallback(async (query = '') => {
    const channels = listRegisteredChannels();
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const results = await Promise.allSettled(
        channels.map(async (ch) => {
          const adapter = getInboxAdapter(ch);
          if (!adapter) return { ch, list: [] as UnifiedInboxItem[], availability: undefined };
          const [list, availability] = await Promise.all([
            adapter.list({ limit: 20, query }),
            adapter.isAvailable().catch(() => ({ ok: false })),
          ]);
          return { ch, list, availability };
        })
      );

      const merged: UnifiedInboxItem[] = [];
      const nextStatus: Partial<Record<ChannelType, InboxAvailability>> = {};
      let firstError: string | null = null;

      for (const r of results) {
        if (r.status === 'fulfilled') {
          merged.push(...r.value.list);
          if (r.value.availability) {
            nextStatus[r.value.ch] = r.value.availability;
          }
        } else {
          const msg = r.reason instanceof Error ? r.reason.message : 'Failed to load channel.';
          if (!firstError) firstError = msg;
          if (msg.toLowerCase().includes('expired')) {
            await clearExpiredGmailSession();
            setGmailToken(null);
          }
        }
      }

      setItems(merged);
      setChannelStatus(nextStatus);
      if (firstError) {
        setErrorMsg(firstError);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsub = subscribeGmailAuthState(
      (authedUser, token, restoredEmail) => {
        setGmailToken(token);
        setGmailEmail(authedUser?.email || restoredEmail || null);
      },
      () => {
        setGmailToken(null);
        setGmailEmail(null);
        setItems((prev) => prev.filter((i) => i.channel !== 'gmail'));
        setSelectedDetail((prev) => (prev?.channel === 'gmail' ? null : prev));
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    void loadAllChannelMessages();
  }, [gmailToken, loadAllChannelMessages]);

  // বাংলা মন্তব্য: Browser ট্যাবে Gmail URL-এ রিফ্রেশ চাপলে workspace store ইভেন্ট পাঠায়।
  useEffect(() => {
    const handleBrowserRefresh = () => {
      void loadAllChannelMessages(searchQuery);
    };
    window.addEventListener('supremeai-gmail-refresh', handleBrowserRefresh);
    return () => window.removeEventListener('supremeai-gmail-refresh', handleBrowserRefresh);
  }, [searchQuery, loadAllChannelMessages]);

  // Reset invalid channel filter when switching between All Chats and Channels
  useEffect(() => {
    if (!includeAiInStream && activeFilter === 'supremeai') {
      setActiveFilter('all');
    }
  }, [includeAiInStream, activeFilter]);

  const now = Date.now();

  const unifiedEntries = useMemo<UnifiedListEntry[]>(() => {
    const externalEntries: UnifiedListEntry[] = items.map((item) => ({
      kind: 'external',
      key: `ext:${item.channel}:${item.id}`,
      channel: item.channel,
      item,
      sender: item.sender,
      subject: item.subject,
      snippet: item.snippet,
      timestamp: item.timestamp,
      sortTs: parseTimestampMs(item.timestamp),
      isPinned: false,
    }));

    if (!includeAiInStream) {
      return externalEntries.sort((a, b) => b.sortTs - a.sortTs);
    }

    const aiEntries: UnifiedListEntry[] = sortInboxChats(sessions).map((session) => ({
      kind: 'ai',
      key: `ai:${session.id}`,
      channel: 'supremeai',
      session,
      sender: 'SupremeAI',
      subject: session.title || t.inboxAiUntitled,
      snippet: chatSnippet(session),
      timestamp: formatShortTime(session.updatedAt, now),
      sortTs: session.updatedAt || session.createdAt || 0,
      isPinned: Boolean(session.isPinned),
      messageCount: session.messages.filter((m) => m.role !== 'system').length,
    }));

    return [...aiEntries, ...externalEntries].sort(
      (a, b) => Number(b.isPinned) - Number(a.isPinned) || b.sortTs - a.sortTs
    );
  }, [items, includeAiInStream, sessions, t.inboxAiUntitled, now]);

  const filterChips = useMemo<InboxFilterType[]>(() => {
    const chips: InboxFilterType[] = ['all'];
    if (includeAiInStream) chips.push('supremeai');
    chips.push(...availableChannels);
    return chips;
  }, [includeAiInStream, availableChannels]);

  const channelCounts = useMemo(() => {
    const counts: Partial<Record<InboxFilterType, number>> = {
      all: unifiedEntries.length,
    };
    for (const entry of unifiedEntries) {
      counts[entry.channel] = (counts[entry.channel] || 0) + 1;
    }
    return counts;
  }, [unifiedEntries]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedEntries.filter((entry) => {
      if (activeFilter !== 'all' && entry.channel !== activeFilter) return false;
      if (!q) return true;
      if (
        entry.sender.toLowerCase().includes(q) ||
        entry.subject.toLowerCase().includes(q) ||
        entry.snippet.toLowerCase().includes(q)
      ) {
        return true;
      }
      if (entry.kind === 'ai') {
        return entry.session.messages.some(
          (m) => m.role !== 'system' && m.content.toLowerCase().includes(q)
        );
      }
      return false;
    });
  }, [unifiedEntries, activeFilter, searchQuery]);

  // Keep a valid selection when items arrive
  useEffect(() => {
    if (filteredEntries.length === 0) return;
    if (!selectedKey || !filteredEntries.some((e) => e.key === selectedKey)) {
      setSelectedKey(filteredEntries[0].key);
    }
  }, [filteredEntries, selectedKey]);

  const selectedEntry = filteredEntries.find((e) => e.key === selectedKey) || null;
  const selectedExternalItem =
    selectedEntry?.kind === 'external' ? selectedEntry.item : null;

  useEffect(() => {
    setReplyDraft('');
    setBridgeReplySent(false);
    setMemorySavedCount(null);
    if (!selectedExternalItem) {
      setSelectedDetail(null);
      return;
    }
    const adapter = getInboxAdapter(selectedExternalItem.channel);
    if (!adapter) {
      setSelectedDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    adapter
      .detail(selectedExternalItem.id)
      .then((d) => {
        if (!cancelled) setSelectedDetail(d);
      })
      .catch(() => {
        if (!cancelled) setSelectedDetail(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedExternalItem]);

  const handleConnectGmail = async () => {
    setIsConnectingGmail(true);
    setErrorMsg(null);
    try {
      const res = await connectGmailWithGooglePopup();
      if (res) {
        setGmailToken(res.accessToken);
        setGmailEmail(res.user.email || null);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Google OAuth sign-in failed.');
    } finally {
      setIsConnectingGmail(false);
    }
  };

  const handleDisconnectGmail = async () => {
    await disconnectGmailAccount();
    setGmailToken(null);
    setGmailEmail(null);
    setItems((prev) => prev.filter((i) => i.channel !== 'gmail'));
    setSelectedDetail((prev) => (prev?.channel === 'gmail' ? null : prev));
  };

  const handleAiDraft = async () => {
    if (!selectedExternalItem) return;
    setIsDraftingAi(true);
    setErrorMsg(null);
    try {
      const token =
        safeStorage.getItem('supremeai_access_token') ||
        safeStorage.getItem('supremeai_token') ||
        '';
      const bodyText = selectedDetail?.body || selectedExternalItem.snippet;
      const confirmedMemoriesBlock = buildSavedMemoriesPrompt(savedMemories);
      let memoryContext = confirmedMemoriesBlock ? `\n${confirmedMemoriesBlock}` : '';
      try {
        const memRes = await fetch(`${getGatewayBase()}/api/v1/knowledge/search`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            query: `${selectedExternalItem.subject} ${bodyText.slice(0, 200)}`.trim(),
            limit: 3,
          }),
        });
        if (memRes.ok) {
          const memData = (await memRes.json()) as { results?: Array<{ content?: string }> };
          const snippets = (memData.results || [])
            .map((r) => r.content)
            .filter(Boolean)
            .slice(0, 3);
          if (snippets.length > 0) {
            memoryContext += `\n\nRelevant Knowledge:\n${snippets.map((s, i) => `[${i + 1}] ${s}`).join('\n')}`;
          }
        }
      } catch {
        // মেমোরি রিকল ব্যর্থ হলেও মূল ড্রাফট রিপ্লাই চলবে
      }
      const res = await fetch(`${getGatewayBase()}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          model: 'auto',
          temperature: 0.3,
          max_tokens: 320,
          messages: [
            {
              role: 'system',
              content:
                'You are SupremeAI Executive Drafter. Write a concise, polite, ready-to-send reply in the same language as the incoming message. Output ONLY the draft reply body.',
            },
            {
              role: 'user',
              content: `Channel: ${selectedExternalItem.channel}\nFrom: ${selectedExternalItem.sender}\nSubject: ${selectedExternalItem.subject}\nMessage:\n${bodyText.slice(0, 2000)}${memoryContext}`,
            },
          ],
        }),
      });
      if (!res.ok) {
        throw new Error(`AI drafter returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const generated = data.choices?.[0]?.message?.content?.trim();
      if (generated) {
        setReplyDraft(generated);
      } else {
        setErrorMsg('AI drafter returned an empty response.');
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not generate AI reply draft.');
    } finally {
      setIsDraftingAi(false);
    }
  };

  const extractedInboxMemories = useMemo(() => {
    if (!selectedExternalItem) return [];
    const bodyText = selectedDetail?.body || selectedExternalItem.snippet || '';
    return extractMemoriesFromInboxMessage({
      channel: CHANNEL_META[selectedExternalItem.channel].label,
      sender: selectedExternalItem.sender,
      subject: selectedExternalItem.subject,
      body: bodyText,
      messageId: selectedExternalItem.id,
      existingMemories: savedMemories,
    });
  }, [selectedExternalItem, selectedDetail, savedMemories]);

  const handleSaveInboxMemories = async (status: 'confirmed' | 'candidate' = 'confirmed') => {
    if (!extractedInboxMemories.length) return;
    setIsSavingMemory(true);
    try {
      const res = await userMemoryService.saveStructuredItems(
        'inbox',
        extractedInboxMemories.map((m) => ({
          content: m.content,
          kind: m.kind,
          sourceRef: m.sourceRef,
          status,
        }))
      );
      setMemorySavedCount(res.added);
      toast.success(
        status === 'confirmed' ? 'Saved to AI Memory' : 'Queued for AI Memory Review',
        `${res.added} insight(s) captured from Universal Inbox`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not save to AI Memory.';
      setErrorMsg(msg);
    } finally {
      setIsSavingMemory(false);
    }
  };

  const handleOpenMailtoReply = () => {
    if (!selectedExternalItem || !replyDraft.trim()) return;
    const emailMatch = /<([^>]+@[^>]+)>|([^\s]+@([^\s]+))/.exec(selectedExternalItem.sender);
    const toAddr = emailMatch?.[1] || emailMatch?.[0] || '';
    const subject = selectedExternalItem.subject.startsWith('Re:')
      ? selectedExternalItem.subject
      : `Re: ${selectedExternalItem.subject}`;
    const mailto = `mailto:${encodeURIComponent(toAddr)}?subject=${encodeURIComponent(
      subject
    )}&body=${encodeURIComponent(replyDraft)}`;
    const link = document.createElement('a');
    link.href = mailto;
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleSendBridgeReply = async () => {
    if (
      !selectedExternalItem ||
      selectedExternalItem.channel === 'gmail' ||
      !replyDraft.trim()
    ) {
      return;
    }
    setIsSendingBridgeReply(true);
    setErrorMsg(null);
    try {
      const result = await sendGatewayInboxReply({
        channel: selectedExternalItem.channel as GatewaySocialChannel,
        itemId: selectedExternalItem.id,
        replyRef: selectedDetail?.replyRef,
        text: replyDraft.trim(),
      });
      if (result.ok) {
        setBridgeReplySent(true);
        setReplyDraft('');
      } else {
        setErrorMsg(result.error || 'Could not send reply via channel bridge.');
      }
    } finally {
      setIsSendingBridgeReply(false);
    }
  };

  const handleCopyDraft = async () => {
    if (!replyDraft.trim()) return;
    await navigator.clipboard.writeText(replyDraft);
    setCopiedReply(true);
    setTimeout(() => setCopiedReply(false), 1800);
  };

  const filterLabel = (filter: InboxFilterType): string => {
    if (filter === 'all') return 'All';
    if (filter === 'supremeai') return 'SupremeAI';
    return CHANNEL_META[filter].label;
  };

  const renderEmptyState = () => {
    if (activeFilter === 'gmail' && !gmailToken) {
      return (
        <div className="p-6 text-center space-y-3">
          <p className="text-xs text-slate-500 dark:text-slate-400">{t.wsGmailConnectTitle}</p>
          <button
            type="button"
            onClick={() => void handleConnectGmail()}
            disabled={isConnectingGmail}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Mail className="w-3.5 h-3.5" />
            <span>{isConnectingGmail ? t.wsGmailSigningIn : t.wsGmailSignInBtn}</span>
          </button>
        </div>
      );
    }

    if (
      activeFilter === 'telegram' ||
      activeFilter === 'whatsapp' ||
      activeFilter === 'messenger' ||
      activeFilter === 'instagram'
    ) {
      const meta = CHANNEL_META[activeFilter];
      const status = channelStatus[activeFilter];
      return (
        <div data-testid={`inbox-channel-empty-${activeFilter}`} className="p-5 text-center space-y-3">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold bg-white dark:bg-slate-900">
            {activeFilter === 'telegram' ? (
              <Send className="w-3.5 h-3.5 text-sky-500" />
            ) : activeFilter === 'whatsapp' ? (
              <MessageCircle className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Smartphone className="w-3.5 h-3.5 text-blue-500" />
            )}
            <span>{meta.label}</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {status?.ok
              ? `No ${meta.label} messages synced yet.`
              : status?.reason || t.inboxBridgeSyncPrompt}
          </p>
          <p className="text-[11px] text-slate-400">{meta.description}</p>
          <button
            type="button"
            onClick={() => void loadAllChannelMessages(searchQuery)}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[var(--theme-accent)] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{t.inboxSyncNow}</span>
          </button>
        </div>
      );
    }

    if (!includeAiInStream && !gmailToken && items.length === 0) {
      return (
        <div className="p-6 text-center space-y-3">
          <p className="text-xs text-slate-500 dark:text-slate-400">{t.wsGmailConnectTitle}</p>
          <button
            type="button"
            onClick={() => void handleConnectGmail()}
            disabled={isConnectingGmail}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Mail className="w-3.5 h-3.5" />
            <span>{isConnectingGmail ? t.wsGmailSigningIn : t.wsGmailSignInBtn}</span>
          </button>
          <p className="text-[11px] text-slate-400 pt-1">{t.inboxBridgeSyncPrompt}</p>
        </div>
      );
    }

    return (
      <div className="p-6 text-center text-xs text-slate-400">
        {isLoading ? t.wsGmailLoadingInbox : t.wsGmailEmptyInbox}
      </div>
    );
  };

  return (
    <div
      data-testid="universal-inbox-panel"
      className="w-full h-full flex flex-col bg-slate-50/60 dark:bg-slate-950/60 backdrop-blur-xl"
    >
      {/* Header & Zero-Cloud-Scraping Guarantee */}
      <div className="p-4 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <MessageSquare className="w-5 h-5 theme-accent-text" />
            <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Universal Executive Inbox
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>
              Unified across SupremeAI, Gmail OAuth, Telegram, WhatsApp, Messenger &amp; Instagram — Zero Cloud Scraping.
            </span>
          </p>
        </div>

        {onOpenChat && (
          <SegmentedControl
            label={t.inboxSourceLabel}
            hideLabel
            size="sm"
            value={source}
            onChange={setSource}
            testId="inbox-source"
            options={[
              { value: 'all', label: t.inboxSourceAll },
              { value: 'ai', label: t.inboxSourceAi },
              { value: 'external', label: t.inboxSourceExternal },
            ]}
          />
        )}

        <div className={`flex items-center gap-2 ${showDedicatedAiChats ? 'hidden' : ''}`}>
          <button
            type="button"
            onClick={() => void loadAllChannelMessages(searchQuery)}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{t.wsGmailRefreshBtn}</span>
          </button>

          {gmailToken ? (
            <>
              <span
                className="text-xs text-slate-600 dark:text-slate-300 hidden sm:inline"
                title={`${t.wsGmailConnectedAs} ${gmailEmail ?? ''}`}
              >
                {gmailEmail}
              </span>
              <button
                type="button"
                onClick={() => void handleDisconnectGmail()}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-500 hover:text-rose-500 cursor-pointer"
                title={t.wsGmailDisconnectBtn}
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void handleConnectGmail()}
              disabled={isConnectingGmail}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>{isConnectingGmail ? t.wsGmailSigningIn : t.wsGmailSignInBtn}</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="mx-4 mt-3 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-0.5 text-base leading-none"
            aria-label="Dismiss error"
          >
            &times;
          </button>
        </div>
      )}

      {/* Dedicated AI Chats tab */}
      {showDedicatedAiChats && onOpenChat && <InboxAiChats onOpenChat={onOpenChat} />}

      {/* Unified All Chats & Channels Split View */}
      <div
        data-testid={includeAiInStream ? 'inbox-all-chats-view' : 'inbox-channels-view'}
        className={`flex-1 flex flex-col md:flex-row min-h-0 ${showDedicatedAiChats ? 'hidden' : ''}`}
      >
        {/* Left List */}
        <div className="w-full md:w-80 lg:w-96 border-r border-slate-200/80 dark:border-slate-800/80 flex flex-col bg-white/40 dark:bg-slate-900/40">
          <div className="p-3 border-b border-slate-200/60 dark:border-slate-800/60 space-y-2.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadAllChannelMessages(searchQuery);
              }}
              className="relative"
            >
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder={includeAiInStream ? t.inboxAllSearch : t.wsGmailSearchPlaceholder}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
              />
            </form>

            {filterChips.length > 1 && (
              <div
                data-testid="inbox-channel-filters"
                className="flex items-center gap-1 overflow-x-auto pb-0.5"
              >
                {filterChips.map((filter) => {
                  const count = channelCounts[filter] || 0;
                  const connected =
                    filter === 'gmail'
                      ? Boolean(gmailToken)
                      : filter !== 'all' && filter !== 'supremeai'
                        ? Boolean(channelStatus[filter]?.ok)
                        : false;
                  return (
                    <button
                      key={filter}
                      type="button"
                      data-testid={`inbox-filter-${filter}`}
                      onClick={() => setActiveFilter(filter)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                        activeFilter === filter
                          ? 'bg-[var(--theme-accent)] text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {connected && (
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span>{filterLabel(filter)}</span>
                      {count > 0 && (
                        <span
                          className={`text-[10px] font-mono tabular-nums ${
                            activeFilter === filter ? 'opacity-90' : 'opacity-65'
                          }`}
                        >
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/50">
            {filteredEntries.length === 0 ? (
              renderEmptyState()
            ) : (
              filteredEntries.map((entry) => {
                const active = entry.key === selectedKey;
                const badgeClass =
                  entry.channel === 'supremeai'
                    ? 'bg-violet-500/10 text-violet-500 border-violet-500/20'
                    : CHANNEL_META[entry.channel].badgeClass;
                const badgeLabel =
                  entry.channel === 'supremeai' ? 'SupremeAI' : CHANNEL_META[entry.channel].label;

                return (
                  <button
                    key={entry.key}
                    type="button"
                    data-testid={`inbox-entry-${entry.key}`}
                    onClick={() => setSelectedKey(entry.key)}
                    className={`w-full p-3 text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--theme-accent)]/10 border-l-2 border-[var(--theme-accent)]'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded border ${badgeClass}`}
                        >
                          {entry.channel === 'supremeai' && <Bot className="w-2.5 h-2.5" />}
                          {badgeLabel}
                        </span>
                        {entry.isPinned && <Pin className="w-3 h-3 text-amber-500 shrink-0" />}
                      </span>
                      <span className="text-[10px] text-slate-400 truncate max-w-[110px]">
                        {entry.timestamp}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {entry.kind === 'ai' ? entry.subject : entry.sender}
                    </div>
                    {entry.kind === 'external' && (
                      <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate mt-0.5">
                        {entry.subject}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-400 truncate mt-0.5">
                      {entry.snippet}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Detail Pane: AI Chat Preview OR External Channel Reader + AI Drafter */}
        <div className="flex-1 flex flex-col bg-white dark:bg-slate-900 overflow-hidden">
          {selectedEntry?.kind === 'ai' ? (
            <div className="flex-1 flex flex-col h-full min-h-0" data-testid="inbox-ai-detail">
              <div className="p-4 border-b border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-violet-500/10 text-violet-500 border-violet-500/20">
                      <Bot className="w-3 h-3" />
                      SupremeAI
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {t.inboxAiMessages.replace('{n}', String(selectedEntry.messageCount))}
                    </span>
                  </div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate mt-1">
                    {selectedEntry.subject}
                  </h2>
                </div>
                {onOpenChat && (
                  <button
                    type="button"
                    data-testid="inbox-open-ai-chat-btn"
                    onClick={() => onOpenChat(selectedEntry.session.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer shrink-0"
                  >
                    <span>{t.inboxOpenInChat}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex-1 p-5 overflow-y-auto space-y-3">
                {selectedEntry.session.messages
                  .filter((m) => m.role !== 'system' && m.content)
                  .slice(-8)
                  .map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-xl p-3 text-xs leading-relaxed ${
                        m.role === 'user'
                          ? 'bg-[var(--theme-accent)]/10 border border-[var(--theme-accent)]/20 ml-6'
                          : 'bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 mr-6'
                      }`}
                    >
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                        {m.role === 'user' ? t.filterYou : 'SupremeAI'}
                      </div>
                      <pre className="whitespace-pre-wrap font-sans text-slate-800 dark:text-slate-200">
                        {m.content}
                      </pre>
                    </div>
                  ))}
              </div>
            </div>
          ) : selectedExternalItem ? (
            <div className="flex-1 flex flex-col h-full min-h-0" data-testid="inbox-external-detail">
              <div className="p-4 border-b border-slate-200/80 dark:border-slate-800/80 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                        CHANNEL_META[selectedExternalItem.channel].badgeClass
                      }`}
                    >
                      {CHANNEL_META[selectedExternalItem.channel].label}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {selectedExternalItem.timestamp}
                    </span>
                  </div>
                  {extractedInboxMemories.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="inbox-save-memory-btn"
                        disabled={isSavingMemory}
                        onClick={() => void handleSaveInboxMemories('confirmed')}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-violet-500/10 text-violet-600 dark:text-violet-300 border border-violet-500/25 hover:bg-violet-500/20 cursor-pointer disabled:opacity-50"
                      >
                        <Brain className="w-3.5 h-3.5" />
                        <span>
                          {isSavingMemory
                            ? 'Saving…'
                            : memorySavedCount !== null
                              ? `Saved (${memorySavedCount})`
                              : `Save to AI Memory (${extractedInboxMemories.length})`}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {selectedExternalItem.subject}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">From: {selectedExternalItem.sender}</p>
                </div>
                {extractedInboxMemories.length > 0 && (
                  <div
                    data-testid="inbox-memory-candidates"
                    className="flex flex-wrap items-center gap-1.5 pt-0.5"
                  >
                    {extractedInboxMemories.map((cand, idx) => (
                      <span
                        key={`${cand.kind}-${idx}`}
                        title={cand.content}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700/70 max-w-[260px] truncate"
                      >
                        <span className="font-mono uppercase text-[9px] text-violet-500 font-bold">
                          {cand.kind}
                        </span>
                        <span className="truncate">{cand.content}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex-1 p-5 overflow-y-auto text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                {loadingDetail ? (
                  <p className="text-slate-400">Loading full message body…</p>
                ) : (
                  <pre className="whitespace-pre-wrap font-sans">
                    {selectedDetail?.body || selectedExternalItem.snippet}
                  </pre>
                )}
              </div>

              <div className="p-4 border-t border-slate-200/80 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-950/50 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Human-Verified Reply Draft (Never auto-sent)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleAiDraft()}
                    disabled={isDraftingAi}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-[var(--theme-accent)]/10 text-[var(--theme-accent)] cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{isDraftingAi ? 'Generating via SupremeAI…' : 'AI Draft Reply'}</span>
                  </button>
                </div>

                <textarea
                  rows={3}
                  value={replyDraft}
                  onChange={(e) => {
                    setReplyDraft(e.target.value);
                    setBridgeReplySent(false);
                  }}
                  placeholder="Click 'AI Draft Reply' or compose your reply here…"
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 resize-none"
                />

                {bridgeReplySent && (
                  <div className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" />
                    <span>Reply queued via SupremeAI Bridge.</span>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={!replyDraft.trim()}
                    onClick={() => void handleCopyDraft()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-40"
                  >
                    {copiedReply ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedReply ? 'Copied' : 'Copy Draft'}</span>
                  </button>
                  {selectedExternalItem.channel === 'gmail' ? (
                    <button
                      type="button"
                      disabled={!replyDraft.trim()}
                      onClick={handleOpenMailtoReply}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-40"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open in Mail Client to Send</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="inbox-send-bridge-btn"
                      disabled={!replyDraft.trim() || isSendingBridgeReply}
                      onClick={() => void handleSendBridgeReply()}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl theme-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-40"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {isSendingBridgeReply ? t.inboxSendingReply : t.inboxSendViaBridge}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-center text-xs text-slate-400">
              Select any chat or connect a channel (Gmail, Telegram, WhatsApp, Messenger, Instagram) to inspect and draft replies.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
