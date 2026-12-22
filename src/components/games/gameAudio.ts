// Pure Web Audio procedural SFX engine for Ludo, Carrom & Chess.
// Zero external asset dependencies; silently no-ops in headless/SSR environments.

class GameAudioEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private ensureCtx(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(
    freq: number,
    duration: number,
    opts?: {
      type?: OscillatorType;
      volume?: number;
      endFreq?: number;
      delay?: number;
    }
  ): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + (opts?.delay ?? 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = opts?.type ?? 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    if (opts?.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, opts.endFreq), now + duration);
    }
    const vol = Math.min(0.35, Math.max(0.01, opts?.volume ?? 0.14));
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  click(): void {
    this.tone(520, 0.055, { type: 'sine', volume: 0.08, endFreq: 340 });
  }

  diceRoll(): void {
    for (let i = 0; i < 4; i++) {
      this.tone(240 + Math.random() * 220, 0.045, {
        type: 'square',
        volume: 0.04,
        delay: i * 0.045,
        endFreq: 160,
      });
    }
    this.tone(440, 0.08, { type: 'triangle', volume: 0.1, delay: 0.18, endFreq: 520 });
  }

  tokenStep(): void {
    this.tone(540, 0.075, { type: 'sine', volume: 0.1, endFreq: 720 });
  }

  capture(): void {
    this.tone(360, 0.12, { type: 'sawtooth', volume: 0.09, endFreq: 180 });
    this.tone(620, 0.14, { type: 'triangle', volume: 0.12, delay: 0.06, endFreq: 880 });
  }

  homeReach(): void {
    this.tone(523.25, 0.12, { type: 'triangle', volume: 0.12, delay: 0 });
    this.tone(659.25, 0.12, { type: 'triangle', volume: 0.12, delay: 0.09 });
    this.tone(783.99, 0.22, { type: 'triangle', volume: 0.14, delay: 0.18 });
  }

  woodStrike(intensity = 0.7): void {
    const k = Math.min(1, Math.max(0.15, intensity));
    this.tone(180 + k * 210, 0.085, { type: 'triangle', volume: 0.16 * k, endFreq: 85 });
    this.tone(920 + k * 340, 0.04, { type: 'sine', volume: 0.08 * k, endFreq: 420 });
  }

  coinClack(intensity = 0.5): void {
    const k = Math.min(1, Math.max(0.12, intensity));
    this.tone(1100 + k * 480, 0.045, { type: 'triangle', volume: 0.11 * k, endFreq: 680 });
  }

  pocket(): void {
    this.tone(320, 0.09, { type: 'sine', volume: 0.13, endFreq: 140 });
    this.tone(587.33, 0.15, { type: 'triangle', volume: 0.11, delay: 0.06, endFreq: 783.99 });
  }

  foul(): void {
    this.tone(210, 0.18, { type: 'sawtooth', volume: 0.09, endFreq: 130 });
    this.tone(175, 0.24, { type: 'sawtooth', volume: 0.08, delay: 0.14, endFreq: 110 });
  }

  chessMove(): void {
    this.tone(260, 0.07, { type: 'triangle', volume: 0.12, endFreq: 135 });
  }

  chessCapture(): void {
    this.tone(340, 0.06, { type: 'square', volume: 0.08, endFreq: 160 });
    this.tone(200, 0.1, { type: 'triangle', volume: 0.14, delay: 0.03, endFreq: 95 });
  }

  chessCheck(): void {
    this.tone(660, 0.12, { type: 'sine', volume: 0.12 });
    this.tone(880, 0.16, { type: 'sine', volume: 0.1, delay: 0.09 });
  }

  turnAlert(): void {
    this.tone(620, 0.07, { type: 'sine', volume: 0.06, endFreq: 740 });
  }

  victory(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => {
      this.tone(n, i === notes.length - 1 ? 0.42 : 0.14, {
        type: 'triangle',
        volume: 0.13,
        delay: i * 0.11,
      });
    });
  }
}

export const gameAudio = new GameAudioEngine();
