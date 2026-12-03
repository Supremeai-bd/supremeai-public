import { env, resolveApiUrl } from '../config/env';
import { nativeOrBrowserFetch } from '../bridge/platform';
import { getSyncAuthToken, getSyncDeviceId, getSyncPlatform } from '../sync/realtimeSync';

let isHydrating = false;
let pendingPatch: Record<string, unknown> = {};
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingToken: string | null = null;
let queueGeneration = 0;
let preferencesRevision = 0;
let flushInFlight: { generation: number; token: string; promise: Promise<boolean> } | null = null;

// বাংলা মন্তব্য: hydration চলাকালে নতুন local edit হলে পুরোনো GET দিয়ে overwrite নয়।
export function getPreferencesRevision(): number {
  return preferencesRevision;
}

function getAuthToken(): string | null {
  return getSyncAuthToken();
}

export function isPreferencesHydrating(): boolean {
  return isHydrating;
}

export function setPreferencesHydrating(value: boolean): void {
  isHydrating = value;
}

export function clearPendingPreferences(): void {
  queueGeneration += 1;
  preferencesRevision += 1;
  pendingToken = null;
  pendingPatch = {};
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

export async function pushPreferencesNow(patch: Record<string, unknown>): Promise<boolean> {
  const token = getAuthToken();
  if (!token || env.isMockEnabled) return false;
  if (!patch || Object.keys(patch).length === 0) return true;

  try {
    const endpoint = resolveApiUrl('/api/v1/user/preferences');
    const res = await nativeOrBrowserFetch(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'X-SupremeAI-Key': token,
          'X-Device-Id': getSyncDeviceId(),
          'X-Sync-Platform': getSyncPlatform(),
        },
        credentials: 'same-origin',
        keepalive: true,
        body: JSON.stringify(patch),
      },
      15_000
    );
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    // বাংলা মন্তব্য: HTTP 200 হলেও backend explicit unsaved/error বললে success নয়।
    return Boolean(
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      data.persisted !== false &&
      data.status !== 'error'
    );
  } catch {
    return false;
  }
}

export async function flushPendingPreferences(): Promise<boolean> {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  const token = getAuthToken();
  const active = flushInFlight;
  if (active && active.generation === queueGeneration && active.token === token) {
    return active.promise;
  }
  if (Object.keys(pendingPatch).length === 0) return true;
  if (!token || env.isMockEnabled || pendingToken !== token) {
    clearPendingPreferences();
    return false;
  }

  const batch = pendingPatch;
  const generation = queueGeneration;
  pendingPatch = {};
  let saved = false;
  const exec = (async () => {
    saved = await pushPreferencesNow(batch);
    if (!saved && generation === queueGeneration && getAuthToken() === token) {
      // বাংলা মন্তব্য: failed snapshot আগে, নতুন domain snapshot পরে—নতুন edit জেতে।
      pendingPatch = { ...batch, ...pendingPatch };
    }
    return saved;
  })();
  const flight = { generation, token, promise: exec };
  flushInFlight = flight;
  try {
    return await exec;
  } finally {
    if (flushInFlight === flight) {
      flushInFlight = null;
      // বাংলা মন্তব্য: running save-এ timer join করলে নতুন batch হারাবে না।
      // failure-এ retry-loop নয়; next flush/online/visibility-তে retry।
      if (
        saved &&
        generation === queueGeneration &&
        getAuthToken() === token &&
        Object.keys(pendingPatch).length > 0
      ) {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          void flushPendingPreferences();
        }, 350);
      }
    }
  }
}

export function schedulePreferencesPatch(
  patch: Record<string, unknown>,
  delayMs: number = 350
): void {
  if (isHydrating) return;
  const token = getAuthToken();
  if (!token || env.isMockEnabled) return;

  if (pendingToken && pendingToken !== token) clearPendingPreferences();
  pendingToken = token;
  preferencesRevision += 1;
  pendingPatch = {
    ...pendingPatch,
    ...patch,
  };

  if (debounceTimer) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void flushPendingPreferences();
  }, delayMs);
}

export async function fetchRemotePreferences(): Promise<Record<string, unknown> | null> {
  const token = getAuthToken();
  if (!token || env.isMockEnabled) return null;

  try {
    const endpoint = resolveApiUrl('/api/v1/user/preferences');
    const res = await nativeOrBrowserFetch(
      endpoint,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'X-SupremeAI-Key': token,
        },
        credentials: 'same-origin',
        cache: 'no-store',
      },
      15_000
    );
    if (!res.ok || token !== getAuthToken()) return null;
    const data = await res.json().catch(() => null);
    if (!data || typeof data !== 'object' || token !== getAuthToken()) return null;
    if (data.preferences && typeof data.preferences === 'object') {
      return data.preferences as Record<string, unknown>;
    }
    if (
      data.user_preferences?.preferences &&
      typeof data.user_preferences.preferences === 'object'
    ) {
      return data.user_preferences.preferences as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const handleFlushOnHide = () => {
    if (document.visibilityState === 'hidden' && Object.keys(pendingPatch).length > 0) {
      void flushPendingPreferences();
    }
  };
  document.addEventListener('visibilitychange', handleFlushOnHide);
  window.addEventListener('online', () => {
    void flushPendingPreferences();
  });
  window.addEventListener('pagehide', () => {
    if (Object.keys(pendingPatch).length > 0) {
      void flushPendingPreferences();
    }
  });
}
