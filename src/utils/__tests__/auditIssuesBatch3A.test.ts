import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest as chatEdgeHandler } from '../../../functions/api/chat';
import { onRequest as ttsRootEdgeHandler } from '../../../functions/api/tts';
import { onRequest as ttsEdgeHandler } from '../../../functions/api/tts/edge';
import { narrationForEvent } from '../../services/jarvisService';
import { resolveLocaleForLanguage, ttsService } from '../../services/ttsService';
import { applyRemotePreferencesBundle } from '../../services/userPreferencesHydrator';
import { buildMoaCriticMessages } from '../../shared/moaVerifier';
import { useAppPreferencesStore } from '../../stores/useAppPreferencesStore';
import { applyIncomingSyncEnvelope } from '../../sync/unifiedSyncCoordinator';
import { buildOcrExplanationPrompt } from '../browserOcr';
import { buildGroundedBrowserMessage } from '../chatBrowserIntent';
import { buildVoiceTtsSyncSnapshotFromStorage } from '../speechUtils';

describe('Audit Batch 3A (#303, #304, #305, #306, #307)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    ttsService.resetDefaults('en', { syncRemote: false });
    useAppPreferencesStore.setState({ language: 'en' });
  });

  it('accepts regional Bangla dialects and international languages on fallback /api/chat while rejecting malformed codes (#304)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ choices: [{ message: { content: 'উত্তর প্রস্তুত' } }] })
    );

    for (const lang of ['bn-raj', 'bn-ctg', 'hi', 'ar', 'es', 'it', 'zh-hant-tw'] as const) {
      const res = await chatEdgeHandler({
        env: { SUPREMEAI_BACKEND_URL: 'https://backend.example.test' },
        request: new Request('https://supremeai-studio.pages.dev/api/chat', {
          method: 'POST',
          headers: { Authorization: 'Bearer test-token' },
          body: JSON.stringify({
            messages: [{ role: 'user', content: 'হ্যালো' }],
            language: lang,
          }),
        }),
      });
      expect(res.status).toBe(200);
    }

    const invalidRes = await chatEdgeHandler({
      env: { SUPREMEAI_BACKEND_URL: 'https://backend.example.test' },
      request: new Request('https://supremeai-studio.pages.dev/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'hello' }],
          language: '../invalid',
        }),
      }),
    });
    expect(invalidRes.status).toBe(400);
  });

  it('hydrates and syncs dialect & international language preferences without dropping (#304)', () => {
    applyRemotePreferencesBundle({
      studio_settings: { language: 'bn-raj' },
      voice_tts_config: { language: 'hi', pitch: 1.05 },
    });
    expect(useAppPreferencesStore.getState().language).toBe('bn-raj');
    // বাংলা মন্তব্য: canonical account locale stale voice bundle-কে override করে।
    expect(ttsService.getConfig().language).toBe('bn-raj');
    expect(ttsService.getConfig().locale).toBe('bn-BD');

    applyIncomingSyncEnvelope({
      domain: 'voice_avatar',
      action: 'upsert',
      timestamp: Date.now(),
      originClientId: 'remote-test',
      payload: {
        voice: { language: 'es', pitch: 1.0 },
      },
    });
    expect(useAppPreferencesStore.getState().language).toBe('es');
    expect(ttsService.getConfig().language).toBe('es');
    expect(ttsService.getConfig().locale).toBe('es-ES');
  });

  it('resolves Bangla dialect locales and international Edge neural voices accurately (#305)', () => {
    expect(resolveLocaleForLanguage('bn-raj')).toBe('bn-BD');
    expect(resolveLocaleForLanguage('bn-ctg', 'bn-in')).toBe('bn-IN');

    const hiCfg = ttsService.setLanguage('hi', { syncRemote: false });
    expect(hiCfg.locale).toBe('hi-IN');
    expect(hiCfg.edgeVoice).toBe('hi-IN-SwaraNeural');

    const arMaleCfg = ttsService.updateConfig(
      { language: 'ar', voicePersona: 'Charon' },
      { syncRemote: false }
    );
    expect(arMaleCfg.locale).toBe('ar-SA');
    expect(arMaleCfg.edgeVoice).toBe('ar-SA-HamedNeural');

    const snapshot = buildVoiceTtsSyncSnapshotFromStorage({ language: 'bn-syl' });
    expect(snapshot.language).toBe('bn-syl');
  });

  it('enforces strict origin allowlist and sliding-window rate limiting on /api/tts/edge and /api/tts (#306)', async () => {
    const blockedEdge = await ttsEdgeHandler({
      env: {},
      request: new Request('https://supremeai-studio.pages.dev/api/tts/edge', {
        method: 'POST',
        headers: {
          Origin: 'https://untrusted-thirdparty.example',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: 'Hello' }),
      }),
    });
    expect(blockedEdge.status).toBe(403);
    expect(blockedEdge.headers.get('Access-Control-Allow-Origin')).toBeNull();

    const blockedRoot = await ttsRootEdgeHandler({
      env: {},
      request: new Request('https://supremeai-studio.pages.dev/api/tts', {
        method: 'POST',
        headers: {
          Origin: 'https://untrusted-thirdparty.example',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: 'Hello' }),
      }),
    });
    expect(blockedRoot.status).toBe(403);

    let lastStatus = 200;
    for (let i = 0; i < 32; i++) {
      const res = await ttsEdgeHandler({
        env: {},
        request: new Request('https://supremeai-studio.pages.dev/api/tts/edge', {
          method: 'POST',
          headers: {
            Origin: 'https://supremeai-studio.pages.dev',
            'CF-Connecting-IP': '198.51.100.77',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ text: '' }),
        }),
      });
      lastStatus = res.status;
      if (res.status === 429) {
        expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
        break;
      }
    }
    expect(lastStatus).toBe(429);
  });

  it('delivers Bengali copy across Jarvis, MoA critic, OCR, and browser helpers for regional bn-* dialects (#307)', () => {
    expect(narrationForEvent('task_accepted', { language: 'bn-raj' })).toContain('টাস্ক গ্রহণ');
    const criticMsgs = buildMoaCriticMessages({
      userQuestion: 'প্রশ্ন',
      draftAnswer: 'উত্তর',
      language: 'bn-ctg',
    });
    expect(criticMsgs[0].content).toContain('Critic & Verifier এজেন্ট');
    expect(buildOcrExplanationPrompt('নমুনা লেখা', 'এটা কী?', 'bn-syl')).toContain(
      'ব্রাউজার OCR টেক্সট'
    );
    expect(
      buildGroundedBrowserMessage(
        {
          url: 'https://example.org',
          hostname: 'example.org',
          isAuthWalled: false,
          isExplicitNavVerb: true,
        },
        { status: 'loaded', statusCode: 200, title: 'Example', textPreview: 'হ্যালো' },
        'bn-nkh'
      )
    ).toContain('Virtual Browser');
  });
});
