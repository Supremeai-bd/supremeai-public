// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hub = vi.hoisted(() => ({
  getMergedPreferences: vi.fn(),
  publishPreferencesChange: vi.fn(async () => {}),
}));
vi.mock('../syncHub', () => ({ createSyncHub: () => hub, installSyncHub: () => {} }));
import { registerPreferencesRoutes } from './preferences';

type Handler = (req: Request, res: Response) => Promise<void>;
let temp: string;
let handlers: Record<string, Handler>;
const user = 'user@example.test';
const response = () => ({ json: vi.fn(), status: vi.fn().mockReturnThis() }) as unknown as Response;
const request = (method: string, body?: Record<string, unknown>) =>
  ({
    headers: { authorization: 'Bearer tok_test' },
    method,
    body,
  }) as unknown as Request;
const storedEntry = () =>
  JSON.parse(fs.readFileSync(path.join(temp, '.supremeai-user-preferences.json'), 'utf8'))[user];

beforeEach(() => {
  // বাংলা মন্তব্য: আসল route handler ও disk serializer, তবে নিজস্ব temp vault—ব্যবহারকারীর ডেটা নয়।
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'preferences-regression-'));
  vi.spyOn(process, 'cwd').mockReturnValue(temp);
  hub.getMergedPreferences.mockReset().mockResolvedValue(null);
  hub.publishPreferencesChange.mockClear();
  handlers = {};
  const app = Object.fromEntries(
    ['get', 'post', 'put'].map((method) => [
      method,
      (_paths: unknown, ...callbacks: Handler[]) => {
        handlers[method] = callbacks.at(-1)!;
      },
    ])
  ) as unknown as Express;
  registerPreferencesRoutes(app, {
    getRequestUserEmail: () => user,
    verifyLocalSessionToken: () => ({ email: user }),
    usersDb: [],
    activeAuthSessions: new Map(),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(temp, { recursive: true, force: true });
});

describe('Local preferences consistency', () => {
  it.each([{ theme: 'light' }, null])(
    'preserves a completed POST while GET awaits durable result %j',
    async (durable) => {
      let release!: (value: Record<string, unknown> | null) => void;
      let started!: () => void;
      const waiting = new Promise<void>((resolve) => {
        started = resolve;
      });
      hub.getMergedPreferences.mockImplementation(() => {
        started();
        return new Promise((resolve) => {
          release = resolve;
        });
      });
      const getResponse = response();
      const pendingGet = handlers.get(request('GET'), getResponse);
      await waiting;
      await handlers.post(request('POST', { theme: 'dark' }), response());
      release(durable);
      await pendingGet;
      expect(storedEntry().preferences).toEqual({ theme: 'dark' });
      expect(getResponse.json).toHaveBeenCalledWith(
        expect.objectContaining({ preferences: { theme: 'dark' } })
      );
    }
  );

  it('retains distinct patches from concurrent POST and PUT requests', async () => {
    await Promise.all([
      handlers.post(request('POST', { theme: 'dark' }), response()),
      handlers.put(request('PUT', { locale: 'bn' }), response()),
    ]);
    expect(storedEntry().preferences).toEqual({ theme: 'dark', locale: 'bn' });
    expect(hub.publishPreferencesChange).toHaveBeenCalledTimes(2);
  });

  it('hydrates an absent entry when there was no intervening local write', async () => {
    hub.getMergedPreferences.mockResolvedValue({ theme: 'light' });
    const result = response();
    await handlers.get(request('GET'), result);
    expect(storedEntry().preferences).toEqual({ theme: 'light' });
    expect(result.json).toHaveBeenCalledWith(
      expect.objectContaining({ preferences: { theme: 'light' } })
    );
  });

  it('returns empty preferences without creating a vault when durable data is absent', async () => {
    const result = response();
    await handlers.get(request('GET'), result);
    expect(result.json).toHaveBeenCalledWith(expect.objectContaining({ preferences: {} }));
    expect(fs.existsSync(path.join(temp, '.supremeai-user-preferences.json'))).toBe(false);
  });
});
