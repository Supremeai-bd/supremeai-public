/**
 * বাংলা মন্তব্য: Node-এর রিয়েল-টাইম ক্রস-প্ল্যাটফর্ম sync hub (Web, Desktop, Android/iOS, VS Code)।
 * Last-Write-Wins (epoch ms), SSE fan-out, লোকাল ভল্ট ও Supabase স্থায়িত্ব — আগে
 * `src/server/routes/sync.ts`-এর Express route-এর ভেতরে ছিল। এখন HTTP অংশ unified Hono route
 * (`src/api/routes/sync.ts`)-এ, আর এই ফাইল শুধু store/fan-out (`SyncBackend`) দেয়।
 *
 * Late binding: `server.ts` Hono API আগে mount করে (express.json-এর আগে), কিন্তু hub-এর identity
 * resolver ও Supabase ক্লায়েন্ট আসে পরে `registerPreferencesRoutes`-এ। তাই mount পায়
 * `nodeSyncBackend` (এই মডিউলের proxy), আর preferences route `installSyncHub()` দিয়ে আসল hub বসায়।
 * hub না বসলে proxy throw করে → route 503 দেয় (নীরবে guest নয়)।
 */
import fs from 'fs';
import path from 'path';
import { secureRandomToken } from '../utils/secureRandom';
import type {
  SyncBackend,
  SyncDomain,
  SyncEnvelope,
  SyncPlatform,
  SyncSubscriber,
} from '../api/routes/sync';

export type ServerSyncDomain = SyncDomain;
export type ServerSyncPlatform = SyncPlatform;
export type ServerSyncEnvelope<T = unknown> = SyncEnvelope<T>;

interface UserSyncStateRecord {
  userId: string;
  domains: Partial<Record<SyncDomain, SyncEnvelope>>;
  preferences: Record<string, unknown>;
  updatedAt: number;
}

interface HubSubscriber extends SyncSubscriber {
  id: string;
}

export interface SyncHubContext {
  /** token → user key (email বা `apikey:<hash>`); null = guest। */
  resolveUserKey: (token: string) => Promise<string | null>;
  supabaseRestRequest?: (
    pathAndQuery: string,
    method: string,
    body?: unknown,
    prefer?: string
  ) => Promise<unknown>;
}

export interface SyncHubHandle {
  publishPreferencesChange: (
    userKey: string,
    preferences: Record<string, unknown>,
    sourceDeviceId?: string,
    sourcePlatform?: SyncPlatform
  ) => Promise<void>;
  getMergedPreferences: (userKey: string) => Promise<Record<string, unknown> | null>;
  saveMergedPreferences: (userKey: string, preferences: Record<string, unknown>) => Promise<void>;
}

export type NodeSyncHub = SyncHubHandle & Required<SyncBackend>;

export function createSyncHub(ctx: SyncHubContext): NodeSyncHub {
  const SYNC_VAULT_PATH = path.join(process.cwd(), '.supremeai-sync-state.json');
  const subscribersByUser = new Map<string, Set<HubSubscriber>>();

  const loadLocalVault = (): Record<string, UserSyncStateRecord> => {
    try {
      if (fs.existsSync(SYNC_VAULT_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(SYNC_VAULT_PATH, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          return parsed as Record<string, UserSyncStateRecord>;
        }
      }
    } catch {
      // বাংলা মন্তব্য: ডিস্ক ফাইল অনুপস্থিত বা ক্ষতিগ্রস্ত হলে মেমোরি ফলব্যাক ব্যবহৃত হবে
    }
    return {};
  };

  const memoryState = new Map<string, UserSyncStateRecord>(Object.entries(loadLocalVault()));

  const persistUserRecord = async (record: UserSyncStateRecord): Promise<void> => {
    memoryState.set(record.userId, record);
    try {
      fs.writeFileSync(
        SYNC_VAULT_PATH,
        JSON.stringify(Object.fromEntries(memoryState.entries()), null, 2),
        { mode: 0o600 }
      );
    } catch {
      // Ignore read-only filesystem errors
    }
    if (ctx.supabaseRestRequest) {
      try {
        await ctx.supabaseRestRequest(
          'platform_settings',
          'POST',
          [
            {
              id: `user_sync:${record.userId}`,
              value: record,
              updated_at: new Date(record.updatedAt).toISOString(),
            },
          ],
          'resolution=merge-duplicates,return=minimal'
        );
      } catch {
        // বাংলা মন্তব্য: Supabase অফলাইন থাকলে লোকাল ও মেমোরি স্টেট অক্ষত থাকবে
      }
    }
  };

  const loadUserRecord = async (userKey: string): Promise<UserSyncStateRecord> => {
    const existing = memoryState.get(userKey);
    if (ctx.supabaseRestRequest) {
      try {
        const encodedId = encodeURIComponent(`user_sync:${userKey}`);
        const rows = await ctx.supabaseRestRequest(
          `platform_settings?id=eq.${encodedId}&select=value`,
          'GET'
        );
        const remoteVal = Array.isArray(rows)
          ? (rows[0] as { value?: unknown } | undefined)?.value
          : (rows as { value?: unknown } | null)?.value;
        if (remoteVal && typeof remoteVal === 'object') {
          const remoteRec = remoteVal as UserSyncStateRecord;
          if (!existing || Number(remoteRec.updatedAt || 0) >= existing.updatedAt) {
            const normalized: UserSyncStateRecord = {
              userId: userKey,
              domains:
                remoteRec.domains && typeof remoteRec.domains === 'object' ? remoteRec.domains : {},
              preferences:
                remoteRec.preferences && typeof remoteRec.preferences === 'object'
                  ? remoteRec.preferences
                  : {},
              updatedAt: Number(remoteRec.updatedAt || Date.now()),
            };
            memoryState.set(userKey, normalized);
            return normalized;
          }
        }
      } catch {
        // Offline fallback to memoryState
      }
    }
    if (existing) return existing;
    const fresh: UserSyncStateRecord = {
      userId: userKey,
      domains: {},
      preferences: {},
      updatedAt: Date.now(),
    };
    memoryState.set(userKey, fresh);
    return fresh;
  };

  const broadcast = (userKey: string, envelope: SyncEnvelope, excludeDeviceId?: string): void => {
    const subs = subscribersByUser.get(userKey);
    if (!subs || subs.size === 0) return;
    const frame = `event: sync\ndata: ${JSON.stringify(envelope)}\n\n`;
    for (const sub of subs) {
      if (excludeDeviceId && sub.deviceId && sub.deviceId === excludeDeviceId) continue;
      try {
        sub.send(frame);
      } catch {
        subs.delete(sub);
      }
    }
  };

  return {
    resolveUserKey: (token) => ctx.resolveUserKey(token),

    async snapshot(userKey) {
      const record = await loadUserRecord(userKey);
      return {
        userId: userKey,
        envelopes: Object.values(record.domains).filter(Boolean) as SyncEnvelope[],
        preferences: record.preferences,
      };
    },

    async upsert(userKey, envelope) {
      const record = await loadUserRecord(userKey);
      const current = record.domains[envelope.domain];
      const accepted = !current || envelope.updatedAt >= current.updatedAt;
      if (accepted) {
        record.domains[envelope.domain] = envelope;
        record.updatedAt = Math.max(record.updatedAt, envelope.updatedAt);
        if (
          envelope.domain === 'preferences' &&
          envelope.payload &&
          typeof envelope.payload === 'object'
        ) {
          record.preferences = {
            ...record.preferences,
            ...(envelope.payload as Record<string, unknown>),
          };
        }
        await persistUserRecord(record);
        broadcast(userKey, envelope, envelope.deviceId);
      }
      return { accepted, envelope: record.domains[envelope.domain] as SyncEnvelope };
    },

    subscribe(userKey, subscriber) {
      let set = subscribersByUser.get(userKey);
      if (!set) {
        set = new Set<HubSubscriber>();
        subscribersByUser.set(userKey, set);
      }
      const entry: HubSubscriber = { ...subscriber, id: `${Date.now()}_${secureRandomToken(6)}` };
      set.add(entry);
      return {
        activeDevices: set.size,
        unsubscribe() {
          const active = subscribersByUser.get(userKey);
          if (!active) return;
          active.delete(entry);
          if (active.size === 0) subscribersByUser.delete(userKey);
        },
      };
    },

    async publishPreferencesChange(
      userKey,
      preferences,
      sourceDeviceId = 'preferences-api',
      sourcePlatform = 'web'
    ) {
      const record = await loadUserRecord(userKey);
      const now = Date.now();
      record.preferences = { ...record.preferences, ...preferences };
      const envelope: SyncEnvelope = {
        v: 1,
        protocolVersion: '1.0.0',
        domain: 'preferences',
        deviceId: sourceDeviceId,
        platform: sourcePlatform,
        updatedAt: now,
        revision: 1,
        payload: record.preferences,
      };
      record.domains.preferences = envelope;
      record.updatedAt = now;
      await persistUserRecord(record);
      broadcast(userKey, envelope, sourceDeviceId);
    },

    async getMergedPreferences(userKey) {
      const record = await loadUserRecord(userKey);
      return Object.keys(record.preferences).length > 0 ? record.preferences : null;
    },

    async saveMergedPreferences(userKey, preferences) {
      const record = await loadUserRecord(userKey);
      record.preferences = { ...record.preferences, ...preferences };
      record.updatedAt = Date.now();
      await persistUserRecord(record);
    },
  };
}

let installedHub: NodeSyncHub | null = null;

/** `registerPreferencesRoutes` আসল hub বসায়; টেস্ট `null` দিয়ে খুলে ফেলতে পারে। */
export function installSyncHub(hub: NodeSyncHub | null): void {
  installedHub = hub;
}

function requireHub(): NodeSyncHub {
  if (!installedHub) throw new Error('Sync hub is not ready yet.');
  return installedHub;
}

/** Hono mount-এর জন্য late-bound proxy — প্রতিটি কল তখনকার বসানো hub-এ যায়। */
export const nodeSyncBackend: Required<SyncBackend> = {
  resolveUserKey: (token) => requireHub().resolveUserKey(token),
  snapshot: (userKey) => requireHub().snapshot(userKey),
  upsert: (userKey, envelope) => requireHub().upsert(userKey, envelope),
  subscribe: (userKey, subscriber) => requireHub().subscribe(userKey, subscriber),
};
