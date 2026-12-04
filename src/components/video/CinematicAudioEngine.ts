import type { VideoProjectSpec, VideoSceneSpec } from './videoScriptSchema';

// বাংলা মন্তব্য: Web Audio API ভিত্তিক সিনেম্যাটিক ইলেকট্রনিক মিউজিক সিন্থেসাইজার ও বাংলা নিউরাল ভয়েসওভার মিক্সার (ভিডিও এক্সপোর্টের অডিও ট্র্যাকসহ)।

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

export class CinematicAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserData: Uint8Array<ArrayBuffer> | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;

  private voiceBuffers = new Map<string, AudioBuffer>();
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

  public hasVoiceoverForSpec(spec: VideoProjectSpec): boolean {
    const speakable = spec.scenes.filter((s) => s.voiceoverBn.trim().length > 0);
    if (speakable.length === 0) return false;
    return speakable.every((s) => this.voiceBuffers.has(this.bufferKey(s)));
  }

  private bufferKey(scene: VideoSceneSpec): string {
    return `${scene.id}::${scene.voiceoverBn.trim()}`;
  }

  public async synthesizeAllVoiceovers(
    spec: VideoProjectSpec,
    onProgress?: (p: VoiceoverSynthesisProgress) => void
  ): Promise<{ readyCount: number; total: number; engine: string; errors: string[] }> {
    const ctx = this.ensureContext();
    const speakable = spec.scenes.filter((s) => s.voiceoverBn.trim().length > 0);
    let readyCount = 0;
    let engine = 'browser';
    const errors: string[] = [];

    for (let i = 0; i < speakable.length; i += 1) {
      const scene = speakable[i];
      const key = this.bufferKey(scene);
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

      const fetched = await this.fetchSceneTtsAudio(scene.voiceoverBn.trim());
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

    return { readyCount, total: speakable.length, engine, errors };
  }

  private async fetchSceneTtsAudio(
    text: string
  ): Promise<{ base64: string; engine: string } | null> {
    // 1. Primary: Gemini 3.8 Flash Lite Neural TTS (/api/tts)
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voiceName: 'Charon',
          language: 'bn-BD',
          accent: 'standard',
          pitch: 1.0,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { audioBase64?: string };
        if (data.audioBase64) {
          return { base64: data.audioBase64, engine: 'Gemini Neural TTS' };
        }
      }
    } catch {
      // Fall through to Edge Neural TTS
    }

    // 2. Fallback: Free Edge Neural Bengali TTS (/api/tts/edge)
    try {
      const res = await fetch('/api/tts/edge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voiceName: 'Charon',
          language: 'bn-BD',
          accent: 'standard',
          pitch: 1.0,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { audioBase64?: string; engine?: string };
        if (data.audioBase64) {
          return {
            base64: data.audioBase64,
            engine: data.engine === 'edge-ws' ? 'Edge Neural Bengali' : 'Bilingual Neural TTS',
          };
        }
      }
    } catch {
      // Unavailable
    }

    return null;
  }

  public start(startTimeSec: number, spec: VideoProjectSpec): void {
    this.stop();
    const ctx = this.ensureContext();
    this.isPlaying = true;
    this.playbackStartAudioTime = ctx.currentTime;
    this.playbackStartVideoSec = startTimeSec;
    this.lastScheduledStep = Math.floor(startTimeSec * 2) - 1;
    this.triggeredSceneVoices.clear();

    // Pre-mark scenes that already finished before startTimeSec
    for (const s of spec.scenes) {
      if (startTimeSec > s.startSec + 0.35) {
        this.triggeredSceneVoices.add(s.id);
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

    // 1. Trigger Bengali voiceover buffer when entering each scene
    for (const scene of spec.scenes) {
      if (
        !this.triggeredSceneVoices.has(scene.id) &&
        currentVideoSec >= scene.startSec - 0.08 &&
        currentVideoSec < scene.endSec - 0.5
      ) {
        this.triggeredSceneVoices.add(scene.id);
        const buf = this.voiceBuffers.get(this.bufferKey(scene));
        if (buf) {
          const src = ctx.createBufferSource();
          src.buffer = buf;
          src.connect(this.voiceGain);
          const delay = Math.max(0, scene.startSec - currentVideoSec);
          const startAt = ctx.currentTime + delay;
          src.start(startAt);
          this.activeSources.push(src);

          // Gentle ducking on electronic bed while Bengali voiceover plays
          const duckEnd = startAt + Math.min(buf.duration, scene.endSec - scene.startSec);
          this.musicGain.gain.setTargetAtTime(0.32, startAt, 0.15);
          this.musicGain.gain.setTargetAtTime(0.55, duckEnd, 0.35);
        }
      }
    }

    // 2. Schedule procedural electronic soundtrack in 0.5s eighth-note beats (lookahead 0.35s)
    const lookaheadStep = Math.floor((currentVideoSec + 0.35) * 2);
    while (this.lastScheduledStep < lookaheadStep) {
      this.lastScheduledStep += 1;
      const step = this.lastScheduledStep;
      const beatVideoSec = step * 0.5;
      if (beatVideoSec < 0 || beatVideoSec >= spec.totalDurationSec) continue;
      const when =
        this.playbackStartAudioTime + (beatVideoSec - this.playbackStartVideoSec);
      if (when < ctx.currentTime - 0.05) continue;
      this.scheduleElectronicBeat(ctx, step, beatVideoSec, when, spec);
    }
  }

  private scheduleElectronicBeat(
    ctx: AudioContext,
    step: number,
    videoSec: number,
    when: number,
    spec: VideoProjectSpec
  ): void {
    if (!this.musicGain) return;
    const total = Math.max(10, spec.totalDurationSec);
    const ratio = videoSec / total;

    // Chord progression in C minor / Eb major cinematic uplift: Cm -> Ab -> Eb -> Bb
    const bar = Math.floor(step / 8) % 4;
    const bassFreqs = [65.41, 51.91, 77.78, 58.27]; // C2, Ab1, Eb2, Bb1
    const chordSets = [
      [130.81, 155.56, 196.0, 261.63], // Cm
      [103.83, 130.81, 155.56, 207.65], // Ab
      [155.56, 196.0, 233.08, 311.13], // Eb
      [116.54, 146.83, 174.61, 233.08], // Bb
    ];
    const bassHz = bassFreqs[bar];
    const chord = chordSets[bar];

    // Deep atmospheric pad every bar (every 8 steps = 4s)
    if (step % 8 === 0) {
      const padFreqs = ratio > 0.76 ? [chord[0], chord[1], chord[2], chord[3]] : [chord[0], chord[2]];
      for (const freq of padFreqs) {
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        osc.type = ratio > 0.72 ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(freq, when);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(ratio > 0.75 ? 1400 : 520 + ratio * 700, when);
        filter.Q.value = 1.2;

        const peak = (ratio > 0.75 ? 0.085 : 0.065) / padFreqs.length;
        gain.gain.setValueAtTime(0.0001, when);
        gain.gain.linearRampToValueAtTime(peak, when + 0.8);
        gain.gain.exponentialRampToValueAtTime(0.0001, when + 4.1);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.musicGain);
        osc.start(when);
        osc.stop(when + 4.2);
        this.activeSources.push(osc);
      }
    }

    // Subtle sub-bass pulse from Scene 2 onward
    if (ratio >= 0.1 && step % 2 === 0 && ratio < 0.94) {
      const sub = ctx.createOscillator();
      const gain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(bassHz, when);
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(ratio > 0.25 ? 0.18 : 0.1, when + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.85);
      sub.connect(gain);
      gain.connect(this.musicGain);
      sub.start(when);
      sub.stop(when + 0.9);
      this.activeSources.push(sub);
    }

    // Shimmering crystalline arpeggio (Scenes 2–4)
    if (ratio >= 0.11 && ratio <= 0.88) {
      const note = chord[step % chord.length] * (step % 4 === 3 ? 2 : 1);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note * 2, when);
      const amp = ratio >= 0.25 && ratio <= 0.76 ? 0.055 : 0.032;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.linearRampToValueAtTime(amp, when + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.42);
      osc.connect(gain);
      gain.connect(this.musicGain);
      osc.start(when);
      osc.stop(when + 0.46);
      this.activeSources.push(osc);
    }

    // Futuristic soft electronic percussion pulse (Scenes 3–4)
    if (ratio >= 0.25 && ratio <= 0.78 && step % 2 === 0) {
      const kick = ctx.createOscillator();
      const gain = ctx.createGain();
      kick.type = 'sine';
      kick.frequency.setValueAtTime(115, when);
      kick.frequency.exponentialRampToValueAtTime(38, when + 0.12);
      gain.gain.setValueAtTime(0.16, when);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.22);
      kick.connect(gain);
      gain.connect(this.musicGain);
      kick.start(when);
      kick.stop(when + 0.24);
      this.activeSources.push(kick);
    }

    // Scene transition futuristic glass chime + Finale cinematic impact boom
    for (const scene of spec.scenes) {
      if (Math.abs(videoSec - scene.startSec) < 0.26) {
        const isFinale = scene.visualMode === 'global-finale';
        const chime = ctx.createOscillator();
        const cGain = ctx.createGain();
        chime.type = 'triangle';
        chime.frequency.setValueAtTime(isFinale ? 523.25 : 880, when);
        chime.frequency.exponentialRampToValueAtTime(isFinale ? 783.99 : 1318.5, when + 0.35);
        cGain.gain.setValueAtTime(0.0001, when);
        cGain.gain.linearRampToValueAtTime(isFinale ? 0.14 : 0.07, when + 0.04);
        cGain.gain.exponentialRampToValueAtTime(0.0001, when + (isFinale ? 2.2 : 0.9));
        chime.connect(cGain);
        cGain.connect(this.musicGain);
        chime.start(when);
        chime.stop(when + (isFinale ? 2.3 : 0.95));
        this.activeSources.push(chime);

        if (isFinale) {
          // Memorable deep cinematic finale boom
          const boom = ctx.createOscillator();
          const bGain = ctx.createGain();
          boom.type = 'sine';
          boom.frequency.setValueAtTime(92, when);
          boom.frequency.exponentialRampToValueAtTime(28, when + 1.4);
          bGain.gain.setValueAtTime(0.32, when);
          bGain.gain.exponentialRampToValueAtTime(0.0001, when + 2.4);
          boom.connect(bGain);
          bGain.connect(this.musicGain);
          boom.start(when);
          boom.stop(when + 2.5);
          this.activeSources.push(boom);
        }
      }
    }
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
  }
}
