import { resolveApiUrl } from '../config/env';
import { getWorkspaceAuthHeaders } from '../utils/workspaceAuth';

export interface LiveBrowserSession {
  session_id: string;
  label: string;
  url: string;
  created_at?: string;
  last_used_at?: number;
}

export interface SavedLiveBrowserSession {
  id: string;
  label: string;
  url: string;
  session_id?: string;
}

export interface LiveBrowserProfile {
  service: string;
  valid?: boolean;
  saved_at?: number;
}

export interface LiveBrowserToken {
  token: string;
  session_id: string;
  ws_url: string;
  expires_in: number;
  expires_at: number;
}

export interface LiveBrowserCookie {
  name: string;
  value: string;
  domain: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const extraHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
  };
  new Headers(init.headers).forEach((value, key) => {
    extraHeaders[key] = value;
  });
  const headers = getWorkspaceAuthHeaders(extraHeaders);
  const response = await fetch(resolveApiUrl(path), { ...init, headers, cache: 'no-store' });
  const payload = (await response.json().catch(() => ({}))) as { error?: unknown } & T;
  if (!response.ok) {
    throw new Error(
      typeof payload.error === 'string'
        ? payload.error
        : `Live browser request failed (HTTP ${response.status}).`
    );
  }
  return payload;
}

export async function listLiveBrowserSessions(): Promise<LiveBrowserSession[]> {
  const result = await requestJson<{ sessions?: LiveBrowserSession[] }>(
    '/api/workspace/browser-live/sessions'
  );
  return Array.isArray(result.sessions) ? result.sessions : [];
}

export async function createLiveBrowserSession(
  label: string,
  savedUrl?: string
): Promise<LiveBrowserSession> {
  const result = await requestJson<{ session?: LiveBrowserSession }>(
    '/api/workspace/browser-live/sessions',
    {
      method: 'POST',
      body: JSON.stringify({ label, ...(savedUrl ? { saved_url: savedUrl } : {}) }),
    }
  );
  if (!result.session) throw new Error('The browser backend did not return a session.');
  return result.session;
}

export async function closeLiveBrowserSession(sessionId: string): Promise<void> {
  await requestJson(`/api/workspace/browser-live/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  });
}

export async function issueLiveBrowserToken(sessionId: string): Promise<LiveBrowserToken> {
  const result = await requestJson<LiveBrowserToken>('/api/workspace/browser-token', {
    method: 'POST',
    body: JSON.stringify({ session_id: sessionId }),
  });
  if (!result.token || !result.ws_url || result.session_id !== sessionId) {
    throw new Error('The live browser token response is incomplete or session-mismatched.');
  }
  let socketUrl: URL;
  try {
    socketUrl = new URL(result.ws_url);
  } catch {
    throw new Error('The live browser token response has an invalid WebSocket URL.');
  }
  if (
    (socketUrl.protocol !== 'wss:' && socketUrl.protocol !== 'ws:') ||
    !socketUrl.hostname ||
    socketUrl.username ||
    socketUrl.password ||
    socketUrl.search ||
    socketUrl.hash
  ) {
    throw new Error('The live browser token response has an unsafe WebSocket URL.');
  }
  return result;
}

export async function setLiveBrowserControl(mode: 'human' | 'ai'): Promise<void> {
  await requestJson('/api/workspace/browser-live/control', {
    method: 'POST',
    body: JSON.stringify({ mode }),
  });
}

export async function checkLiveBrowserUrl(url: string): Promise<void> {
  const result = await requestJson<{ ok?: boolean }>('/api/workspace/browser-proxy', {
    method: 'POST',
    body: JSON.stringify({ url, mode: 'check' }),
  });
  if (result.ok !== true) throw new Error('The browser URL could not be validated.');
}

export async function listSavedLiveBrowserSessions(): Promise<SavedLiveBrowserSession[]> {
  const result = await requestJson<{ sessions?: SavedLiveBrowserSession[] }>(
    '/api/workspace/browser-live/saved-sessions'
  );
  return Array.isArray(result.sessions) ? result.sessions : [];
}

export async function saveLiveBrowserSession(
  label: string,
  url: string,
  sessionId: string
): Promise<void> {
  await requestJson('/api/workspace/browser-live/saved-sessions', {
    method: 'POST',
    body: JSON.stringify({ label, url, session_id: sessionId }),
  });
}

export async function deleteSavedLiveBrowserSession(id: string): Promise<void> {
  await requestJson(`/api/workspace/browser-live/saved-sessions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function listLiveBrowserProfiles(): Promise<LiveBrowserProfile[]> {
  const result = await requestJson<{ services?: unknown[] }>(
    '/api/workspace/browser-live/profiles'
  );
  if (!Array.isArray(result.services)) return [];
  return result.services.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const record = entry as Record<string, unknown>;
    if (typeof record.service !== 'string' || !record.service.trim()) return [];
    return [
      {
        service: record.service.slice(0, 120),
        ...(typeof record.valid === 'boolean' ? { valid: record.valid } : {}),
        ...(typeof record.saved_at === 'number' && Number.isFinite(record.saved_at)
          ? { saved_at: record.saved_at }
          : {}),
      },
    ];
  });
}

export async function saveLiveBrowserProfile(payload: {
  service: string;
  cookies: LiveBrowserCookie[];
  local_storage: Record<string, Record<string, string>>;
}): Promise<void> {
  await requestJson('/api/workspace/browser-live/profiles', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteLiveBrowserProfile(service: string): Promise<void> {
  await requestJson(`/api/workspace/browser-live/profiles/${encodeURIComponent(service)}`, {
    method: 'DELETE',
  });
}
