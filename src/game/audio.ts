// Procedural Web Audio API sound effects with mute support and headless no-op safety

export type SoundEffect =
  | "place"
  | "demolish"
  | "rotate"
  | "unlock"
  | "deliver"
  | "fault";

type AudioContextCtor = new () => AudioContext;

function resolveAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

const EFFECT_COOLDOWN_MS: Record<SoundEffect, number> = {
  place: 30,
  demolish: 40,
  rotate: 25,
  unlock: 120,
  deliver: 60,
  fault: 180,
};

export class AudioController {
  private ctx: AudioContext | null = null;
  private muted = false;
  private lastPlayedMs: Partial<Record<SoundEffect, number>> = {};

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    return this.muted;
  }

  play(effect: SoundEffect): void {
    if (this.muted) return;

    const nowMs = Date.now();
    const prevMs = this.lastPlayedMs[effect];
    if (prevMs !== undefined && nowMs - prevMs < EFFECT_COOLDOWN_MS[effect]) {
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;

    this.lastPlayedMs[effect] = nowMs;

    try {
      if (ctx.state === "suspended" && typeof ctx.resume === "function") {
        void ctx.resume().catch(() => {});
      }
      this.synthesize(ctx, effect);
    } catch {
      // Safe no-op if audio graph fails in restricted browser environments
    }
  }

  dispose(): void {
    if (this.ctx && typeof this.ctx.close === "function") {
      try {
        void this.ctx.close().catch(() => {});
      } catch {
        // Ignore close errors
      }
    }
    this.ctx = null;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      return this.ctx;
    } catch {
      return null;
    }
  }

  private synthesize(ctx: AudioContext, effect: SoundEffect): void {
    const t0 = ctx.currentTime;

    switch (effect) {
      case "place": {
        this.playTone(ctx, "triangle", 220, 110, t0, 0.075, 0.12);
        break;
      }
      case "demolish": {
        this.playTone(ctx, "sawtooth", 170, 58, t0, 0.11, 0.09);
        break;
      }
      case "rotate": {
        this.playTone(ctx, "sine", 520, 680, t0, 0.045, 0.08);
        break;
      }
      case "deliver": {
        this.playTone(ctx, "sine", 880, 1046, t0, 0.085, 0.06);
        break;
      }
      case "unlock": {
        this.playTone(ctx, "triangle", 523.25, 523.25, t0, 0.09, 0.1);
        this.playTone(ctx, "triangle", 659.25, 659.25, t0 + 0.07, 0.09, 0.1);
        this.playTone(ctx, "triangle", 783.99, 783.99, t0 + 0.14, 0.14, 0.11);
        break;
      }
      case "fault": {
        this.playTone(ctx, "square", 240, 180, t0, 0.09, 0.07);
        this.playTone(ctx, "square", 200, 145, t0 + 0.1, 0.1, 0.07);
        break;
      }
    }
  }

  private playTone(
    ctx: AudioContext,
    type: OscillatorType,
    freqStart: number,
    freqEnd: number,
    startTime: number,
    durationSec: number,
    peakGain: number
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, freqEnd),
        startTime + durationSec
      );
    }

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.01);
  }
}

const defaultController = new AudioController();

export function getAudioController(): AudioController {
  return defaultController;
}

export function playSfx(effect: SoundEffect): void {
  defaultController.play(effect);
}

export function setMuted(muted: boolean): void {
  defaultController.setMuted(muted);
}

export function isMuted(): boolean {
  return defaultController.isMuted();
}

export function toggleMute(): boolean {
  return defaultController.toggleMute();
}
