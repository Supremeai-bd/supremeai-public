/**
 * GatewayChannelAdapter — SupremeAI backend (`supremeai-bd/supremeai`) থেকে
 * Telegram, WhatsApp, Messenger, এবং Instagram ইনবক্স বার্তা আনার অ্যাডাপ্টার।
 *
 * বাংলা মন্তব্য: কোনো ভুয়া/হার্ডকোডেড মেসেজ নেই (Zero Mock Theater)।
 * - Telegram: SupremeAI Gateway Bot/Bridge API দিয়ে সিঙ্ক হয়।
 * - WhatsApp / Messenger / Instagram: অফিশিয়াল Android NotificationListenerService
 *   (`POST /api/v1/devices/sync`) এবং SupremeAI Gateway Inbox API দিয়ে সিঙ্ক হয়।
 * - ইউজার লগইন না থাকলে বা চ্যানেল পেয়ার না থাকলে খালি তালিকা + সৎ কারণ দেখায়।
 */

import type {
  ChannelMode,
  ChannelType,
  InboxAdapter,
  InboxAvailability,
  InboxItem,
  InboxItemDetail,
  InboxListOptions,
} from '../../../packages/contracts/inbox-adapter';
import { DEFAULT_GATEWAY_URL } from '../../bridge/desktopBridge';
import { safeStorage } from '../../utils/safeStorage';

export type GatewaySocialChannel = Exclude<ChannelType, 'gmail'>;

interface RawGatewayMessage {
  id?: string | number;
  message_id?: string | number;
  event_id?: string | number;
  channel?: string;
  sender?: string;
  from?: string;
  author?: string;
  title?: string;
  subject?: string;
  chat_title?: string;
  snippet?: string;
  text?: string;
  body?: string;
  preview?: string;
  timestamp?: string | number;
  occurred_at?: string;
  created_at?: string;
  date?: string;
  unread?: boolean;
  is_unread?: boolean;
  reply_ref?: string;
  replyRef?: string;
  chat_id?: string | number;
  thread_id?: string;
}

export interface GatewayChannelAdapterDeps {
  getGatewayBase?: () => string;
  getToken?: () => string | null;
  fetchImpl?: typeof fetch;
}

export function resolveInboxGatewayBase(): string {
  const fromEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as { env?: Record<string, string | undefined> }).env
          ?.VITE_SUPREMEAI_GATEWAY_URL
      : undefined;
  return (fromEnv || DEFAULT_GATEWAY_URL || '').replace(/\/+$/, '');
}

export function resolveAuthBearerToken(): string | null {
  try {
    return (
      safeStorage.getItem('supremeai_access_token') ||
      safeStorage.getItem('supremeai_token') ||
      null
    );
  } catch {
    return null;
  }
}

export function mapGatewayMessageToInboxItem(
  raw: RawGatewayMessage,
  fallbackChannel: GatewaySocialChannel,
  index: number
): InboxItem {
  const rawText = String(raw.body || raw.text || raw.snippet || raw.preview || '').trim();
  const colonIdx = rawText.indexOf(': ');
  // বাংলা মন্তব্য: Android NotificationBridge ইভেন্টে প্রায়ই "Sender: message" ফরম্যাট থাকে।
  const inferredSender =
    colonIdx > 0 && colonIdx <= 48 ? rawText.slice(0, colonIdx).trim() : '';
  const inferredBody =
    colonIdx > 0 && colonIdx <= 48 ? rawText.slice(colonIdx + 2).trim() : rawText;

  const sender =
    String(raw.sender || raw.from || raw.author || raw.title || inferredSender || '').trim() ||
    `${fallbackChannel.charAt(0).toUpperCase()}${fallbackChannel.slice(1)} Contact`;

  const subject =
    String(raw.subject || raw.chat_title || '').trim() ||
    `${fallbackChannel.charAt(0).toUpperCase()}${fallbackChannel.slice(1)} · ${sender}`;

  const snippet = String(raw.snippet || raw.preview || inferredBody || rawText || '').slice(0, 180);

  const rawTs = raw.timestamp ?? raw.occurred_at ?? raw.created_at ?? raw.date ?? '';
  const timestamp =
    typeof rawTs === 'number' ? new Date(rawTs).toISOString() : String(rawTs || '');

  const rawId = raw.id ?? raw.message_id ?? raw.event_id ?? `${fallbackChannel}-${index}`;

  return {
    id: `${fallbackChannel}:${String(rawId)}`,
    channel: fallbackChannel,
    sender,
    subject,
    snippet,
    timestamp,
    unread: Boolean(raw.unread ?? raw.is_unread ?? false),
  };
}

function extractRawMessages(payload: unknown): RawGatewayMessage[] {
  if (Array.isArray(payload)) return payload as RawGatewayMessage[];
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  for (const key of ['items', 'messages', 'events', 'data']) {
    if (Array.isArray(obj[key])) {
      return obj[key] as RawGatewayMessage[];
    }
  }
  return [];
}

const CHANNEL_MODE_MAP: Record<GatewaySocialChannel, ChannelMode> = {
  telegram: 'cloud-oauth',
  whatsapp: 'local-webview',
  messenger: 'local-webview',
  instagram: 'local-webview',
};

const CHANNEL_DISCONNECTED_REASON: Record<GatewaySocialChannel, string> = {
  telegram: 'Connect Telegram Bot or SupremeAI Gateway sync to load Telegram chats.',
  whatsapp: 'Pair Android Notification Bridge or SupremeAI Gateway to sync WhatsApp chats.',
  messenger: 'Pair Android Notification Bridge or SupremeAI Gateway to sync Messenger chats.',
  instagram: 'Pair Android Notification Bridge or SupremeAI Gateway to sync Instagram DMs.',
};

export class GatewayChannelAdapter implements InboxAdapter {
  readonly channel: GatewaySocialChannel;
  readonly mode: ChannelMode;

  private readonly getBase: () => string;
  private readonly getToken: () => string | null;
  private readonly fetchImpl: typeof fetch;
  private readonly itemCache = new Map<string, InboxItemDetail>();

  constructor(channel: GatewaySocialChannel, deps: GatewayChannelAdapterDeps = {}) {
    this.channel = channel;
    this.mode = CHANNEL_MODE_MAP[channel];
    this.getBase = deps.getGatewayBase ?? resolveInboxGatewayBase;
    this.getToken = deps.getToken ?? resolveAuthBearerToken;
    this.fetchImpl = deps.fetchImpl ?? ((...args) => fetch(...args));
  }

  async isAvailable(): Promise<InboxAvailability> {
    const token = this.getToken();
    const base = this.getBase();
    if (!token || !base) {
      return { ok: false, reason: CHANNEL_DISCONNECTED_REASON[this.channel] };
    }
    try {
      const res = await this.fetchImpl(`${base}/api/v1/inbox/channels`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        return { ok: false, reason: CHANNEL_DISCONNECTED_REASON[this.channel] };
      }
      const data = (await res.json()) as Record<string, unknown>;
      const channelsMap =
        (data.channels as Record<string, { connected?: boolean; active?: boolean }> | undefined) ||
        (data as Record<string, { connected?: boolean; active?: boolean }>);
      const entry = channelsMap?.[this.channel];
      if (entry && (entry.connected || entry.active)) {
        return { ok: true };
      }
      return { ok: false, reason: CHANNEL_DISCONNECTED_REASON[this.channel] };
    } catch {
      return { ok: false, reason: CHANNEL_DISCONNECTED_REASON[this.channel] };
    }
  }

  async list(opts?: InboxListOptions): Promise<InboxItem[]> {
    const token = this.getToken();
    const base = this.getBase();
    if (!token || !base) return [];

    const params = new URLSearchParams({
      channel: this.channel,
      limit: String(opts?.limit ?? 20),
    });
    if (opts?.query?.trim()) {
      params.set('q', opts.query.trim());
    }

    try {
      const res = await this.fetchImpl(`${base}/api/v1/inbox/messages?${params.toString()}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        return [];
      }
      const data = (await res.json()) as unknown;
      const rawList = extractRawMessages(data);
      const mapped: InboxItem[] = [];
      for (let i = 0; i < rawList.length; i++) {
        const raw = rawList[i];
        const item = mapGatewayMessageToInboxItem(raw, this.channel, i);
        const body = String(raw.body || raw.text || raw.snippet || item.snippet);
        const replyRef = String(raw.reply_ref || raw.replyRef || raw.chat_id || raw.thread_id || '');
        this.itemCache.set(item.id, {
          ...item,
          body,
          replyRef: replyRef || undefined,
        });
        mapped.push(item);
      }
      return mapped;
    } catch {
      return [];
    }
  }

  async detail(id: string): Promise<InboxItemDetail> {
    const cached = this.itemCache.get(id);
    const token = this.getToken();
    const base = this.getBase();
    const rawId = id.startsWith(`${this.channel}:`) ? id.slice(this.channel.length + 1) : id;

    if (token && base) {
      try {
        const res = await this.fetchImpl(
          `${base}/api/v1/inbox/messages/${encodeURIComponent(rawId)}?channel=${encodeURIComponent(this.channel)}`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        if (res.ok) {
          const raw = (await res.json()) as RawGatewayMessage;
          const baseItem = mapGatewayMessageToInboxItem(raw, this.channel, 0);
          const detail: InboxItemDetail = {
            ...baseItem,
            id,
            body: String(raw.body || raw.text || raw.snippet || baseItem.snippet),
            replyRef: String(raw.reply_ref || raw.replyRef || raw.chat_id || raw.thread_id || '') || undefined,
          };
          this.itemCache.set(id, detail);
          return detail;
        }
      } catch {
        // Fall back to cached list item if detail endpoint is unavailable
      }
    }

    if (cached) return cached;
    throw new Error(`Could not load ${this.channel} message detail.`);
  }
}

/**
 * বাংলা মন্তব্য: ইউজার নিজে "Send via Bridge" ক্লিক করলেই কেবল SupremeAI Gateway-তে রিপ্লাই যায় —
 * কখনো অটো-সেন্ড হয় না।
 */
export async function sendGatewayInboxReply(
  params: {
    channel: GatewaySocialChannel;
    itemId: string;
    replyRef?: string;
    text: string;
  },
  deps: GatewayChannelAdapterDeps = {}
): Promise<{ ok: boolean; error?: string }> {
  const getBase = deps.getGatewayBase ?? resolveInboxGatewayBase;
  const getToken = deps.getToken ?? resolveAuthBearerToken;
  const fetchImpl = deps.fetchImpl ?? ((...args) => fetch(...args));

  const base = getBase();
  const token = getToken();
  if (!token || !base) {
    return { ok: false, error: 'Sign in to SupremeAI to send replies via channel bridge.' };
  }

  const rawId = params.itemId.startsWith(`${params.channel}:`)
    ? params.itemId.slice(params.channel.length + 1)
    : params.itemId;

  try {
    const res = await fetchImpl(`${base}/api/v1/inbox/reply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        channel: params.channel,
        item_id: rawId,
        reply_ref: params.replyRef,
        text: params.text,
      }),
    });
    if (!res.ok) {
      return { ok: false, error: `Channel bridge returned HTTP ${res.status}.` };
    }
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to send reply via channel bridge.',
    };
  }
}

export const telegramAdapter = new GatewayChannelAdapter('telegram');
export const whatsappAdapter = new GatewayChannelAdapter('whatsapp');
export const messengerAdapter = new GatewayChannelAdapter('messenger');
export const instagramAdapter = new GatewayChannelAdapter('instagram');
