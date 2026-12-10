import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkLiveBrowserUrl,
  issueLiveBrowserToken,
  listLiveBrowserProfiles,
  saveLiveBrowserProfile,
} from './liveBrowserService';

const fetchMock = vi.fn();

vi.mock('../config/env', () => ({ resolveApiUrl: (path: string) => path }));
vi.mock('../utils/workspaceAuth', () => ({
  getWorkspaceAuthHeaders: (headers: Record<string, string> = {}) => ({
    ...headers,
    Authorization: 'Bearer signed-in-user',
  }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe('live browser service', () => {
  it('uses authenticated check-only proxy validation before live navigation', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await checkLiveBrowserUrl('https://example.test/path');

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/workspace/browser-proxy',
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
        headers: expect.objectContaining({ Authorization: 'Bearer signed-in-user' }),
        body: JSON.stringify({ url: 'https://example.test/path', mode: 'check' }),
      })
    );
  });

  it('rejects unsafe or mismatched WebSocket token responses', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock
      .mockResolvedValueOnce(
        Response.json({
          token: 'signed',
          session_id: 'session-1',
          ws_url: 'http://browser.example.test/ws',
          expires_in: 60,
          expires_at: 1,
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          token: 'signed',
          session_id: 'another-session',
          ws_url: 'wss://browser.example.test/ws',
          expires_in: 60,
          expires_at: 1,
        })
      );

    await expect(issueLiveBrowserToken('session-1')).rejects.toThrow('unsafe WebSocket URL');
    await expect(issueLiveBrowserToken('session-1')).rejects.toThrow('session-mismatched');
  });

  it('keeps profile payloads behind the authenticated, no-store API and reports backend errors', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock
      .mockResolvedValueOnce(
        Response.json({
          services: [
            { service: 'work', valid: true, saved_at: 1_700_000_000 },
            { service: 'stale', valid: false },
            { service: '', valid: true },
            'legacy-shape-is-not-a-vault-record',
          ],
        })
      )
      .mockResolvedValueOnce(Response.json({ error: 'Invalid profile' }, { status: 400 }));

    await expect(listLiveBrowserProfiles()).resolves.toEqual([
      { service: 'work', valid: true, saved_at: 1_700_000_000 },
      { service: 'stale', valid: false },
    ]);
    await expect(
      saveLiveBrowserProfile({
        service: 'work',
        cookies: [],
        local_storage: { 'https://example.test': { theme: 'dark' } },
      })
    ).rejects.toThrow('Invalid profile');
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/workspace/browser-live/profiles',
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
        headers: expect.objectContaining({ Authorization: 'Bearer signed-in-user' }),
        body: JSON.stringify({
          service: 'work',
          cookies: [],
          local_storage: { 'https://example.test': { theme: 'dark' } },
        }),
      })
    );
  });
});
