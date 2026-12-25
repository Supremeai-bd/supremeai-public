/**
 * DeviceBridgeClient — OA-007 Android APK bridge-এর web দিক (T5b restore)।
 *
 * বাংলা মন্তব্য: Kotlin দিক (`src-tauri/gen/android/.../bridge/`) notification
 * capture করে queue-তে রাখে এবং monorepo T5a contract-এ পাঠায়:
 *   POST /api/v1/devices/register       → pending_pairing + 6-digit pairing code
 *   POST /api/v1/devices/{id}/confirm   → ইউজার-নিশ্চিত হলেই active
 *   POST /api/v1/devices/sync           → ইভেন্ট-ব্যাচ (শুধু active device)
 *   GET  /api/v1/devices                → এই ইউজারের ডিভাইস-তালিকা
 * এই ক্লায়েন্ট WebView JS bridge (`__SUPREMEAI_ANDROID_BRIDGE__`) দিয়ে native-কে
 * চালায়; native না থাকলে (desktop/browser) সৎ `supported: false` state ফেরে —
 * কোনো ভান করা "connected" নয়। সব bound server contract-এর সাথে মিলিয়ে:
 * batch ≤ 50, text ≤ 2000 chars, label ≤ 80 (monorepo `devices.schema.json`)।
 */

import {
  resolveAuthBearerToken,
  resolveInboxGatewayBase,
} from '../adapters/inbox/gatewayChannelAdapter';

/** OA-007 native WebView ইন্টারফেস (Kotlin `SupremeAiAndroidDeviceBridge`)। */
export interface AndroidNativeDeviceBridge {
  configure(apiBase: string, token: string): string;
  registerDevice(): void;
  confirmPairing(code: string): void;
  getState(): string;
  setPaused(paused: boolean): void;
  resetBridge(): void;
  openNotificationAccessSettings(): void;
  requestNotificationPermission(): void;
}

declare global {
  interface Window {
    __SUPREMEAI_ANDROID_BRIDGE__?: AndroidNativeDeviceBridge;
  }
}

/** native bridge থেকে আসা কাঁচা state (Kotlin `bridgeStateJson()`)। */
export interface DeviceBridgeState {
  supported: boolean;
  configured: boolean;
  paired: boolean;
  active: boolean;
  deviceId: string;
  pairingCode: string;
  listenerBound: boolean;
  paused: boolean;
  queuedEvents: number;
}

/** bridge ছাড়া প্ল্যাটফর্মে সৎ অবস্থা — ভান নয়। */
export const UNSUPPORTED_DEVICE_BRIDGE_STATE: DeviceBridgeState = {
  supported: false,
  configured: false,
  paired: false,
  active: false,
  deviceId: '',
  pairingCode: '',
  listenerBound: false,
  paused: false,
  queuedEvents: 0,
};

/** Server contract-এর apk_bridge channel সেট (inbox registry থেকে উদ্ভূত)। */
export const DEVICE_BRIDGE_CHANNELS = ['whatsapp', 'messenger', 'instagram', 'phone'] as const;
export type DeviceBridgeChannel = (typeof DEVICE_BRIDGE_CHANNELS)[number];
export type DeviceBridgeEventKind = 'notification' | 'reply';

/** Monorepo `devices.schema.json`-এর সৎ bound — client-ও একই সংখ্যা মানে। */
export const DEVICE_BRIDGE_MAX_SYNC_EVENTS = 50;
export const DEVICE_BRIDGE_MAX_EVENT_TEXT_CHARS = 2000;
export const DEVICE_BRIDGE_MAX_LABEL_CHARS = 80;

export interface DeviceBridgeEventInput {
  channel: DeviceBridgeChannel;
  kind: DeviceBridgeEventKind;
  text: string;
  occurredAt?: string;
}

export interface DeviceBridgeDeps {
  getBase?: () => string;
  getToken?: () => string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface PairedDeviceSummary {
  deviceId: string;
  platform: string;
  label: string;
  appVersion: string;
  status: 'pending_pairing' | 'active';
  createdAt: string;
  lastSync: string | null;
  eventsCount: number;
}

const BRIDGE_EVENT_NAME = 'supremeai-device-bridge';
const DEFAULT_TIMEOUT_MS = 20000;

export function getNativeDeviceBridge(): AndroidNativeDeviceBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return window.__SUPREMEAI_ANDROID_BRIDGE__;
}

export function isDeviceBridgeSupported(): boolean {
  return getNativeDeviceBridge() !== undefined;
}

function parseBridgeState(raw: string): DeviceBridgeState {
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    return {
      supported: obj.supported === true,
      configured: obj.configured === true,
      paired: obj.paired === true,
      active: obj.active === true,
      deviceId: String(obj.deviceId || ''),
      pairingCode: String(obj.pairingCode || ''),
      listenerBound: obj.listenerBound === true,
      paused: obj.paused === true,
      queuedEvents: typeof obj.queuedEvents === 'number' ? obj.queuedEvents : 0,
    };
  } catch {
    return UNSUPPORTED_DEVICE_BRIDGE_STATE;
  }
}

/** native state পড়ে — bridge না থাকলে সৎ unsupported state। */
export function getDeviceBridgeState(): DeviceBridgeState {
  const bridge = getNativeDeviceBridge();
  if (!bridge) return UNSUPPORTED_DEVICE_BRIDGE_STATE;
  return parseBridgeState(bridge.getState());
}

function parseBridgeEventDetail(detail: unknown): Record<string, unknown> {
  if (detail && typeof detail === 'object') return detail as Record<string, unknown>;
  if (typeof detail === 'string') {
    try {
      return JSON.parse(detail) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return {};
}

function waitForBridgeEvent(type: string, timeoutMs: number): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      window.removeEventListener(BRIDGE_EVENT_NAME, handler);
      reject(
        new Error('Android bridge timed out — is the SupremeAI Android app in the foreground?')
      );
    }, timeoutMs);
    const handler = (event: Event) => {
      const detail = parseBridgeEventDetail((event as CustomEvent).detail);
      if (detail.type !== type) return;
      clearTimeout(timer);
      window.removeEventListener(BRIDGE_EVENT_NAME, handler);
      resolve(detail);
    };
    window.addEventListener(BRIDGE_EVENT_NAME, handler);
  });
}

/**
 * native bridge-কে gateway base + ইউজারের নিজের token config করে।
 * bridge না থাকলে unsupported state ফেরে (throw নয় — UI সৎভাবে দেখাবে)।
 */
export function ensureNativeBridgeConfigured(deps: DeviceBridgeDeps = {}): DeviceBridgeState {
  const bridge = getNativeDeviceBridge();
  if (!bridge) return UNSUPPORTED_DEVICE_BRIDGE_STATE;
  const getBase = deps.getBase ?? resolveInboxGatewayBase;
  const getToken = deps.getToken ?? resolveAuthBearerToken;
  const base = getBase().replace(/\/+$/, '');
  const token = getToken() || '';
  if (!base || !token) return getDeviceBridgeState();
  return parseBridgeState(bridge.configure(base, token));
}

/** T5a register payload — bounds client-এও কাটা (server-এর সাথে একই সংখ্যা)। */
export function buildRegisterRequest(input: {
  label?: string;
  appVersion?: string;
  publicKey?: string;
}): Record<string, string> {
  const body: Record<string, string> = { platform: 'android' };
  const label = (input.label || '').trim().slice(0, DEVICE_BRIDGE_MAX_LABEL_CHARS);
  if (label) body.label = label;
  const appVersion = (input.appVersion || '').trim().slice(0, 20);
  if (appVersion) body.app_version = appVersion;
  const publicKey = (input.publicKey || '').trim().slice(0, 4000);
  if (publicKey) body.public_key = publicKey;
  return body;
}

/**
 * T5a sync batch payload builder — pure ও testable।
 * invalid channel/kind বা খারাপ device_id হলে loud throw; খালি text ইভেন্ট
 * বাদ দেওয়া হয় (server-এ খালি ইভেন্টের মূল্য নেই); text 2000-এ কাটা হয়।
 */
export function buildSyncBatch(
  deviceId: string,
  events: DeviceBridgeEventInput[]
): { device_id: string; events: Array<Record<string, string>> } {
  const cleanId = (deviceId || '').trim();
  if (cleanId.length < 6 || cleanId.length > 64) {
    throw new Error('Invalid device_id for sync batch (expected 6–64 chars).');
  }
  const built: Array<Record<string, string>> = [];
  for (const event of events.slice(0, DEVICE_BRIDGE_MAX_SYNC_EVENTS)) {
    if (!(DEVICE_BRIDGE_CHANNELS as readonly string[]).includes(event.channel)) {
      throw new Error(`Channel ${JSON.stringify(event.channel)} is not an apk_bridge channel.`);
    }
    if (event.kind !== 'notification' && event.kind !== 'reply') {
      throw new Error(`Kind ${JSON.stringify(event.kind)} invalid (expected notification|reply).`);
    }
    const text = (event.text || '').trim().slice(0, DEVICE_BRIDGE_MAX_EVENT_TEXT_CHARS);
    if (!text) continue;
    const item: Record<string, string> = { channel: event.channel, kind: event.kind, text };
    const occurredAt = (event.occurredAt || '').trim().slice(0, 64);
    if (occurredAt) item.occurred_at = occurredAt;
    built.push(item);
  }
  return { device_id: cleanId, events: built };
}

/**
 * ডিভাইস নিবন্ধন শুরু — server `pending_pairing` + 6-digit code দেয়।
 * ইউজার সেটি confirm না করা পর্যন্ত device active হয় না (user-permission মুহূর্ত)।
 */
export async function requestDevicePairing(
  deps: DeviceBridgeDeps = {}
): Promise<{ deviceId: string; pairingCode: string; status: string }> {
  const bridge = getNativeDeviceBridge();
  if (!bridge) {
    throw new Error(
      'Android bridge unavailable on this device — pair from the SupremeAI Android app.'
    );
  }
  ensureNativeBridgeConfigured(deps);
  const pending = waitForBridgeEvent('register-result', deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  bridge.registerDevice();
  const detail = await pending;
  if (detail.ok !== true) {
    throw new Error(String(detail.error || 'Device registration failed.'));
  }
  return {
    deviceId: String(detail.deviceId || ''),
    pairingCode: String(detail.pairingCode || ''),
    status: String(detail.status || 'pending_pairing'),
  };
}

/** ৬-ডিজিট pairing code confirm — সফল হলেই server device-কে active করে। */
export async function confirmDevicePairing(
  code: string,
  deps: DeviceBridgeDeps = {}
): Promise<void> {
  const cleanCode = (code || '').trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error('Pairing code must be exactly 6 digits.');
  }
  const bridge = getNativeDeviceBridge();
  if (!bridge) {
    throw new Error(
      'Android bridge unavailable on this device — confirm from the SupremeAI Android app.'
    );
  }
  ensureNativeBridgeConfigured(deps);
  const pending = waitForBridgeEvent('confirm-result', deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  bridge.confirmPairing(cleanCode);
  const detail = await pending;
  if (detail.ok !== true) {
    throw new Error(String(detail.error || 'Pairing was not accepted by the server.'));
  }
}

/** capture pause/resume — pause থাকলে listener ইভেন্ট নেয় না (native দিক)। */
export function setDeviceBridgePaused(paused: boolean): DeviceBridgeState {
  const bridge = getNativeDeviceBridge();
  if (!bridge) return UNSUPPORTED_DEVICE_BRIDGE_STATE;
  bridge.setPaused(paused);
  return getDeviceBridgeState();
}

/** Settings → Notification access খোলে — এটাই listener-এর user-permission দরজা। */
export function openDeviceBridgeNotificationAccessSettings(): boolean {
  const bridge = getNativeDeviceBridge();
  if (!bridge) return false;
  bridge.openNotificationAccessSettings();
  return true;
}

export function resetDeviceBridge(): void {
  getNativeDeviceBridge()?.resetBridge();
}

/**
 * API 33+ POST_NOTIFICATIONS runtime permission — bridge-এর reply-option
 * notification দেখানোর জন্য। fire-and-forget: ফলাফল UI-তে state refresh-এ দেখা যায়।
 */
export function requestDeviceBridgeNotificationPermission(): boolean {
  const bridge = getNativeDeviceBridge();
  if (!bridge) return false;
  bridge.requestNotificationPermission();
  return true;
}

/** এই ইউজারের server-এ নিবন্ধিত ডিভাইস — সৎ তালিকা (GET /api/v1/devices)। */
export async function listPairedDevices(
  deps: DeviceBridgeDeps = {}
): Promise<PairedDeviceSummary[]> {
  const getBase = deps.getBase ?? resolveInboxGatewayBase;
  const getToken = deps.getToken ?? resolveAuthBearerToken;
  const fetchImpl = deps.fetchImpl ?? ((...args) => fetch(...args));
  const base = getBase().replace(/\/+$/, '');
  const token = getToken();
  if (!base || !token) return [];

  const res = await fetchImpl(`${base}/api/v1/devices`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Device list request failed (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data)) return [];
  return data.map((item) => {
    const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    return {
      deviceId: String(obj.device_id || ''),
      platform: String(obj.platform || ''),
      label: String(obj.label || ''),
      appVersion: String(obj.app_version || ''),
      status: obj.status === 'active' ? 'active' : 'pending_pairing',
      createdAt: String(obj.created_at || ''),
      lastSync: typeof obj.last_sync === 'string' ? obj.last_sync : null,
      eventsCount: typeof obj.events_count === 'number' ? obj.events_count : 0,
    };
  });
}
