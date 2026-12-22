import type { TravelMode } from '../core/types';

/**
 * Pure Web Audio API procedural sound synthesizer (zero external audio files).
 * Initializes lazily on first user gesture and safely handles muted / suspended contexts.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private initialized = false;

  // Ambient ocean waves
  private waveGain: GainNode | null = null;
  private waveFilter: BiquadFilterNode | null = null;

  // Engine synth
  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.42;
      this.masterGain.connect(this.ctx.destination);

      this.setupOceanWaves();
      this.setupEngineSynth();
      this.initialized = true;
    } catch {
      // Ignore Web Audio failures in headless environments
    }
  }

  private setupOceanWaves(): void {
    if (!this.ctx || !this.masterGain) return;
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 3;
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    // Soft pink-ish noise
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.08) * 0.65;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    this.waveFilter = this.ctx.createBiquadFilter();
    this.waveFilter.type = 'lowpass';
    this.waveFilter.frequency.value = 380;

    this.waveGain = this.ctx.createGain();
    this.waveGain.gain.value = 0.0;

    src.connect(this.waveFilter);
    this.waveFilter.connect(this.waveGain);
    this.waveGain.connect(this.masterGain);
    src.start();
  }

  private setupEngineSynth(): void {
    if (!this.ctx || !this.masterGain) return;

    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 55;

    this.engineSubOsc = this.ctx.createOscillator();
    this.engineSubOsc.type = 'triangle';
    this.engineSubOsc.frequency.value = 28;

    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 220;
    this.engineFilter.Q.value = 1.6;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0;

    this.engineOsc.connect(this.engineFilter);
    this.engineSubOsc.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterGain);

    this.engineOsc.start();
    this.engineSubOsc.start();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
  }

  public toggleMute(): boolean {
    this.unlock();
    this.setMuted(!this.muted);
    return this.muted;
  }

  public update(elapsed: number, mode: TravelMode, speed: number, playerX: number, playerZ: number): void {
    if (!this.ctx || !this.initialized || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const absSpeed = Math.abs(speed);

    // East Sea surf near My Khe Beach (x > 1600m) or over water
    if (this.waveGain && this.waveFilter) {
      const beachProximity = Math.max(0, Math.min(1, 1 - Math.abs(playerX - 2250) / 1400));
      const riverProximity = Math.max(0, Math.min(1, 1 - Math.abs(playerX) / 650)) * (playerZ > -3800 && playerZ < 2400 ? 0.35 : 0);
      const waveLfo = 0.72 + Math.sin(elapsed * 0.55) * 0.28;
      const targetVol = Math.max(beachProximity * 0.22, riverProximity * 0.14) * waveLfo;
      this.waveGain.gain.setTargetAtTime(targetVol, now, 0.25);
      this.waveFilter.frequency.setTargetAtTime(280 + waveLfo * 340, now, 0.25);
    }

    // Engine hum modulated by vehicle mode & speed
    if (this.engineOsc && this.engineSubOsc && this.engineFilter && this.engineGain) {
      if (mode === 'walk') {
        this.engineGain.gain.setTargetAtTime(0, now, 0.12);
      } else if (mode === 'motorbike') {
        const freq = 58 + absSpeed * 4.6;
        this.engineOsc.type = 'sawtooth';
        this.engineOsc.frequency.setTargetAtTime(freq, now, 0.08);
        this.engineSubOsc.frequency.setTargetAtTime(freq * 0.5, now, 0.08);
        this.engineFilter.frequency.setTargetAtTime(260 + absSpeed * 26, now, 0.08);
        this.engineGain.gain.setTargetAtTime(0.032 + Math.min(0.075, absSpeed * 0.003), now, 0.08);
      } else if (mode === 'car') {
        const freq = 44 + absSpeed * 2.5;
        this.engineOsc.type = 'triangle';
        this.engineOsc.frequency.setTargetAtTime(freq, now, 0.08);
        this.engineSubOsc.frequency.setTargetAtTime(freq * 0.5, now, 0.08);
        this.engineFilter.frequency.setTargetAtTime(190 + absSpeed * 14, now, 0.08);
        this.engineGain.gain.setTargetAtTime(0.042 + Math.min(0.068, absSpeed * 0.002), now, 0.08);
      } else if (mode === 'boat') {
        const freq = 36 + absSpeed * 2.2;
        this.engineOsc.type = 'sawtooth';
        this.engineOsc.frequency.setTargetAtTime(freq, now, 0.12);
        this.engineSubOsc.frequency.setTargetAtTime(freq * 0.5, now, 0.12);
        this.engineFilter.frequency.setTargetAtTime(150 + absSpeed * 18, now, 0.12);
        this.engineGain.gain.setTargetAtTime(0.03 + Math.min(0.06, absSpeed * 0.0025), now, 0.12);
      } else if (mode === 'plane') {
        const freq = 72 + absSpeed * 1.45;
        this.engineOsc.type = 'sawtooth';
        this.engineOsc.frequency.setTargetAtTime(freq, now, 0.1);
        this.engineSubOsc.frequency.setTargetAtTime(freq * 0.5, now, 0.1);
        this.engineFilter.frequency.setTargetAtTime(280 + absSpeed * 10, now, 0.1);
        this.engineGain.gain.setTargetAtTime(0.048 + Math.min(0.075, absSpeed * 0.0014), now, 0.1);
      }
    }
  }

  public playModeSwitch(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.09);
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  public playCheckpoint(comboIndex = 0): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const base = 523.25 * Math.pow(1.06, Math.min(comboIndex, 8)); // C5 climbing
    [1, 1.25].forEach((mult, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.065;
      osc.frequency.setValueAtTime(base * mult, t);
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }

  public playVictoryFanfare(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.11;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.2, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.65);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.68);
    });
  }

  public playDragonRoar(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const dur = 2.6;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(180, now);
    filter.frequency.exponentialRampToValueAtTime(720, now + 0.55);
    filter.frequency.exponentialRampToValueAtTime(220, now + dur);
    filter.Q.value = 1.4;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.45, now + 0.35);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    noise.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    noise.start(now);
    noise.stop(now + dur);
  }
}
