// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  onRequest as v1ChatCompletions,
  resetV1ChatRateLimitForTests,
} from '../../../functions/v1/chat/completions';

const REPO_ROOT = resolve(__dirname, '../../..');

describe('APK/EXE Screen Bounds, APK 3D Avatar Transparency & VSIX Chat/Sign-In Fixes', () => {
  it('configures safe desktop window bounds and monitor fitting in Tauri', () => {
    const tauriConf = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'src-tauri/tauri.conf.json'), 'utf8')
    ) as { app: { windows: Array<{ width: number; height: number; center?: boolean }> } };
    const mainWin = tauriConf.app.windows[0];
    expect(mainWin.width).toBeLessThanOrEqual(1200);
    expect(mainWin.height).toBeLessThanOrEqual(760);
    expect(mainWin.center).toBe(true);

    const rustLib = readFileSync(resolve(REPO_ROOT, 'src-tauri/src/lib.rs'), 'utf8');
    expect(rustLib).toContain('fit_main_window_to_monitor');
  });

  it('applies Android systemBars/displayCutout/ime insets and transparent WebGL/WebView for APK 3D Avatar', () => {
    const mainActivity = readFileSync(
      resolve(
        REPO_ROOT,
        'src-tauri/gen/android/app/src/main/java/com/supremeai/desktop/MainActivity.kt'
      ),
      'utf8'
    );
    expect(mainActivity).toContain('WindowInsetsCompat.Type.systemBars()');
    expect(mainActivity).toContain('WindowInsetsCompat.Type.displayCutout()');
    expect(mainActivity).toContain('WindowInsetsCompat.Type.ime()');
    expect(mainActivity).toContain('webView.setBackgroundColor(Color.TRANSPARENT)');

    const avatarCanvas = readFileSync(
      resolve(REPO_ROOT, 'src/components/chat/LiveVoiceAvatarCanvas.tsx'),
      'utf8'
    );
    expect(avatarCanvas).toContain('premultipliedAlpha: true');
    expect(avatarCanvas).not.toContain('premultipliedAlpha: false');
  });

  it('serves POST /v1/chat/completions on Edge without HTTP 405', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/chat/completions')) {
        return Response.json({
          id: 'chatcmpl-test',
          object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content: 'Hello from VSIX Edge!' } }],
        });
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const res = await v1ChatCompletions(
      {
        env: { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' },
        request: new Request('https://supremeai-studio.pages.dev/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer sk-user-live-token',
          },
          body: JSON.stringify({
            model: 'auto',
            messages: [{ role: 'user', content: 'Test VSIX' }],
          }),
        }),
      },
      fetchMock
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      choices: [{ message: { content: 'Hello from VSIX Edge!' } }],
    });
  });

  it('hardens /v1/chat/completions against unauthenticated bots, untrusted origins, token abuse, and rate floods (#377)', async () => {
    resetV1ChatRateLimitForTests();

    // ১) মাস্টার কী env-এ থাকলেও কলারের নিজস্ব ভ্যালিড কী ছাড়া 401 ফিরবে (মাস্টার কী ফাঁস রোধ)
    const unauthRes = await v1ChatCompletions({
      env: { SUPREMEAI_API_KEY: 'sk-master-server-secret' },
      request: new Request('https://supremeai-studio.pages.dev/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-SupremeAI-Key': 'guest' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
      }),
    });
    expect(unauthRes.status).toBe(401);

    // ২) অবিশ্বস্ত ব্রাউজার Origin হেডার 403 পাবে
    const badOriginRes = await v1ChatCompletions({
      env: {},
      request: new Request('https://supremeai-studio.pages.dev/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil-botnet.example.com',
          Authorization: 'Bearer sk-valid-caller-token',
        },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
      }),
    });
    expect(badOriginRes.status).toBe(403);

    // ৩) max_tokens ৪,০৯৬-এ ক্যাপ এবং রেট-লিমিট (429 + Retry-After) যাচাই
    let forwardedBody: Record<string, unknown> = {};
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      forwardedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return Response.json({
        id: 'chatcmpl-capped',
        object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' } }],
      });
    }) as unknown as typeof fetch;

    const makeReq = () =>
      new Request('https://supremeai-studio.pages.dev/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '203.0.113.42',
          Authorization: 'Bearer sk-rate-test-token',
        },
        body: JSON.stringify({
          model: 'auto',
          max_tokens: 999_999,
          arbitraryInjectedField: 'drop-me',
          messages: [{ role: 'user', content: 'cap check' }],
        }),
      });

    const env = {
      SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test',
      V1_CHAT_MAX_RPM: '2',
    };

    const r1 = await v1ChatCompletions({ env, request: makeReq() }, fetchMock);
    expect(r1.status).toBe(200);
    expect(forwardedBody.max_tokens).toBe(4096);
    expect(forwardedBody.arbitraryInjectedField).toBeUndefined();

    const r2 = await v1ChatCompletions({ env, request: makeReq() }, fetchMock);
    expect(r2.status).toBe(200);

    const r3 = await v1ChatCompletions({ env, request: makeReq() }, fetchMock);
    expect(r3.status).toBe(429);
    expect(Number(r3.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
  });
});
