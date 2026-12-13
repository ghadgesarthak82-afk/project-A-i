import { CameraMode, isInteriorCamera, PhysicsState, WeatherMode } from './types';

const BASE_RPM = 1200; // Reference RPM for 4-stroke cycle buffers (10 cycles/s, 40 firings/s)
const CYCLES_IN_BUFFER = 2; // 2 full 4-stroke cycles = 8 cylinder firings (seamless 1-3-4-2 cadence)

/**
 * Generates a seamless, DC-free 4-stroke inline-4 combustion cycle AudioBuffer.
 * Uses asymmetric pressure-pulse envelopes, damped cylinder chamber harmonics,
 * subtle per-cylinder variation (1-3-4-2), and filtered combustion turbulence so
 * the engine sounds organic and throaty instead of like a raw synth oscillator.
 */
function buildCombustionBuffer(
  ctx: AudioContext,
  engineType: 'diesel' | 'petrol',
  loaded: boolean
): AudioBuffer {
  const sr = ctx.sampleRate;
  const duration = (CYCLES_IN_BUFFER * 120) / BASE_RPM; // 0.20 s at 1200 RPM
  const len = Math.round(sr * duration);
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);

  const isDiesel = engineType === 'diesel';
  const totalFirings = CYCLES_IN_BUFFER * 4; // 8 firing events in 2 full 4-stroke cycles

  // Subtle natural cylinder-to-cylinder amplitude & timing asymmetry (1-3-4-2 firing order)
  const cylAmp = isDiesel
    ? [1.0, 0.9, 0.97, 0.88, 0.98, 0.91, 0.95, 0.89]
    : [1.0, 0.95, 0.98, 0.93, 0.99, 0.94, 0.97, 0.92];
  const cylPhaseJitter = isDiesel
    ? [0.0, 0.012, -0.008, 0.015, -0.005, 0.01, -0.01, 0.008]
    : [0.0, 0.006, -0.004, 0.007, -0.003, 0.005, -0.005, 0.004];

  // Deterministic pseudo-random helper for repeatable organic combustion roughness
  let seed = (isDiesel ? 1337 : 7919) + (loaded ? 4201 : 103);
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return ((seed - 1) / 2147483646) * 2 - 1;
  };

  let noiseLP = 0;

  for (let i = 0; i < len; i++) {
    const u = i / len; // 0..1 across 2 full 4-stroke cycles
    const firingFloat = u * totalFirings;
    const fIdx = Math.floor(firingFloat) % totalFirings;
    const amp = cylAmp[fIdx];

    // Local phase within this firing event, wrapped cleanly to [0, 1)
    let p = firingFloat - Math.floor(firingFloat) + cylPhaseJitter[fIdx];
    if (p < 0) p += 1;
    if (p >= 1) p -= 1;

    // 1. Primary exhaust valve blowdown pulse (asymmetric fast rise, damped tail)
    const rise = isDiesel ? 0.36 : 0.48;
    const decay = loaded ? (isDiesel ? 4.4 : 3.9) : isDiesel ? 5.6 : 5.1;
    const pulse = Math.pow(p, rise) * Math.exp(-decay * p) * 2.3;

    // 2. Damped manifold / cylinder pressure ringdown harmonics
    const ringEnv = Math.exp(-(loaded ? 3.1 : 4.6) * p);
    const h1 = Math.sin(p * Math.PI * 2) * (loaded ? 0.42 : 0.36);
    const h2 = Math.sin(p * Math.PI * 4 + 0.35) * (loaded ? 0.36 : 0.18) * ringEnv;
    const h3 = Math.sin(p * Math.PI * 6 + 0.8) * (loaded ? (isDiesel ? 0.24 : 0.3) : 0.09) * ringEnv;
    const h4 = Math.sin(p * Math.PI * 8 + 1.4) * (loaded ? (isDiesel ? 0.16 : 0.21) : 0.05) * ringEnv;

    // 3. Secondary sub-order crank resonance (gives authentic inline-4 rumble/burble)
    const crankAngle = u * CYCLES_IN_BUFFER * 2 * Math.PI * 2; // 4 crank revs in buffer
    const subOrder =
      Math.sin(crankAngle * 0.5) * (isDiesel ? 0.24 : 0.15) +
      Math.sin(crankAngle + 0.5) * (loaded ? 0.22 : 0.16);

    // 4. Exhaust gas turbulence gated to the open-valve blowdown window
    const rawN = rand();
    noiseLP = noiseLP * 0.72 + rawN * 0.28;
    const gasBurst = noiseLP * Math.exp(-5.5 * p) * (loaded ? (isDiesel ? 0.45 : 0.34) : 0.14);

    // 5. Sharp pilot-injection diesel knock transient at TDC (subtle and warm)
    const knock = isDiesel
      ? Math.sin(p * Math.PI * 22) * Math.exp(-18 * p) * (loaded ? 0.18 : 0.11)
      : 0;

    out[i] = (pulse + h1 + h2 + h3 + h4 + gasBurst + knock) * amp + subOrder;
  }

  // Smooth periodic boundary crossfade (64 samples) to guarantee zero loop click
  const fade = Math.min(96, Math.floor(len * 0.03));
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    const s = t * t * (3 - 2 * t);
    const tail = out[len - fade + i];
    const head = out[i];
    const blended = tail * (1 - s) + head * s;
    out[i] = blended;
  }

  // Remove DC offset and softly normalize peak to ~0.88
  let mean = 0;
  for (let i = 0; i < len; i++) mean += out[i];
  mean /= len;

  let peak = 0.001;
  for (let i = 0; i < len; i++) {
    out[i] -= mean;
    const a = Math.abs(out[i]);
    if (a > peak) peak = a;
  }
  const scale = 0.88 / peak;
  for (let i = 0; i < len; i++) {
    out[i] = Math.tanh(out[i] * scale * 1.15);
  }

  return buf;
}

/** Generates seamless warm pink-ish noise (1/f rolloff) for realistic road, wind, intake, and rain. */
function buildPinkNoiseBuffer(ctx: AudioContext, seconds = 2.5): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.085;
    b6 = white * 0.115926;
  }
  return buf;
}

function makeAsymmetricShaper(ctx: AudioContext, drive: number): WaveShaperNode {
  const shaper = ctx.createWaveShaper();
  const n = 512;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    // Mild asymmetry introduces warm 2nd-order even harmonics like an exhaust muffler
    const shifted = x + 0.12 * x * x;
    curve[i] = Math.tanh(shifted * drive) * 0.92;
  }
  shaper.curve = curve;
  shaper.oversample = '2x';
  return shaper;
}

export class EngineSound {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  // Separate exterior & interior buses so cockpit/cabin cameras have authentic soundproofing
  private exteriorBus: GainNode | null = null;
  private cabinLowpass: BiquadFilterNode | null = null;
  private cabinBassShelf: BiquadFilterNode | null = null;
  private interiorBus: GainNode | null = null;

  // Shared noise buffers
  private pinkBuf: AudioBuffer | null = null;
  private whiteBuf: AudioBuffer | null = null;

  // Cross-faded 4-stroke combustion cycle buffers (off-load vs full-load)
  private offLoadSrc: AudioBufferSourceNode | null = null;
  private onLoadSrc: AudioBufferSourceNode | null = null;
  private offLoadGain: GainNode | null = null;
  private onLoadGain: GainNode | null = null;

  // Sub-bass engine body + resonant exhaust pipe formants
  private subOsc: OscillatorNode | null = null;
  private subGain: GainNode | null = null;
  private exhaustFormant1: BiquadFilterNode | null = null;
  private exhaustFormant2: BiquadFilterNode | null = null;
  private engineLowpass: BiquadFilterNode | null = null;
  private engineMasterGain: GainNode | null = null;

  // Mechanical diesel injector clatter / valvetrain tick (amplitude modulated at firing rate!)
  private clatterPulseOsc: OscillatorNode | null = null;
  private clatterFilter: BiquadFilterNode | null = null;
  private clatterGain: GainNode | null = null;

  // Throttle-linked air intake / induction roar
  private intakeFilter: BiquadFilterNode | null = null;
  private intakeGain: GainNode | null = null;

  // Dual-layer turbocharger (turbine whistle + airy compressor hiss)
  private turboOsc: OscillatorNode | null = null;
  private turboOscGain: GainNode | null = null;
  private turboHissFilter: BiquadFilterNode | null = null;
  private turboHissGain: GainNode | null = null;

  // Subtle gearbox whine (1st & Reverse)
  private gearWhineOsc: OscillatorNode | null = null;
  private gearWhineGain: GainNode | null = null;

  // Lugging / clutch bite rumble
  private lugOsc: OscillatorNode | null = null;
  private lugGain: GainNode | null = null;

  // Road tire roll, gravel crunch, aerodynamic wind rush, rain & brake whisper
  private roadFilter: BiquadFilterNode | null = null;
  private roadGain: GainNode | null = null;
  private gravelFilter: BiquadFilterNode | null = null;
  private gravelGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private rainGain: GainNode | null = null;
  private brakeGain: GainNode | null = null;
  private squealFilter: BiquadFilterNode | null = null;
  private squealGain: GainNode | null = null;

  private hornNodes: { oscs: OscillatorNode[]; gain: GainNode } | null = null;

  private initialized = false;
  private enabled = true;
  private volume = 0.65;
  private engineType: 'diesel' | 'petrol' = 'diesel';
  private cameraMode: CameraMode = 'chase';
  private weather: WeatherMode = 'sunny';

  // Tracked for turbo blow-off whoosh & overrun exhaust burble
  private prevGas = 0;
  private prevBoost = 0;
  private blowoffCooldown = 0;
  private lastUpdateTime = 0;

  public setEngineType(type: 'diesel' | 'petrol'): void {
    if (this.engineType === type) return;
    this.engineType = type;
    if (this.initialized && this.ctx && this.offLoadGain && this.onLoadGain) {
      this.attachCombustionSources();
    }
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.applyAcousticProfile();
  }

  public setWeather(weather: WeatherMode): void {
    this.weather = weather;
  }

  private applyAcousticProfile(): void {
    if (!this.ctx || !this.cabinLowpass || !this.cabinBassShelf || !this.exteriorBus) return;
    const now = this.ctx.currentTime;
    const inside = isInteriorCamera(this.cameraMode);
    const engineClose = this.cameraMode === 'bonnet' || this.cameraMode === 'bumper';
    const far = this.cameraMode === 'top' || this.cameraMode === 'chase-far';

    if (inside) {
      // Insulated SUV cabin: cuts harsh exterior highs, adds warm low-frequency body resonance
      this.cabinLowpass.frequency.setTargetAtTime(1250, now, 0.08);
      this.cabinLowpass.Q.setTargetAtTime(0.65, now, 0.08);
      this.cabinBassShelf.gain.setTargetAtTime(3.2, now, 0.08);
      this.exteriorBus.gain.setTargetAtTime(0.82, now, 0.08);
    } else if (engineClose) {
      // Raw bonnet / bumper rush
      this.cabinLowpass.frequency.setTargetAtTime(14500, now, 0.08);
      this.cabinLowpass.Q.setTargetAtTime(0.5, now, 0.08);
      this.cabinBassShelf.gain.setTargetAtTime(1.5, now, 0.08);
      this.exteriorBus.gain.setTargetAtTime(1.08, now, 0.08);
    } else if (far) {
      this.cabinLowpass.frequency.setTargetAtTime(6200, now, 0.08);
      this.cabinLowpass.Q.setTargetAtTime(0.5, now, 0.08);
      this.cabinBassShelf.gain.setTargetAtTime(0, now, 0.08);
      this.exteriorBus.gain.setTargetAtTime(0.76, now, 0.08);
    } else {
      // Standard chase / 3/4 orbit
      this.cabinLowpass.frequency.setTargetAtTime(12500, now, 0.08);
      this.cabinLowpass.Q.setTargetAtTime(0.5, now, 0.08);
      this.cabinBassShelf.gain.setTargetAtTime(1.2, now, 0.08);
      this.exteriorBus.gain.setTargetAtTime(1.0, now, 0.08);
    }
  }

  private attachCombustionSources(): void {
    if (!this.ctx || !this.offLoadGain || !this.onLoadGain) return;
    try {
      this.offLoadSrc?.stop();
      this.onLoadSrc?.stop();
      this.offLoadSrc?.disconnect();
      this.onLoadSrc?.disconnect();
    } catch {
      // ignore
    }

    const offBuf = buildCombustionBuffer(this.ctx, this.engineType, false);
    const onBuf = buildCombustionBuffer(this.ctx, this.engineType, true);

    const offSrc = this.ctx.createBufferSource();
    offSrc.buffer = offBuf;
    offSrc.loop = true;
    offSrc.playbackRate.value = 800 / BASE_RPM;
    offSrc.connect(this.offLoadGain);

    const onSrc = this.ctx.createBufferSource();
    onSrc.buffer = onBuf;
    onSrc.loop = true;
    onSrc.playbackRate.value = 800 / BASE_RPM;
    onSrc.connect(this.onLoadGain);

    offSrc.start();
    onSrc.start();

    this.offLoadSrc = offSrc;
    this.onLoadSrc = onSrc;
  }

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Master bus with gentle glue compressor to avoid harsh clipping
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -12;
      compressor.knee.value = 18;
      compressor.ratio.value = 3.5;
      compressor.attack.value = 0.008;
      compressor.release.value = 0.14;

      const master = ctx.createGain();
      master.gain.value = this.enabled ? this.volume : 0;
      compressor.connect(master);
      master.connect(ctx.destination);
      this.masterGain = master;

      // Exterior sound bus -> cabin acoustic filter -> compressor
      const exteriorBus = ctx.createGain();
      exteriorBus.gain.value = 1.0;

      const cabinLowpass = ctx.createBiquadFilter();
      cabinLowpass.type = 'lowpass';
      cabinLowpass.frequency.value = 12500;
      cabinLowpass.Q.value = 0.5;

      const cabinBassShelf = ctx.createBiquadFilter();
      cabinBassShelf.type = 'lowshelf';
      cabinBassShelf.frequency.value = 140;
      cabinBassShelf.gain.value = 1.2;

      exteriorBus.connect(cabinLowpass);
      cabinLowpass.connect(cabinBassShelf);
      cabinBassShelf.connect(compressor);

      // Interior crisp foley bus (shifter click, handbrake ratchet, switches)
      const interiorBus = ctx.createGain();
      interiorBus.gain.value = 1.0;
      interiorBus.connect(compressor);

      this.exteriorBus = exteriorBus;
      this.cabinLowpass = cabinLowpass;
      this.cabinBassShelf = cabinBassShelf;
      this.interiorBus = interiorBus;

      // Shared noise buffers (pink noise for natural air/road/rain, white for grit/squeal)
      const pinkBuf = buildPinkNoiseBuffer(ctx, 2.5);
      const whiteLen = ctx.sampleRate * 2;
      const whiteBuf = ctx.createBuffer(1, whiteLen, ctx.sampleRate);
      const wData = whiteBuf.getChannelData(0);
      for (let i = 0; i < whiteLen; i++) wData[i] = Math.random() * 2 - 1;
      this.pinkBuf = pinkBuf;
      this.whiteBuf = whiteBuf;

      // 1. 4-Stroke Combustion Cycle Engine + Exhaust Formant Chain
      const engineMixBus = ctx.createGain();
      engineMixBus.gain.value = 1.0;

      const offLoadGain = ctx.createGain();
      offLoadGain.gain.value = 0.75;
      const onLoadGain = ctx.createGain();
      onLoadGain.gain.value = 0.0;
      offLoadGain.connect(engineMixBus);
      onLoadGain.connect(engineMixBus);

      this.offLoadGain = offLoadGain;
      this.onLoadGain = onLoadGain;
      this.attachCombustionSources();

      // Deep sub-bass cylinder pulse for muscular SUV chest resonance
      const subOsc = ctx.createOscillator();
      subOsc.type = 'sine';
      subOsc.frequency.value = 26.6;
      const subGain = ctx.createGain();
      subGain.gain.value = 0;
      subOsc.connect(subGain);
      subGain.connect(exteriorBus);
      subOsc.start();

      // Exhaust muffler saturation + dual resonant pipe formants + dynamic lowpass
      const shaper = makeAsymmetricShaper(ctx, 1.45);

      const formant1 = ctx.createBiquadFilter();
      formant1.type = 'peaking';
      formant1.frequency.value = 108; // deep SUV exhaust cavity boom
      formant1.Q.value = 2.1;
      formant1.gain.value = 5.5;

      const formant2 = ctx.createBiquadFilter();
      formant2.type = 'peaking';
      formant2.frequency.value = 275; // throat / mid-range growl
      formant2.Q.value = 1.8;
      formant2.gain.value = 4.2;

      const engineLP = ctx.createBiquadFilter();
      engineLP.type = 'lowpass';
      engineLP.frequency.value = 380;
      engineLP.Q.value = 0.85;

      const engineMasterGain = ctx.createGain();
      engineMasterGain.gain.value = 0;

      engineMixBus.connect(shaper);
      shaper.connect(formant1);
      formant1.connect(formant2);
      formant2.connect(engineLP);
      engineLP.connect(engineMasterGain);
      engineMasterGain.connect(exteriorBus);

      // 2. Firing-rate modulated mechanical injector clatter / valvetrain tick
      const clatterNoise = ctx.createBufferSource();
      clatterNoise.buffer = whiteBuf;
      clatterNoise.loop = true;

      const clatterFilter = ctx.createBiquadFilter();
      clatterFilter.type = 'bandpass';
      clatterFilter.frequency.value = 1180;
      clatterFilter.Q.value = 2.2;

      const clatterModGain = ctx.createGain();
      clatterModGain.gain.value = 0.5;

      const clatterPulseOsc = ctx.createOscillator();
      clatterPulseOsc.type = 'sawtooth';
      clatterPulseOsc.frequency.value = 26.6;
      const clatterDepth = ctx.createGain();
      clatterDepth.gain.value = 0.48;
      clatterPulseOsc.connect(clatterDepth);
      clatterDepth.connect(clatterModGain.gain);

      const clatterGain = ctx.createGain();
      clatterGain.gain.value = 0;

      clatterNoise.connect(clatterFilter);
      clatterFilter.connect(clatterModGain);
      clatterModGain.connect(clatterGain);
      clatterGain.connect(exteriorBus);
      clatterNoise.start();
      clatterPulseOsc.start();

      // 3. Air Intake / Induction Roar under throttle
      const intakeSrc = ctx.createBufferSource();
      intakeSrc.buffer = pinkBuf;
      intakeSrc.loop = true;
      const intakeFilter = ctx.createBiquadFilter();
      intakeFilter.type = 'bandpass';
      intakeFilter.frequency.value = 340;
      intakeFilter.Q.value = 1.4;
      const intakeGain = ctx.createGain();
      intakeGain.gain.value = 0;
      intakeSrc.connect(intakeFilter);
      intakeFilter.connect(intakeGain);
      intakeGain.connect(exteriorBus);
      intakeSrc.start();

      // 4. Dual-Layer Turbocharger (smooth turbine spool + airy compressor hiss)
      const turboOsc = ctx.createOscillator();
      turboOsc.type = 'sine';
      turboOsc.frequency.value = 1400;
      const turboOscGain = ctx.createGain();
      turboOscGain.gain.value = 0;
      turboOsc.connect(turboOscGain);
      turboOscGain.connect(exteriorBus);
      turboOsc.start();

      const turboHissSrc = ctx.createBufferSource();
      turboHissSrc.buffer = whiteBuf;
      turboHissSrc.loop = true;
      const turboHissFilter = ctx.createBiquadFilter();
      turboHissFilter.type = 'bandpass';
      turboHissFilter.frequency.value = 2800;
      turboHissFilter.Q.value = 4.5;
      const turboHissGain = ctx.createGain();
      turboHissGain.gain.value = 0;
      turboHissSrc.connect(turboHissFilter);
      turboHissFilter.connect(turboHissGain);
      turboHissGain.connect(exteriorBus);
      turboHissSrc.start();

      // 5. Subtle Transmission / Gearbox Whine (1st & Reverse)
      const gearWhineOsc = ctx.createOscillator();
      gearWhineOsc.type = 'triangle';
      gearWhineOsc.frequency.value = 420;
      const gearWhineFilter = ctx.createBiquadFilter();
      gearWhineFilter.type = 'bandpass';
      gearWhineFilter.frequency.value = 900;
      gearWhineFilter.Q.value = 2.0;
      const gearWhineGain = ctx.createGain();
      gearWhineGain.gain.value = 0;
      gearWhineOsc.connect(gearWhineFilter);
      gearWhineFilter.connect(gearWhineGain);
      gearWhineGain.connect(exteriorBus);
      gearWhineOsc.start();

      // 6. Lugging / Clutch-Bite Shudder Rumble
      const lugOsc = ctx.createOscillator();
      lugOsc.type = 'triangle';
      lugOsc.frequency.value = 28;
      const lugGain = ctx.createGain();
      lugGain.gain.value = 0;
      lugOsc.connect(lugGain);
      lugGain.connect(compressor);
      lugOsc.start();

      // 7. Tire-on-Asphalt Rolling Hum (warm pink noise)
      const roadSrc = ctx.createBufferSource();
      roadSrc.buffer = pinkBuf;
      roadSrc.loop = true;
      const roadFilter = ctx.createBiquadFilter();
      roadFilter.type = 'lowpass';
      roadFilter.frequency.value = 240;
      roadFilter.Q.value = 0.7;
      const roadGain = ctx.createGain();
      roadGain.gain.value = 0;
      roadSrc.connect(roadFilter);
      roadFilter.connect(roadGain);
      roadGain.connect(exteriorBus);
      roadSrc.start();

      // 8. Loose Gravel Shoulder Crunch
      const gravelSrc = ctx.createBufferSource();
      gravelSrc.buffer = whiteBuf;
      gravelSrc.loop = true;
      const gravelFilter = ctx.createBiquadFilter();
      gravelFilter.type = 'bandpass';
      gravelFilter.frequency.value = 950;
      gravelFilter.Q.value = 0.85;
      const gravelGain = ctx.createGain();
      gravelGain.gain.value = 0;
      gravelSrc.connect(gravelFilter);
      gravelFilter.connect(gravelGain);
      gravelGain.connect(exteriorBus);
      gravelSrc.start();

      // 9. Aerodynamic Highway Wind Rush (builds smoothly past 35 km/h)
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = pinkBuf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 480;
      windFilter.Q.value = 0.55;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(exteriorBus);
      windSrc.start();

      // 10. Rain Ambience & Wet Tire Spray
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = pinkBuf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'bandpass';
      rainFilter.frequency.value = 2400;
      rainFilter.Q.value = 0.5;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(exteriorBus);
      rainSrc.start();

      // 11. Subtle Brake Pad Friction Whisper
      const brakeSrc = ctx.createBufferSource();
      brakeSrc.buffer = whiteBuf;
      brakeSrc.loop = true;
      const brakeFilter = ctx.createBiquadFilter();
      brakeFilter.type = 'bandpass';
      brakeFilter.frequency.value = 2100;
      brakeFilter.Q.value = 1.6;
      const brakeGain = ctx.createGain();
      brakeGain.gain.value = 0;
      brakeSrc.connect(brakeFilter);
      brakeFilter.connect(brakeGain);
      brakeGain.connect(exteriorBus);
      brakeSrc.start();

      // 12. Tire Squeal & Guardrail Metal Scrape
      const squealSrc = ctx.createBufferSource();
      squealSrc.buffer = whiteBuf;
      squealSrc.loop = true;
      const squealFilter = ctx.createBiquadFilter();
      squealFilter.type = 'bandpass';
      squealFilter.frequency.value = 1320;
      squealFilter.Q.value = 9.0;
      const squealGain = ctx.createGain();
      squealGain.gain.value = 0;
      squealSrc.connect(squealFilter);
      squealFilter.connect(squealGain);
      squealGain.connect(exteriorBus);
      squealSrc.start();

      this.subOsc = subOsc;
      this.subGain = subGain;
      this.exhaustFormant1 = formant1;
      this.exhaustFormant2 = formant2;
      this.engineLowpass = engineLP;
      this.engineMasterGain = engineMasterGain;
      this.clatterPulseOsc = clatterPulseOsc;
      this.clatterFilter = clatterFilter;
      this.clatterGain = clatterGain;
      this.intakeFilter = intakeFilter;
      this.intakeGain = intakeGain;
      this.turboOsc = turboOsc;
      this.turboOscGain = turboOscGain;
      this.turboHissFilter = turboHissFilter;
      this.turboHissGain = turboHissGain;
      this.gearWhineOsc = gearWhineOsc;
      this.gearWhineGain = gearWhineGain;
      this.lugOsc = lugOsc;
      this.lugGain = lugGain;
      this.roadFilter = roadFilter;
      this.roadGain = roadGain;
      this.gravelFilter = gravelFilter;
      this.gravelGain = gravelGain;
      this.windFilter = windFilter;
      this.windGain = windGain;
      this.rainFilter = rainFilter;
      this.rainGain = rainGain;
      this.brakeGain = brakeGain;
      this.squealFilter = squealFilter;
      this.squealGain = squealGain;

      this.initialized = true;
      this.lastUpdateTime = ctx.currentTime;
      this.applyAcousticProfile();
    } catch {
      // Audio unavailable
    }
  }

  public setConfig(enabled: boolean, volume: number): void {
    this.enabled = enabled;
    this.volume = volume;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(enabled ? volume : 0, this.ctx.currentTime, 0.04);
    }
  }

  private playTurboBlowoff(boost: number): void {
    if (!this.ctx || !this.exteriorBus || !this.whiteBuf) return;
    const now = this.ctx.currentTime;
    const isDiesel = this.engineType === 'diesel';
    const intensity = Math.min(1, (boost - 0.35) * 1.4);

    const src = this.ctx.createBufferSource();
    src.buffer = this.whiteBuf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(isDiesel ? 2200 : 3100, now);
    flt.frequency.exponentialRampToValueAtTime(isDiesel ? 900 : 1200, now + 0.34);
    flt.Q.value = 3.2;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime((isDiesel ? 0.045 : 0.068) * intensity, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.38);

    src.connect(flt);
    flt.connect(g);
    g.connect(this.exteriorBus);
    src.start(now);
    src.stop(now + 0.4);

    // Subtle sporty exhaust overrun burble on mStallion 2.0T petrol
    if (!isDiesel && boost > 0.65) {
      for (let i = 0; i < 2; i++) {
        const t = now + 0.06 + i * 0.11;
        const osc = this.ctx.createOscillator();
        const og = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(95 + i * 18, t);
        osc.frequency.exponentialRampToValueAtTime(36, t + 0.075);
        og.gain.setValueAtTime(0.09 * intensity, t);
        og.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
        osc.connect(og);
        og.connect(this.exteriorBus);
        osc.start(t);
        osc.stop(t + 0.09);
      }
    }
  }

  public update(state: PhysicsState, gas: number): void {
    if (!this.initialized || !this.ctx || !this.engineMasterGain) return;
    const now = this.ctx.currentTime;
    const dt = Math.max(0, Math.min(0.1, now - this.lastUpdateTime));
    this.lastUpdateTime = now;
    if (this.blowoffCooldown > 0) this.blowoffCooldown -= dt;

    const isDiesel = this.engineType === 'diesel';
    const isBonnet = this.cameraMode === 'bonnet' || this.cameraMode === 'bumper';
    const absSpeed = Math.abs(state.speedKmh);

    if (state.engineRunning || state.cranking) {
      const rpm = Math.max(220, state.rpm);
      const maxRef = isDiesel ? 5300 : 6600;
      const rpmNorm = Math.min(1, rpm / maxRef);
      const firingHz = rpm / 30; // 4-cylinder 4-stroke: 2 firings per crank rev
      const playbackRate = rpm / BASE_RPM;

      // Crossfade off-load vs on-load combustion waveform seamlessly
      const biteLoad = state.inBiteZone && state.gear !== 'N' ? 0.32 : 0;
      const load = state.cranking ? 0.15 : Math.min(1, gas * 0.92 + biteLoad);

      this.offLoadSrc?.playbackRate.setTargetAtTime(playbackRate, now, 0.02);
      this.onLoadSrc?.playbackRate.setTargetAtTime(playbackRate, now, 0.02);
      this.offLoadGain?.gain.setTargetAtTime(Math.max(0.12, 1 - load * 0.82), now, 0.03);
      this.onLoadGain?.gain.setTargetAtTime(load * 0.98, now, 0.03);

      // Deep sub-bass pulse locked to firing order (1st & 2nd harmonic)
      this.subOsc?.frequency.setTargetAtTime(Math.max(28, firingHz), now, 0.02);
      this.subGain?.gain.setTargetAtTime(
        state.cranking ? 0.08 : (isDiesel ? 0.14 : 0.1) * (0.65 + load * 0.55) * (1 - rpmNorm * 0.25),
        now,
        0.03
      );

      // Exhaust resonant pipe formants shift subtly with exhaust velocity & load
      this.exhaustFormant1?.frequency.setTargetAtTime(
        (isDiesel ? 96 : 112) + rpmNorm * 52 + load * 16,
        now,
        0.04
      );
      this.exhaustFormant2?.frequency.setTargetAtTime(
        (isDiesel ? 245 : 310) + rpmNorm * 220 + load * 65,
        now,
        0.04
      );
      const lpFreq = state.cranking
        ? 280
        : (isDiesel ? 290 : 360) +
          rpmNorm * (isDiesel ? 1350 : 2100) +
          load * (isDiesel ? 750 : 1100);
      this.engineLowpass?.frequency.setTargetAtTime(lpFreq, now, 0.03);

      const masterEngVol = state.cranking
        ? 0.2
        : (isDiesel ? 0.28 : 0.24) + rpmNorm * 0.22 + load * 0.18 + (isBonnet ? 0.05 : 0);
      this.engineMasterGain.gain.setTargetAtTime(masterEngVol, now, 0.03);

      // Mechanical diesel injector clatter / petrol valvetrain tick
      this.clatterPulseOsc?.frequency.setTargetAtTime(firingHz, now, 0.02);
      this.clatterFilter?.frequency.setTargetAtTime(
        isDiesel ? 1120 + rpmNorm * 450 : 2050 + rpmNorm * 650,
        now,
        0.04
      );
      const clatterVol = state.cranking
        ? 0.015
        : isDiesel
          ? (0.045 + load * 0.032) * (1 - rpmNorm * 0.25) * (isBonnet ? 1.35 : 1)
          : (0.016 + load * 0.014) * (isBonnet ? 1.4 : 1);
      this.clatterGain?.gain.setTargetAtTime(clatterVol, now, 0.035);

      // Throttle-linked air intake roar
      this.intakeFilter?.frequency.setTargetAtTime(
        260 + rpmNorm * 580 + load * 320,
        now,
        0.04
      );
      this.intakeGain?.gain.setTargetAtTime(
        load * (0.09 + rpmNorm * 0.14) * (isBonnet ? 1.4 : 1),
        now,
        0.035
      );

      // Turbocharger spool & compressor air hiss
      const boost = state.turboBoost || 0;
      this.turboOsc?.frequency.setTargetAtTime(
        (isDiesel ? 1350 : 1550) + boost * 1350 + rpmNorm * 420,
        now,
        0.04
      );
      this.turboOscGain?.gain.setTargetAtTime(
        boost * boost * (isDiesel ? 0.017 : 0.014) * (isBonnet ? 1.35 : 1),
        now,
        0.04
      );
      this.turboHissFilter?.frequency.setTargetAtTime(2400 + boost * 2200, now, 0.04);
      this.turboHissGain?.gain.setTargetAtTime(
        boost * (isDiesel ? 0.02 : 0.026) * (isBonnet ? 1.3 : 1),
        now,
        0.04
      );

      // Detect crisp throttle lift-off on boost -> turbo blow-off whoosh!
      if (
        state.engineRunning &&
        this.prevGas > 0.45 &&
        gas < 0.14 &&
        this.prevBoost > 0.42 &&
        this.blowoffCooldown <= 0
      ) {
        this.blowoffCooldown = 0.65;
        this.playTurboBlowoff(this.prevBoost);
      }
      this.prevGas = gas;
      this.prevBoost = boost;

      // Subtle transmission whine in Reverse (classic straight-cut spur gear) & low 1st
      const inReverse = state.gear === 'R' && state.clutchEngagement > 0.25 && absSpeed > 1.5;
      const inFirst = state.gear === '1' && state.clutchEngagement > 0.5 && absSpeed > 8;
      if (inReverse || inFirst) {
        const whineFreq = inReverse ? 420 + absSpeed * 38 : 340 + absSpeed * 22;
        const whineVol = inReverse
          ? Math.min(0.045, absSpeed * 0.0022)
          : Math.min(0.016, (absSpeed - 8) * 0.00055);
        this.gearWhineOsc?.frequency.setTargetAtTime(whineFreq, now, 0.03);
        this.gearWhineGain?.gain.setTargetAtTime(whineVol, now, 0.04);
      } else {
        this.gearWhineGain?.gain.setTargetAtTime(0, now, 0.05);
      }

      // Lugging / clutch bite shudder
      const shudder = state.shudderIntensity;
      this.lugOsc?.frequency.setTargetAtTime(22 + shudder * 16, now, 0.03);
      this.lugGain?.gain.setTargetAtTime(shudder * 0.13, now, 0.03);
    } else {
      this.engineMasterGain.gain.setTargetAtTime(0, now, 0.05);
      this.subGain?.gain.setTargetAtTime(0, now, 0.05);
      this.clatterGain?.gain.setTargetAtTime(0, now, 0.05);
      this.intakeGain?.gain.setTargetAtTime(0, now, 0.05);
      this.turboOscGain?.gain.setTargetAtTime(0, now, 0.05);
      this.turboHissGain?.gain.setTargetAtTime(0, now, 0.05);
      this.gearWhineGain?.gain.setTargetAtTime(0, now, 0.05);
      this.lugGain?.gain.setTargetAtTime(0, now, 0.05);
      this.prevGas = 0;
      this.prevBoost = 0;
    }

    // Tire-on-asphalt rolling hum
    const speedRatio = Math.min(1, absSpeed / 130);
    const roadVol = Math.pow(speedRatio, 1.15) * (this.weather === 'rain' ? 0.34 : 0.25);
    this.roadFilter?.frequency.setTargetAtTime(160 + absSpeed * 5.2, now, 0.06);
    this.roadGain?.gain.setTargetAtTime(roadVol, now, 0.06);

    // Loose gravel shoulder crunch
    const gravel = (state.offroad || 0) * Math.min(1, absSpeed / 40);
    this.gravelFilter?.frequency.setTargetAtTime(820 + absSpeed * 8, now, 0.05);
    this.gravelGain?.gain.setTargetAtTime(gravel * 0.13, now, 0.05);

    // Aerodynamic wind rush above ~30 km/h
    const windRatio = Math.max(0, (absSpeed - 26) / 115);
    const windVol = Math.min(0.28, windRatio * windRatio * (isBonnet ? 0.36 : 0.24));
    this.windFilter?.frequency.setTargetAtTime(360 + absSpeed * 9.5, now, 0.06);
    this.windGain?.gain.setTargetAtTime(windVol, now, 0.06);

    // Rain & wet tire spray ambience
    const raining = this.weather === 'rain' && (state.engineRunning || absSpeed > 0.1 || this.enabled);
    if (raining && state.elapsedSec >= 0) {
      const wetSpray = Math.min(0.18, (absSpeed / 110) * 0.18);
      this.rainFilter?.frequency.setTargetAtTime(2200 + absSpeed * 12, now, 0.08);
      this.rainGain?.gain.setTargetAtTime(0.08 + wetSpray, now, 0.1);
    } else {
      this.rainGain?.gain.setTargetAtTime(0, now, 0.1);
    }

    // Subtle brake pad friction whisper when braking at speed
    const brakeWhisper =
      state.braking && absSpeed > 4 ? Math.min(0.032, (absSpeed / 90) * 0.032) : 0;
    this.brakeGain?.gain.setTargetAtTime(brakeWhisper, now, 0.04);

    // Tire squeal / guardrail scrape
    let squealLevel = Math.max(
      state.wheelSpin * 0.85,
      state.absActive ? 0.45 : 0,
      (state.tireSlip || 0) * 0.9
    );
    let squealFreq = 1280 + squealLevel * 380;
    if (state.scraping) {
      squealLevel = Math.max(squealLevel, 0.85);
      squealFreq = 2550;
    }
    this.squealGain?.gain.setTargetAtTime(squealLevel * 0.09, now, 0.03);
    this.squealFilter?.frequency.setTargetAtTime(squealFreq, now, 0.04);
  }

  public silenceAmbient(): void {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.engineMasterGain?.gain.setTargetAtTime(0, now, 0.05);
    this.subGain?.gain.setTargetAtTime(0, now, 0.05);
    this.clatterGain?.gain.setTargetAtTime(0, now, 0.05);
    this.intakeGain?.gain.setTargetAtTime(0, now, 0.05);
    this.turboOscGain?.gain.setTargetAtTime(0, now, 0.05);
    this.turboHissGain?.gain.setTargetAtTime(0, now, 0.05);
    this.gearWhineGain?.gain.setTargetAtTime(0, now, 0.05);
    this.lugGain?.gain.setTargetAtTime(0, now, 0.05);
    this.roadGain?.gain.setTargetAtTime(0, now, 0.05);
    this.gravelGain?.gain.setTargetAtTime(0, now, 0.05);
    this.windGain?.gain.setTargetAtTime(0, now, 0.05);
    this.rainGain?.gain.setTargetAtTime(0, now, 0.08);
    this.brakeGain?.gain.setTargetAtTime(0, now, 0.05);
    this.squealGain?.gain.setTargetAtTime(0, now, 0.05);
  }

  /** Realistic impact thud + sheet-metal crunch; scaled by crash severity. */
  public playCrash(severity: number): void {
    this.unlock();
    if (!this.ctx || !this.exteriorBus || !this.whiteBuf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const amount = Math.min(1, 0.38 + severity * 0.075);

    // Sub chassis impact thud
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(118, now);
    thud.frequency.exponentialRampToValueAtTime(25, now + 0.38);
    thudGain.gain.setValueAtTime(0.55 * amount, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    thud.connect(thudGain);
    thudGain.connect(this.exteriorBus);
    thud.start(now);
    thud.stop(now + 0.44);

    // Metallic body crunch
    const src = ctx.createBufferSource();
    src.buffer = this.whiteBuf;
    const flt = ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(1150, now);
    flt.frequency.exponentialRampToValueAtTime(520, now + 0.42);
    flt.Q.value = 0.85;
    const crunchGain = ctx.createGain();
    crunchGain.gain.setValueAtTime(0.42 * amount, now);
    crunchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    src.connect(flt);
    flt.connect(crunchGain);
    crunchGain.connect(this.exteriorBus);
    src.start(now);
    src.stop(now + 0.46);
  }

  /** Commanding dual-tone SUV trumpet horn (402 Hz + 506 Hz through brass horn formants). */
  public setHorn(on: boolean): void {
    if (on) {
      this.unlock();
      if (!this.ctx || !this.exteriorBus || this.hornNodes) return;
      const ctx = this.ctx;
      const now = ctx.currentTime;

      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      gain.gain.linearRampToValueAtTime(0.24, now + 0.025);

      // Acoustic horn-bell formant shaping
      const peak = ctx.createBiquadFilter();
      peak.type = 'peaking';
      peak.frequency.value = 1280;
      peak.Q.value = 1.6;
      peak.gain.value = 6.0;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2900;
      lp.Q.value = 0.9;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 280;

      hp.connect(peak);
      peak.connect(lp);
      lp.connect(gain);
      gain.connect(this.exteriorBus);

      const oscs: OscillatorNode[] = [];
      for (const freq of [402, 506]) {
        const saw = ctx.createOscillator();
        saw.type = 'sawtooth';
        saw.frequency.setValueAtTime(freq * 0.985, now);
        saw.frequency.linearRampToValueAtTime(freq, now + 0.03);
        const sg = ctx.createGain();
        sg.gain.value = 0.52;
        saw.connect(sg);
        sg.connect(hp);
        saw.start(now);
        oscs.push(saw);

        const tri = ctx.createOscillator();
        tri.type = 'triangle';
        tri.frequency.value = freq * 2;
        const tg = ctx.createGain();
        tg.gain.value = 0.18;
        tri.connect(tg);
        tg.connect(hp);
        tri.start(now);
        oscs.push(tri);
      }

      this.hornNodes = { oscs, gain };
    } else if (this.hornNodes && this.ctx) {
      const nodes = this.hornNodes;
      this.hornNodes = null;
      const now = this.ctx.currentTime;
      nodes.gain.gain.setTargetAtTime(0.0001, now, 0.025);
      nodes.oscs.forEach((o) => o.stop(now + 0.18));
    }
  }

  public playStarter(): void {
    this.unlock();
    if (!this.ctx || !this.exteriorBus || !this.interiorBus) return;
    const now = this.ctx.currentTime;

    // Solenoid click inside cabin
    const click = this.ctx.createOscillator();
    const cg = this.ctx.createGain();
    click.type = 'square';
    click.frequency.setValueAtTime(620, now);
    click.frequency.exponentialRampToValueAtTime(140, now + 0.02);
    cg.gain.setValueAtTime(0.09, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
    click.connect(cg);
    cg.connect(this.interiorBus);
    click.start(now);
    click.stop(now + 0.03);

    // Heavy SUV starter motor compression pulses
    for (let i = 0; i < 4; i++) {
      const t = now + 0.02 + i * 0.132;
      const osc = this.ctx.createOscillator();
      const whine = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(118, t);
      osc.frequency.exponentialRampToValueAtTime(74, t + 0.095);

      whine.type = 'triangle';
      whine.frequency.setValueAtTime(520, t);
      whine.frequency.exponentialRampToValueAtTime(340, t + 0.095);
      const wg = this.ctx.createGain();
      wg.gain.value = 0.25;

      const flt = this.ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = 390;
      flt.Q.value = 1.9;

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.2, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.115);

      osc.connect(flt);
      whine.connect(wg);
      wg.connect(flt);
      flt.connect(gain);
      gain.connect(this.exteriorBus);
      osc.start(t);
      whine.start(t);
      osc.stop(t + 0.125);
      whine.stop(t + 0.125);
    }
  }

  public playEngineCatch(): void {
    if (!this.ctx || !this.exteriorBus || !this.pinkBuf) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(48, now);
    osc.frequency.exponentialRampToValueAtTime(86, now + 0.13);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.42);

    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = 320;

    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.07);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);

    osc.connect(flt);
    flt.connect(gain);
    gain.connect(this.exteriorBus);
    osc.start(now);
    osc.stop(now + 0.46);

    // Soft exhaust ignition puff
    const puff = this.ctx.createBufferSource();
    puff.buffer = this.pinkBuf;
    const pf = this.ctx.createBiquadFilter();
    pf.type = 'lowpass';
    pf.frequency.value = 480;
    const pg = this.ctx.createGain();
    pg.gain.setValueAtTime(0.01, now);
    pg.gain.linearRampToValueAtTime(0.26, now + 0.06);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    puff.connect(pf);
    pf.connect(pg);
    pg.connect(this.exteriorBus);
    puff.start(now);
    puff.stop(now + 0.38);
  }

  public playStall(): void {
    if (!this.ctx || !this.exteriorBus) return;
    const now = this.ctx.currentTime;

    // Dual diesel/SUV engine-mount shudder thump as flywheel stops dead
    [0, 0.11].forEach((offset, idx) => {
      if (!this.ctx || !this.exteriorBus) return;
      const t = now + offset;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 0 ? 78 : 54, t);
      osc.frequency.exponentialRampToValueAtTime(22, t + 0.22);
      gain.gain.setValueAtTime(idx === 0 ? 0.34 : 0.18, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      osc.connect(gain);
      gain.connect(this.exteriorBus);
      osc.start(t);
      osc.stop(t + 0.27);
    });
  }

  public playShiftClick(toNeutral: boolean): void {
    this.unlock();
    if (!this.ctx || !this.interiorBus || !this.pinkBuf) return;
    const now = this.ctx.currentTime;

    // Tactile solid cable-linkage detent thud + leather boot brush
    const clicks = toNeutral ? [0] : [0, 0.048];
    clicks.forEach((offset, idx) => {
      if (!this.ctx || !this.interiorBus || !this.pinkBuf) return;
      const t = now + offset;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 0 ? 270 : 175, t);
      osc.frequency.exponentialRampToValueAtTime(58, t + 0.048);
      gain.gain.setValueAtTime(idx === 0 ? 0.16 : 0.24, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.062);
      osc.connect(gain);
      gain.connect(this.interiorBus);
      osc.start(t);
      osc.stop(t + 0.068);

      const tap = this.ctx.createBufferSource();
      tap.buffer = this.pinkBuf;
      const tf = this.ctx.createBiquadFilter();
      tf.type = 'bandpass';
      tf.frequency.value = idx === 0 ? 1100 : 750;
      tf.Q.value = 2.0;
      const tg = this.ctx.createGain();
      tg.gain.setValueAtTime(0.11, t);
      tg.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
      tap.connect(tf);
      tf.connect(tg);
      tg.connect(this.interiorBus);
      tap.start(t);
      tap.stop(t + 0.035);
    });
  }

  public playGearGrind(): void {
    this.unlock();
    if (!this.ctx || !this.interiorBus || !this.whiteBuf) return;
    const now = this.ctx.currentTime;

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const flt = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(145, now);
    osc1.frequency.linearRampToValueAtTime(92, now + 0.28);

    osc2.type = 'square';
    osc2.frequency.setValueAtTime(382, now);
    osc2.frequency.linearRampToValueAtTime(255, now + 0.28);

    const grit = this.ctx.createBufferSource();
    grit.buffer = this.whiteBuf;
    const gg = this.ctx.createGain();
    gg.gain.value = 0.22;

    flt.type = 'bandpass';
    flt.frequency.value = 980;
    flt.Q.value = 2.6;

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.setValueAtTime(0.18, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.31);

    osc1.connect(flt);
    osc2.connect(flt);
    grit.connect(gg);
    gg.connect(flt);
    flt.connect(gain);
    gain.connect(this.interiorBus);

    osc1.start(now);
    osc2.start(now);
    grit.start(now);
    osc1.stop(now + 0.32);
    osc2.stop(now + 0.32);
    grit.stop(now + 0.32);
  }

  public playHandbrake(engaged: boolean): void {
    this.unlock();
    if (!this.ctx || !this.interiorBus) return;
    const now = this.ctx.currentTime;

    if (engaged) {
      // Crisp 5-tooth mechanical pawl ratchet
      for (let i = 0; i < 5; i++) {
        const t = now + i * 0.026;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(980 + i * 95, t);
        osc.frequency.exponentialRampToValueAtTime(320, t + 0.018);
        const flt = this.ctx.createBiquadFilter();
        flt.type = 'bandpass';
        flt.frequency.value = 1800;
        flt.Q.value = 1.8;
        gain.gain.setValueAtTime(0.12, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.022);
        osc.connect(flt);
        flt.connect(gain);
        gain.connect(this.interiorBus);
        osc.start(t);
        osc.stop(t + 0.025);
      }
    } else {
      // Button click + lever drop thud
      const btn = this.ctx.createOscillator();
      const bg = this.ctx.createGain();
      btn.type = 'triangle';
      btn.frequency.setValueAtTime(920, now);
      btn.frequency.exponentialRampToValueAtTime(280, now + 0.02);
      bg.gain.setValueAtTime(0.09, now);
      bg.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
      btn.connect(bg);
      bg.connect(this.interiorBus);
      btn.start(now);
      btn.stop(now + 0.03);

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(210, now + 0.035);
      osc.frequency.exponentialRampToValueAtTime(60, now + 0.095);
      gain.gain.setValueAtTime(0.18, now + 0.035);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(gain);
      gain.connect(this.interiorBus);
      osc.start(now + 0.035);
      osc.stop(now + 0.115);
    }
  }

  public dispose(): void {
    this.setHorn(false);
    try {
      this.offLoadSrc?.stop();
      this.onLoadSrc?.stop();
    } catch {
      // ignore
    }
    try {
      this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.initialized = false;
  }
}
