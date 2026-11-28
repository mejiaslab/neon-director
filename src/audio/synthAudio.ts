import type { AttackType, PhaseNumber } from '../game/types';

export type AudioMode = 'all' | 'fx_only' | 'muted';
export type MusicState = 'stopped' | 'ambient' | 'playing';

const PHASE_BPM: Record<PhaseNumber, number> = {
  1: 110,
  2: 125,
  3: 140,
};

// A-minor synthwave 16-step (two-bar 8th note) bass progression in Hz (A1, F1, G1, E1 with octave bounce)
const BASS_PATTERN_HZ: readonly number[] = [
  55.0, 55.0, 110.0, 55.0,
  43.65, 43.65, 87.31, 43.65,
  49.0, 49.0, 98.0, 49.0,
  41.2, 41.2, 82.41, 49.0,
];

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.12;

/**
 * Procedural Web Audio synthesizer and lookahead synthwave sequencer
 * for all VR and mobile Director sound effects and adaptive phase music.
 * Uses zero external audio assets.
 */
export class SynthAudioEngine {
  private ctx: AudioContext | null = null;
  private fxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private audioMode: AudioMode = 'all';
  private readonly modeListeners = new Set<(mode: AudioMode) => void>();

  private musicState: MusicState = 'stopped';
  private musicPhase: PhaseNumber = 1;
  private schedulerId: number | null = null;
  private nextStepTime = 0;
  private stepIndex = 0;
  private lastKickCtxTime = 0;
  private lastKickPerfMs = performance.now();

  public getAudioMode(): AudioMode {
    return this.audioMode;
  }

  public setAudioMode(mode: AudioMode): void {
    if (this.audioMode === mode) {
      return;
    }
    this.audioMode = mode;
    this.syncGains();
    for (const listener of this.modeListeners) {
      listener(mode);
    }
  }

  public cycleAudioMode(): AudioMode {
    const next: AudioMode =
      this.audioMode === 'all'
        ? 'fx_only'
        : this.audioMode === 'fx_only'
          ? 'muted'
          : 'all';
    this.setAudioMode(next);
    return next;
  }

  public subscribeAudioMode(listener: (mode: AudioMode) => void): () => void {
    this.modeListeners.add(listener);
    return () => {
      this.modeListeners.delete(listener);
    };
  }

  public isMuted(): boolean {
    return this.audioMode === 'muted';
  }

  public setMuted(muted: boolean): void {
    this.setAudioMode(muted ? 'muted' : 'all');
  }

  public toggleMute(): boolean {
    if (this.audioMode === 'muted') {
      this.setAudioMode('all');
      return false;
    }
    this.setAudioMode('muted');
    return true;
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().then(() => {
        if (this.musicState !== 'stopped' && this.schedulerId === null) {
          this.startScheduler();
        }
      });
    } else if (this.musicState !== 'stopped' && this.schedulerId === null) {
      this.startScheduler();
    }
  }

  public setMusicState(state: MusicState): void {
    if (this.musicState === state) {
      return;
    }
    this.musicState = state;
    this.syncGains();

    if (state === 'stopped') {
      this.stopScheduler();
      return;
    }

    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'running' && this.schedulerId === null) {
      this.startScheduler();
    }
  }

  public setMusicPhase(phase: PhaseNumber): void {
    this.musicPhase = phase;
  }

  /**
   * Returns a normalized 0..1 pulse synchronized with the kick drum beat
   * so tunnel arches and the retro sun pulse smoothly in rhythm.
   */
  public getBeatIntensity(): number {
    const bpm = this.musicState === 'ambient' ? PHASE_BPM[1] : PHASE_BPM[this.musicPhase];
    const beatPeriodSec = 60 / bpm;

    if (
      this.ctx &&
      this.ctx.state === 'running' &&
      this.musicState !== 'stopped' &&
      this.audioMode === 'all' &&
      this.lastKickCtxTime > 0
    ) {
      const elapsed = Math.max(0, this.ctx.currentTime - this.lastKickCtxTime);
      const phase = (elapsed % beatPeriodSec) / beatPeriodSec;
      return Math.pow(1 - phase, 3.0);
    }

    // Silent wall-clock fallback so visuals still breathe rhythmically when muted/locked
    const elapsedSec = Math.max(0, (performance.now() - this.lastKickPerfMs) / 1000);
    const phase = (elapsedSec % beatPeriodSec) / beatPeriodSec;
    return Math.pow(1 - phase, 3.0);
  }

  public playTelegraph(): void {
    const ctx = this.ensurePlayableFxContext();
    if (!ctx || !this.fxGain) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(760, now + 0.34);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.06, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

    osc.connect(gain);
    gain.connect(this.fxGain);
    osc.start(now);
    osc.stop(now + 0.36);
  }

  public playHit(combo: number): void {
    const ctx = this.ensurePlayableFxContext();
    if (!ctx || !this.fxGain) return;

    const now = ctx.currentTime;
    const pitchBoost = Math.min(18, combo) * 14;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(380 + pitchBoost, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.14);

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    osc.connect(gain);
    gain.connect(this.fxGain);
    osc.start(now);
    osc.stop(now + 0.16);

    this.playNoiseBurst(0.07, 1800, 'highpass', 0.12, this.fxGain, now);
  }

  public playDamage(): void {
    const ctx = this.ensurePlayableFxContext();
    if (!ctx || !this.fxGain) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(150, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.28);

    gain.gain.setValueAtTime(0.26, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

    osc.connect(gain);
    gain.connect(this.fxGain);
    osc.start(now);
    osc.stop(now + 0.31);
  }

  public playBombExplosion(): void {
    const ctx = this.ensurePlayableFxContext();
    if (!ctx || !this.fxGain) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.45);

    gain.gain.setValueAtTime(0.35, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.46);

    osc.connect(gain);
    gain.connect(this.fxGain);
    osc.start(now);
    osc.stop(now + 0.47);

    this.playNoiseBurst(0.35, 650, 'lowpass', 0.28, this.fxGain, now);
  }

  public playFeintShift(): void {
    const ctx = this.ensurePlayableFxContext();
    if (!ctx || !this.fxGain) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.18);

    lfo.frequency.setValueAtTime(38, now);
    lfoGain.gain.setValueAtTime(140, now);

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    osc.connect(gain);
    gain.connect(this.fxGain);

    lfo.start(now);
    osc.start(now);
    lfo.stop(now + 0.21);
    osc.stop(now + 0.21);
  }

  public playGoldenSpawn(): void {
    const ctx = this.ensurePlayableFxContext();
    if (!ctx || !this.fxGain) return;

    const freqs = [880, 1108.73, 1318.51];
    freqs.forEach((freq, idx) => {
      if (!this.fxGain) return;
      const start = ctx.currentTime + idx * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.12, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);

      osc.connect(gain);
      gain.connect(this.fxGain);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  }

  public playEmpBlast(): void {
    const ctx = this.ensurePlayableFxContext();
    if (!ctx || !this.fxGain) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(70, now + 0.52);

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.54);

    osc.connect(gain);
    gain.connect(this.fxGain);
    osc.start(now);
    osc.stop(now + 0.55);

    this.playNoiseBurst(0.28, 1600, 'bandpass', 0.2, this.fxGain, now);
  }

  public playHeal(): void {
    const ctx = this.ensurePlayableFxContext();
    if (!ctx || !this.fxGain) return;

    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      if (!this.fxGain) return;
      const start = ctx.currentTime + idx * 0.06;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.14, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24);

      osc.connect(gain);
      gain.connect(this.fxGain);
      osc.start(start);
      osc.stop(start + 0.25);
    });
  }

  public playCountdown(go: boolean): void {
    const ctx = this.ensurePlayableFxContext();
    if (!ctx || !this.fxGain) return;

    const now = ctx.currentTime;
    const freqs = go ? [659.25, 987.77] : [440];
    freqs.forEach((freq) => {
      if (!this.fxGain) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);

      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (go ? 0.34 : 0.14));

      osc.connect(gain);
      gain.connect(this.fxGain);
      osc.start(now);
      osc.stop(now + (go ? 0.36 : 0.16));
    });
  }

  public playDirectorFire(type: AttackType): void {
    const ctx = this.ensurePlayableFxContext();
    if (!ctx || !this.fxGain) return;

    const freqMap: Record<AttackType, number> = {
      normal: 520,
      cross: 680,
      bomb: 220,
      feint: 780,
      wall_left: 300,
      wall_right: 300,
      wall_ceiling: 260,
    };

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type.startsWith('wall') ? 'square' : 'triangle';
    osc.frequency.setValueAtTime(freqMap[type], now);
    osc.frequency.exponentialRampToValueAtTime(freqMap[type] * 1.28, now + 0.08);

    gain.gain.setValueAtTime(0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(gain);
    gain.connect(this.fxGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playEmpTap(unlocked: boolean): void {
    const ctx = this.ensurePlayableFxContext();
    if (!ctx || !this.fxGain) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = unlocked ? 'sine' : 'square';
    osc.frequency.setValueAtTime(unlocked ? 920 : 210, now);
    osc.frequency.exponentialRampToValueAtTime(unlocked ? 1320 : 140, now + 0.08);

    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(gain);
    gain.connect(this.fxGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playMatchEnd(victory: boolean): void {
    const ctx = this.ensurePlayableFxContext();
    if (!ctx || !this.fxGain) return;

    const notes = victory
      ? [523.25, 659.25, 783.99, 1046.5]
      : [392.0, 349.23, 293.66, 220.0];

    notes.forEach((freq, idx) => {
      if (!this.fxGain) return;
      const start = ctx.currentTime + idx * 0.11;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = victory ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.15, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.34);

      osc.connect(gain);
      gain.connect(this.fxGain);
      osc.start(start);
      osc.stop(start + 0.35);
    });
  }

  private startScheduler(): void {
    if (!this.ctx || this.schedulerId !== null) {
      return;
    }
    this.nextStepTime = this.ctx.currentTime + 0.04;
    this.stepIndex = 0;
    this.schedulerId = window.setInterval(this.scheduleTick, LOOKAHEAD_MS);
  }

  private stopScheduler(): void {
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
  }

  private readonly scheduleTick = (): void => {
    const ctx = this.ctx;
    if (!ctx || this.musicState === 'stopped' || ctx.state !== 'running') {
      return;
    }

    const bpm = this.musicState === 'ambient' ? PHASE_BPM[1] : PHASE_BPM[this.musicPhase];
    const eighthNoteSec = 60 / bpm / 2;

    // Catch up cleanly if browser tab was backgrounded
    if (this.nextStepTime < ctx.currentTime - 0.2) {
      this.nextStepTime = ctx.currentTime + 0.03;
    }

    while (this.nextStepTime < ctx.currentTime + SCHEDULE_AHEAD_SEC) {
      this.scheduleStep(this.stepIndex, this.nextStepTime, eighthNoteSec);
      this.nextStepTime += eighthNoteSec;
      this.stepIndex = (this.stepIndex + 1) % 16;
    }
  };

  private scheduleStep(step: number, time: number, stepDurationSec: number): void {
    if (!this.ctx || !this.musicGain || this.audioMode !== 'all') {
      return;
    }

    const isAmbient = this.musicState === 'ambient';
    const phase = isAmbient ? 1 : this.musicPhase;

    // 1. Clean 4-on-the-floor kick on quarter-note beats (even 8th steps)
    if (step % 2 === 0) {
      this.lastKickCtxTime = time;
      this.lastKickPerfMs = performance.now();
      this.triggerKick(time, isAmbient ? 0.24 : 0.36);
    }

    // 2. Driving 8th-note synthwave bassline
    const bassFreq = BASS_PATTERN_HZ[step];
    const cutoffHz = isAmbient
      ? 280
      : phase === 1
        ? 460
        : phase === 2
          ? 760
          : 1080;
    const bassVolume = isAmbient ? 0.11 : phase === 3 ? 0.19 : 0.16;
    this.triggerBassNote(time, bassFreq, stepDurationSec * 0.88, cutoffHz, bassVolume);

    // 3. Phase 2+: crisp offbeat closed hi-hat
    if (!isAmbient && phase >= 2 && step % 2 === 1) {
      this.playNoiseBurst(0.045, 7200, 'highpass', phase === 3 ? 0.08 : 0.055, this.musicGain, time);
    }

    // 4. Phase 3: punchy gated snare/clap on beats 2 and 4 (steps 2, 6, 10, 14)
    if (!isAmbient && phase === 3 && step % 4 === 2) {
      this.playNoiseBurst(0.11, 2100, 'bandpass', 0.11, this.musicGain, time);
    }
  }

  private triggerKick(time: number, volume: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);

    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.15);

    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.16);
  }

  private triggerBassNote(
    time: number,
    freq: number,
    durationSec: number,
    cutoffHz: number,
    volume: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicGain) return;

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);

    filter.type = 'lowpass';
    filter.Q.setValueAtTime(3.2, time);
    filter.frequency.setValueAtTime(cutoffHz * 1.4, time);
    filter.frequency.exponentialRampToValueAtTime(Math.max(140, cutoffHz * 0.45), time + durationSec);

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(volume, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, time + durationSec);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);

    osc.start(time);
    osc.stop(time + durationSec + 0.02);
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') {
      return null;
    }
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        return null;
      }
      const ctx = new AudioCtx();
      this.ctx = ctx;
      this.fxGain = ctx.createGain();
      this.musicGain = ctx.createGain();
      this.fxGain.connect(ctx.destination);
      this.musicGain.connect(ctx.destination);
      this.syncGains();
    }
    return this.ctx;
  }

  private syncGains(): void {
    if (!this.ctx || !this.fxGain || !this.musicGain) {
      return;
    }
    const now = this.ctx.currentTime;
    const fxLevel = this.audioMode === 'muted' ? 0 : 1;
    const musicLevel =
      this.audioMode === 'all' && this.musicState !== 'stopped'
        ? this.musicState === 'ambient'
          ? 0.34
          : 0.55
        : 0;
    this.fxGain.gain.setTargetAtTime(fxLevel, now, 0.02);
    this.musicGain.gain.setTargetAtTime(musicLevel, now, 0.04);
  }

  private ensurePlayableFxContext(): AudioContext | null {
    if (this.audioMode === 'muted') {
      return null;
    }
    const ctx = this.ensureContext();
    if (!ctx) {
      return null;
    }
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    return ctx;
  }

  private playNoiseBurst(
    durationSec: number,
    filterFreq: number,
    filterType: BiquadFilterType,
    volume: number,
    destination: AudioNode,
    startTime?: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    if (!this.noiseBuffer) {
      const sampleCount = Math.floor(ctx.sampleRate * 0.5);
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i += 1) {
        channel[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buffer;
    }

    const now = startTime ?? ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(destination);

    source.start(now);
    source.stop(now + durationSec + 0.02);
  }
}

export const synthAudio = new SynthAudioEngine();
