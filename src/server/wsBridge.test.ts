import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { attachWebSocketBridges, isAllowedWsOrigin, resolveWsClientIp } from './wsBridge';

const liveConnect = vi.hoisted(() =>
  vi.fn(async () => ({ close: vi.fn(), sendRealtimeInput: vi.fn() }))
);
vi.mock('@google/genai', () => ({
  Modality: { AUDIO: 'AUDIO' },
  GoogleGenAI: class {
    live = { connect: liveConnect };
  },
}));

// বাংলা মন্তব্য: WebSocket প্রক্সি IP নির্ণয়, Origin যাচাই এবং প্রোডাকশন tok_guest_* বাইপাস প্রতিরোধের টেস্ট
async function withWsServer(
  ctx: Parameters<typeof attachWebSocketBridges>[1],
  fn: (port: number) => Promise<void>
): Promise<void> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200);
    res.end('ok');
  });
  attachWebSocketBridges(server, ctx);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await fn(port);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function expectUpgradeRejected(url: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    ws.once('unexpected-response', (_req, res) => {
      res.resume();
      ws.terminate();
      resolve(res.statusCode || 0);
    });
    ws.once('open', () => {
      ws.close();
      reject(new Error('Expected WebSocket upgrade to be rejected, but connection opened.'));
    });
    ws.once('error', () => {
      // Handled by unexpected-response
    });
  });
}

describe('WebSocket bridge security hardening (wsBridge)', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('extracts proxy-aware client IP and validates WebSocket Origin headers', () => {
    const fakeReq = {
      headers: { 'x-forwarded-for': '203.0.113.42, 10.0.0.1' },
      socket: { remoteAddress: '::ffff:127.0.0.1' },
    } as unknown as http.IncomingMessage;

    expect(resolveWsClientIp(fakeReq)).toBe('203.0.113.42');
    expect(isAllowedWsOrigin('https://3000-sandbox.e2b.app', '3000-sandbox.e2b.app', true)).toBe(
      true
    );
    expect(isAllowedWsOrigin('https://tauri.localhost', '127.0.0.1:3000', true)).toBe(true);
    expect(isAllowedWsOrigin('https://evil-attacker.example', 'supremeai.studio', true)).toBe(
      false
    );
    // বাংলা (#1178 public finding 9): production-এ Origin ছাড়া handshake প্রত্যাখ্যান।
    expect(isAllowedWsOrigin(undefined, 'supremeai.studio', true)).toBe(false);
    expect(isAllowedWsOrigin('', 'supremeai.studio', true)).toBe(false);
    expect(isAllowedWsOrigin(undefined, 'supremeai.studio', false)).toBe(true);
  });

  it('blocks cross-site Origins, WAF-blocked X-Forwarded-For IPs, and production tok_guest_* tokens, while allowing authenticated /ws clients', async () => {
    delete process.env.ALLOW_PUBLIC_LIVE_VOICE;

    await withWsServer(
      {
        isProduction: true,
        blockedIps: [{ ip: '198.51.100.77' }],
        platformConfig: { maintenanceMode: false },
        verifyBearerIdentity: async (token) =>
          token === 'valid-prod-token' ? { email: 'admin@supremeai.bd', isAdmin: true } : null,
      },
      async (port) => {
        // 1. Cross-site Origin is rejected with 403
        const crossOriginStatus = await expectUpgradeRejected(`ws://127.0.0.1:${port}/api/live`, {
          Origin: 'https://evil-attacker.example',
          Authorization: 'Bearer valid-prod-token',
        });
        expect(crossOriginStatus).toBe(403);

        // 2. Blocked client IP behind proxy (X-Forwarded-For) is rejected with 403
        const blockedIpStatus = await expectUpgradeRejected(`ws://127.0.0.1:${port}/api/live`, {
          Origin: 'https://supremeai.studio',
          'X-Forwarded-For': '198.51.100.77',
          Authorization: 'Bearer valid-prod-token',
        });
        expect(blockedIpStatus).toBe(403);

        // 3. Synthetic tok_guest_* token (and query-string ?token= leak vector) is rejected with 401 in production
        const guestBypassStatus = await expectUpgradeRejected(`ws://127.0.0.1:${port}/api/live`, {
          Origin: 'https://supremeai.studio',
          Authorization: 'Bearer tok_guest_spoofed',
        });
        expect(guestBypassStatus).toBe(401);

        const queryTokenLeakStatus = await expectUpgradeRejected(
          `ws://127.0.0.1:${port}/api/live?token=valid-prod-token`,
          { Origin: 'https://supremeai.studio' }
        );
        expect(queryTokenLeakStatus).toBe(401);

        // 4. Valid authenticated token via Sec-WebSocket-Protocol connects to /ws broadcaster and receives pong
        const messages: Array<Record<string, unknown>> = [];
        await new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(
            `ws://127.0.0.1:${port}/ws`,
            ['supremeai-v1', 'bearer.valid-prod-token'],
            { origin: 'https://supremeai.studio' }
          );
          ws.on('message', (raw) => {
            const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
            messages.push(parsed);
            if (parsed.type === 'connection_ack') {
              ws.send(JSON.stringify({ type: 'ping' }));
            } else if (parsed.type === 'pong') {
              ws.close();
              resolve();
            }
          });
          ws.on('error', reject);
        });
        expect(messages.some((m) => m.type === 'connection_ack')).toBe(true);
        expect(messages.some((m) => m.type === 'pong')).toBe(true);
      }
    );
  });
});

// বাংলা মন্তব্য: বাস্তব WS init → provider config, live model network call নয়।
describe('live avatar selected language', () => {
  it.each(['es-mx', 'ar', 'it', 'bn-ctg'])(
    'forwards %s into the provider instruction',
    async (language) => {
      const previousKey = process.env.GEMINI_API_KEY;
      process.env.GEMINI_API_KEY = 'fixture-only-not-a-real-key';
      liveConnect.mockClear();
      try {
        await withWsServer(
          {
            isProduction: false,
            blockedIps: [],
            platformConfig: { maintenanceMode: false },
            verifyBearerIdentity: async () => ({ email: 'fixture@example.test', isAdmin: false }),
          },
          async (port) => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}/api/live`, {
              headers: { Authorization: 'Bearer fixture-token' },
            });
            try {
              await new Promise<void>((resolve, reject) => {
                ws.once('open', resolve);
                ws.once('error', reject);
              });
              ws.send(JSON.stringify({ type: 'init', language, voiceName: 'Kore' }));
              await vi.waitFor(() => expect(liveConnect).toHaveBeenCalledOnce());
              const [config] = liveConnect.mock.calls[0] as unknown as [
                { config: { systemInstruction: string } },
              ];
              expect(config.config.systemInstruction).toContain(language);
              expect(config.config.systemInstruction).toContain('explicitly');
              expect(config.config.systemInstruction).not.toContain('Default to English');
            } finally {
              ws.close();
            }
          }
        );
      } finally {
        if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
        else process.env.GEMINI_API_KEY = previousKey;
      }
    }
  );
});

// বাংলা মন্তব্য: স্ক্রিন/ক্যামেরা শেয়ারের ফ্রেম আগে সাইলেন্টলি বাদ যেত — এখন Live API-তে
// realtime media হিসেবে যায়, আর মাত্রার বেশি payload কাটা হয়।
describe('live vision share (vision_frame)', () => {
  it('forwards vision frames as realtime media and drops oversized payloads', async () => {
    const previousKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'fixture-only-not-a-real-key';
    liveConnect.mockClear();
    try {
      await withWsServer(
        {
          isProduction: false,
          blockedIps: [],
          platformConfig: { maintenanceMode: false },
          verifyBearerIdentity: async () => ({ email: 'fixture@example.test', isAdmin: false }),
        },
        async (port) => {
          const ws = new WebSocket(`ws://127.0.0.1:${port}/api/live`, {
            headers: { Authorization: 'Bearer fixture-token' },
          });
          try {
            await new Promise<void>((resolve, reject) => {
              ws.once('open', resolve);
              ws.once('error', reject);
            });
            ws.send(JSON.stringify({ type: 'init', voiceName: 'Kore' }));
            await vi.waitFor(() => expect(liveConnect).toHaveBeenCalledOnce());
            const session = await (liveConnect.mock.results[0].value as Promise<{
              sendRealtimeInput: ReturnType<typeof vi.fn>;
            }>);

            ws.send(
              JSON.stringify({
                type: 'vision_frame',
                mimeType: 'image/jpeg',
                source: 'screen',
                data: 'AAAA',
              })
            );
            await vi.waitFor(() =>
              expect(session.sendRealtimeInput).toHaveBeenCalledWith({
                media: { data: 'AAAA', mimeType: 'image/jpeg' },
              })
            );

            ws.send(
              JSON.stringify({
                type: 'vision_frame',
                mimeType: 'image/jpeg',
                data: 'x'.repeat(1_500_000),
              })
            );
            await new Promise((resolve) => setTimeout(resolve, 60));
            expect(session.sendRealtimeInput).toHaveBeenCalledTimes(1);
          } finally {
            ws.close();
          }
        }
      );
    } finally {
      if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = previousKey;
    }
  });
});
