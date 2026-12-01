// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { onRequest as v1ChatCompletions } from '../../../functions/v1/chat/completions';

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
});
