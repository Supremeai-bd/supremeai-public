/**
 * বাংলা মন্তব্য: বিশুদ্ধ WebM/WebCodecs বিকল্প হিসেবে জিরো-ডিপেন্ডেন্সি ইন-ব্রাউজার ISO-BMFF (.mp4)
 * মাল্টিপ্লেক্সার — H.264 (`avc1`) ভিডিও ও AAC (`mp4a.40.2`) অডিও ট্র্যাক একসাথে প্যাক করে যাতে
 * সোশ্যাল মিডিয়া ও মোবাইলে সরাসরি চলে। ব্রাউজারে WebCodecs সাপোর্ট না থাকলে MediaRecorder ফলব্যাক সক্রিয় থাকে।
 */

export interface EncodedVideoSample {
  data: Uint8Array;
  isKeyframe: boolean;
  timestampUs: number;
  durationUs: number;
  decoderConfig?: {
    avcC?: Uint8Array;
    codedWidth?: number;
    codedHeight?: number;
  };
}

export interface EncodedAudioSample {
  data: Uint8Array;
  timestampUs: number;
  durationUs: number;
  decoderConfig?: {
    esds?: Uint8Array;
    sampleRate?: number;
    numberOfChannels?: number;
  };
}

export interface Mp4MuxInput {
  width: number;
  height: number;
  fps: number;
  videoSamples: EncodedVideoSample[];
  audioSamples?: EncodedAudioSample[];
  audioSampleRate?: number;
  audioChannels?: number;
}

const VIDEO_TIMESCALE = 90_000;

function u16(v: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, v >>> 0, false);
  return b;
}

function u32(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, false);
  return b;
}

function i16(v: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setInt16(0, v | 0, false);
  return b;
}

function fixed1616(v: number): Uint8Array {
  return u32(Math.round(v * 65536));
}

function fixed88(v: number): Uint8Array {
  return u16(Math.round(v * 256));
}

function ascii(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function concatArrays(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

function box(type: string, ...payloads: Uint8Array[]): Uint8Array {
  let bodyLen = 0;
  for (const p of payloads) bodyLen += p.byteLength;
  const total = 8 + bodyLen;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, total, false);
  for (let i = 0; i < 4; i += 1) {
    out[4 + i] = type.charCodeAt(i) & 0xff;
  }
  let offset = 8;
  for (const p of payloads) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

function fullBox(
  type: string,
  version: number,
  flags: number,
  ...payloads: Uint8Array[]
): Uint8Array {
  const vf = new Uint8Array(4);
  vf[0] = version & 0xff;
  vf[1] = (flags >>> 16) & 0xff;
  vf[2] = (flags >>> 8) & 0xff;
  vf[3] = flags & 0xff;
  return box(type, vf, ...payloads);
}

const IDENTITY_MATRIX = concatArrays([
  u32(0x00010000),
  u32(0),
  u32(0),
  u32(0),
  u32(0x00010000),
  u32(0),
  u32(0),
  u32(0),
  u32(0x40000000),
]);

function buildFtyp(): Uint8Array {
  return box('ftyp', ascii('isom'), u32(0x200), ascii('isomiso2avc1mp41'));
}

function buildMvhd(timescale: number, durationTicks: number, nextTrackId: number): Uint8Array {
  return fullBox(
    'mvhd',
    0,
    0,
    u32(0), // creation_time
    u32(0), // modification_time
    u32(timescale),
    u32(Math.max(1, Math.round(durationTicks))),
    fixed1616(1.0), // rate
    fixed88(1.0), // volume
    new Uint8Array(10), // reserved
    IDENTITY_MATRIX,
    new Uint8Array(24), // pre_defined
    u32(nextTrackId)
  );
}

function buildTkhd(
  trackId: number,
  durationMovieTicks: number,
  width: number,
  height: number,
  isAudio: boolean
): Uint8Array {
  return fullBox(
    'tkhd',
    0,
    0x000003, // track_enabled | track_in_movie
    u32(0),
    u32(0),
    u32(trackId),
    u32(0),
    u32(Math.max(1, Math.round(durationMovieTicks))),
    new Uint8Array(8),
    i16(0), // layer
    i16(isAudio ? 1 : 0), // alternate_group
    fixed88(isAudio ? 1.0 : 0.0), // volume
    new Uint8Array(2),
    IDENTITY_MATRIX,
    fixed1616(isAudio ? 0 : width),
    fixed1616(isAudio ? 0 : height)
  );
}

function buildMdhd(timescale: number, durationTicks: number): Uint8Array {
  return fullBox(
    'mdhd',
    0,
    0,
    u32(0),
    u32(0),
    u32(timescale),
    u32(Math.max(1, Math.round(durationTicks))),
    u16(0x55c4), // 'und' language
    u16(0)
  );
}

function buildHdlr(handlerType: 'vide' | 'soun', name: string): Uint8Array {
  const nameBytes = new Uint8Array(name.length + 1);
  for (let i = 0; i < name.length; i += 1) nameBytes[i] = name.charCodeAt(i) & 0xff;
  nameBytes[name.length] = 0;
  return fullBox('hdlr', 0, 0, u32(0), ascii(handlerType), new Uint8Array(12), nameBytes);
}

function buildVmhd(): Uint8Array {
  return fullBox('vmhd', 0, 1, u16(0), new Uint8Array(6));
}

function buildSmhd(): Uint8Array {
  return fullBox('smhd', 0, 0, i16(0), u16(0));
}

function buildDinf(): Uint8Array {
  const url = fullBox('url ', 0, 1);
  const dref = fullBox('dref', 0, 0, u32(1), url);
  return box('dinf', dref);
}

function buildFallbackAvcC(): Uint8Array {
  // Minimal Baseline 640x360 fallback SPS/PPS if encoder omits description
  const sps = new Uint8Array([0x67, 0x42, 0xc0, 0x1f, 0xda, 0x02, 0x80, 0x2d, 0xc8]);
  const pps = new Uint8Array([0x68, 0xce, 0x3c, 0x80]);
  return concatArrays([
    new Uint8Array([1, sps[1], sps[2], sps[3], 0xff, 0xe1]),
    u16(sps.length),
    sps,
    new Uint8Array([1]),
    u16(pps.length),
    pps,
  ]);
}

function buildAvc1Stsd(width: number, height: number, avcCPayload?: Uint8Array): Uint8Array {
  const compressorName = new Uint8Array(32);
  const avcC = box(
    'avcC',
    avcCPayload && avcCPayload.byteLength > 0 ? avcCPayload : buildFallbackAvcC()
  );
  const avc1 = box(
    'avc1',
    new Uint8Array(6), // reserved
    u16(1), // data_reference_index
    u16(0),
    u16(0),
    new Uint8Array(12),
    u16(width),
    u16(height),
    fixed1616(72),
    fixed1616(72),
    u32(0),
    u16(1), // frame_count
    compressorName,
    u16(0x0018), // depth 24
    i16(-1),
    avcC
  );
  return fullBox('stsd', 0, 0, u32(1), avc1);
}

const AAC_FREQ_INDEX: Record<number, number> = {
  96000: 0,
  88200: 1,
  64000: 2,
  48000: 3,
  44100: 4,
  32000: 5,
  24000: 6,
  22050: 7,
  16000: 8,
  12000: 9,
  11025: 10,
  8000: 11,
};

function buildEsdsBox(
  audioSpecificConfig?: Uint8Array,
  sampleRate = 48000,
  channels = 2
): Uint8Array {
  let asc = audioSpecificConfig;
  if (!asc || asc.byteLength === 0) {
    const freqIdx = AAC_FREQ_INDEX[sampleRate] ?? 3;
    // AAC-LC (objectType = 2)
    const b0 = (2 << 3) | ((freqIdx >>> 1) & 0x07);
    const b1 = ((freqIdx & 1) << 7) | ((channels & 0x0f) << 3);
    asc = new Uint8Array([b0, b1]);
  }
  const decSpecific = concatArrays([new Uint8Array([0x05, asc.byteLength]), asc]);
  const decConfigPayload = concatArrays([
    new Uint8Array([
      0x40, // ObjectTypeIndication = Audio ISO/IEC 14496-3
      0x15, // streamType = 5 (audio) << 2 | 1
      0x00,
      0x00,
      0x00, // bufferSizeDB
    ]),
    u32(128_000), // maxBitrate
    u32(128_000), // avgBitrate
    decSpecific,
  ]);
  const decConfig = concatArrays([
    new Uint8Array([0x04, decConfigPayload.byteLength]),
    decConfigPayload,
  ]);
  const slConfig = new Uint8Array([0x06, 0x01, 0x02]);
  const esDescPayload = concatArrays([u16(1), new Uint8Array([0x00]), decConfig, slConfig]);
  const esDesc = concatArrays([new Uint8Array([0x03, esDescPayload.byteLength]), esDescPayload]);
  return fullBox('esds', 0, 0, esDesc);
}

function buildMp4aStsd(sampleRate: number, channels: number, esdsConfig?: Uint8Array): Uint8Array {
  const esds = buildEsdsBox(esdsConfig, sampleRate, channels);
  const mp4a = box(
    'mp4a',
    new Uint8Array(6),
    u16(1), // data_reference_index
    new Uint8Array(8),
    u16(channels),
    u16(16), // sampleSize
    u16(0),
    u16(0),
    fixed1616(sampleRate),
    esds
  );
  return fullBox('stsd', 0, 0, u32(1), mp4a);
}

function buildStts(sampleDeltas: number[]): Uint8Array {
  if (sampleDeltas.length === 0) {
    return fullBox('stts', 0, 0, u32(0));
  }
  const runs: Array<{ count: number; delta: number }> = [];
  for (const d of sampleDeltas) {
    const safeDelta = Math.max(1, Math.round(d));
    const last = runs[runs.length - 1];
    if (last && last.delta === safeDelta) {
      last.count += 1;
    } else {
      runs.push({ count: 1, delta: safeDelta });
    }
  }
  const entries = new Uint8Array(runs.length * 8);
  const dv = new DataView(entries.buffer);
  runs.forEach((r, idx) => {
    dv.setUint32(idx * 8, r.count, false);
    dv.setUint32(idx * 8 + 4, r.delta, false);
  });
  return fullBox('stts', 0, 0, u32(runs.length), entries);
}

function buildStss(syncSampleNumbers: number[]): Uint8Array {
  const entries = new Uint8Array(syncSampleNumbers.length * 4);
  const dv = new DataView(entries.buffer);
  syncSampleNumbers.forEach((num, idx) => {
    dv.setUint32(idx * 4, num, false);
  });
  return fullBox('stss', 0, 0, u32(syncSampleNumbers.length), entries);
}

function buildStscSingleChunkPerSample(): Uint8Array {
  // 1 sample per chunk -> chunk offsets map 1:1 to samples
  return fullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));
}

function buildStsz(sizes: number[]): Uint8Array {
  const entries = new Uint8Array(sizes.length * 4);
  const dv = new DataView(entries.buffer);
  sizes.forEach((sz, idx) => {
    dv.setUint32(idx * 4, sz >>> 0, false);
  });
  return fullBox('stsz', 0, 0, u32(0), u32(sizes.length), entries);
}

function buildStco(offsets: number[]): Uint8Array {
  const entries = new Uint8Array(offsets.length * 4);
  const dv = new DataView(entries.buffer);
  offsets.forEach((off, idx) => {
    dv.setUint32(idx * 4, off >>> 0, false);
  });
  return fullBox('stco', 0, 0, u32(offsets.length), entries);
}

/**
 * H.264 ও ঐচ্ছিক AAC ফ্রেমগুলোকে স্ট্যান্ডার্ড fast-start `.mp4` ফাইলে (ftyp + moov + mdat) রূপান্তর করে।
 * `moov` শুরুতে থাকায় সোশ্যাল মিডিয়া ও ব্রাউজারে তাৎক্ষণিক স্ট্রিমিং/প্লেব্যাক কাজ করে।
 */
export function muxMp4(input: Mp4MuxInput): Uint8Array {
  const {
    width,
    height,
    fps,
    videoSamples,
    audioSamples = [],
    audioSampleRate = 48_000,
    audioChannels = 2,
  } = input;

  if (videoSamples.length === 0) {
    throw new Error('Cannot mux MP4 without at least one encoded video sample.');
  }

  const ftyp = buildFtyp();
  const hasAudio = audioSamples.length > 0;

  // Compute video timing in VIDEO_TIMESCALE (90,000 Hz)
  const defaultFrameTicks = Math.max(1, Math.round(VIDEO_TIMESCALE / Math.max(1, fps)));
  const videoDeltas: number[] = [];
  const videoSizes: number[] = [];
  const syncSamples: number[] = [];
  let avcC: Uint8Array | undefined;

  for (let i = 0; i < videoSamples.length; i += 1) {
    const s = videoSamples[i];
    if (!avcC && s.decoderConfig?.avcC) {
      avcC = s.decoderConfig.avcC;
    }
    videoSizes.push(s.data.byteLength);
    if (s.isKeyframe || i === 0) {
      syncSamples.push(i + 1);
    }
    if (i + 1 < videoSamples.length) {
      const dtUs = Math.max(1000, videoSamples[i + 1].timestampUs - s.timestampUs);
      videoDeltas.push(Math.max(1, Math.round((dtUs * VIDEO_TIMESCALE) / 1_000_000)));
    } else {
      const durUs = s.durationUs > 0 ? s.durationUs : Math.round(1_000_000 / Math.max(1, fps));
      videoDeltas.push(
        durUs > 0
          ? Math.max(1, Math.round((durUs * VIDEO_TIMESCALE) / 1_000_000))
          : defaultFrameTicks
      );
    }
  }

  const videoDurationTicks = videoDeltas.reduce((acc, v) => acc + v, 0);

  // Compute audio timing in audioSampleRate Hz
  const audioDeltas: number[] = [];
  const audioSizes: number[] = [];
  let esdsConfig: Uint8Array | undefined;

  for (let i = 0; i < audioSamples.length; i += 1) {
    const a = audioSamples[i];
    if (!esdsConfig && a.decoderConfig?.esds) {
      esdsConfig = a.decoderConfig.esds;
    }
    audioSizes.push(a.data.byteLength);
    if (i + 1 < audioSamples.length) {
      const dtUs = Math.max(100, audioSamples[i + 1].timestampUs - a.timestampUs);
      audioDeltas.push(Math.max(1, Math.round((dtUs * audioSampleRate) / 1_000_000)));
    } else {
      const durUs =
        a.durationUs > 0 ? a.durationUs : Math.round((1024 * 1_000_000) / audioSampleRate);
      audioDeltas.push(Math.max(1, Math.round((durUs * audioSampleRate) / 1_000_000)));
    }
  }

  const audioDurationInAudioScale = audioDeltas.reduce((acc, v) => acc + v, 0);
  const audioDurationMovieTicks = hasAudio
    ? Math.round((audioDurationInAudioScale / audioSampleRate) * VIDEO_TIMESCALE)
    : 0;
  const movieDurationTicks = Math.max(videoDurationTicks, audioDurationMovieTicks);

  // Two-pass offset calculation so `moov` sits before `mdat` (web fast-start)
  const buildMoovWithBaseOffset = (mdatPayloadOffset: number): Uint8Array => {
    let cursor = mdatPayloadOffset;
    const videoOffsets: number[] = [];
    for (const s of videoSamples) {
      videoOffsets.push(cursor);
      cursor += s.data.byteLength;
    }
    const audioOffsets: number[] = [];
    for (const a of audioSamples) {
      audioOffsets.push(cursor);
      cursor += a.data.byteLength;
    }

    const vStbl = box(
      'stbl',
      buildAvc1Stsd(width, height, avcC),
      buildStts(videoDeltas),
      buildStss(syncSamples),
      buildStscSingleChunkPerSample(),
      buildStsz(videoSizes),
      buildStco(videoOffsets)
    );
    const vMinf = box('minf', buildVmhd(), buildDinf(), vStbl);
    const vMdia = box(
      'mdia',
      buildMdhd(VIDEO_TIMESCALE, videoDurationTicks),
      buildHdlr('vide', 'SupremeAI VideoHandler'),
      vMinf
    );
    const vTrak = box('trak', buildTkhd(1, videoDurationTicks, width, height, false), vMdia);

    const traks: Uint8Array[] = [vTrak];

    if (hasAudio) {
      const aStbl = box(
        'stbl',
        buildMp4aStsd(audioSampleRate, audioChannels, esdsConfig),
        buildStts(audioDeltas),
        buildStscSingleChunkPerSample(),
        buildStsz(audioSizes),
        buildStco(audioOffsets)
      );
      const aMinf = box('minf', buildSmhd(), buildDinf(), aStbl);
      const aMdia = box(
        'mdia',
        buildMdhd(audioSampleRate, audioDurationInAudioScale),
        buildHdlr('soun', 'SupremeAI SoundHandler'),
        aMinf
      );
      const aTrak = box('trak', buildTkhd(2, audioDurationMovieTicks, 0, 0, true), aMdia);
      traks.push(aTrak);
    }

    const mvhd = buildMvhd(VIDEO_TIMESCALE, movieDurationTicks, hasAudio ? 3 : 2);
    return box('moov', mvhd, ...traks);
  };

  // Pass 1: measure exact `moov` byte length
  const dummyMoov = buildMoovWithBaseOffset(0);
  const mdatPayloadStart = ftyp.byteLength + dummyMoov.byteLength + 8; // +8 for `mdat` box header
  const finalMoov = buildMoovWithBaseOffset(mdatPayloadStart);

  const mdatPayloads: Uint8Array[] = [
    ...videoSamples.map((s) => s.data),
    ...audioSamples.map((a) => a.data),
  ];
  const mdat = box('mdat', ...mdatPayloads);

  return concatArrays([ftyp, finalMoov, mdat]);
}

export async function isWebCodecsMp4Supported(width: number, height: number): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const g = window as unknown as {
    VideoEncoder?: typeof VideoEncoder;
    VideoFrame?: typeof VideoFrame;
  };
  if (!g.VideoEncoder || !g.VideoFrame) return false;
  try {
    const codecs = ['avc1.42001f', 'avc1.42E01E', 'avc1.4d002a', 'avc1.640028'];
    for (const codec of codecs) {
      const res = await g.VideoEncoder.isConfigSupported({
        codec,
        width: width % 2 === 0 ? width : width - 1,
        height: height % 2 === 0 ? height : height - 1,
        bitrate: 6_000_000,
        framerate: 30,
      });
      if (res.supported) return true;
    }
    return false;
  } catch {
    return false;
  }
}
