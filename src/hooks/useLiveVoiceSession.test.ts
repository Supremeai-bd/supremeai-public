import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BACKEND_ORIGIN } from '../config/platformEndpoints';

const pages = {
  protocol: 'https:',
  host: 'supremeai-studio.pages.dev',
  hostname: 'supremeai-studio.pages.dev',
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});
async function resolver(configured = '', production = false) {
  vi.resetModules();
  vi.stubEnv('VITE_WS_BASE_URL', configured);
  vi.stubEnv('PROD', production);
  const { env } = await import('../config/env');
  const { resolveLiveVoiceWebSocketUrl } = await import('./useLiveVoiceSession');
  return { env, resolve: resolveLiveVoiceWebSocketUrl };
}

describe('Live Voice deployment routing', () => {
  it('honors the configured backend on production Pages instead of a nonexistent Pages WS handler', async () => {
    const { resolve } = await resolver('wss://voice.example.test/', true);
    expect(resolve(pages)).toBe('wss://voice.example.test/api/live');
  });

  it('preserves a configured deployment prefix on custom production domains', async () => {
    const { resolve } = await resolver('wss://voice.example.test:8443/prefix///', true);
    expect(
      resolve({ protocol: 'https:', host: 'studio.example.test', hostname: 'studio.example.test' })
    ).toBe('wss://voice.example.test:8443/prefix/api/live');
  });

  it.each([
    { protocol: 'https:', host: '3000-sandbox.e2b.app', hostname: '3000-sandbox.e2b.app' },
    { protocol: 'http:', host: 'localhost:5173', hostname: 'localhost' },
    { protocol: 'http:', host: '127.0.0.1:4000', hostname: '127.0.0.1' },
  ])('keeps an unconfigured development browser on its actual origin: $host', async (loc) => {
    const { env, resolve } = await resolver();
    expect(env.wsBaseUrl).toBe('');
    expect(resolve(loc)).toBe(
      `${loc.protocol === 'https:' ? 'wss:' : 'ws:'}//${loc.host}/api/live`
    );
  });

  it('keeps unconfigured self-hosted production deployments same-origin', async () => {
    const { resolve } = await resolver('', true);
    expect(resolve(pages)).toBe('wss://supremeai-studio.pages.dev/api/live');
  });

  it.each(['https:', 'http:'])(
    'preserves native backend routing for %s tauri.localhost',
    async (protocol) => {
      const { resolve } = await resolver('', true);
      expect(resolve({ protocol, host: 'tauri.localhost', hostname: 'tauri.localhost' })).toBe(
        `${DEFAULT_BACKEND_ORIGIN.replace(/^http/i, 'ws')}/api/live`
      );
    }
  );

  it('honors an explicit endpoint for native clients as well', async () => {
    const { resolve } = await resolver('wss://voice.example.test', true);
    expect(resolve({ protocol: 'tauri:', host: 'localhost', hostname: 'localhost' })).toBe(
      'wss://voice.example.test/api/live'
    );
  });
});
