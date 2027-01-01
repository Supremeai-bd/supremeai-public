import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildVoiceMessageAttachment,
  ensureAndroidMicrophonePermission,
  formatVoiceDuration,
  pickSupportedVoiceMimeType,
  resolveSpeechLocaleTag,
  runAndroidOsVoiceRecognition,
  startCrossPlatformVoiceCapture,
  transcribeVoiceClip,
} from '../voiceMessageRecorder';
import { isAudioAttachment } from '../imageAttachmentUtils';
import { env } from '../../config/env';
import { resolveLiveVoiceWebSocketUrl } from '../../hooks/useLiveVoiceSession';
import {
  collectSttProviderKeys,
  executeSttProviderCascade,
  normalizeAudioInput,
} from '../../shared/audioTranscription';
import { onRequest as onEdgeTranscribeRequest } from '../../../functions/api/transcribe';

// বাংলা মন্তব্য (2027-01-02): on-device TinyASR gate-এর জন্য নিয়ন্ত্রিত mock; বাকি সব আসল মডিউল।
const tinyasrGate = vi.hoisted(() => ({ enabled: false, onDevice: vi.fn() }));
vi.mock('../tinyasr/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../tinyasr/client')>();
  return {
    ...actual,
    isTinyAsrEnabled: () => tinyasrGate.enabled,
    transcribeBlobOnDevice: tinyasrGate.onDevice,
  };
});

// বাংলা মন্তব্য: Android APK, Windows Desktop EXE, Web এবং VS Code এক্সটেনশন জুড়ে ভয়েস মেসেজ ও STT রিগ্রেশন স্যুট
describe('Cross-platform voice message & STT architecture', () => {
  const repoRoot = path.resolve(__dirname, '../../..');

  afterEach(() => {
    vi.restoreAllMocks();
    if (typeof window !== 'undefined') {
      delete (window as unknown as { __SUPREMEAI_ANDROID_VOICE__?: unknown })
        .__SUPREMEAI_ANDROID_VOICE__;
    }
  });

  it('configures Android APK manifest, native voice bridge, and ProGuard rules safely', () => {
    const manifest = fs.readFileSync(
      path.join(repoRoot, 'src-tauri/gen/android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    expect(manifest).toContain('android.permission.RECORD_AUDIO');
    expect(manifest).toContain('android.permission.MODIFY_AUDIO_SETTINGS');
    expect(manifest).toMatch(
      /android:name="android\.hardware\.microphone"\s+android:required="false"/
    );

    const activityKt = fs.readFileSync(
      path.join(
        repoRoot,
        'src-tauri/gen/android/app/src/main/java/com/supremeai/desktop/MainActivity.kt'
      ),
      'utf8'
    );
    expect(activityKt).toContain('SupremeAiAndroidVoiceBridge');
    expect(activityKt).toContain('__SUPREMEAI_ANDROID_VOICE__');
    expect(activityKt).toContain('RecognizerIntent.ACTION_RECOGNIZE_SPEECH');

    const proguard = fs.readFileSync(
      path.join(repoRoot, 'src-tauri/gen/android/app/proguard-rules.pro'),
      'utf8'
    );
    expect(proguard).toContain('SupremeAiAndroidVoiceBridge');
    expect(proguard).toContain('JavascriptInterface');
  });

  it('allows data: and blob: audio playback in both Tauri CSP and Cloudflare Web CSP', () => {
    const tauriConf = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'src-tauri/tauri.conf.json'), 'utf8')
    ) as { app?: { security?: { csp?: string } } };
    const tauriCsp = tauriConf.app?.security?.csp || '';
    expect(tauriCsp).toContain("media-src 'self' data: blob: https:");
    expect(tauriCsp).toContain("worker-src 'self' blob:");

    const webHeaders = fs.readFileSync(path.join(repoRoot, 'public/_headers'), 'utf8');
    const cspLine =
      webHeaders.split('\n').find((line) => line.trim().startsWith('Content-Security-Policy:')) ||
      '';
    expect(cspLine).toContain("media-src 'self' data: blob: https:");
  });

  it('never routes Live Voice WebSocket to static tauri.localhost on APK or Desktop EXE', () => {
    const androidWs = resolveLiveVoiceWebSocketUrl({
      protocol: 'https:',
      host: 'tauri.localhost',
      hostname: 'tauri.localhost',
    });
    expect(androidWs).not.toContain('tauri.localhost');
    expect(androidWs.endsWith('/api/live')).toBe(true);

    const windowsWs = resolveLiveVoiceWebSocketUrl({
      protocol: 'http:',
      host: 'tauri.localhost',
      hostname: 'tauri.localhost',
    });
    expect(windowsWs).not.toContain('tauri.localhost');
    expect(windowsWs.endsWith('/api/live')).toBe(true);

    const webWs = resolveLiveVoiceWebSocketUrl({
      protocol: 'https:',
      host: 'supremeai-studio.pages.dev',
      hostname: 'supremeai-studio.pages.dev',
    });
    // বাংলা মন্তব্য: deploy env দেওয়া থাকলে explicit WS backend, না থাকলে same-origin।
    expect(webWs).toBe(
      `${env.wsBaseUrl.replace(/\/+$/, '') || 'wss://supremeai-studio.pages.dev'}/api/live`
    );
  });

  it('coordinates Android runtime mic permission and native OS speech recognition bridge', async () => {
    (
      window as unknown as {
        __SUPREMEAI_ANDROID_VOICE__?: {
          hasRecordPermission: () => boolean;
          requestRecordPermission: () => void;
          startOsVoiceRecognition: (lang: string) => void;
        };
      }
    ).__SUPREMEAI_ANDROID_VOICE__ = {
      hasRecordPermission: () => false,
      requestRecordPermission: () => {
        setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('supremeai-mic-permission', { detail: { granted: true } })
          );
        }, 10);
      },
      startOsVoiceRecognition: (lang: string) => {
        setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('supremeai-native-voice-result', {
              detail: {
                ok: true,
                transcript: lang === 'bn-BD' ? 'আমি ভয়েস মেসেজ পাঠাচ্ছি' : 'Sending voice note',
              },
            })
          );
        }, 10);
      },
    };

    await expect(ensureAndroidMicrophonePermission(1000)).resolves.toBe(true);
    const nativeRes = await runAndroidOsVoiceRecognition(resolveSpeechLocaleTag('bn'), 1000);
    expect(nativeRes.ok).toBe(true);
    expect(nativeRes.transcript).toBe('আমি ভয়েস মেসেজ পাঠাচ্ছি');
  });

  it('builds playable audio attachments and falls back to browser transcript when cloud STT is unavailable', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'STT_NOT_CONFIGURED' }), { status: 503 })
    );

    const clip = {
      blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm' }),
      dataUrl: 'data:audio/webm;base64,AQIDBA==',
      base64Data: 'AQIDBA==',
      mimeType: 'audio/webm',
      extension: 'webm',
      durationMs: 4200,
      browserTranscript: 'Hello from fallback speech',
    };

    const stt = await transcribeVoiceClip(clip, 'en');
    expect(stt).toEqual({
      transcript: 'Hello from fallback speech',
      source: 'browser-stt',
    });

    const att = buildVoiceMessageAttachment(clip, stt.transcript);
    expect(att).not.toBeNull();
    expect(isAudioAttachment(att)).toBe(true);
    expect(att?.name).toBe('voice-message-4s.webm');
    expect(att?.extractedText).toBe('Hello from fallback speech');
    expect(formatVoiceDuration(65_400)).toBe('1:05');
  });

  // বাংলা মন্তব্য (2027-01-02): flag চালু থাকলে প্রমিত বাংলা আগে on-device (নেটওয়ার্ক নেই);
  // bn-* উপভাষা ইচ্ছাকৃতভাবে আগের ক্লাউড পথেই থাকে (TinyASR bn pack প্রমিত বাংলার)।
  it('prefers on-device TinyASR for standard Bangla and keeps regional dialects on the cloud path', async () => {
    tinyasrGate.enabled = true;
    tinyasrGate.onDevice.mockResolvedValue('আজ বৃষ্টি হচ্ছে');
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify({ transcript: 'আমি সিলেটে থাকি' }), { status: 200 })
      );
    const clip = {
      blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/webm' }),
      dataUrl: 'data:audio/webm;base64,AQIDBA==',
      base64Data: 'AQIDBA==',
      mimeType: 'audio/webm',
      extension: 'webm',
      durationMs: 1800,
      browserTranscript: '',
    };
    try {
      expect(await transcribeVoiceClip(clip, 'bn')).toEqual({
        transcript: 'আজ বৃষ্টি হচ্ছে',
        source: 'on-device-stt',
      });
      expect(fetcher).not.toHaveBeenCalled();

      expect(await transcribeVoiceClip(clip, 'bn-syl')).toEqual({
        transcript: 'আমি সিলেটে থাকি',
        source: 'cloud-stt',
      });
      expect(tinyasrGate.onDevice).toHaveBeenCalledTimes(1);
      const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body)) as { language?: string };
      expect(body.language).toBe('bn');
    } finally {
      tinyasrGate.enabled = false;
      tinyasrGate.onDevice.mockReset();
    }
  });

  it('eliminates defunct gemini-3.5-transcribe and cascades Groq Whisper -> OpenAI -> Gemini Flash', async () => {
    const edgeSrc = fs.readFileSync(path.join(repoRoot, 'functions/api/transcribe.ts'), 'utf8');
    const expressSrc = fs.readFileSync(path.join(repoRoot, 'src/api/routes/media.ts'), 'utf8'); // বাংলা মন্তব্য: Node ও Edge-এর একক কপি (আগে src/server/routes/media.ts)
    expect(edgeSrc).not.toContain('gemini-3.5-transcribe');
    expect(expressSrc).not.toContain('gemini-3.5-transcribe');

    const normalized = normalizeAudioInput('data:audio/webm;codecs=opus;base64,AQIDBA==');
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    expect(normalized.value.mimeType).toBe('audio/webm');
    expect(normalized.value.fileName).toBe('voice-input.webm');

    const zeroKeys = collectSttProviderKeys({});
    const failClosed = await executeSttProviderCascade({
      audio: normalized.value,
      keys: zeroKeys,
    });
    expect(failClosed.ok).toBe(false);
    if (!failClosed.ok) {
      expect(failClosed.status).toBe(503);
    }

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'কেমন আছেন?' }] } }],
          }),
          { status: 200 }
        )
      );

    const keys = collectSttProviderKeys({
      GROQ_API_KEY_1: 'gsk_test_valid_length_12345',
      GEMINI_API_KEY: 'AIzaSy_test_valid_length_12345',
    });
    const cascaded = await executeSttProviderCascade({
      audio: normalized.value,
      keys,
      language: 'bn',
      fetchImpl: mockFetch,
    });
    expect(cascaded).toEqual({
      ok: true,
      transcript: 'কেমন আছেন?',
      model: 'gemini-2.5-flash',
      source: 'gemini',
    });
  });

  it('exposes voice input button and /api/transcribe bridge in VS Code extension chat view', () => {
    const vsixChat = fs.readFileSync(
      path.join(repoRoot, 'packages/vscode-extension/src/chat_view.ts'),
      'utf8'
    );
    expect(vsixChat).toContain('id="micBtn"');
    expect(vsixChat).toContain("msg.type === 'transcribe'");
    expect(vsixChat).toContain("'/api/transcribe'");
    expect(vsixChat).toContain('media-src blob: data:');
  });

  it('exercises Edge /api/transcribe upstream forwarding and Whisper fallback', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('not implemented', { status: 501 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ text: 'হ্যালো বাংলাদেশ' }), { status: 200 })
      );

    const req = new Request('https://supremeai-studio.pages.dev/api/transcribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer sk-user-session-token',
        Origin: 'https://tauri.localhost',
      },
      body: JSON.stringify({
        audioData: 'data:audio/webm;base64,AQIDBA==',
        mimeType: 'audio/webm',
        language: 'bn',
      }),
    });

    const res = await onEdgeTranscribeRequest({
      request: req,
      env: {
        GROQ_API_KEY: 'gsk_edge_valid_secret_123456',
      },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://tauri.localhost');
    const json = (await res.json()) as {
      transcript?: string;
      source?: string;
      cleaned?: boolean;
      noSpeech?: boolean;
    };
    // বাংলা মন্তব্য: unified Hono route-এ Node-এর `latencyMs` এখন Edge-এও আসে; ভয়েস-বুদ্ধিমত্তা
    // স্তর যোগ হওয়ায় `cleaned` ও `noSpeech` (কথা শোনা যায়নি কিনা) — সুপারসেট, বাকি shape অপরিবর্তিত।
    expect(json).toEqual({
      transcript: 'হ্যালো বাংলাদেশ',
      model: 'whisper-large-v3-turbo',
      source: 'groq',
      latencyMs: expect.any(Number),
      cleaned: false,
      noSpeech: false,
    });
  });

  it('captures audio chunks via MediaRecorder and cleans up tracks on stop/cancel', async () => {
    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockResolvedValue(fakeStream),
      },
    });

    class FakeMediaRecorder {
      static isTypeSupported(mime: string) {
        return mime === 'audio/webm;codecs=opus';
      }
      state: 'inactive' | 'recording' = 'inactive';
      mimeType = 'audio/webm;codecs=opus';
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = 'recording';
        this.ondataavailable?.({
          data: new Blob([new Uint8Array([9, 8, 7])], { type: 'audio/webm' }),
        });
      }
      requestData() {}
      stop() {
        this.state = 'inactive';
        this.onstop?.();
      }
    }

    const origRecorder = (globalThis as unknown as { MediaRecorder?: unknown }).MediaRecorder;
    (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeMediaRecorder;

    try {
      expect(pickSupportedVoiceMimeType().extension).toBe('webm');
      const session = await startCrossPlatformVoiceCapture({ language: 'bn' });
      expect(session.mode).toBe('media-recorder');
      const clip = await session.stop();
      expect(clip.base64Data.length).toBeGreaterThan(0);
      expect(clip.mimeType).toBe('audio/webm');
      expect(stopTrack).toHaveBeenCalled();

      const session2 = await startCrossPlatformVoiceCapture({ language: 'en' });
      session2.cancel();
      expect(stopTrack).toHaveBeenCalledTimes(2);
    } finally {
      (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = origRecorder;
    }
  });
});
