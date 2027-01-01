import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { applyTinyAsrEvents, instantiateTinyAsr, joinTinyAsrWords } from './engine';
import { resampleToMono } from './pcm';

const WASM = resolve(__dirname, '../../../public/vendor/tinyasr/tinyasr-relaxed.wasm');

describe('tinyasr event → text', () => {
  it('joins words with spaces unless join is set', () => {
    expect(
      joinTinyAsrWords([{ text: 'আমার' }, { text: 'প্রজেক্টের' }, { text: 'টেস্ট', join: true }])
    ).toBe('আমার প্রজেক্টেরটেস্ট');
    expect(joinTinyAsrWords(undefined)).toBe('');
  });

  it('accumulates commits and lets the second-pass replace win', () => {
    const state = {
      committed: '',
      replaced: '',
      counts: { commit: 0, partial: 0, replace: 0, eou: 0 },
    };
    applyTinyAsrEvents('[{"type":"commit","words":[{"text":"সার্ভিস"},{"text":"হেলথ"}]}]', state);
    applyTinyAsrEvents('[{"type":"partial","open":[{"text":"চে"}]}]', state);
    applyTinyAsrEvents('[{"type":"eou","at":1.2,"p":0.9}]', state);
    expect(state.committed).toBe('সার্ভিস হেলথ');
    expect(state.counts).toEqual({ commit: 1, partial: 1, replace: 0, eou: 1 });
    applyTinyAsrEvents('[{"type":"replace","words":[{"text":"সার্ভিস হেলথ চেক করো।"}]}]', state);
    expect(state.replaced).toBe('সার্ভিস হেলথ চেক করো।');
    expect(state.counts.replace).toBe(1);
  });

  it('ignores empty and malformed event payloads instead of throwing', () => {
    const state = {
      committed: '',
      replaced: '',
      counts: { commit: 0, partial: 0, replace: 0, eou: 0 },
    };
    expect(() => applyTinyAsrEvents('', state)).not.toThrow();
    expect(() => applyTinyAsrEvents('[]', state)).not.toThrow();
    expect(() => applyTinyAsrEvents('{not json', state)).not.toThrow();
    expect(state.counts).toEqual({ commit: 0, partial: 0, replace: 0, eou: 0 });
  });
});

describe('pcm resample', () => {
  it('downsamples 48 kHz mono to 16 kHz with linear interpolation', () => {
    const source = Float32Array.from({ length: 48 }, (_, i) => i / 47); // 1 ms ramp
    const out = resampleToMono([source], 48_000);
    expect(out.length).toBe(16);
    expect(out[0]).toBeCloseTo(0, 5);
    expect(out[15]).toBeCloseTo(1, 5);
    expect(out[8]).toBeCloseTo(8 / 15, 2);
  });

  it('mixes stereo channels to mono', () => {
    const left = new Float32Array(16).fill(0.2);
    const right = new Float32Array(16).fill(0.6);
    const out = resampleToMono([left, right], 16_000);
    expect(out.length).toBe(16);
    expect(out[4]).toBeCloseTo(0.4, 6);
  });

  it('returns empty for empty input', () => {
    expect(resampleToMono([], 16_000).length).toBe(0);
  });
});

describe('tinyasr wasm engine (real wasm binary, no model download)', () => {
  it('instantiates the vendored wasm and reports the upstream API version', async () => {
    const engine = await instantiateTinyAsr(readFileSync(WASM));
    expect(engine.version).toBe(10);
    expect(engine.languageCount).toBe(0);
    expect(() => engine.transcribe(new Float32Array(1600), 'bn')).toThrow(/model not loaded/);
  });

  it('surfaces a corrupt model as a clear error instead of crashing', async () => {
    const engine = await instantiateTinyAsr(readFileSync(WASM));
    expect(() => engine.load(new Uint8Array(64), new Uint8Array(8))).toThrow(
      /could not load model/
    );
  });
});

describe('on-device client flag', () => {
  it('is disabled unless VITE_TINYASR_ENABLED=true, and then never touches the Worker', async () => {
    vi.resetModules();
    const client = await import('./client');
    expect(client.isTinyAsrEnabled()).toBe(false);
    expect(await client.transcribeBlobOnDevice(new Blob(['x']), 'bn')).toBeNull();
  });
});
