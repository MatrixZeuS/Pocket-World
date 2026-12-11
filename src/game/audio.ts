/**
 * Procedural Web Audio synthesizer for Tiny Metropolis.
 * Starts cleanly on the first user gesture with a soft compressor limiter.
 */
const PENTATONIC = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33];

export class CityAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windSource: AudioBufferSourceNode | null = null;
  private bedGain: GainNode | null = null;
  private bedFilter: BiquadFilterNode | null = null;
  private started = false;
  private muted: boolean;
  private volume: number;
  private lastPopScale = 0;

  constructor(muted = false, volume = 0.45) {
    this.muted = muted;
    this.volume = Math.max(0, Math.min(1, volume));
  }

  public unlockAndStart(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -16;
      limiter.knee.value = 18;
      limiter.ratio.value = 8;
      limiter.connect(ctx.destination);

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume * 0.25;
      master.connect(limiter);
      this.masterGain = master;

      // Gentle ambient city air / breeze bed scaling softly with population
      const len = ctx.sampleRate * 4;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.992 * b0 + w * 0.03;
        b1 = 0.96 * b1 + w * 0.04;
        data[i] = (b0 + b1) * 0.4;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 300;
      const bedGain = ctx.createGain();
      bedGain.gain.value = 0.12;
      src.connect(filter);
      filter.connect(bedGain);
      bedGain.connect(master);
      src.start();
      this.windSource = src;
      this.bedFilter = filter;
      this.bedGain = bedGain;

      this.started = true;
    } catch {
      // Ignore restricted audio environments
    }
  }

  public updateCityAmbience(population: number): void {
    if (!this.started || !this.ctx || !this.bedGain || !this.bedFilter) return;
    const scale = Math.min(1, population / 15000);
    if (Math.abs(scale - this.lastPopScale) < 0.03) return;
    this.lastPopScale = scale;
    const now = this.ctx.currentTime;
    this.bedGain.gain.setTargetAtTime(0.12 + scale * 0.16, now, 0.4);
    this.bedFilter.frequency.setTargetAtTime(290 + scale * 240, now, 0.4);
  }

  private playTone(
    freq: number,
    type: OscillatorType,
    peak: number,
    durationSec: number,
    endFreq?: number
  ): void {
    if (!this.started || this.muted || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durationSec);
    }
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(peak, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + durationSec + 0.03);
  }

  public playRoadPlace(cellCount: number): void {
    this.unlockAndStart();
    this.playTone(220, 'triangle', 0.14, 0.12, 160);
    if (cellCount > 2) {
      window.setTimeout(() => {
        this.playTone(392, 'sine', 0.09, 0.25);
      }, 65);
    }
  }

  public playZonePaint(gx: number, gz: number): void {
    this.unlockAndStart();
    const freq = PENTATONIC[Math.abs(gx + gz) % PENTATONIC.length];
    this.playTone(freq, 'sine', 0.11, 0.35);
  }

  public playFacilityPlace(): void {
    this.unlockAndStart();
    this.playTone(293.66, 'triangle', 0.12, 0.14, 240);
    window.setTimeout(() => {
      this.playTone(440.0, 'sine', 0.1, 0.35);
    }, 70);
  }

  public playMilestoneChime(): void {
    if (!this.started || this.muted) return;
    const notes = [392.0, 493.88, 587.33, 783.99];
    notes.forEach((n, i) => {
      window.setTimeout(() => {
        this.playTone(n, 'sine', 0.11, 0.48);
      }, i * 110);
    });
  }

  public playBuildingSpawn(): void {
    if (!this.started || this.muted) return;
    this.playTone(260, 'triangle', 0.07, 0.09, 170);
    window.setTimeout(() => {
      this.playTone(523.25, 'sine', 0.08, 0.42);
    }, 90);
  }

  public playBulldoze(): void {
    this.unlockAndStart();
    this.playTone(155, 'sawtooth', 0.08, 0.18, 72);
  }

  public playUiTick(): void {
    this.unlockAndStart();
    this.playTone(587.33, 'sine', 0.05, 0.09);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.updateMasterGain();
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    this.updateMasterGain();
  }

  private updateMasterGain(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.muted ? 0 : this.volume * 0.25;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(target, now + 0.12);
  }

  public dispose(): void {
    try {
      this.windSource?.stop();
    } catch {
      // ignore
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.started = false;
  }
}
