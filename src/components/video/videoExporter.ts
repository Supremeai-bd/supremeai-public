import type { CinematicAudioEngine } from './CinematicAudioEngine';
import {
  type EncodedAudioSample,
  type EncodedVideoSample,
  isWebCodecsMp4Supported,
  muxMp4,
} from './mp4Muxer';
import type { RenderFrameOptions, SupremeVideoEngine } from './SupremeVideoEngine';
import {
  getVideoDimensions,
  type VideoExportFormat,
  type VideoExportQuality,
  type VideoProjectSpec,
} from './videoScriptSchema';

// বাংলা মন্তব্য: Full HD (1080p / 720p) এবং ইউনিভার্সাল `.mp4` (WebCodecs H.264+AAC অথবা Native MediaRecorder MP4) + `.webm` ফলব্যাক ভিডিও এক্সপোর্টার।

export interface ExportVideoOptions {
  spec: VideoProjectSpec;
  engine: SupremeVideoEngine;
  canvas: HTMLCanvasElement;
  audioEngine: CinematicAudioEngine;
  renderOptions: RenderFrameOptions;
  quality: VideoExportQuality;
  preferredFormat: VideoExportFormat;
  onProgress?: (pct: number, currentSec: number) => void;
  shouldCancel?: () => boolean;
}

export interface ExportVideoOutcome {
  blob: Blob;
  extension: 'mp4' | 'webm';
  width: number;
  height: number;
  method: 'webcodecs-mp4' | 'mediarecorder-mp4' | 'mediarecorder-webm';
}

function findSupportedMp4Mime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4;codecs=h264,aac',
    'video/mp4',
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || null;
}

function findSupportedWebmMime(): string {
  if (typeof MediaRecorder === 'undefined') return 'video/webm';
  const candidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
}

function bufferSourceToUint8(src: AllowSharedBufferSource): Uint8Array {
  if (ArrayBuffer.isView(src)) {
    return new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
  }
  return new Uint8Array(src);
}

async function resolveSupportedAvcCodec(
  width: number,
  height: number,
  fps: number
): Promise<string | null> {
  const g = window as unknown as { VideoEncoder?: typeof VideoEncoder };
  if (!g.VideoEncoder) return null;
  const codecs = ['avc1.640028', 'avc1.4d002a', 'avc1.42001f', 'avc1.42E01E'];
  for (const codec of codecs) {
    try {
      const support = await g.VideoEncoder.isConfigSupported({
        codec,
        width,
        height,
        bitrate: width >= 1080 ? 8_000_000 : 5_000_000,
        framerate: fps,
      });
      if (support.supported) return codec;
    } catch {
      // try next profile
    }
  }
  return null;
}

async function encodeOfflineAudioToAac(audioBuffer: AudioBuffer | null): Promise<{
  samples: EncodedAudioSample[];
  sampleRate: number;
  channels: number;
}> {
  const g = window as unknown as {
    AudioEncoder?: typeof AudioEncoder;
    AudioData?: typeof AudioData;
  };
  if (!audioBuffer || !g.AudioEncoder || !g.AudioData) {
    return { samples: [], sampleRate: 48_000, channels: 2 };
  }

  const sampleRate = audioBuffer.sampleRate;
  const channels = Math.min(2, audioBuffer.numberOfChannels);
  try {
    const support = await g.AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels: channels,
      bitrate: 128_000,
    });
    if (!support.supported) {
      return { samples: [], sampleRate, channels };
    }
  } catch {
    return { samples: [], sampleRate, channels };
  }

  const samples: EncodedAudioSample[] = [];
  const encoder = new g.AudioEncoder({
    output: (chunk, meta) => {
      const buf = new Uint8Array(chunk.byteLength);
      chunk.copyTo(buf);
      let descBytes: Uint8Array | undefined;
      const rawDesc = meta?.decoderConfig?.description;
      if (rawDesc) {
        descBytes = bufferSourceToUint8(rawDesc);
      }
      samples.push({
        data: buf,
        timestampUs: chunk.timestamp,
        durationUs: chunk.duration || Math.round((1024 / sampleRate) * 1_000_000),
        decoderConfig: descBytes
          ? { esds: descBytes, sampleRate, numberOfChannels: channels }
          : undefined,
      });
    },
    error: () => {
      // graceful audio omit on encoder error
    },
  });

  encoder.configure({
    codec: 'mp4a.40.2',
    sampleRate,
    numberOfChannels: channels,
    bitrate: 128_000,
  });

  const totalFrames = audioBuffer.length;
  const chunkFrames = 1024;
  const chData: Float32Array[] = [];
  for (let c = 0; c < channels; c += 1) {
    chData.push(audioBuffer.getChannelData(c));
  }

  for (let offset = 0; offset < totalFrames; offset += chunkFrames) {
    const count = Math.min(chunkFrames, totalFrames - offset);
    const planar = new Float32Array(count * channels);
    for (let c = 0; c < channels; c += 1) {
      planar.set(chData[c].subarray(offset, offset + count), c * count);
    }
    const timestampUs = Math.round((offset / sampleRate) * 1_000_000);
    const audioData = new g.AudioData({
      format: 'f32-planar',
      sampleRate,
      numberOfFrames: count,
      numberOfChannels: channels,
      timestamp: timestampUs,
      data: planar,
    });
    encoder.encode(audioData);
    audioData.close();
  }

  await encoder.flush();
  encoder.close();
  return { samples, sampleRate, channels };
}

async function exportViaWebCodecsMp4(
  opts: ExportVideoOptions,
  width: number,
  height: number
): Promise<ExportVideoOutcome | null> {
  const codec = await resolveSupportedAvcCodec(width, height, opts.spec.fps);
  if (!codec) return null;

  const g = window as unknown as {
    VideoEncoder: typeof VideoEncoder;
    VideoFrame: typeof VideoFrame;
  };

  const fps = Math.max(24, Math.min(60, opts.spec.fps || 30));
  const totalFrames = Math.max(1, Math.ceil(opts.spec.totalDurationSec * fps));
  const frameDurationUs = Math.round(1_000_000 / fps);
  const videoSamples: EncodedVideoSample[] = [];
  let encoderFailed = false;

  const videoEncoder = new g.VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      let avcC: Uint8Array | undefined;
      const desc = meta?.decoderConfig?.description;
      if (desc) {
        avcC = bufferSourceToUint8(desc);
      }
      videoSamples.push({
        data,
        isKeyframe: chunk.type === 'key',
        timestampUs: chunk.timestamp,
        durationUs: chunk.duration || frameDurationUs,
        decoderConfig: avcC ? { avcC, codedWidth: width, codedHeight: height } : undefined,
      });
    },
    error: () => {
      encoderFailed = true;
    },
  });

  videoEncoder.configure({
    codec,
    width,
    height,
    bitrate: width >= 1080 ? 8_500_000 : 5_000_000,
    framerate: fps,
    avc: { format: 'avc' },
  });

  // অফলাইন অডিও রেন্ডার ও AAC এনকোডিং (০%–১২% প্রগ্রেস)
  opts.onProgress?.(3, 0);
  const offlineMix = await opts.audioEngine.renderOfflineMix(opts.spec, 48_000);
  const encodedAudio = await encodeOfflineAudioToAac(offlineMix);
  opts.onProgress?.(10, 0);

  // ডিটারমিনিস্টিক ফ্রেম-বাই-ফ্রেম রেন্ডারিং (রিয়েল-টাইম অপেক্ষা ছাড়াই ফাস্ট এক্সপোর্ট!)
  for (let frameIdx = 0; frameIdx < totalFrames; frameIdx += 1) {
    if (opts.shouldCancel?.() || encoderFailed) {
      videoEncoder.close();
      return null;
    }
    const timeSec = Math.min(opts.spec.totalDurationSec, frameIdx / fps);
    opts.engine.renderFrame(timeSec, opts.spec, {
      ...opts.renderOptions,
      audioEnergy: 0.32 + Math.sin(timeSec * 3.2) * 0.14,
    });

    const timestampUs = Math.round((frameIdx / fps) * 1_000_000);
    const vf = new g.VideoFrame(opts.canvas, {
      timestamp: timestampUs,
      duration: frameDurationUs,
    });
    videoEncoder.encode(vf, { keyFrame: frameIdx % (fps * 2) === 0 });
    vf.close();

    // এনকোডার কিউ ব্যাকপ্রেশার নিয়ন্ত্রণ ও UI রেসপনসিভ রাখা
    if (videoEncoder.encodeQueueSize > 8 || frameIdx % 6 === 0) {
      await new Promise<void>((r) => window.setTimeout(r, 0));
    }
    const pct = Math.min(96, 10 + Math.round(((frameIdx + 1) / totalFrames) * 86));
    opts.onProgress?.(pct, timeSec);
  }

  await videoEncoder.flush();
  videoEncoder.close();

  if (encoderFailed || videoSamples.length === 0) {
    return null;
  }

  const mp4Bytes = muxMp4({
    width,
    height,
    fps,
    videoSamples,
    audioSamples: encodedAudio.samples,
    audioSampleRate: encodedAudio.sampleRate,
    audioChannels: encodedAudio.channels,
  });

  opts.onProgress?.(100, opts.spec.totalDurationSec);
  return {
    blob: new Blob([mp4Bytes.buffer as ArrayBuffer], { type: 'video/mp4' }),
    extension: 'mp4',
    width,
    height,
    method: 'webcodecs-mp4',
  };
}

async function exportViaMediaRecorder(
  opts: ExportVideoOptions,
  width: number,
  height: number,
  mimeType: string,
  extension: 'mp4' | 'webm'
): Promise<ExportVideoOutcome> {
  const fps = Math.max(24, Math.min(60, opts.spec.fps || 30));
  const canvasStream = opts.canvas.captureStream(fps);
  const audioStream = opts.audioEngine.getCaptureStream();
  const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
  if (audioStream) {
    combinedTracks.push(...audioStream.getAudioTracks());
  }
  const mixedStream = new MediaStream(combinedTracks);

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(mixedStream, {
    mimeType,
    videoBitsPerSecond: width >= 1080 ? 8_500_000 : 5_500_000,
  });

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stoppedPromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType }));
    };
  });

  opts.engine.renderFrame(0, opts.spec, opts.renderOptions);
  recorder.start(250);
  opts.audioEngine.start(0, opts.spec);

  const startMs = performance.now();
  await new Promise<void>((resolve) => {
    const tick = () => {
      if (opts.shouldCancel?.()) {
        resolve();
        return;
      }
      const elapsedSec = (performance.now() - startMs) / 1000;
      const clamped = Math.min(opts.spec.totalDurationSec, elapsedSec);
      opts.engine.renderFrame(clamped, opts.spec, {
        ...opts.renderOptions,
        audioEnergy: opts.audioEngine.getEnergy(),
      });
      const pct = Math.min(99, Math.round((clamped / opts.spec.totalDurationSec) * 100));
      opts.onProgress?.(pct, clamped);

      if (elapsedSec >= opts.spec.totalDurationSec) {
        resolve();
      } else {
        window.requestAnimationFrame(tick);
      }
    };
    window.requestAnimationFrame(tick);
  });

  opts.audioEngine.stop();
  if (recorder.state !== 'inactive') {
    recorder.stop();
  }
  const blob = await stoppedPromise;
  opts.onProgress?.(100, opts.spec.totalDurationSec);

  return {
    blob,
    extension,
    width,
    height,
    method: extension === 'mp4' ? 'mediarecorder-mp4' : 'mediarecorder-webm',
  };
}

export async function exportProjectVideo(opts: ExportVideoOptions): Promise<ExportVideoOutcome> {
  const prevDims = opts.engine.getDimensions();
  const targetDims = getVideoDimensions(opts.spec.aspectRatio, opts.quality);
  // H.264 এর জন্য জোড় রেজোলিউশন নিশ্চিত করা
  const evenW = targetDims.width % 2 === 0 ? targetDims.width : targetDims.width - 1;
  const evenH = targetDims.height % 2 === 0 ? targetDims.height : targetDims.height - 1;

  opts.engine.resize(evenW, evenH);
  opts.engine.preloadMedia(opts.spec);

  try {
    if (opts.preferredFormat === 'mp4') {
      const canWebCodecs = await isWebCodecsMp4Supported(evenW, evenH);
      if (canWebCodecs) {
        const wcOutcome = await exportViaWebCodecsMp4(opts, evenW, evenH);
        if (wcOutcome) return wcOutcome;
      }

      const nativeMp4Mime = findSupportedMp4Mime();
      if (nativeMp4Mime) {
        return await exportViaMediaRecorder(opts, evenW, evenH, nativeMp4Mime, 'mp4');
      }
    }

    const webmMime = findSupportedWebmMime();
    return await exportViaMediaRecorder(opts, evenW, evenH, webmMime, 'webm');
  } finally {
    opts.engine.resize(prevDims.width, prevDims.height);
  }
}
