import { env, isEmbeddedAppOrigin } from '../../config/env';
import { DEFAULT_BACKEND_ORIGIN } from '../../config/platformEndpoints';
import { logger } from '../../utils/logger';
import { clampMicInputGain } from '../../utils/speechUtils';
import type { AppLanguage } from '../../types';

export type LiveVoiceName = 'Zephyr' | 'Puck' | 'Kore' | 'Charon' | 'Fenrir';

/**
 * বাংলা মন্তব্য: Web-এ configured backend (না থাকলে same-origin) এবং Android APK / Windows Desktop EXE
 * (`tauri.localhost`)-তে ক্যানোনিকাল গেটওয়ে WebSocket এন্ডপয়েন্ট নির্ধারণ করে।
 */
export function resolveLiveVoiceWebSocketUrl(
  loc?: { protocol?: string; host?: string; hostname?: string } | null
): string {
  const configuredWs = String(env.wsBaseUrl || '')
    .trim()
    .replace(/\/+$/, '');
  if (isEmbeddedAppOrigin(loc)) {
    const base = configuredWs || DEFAULT_BACKEND_ORIGIN.replace(/^http/i, 'ws').replace(/\/+$/, '');
    return `${base}/api/live`;
  }
  const target = loc ?? (typeof window !== 'undefined' && window.location ? window.location : null);
  // বাংলা মন্তব্য: Pages production host-এও explicit backend মানতে হবে; সেখানে WS handler নেই।
  if (configuredWs) {
    return `${configuredWs}/api/live`;
  }
  const wsProtocol = target?.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = target?.host || 'localhost:3000';
  return `${wsProtocol}//${host}/api/live`;
}

export const LIVE_VOICE_OPTIONS: Array<{
  id: LiveVoiceName;
  label: string;
  tone: string;
}> = [
  { id: 'Zephyr', label: 'Zephyr', tone: 'Bright & balanced' },
  { id: 'Puck', label: 'Puck', tone: 'Upbeat & lively' },
  { id: 'Kore', label: 'Kore', tone: 'Clear & articulate' },
  { id: 'Charon', label: 'Charon', tone: 'Warm & composed' },
  { id: 'Fenrir', label: 'Fenrir', tone: 'Crisp & direct' },
];

export type LiveSessionStatus =
  'idle' | 'connecting' | 'listening' | 'speaking' | 'muted' | 'error';

export type LiveVisionMode = 'off' | 'screen' | 'camera';

export interface LiveTranscriptItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
}

/**
 * Shape of the frames the Live service pushes over the socket. Fields are
 * optional because each frame only carries the payload for its `type`; the
 * handler narrows with `typeof` before reading them.
 */
export interface LiveServerMessage {
  type?: string;
  data?: unknown;
  text?: unknown;
  message?: unknown;
}

export interface UseLiveVoiceSessionOptions {
  systemInstruction?: string;
  language?: AppLanguage;
  onTurnCommitted?: (
    userText: string,
    assistantText: string,
    voice: LiveVoiceName,
    meta?: { fromTeardown?: boolean }
  ) => void;
}

export function resampleFloat32(
  input: Float32Array,
  sourceRate: number,
  targetRate: number
): Float32Array {
  if (sourceRate === targetRate || input.length === 0) return input;
  const ratio = sourceRate / targetRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio;
    const low = Math.floor(srcIndex);
    const high = Math.min(low + 1, input.length - 1);
    const frac = srcIndex - low;
    output[i] = input[low] * (1 - frac) + input[high] * frac;
  }
  return output;
}

export function float32ToBase64Pcm16(samples: Float32Array): string {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export function applyMicGain(samples: Float32Array, gain: number): Float32Array {
  const safeGain = clampMicInputGain(gain);
  if (Math.abs(safeGain - 1.0) < 0.01) return samples;
  const scaled = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    scaled[i] = Math.max(-1, Math.min(1, samples[i] * safeGain));
  }
  return scaled;
}

export async function waitForBrowserVoices(
  timeoutMs: number = 350
): Promise<SpeechSynthesisVoice[]> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const existing = window.speechSynthesis.getVoices?.() || [];
  if (existing.length > 0) return existing;

  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        window.speechSynthesis.removeEventListener?.('voiceschanged', done);
      } catch (error) {
        logger.debug('useLiveVoiceSession: suppressed non-fatal error', error);
      }
      resolve(window.speechSynthesis.getVoices?.() || []);
    };
    const timer = setTimeout(done, timeoutMs);
    try {
      window.speechSynthesis.addEventListener?.('voiceschanged', done);
    } catch {
      clearTimeout(timer);
      resolve([]);
    }
  });
}
