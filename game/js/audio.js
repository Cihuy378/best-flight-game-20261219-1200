// Procedural sound for Amber Courier: twin-jet hum, wind rush, ring
// chimes, warning beeps and a soft touchdown thump. Everything is
// synthesised with WebAudio oscillators and filtered noise, so the
// game ships no audio files and makes no network requests.

export class FlightAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
    this.windSource = null;
    this.windGain = null;
    this.windFilter = null;
    this.lastBeep = 0;
  }

  /** Create the context on the first user gesture (browser policy). */
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      return true;
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return false;
    this.ctx = new AudioCtor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    this.master.connect(this.ctx.destination);
    this.startEngine();
    this.startWind();
    return true;
  }

  startEngine() {
    const ctx = this.ctx;
    // Two detuned saws through a lowpass read as a small jet spooling.
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = "sawtooth";
    this.engineOsc.frequency.value = 62;
    this.engineOsc2 = ctx.createOscillator();
    this.engineOsc2.type = "triangle";
    this.engineOsc2.frequency.value = 124;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 420;
    filter.Q.value = 2.2;
    this.engineFilter = filter;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0.0;
    this.engineOsc.connect(filter);
    this.engineOsc2.connect(filter);
    filter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();
    this.engineOsc2.start();
  }

  startWind() {
    const ctx = this.ctx;
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      // Pinkish noise: integrate white noise a little each sample.
      const white = Math.random() * 2 - 1;
      last = last * 0.94 + white * 0.06;
      data[i] = last * 3.2;
    }
    this.windSource = ctx.createBufferSource();
    this.windSource.buffer = buffer;
    this.windSource.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = "bandpass";
    this.windFilter.frequency.value = 640;
    this.windFilter.Q.value = 0.55;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    this.windSource.start();
  }

  /** Follow the flight model each frame. */
  update(plane, flying) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const throttle = flying ? plane.throttle : 0;
    const rpm = 52 + throttle * 96;
    this.engineOsc.frequency.setTargetAtTime(rpm, t, 0.12);
    this.engineOsc2.frequency.setTargetAtTime(rpm * 2.02, t, 0.12);
    this.engineFilter.frequency.setTargetAtTime(320 + throttle * 980, t, 0.15);
    this.engineGain.gain.setTargetAtTime(flying ? 0.028 + throttle * 0.075 : 0, t, 0.2);
    const wind = flying ? clamp01((plane.speedKt - 55) / 190) : 0;
    this.windGain.gain.setTargetAtTime(wind * 0.16, t, 0.25);
    this.windFilter.frequency.setTargetAtTime(420 + wind * 900, t, 0.3);
  }

  tone(freq, startOffset, duration, type = "sine", volume = 0.16) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + startOffset;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(volume, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + duration + 0.05);
  }

  /** Bright two-note chime when a ring is cleared. */
  ringChime(index) {
    const base = 660 + index * 55;
    this.tone(base, 0, 0.34, "sine", 0.18);
    this.tone(base * 1.5, 0.09, 0.42, "sine", 0.16);
    this.tone(base * 2, 0.18, 0.3, "triangle", 0.08);
  }

  /** Short caution beep, rate-limited by the caller. */
  caution() {
    const now = performance.now();
    if (now - this.lastBeep < 720) return;
    this.lastBeep = now;
    this.tone(880, 0, 0.13, "square", 0.045);
    this.tone(880, 0.17, 0.13, "square", 0.045);
  }

  gearClunk() {
    this.tone(118, 0, 0.22, "triangle", 0.22);
    this.tone(76, 0.05, 0.3, "sine", 0.24);
  }

  touchdown(gentle) {
    this.tone(gentle ? 92 : 64, 0, 0.4, "sine", gentle ? 0.25 : 0.4);
    if (gentle) {
      this.tone(523, 0.25, 0.5, "sine", 0.13);
      this.tone(659, 0.42, 0.55, "sine", 0.13);
      this.tone(784, 0.6, 0.8, "sine", 0.15);
    }
  }

  crash() {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(180, t0);
    osc.frequency.exponentialRampToValueAtTime(38, t0 + 0.7);
    gain.gain.setValueAtTime(0.32, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.8);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + 0.85);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
