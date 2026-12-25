import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildRegisterRequest,
  buildSyncBatch,
  confirmDevicePairing,
  getDeviceBridgeState,
  isDeviceBridgeSupported,
  listPairedDevices,
  requestDevicePairing,
  UNSUPPORTED_DEVICE_BRIDGE_STATE,
  type AndroidNativeDeviceBridge,
} from './deviceBridgeClient';

const BRIDGE_EVENT = 'supremeai-device-bridge';

function installMockBridge(
  overrides: Partial<AndroidNativeDeviceBridge> = {}
): AndroidNativeDeviceBridge {
  const stateJson = JSON.stringify({
    supported: true,
    configured: true,
    paired: true,
    active: false,
    deviceId: 'abc123def456',
    pairingCode: '123456',
    listenerBound: true,
    paused: false,
    queuedEvents: 3,
  });
  const bridge: AndroidNativeDeviceBridge = {
    configure: vi.fn(() => stateJson),
    registerDevice: vi.fn(() => {
      setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent(BRIDGE_EVENT, {
            detail: {
              type: 'register-result',
              ok: true,
              deviceId: 'abc123def456',
              pairingCode: '123456',
              status: 'pending_pairing',
            },
          })
        );
      }, 0);
    }),
    confirmPairing: vi.fn(() => {
      setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent(BRIDGE_EVENT, {
            detail: { type: 'confirm-result', ok: true },
          })
        );
      }, 0);
    }),
    getState: vi.fn(() => stateJson),
    setPaused: vi.fn(),
    resetBridge: vi.fn(),
    openNotificationAccessSettings: vi.fn(),
    requestNotificationPermission: vi.fn(),
    ...overrides,
  };
  window.__SUPREMEAI_ANDROID_BRIDGE__ = bridge;
  return bridge;
}

describe('deviceBridgeClient (OA-007)', () => {
  beforeEach(() => {
    delete window.__SUPREMEAI_ANDROID_BRIDGE__;
  });

  afterEach(() => {
    delete window.__SUPREMEAI_ANDROID_BRIDGE__;
  });

  it('reports an honest unsupported state without the native bridge', () => {
    expect(isDeviceBridgeSupported()).toBe(false);
    expect(getDeviceBridgeState()).toEqual(UNSUPPORTED_DEVICE_BRIDGE_STATE);
  });

  it('builds a bounded sync batch matching the T5a contract', () => {
    const batch = buildSyncBatch('abc123def456', [
      {
        channel: 'whatsapp',
        kind: 'notification',
        text: 'Rahim: hello',
        occurredAt: '2026-12-24T00:00:00Z',
      },
      { channel: 'messenger', kind: 'reply', text: '   ' },
      { channel: 'instagram', kind: 'notification', text: 'x'.repeat(3000) },
    ]);
    expect(batch.device_id).toBe('abc123def456');
    // blank text dropped, long text truncated to the 2000-char server bound
    expect(batch.events).toHaveLength(2);
    expect(batch.events[0]).toEqual({
      channel: 'whatsapp',
      kind: 'notification',
      text: 'Rahim: hello',
      occurred_at: '2026-12-24T00:00:00Z',
    });
    expect(batch.events[1].text).toHaveLength(2000);
  });

  it('caps sync batches at 50 events and rejects invalid channel/device', () => {
    const many = Array.from({ length: 80 }, () => ({
      channel: 'whatsapp' as const,
      kind: 'notification' as const,
      text: 'hi',
    }));
    expect(buildSyncBatch('abc123def456', many).events).toHaveLength(50);
    expect(() =>
      buildSyncBatch('abc123def456', [
        { channel: 'telegram' as never, kind: 'notification', text: 'hi' },
      ])
    ).toThrow(/not an apk_bridge channel/);
    expect(() => buildSyncBatch('abc', [])).toThrow(/device_id/);
  });

  it('builds a bounded register request (Android-only platform)', () => {
    expect(buildRegisterRequest({ label: 'Pixel', appVersion: '1.2.3' })).toEqual({
      platform: 'android',
      label: 'Pixel',
      app_version: '1.2.3',
    });
    expect(buildRegisterRequest({ label: 'y'.repeat(120) }).label).toHaveLength(80);
    expect(buildRegisterRequest({})).toEqual({ platform: 'android' });
  });

  it('runs the pairing flow: configure → register → server pairing code', async () => {
    const bridge = installMockBridge();
    const result = await requestDevicePairing({
      getBase: () => 'https://gateway.example.test/',
      getToken: () => 'user-token',
    });
    expect(bridge.configure).toHaveBeenCalledWith('https://gateway.example.test', 'user-token');
    expect(bridge.registerDevice).toHaveBeenCalledOnce();
    expect(result).toEqual({
      deviceId: 'abc123def456',
      pairingCode: '123456',
      status: 'pending_pairing',
    });
  });

  it('fails loudly when pairing is requested without the native bridge', async () => {
    await expect(
      requestDevicePairing({ getBase: () => 'https://gw.test', getToken: () => 't' })
    ).rejects.toThrow(/bridge unavailable/);
  });

  it('surfaces native registration failure instead of faking success', async () => {
    installMockBridge({
      registerDevice: vi.fn(() => {
        setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent(BRIDGE_EVENT, {
              detail: { type: 'register-result', ok: false, error: 'gateway unreachable' },
            })
          );
        }, 0);
      }),
    });
    await expect(
      requestDevicePairing({ getBase: () => 'https://gw.test', getToken: () => 't' })
    ).rejects.toThrow(/gateway unreachable/);
  });

  it('validates the 6-digit code before calling native confirm', async () => {
    const bridge = installMockBridge();
    await expect(confirmDevicePairing('12-34')).rejects.toThrow(/6 digits/);
    expect(bridge.confirmPairing).not.toHaveBeenCalled();
    await expect(
      confirmDevicePairing('654321', { getBase: () => 'https://gw.test', getToken: () => 't' })
    ).resolves.toBeUndefined();
    expect(bridge.confirmPairing).toHaveBeenCalledWith('654321');
  });

  it('lists paired devices from the gateway with an honest shape', async () => {
    const fetchImpl = vi.fn(
      async () =>
        ({
          ok: true,
          status: 200,
          json: async () => [
            {
              device_id: 'abc123def456',
              platform: 'android',
              label: 'Pixel',
              app_version: '1.0.0',
              status: 'active',
              created_at: '2026-12-24T00:00:00Z',
              last_sync: null,
              events_count: 7,
            },
          ],
        }) as Response
    );
    const devices = await listPairedDevices({
      getBase: () => 'https://gw.test',
      getToken: () => 't',
      fetchImpl: fetchImpl as typeof fetch,
    });
    expect(devices).toEqual([
      {
        deviceId: 'abc123def456',
        platform: 'android',
        label: 'Pixel',
        appVersion: '1.0.0',
        status: 'active',
        createdAt: '2026-12-24T00:00:00Z',
        lastSync: null,
        eventsCount: 7,
      },
    ]);
    await expect(
      listPairedDevices({
        getBase: () => 'https://gw.test',
        getToken: () => null,
        fetchImpl: fetchImpl as typeof fetch,
      })
    ).resolves.toEqual([]);
  });
});
