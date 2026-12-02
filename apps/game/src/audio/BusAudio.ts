// Fully synthesised bus audio (no sound files yet): 6-cylinder diesel, turbo, air brakes,
// tyre skid, road noise, suspension thumps and a loud two-tone Dhaka horn.

export interface AudioState {
  rpm: number;
  load: number; // 0..1
  engineOn: boolean;
  speed: number; // m/s
  skid: number; // 0..1
  brake: number; // 0..1
  horn: boolean;
  bump: number; // max compression speed this frame (m/s)
}

export class BusAudio {
  private ctx?: AudioContext;
  private master!: GainNode;
  private engOsc: OscillatorNode[] = [];
  private engFilter!: BiquadFilterNode;
  private engGain!: GainNode;
  private clatterGain!: GainNode;
  private clatterMod!: OscillatorNode;
  private turboOsc!: OscillatorNode;
  private turboGain!: GainNode;
  private roadGain!: GainNode;
  private roadFilter!: BiquadFilterNode;
  private skidGain!: GainNode;
  private hornGain!: GainNode;
  private noise!: AudioBuffer;
  private muted = false;
  private brakeHeld = 0;
  private lastThump = 0;

  get started() { return !!this.ctx; }

  /** Must be called from a user gesture (browser autoplay rules). */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.55;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // Engine core.
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.Q.value = 1.6;
    const shaper = ctx.createWaveShaper();
    shaper.curve = softClip(2.5);
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    const mix = ctx.createGain();
    mix.connect(shaper).connect(this.engFilter).connect(this.engGain).connect(this.master);
    const parts: [OscillatorType, number, number][] = [['sawtooth', 1, 0.5], ['square', 0.5, 0.35], ['sawtooth', 2.01, 0.12]];
    for (const [type, mult, gain] of parts) {
      const o = ctx.createOscillator();
      o.type = type;
      (o as OscillatorNode & { mult: number }).mult = mult;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g).connect(mix);
      o.start();
      this.engOsc.push(o);
    }

    // Diesel clatter: band-passed noise amplitude-modulated at the firing frequency.
    const clatterSrc = this.loopNoise();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 1900; bp.Q.value = 0.9;
    const am = ctx.createGain();
    am.gain.value = 0.5;
    this.clatterMod = ctx.createOscillator();
    this.clatterMod.type = 'square';
    const modDepth = ctx.createGain();
    modDepth.gain.value = 0.5;
    this.clatterMod.connect(modDepth).connect(am.gain);
    this.clatterMod.start();
    this.clatterGain = ctx.createGain();
    this.clatterGain.gain.value = 0;
    clatterSrc.connect(bp).connect(am).connect(this.clatterGain).connect(this.master);

    // Turbo whistle.
    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0;
    this.turboOsc.connect(this.turboGain).connect(this.master);
    this.turboOsc.start();

    // Road / wind.
    this.roadFilter = ctx.createBiquadFilter();
    this.roadFilter.type = 'lowpass';
    this.roadFilter.frequency.value = 400;
    this.roadGain = ctx.createGain();
    this.roadGain.gain.value = 0;
    this.loopNoise().connect(this.roadFilter).connect(this.roadGain).connect(this.master);

    // Tyre skid.
    const skidBp = ctx.createBiquadFilter();
    skidBp.type = 'bandpass'; skidBp.frequency.value = 750; skidBp.Q.value = 4;
    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0;
    this.loopNoise().connect(skidBp).connect(this.skidGain).connect(this.master);

    // Horn: two detuned sawtooth tones, band-limited and driven hard.
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    const hornBp = ctx.createBiquadFilter();
    hornBp.type = 'bandpass'; hornBp.frequency.value = 1100; hornBp.Q.value = 0.6;
    const hornShape = ctx.createWaveShaper();
    hornShape.curve = softClip(4);
    hornShape.connect(hornBp).connect(this.hornGain).connect(this.master);
    const vib = ctx.createOscillator();
    vib.frequency.value = 7;
    const vibDepth = ctx.createGain();
    vibDepth.gain.value = 4;
    vib.connect(vibDepth);
    vib.start();
    for (const f of [338, 426, 507]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      vibDepth.connect(o.frequency);
      const g = ctx.createGain();
      g.gain.value = 0.3;
      o.connect(g).connect(hornShape);
      o.start();
    }
  }

  private loopNoise() {
    const src = this.ctx!.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    src.loopStart = Math.random();
    src.start(0, Math.random() * 1.5);
    return src;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.55, this.ctx.currentTime, 0.05);
    return this.muted;
  }

  /** Short one-shot noise burst (air hiss, gear clunk). */
  private burst(dur: number, type: BiquadFilterType, freq: number, gain: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  airHiss(strength = 1) { if (this.ctx) this.burst(0.5 + 0.4 * strength, 'highpass', 3500, 0.22 * strength); }
  gearClunk() { if (this.ctx) this.burst(0.12, 'lowpass', 500, 0.35); }

  private thump(strength: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'sine';
    const t = ctx.currentTime;
    o.frequency.setValueAtTime(70, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.min(0.9, strength), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.35);
    this.burst(0.15, 'lowpass', 900, Math.min(0.4, strength * 0.4));
  }

  update(dt: number, s: AudioState) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const tc = 0.04;
    const fire = Math.max(1, s.rpm / 20); // 6-cyl four-stroke: 3 firings per revolution
    for (const o of this.engOsc) o.frequency.setTargetAtTime(fire * (o as OscillatorNode & { mult: number }).mult, t, tc);
    this.clatterMod.frequency.setTargetAtTime(fire, t, tc);
    const running = s.engineOn ? 1 : s.rpm > 50 ? 0.6 : 0;
    this.engFilter.frequency.setTargetAtTime(180 + s.rpm * 0.45 + s.load * 1500, t, tc);
    this.engGain.gain.setTargetAtTime(running * (0.16 + s.load * 0.22 + (s.rpm / 2600) * 0.08), t, tc);
    this.clatterGain.gain.setTargetAtTime(running * (0.05 + s.load * 0.12), t, tc);
    this.turboOsc.frequency.setTargetAtTime(1400 + s.rpm * 1.3, t, 0.2);
    this.turboGain.gain.setTargetAtTime(running * s.load * Math.max(0, (s.rpm - 1100) / 1500) * 0.025, t, 0.15);
    const sp = Math.min(1, s.speed / 25);
    this.roadGain.gain.setTargetAtTime(sp * 0.18, t, 0.1);
    this.roadFilter.frequency.setTargetAtTime(250 + sp * 700, t, 0.1);
    this.skidGain.gain.setTargetAtTime(Math.min(0.35, s.skid * 0.4) * Math.min(1, s.speed / 3), t, 0.04);
    this.hornGain.gain.setTargetAtTime(s.horn ? 0.32 : 0, t, s.horn ? 0.01 : 0.04);

    // Air brake: release after holding → "pssht".
    if (s.brake > 0.2) this.brakeHeld += dt;
    else {
      if (this.brakeHeld > 0.6) this.airHiss(Math.min(1, this.brakeHeld / 3));
      this.brakeHeld = 0;
    }
    this.lastThump += dt;
    if (s.bump > 0.6 && this.lastThump > 0.15) {
      this.thump((s.bump - 0.4) * 0.5);
      this.lastThump = 0;
    }
  }
}

function softClip(k: number) {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / Math.tanh(k);
  }
  return curve;
}
