/**
 * TinyASR Web Worker: wasm instantiate, মডেল ডাউনলোড (gzip → Cache Storage), transcribe।
 * সব ভারী কাজ এখানে — main thread কখনো block হয় না।
 *
 * বাংলা মন্তব্য: বাংলা pack ৪০ MB (Pages-এর 25 MB ফাইল সীমা ছাড়ায়) তাই Pages-এ
 * নয়, Hugging Face CDN থেকে আসে এবং Cache Storage-এ থাকে — একবারই ডাউনলোড।
 * CSP connect-src-তে https://huggingface.co ও https://*.hf.co লাগে।
 */
import { instantiateTinyAsr, type TinyAsrEngine, type TinyAsrEventCounts } from './engine';

const CACHE_NAME = 'tinyasr-models-v1';

interface LoadMessage {
  type: 'load';
  wasmUrl: string;
  modelUrl: string;
  vadUrl: string;
}
interface TranscribeMessage {
  type: 'transcribe';
  id: number;
  pcm: Float32Array;
  language: string;
}
type Incoming = LoadMessage | TranscribeMessage;

let engine: TinyAsrEngine | null = null;
let loading: Promise<TinyAsrEngine> | null = null;

async function fetchBytes(url: string): Promise<{ bytes: Uint8Array; cached: boolean }> {
  let cache: Cache | null = null;
  try {
    cache = await caches.open(CACHE_NAME);
  } catch {
    cache = null; // private mode / quota — cache ছাড়াই চলবে
  }
  const hit = cache ? await cache.match(url) : undefined;
  if (hit) return { bytes: new Uint8Array(await hit.arrayBuffer()), cached: true };
  const response = await fetch(url, { mode: 'cors' });
  if (!response.ok || !response.body) throw new Error(`fetch failed: HTTP ${response.status}`);
  const stream = url.endsWith('.gz')
    ? response.body.pipeThrough(new DecompressionStream('gzip'))
    : response.body;
  const bytes = await new Response(stream).arrayBuffer();
  try {
    if (cache)
      await cache.put(
        url,
        new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } })
      );
  } catch {
    // quota — পরের বার আবার ডাউনলোড হবে, এখন চলবে
  }
  return { bytes: new Uint8Array(bytes), cached: false };
}

async function ensureEngine(message: LoadMessage): Promise<TinyAsrEngine> {
  if (engine) return engine;
  if (!loading) {
    loading = (async () => {
      const [wasm, model, vad] = await Promise.all([
        fetchBytes(message.wasmUrl),
        fetchBytes(message.modelUrl),
        fetchBytes(message.vadUrl),
      ]);
      const next = await instantiateTinyAsr(wasm.bytes);
      next.load(model.bytes, vad.bytes);
      engine = next;
      return next;
    })();
    loading.catch(() => {
      loading = null; // ব্যর্থ হলে পরের চেষ্টায় আবার শুরু হবে
    });
  }
  return loading;
}

self.onmessage = async (event: MessageEvent<Incoming>) => {
  const message = event.data;
  try {
    if (message.type === 'load') {
      const started = performance.now();
      await ensureEngine(message);
      self.postMessage({
        type: 'loaded',
        ms: Math.round(performance.now() - started),
        version: engine?.version,
      });
      return;
    }
    if (!engine) throw new Error('tinyasr: engine not loaded');
    const { text, events } = engine.transcribe(message.pcm, message.language);
    const counts: TinyAsrEventCounts = events;
    self.postMessage({ type: 'result', id: message.id, text, events: counts });
  } catch (error) {
    self.postMessage({
      type: 'error',
      id: message.type === 'transcribe' ? message.id : undefined,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
