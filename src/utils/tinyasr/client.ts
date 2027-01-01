/**
 * On-device বাংলা speech-to-text (TinyASR, WASM) — dictation-এর জন্য fail-open client।
 *
 * বাংলা মন্তব্য (2027-01-02): ইন্টারনেট থাকলেও ক্লাউড STT key/quota-র উপর নির্ভর ছিল
 * dictation। TinyASR ব্রাউজারেই চলে: audio সার্ভারে যায় না, key লাগে না, খরচ শূন্য।
 * এখানে সবকিছু fail-open — যেকোনো ব্যর্থতায় null, caller আগের ক্লাউড/browser পথে যায়।
 * Default বন্ধ (VITE_TINYASR_ENABLED=true লাগে) যাতে ব্রাউজারে যাচাইয়ের আগে কারো
 * dictation না ভাঙে। শুধু বাংলা mode-এ (bn pack); অন্য ভাষা আগের পথেই।
 */
import { audioBufferToPcm16k } from './pcm';

const LOAD_TIMEOUT_MS = 120_000; // প্রথমবার ~36 MB ডাউনলোড
const TRANSCRIBE_TIMEOUT_MS = 45_000;

export const TINYASR_MODEL_URL =
  import.meta.env.VITE_TINYASR_MODEL_URL ||
  'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/bn.tzf.gz';
export const TINYASR_VAD_URL =
  import.meta.env.VITE_TINYASR_VAD_URL ||
  'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/silero_vad.onnx.gz';

export function isTinyAsrEnabled(): boolean {
  return (
    import.meta.env.VITE_TINYASR_ENABLED === 'true' &&
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof WebAssembly !== 'undefined' &&
    typeof WebAssembly.instantiate === 'function'
  );
}

interface Pending {
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

let worker: Worker | null = null;
let loaded: Promise<void> | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function failAllPending(error: Error): void {
  for (const [, entry] of pending) {
    clearTimeout(entry.timer);
    entry.reject(error);
  }
  pending.clear();
}

function getWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL('./tinyasr.worker.ts', import.meta.url), { type: 'module' });
  created.onmessage = (
    event: MessageEvent<{ type: string; id?: number; text?: string; message?: string }>
  ) => {
    const data = event.data;
    if (data.type === 'result' && typeof data.id === 'number') {
      const entry = pending.get(data.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(data.id);
      entry.resolve(String(data.text ?? ''));
    } else if (data.type === 'error') {
      const message = String(data.message || 'tinyasr worker error');
      if (typeof data.id === 'number') {
        const entry = pending.get(data.id);
        if (entry) {
          clearTimeout(entry.timer);
          pending.delete(data.id);
          entry.reject(new Error(message));
        }
      } else {
        failAllPending(new Error(message));
      }
    }
  };
  created.onerror = (event) => {
    failAllPending(new Error(`tinyasr worker: ${event.message || 'load error'}`));
    void created.terminate();
    worker = null;
    loaded = null;
  };
  worker = created;
  return created;
}

/** মডেল+wasm প্রস্তুত করা (একবার)। ইতিমধ্যে লোড হলে তাৎক্ষণিক। */
export function prepareTinyAsr(): Promise<void> {
  if (loaded) return loaded;
  loaded = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('tinyasr: model load timed out')),
      LOAD_TIMEOUT_MS
    );
    const current = getWorker();
    const onDone = (event: MessageEvent<{ type: string; message?: string }>) => {
      if (event.data.type !== 'loaded' && event.data.type !== 'error') return;
      current.removeEventListener('message', onDone);
      clearTimeout(timer);
      if (event.data.type === 'error')
        reject(new Error(String(event.data.message || 'load error')));
      else resolve();
    };
    current.addEventListener('message', onDone);
    current.postMessage({
      type: 'load',
      wasmUrl: `${import.meta.env.BASE_URL || '/'}vendor/tinyasr/tinyasr-relaxed.wasm`,
      modelUrl: TINYASR_MODEL_URL,
      vadUrl: TINYASR_VAD_URL,
    });
  });
  loaded.catch(() => {
    loaded = null;
  });
  return loaded;
}

function transcribePcm(pcm: Float32Array, language: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('tinyasr: transcription timed out'));
    }, TRANSCRIBE_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    const current = getWorker();
    current.postMessage({ type: 'transcribe', id, pcm, language }, [pcm.buffer]);
  });
}

export async function decodeBlobToPcm16k(blob: Blob): Promise<Float32Array> {
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new Error('Web Audio unavailable');
  const context = new Ctor();
  try {
    const decoded = await context.decodeAudioData(await blob.arrayBuffer());
    return audioBufferToPcm16k(decoded);
  } finally {
    void context.close().catch(() => undefined);
  }
}

/**
 * রেকর্ড করা clip on-device চেনা। সফল হলে text, অন্যথায় null (caller fallback নেবে)।
 */
export async function transcribeBlobOnDevice(blob: Blob, language: string): Promise<string | null> {
  if (!isTinyAsrEnabled() || !blob.size) return null;
  try {
    const [, pcm] = await Promise.all([prepareTinyAsr(), decodeBlobToPcm16k(blob)]);
    if (!pcm.length) return null;
    return await transcribePcm(pcm, language);
  } catch {
    return null;
  }
}
