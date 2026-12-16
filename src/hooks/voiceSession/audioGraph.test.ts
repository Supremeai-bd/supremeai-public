import { describe, expect, it } from 'vitest';
import {
  applyMicGain,
  base64Pcm16ToFloat32,
  float32ToBase64Pcm16,
  resampleFloat32,
  resolveLiveVoiceWebSocketUrl,
} from './audioGraph';

describe('voiceSession/audioGraph', () => {
  it('resamples Float32 PCM buffers accurately', () => {
    const input = new Float32Array([0, 0.25, 0.5, 0.75, 1, 0.5, 0, -0.5]);
    const sameRate = resampleFloat32(input, 16000, 16000);
    expect(sameRate).toBe(input);

    const downsampled = resampleFloat32(input, 32000, 16000);
    expect(downsampled.length).toBe(4);
    expect(downsampled[0]).toBeCloseTo(0, 4);
  });

  it('round-trips Float32 PCM16 samples through base64 encoding', () => {
    const samples = new Float32Array([-1, -0.5, 0, 0.5, 1]);
    const encoded = float32ToBase64Pcm16(samples);
    const decoded = base64Pcm16ToFloat32(encoded);
    expect(decoded.length).toBe(samples.length);
    for (let i = 0; i < samples.length; i++) {
      expect(decoded[i]).toBeCloseTo(samples[i], 2);
    }
  });

  it('clamps mic gain and resolves WebSocket URLs cleanly', () => {
    const samples = new Float32Array([0.5, -0.5]);
    const gained = applyMicGain(samples, 2);
    expect(gained[0]).toBeGreaterThan(0.5);
    expect(gained[1]).toBeLessThan(-0.5);

    const wsUrl = resolveLiveVoiceWebSocketUrl({ protocol: 'https:', host: 'studio.supremeai.bd' });
    expect(wsUrl).toMatch(/^wss?:\/\//);
    expect(wsUrl).toContain('/api/live');
  });
});
