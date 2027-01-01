/**
 * TinyASR WebAssembly engine wrapper (browser + Node, DOM-free).
 *
 * বাংলা মন্তব্য (2027-01-02): TelegramMessenger/TinyASR (Apache-2.0) — INT4 Zipformer,
 * বাংলা pack `bn.tzf.gz` ~36 MB, লোডে WASM memory ~90 MiB, CPU-only। স্টুডিওর
 * dictation-এ ক্লাউড Whisper-এর আগে on-device চেনা যায়: audio সার্ভারে যায় না, key
 * লাগে না, খরচ শূন্য। এখানে শুধু library-র C API-র সামনের পাতলা স্তর — সব
 * session লজিক (streaming pass, Silero VAD, end-of-turn) library-র ভেতরেই।
 * আসল স্বাক্ষর: github.com/dkaraush/tinyasr include/tinyasr.h (API version 10)।
 */

export const TINYASR_SAMPLE_RATE = 16_000;
/** library-র chunk: 320 ms @ 16 kHz */
const PUSH_SAMPLES = 5120;

interface TinyAsrExports {
  memory: WebAssembly.Memory;
  tinyasr_version(): number;
  tinyasr_alloc(n: number): number;
  tinyasr_dealloc(p: number, n: number): void;
  tinyasr_load(
    model: number,
    modelLen: number,
    vad: number,
    vadLen: number,
    err: number,
    errLen: number
  ): number;
  tinyasr_lang_count(models: number): number;
  tinyasr_lang(models: number, i: number): number;
  tinyasr_chunk_ms(models: number): number;
  tinyasr_session_new(
    models: number,
    lang: number,
    clock: number,
    beam: number,
    lowCpu: number,
    err: number,
    errLen: number
  ): number;
  tinyasr_session_push(session: number, pcm: number, n: number): number;
  tinyasr_session_finish(session: number): number;
  tinyasr_session_free(session: number): void;
  tinyasr_clock(): number;
}

export interface TinyAsrEventCounts {
  commit: number;
  partial: number;
  replace: number;
  eou: number;
}

export interface TinyAsrTranscript {
  text: string;
  events: TinyAsrEventCounts;
}

export interface TinyAsrEngine {
  readonly version: number;
  /** লোড করা pack-এর ভাষার সংখ্যা (bn pack = 1) */
  readonly languageCount: number;
  readonly chunkMs: number;
  /** মডেল + Silero VAD bytes লোড করা; ব্যর্থ হলে স্পষ্ট Error (কখনো নীরব নয়) */
  load(model: Uint8Array, vad: Uint8Array): void;
  /** পুরো clip এক session-এ চালিয়ে চূড়ান্ত text + event গণনা */
  transcribe(pcm16k: Float32Array, language: string): TinyAsrTranscript;
}

interface TinyAsrWord {
  text?: string;
  join?: boolean;
}

interface TinyAsrEvent {
  type: 'commit' | 'partial' | 'replace' | 'eou';
  words?: TinyAsrWord[];
}

/** TinyASR event JSON-এর শব্দগুলো জোড়া লেখা (`join` হলে স্পেস নয়)। */
export function joinTinyAsrWords(words: unknown): string {
  if (!Array.isArray(words)) return '';
  let out = '';
  for (const word of words as TinyAsrWord[]) {
    const text = String(word?.text ?? '');
    if (!text) continue;
    if (out && !word?.join) out += ' ';
    out += text;
  }
  return out;
}

/** একটি push/finish-এর JSON event array → text আপডেট + গণনা। অবৈধ JSON উপেক্ষিত। */
export function applyTinyAsrEvents(
  raw: string,
  state: { committed: string; replaced: string; counts: TinyAsrEventCounts }
): void {
  if (!raw || raw === '[]') return;
  let events: TinyAsrEvent[];
  try {
    events = JSON.parse(raw) as TinyAsrEvent[];
  } catch {
    return;
  }
  if (!Array.isArray(events)) return;
  for (const event of events) {
    if (event.type === 'commit') {
      state.counts.commit++;
      const piece = joinTinyAsrWords(event.words);
      if (piece) state.committed = `${state.committed} ${piece}`.trim();
    } else if (event.type === 'replace') {
      state.counts.replace++;
      state.replaced = joinTinyAsrWords(event.words);
    } else if (event.type === 'partial') {
      state.counts.partial++;
    } else if (event.type === 'eou') {
      state.counts.eou++;
    }
  }
}

export async function instantiateTinyAsr(wasmBytes: Uint8Array): Promise<TinyAsrEngine> {
  const now = (): number => performance.now() / 1000;
  // bytes overload → { module, instance } (Module overload হলে সরাসরি Instance দেয়)
  // সবসময় একটি fresh copy-র plain ArrayBuffer — BufferSource-এর generic টাইপ-জটিলতা এড়াতে
  const source: ArrayBuffer = Uint8Array.from(wasmBytes as unknown as ArrayLike<number>).buffer;
  const { instance } = (await WebAssembly.instantiate(source, { env: { now } })) as unknown as {
    instance: { exports: TinyAsrExports };
  };
  const x = instance.exports;
  if (typeof x.tinyasr_load !== 'function' || typeof x.tinyasr_session_push !== 'function') {
    throw new Error('tinyasr: wasm exports missing (not a tinyasr build)');
  }
  const memory = x.memory;
  let heap = new Uint8Array(memory.buffer);
  const mem = (): Uint8Array => {
    if (memory.buffer !== heap.buffer) heap = new Uint8Array(memory.buffer);
    return heap;
  };
  const readCString = (pointer: number): string => {
    if (!pointer) return '';
    const m = mem();
    let end = pointer;
    while (m[end]) end++;
    return new TextDecoder().decode(m.slice(pointer, end));
  };
  const put = (bytes: Uint8Array): [number, number] => {
    const pointer = x.tinyasr_alloc(bytes.length);
    mem().set(bytes, pointer);
    return [pointer, bytes.length];
  };
  const free = ([pointer, length]: [number, number]): void => x.tinyasr_dealloc(pointer, length);
  const withPcm = <T>(samples: Float32Array, fn: (pointer: number) => T): T => {
    const pointer = x.tinyasr_alloc(samples.length * 4);
    new Float32Array(memory.buffer, pointer, samples.length).set(samples);
    try {
      return fn(pointer);
    } finally {
      x.tinyasr_dealloc(pointer, samples.length * 4);
    }
  };
  let models = 0;

  return {
    get version(): number {
      return x.tinyasr_version();
    },
    get languageCount(): number {
      return models ? x.tinyasr_lang_count(models) : 0;
    },
    get chunkMs(): number {
      return models ? x.tinyasr_chunk_ms(models) : 0;
    },
    load(model, vad): void {
      const m = put(model);
      const v = put(vad);
      const err = x.tinyasr_alloc(256);
      mem()[err] = 0;
      try {
        models = x.tinyasr_load(m[0], m[1], v[0], v[1], err, 256);
        const message = readCString(err);
        if (!models)
          throw new Error(`tinyasr: could not load model — ${message || 'unknown error'}`);
      } finally {
        free(m);
        free(v);
        x.tinyasr_dealloc(err, 256);
      }
    },
    transcribe(samples, language): TinyAsrTranscript {
      if (!models) throw new Error('tinyasr: model not loaded');
      const lang = put(new TextEncoder().encode(`${language}\0`));
      const err = x.tinyasr_alloc(512);
      mem()[err] = 0;
      let session: number;
      try {
        session = x.tinyasr_session_new(models, lang[0], x.tinyasr_clock(), 1, 0, err, 512);
        const message = readCString(err);
        if (!session)
          throw new Error(`tinyasr: could not start session — ${message || 'unknown error'}`);
      } finally {
        free(lang);
        x.tinyasr_dealloc(err, 512);
      }
      const state = {
        committed: '',
        replaced: '',
        counts: { commit: 0, partial: 0, replace: 0, eou: 0 },
      };
      try {
        for (let offset = 0; offset < samples.length; offset += PUSH_SAMPLES) {
          const chunk = samples.subarray(offset, Math.min(offset + PUSH_SAMPLES, samples.length));
          withPcm(chunk, (pointer) => {
            applyTinyAsrEvents(
              readCString(x.tinyasr_session_push(session, pointer, chunk.length)),
              state
            );
          });
        }
        applyTinyAsrEvents(readCString(x.tinyasr_session_finish(session)), state);
      } finally {
        x.tinyasr_session_free(session);
      }
      // চূড়ান্ত text: finish-এর second-pass `replace` (tinypar থাকলে) সবচেয়ে নির্ভুল, নইলে commit-এর জোড়া
      return { text: (state.replaced || state.committed).trim(), events: state.counts };
    },
  };
}
