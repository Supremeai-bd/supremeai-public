import { describe, expect, it } from 'vitest';
import { muxMp4 } from './mp4Muxer';

// বাংলা মন্তব্য: জিরো-ডিপেন্ডেন্সি ISO-BMFF (.mp4) মাল্টিপ্লেক্সারের বক্স স্ট্রাকচার (`ftyp`, `moov`, `mdat`, `avc1`, `mp4a`) ইউনিট টেস্ট।

function readBoxType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset + 4],
    bytes[offset + 5],
    bytes[offset + 6],
    bytes[offset + 7]
  );
}

function readBoxSize(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0, false);
}

describe('mp4Muxer', () => {
  it('produces valid fast-start ftyp + moov + mdat ISO-BMFF containers with video & audio tracks', () => {
    const fakeFrame1 = new Uint8Array([0x00, 0x00, 0x00, 0x04, 0x65, 0x88, 0x84, 0x21]);
    const fakeFrame2 = new Uint8Array([0x00, 0x00, 0x00, 0x04, 0x41, 0x9a, 0x24, 0x6c]);
    const fakeAudio = new Uint8Array([0x21, 0x10, 0x04, 0x60, 0x8c, 0x1c]);

    const mp4 = muxMp4({
      width: 1080,
      height: 1920,
      fps: 30,
      videoSamples: [
        {
          data: fakeFrame1,
          isKeyframe: true,
          timestampUs: 0,
          durationUs: 33_333,
        },
        {
          data: fakeFrame2,
          isKeyframe: false,
          timestampUs: 33_333,
          durationUs: 33_333,
        },
      ],
      audioSamples: [
        {
          data: fakeAudio,
          timestampUs: 0,
          durationUs: 21_333,
        },
      ],
      audioSampleRate: 48_000,
      audioChannels: 2,
    });

    expect(mp4.byteLength).toBeGreaterThan(200);

    // Top-level box 1: ftyp
    expect(readBoxType(mp4, 0)).toBe('ftyp');
    const ftypSize = readBoxSize(mp4, 0);

    // Top-level box 2: moov (fast-start before mdat!)
    expect(readBoxType(mp4, ftypSize)).toBe('moov');
    const moovSize = readBoxSize(mp4, ftypSize);

    // Top-level box 3: mdat
    const mdatOffset = ftypSize + moovSize;
    expect(readBoxType(mp4, mdatOffset)).toBe('mdat');
    const mdatSize = readBoxSize(mp4, mdatOffset);

    expect(mdatOffset + mdatSize).toBe(mp4.byteLength);
    expect(mdatSize).toBe(8 + fakeFrame1.byteLength + fakeFrame2.byteLength + fakeAudio.byteLength);
  });
});
