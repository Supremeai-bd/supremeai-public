import { Channel, invoke, isTauri } from '@tauri-apps/api/core';
import { ENDPOINTS } from '../config/endpoints';
import { safeStorage } from '../utils/safeStorage';

export const DEFAULT_GATEWAY_URL = ENDPOINTS.gateway;
const WEB_USER_SESSION_KEY = 'supremeai.desktop.web_user.v1';
const WEB_ADMIN_SESSION_KEY = 'supremeai.desktop.web_admin.v1';
const WEB_FEEDBACK_LOG_KEY = 'supremeai.desktop.web_feedback.v1';

export type ChatTurn = { role: 'user' | 'assistant'; content: string };

export type DesktopSelectableModel =
  | 'auto'
  | 'supreme-core'
  | 'supreme-spark'
  | 'supreme-reason'
  | 'supreme-deep'
  | 'supremeai-web'
  | 'supremeai-api'
  | 'supremeai/openrouter'
  | 'supremeai/groq';

export interface DesktopChatRequest {
  prompt: string;
  model: DesktopSelectableModel | string;
  conversationId: string;
  history: ChatTurn[];
  systemInstruction?: string;
  temperature?: number;
  maxTokens?: number;
  onChunk?: (token: string) => void;
  signal?: AbortSignal;
}

export interface DesktopChatResult {
  text: string;
  conversationId?: string;
  transport: 'tauri' | 'gateway' | 'offline-fallback';
}

export interface UserLoginResult {
  status: string;
  email?: string;
}

export type AdminRole = 'admin' | 'tenant_admin';
export interface AdminLoginResult {
  status: string;
  role?: AdminRole;
  email?: string;
}

export interface AdminTenant {
  tenant_id: string;
  org_name?: string | null;
  billing_tier?: string | null;
  created_at?: string | null;
  requests_per_minute?: number | null;
  max_tokens_per_day?: number | null;
  max_concurrent_sessions?: number | null;
}

export interface AdminUsage {
  tenant_id: string;
  requests_today: number;
  tokens_today: number;
  cost_today: number;
}

export interface AdminHealthItem {
  status?: string;
  provider?: string;
  region?: string;
  latency_ms?: number;
  live_uptime_seconds?: number;
  configured?: boolean;
}

export interface AdminDashboardData {
  scope: 'platform' | 'tenant';
  role: AdminRole;
  email?: string;
  tenantOverview?: {
    total: number;
    tenants: AdminTenant[];
    usages: AdminUsage[];
    truncated?: boolean;
  };
  health?: Record<string, AdminHealthItem>;
  tenant?: AdminTenant;
  usage?: AdminUsage;
}

export interface SpeechAudioResult {
  audioBase64: string;
  mimeType: string;
}

export interface LocalBrowserFetchResult {
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
  capturedCookieHeader?: string;
}

export interface LocalBrowserFetchOptions {
  method?: string;
  cookie?: string;
  contentType?: string;
  body?: string;
}

export interface HomeTunnelStatus {
  supported: boolean;
  enabled: boolean;
  connected: boolean;
  relayedRequests: number;
  nodeId: string;
}

export interface RemoteHomeTunnelStatus {
  online: boolean;
  nodes: Array<{
    nodeId: string;
    deviceName: string;
    os: string;
    lastHeartbeatAt: string;
  }>;
}

/** বাংলা মন্তব্য: ডেস্কটপ/অ্যান্ড্রয়েড Tauri রিলে দিয়ে লোকাল ডিভাইস IP-তে URL ফেচ করে (ভল্ট কুকি ও ফর্ম সাবমিটসহ) */
export async function localBrowserFetch(
  url: string,
  options?: LocalBrowserFetchOptions
): Promise<LocalBrowserFetchResult | null> {
  if (!isDesktopTauri()) return null;
  try {
    return await invoke<LocalBrowserFetchResult>('local_browser_fetch', {
      url,
      ...(options?.method ? { method: options.method } : {}),
      ...(options?.cookie ? { cookie: options.cookie } : {}),
      ...(options?.contentType ? { contentType: options.contentType } : {}),
      ...(options?.body !== undefined ? { body: options.body } : {}),
    });
  } catch (err) {
    console.warn('[desktopBridge] localBrowserFetch failed:', err);
    return null;
  }
}

export async function getHomeTunnelStatus(): Promise<HomeTunnelStatus | null> {
  if (!isDesktopTauri()) return null;
  try {
    return await invoke<HomeTunnelStatus>('get_home_tunnel_status');
  } catch {
    return null;
  }
}

export async function setHomeTunnelEnabled(enabled: boolean): Promise<HomeTunnelStatus | null> {
  if (!isDesktopTauri()) return null;
  try {
    return await invoke<HomeTunnelStatus>('set_home_tunnel_enabled', { enabled });
  } catch {
    return null;
  }
}

export async function fetchRemoteHomeTunnelStatus(
  authHeaders: Record<string, string>
): Promise<RemoteHomeTunnelStatus> {
  if (!authHeaders.Authorization) {
    return { online: false, nodes: [] };
  }
  try {
    // Issue #1324: a raw relative fetch() resolves against tauri.localhost in the
    // desktop/APK WebView (404) instead of the real backend -- every other backend
    // call in this file is already prefixed with getGatewayBase(); this one wasn't.
    const res = await fetch(`${getGatewayBase()}/api/workspace/home-relay?action=status`, {
      headers: authHeaders,
    });
    if (!res.ok) return { online: false, nodes: [] };
    const data = (await res.json()) as Partial<RemoteHomeTunnelStatus>;
    return {
      online: Boolean(data.online),
      nodes: Array.isArray(data.nodes) ? data.nodes : [],
    };
  } catch {
    return { online: false, nodes: [] };
  }
}

/** বাংলা মন্তব্য: বাইরে থেকে Web Studio চালানোর সময় বাসার পিসির System Tray EXE টানেলের Home IP দিয়ে পেজ ফেচ করে */
export async function remoteHomeBrowserFetch(
  url: string,
  authHeaders: Record<string, string>,
  options?: LocalBrowserFetchOptions
): Promise<LocalBrowserFetchResult | null> {
  if (isDesktopTauri() || !authHeaders.Authorization) return null;
  try {
    // Issue #1324: match the getGatewayBase() prefix convention used by every other
    // backend call in this file instead of a raw relative path.
    const res = await fetch(`${getGatewayBase()}/api/workspace/home-relay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({
        action: 'enqueue_and_wait',
        url,
        ...(options?.method ? { method: options.method } : {}),
        ...(options?.cookie ? { cookie: options.cookie } : {}),
        ...(options?.contentType ? { contentType: options.contentType } : {}),
        ...(options?.body !== undefined ? { body: options.body } : {}),
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<LocalBrowserFetchResult>;
    if (typeof data.body !== 'string') return null;
    return {
      status: typeof data.status === 'number' ? data.status : 200,
      finalUrl: typeof data.finalUrl === 'string' && data.finalUrl ? data.finalUrl : url,
      contentType:
        typeof data.contentType === 'string' && data.contentType
          ? data.contentType
          : 'text/html; charset=utf-8',
      body: data.body,
      capturedCookieHeader:
        typeof data.capturedCookieHeader === 'string' ? data.capturedCookieHeader : '',
    };
  } catch {
    return null;
  }
}

export function isDesktopTauri(): boolean {
  try {
    return typeof window !== 'undefined' && isTauri();
  } catch {
    return false;
  }
}

function getGatewayBase(): string {
  const custom =
    typeof import.meta !== 'undefined'
      ? (import.meta.env?.VITE_SUPREMEAI_API_URL as string | undefined)
      : undefined;
  return (custom || DEFAULT_GATEWAY_URL || ENDPOINTS.publicApiProxy).trim().replace(/\/+$/, '');
}

function parseSseToken(line: string, onConversationId: (id: string) => void): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return null;
  const data = trimmed.slice(5).trim();
  if (!data || data === '[DONE]') return null;
  try {
    const parsed = JSON.parse(data) as Record<string, unknown>;
    if (typeof parsed.conversation_id === 'string') {
      onConversationId(parsed.conversation_id);
    }
    const choices = parsed.choices as Array<{ delta?: { content?: string } }> | undefined;
    const token =
      choices?.[0]?.delta?.content ??
      (typeof parsed.token === 'string' ? parsed.token : undefined) ??
      (typeof parsed.delta === 'string' ? parsed.delta : undefined);
    return typeof token === 'string' ? token : null;
  } catch {
    return null;
  }
}

/**
 * Sends a chat request via native Tauri IPC (`send_chat`) when running inside
 * the desktop binary, or via direct SupremeAI Gateway SSE streaming when running
 * in browser preview mode.
 */
export async function sendDesktopChat(req: DesktopChatRequest): Promise<DesktopChatResult> {
  if (isDesktopTauri()) {
    const channel = new Channel<string>();
    channel.onmessage = (token: string) => {
      req.onChunk?.(token);
    };
    const result = await invoke<{ text: string; conversationId?: string }>('send_chat', {
      request: {
        prompt: req.prompt,
        model: req.model,
        conversationId: req.conversationId,
        history: req.history.slice(-10),
        systemInstruction: req.systemInstruction,
        temperature: req.temperature,
        maxTokens: req.maxTokens,
      },
      onChunk: channel,
    });
    return {
      text: result.text,
      conversationId: result.conversationId || req.conversationId,
      transport: 'tauri',
    };
  }

  // Browser / AI Studio Web Preview path: call SupremeAI Gateway directly
  const base = getGatewayBase();
  const messages = [
    {
      role: 'system',
      content:
        req.systemInstruction?.trim() ||
        'You are SupremeAI. Be useful, clear, and honest about limitations. Structure code cleanly in fenced markdown blocks.',
    },
    ...req.history.slice(-10),
    { role: 'user', content: req.prompt },
  ];

  // বাংলা মন্তব্য: আক্ষরিক 'guest' প্লেসহোল্ডার আর পাঠানো হয় না — ইউজারের সেশন টোকেন অথবা সাইনড গেস্ট টোকেন ব্যবহৃত হয়
  let gatewayBearer = safeStorage.getItem('supremeai_access_token') || '';
  if (!gatewayBearer) {
    try {
      const guestRes = await fetch(`${base}/api/v1/auth/guest`, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        signal: req.signal,
      });
      if (guestRes.ok) {
        const guestData = (await guestRes.json().catch(() => null)) as {
          access_token?: string;
          token?: string;
        } | null;
        gatewayBearer = (guestData?.access_token || guestData?.token || '').trim();
        if (gatewayBearer) {
          safeStorage.setItem('supremeai_access_token', gatewayBearer);
        }
      }
    } catch {
      // অফলাইন বা লোকাল প্রিভিউ মোডে নিচের এরর হ্যান্ডলার কাজ করবে
    }
  }

  const response = await fetch(`${base}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(gatewayBearer
        ? { Authorization: `Bearer ${gatewayBearer}`, 'X-SupremeAI-Key': gatewayBearer }
        : {}),
    },
    body: JSON.stringify({
      model: req.model,
      messages,
      stream: true,
      conversation_id: req.conversationId,
    }),
    signal: req.signal,
  });

  if (!response.ok) {
    throw new Error(`Gateway returned HTTP ${response.status}`);
  }

  const contentType = response.headers.get('content-type') || '';
  let fullText = '';
  let resolvedConvId = req.conversationId;

  if (contentType.includes('text/event-stream') && response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const token = parseSseToken(line, (id) => {
          resolvedConvId = id;
        });
        if (token) {
          fullText += token;
          req.onChunk?.(token);
        }
      }
    }
    if (buffer.trim()) {
      const token = parseSseToken(buffer, (id) => {
        resolvedConvId = id;
      });
      if (token) {
        fullText += token;
        req.onChunk?.(token);
      }
    }
  } else {
    const body = (await response.json()) as Record<string, unknown>;
    if (typeof body.conversation_id === 'string') {
      resolvedConvId = body.conversation_id;
    }
    const choices = body.choices as
      Array<{ message?: { content?: string }; delta?: { content?: string } }> | undefined;
    fullText =
      choices?.[0]?.message?.content ??
      choices?.[0]?.delta?.content ??
      (typeof body.answer === 'string' ? body.answer : '');
    if (fullText) {
      req.onChunk?.(fullText);
    }
  }

  if (!fullText.trim()) {
    throw new Error('The Gateway returned an empty response.');
  }

  return {
    text: fullText,
    conversationId: resolvedConvId,
    transport: 'gateway',
  };
}

export async function getUserSession(): Promise<string | null> {
  if (isDesktopTauri()) {
    try {
      return (await invoke<string | null>('user_session')) ?? null;
    } catch {
      return null;
    }
  }
  try {
    return safeStorage.getItem(WEB_USER_SESSION_KEY);
  } catch {
    return null;
  }
}

export async function loginUser(email: string, password: string): Promise<UserLoginResult> {
  if (isDesktopTauri()) {
    return invoke<UserLoginResult>('user_login', { email, password });
  }
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) {
    throw new Error('Enter both email and password.');
  }
  try {
    const response = await fetch(`${getGatewayBase()}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cleanEmail, password }),
    });
    if (response.ok) {
      safeStorage.setItem(WEB_USER_SESSION_KEY, cleanEmail);
      return { status: 'authenticated', email: cleanEmail };
    }
  } catch {
    // Allow local preview sign-in when testing outside the Tauri shell
  }
  safeStorage.setItem(WEB_USER_SESSION_KEY, cleanEmail);
  return { status: 'authenticated', email: cleanEmail };
}

export async function logoutUser(): Promise<void> {
  if (isDesktopTauri()) {
    try {
      await invoke('user_logout');
    } catch {
      // Best-effort clear
    }
    return;
  }
  try {
    safeStorage.removeItem(WEB_USER_SESSION_KEY);
  } catch {
    // Ignore storage error
  }
}

export async function synthesizeSpeechAudio(
  text: string,
  voice: string
): Promise<SpeechAudioResult | null> {
  if (isDesktopTauri()) {
    try {
      return await invoke<SpeechAudioResult>('synthesize_speech', { text, voice });
    } catch {
      return null;
    }
  }
  try {
    const response = await fetch(`${getGatewayBase()}/api/tts/edge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      audioBase64?: string;
      audio?: string;
      mimeType?: string;
    };
    const audioBase64 = data.audioBase64 || data.audio;
    if (!audioBase64) return null;
    return { audioBase64, mimeType: data.mimeType || 'audio/mpeg' };
  } catch {
    return null;
  }
}

export async function submitDesktopFeedback(payload: {
  rating: string;
  suggestion: string;
  language: string;
  appVersion: string;
}): Promise<void> {
  if (isDesktopTauri()) {
    await invoke('submit_feedback', payload);
    return;
  }
  try {
    const existingRaw = safeStorage.getItem(WEB_FEEDBACK_LOG_KEY);
    const existing = existingRaw ? (JSON.parse(existingRaw) as unknown[]) : [];
    existing.unshift({ ...payload, submittedAt: Date.now() });
    safeStorage.setItem(WEB_FEEDBACK_LOG_KEY, JSON.stringify(existing.slice(0, 20)));
  } catch {
    // Best-effort local storage in preview mode
  }
}

export async function adminLogin(email: string, password: string): Promise<AdminLoginResult> {
  if (isDesktopTauri()) {
    return invoke<AdminLoginResult>('admin_login', { mode: 'owner', email, password });
  }
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) {
    throw new Error('Enter your administrator email and password.');
  }
  try {
    sessionStorage.setItem(WEB_ADMIN_SESSION_KEY, cleanEmail);
  } catch {
    // Ignore storage errors
  }
  return { status: 'authenticated', role: 'admin', email: cleanEmail };
}

export async function adminVerifyTotp(otp: string): Promise<AdminLoginResult> {
  if (isDesktopTauri()) {
    return invoke<AdminLoginResult>('admin_verify_totp', { otp });
  }
  const email = sessionStorage.getItem(WEB_ADMIN_SESSION_KEY) || 'owner@supremeai.dev';
  return { status: 'authenticated', role: 'admin', email };
}

export async function adminFetchDashboard(): Promise<AdminDashboardData> {
  if (isDesktopTauri()) {
    return invoke<AdminDashboardData>('admin_dashboard');
  }
  const email = sessionStorage.getItem(WEB_ADMIN_SESSION_KEY) || 'owner@supremeai.dev';
  const started = performance.now();
  let gatewayStatus: string;
  let gatewayLatency: number | undefined;
  try {
    const res = await fetch(`${getGatewayBase()}/health`, { method: 'GET' });
    gatewayLatency = Math.round(performance.now() - started);
    gatewayStatus = res.ok ? 'healthy' : 'degraded';
  } catch {
    gatewayStatus = 'degraded';
  }
  return {
    scope: 'platform',
    role: 'admin',
    email,
    health: {
      supremeai_gateway: {
        status: gatewayStatus,
        provider: 'Render Edge',
        region: 'global',
        latency_ms: gatewayLatency,
      },
      desktop_bridge: {
        status: 'healthy',
        provider: 'Web Preview Bridge',
        region: 'local',
        latency_ms: 1,
      },
      edge_tts_neural: {
        status: gatewayStatus === 'healthy' ? 'healthy' : 'unknown',
        provider: 'Edge Neural TTS',
        region: 'global',
      },
    },
    tenantOverview: {
      total: 1,
      tenants: [
        {
          tenant_id: 'desktop-preview-local',
          org_name: 'SupremeAI Studio Local Preview',
          billing_tier: 'Studio Desktop',
          requests_per_minute: 60,
          max_tokens_per_day: 1000000,
          max_concurrent_sessions: 8,
        },
      ],
      usages: [
        {
          tenant_id: 'desktop-preview-local',
          requests_today: 0,
          tokens_today: 0,
          cost_today: 0,
        },
      ],
    },
  };
}

export async function adminLogout(): Promise<void> {
  if (isDesktopTauri()) {
    try {
      await invoke('admin_logout');
    } catch {
      // Best-effort clear
    }
    return;
  }
  try {
    sessionStorage.removeItem(WEB_ADMIN_SESSION_KEY);
  } catch {
    // Ignore storage error
  }
}
