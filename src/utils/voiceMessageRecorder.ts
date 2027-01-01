import { resolveApiUrl } from '../config/env';
import { nativeOrBrowserFetch } from '../bridge/platform';
import { isBanglaAppLanguage } from './appLanguage';
import { safeStorage } from './safeStorage';
import { isTinyAsrEnabled, transcribeBlobOnDevice } from './tinyasr/client';
import {
  cleanVoiceTranscript,
  isUsableVoiceTranscript,
  resolveSttLanguageHint,
} from '../shared/voiceIntent';
import type { AppLanguage, ChatAttachment } from '../types';

/**
 * ক্রস-প্ল্যাটফর্ম ভয়েস মেসেজ ও ডিক্টেশন ইঞ্জিন (Android APK, Windows EXE, macOS/Linux, Web, VS Code)।
 *
 * বাংলা মন্তব্য: Android System WebView এবং Windows WebView2-তে ব্রাউজারের `webkitSpeechRecognition`
 * প্রায়শই অনুপস্থিত থাকে অথবা `network` / `service-not-allowed` এরর দেয়। এই মডিউলটি:
 * ১) Android APK-তে নেটিভ `RECORD_AUDIO` রানটাইম পারমিশন নিশ্চিত করে,
 * ২) সব প্ল্যাটফর্মে `MediaRecorder` মারফত আসল ভয়েস অডিও ক্যাপচার ও লাইভ অ্যাম্প্লিচিউড মিটার চালায়,
 * ৩) উপলব্ধ থাকলে ব্রাউজারের `SpeechRecognition` সমান্তরালে চালিয়ে শূন্য-ল্যাটেন্সি ট্রান্সক্রিপ্ট রাখে,
 * ৪) `/api/transcribe` (Groq Whisper / OpenAI Whisper / Gemini Flash) মারফত ক্লাউড ট্রান্সক্রিপশন করে,
 * ৫) প্রয়োজনে Android OS-এর নেটিভ `RecognizerIntent` ভয়েস ইনপুটে স্বয়ংক্রিয় ফলব্যাক নেয়।
 */

export interface AndroidNativeVoiceBridge {
  hasRecordPermission?: () => boolean;
  requestRecordPermission?: () => void;
  startOsVoiceRecognition?: (languageTag: string) => void;
}

interface BrowserSpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev?: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export interface NegotiatedAudioMime {
  recorderMimeType: string;
  baseMimeType: string;
  extension: string;
}

export interface RecordedVoiceClip {
  blob: Blob | null;
  dataUrl: string;
  base64Data: string;
  mimeType: string;
  extension: string;
  durationMs: number;
  browserTranscript: string;
}

export interface ActiveVoiceCaptureSession {
  mode: 'media-recorder' | 'browser-speech' | 'android-os';
  stop: () => Promise<RecordedVoiceClip>;
  cancel: () => void;
}

export interface VoiceTranscriptionResult {
  transcript: string;
  source: 'on-device-stt' | 'cloud-stt' | 'browser-stt' | 'android-os-stt' | 'none';
  error?: string;
}

const MIME_CANDIDATES: ReadonlyArray<NegotiatedAudioMime> = [
  {
    recorderMimeType: 'audio/webm;codecs=opus',
    baseMimeType: 'audio/webm',
    extension: 'webm',
  },
  {
    recorderMimeType: 'audio/webm',
    baseMimeType: 'audio/webm',
    extension: 'webm',
  },
  {
    recorderMimeType: 'audio/mp4',
    baseMimeType: 'audio/mp4',
    extension: 'm4a',
  },
  {
    recorderMimeType: 'audio/ogg;codecs=opus',
    baseMimeType: 'audio/ogg',
    extension: 'ogg',
  },
];

// বাংলা মন্তব্য: গ্লোবাল উইন্ডো থেকে অ্যান্ড্রয়েড নেটিভ ভয়েস ব্রিজ নিরাপদে খুঁজে বের করা
export function getAndroidNativeVoiceBridge(): AndroidNativeVoiceBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = (
    window as unknown as { __SUPREMEAI_ANDROID_VOICE__?: AndroidNativeVoiceBridge }
  ).__SUPREMEAI_ANDROID_VOICE__;
  if (candidate && typeof candidate === 'object') {
    return candidate;
  }
  return null;
}

// বাংলা মন্তব্য: অ্যান্ড্রয়েড APK-তে মাইক্রোফোন চালুর আগে OS রানটাইম পারমিশন নিশ্চিত করা
export async function ensureAndroidMicrophonePermission(
  timeoutMs: number = 12_000
): Promise<boolean> {
  const bridge = getAndroidNativeVoiceBridge();
  if (!bridge) return true;

  try {
    if (typeof bridge.hasRecordPermission === 'function' && bridge.hasRecordPermission()) {
      return true;
    }
  } catch {
    return true;
  }

  if (typeof bridge.requestRecordPermission !== 'function' || typeof window === 'undefined') {
    return true;
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (granted: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('supremeai-mic-permission', onEvent as EventListener);
      resolve(granted);
    };

    const onEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ granted?: boolean }>).detail;
      finish(Boolean(detail?.granted));
    };

    const timer = setTimeout(() => {
      try {
        finish(Boolean(bridge.hasRecordPermission?.()));
      } catch {
        finish(true);
      }
    }, timeoutMs);

    window.addEventListener('supremeai-mic-permission', onEvent as EventListener);
    try {
      bridge.requestRecordPermission?.();
    } catch {
      finish(false);
    }
  });
}

// বাংলা মন্তব্য: অ্যান্ড্রয়েড OS-এর বিল্ট-ইন ভয়েস রিকগনিশন ডায়ালগ চালানো (ক্লাউড কী ছাড়াই অফলাইন/অনলাইন ফলব্যাক)
export async function runAndroidOsVoiceRecognition(
  languageTag: string,
  timeoutMs: number = 25_000
): Promise<{ ok: boolean; transcript: string; cancelled?: boolean; error?: string }> {
  const bridge = getAndroidNativeVoiceBridge();
  if (
    !bridge ||
    typeof bridge.startOsVoiceRecognition !== 'function' ||
    typeof window === 'undefined'
  ) {
    return { ok: false, transcript: '', error: 'ANDROID_BRIDGE_UNAVAILABLE' };
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: {
      ok: boolean;
      transcript: string;
      cancelled?: boolean;
      error?: string;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('supremeai-native-voice-result', onResult as EventListener);
      resolve(res);
    };

    const onResult = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          ok?: boolean;
          transcript?: string;
          cancelled?: boolean;
          error?: string;
        }>
      ).detail;
      const text = String(detail?.transcript || '').trim();
      finish({
        ok: Boolean(detail?.ok && text),
        transcript: text,
        cancelled: Boolean(detail?.cancelled),
        error: detail?.error,
      });
    };

    const timer = setTimeout(() => {
      finish({ ok: false, transcript: '', error: 'TIMEOUT' });
    }, timeoutMs);

    window.addEventListener('supremeai-native-voice-result', onResult as EventListener);
    try {
      bridge.startOsVoiceRecognition?.(languageTag);
    } catch {
      finish({ ok: false, transcript: '', error: 'BRIDGE_CALL_FAILED' });
    }
  });
}

// বাংলা মন্তব্য: ব্রাউজার/WebView অনুযায়ী সমর্থিত অডিও রেকর্ড ফরম্যাট নির্বাচন করা
export function pickSupportedVoiceMimeType(): NegotiatedAudioMime {
  if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
    for (const candidate of MIME_CANDIDATES) {
      try {
        if (MediaRecorder.isTypeSupported(candidate.recorderMimeType)) {
          return candidate;
        }
      } catch {
        // Ignore broken WebView isTypeSupported probes
      }
    }
  }
  return {
    recorderMimeType: '',
    baseMimeType: 'audio/webm',
    extension: 'webm',
  };
}

export async function blobToDataUrlAndBase64(
  blob: Blob,
  fallbackMime: string
): Promise<{ dataUrl: string; base64Data: string; mimeType: string }> {
  const cleanMime =
    (blob.type || fallbackMime || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let base64Data: string;
  if (typeof Buffer !== 'undefined') {
    base64Data = Buffer.from(bytes).toString('base64');
  } else {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    base64Data = btoa(binary);
  }
  return {
    dataUrl: `data:${cleanMime};base64,${base64Data}`,
    base64Data,
    mimeType: cleanMime,
  };
}

function getSpeechRecognitionConstructor(): (new () => BrowserSpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognitionLike;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognitionLike;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function resolveSpeechLocaleTag(lang: AppLanguage): string {
  if (isBanglaAppLanguage(lang)) return 'bn-BD';
  const map: Record<string, string> = {
    hi: 'hi-IN',
    ar: 'ar-SA',
    es: 'es-ES',
    fr: 'fr-FR',
    de: 'de-DE',
    zh: 'zh-CN',
    ja: 'ja-JP',
    pt: 'pt-BR',
  };
  return map[lang] || 'en-US';
}

export interface StartVoiceCaptureOptions {
  language: AppLanguage;
  onLevel?: (normalizedRms: number) => void;
  onInterimTranscript?: (transcript: string) => void;
}

// বাংলা মন্তব্য: ইউনিফাইড ক্রস-প্ল্যাটফর্ম ভয়েস ক্যাপচার শুরু করে (MediaRecorder + সমান্তরাল SpeechRecognition + Android ফলব্যাক)
export async function startCrossPlatformVoiceCapture(
  options: StartVoiceCaptureOptions
): Promise<ActiveVoiceCaptureSession> {
  const localeTag = resolveSpeechLocaleTag(options.language);

  const permitted = await ensureAndroidMicrophonePermission();
  if (!permitted) {
    throw new DOMException('Microphone permission denied.', 'NotAllowedError');
  }

  const canUseMediaRecorder =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  if (canUseMediaRecorder) {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err: unknown) {
      const errName = err instanceof DOMException ? err.name : '';
      if (errName === 'OverconstrainedError') {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } else {
        throw err;
      }
    }

    const negotiated = pickSupportedVoiceMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = negotiated.recorderMimeType
        ? new MediaRecorder(stream, { mimeType: negotiated.recorderMimeType })
        : new MediaRecorder(stream);
    } catch {
      recorder = new MediaRecorder(stream);
    }

    const chunks: BlobPart[] = [];
    const startedAt = Date.now();
    let browserTranscript = '';
    let cancelled = false;

    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    // Live audio level meter via Web Audio AnalyserNode
    let audioCtx: AudioContext | null = null;
    let levelTimer: ReturnType<typeof setInterval> | null = null;
    if (options.onLevel && typeof window !== 'undefined') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        try {
          audioCtx = new AudioCtx();
          void audioCtx.resume().catch(() => {});
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          const buf = new Float32Array(analyser.fftSize);
          levelTimer = setInterval(() => {
            analyser.getFloatTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) {
              sum += buf[i] * buf[i];
            }
            const rms = Math.sqrt(sum / buf.length);
            options.onLevel?.(Math.min(1, rms * 4.2));
          }, 80);
        } catch {
          // Non-fatal if AudioContext is restricted
        }
      }
    }

    // Opportunistic parallel SpeechRecognition (ignored cleanly if WebView throws network/service error)
    let parallelRec: BrowserSpeechRecognitionLike | null = null;
    const SpeechCtor = getSpeechRecognitionConstructor();
    if (SpeechCtor) {
      try {
        const rec = new SpeechCtor();
        rec.lang = localeTag;
        rec.continuous = true;
        rec.interimResults = true;
        rec.onresult = (ev) => {
          const text = Array.from(ev.results)
            .map((r) => r[0]?.transcript || '')
            .join(' ')
            .trim();
          if (text) {
            browserTranscript = text;
            options.onInterimTranscript?.(text);
          }
        };
        rec.onerror = () => {
          // Ignored intentionally: MediaRecorder + /api/transcribe remains primary
        };
        rec.onend = () => {};
        rec.start();
        parallelRec = rec;
      } catch {
        parallelRec = null;
      }
    }

    const teardownHardware = () => {
      if (levelTimer) {
        clearInterval(levelTimer);
        levelTimer = null;
      }
      options.onLevel?.(0);
      try {
        parallelRec?.stop();
      } catch {
        // Ignore
      }
      parallelRec = null;
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
        audioCtx = null;
      }
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
    };

    recorder.start(250);

    return {
      mode: 'media-recorder',
      cancel: () => {
        cancelled = true;
        try {
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
        } catch {
          // Ignore
        }
        teardownHardware();
      },
      stop: () =>
        new Promise<RecordedVoiceClip>((resolve) => {
          const finalize = async () => {
            teardownHardware();
            const durationMs = Math.max(100, Date.now() - startedAt);
            if (cancelled || chunks.length === 0) {
              resolve({
                blob: null,
                dataUrl: '',
                base64Data: '',
                mimeType: negotiated.baseMimeType,
                extension: negotiated.extension,
                durationMs,
                browserTranscript: browserTranscript.trim(),
              });
              return;
            }
            const blob = new Blob(chunks, {
              type: recorder.mimeType || negotiated.baseMimeType,
            });
            const encoded = await blobToDataUrlAndBase64(blob, negotiated.baseMimeType);
            resolve({
              blob,
              dataUrl: encoded.dataUrl,
              base64Data: encoded.base64Data,
              mimeType: encoded.mimeType,
              extension: negotiated.extension,
              durationMs,
              browserTranscript: browserTranscript.trim(),
            });
          };

          const finishStopping = () => {
            if (recorder.state === 'inactive') {
              void finalize();
              return;
            }
            recorder.onstop = () => {
              void finalize();
            };
            try {
              recorder.requestData?.();
            } catch {
              // Some WebViews do not implement requestData
            }
            try {
              recorder.stop();
            } catch {
              void finalize();
            }
          };

          // বাংলা মন্তব্য: কিছু WebView (Android System WebView, পুরনো Chromium)-এ খুব দ্রুত
          // tap-and-release করে stop() ডাকলে একটিও dataavailable ইভেন্ট আসার আগেই রেকর্ডিং
          // বন্ধ হয়ে যেত (chunks.length === 0, ফলে খালি অডিও পাঠানো হতো) (Issue #1322)।
          // অন্তত একটি পূর্ণ timeslice (250ms) পার না হলে stop() সামান্য পিছিয়ে দেওয়া হচ্ছে।
          const MIN_RECORD_MS = 320;
          const elapsedMs = Date.now() - startedAt;
          if (elapsedMs < MIN_RECORD_MS) {
            setTimeout(finishStopping, MIN_RECORD_MS - elapsedMs);
          } else {
            finishStopping();
          }
        }),
    };
  }

  // Fallback 1: Native Android OS RecognizerIntent when WebView lacks MediaRecorder
  const androidBridge = getAndroidNativeVoiceBridge();
  if (androidBridge?.startOsVoiceRecognition) {
    const startedAt = Date.now();
    const recognitionPromise = runAndroidOsVoiceRecognition(localeTag);
    return {
      mode: 'android-os',
      cancel: () => {},
      stop: async () => {
        const res = await recognitionPromise;
        return {
          blob: null,
          dataUrl: '',
          base64Data: '',
          mimeType: 'audio/webm',
          extension: 'webm',
          durationMs: Math.max(100, Date.now() - startedAt),
          browserTranscript: res.ok ? res.transcript : '',
        };
      },
    };
  }

  // Fallback 2: Pure Browser SpeechRecognition
  const SpeechCtor = getSpeechRecognitionConstructor();
  if (SpeechCtor) {
    const startedAt = Date.now();
    let transcript = '';
    const rec = new SpeechCtor();
    rec.lang = localeTag;
    rec.continuous = true;
    rec.interimResults = true;

    const donePromise = new Promise<void>((resolve) => {
      rec.onresult = (ev) => {
        const next = Array.from(ev.results)
          .map((r) => r[0]?.transcript || '')
          .join(' ')
          .trim();
        if (next) {
          transcript = next;
          options.onInterimTranscript?.(next);
        }
      };
      rec.onerror = () => resolve();
      rec.onend = () => resolve();
    });
    rec.start();

    return {
      mode: 'browser-speech',
      cancel: () => {
        transcript = '';
        try {
          rec.stop();
        } catch {
          // Ignore
        }
      },
      stop: async () => {
        try {
          rec.stop();
        } catch {
          // Ignore
        }
        await Promise.race([donePromise, new Promise<void>((r) => setTimeout(r, 600))]);
        return {
          blob: null,
          dataUrl: '',
          base64Data: '',
          mimeType: 'audio/webm',
          extension: 'webm',
          durationMs: Math.max(100, Date.now() - startedAt),
          browserTranscript: transcript.trim(),
        };
      },
    };
  }

  throw new Error('VOICE_CAPTURE_UNSUPPORTED');
}

// বাংলা মন্তব্য: রেকর্ড করা ভয়েস ক্লিপ `/api/transcribe`-এ পাঠিয়ে টেক্সটে রূপান্তর করে এবং প্রয়োজনে ব্রাউজার/Android ফলব্যাক নেয়
function base64ToBlob(base64Data: string, mimeType: string): Blob {
  const binary = atob(base64Data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType || 'audio/webm' });
}

export async function transcribeVoiceClip(
  clip: RecordedVoiceClip,
  language: AppLanguage
): Promise<VoiceTranscriptionResult> {
  // বাংলা মন্তব্য (2027-01-02): বাংলা mode-এ ও flag চালু থাকলে প্রথমে on-device TinyASR
  // (ব্রাউজারে WASM) — audio সার্ভারে যায় না, key/quota লাগে না। যেকোনো ব্যর্থতায়
  // নীচের আগের ক্লাউড → browser পথেই ফিরে যায় (fail-open)।
  // bn-* উপভাষা ইচ্ছাকৃতভাবে বাদ: TinyASR-এর bn pack প্রমিত বাংলার; উপভাষার audio-তে
  // তার গুণমান মাপা নয়, তাই উপভাষা আগের মতো প্রমাণিত ক্লাউড পথেই থাকে।
  if (
    clip.base64Data &&
    isTinyAsrEnabled() &&
    isBanglaAppLanguage(language) &&
    !language.startsWith('bn-')
  ) {
    const onDeviceText = cleanVoiceTranscript(
      (await transcribeBlobOnDevice(base64ToBlob(clip.base64Data, clip.mimeType), 'bn')) || ''
    );
    if (isUsableVoiceTranscript(onDeviceText)) {
      return { transcript: onDeviceText, source: 'on-device-stt' };
    }
  }
  if (clip.base64Data) {
    try {
      const token = (
        safeStorage.getItem('supremeai_access_token') ||
        safeStorage.getItem('supremeai_api_key') ||
        ''
      ).trim();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const endpoint = resolveApiUrl('/api/transcribe');
      // বাংলা মন্তব্য: ডায়ালেক্ট কোড (bn-ctg/bn-syl…) STT প্রোভাইডারে ভাঙে না — shared
      // resolver দিয়ে প্রমিত base hint (bn) পাঠানো হয়; সার্ভারেরও একই নিয়ম।
      const res = await nativeOrBrowserFetch(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            audioData: clip.base64Data,
            mimeType: clip.mimeType,
            language: resolveSttLanguageHint(language),
          }),
        },
        20_000
      );

      if (res.ok) {
        const payload = (await res.json().catch(() => null)) as {
          transcript?: string;
          text?: string;
          noSpeech?: boolean;
        } | null;
        // বাংলা মন্তব্য: সার্ভার ইতিমধ্যে পরিষ্কার করে; তবু পুরোনো/থার্ড-পার্টি সার্ভারের
        // কাঁচা ফলেও একই নিয়ম চালানো হয় যাতে ডিক্টেশন কখনো filler/হ্যালুসিনেশন নিয়ে না আসে।
        const cloudText = cleanVoiceTranscript(String(payload?.transcript || payload?.text || ''));
        if (isUsableVoiceTranscript(cloudText)) {
          return { transcript: cloudText, source: 'cloud-stt' };
        }
        // বাংলা মন্তব্য: `noSpeech` মানে অডিওতে কথা শনাক্ত হয়নি — এক্ষেত্রে ব্রাউজার-ট্রান্সক্রিপ্ট
        // থাকলে সেটাই ভালো ফলব্যাক, নইলে খালি ট্রান্সক্রিপ্ট (ক্লায়েন্ট সৎভাবে "শোনা যায়নি" দেখাবে)।
      } else {
        const errPayload = (await res.json().catch(() => null)) as {
          error?: string;
          detail?: string;
        } | null;
        // বাংলা মন্তব্য: ব্রাউজার/Android STT-ও একই cleaner দিয়ে যায় — ফাঁকা/low-confidence
        // interim ("ধন্যবাদ", ".") ব্যবহারকারীর ইনপুট হিসেবে চ্যাটে ঢুকবে না।
        const browserText = cleanVoiceTranscript(clip.browserTranscript);
        if (isUsableVoiceTranscript(browserText)) {
          return { transcript: browserText, source: 'browser-stt' };
        }
        return {
          transcript: '',
          source: 'none',
          error:
            String(errPayload?.error || errPayload?.detail || '').trim() || `HTTP ${res.status}`,
        };
      }
    } catch (err: unknown) {
      const browserFallback = cleanVoiceTranscript(clip.browserTranscript);
      if (isUsableVoiceTranscript(browserFallback)) {
        return { transcript: browserFallback, source: 'browser-stt' };
      }
      return {
        transcript: '',
        source: 'none',
        error: err instanceof Error ? err.message : 'Network error during transcription.',
      };
    }
  }

  const browserOnly = cleanVoiceTranscript(clip.browserTranscript);
  if (isUsableVoiceTranscript(browserOnly)) {
    return { transcript: browserOnly, source: 'browser-stt' };
  }

  return { transcript: '', source: 'none' };
}

// বাংলা মন্তব্য: রেকর্ড করা ভয়েস ক্লিপকে চ্যাট অ্যাটাচমেন্টে রূপান্তর করে যাতে চ্যাট থ্রেডে প্লে করা যায়
export function buildVoiceMessageAttachment(
  clip: RecordedVoiceClip,
  transcript?: string
): ChatAttachment | null {
  if (!clip.dataUrl) return null;
  const secs = Math.max(1, Math.round(clip.durationMs / 1000));
  return {
    name: `voice-message-${secs}s.${clip.extension || 'webm'}`,
    mimeType: clip.mimeType || 'audio/webm',
    data: clip.dataUrl,
    ...(transcript?.trim() ? { extractedText: transcript.trim() } : {}),
  };
}

export function formatVoiceDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
