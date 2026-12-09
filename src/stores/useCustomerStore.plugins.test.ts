// বাংলা মন্তব্য: ডেমো plugin ক্যাটালগ (৪টা "enabled") production-এ নতুন user-কে দেখানো/সিঙ্ক হতো,
// অথচ কোনো কোড `isEnabled` পড়ে না — অস্তিত্বহীন ক্ষমতার দাবি। এখন শুধু mock mode-এ।
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_PLUGINS } from '../data/userPlugins';

const mode = vi.hoisted(() => ({ mock: false }));

vi.mock('../config/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../config/env')>();
  return {
    ...actual,
    env: new Proxy(actual.env, {
      get: (target, prop, receiver) =>
        prop === 'isMockEnabled' ? mode.mock : Reflect.get(target, prop, receiver),
    }),
  };
});

const PLUGINS_KEY = 'supremeai_studio_user_plugins';

async function freshStore() {
  vi.resetModules();
  const { useCustomerStore } = await import('./useCustomerStore');
  return useCustomerStore.getState().userPlugins;
}

describe('customer plugin catalog is demo-only', () => {
  afterEach(() => {
    localStorage.removeItem(PLUGINS_KEY);
    mode.mock = false;
  });

  it('a new production user starts with no plugins (no fake "enabled" capabilities)', async () => {
    mode.mock = false;
    expect(await freshStore()).toEqual([]);
  });

  it('mock/demo mode still shows the sample catalog', async () => {
    mode.mock = true;
    expect(await freshStore()).toEqual(INITIAL_PLUGINS);
  });

  it("an existing user's saved plugins are kept as-is", async () => {
    const saved = [{ ...INITIAL_PLUGINS[0], id: 'plugin_mine', isEnabled: false }];
    localStorage.setItem(PLUGINS_KEY, JSON.stringify(saved));
    expect(await freshStore()).toEqual(saved);
  });
});
