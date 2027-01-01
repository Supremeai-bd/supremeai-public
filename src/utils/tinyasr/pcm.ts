/**
 * PCM helpers for on-device ASR: AudioBuffer → 16 kHz mono Float32.
 * DOM-free গণিত অংশ আলাদা রাখা হয়েছে যাতে Node test-এ যাচাই করা যায়।
 */

import { TINYASR_SAMPLE_RATE } from './engine';

/** মাল্টি-চ্যানেল → mono মিশ্রণ + linear resample → লক্ষ্য নমুনার হার। */
export function resampleToMono(
  channels: ArrayLike<number>[],
  sourceRate: number,
  targetRate = TINYASR_SAMPLE_RATE,
): Float32Array {
  if (!channels.length || sourceRate <= 0) return new Float32Array(0);
  const frames = channels[0].length;
  const outLength = Math.max(1, Math.round((frames * targetRate) / sourceRate));
  const out = new Float32Array(outLength);
  const ratio = (frames - 1) / Math.max(1, outLength - 1);
  const channelCount = channels.length;
  for (let i = 0; i < outLength; i++) {
    const position = ratio * i;
    const index = Math.floor(position);
    const next = Math.min(frames - 1, index + 1);
    const frac = position - index;
    let sum = 0;
    for (let c = 0; c < channelCount; c++) {
      const data = channels[c];
      sum += data[index] * (1 - frac) + data[next] * frac;
    }
    out[i] = sum / channelCount;
  }
  return out;
}

/** Browser AudioBuffer-কে (বা duck-typed সমতুল্য) 16 kHz mono-তে নামানো। */
export function audioBufferToPcm16k(buffer: {
  sampleRate: number;
  numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}): Float32Array {
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  return resampleToMono(channels, buffer.sampleRate);
}
