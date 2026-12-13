import {
  resolveVoicePreset,
  type VideoMusicMood,
  type VideoProjectSpec,
  type VideoSceneSpec,
  VOICE_PRESET_CATALOG,
} from './videoScriptSchema';

// বাংলা মন্তব্য: Web Audio API ভিত্তিক মাল্টি-মুড মিউজিক সিন্থেসাইজার, কাস্টম অডিও ট্র্যাক ও বাংলা নিউরাল ভয়েসওভার মিক্সার (অটো-ফিট ডিউরেশন ও অফলাইন MP4 অডিও রেন্ডারিংসহ)।

export interface VoiceoverSynthesisProgress {
  completed: number;
  total: number;
  currentSceneTitle: string;
  engine?: string;
}

function decodeBase64ToArrayBuffer(base64: string): ArrayBuffer {
  const binaryString = window.atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

function decodeDataUrlToArrayBuffer(dataUrl: string): ArrayBuffer | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return null;
  const meta = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  if (!/;base64/i.test(meta)) return null;
  try {
    return decodeBase64ToArrayBuffer(body);
  } catch {
    return null;
  }
}

export class CinematicAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserData: Uint8Array<ArrayBuffer> | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;

  private voiceBuffers = new Map<string, AudioBuffer>();
  private customAudioCache = new Map<string, AudioBuffer>();
  private activeNodes: AudioNode[] = [];
  private activeSources: Array<{ stop: () => void }> = [];
  private schedulerTimer: number | null = null;
  private lastScheduledStep = -1;
  private triggeredSceneVoices = new Set<string>();
  private isMuted = false;
  private isPlaying = false;
  private playbackStartAudioTime = 0;
  private playbackStartVideoSec = 0;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.isMuted ? 0 : 0.85;

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.55;

      this.voiceGain = this.ctx.createGain();
      this.voiceGain.gain.value = 1.05;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyserData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

      this.streamDest = this.ctx.createMediaStreamDestination();

      this.musicGain.connect(this.masterGain);
      this.voiceGain.connect(this.masterGain);
      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.masterGain.connect(this.streamDest);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public getCaptureStream(): MediaStream | null {
    this.ensureContext();
    return this.streamDest?.stream || null;
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.04);
    }
  }

  private bufferKey(scene: VideoSceneSpec, spec: VideoProjectSpec): string {
    const presetId = resolveVoicePreset(spec.voicePreset);
    return `${presetId}::${scene.id}::${scene.voiceoverBn.trim()}`;
  }

  public hasVoiceoverForSpec(spec: VideoProjectSpec): boolean {
    const speakable = spec.scenes.filter((s) => s.voiceoverBn.trim().length > 0);
    if (speakable.length === 0) return false;
    return speakable.every((s) => this.voiceBuffers.has(this.bufferKey(s, spec)));
  }

  /**
   * বাংলা মন্তব্য: সিনথেসাইজড ভয়েসওভার বাফার থেকে প্রতিটি সিনের আসল অডিও ডিউরেশন (সেকেন্ডে) ফেরত দেয়,
   * যাতে Auto-Fit ফিচার সিনের দৈর্ঘ্য স্বয়ংক্রিয়ভাবে ভয়েসের সাথে মিলিয়ে দিতে পারে।
   */
  public getSceneVoiceDurations(spec: VideoProjectSpec): Record<string, number> {
    const out: Record<string, number> = {};
    for (const scene of spec.scenes) {
      const buf = this.voiceBuffers.get(this.bufferKey(scene, spec));
      if (buf && buf.duration > 0) {
        out[scene.id] = buf.duration;
      }
    }
    return out;
  }

  public async preloadCustomAudio(dataUrl?: string): Promise<AudioBuffer | null> {
    if (!dataUrl) return null;
    const cached = this.customAudioCache.get(dataUrl);
    if (cached) return cached;
    const raw = decodeDataUrlToArrayBuffer(dataUrl);
    if (!raw) return null;
    try {
      const ctx = this.ensureContext();
      const decoded = await ctx.decodeAudioData(raw);
      this.customAudioCache.set(dataUrl, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  public async synthesizeAllVoiceovers(
    spec: VideoProjectSpec,
    onProgress?: (p: VoiceoverSynthesisProgress) => void
  ): Promise<{
    readyCount: number;
    total: number;
    engine: string;
    errors: string[];
    durationsBySceneId: Record<string, number>;
  }> {
    const ctx = this.ensureContext();
    const speakable = spec.scenes.filter((s) => s.voiceoverBn.trim().length > 0);
    const presetMeta = VOICE_PRESET_CATALOG[resolveVoicePreset(spec.voicePreset)];
    let readyCount = 0;
    let engine = 'browser';
    const errors: string[] = [];

    if (spec.customAudioDataUrl) {
      await this.preloadCustomAudio(spec.customAudioDataUrl);
    }

    for (let i = 0; i < speakable.length; i += 1) {
      const scene = speakable[i];
      const key = this.bufferKey(scene, spec);
      onProgress?.({
        completed: i,
        total: speakable.length,
        currentSceneTitle: scene.title,
        engine,
      });

      if (this.voiceBuffers.has(key)) {
        readyCount += 1;
        continue;
      }

      const fetched = await this.fetchSceneTtsAudio(scene.voiceoverBn.trim(), presetMeta.id);
      if (fetched) {
        try {
          const audioBuf = await ctx.decodeAudioData(decodeBase64ToArrayBuffer(fetched.base64));
          this.voiceBuffers.set(key, audioBuf);
          readyCount += 1;
          engine = fetched.engine;
        } catch (err) {
          errors.push(
            `${scene.title}: ${err instanceof Error ? err.message : 'Audio decode failed'}`
          );
        }
      } else {
        errors.push(`${scene.title}: Neural TTS endpoint unavailable`);
      }
    }

    onProgress?.({
      completed: speakable.length,
      total: speakable.length,
      currentSceneTitle: 'Complete',
      engine,
    });

    return {
      readyCount,
      total: speakable.length,
      engine,
      errors,
      durationsBySceneId: this.getSceneVoiceDurations(spec),
    };
  }

  private async fetchSceneTtsAudio(
    text: string,
    presetId: keyof typeof VOICE_PRESET_CATALOG
  ): Promise<{ base64: string; engine: string } | null> {
    const meta = VOICE_PRESET_CATALOG[presetId];
    // নির্দিষ্ট বাংলা নারী/পুরুষ কণ্ঠের জন্য Edge Neural Bengali প্রাইমারি হিসেবে নিখুঁত ম্যাচ দেয়, এবং ব্যর্থ হলে ক্লাউড `/api/tts` ফলব্যাক কাজ করে।
    const edgeFirst = await this.postTts('/api/tts/edge', text, meta);
    if (edgeFirst?.audioBase64) {
      return {
        base64: edgeFirst.audioBase64,
        engine: edgeFirst.engine === 'edge-ws' ? `Edge Neural (${meta.voiceName})` : 'Neural TTS',
      };
    }
    const cloudFallback = await this.postTts('/api/tts', text, meta);
    if (cloudFallback?.audioBase64) {
      return { base64: cloudFallback.audioBase64, engine: 'Gemini Neural TTS' };
    }
    return null;
  }

  private async postTts(
    endpoint: '/api/tts' | '/api/tts/edge',
    text: string,
    meta: (typeof VOICE_PRESET_CATALOG)[keyof typeof VOICE_PRESET_CATALOG]
  ): Promise<{ audioBase64?: string; engine?: string } | null> {
    try {
      const geminiVoice = meta.gender === 'female' ? 'Aoede' : 'Charon';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voice: endpoint === '/api/tts/edge' ? meta.voiceName : geminiVoice,
          voiceName: endpoint === '/api/tts/edge' ? meta.voiceName : geminiVoice,
          language: meta.language,
          accent: meta.accent,
          pitch: meta.pitch,
        }),
      });
      if (!res.ok) return null;
      return (await res.json()) as { audioBase64?: string; engine?: string };
    } catch {
      return null;
    }
  }

  public start(startTimeSec: number, spec: VideoProjectSpec): void {
    this.stop();
    const ctx = this.ensureContext();
    this.isPlaying = true;
    this.playbackStartAudioTime = ctx.currentTime;
    this.playbackStartVideoSec = startTimeSec;
    this.lastScheduledStep = Math.floor(startTimeSec * 2) - 1;
    this.triggeredSceneVoices.clear();

    for (const s of spec.scenes) {
      if (startTimeSec > s.startSec + 0.35) {
        this.triggeredSceneVoices.add(s.id);
      }
    }

    // কাস্টম ব্যাকগ্রাউন্ড অডিও আপলোড করা থাকলে সেটি লুপ/প্লে করা হয়
    if (spec.customAudioDataUrl && this.musicGain) {
      const customBuf = this.customAudioCache.get(spec.customAudioDataUrl);
      if (customBuf) {
        const bgSrc = ctx.createBufferSource();
        bgSrc.buffer = customBuf;
        bgSrc.loop = true;
        bgSrc.connect(this.musicGain);
        const offset = startTimeSec % Math.max(0.5, customBuf.duration);
        bgSrc.start(ctx.currentTime, offset);
        this.activeSources.push(bgSrc);
      } else {
        void this.preloadCustomAudio(spec.customAudioDataUrl);
      }
    }

    this.scheduleLoop(spec);
    this.schedulerTimer = window.setInterval(() => {
      if (this.isPlaying) this.scheduleLoop(spec);
    }, 120);
  }

  private scheduleLoop(spec: VideoProjectSpec): void {
    if (!this.ctx || !this.musicGain || !this.voiceGain) return;
    const ctx = this.ctx;
    const currentVideoSec =
      this.playbackStartVideoSec + (ctx.currentTime - this.playbackStartAudioTime);

    if (currentVideoSec >= spec.totalDurationSec) return;

    const playbackRate =
      typeof spec.voiceSpeed === 'number' && spec.voiceSpeed > 0 ? spec.voiceSpeed : 1.0;

    // ১. সিন পরিবর্তনের সাথে সাথে বাংলা ভয়েসওভার প্লে + মিউজিক ডাকিং
    for (const scene of spec.scenes) {
      if (
        !this.triggeredSceneVoices.has(scene.id) &&
        currentVideoSec >= scene.startSec - 0.08 &&
        currentVideoSec < scene.endSec - 0.5
      ) {
        this.triggeredSceneVoices.add(scene.id);
        const buf = this.voiceBuffers.get(this.bufferKey(scene, spec));
        if (buf) {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.playbackRate.value = playbackRate;
          src.connect(this.voiceGain);
          const delay = Math.max(0, scene.startSec - currentVideoSec);
          const startAt = ctx.currentTime + delay;
          src.start(startAt);
          this.activeSources.push(src);

          const effectiveDur = buf.duration / playbackRate;
          const duckEnd = startAt + Math.min(effectiveDur, scene.endSec - scene.startSec);
          this.musicGain.gain.setTargetAtTime(0.26, startAt, 0.14);
          this.musicGain.gain.setTargetAtTime(0.55, duckEnd, 0.35);
        }
      }
    }

    // ২. কাস্টম অডিও না থাকলে এবং মিউজিক মুড 'none' না হলে প্রসিডিউরাল সাউন্ডট্র্যাক শিডিউল
    const mood: VideoMusicMood = spec.musicMood || 'cinematic';
    const hasCustomBg = Boolean(
      spec.customAudioDataUrl && this.customAudioCache.has(spec.customAudioDataUrl)
    );
    if (mood === 'none' || hasCustomBg) return;

    const lookaheadStep = Math.floor((currentVideoSec + 0.35) * 2);
    while (this.lastScheduledStep < lookaheadStep) {
      this.lastScheduledStep += 1;
      const step = this.lastScheduledStep;
      const beatVideoSec = step * 0.5;
      if (beatVideoSec < 0 || beatVideoSec >= spec.totalDurationSec) continue;
      const when = this.playbackStartAudioTime + (beatVideoSec - this.playbackStartVideoSec);
      if (when < ctx.currentTime - 0.05) continue;
      this.scheduleProceduralBeat(ctx, this.musicGain, step, beatVideoSec, when, spec, mood, true);
    }
  }

  private scheduleProceduralBeat(
    ctx: BaseAudioContext,
    destination: AudioNode,
    step: number,
    videoSec: number,
    when: number,
    spec: VideoProjectSpec,
    mood: VideoMusicMood,
    trackActive: boolean
  ): void {
    if (mood === 'none') return;
    const total = Math.max(8, spec.totalDurationSec);
    const ratio = videoSec / total;
    const bar = Math.floor(step / 8) % 4;

    const registerSource = (s: { stop: () => void }) => {
      if (trackActive) this.activeSources.push(s);
    };

    // মুড অনুযায়ী হারমনি ও রিদম প্রোফাইল
    const bassFreqs =
      mood === 'corporate' || mood === 'upbeat'
        ? [65.41, 98.0, 110.0, 87.31] // C - G - Am - F (uplifting major)
        : mood === 'calm'
          ? [73.42, 65.41, 58.27, 65.41] // Dm9 / Cmaj7 ambient
          : [65.41, 51.91, 77.78, 58.27]; // Cm - Ab - Eb - Bb cinematic

    const chordSets =
      mood === 'corporate' || mood === 'upbeat'
        ? [
            [130.81, 164.81, 196.0, 261.63],
            [196.0, 246.94, 293.66, 392.0],
            [220.0, 261.63, 329.63, 440.0],
            [174.61, 220.0, 261.63, 349.23],
          ]
        : mood === 'calm'
          ? [
              [146.83, 174.61, 220.0, 261.63],
              [130.81, 164.81, 196.0, 246.94],
              [116.54, 146.83, 174.61, 220.0],
              [130.81, 164.81, 196.0, 246.94],
            ]
          : [
              [130.81, 155.56, 196.0, 261.63],
              [103.83, 130.81, 155.56, 207.65],
              [155.56, 196.0, 233.08, 311.13],
              [116.54, 146.83, 174.61, 233.08],
            ];

    const bassHz = bassFreqs[bar];
    const chord = chordSets[bar];

    // Atmospheric Pad
    if (step % 8 === 0) {
      const padFreqs =
        ratio > 0.72 || mood === 'calm'
          ? [chord[0], chord[1], chord[2], chord[3]]
          : [chord[0], chord[2]];
      for (const freq of padFreqs) {
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        osc.type = mood === 'calm' ? 'sine' : ratio > 0.72 ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(freq, when);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(
          mood === 'calm' ? 480 : ratio > 0.75 ? 1350 : 580 + ratio * 650,
          when
        );
        filter.Q.value = 1.1;

        const peak = (mood === 'calm' ? 0.08 : ratio > 0.75 ? 0.085 : 0.065) / padFreqs.length;
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.linearRampToValueAtTime(peak, when + 0.8);
        gain.gain.exponentialRampToValueAtTime(0.0001, when + 4.1);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(destination);
        osc.start(when);
        osc.stop(when + 4.2);
        registerSource(osc);
      }
    }

    // Bass pulse
    const bassEvery = mood === 'upbeat' ? 1 : 2;
    if ((mood === 'upbeat' || ratio >= 0.08) && step % bassEvery === 0 && ratio < 0.96) {
      const sub = ctx.createOscillator();
      const gain = ctx.createGain();
      sub.type = mood === 'upbeat' ? 'triangle' : 'sine';
      sub.frequency.setValueAtTime(bassHz, when);
      const amp = mood === 'calm' ? 0.08 : mood === 'upbeat' ? 0.16 : 0.15;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(amp, when + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + (mood === 'upbeat' ? 0.42 : 0.82));
      sub.connect(gain);
      gain.connect(destination);
      sub.start(when);
      sub.stop(when + (mood === 'upbeat' ? 0.45 : 0.88));
      registerSource(sub);
    }

    // Arpeggio / Pluck
    if (mood !== 'calm' || step % 2 === 0) {
      const note = chord[step % chord.length] * (step % 4 === 3 ? 2 : 1);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = mood === 'corporate' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(note * (mood === 'calm' ? 1 : 2), when);
      const amp = mood === 'calm' ? 0.025 : mood === 'upbeat' ? 0.065 : 0.048;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(amp, when + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.4);
      osc.connect(gain);
      gain.connect(destination);
      osc.start(when);
      osc.stop(when + 0.44);
      registerSource(osc);
    }

    // Soft Kick Percussion (Upbeat, Corporate, or Mid-Cinematic)
    const enableKick =
      mood === 'upbeat' ||
      (mood === 'corporate' && step % 2 === 0) ||
      (mood === 'cinematic' && ratio >= 0.22 && ratio <= 0.82 && step % 2 === 0);
    if (enableKick && step % (mood === 'upbeat' ? 1 : 2) === 0) {
      const kick = ctx.createOscillator();
      const gain = ctx.createGain();
      kick.type = 'sine';
      kick.frequency.setValueAtTime(mood === 'upbeat' ? 130 : 112, when);
      kick.frequency.exponentialRampToValueAtTime(38, when + 0.11);
      gain.gain.setValueAtTime(mood === 'upbeat' ? 0.18 : 0.14, when);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.21);
      kick.connect(gain);
      gain.connect(destination);
      kick.start(when);
      kick.stop(when + 0.23);
      registerSource(kick);
    }

    // Scene transition chime
    for (const scene of spec.scenes) {
      if (Math.abs(videoSec - scene.startSec) < 0.25) {
        const isFinale = scene.visualMode === 'global-finale';
        const chime = ctx.createOscillator();
        const cGain = ctx.createGain();
        chime.type = 'triangle';
        chime.frequency.setValueAtTime(isFinale ? 523.25 : 880, when);
        chime.frequency.exponentialRampToValueAtTime(isFinale ? 783.99 : 1318.5, when + 0.35);
        cGain.gain.setValueAtTime(0.0001, when);
        cGain.gain.linearRampToValueAtTime(isFinale ? 0.12 : 0.06, when + 0.04);
        cGain.gain.exponentialRampToValueAtTime(0.0001, when + (isFinale ? 2.0 : 0.85));
        chime.connect(cGain);
        cGain.connect(destination);
        chime.start(when);
        chime.stop(when + (isFinale ? 2.1 : 0.9));
        registerSource(chime);
      }
    }
  }

  /**
   * বাংলা মন্তব্য: WebCodecs `.mp4` ফাস্ট-রেন্ডারিংয়ের জন্য পুরো প্রজেক্টের অডিও (ভয়েসওভার + ব্যাকগ্রাউন্ড মিউজিক + ডাকিং)
   * `OfflineAudioContext`-এ রিয়েল-টাইমের চেয়ে অনেক দ্রুত রেন্ডার করে `AudioBuffer` ফেরত দেয়।
   */
  public async renderOfflineMix(
    spec: VideoProjectSpec,
    sampleRate = 48_000
  ): Promise<AudioBuffer | null> {
    if (typeof OfflineAudioContext === 'undefined') return null;
    const totalFrames = Math.max(sampleRate, Math.ceil(spec.totalDurationSec * sampleRate));
    const offline = new OfflineAudioContext(2, totalFrames, sampleRate);

    const master = offline.createGain();
    master.gain.value = 0.88;
    master.connect(offline.destination);

    const musicBus = offline.createGain();
    musicBus.gain.setValueAtTime(0.55, 0);
    musicBus.connect(master);

    const voiceBus = offline.createGain();
    voiceBus.gain.setValueAtTime(1.05, 0);
    voiceBus.connect(master);

    const playbackRate =
      typeof spec.voiceSpeed === 'number' && spec.voiceSpeed > 0 ? spec.voiceSpeed : 1.0;

    for (const scene of spec.scenes) {
      const buf = this.voiceBuffers.get(this.bufferKey(scene, spec));
      if (!buf) continue;
      const src = offline.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = playbackRate;
      src.connect(voiceBus);
      src.start(scene.startSec);

      const effectiveDur = Math.min(buf.duration / playbackRate, scene.endSec - scene.startSec);
      musicBus.gain.setTargetAtTime(0.26, scene.startSec, 0.12);
      musicBus.gain.setTargetAtTime(0.55, scene.startSec + effectiveDur, 0.3);
    }

    const mood: VideoMusicMood = spec.musicMood || 'cinematic';
    const customBuf = spec.customAudioDataUrl
      ? await this.preloadCustomAudio(spec.customAudioDataUrl)
      : null;

    if (customBuf) {
      const bg = offline.createBufferSource();
      bg.buffer = customBuf;
      bg.loop = true;
      bg.connect(musicBus);
      bg.start(0);
      bg.stop(spec.totalDurationSec);
    } else if (mood !== 'none') {
      const totalSteps = Math.ceil(spec.totalDurationSec * 2);
      for (let step = 0; step < totalSteps; step += 1) {
        const beatSec = step * 0.5;
        this.scheduleProceduralBeat(offline, musicBus, step, beatSec, beatSec, spec, mood, false);
      }
    }

    return offline.startRendering();
  }

  public getEnergy(): number {
    if (!this.analyser || !this.analyserData || !this.isPlaying) return 0.18;
    this.analyser.getByteFrequencyData(this.analyserData);
    let sum = 0;
    const len = Math.min(24, this.analyserData.length);
    for (let i = 0; i < len; i += 1) {
      sum += this.analyserData[i];
    }
    return Math.min(1, sum / (len * 180));
  }

  public stop(): void {
    this.isPlaying = false;
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    this.activeSources = [];
    for (const node of this.activeNodes) {
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeNodes = [];
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(0.55, this.ctx.currentTime, 0.05);
    }
  }

  public dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
    this.voiceBuffers.clear();
    this.customAudioCache.clear();
  }
}
