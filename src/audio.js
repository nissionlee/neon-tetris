/**
 * Tiny WebAudio synth: chiptune SFX + a generative synthwave backing loop.
 * No audio files, everything is synthesized.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.muted = false;
    try {
      this.muted = localStorage.getItem('neon-tetris-muted') === '1';
    } catch (_) {
      this.muted = false;
    }
    this.musicTimer = null;
    this.nextStep = 0;
    this.step = 0;
    this.musicOn = false;
    this.noiseBuffer = null;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    let ctx;
    try {
      ctx = new Ctx();
    } catch (_) {
      // No audio device / autoplay restriction: the game stays fully playable.
      return null;
    }
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 18;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    master.connect(comp);
    comp.connect(ctx.destination);
    this.master = master;

    const sfx = ctx.createGain();
    sfx.gain.value = 0.85;
    sfx.connect(master);
    this.sfxBus = sfx;

    const music = ctx.createGain();
    music.gain.value = 0;
    const delay = ctx.createDelay(1.0);
    delay.delayTime.value = 0.31;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.22;
    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 1900;
    music.connect(master);
    music.connect(delay);
    delay.connect(delayFilter);
    delayFilter.connect(feedback);
    feedback.connect(delay);
    delayFilter.connect(master);
    this.musicBus = music;

    const length = Math.floor(ctx.sampleRate * 0.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buffer;
    return ctx;
  }

  setMuted(muted) {
    this.muted = !!muted;
    try {
      localStorage.setItem('neon-tetris-muted', this.muted ? '1' : '0');
    } catch (_) {
      /* ignore */
    }
    if (this.master && this.ctx) {
      this.master.gain.cancelScheduledValues(this.ctx.currentTime);
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.ctx.currentTime, 0.03);
    }
    return this.muted;
  }

  toggleMuted() {
    return this.setMuted(!this.muted);
  }

  tone(freq, duration = 0.08, opts = {}) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t = (opts.at || ctx.currentTime) + (opts.delay || 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    osc.type = opts.type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (opts.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.slide), t + duration);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(opts.cutoff || 5000, t);
    filter.Q.value = opts.q || 0.8;
    const vol = (opts.gain ?? 0.12);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(vol, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(opts.bus || this.sfxBus);
    osc.start(t);
    osc.stop(t + duration + 0.02);
    if (opts.pan && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = opts.pan;
    }
  }

  noise(duration = 0.15, opts = {}) {
    if (!this.ctx || this.muted || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const t = (opts.at || ctx.currentTime) + (opts.delay || 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = opts.filter || 'highpass';
    filter.frequency.setValueAtTime(opts.freq || 600, t);
    if (opts.sweep) filter.frequency.exponentialRampToValueAtTime(Math.max(40, opts.sweep), t + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(opts.gain ?? 0.14, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    src.start(t);
    src.stop(t + duration + 0.02);
  }

  sfx(name, data = {}) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    switch (name) {
      case 'move':
        this.tone(190, 0.035, { type: 'square', gain: 0.028, slide: 160 });
        break;
      case 'rotate':
        this.tone(380, 0.07, { type: 'triangle', gain: 0.055, slide: 620 });
        this.noise(0.03, { gain: 0.025, freq: 2400 });
        break;
      case 'fall':
        this.tone(120, 0.035, { type: 'sine', gain: 0.035, slide: 90 });
        break;
      case 'soft':
        this.tone(100, 0.025, { type: 'sine', gain: 0.018 });
        break;
      case 'hold':
        this.tone(520, 0.09, { type: 'sine', gain: 0.07, slide: 780 });
        this.tone(780, 0.07, { type: 'triangle', gain: 0.03, delay: 0.03 });
        break;
      case 'harddrop':
        this.noise(0.12, { gain: 0.16, freq: 900, sweep: 120, filter: 'lowpass' });
        this.tone(92, 0.14, { type: 'sine', gain: 0.18, slide: 44 });
        break;
      case 'lock':
        this.tone(140, 0.1, { type: 'sine', gain: 0.1, slide: 70 });
        this.noise(0.05, { gain: 0.05, freq: 1800 });
        break;
      case 'clear': {
        const n = Math.max(1, data.count || 1);
        const notes = n === 4 ? [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98] : [392, 523.25, 659.25, 783.99].slice(0, n + 1);
        notes.forEach((f, i) => {
          this.tone(f, 0.13, { type: 'triangle', gain: 0.08, delay: i * 0.055, cutoff: 4200 });
          this.tone(f * 2, 0.09, { type: 'sine', gain: 0.03, delay: i * 0.055 });
        });
        if (n === 4) {
          this.noise(0.4, { gain: 0.1, freq: 500, sweep: 6000, filter: 'bandpass' });
          this.tone(130.81, 0.5, { type: 'sawtooth', gain: 0.06, delay: 0.05, cutoff: 1200 });
        }
        break;
      }
      case 'tspin':
        [740, 988, 1318, 1760].forEach((f, i) => this.tone(f, 0.1, { type: 'square', gain: 0.04, delay: i * 0.045 }));
        break;
      case 'levelup':
        [392, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
          this.tone(f, 0.18, { type: 'triangle', gain: 0.08, delay: i * 0.07 });
        });
        this.noise(0.3, { gain: 0.05, freq: 300, sweep: 5000, filter: 'bandpass' });
        break;
      case 'gameover':
        [440, 349.23, 293.66, 220, 164.81].forEach((f, i) => {
          this.tone(f, 0.32, { type: 'sawtooth', gain: 0.07, delay: i * 0.13, cutoff: 1400 });
        });
        break;
      case 'start':
        [261.63, 392, 523.25, 783.99].forEach((f, i) => {
          this.tone(f, 0.45, { type: 'triangle', gain: 0.06, delay: i * 0.06, cutoff: 3000 });
        });
        break;
      case 'pause':
        this.tone(520, 0.09, { type: 'sine', gain: 0.05, slide: 260 });
        break;
      case 'resume':
        this.tone(260, 0.09, { type: 'sine', gain: 0.05, slide: 520 });
        break;
      case 'ui':
        this.tone(880, 0.05, { type: 'sine', gain: 0.035, slide: 1100 });
        break;
      case 'gameoverhit':
        this.tone(55, 0.7, { type: 'sawtooth', gain: 0.14, slide: 28, cutoff: 400 });
        this.noise(0.5, { gain: 0.15, freq: 1000, sweep: 80, filter: 'lowpass' });
        break;
      default:
        break;
    }
  }

  startMusic() {
    if (!this.ctx || this.musicOn) return;
    this.musicOn = true;
    const ctx = this.ctx;
    this.step = 0;
    this.nextStep = ctx.currentTime + 0.08;
    this.musicBus.gain.cancelScheduledValues(ctx.currentTime);
    this.musicBus.gain.setValueAtTime(0.0001, ctx.currentTime);
    this.musicBus.gain.linearRampToValueAtTime(0.22, ctx.currentTime + 1.4);
    const schedule = () => {
      if (!this.musicOn || !this.ctx) return;
      const ahead = this.ctx.currentTime + 0.25;
      while (this.nextStep < ahead) {
        this.scheduleStep(this.step, this.nextStep);
        this.step = (this.step + 1) % 64;
        this.nextStep += 0.15;
      }
    };
    schedule();
    this.musicTimer = setInterval(schedule, 60);
  }

  stopMusic() {
    if (!this.musicOn) return;
    this.musicOn = false;
    if (this.musicTimer) clearInterval(this.musicTimer);
    this.musicTimer = null;
    if (this.ctx && this.musicBus) {
      this.musicBus.gain.cancelScheduledValues(this.ctx.currentTime);
      this.musicBus.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.2);
    }
  }

  scheduleStep(step, at) {
    const bar = Math.floor(step / 16) % 4;
    const s = step % 16;
    const chords = [
      { bass: 110.0, notes: [220.0, 261.63, 329.63, 440.0] }, // Am
      { bass: 87.31, notes: [174.61, 220.0, 261.63, 349.23] }, // F
      { bass: 130.81, notes: [261.63, 329.63, 392.0, 523.25] }, // C
      { bass: 98.0, notes: [196.0, 246.94, 293.66, 392.0] },  // G
    ];
    const chord = chords[bar];
    if (s % 8 === 0) this.musicTone(chord.bass, 0.55, at, 'sawtooth', 0.055, 220);
    if (s % 4 === 0) this.musicTone(chord.bass * 2, 0.22, at, 'sine', 0.035, 600);
    const pattern = [0, 1, 2, 3, 2, 1, 2, 1, 0, 2, 1, 3, 2, 1, 0, 2];
    if (s % 2 === 0) {
      const note = chord.notes[pattern[s] % chord.notes.length] * (s % 8 === 6 ? 2 : 1);
      this.musicTone(note, 0.18, at, 'triangle', 0.03, 2800);
    }
    if (s === 0 || s === 6 || s === 10) this.musicTone(55, 0.18, at, 'sine', 0.09, 180);
    if (s % 2 === 1) this.musicNoise(0.025, at, 0.014);
    if (s === 15 && bar === 3) this.musicNoise(0.16, at, 0.035);
  }

  musicTone(freq, duration, at, type, gain, cutoff) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    f.Q.value = 2;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(gain, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(f);
    f.connect(g);
    g.connect(this.musicBus);
    osc.start(at);
    osc.stop(at + duration + 0.02);
  }

  musicNoise(duration, at, gain) {
    if (!this.ctx || this.muted || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = 5200;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    src.connect(f);
    f.connect(g);
    g.connect(this.musicBus);
    src.start(at);
    src.stop(at + duration + 0.01);
  }
}
