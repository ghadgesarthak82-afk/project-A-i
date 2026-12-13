import {
  barrierLat,
  HARD_STRIP_M,
  LANE_W,
  MEDIAN_HALF_W,
  medianWeightAt,
  roadCenterX,
  roadCurvature,
  roadDX,
  roadElevation,
  roadHalfWidth,
  roadSliceZ,
  roadSlope,
} from './road';
import {
  CarSpec,
  ControlInputs,
  Gear,
  PhysicsState,
  TrafficSide,
  TripStats,
  WeatherMode,
} from './types';

export interface PhysicsCallbacks {
  onStall?: (reason: string) => void;
  onGrind?: (reason: string) => void;
  onShift?: (from: Gear, to: Gear) => void;
  onStarterCrank?: () => void;
  onEngineStart?: () => void;
  onEngineStop?: () => void;
  onCrash?: (severity: number, kind: 'barrier' | 'vehicle') => void;
  onFeedback?: (text: string, tone: 'info' | 'good' | 'warn' | 'error') => void;
}

export const CAR_HALF_W = 0.96;
export const CAR_HALF_L = 2.33;

const WHEELBASE = 2.75;
const G = 9.81;
const FIXED_DT = 1 / 240;
const DRIVETRAIN_EFF = 0.91;
const SHIFT_TIME = 0.55; // seconds for an automatic gear change
const SHIFT_CLUTCH_IN = 0.2; // clutch fully down for this long at the start
const SHIFT_RELEASE = 0.35; // then eased out over this long
const SHIFT_HOLD = 0.85; // seconds to stay in the new gear before considering another change

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class VehiclePhysics {
  public car: CarSpec;
  public weather: WeatherMode;
  public trafficSide: TrafficSide;
  public laneAssist: boolean;

  public state: PhysicsState;
  public stats: TripStats;
  public callbacks: PhysicsCallbacks;

  private accumulator = 0;
  private stallCooldown = 0;
  private roughCooldown = 0;
  private overRevCooldown = 0;
  private crashCooldown = 0;
  private handbrakeWarnCooldown = 0;
  private clutchHeldWarnTimer = 0;
  private clutchHeldWarnCooldown = 0;
  private offroadWarnCooldown = 0;
  private prevClutchEngagement = 1;
  private launchFeedbackGiven = false;
  private lastGearChangeTime = -10;
  private lastShiftFrom: Gear = 'N';
  private pendingShiftEval = false;
  private stallUnderRpmTimer = 0;

  constructor(
    car: CarSpec,
    weather: WeatherMode,
    trafficSide: TrafficSide,
    laneAssist: boolean,
    callbacks: PhysicsCallbacks = {}
  ) {
    this.car = car;
    this.weather = weather;
    this.trafficSide = trafficSide;
    this.laneAssist = laneAssist;
    this.callbacks = callbacks;
    this.state = this.createInitialState();
    this.stats = this.createInitialStats();
  }

  /**
   * Smooth, always-valid lane centre on our carriageway (metres from road centreline, + right).
   * Sits in the middle/cruising lane aligned with the smooth width taper of `roadHalfWidth(z)`,
   * safely clear of both the raised center concrete median and the outer guardrail.
   */
  public getLaneLateral(z: number): number {
    const side = this.trafficSide === 'left' ? -1 : 1;
    const med = medianWeightAt(z) * MEDIAN_HALF_W;
    const innerEdge = med + LANE_W * 0.5;
    const outerEdge = Math.max(innerEdge, roadHalfWidth(z) - HARD_STRIP_M - LANE_W * 0.5);
    // Prefer the steady fast-adjacent lane (shifts minimally across 2/4/6/8-lane changes)
    const desired = Math.min(outerEdge, med + LANE_W * 1.5);
    return side * desired;
  }

  /** Relocate cleanly onto a specific distance z along the endless highway (keeps trip counters optional). */
  public jumpTo(z: number): void {
    this.state.z = Math.max(0, z);
    this.recover();
  }

  private createInitialState(): PhysicsState {
    const z = 0;
    const roadAngle = Math.atan(roadDX(z));
    const lateral = this.getLaneLateral(z);
    return {
      x: roadCenterX(z) + lateral / Math.cos(roadAngle),
      z,
      y: roadElevation(z),
      heading: roadAngle,
      speedMs: 0,
      speedKmh: 0,
      accelMs2: 0,
      slopeRad: 0,
      slopePercent: 0,

      lateral,
      roadAngle,
      offroad: 0,
      scraping: false,

      steerInput: 0,
      steerAngle: 0,
      yawRate: 0,
      latAccel: 0,
      tireSlip: 0,

      engineRunning: true,
      cranking: false,
      crankTimer: 0,
      stalled: false,
      rpm: this.car.idleRpm,
      gear: 'N',
      clutchEngagement: 1,
      clutchLocked: false,
      biteMeter: 0,
      inBiteZone: false,
      clutchSlipRpm: 0,
      clutchTemp: 0,
      turboBoost: 0,
      wheelSpin: 0,
      absActive: false,
      handbrakeDrag: false,
      shiftAnim: 0,

      pitchOffset: 0,
      rollOffset: 0,
      shudderIntensity: 0,
      wheelAngle: 0,
      braking: false,
      reversing: false,

      elapsedSec: 0,
      tripM: 0,
      fuelUsedL: 0,
    };
  }

  private createInitialStats(): TripStats {
    return {
      stalls: 0,
      grinds: 0,
      collisions: 0,
      smoothShifts: 0,
      totalShifts: 0,
      maxSpeedKmh: 0,
    };
  }

  private resetTimers(): void {
    this.accumulator = 0;
    this.stallCooldown = 0;
    this.roughCooldown = 0;
    this.overRevCooldown = 0;
    this.crashCooldown = 0;
    this.handbrakeWarnCooldown = 0;
    this.clutchHeldWarnTimer = 0;
    this.clutchHeldWarnCooldown = 0;
    this.offroadWarnCooldown = 0;
    this.prevClutchEngagement = 1;
    this.lastGearChangeTime = -10;
    this.lastShiftFrom = 'N';
    this.pendingShiftEval = false;
    this.stallUnderRpmTimer = 0;
    this.autoShiftTimer = 0;
    this.autoClutch = 0;
    this.autoHold = 0;
  }

  /** Start a brand new trip from the beginning of the road. */
  public newTrip(car?: CarSpec): void {
    if (car) this.car = car;
    this.resetTimers();
    this.launchFeedbackGiven = false;
    this.state = this.createInitialState();
    this.stats = this.createInitialStats();
  }

  /** Put the car back in its lane where it currently is, stopped in neutral. Trip data is kept. */
  public recover(car?: CarSpec): void {
    if (car) this.car = car;
    this.resetTimers();
    const s = this.state;
    const z = Math.max(0, s.z);
    const roadAngle = Math.atan(roadDX(z));
    const lateral = this.getLaneLateral(z);
    const cosA = Math.cos(roadAngle);
    const sinA = Math.sin(roadAngle);
    s.x = roadCenterX(z) + lateral * cosA;
    s.z = z - lateral * sinA;
    s.y = roadElevation(z);
    s.heading = roadAngle;
    s.roadAngle = roadAngle;
    s.lateral = lateral;
    const sl = roadSlope(z);
    s.slopeRad = Math.atan(sl);
    s.slopePercent = sl * 100;
    s.speedMs = 0;
    s.speedKmh = 0;
    s.accelMs2 = 0;
    s.steerInput = 0;
    s.steerAngle = 0;
    s.yawRate = 0;
    s.latAccel = 0;
    s.tireSlip = 0;
    s.offroad = 0;
    s.scraping = false;
    s.gear = 'N';
    s.engineRunning = true;
    s.cranking = false;
    s.stalled = false;
    s.rpm = this.car.idleRpm;
    s.turboBoost = 0;
    s.wheelSpin = 0;
    s.pitchOffset = 0;
    s.rollOffset = 0;
    s.shudderIntensity = 0;
    s.clutchTemp = 0;
  }

  public triggerStartStop(clutchPedal: number): boolean {
    if (this.state.engineRunning) {
      this.state.engineRunning = false;
      this.state.cranking = false;
      this.state.stalled = false;
      this.callbacks.onEngineStop?.();
      this.callbacks.onFeedback?.('Engine switched off', 'info');
      return false;
    }

    if (this.state.cranking) return true;

    if (this.state.gear !== 'N' && clutchPedal < 0.62) {
      this.state.shudderIntensity = 0.85;
      this.state.pitchOffset -= 0.016;
      this.callbacks.onGrind?.('Press Clutch or shift to N to start!');
      this.callbacks.onFeedback?.('Press Clutch or shift to N to start!', 'warn');
      return false;
    }

    this.state.cranking = true;
    this.state.crankTimer = 0.56;
    this.state.stalled = false;
    this.stallUnderRpmTimer = 0;
    this.callbacks.onStarterCrank?.();
    return true;
  }

  public requestGear(target: Gear, clutchPedal: number, gasPedal: number): boolean {
    const current = this.state.gear;
    if (target === current) return true;

    if (target !== 'N' && this.car.gearRatios[target] === undefined) {
      return false;
    }

    if (target === 'N') {
      const underHeavyLoad =
        this.state.engineRunning &&
        clutchPedal < 0.32 &&
        gasPedal > 0.5 &&
        Math.abs(this.state.speedMs) > 2.0;

      if (underHeavyLoad) {
        this.callbacks.onGrind?.('Lift gas or press Clutch to leave gear!');
        this.callbacks.onFeedback?.('Under load! Press Clutch to leave gear', 'warn');
        return false;
      }

      this.state.gear = 'N';
      this.state.shiftAnim = 0.85;
      this.callbacks.onShift?.(current, 'N');
      return true;
    }

    if (clutchPedal < 0.48 && this.state.engineRunning) {
      this.stats.grinds += 1;
      this.state.shudderIntensity = Math.max(this.state.shudderIntensity, 0.72);
      this.state.shiftAnim = 0.6;
      this.callbacks.onGrind?.('GEAR GRIND! Hold Clutch before shifting');
      this.callbacks.onFeedback?.('GEAR GRIND! Hold Clutch (Shift) then press Numpad 1–6', 'error');
      return false;
    }

    if (target === 'R' && this.state.speedKmh > 4.5) {
      this.stats.grinds += 1;
      this.state.shudderIntensity = Math.max(this.state.shudderIntensity, 0.8);
      this.callbacks.onGrind?.('Stop completely before shifting into R!');
      this.callbacks.onFeedback?.('Stop before shifting into Reverse!', 'error');
      return false;
    }

    if (target !== 'R' && this.state.speedKmh < -5.5) {
      this.stats.grinds += 1;
      this.state.shudderIntensity = Math.max(this.state.shudderIntensity, 0.8);
      this.callbacks.onGrind?.('Stop before shifting from Reverse!');
      this.callbacks.onFeedback?.('Stop before shifting into a forward gear!', 'error');
      return false;
    }

    this.lastShiftFrom = current;
    this.state.gear = target;
    this.state.shiftAnim = 1.0;
    this.stats.totalShifts += 1;
    this.lastGearChangeTime = this.state.elapsedSec;
    this.pendingShiftEval = current !== 'N' || Math.abs(this.state.speedKmh) > 6;
    this.callbacks.onShift?.(current, target);
    return true;
  }

  /** Called by the barrier check and by the traffic system when the car hits something. */
  public registerCollision(severity: number, kind: 'barrier' | 'vehicle'): void {
    const s = this.state;
    s.shudderIntensity = Math.max(s.shudderIntensity, clamp(0.45 + severity * 0.08, 0, 1));
    s.pitchOffset -= clamp(severity * 0.004, 0, 0.04);
    if (this.crashCooldown > 0) return;
    this.crashCooldown = 0.9;
    this.stats.collisions += 1;
    this.callbacks.onCrash?.(severity, kind);

    const kmh = Math.max(1, Math.round(severity * 3.6));
    if (severity > 10 && s.engineRunning) {
      s.engineRunning = false;
      s.cranking = false;
      s.stalled = true;
      s.rpm = 0;
      this.callbacks.onFeedback?.(
        'HEAVY CRASH! Engine cut out — press Clutch and START again',
        'error'
      );
    } else if (kind === 'barrier') {
      if (severity > 3) {
        this.callbacks.onFeedback?.(`CRASH! Hit the guardrail (${kmh} km/h impact)`, 'error');
      } else {
        this.callbacks.onFeedback?.('Scraped the guardrail — steer back into your lane', 'warn');
      }
    } else {
      this.callbacks.onFeedback?.(`COLLISION with traffic! (${kmh} km/h impact)`, 'error');
    }
  }

  /**
   * Net crankshaft torque at full throttle. Strong low-end and a broad flat turbo plateau
   * so the SUV pulls properly at everyday revs (1,100–2,600 RPM).
   */
  private getEngineFullLoadTorque(rpm: number, boost: number): number {
    const { peakTorqueNm, torquePlateauStart, torquePlateauEnd, maxRpm, engineType } = this.car;
    if (rpm < 280 || rpm > maxRpm + 350) return 0;

    let factor: number;
    const lowStart = engineType === 'diesel' ? 550 : 620;
    const baseLow = engineType === 'diesel' ? 0.62 : 0.56;

    if (rpm < torquePlateauStart) {
      const t = clamp((rpm - lowStart) / Math.max(300, torquePlateauStart - lowStart), 0, 1);
      factor = baseLow + (1 - baseLow) * Math.sin(t * Math.PI * 0.5);
    } else if (rpm <= torquePlateauEnd) {
      factor = 1.0;
    } else {
      const t = clamp((rpm - torquePlateauEnd) / Math.max(600, maxRpm - torquePlateauEnd), 0, 1);
      factor = 1.0 - (engineType === 'diesel' ? 0.42 : 0.34) * t * t;
    }

    return peakTorqueNm * factor * (0.94 + 0.08 * boost);
  }

  /** Progressive clutch curve with no dead band inside the bite zone. */
  private computeClutchEngagement(clutchPedal: number): {
    engagement: number;
    inBiteZone: boolean;
  } {
    const { biteStart, biteEnd } = this.car;
    if (clutchPedal >= biteStart) return { engagement: 0, inBiteZone: false };
    if (clutchPedal <= biteEnd) return { engagement: 1, inBiteZone: false };
    const u = (biteStart - clutchPedal) / (biteStart - biteEnd);
    return { engagement: clamp(0.24 * u + 0.76 * u * u, 0, 1), inBiteZone: true };
  }

  public update(frameDt: number, inputs: ControlInputs): void {
    this.accumulator += Math.min(frameDt, 0.05);
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < 32) {
      this.step(FIXED_DT, inputs);
      this.accumulator -= FIXED_DT;
      steps++;
    }
  }

  /** Desired gear for the current speed & throttle demand (cruises low, revs high to 250+ km/h on full gas). */
  private gearForSpeed(kmh: number, gasInput: number): Gear {
    const car = this.car;
    const cruiseRpm = car.engineType === 'diesel' ? 2050 : 2300;
    const sportRpm = car.redlineRpm * 0.78;
    const targetRpm = lerp(cruiseRpm, sportRpm, clamp(gasInput, 0, 1));
    let best: Gear = '1';
    let bestDiff = Infinity;
    for (const g of ['1', '2', '3', '4', '5', '6'] as Exclude<Gear, 'N' | 'R'>[]) {
      const ratio = car.gearRatios[g];
      if (ratio === undefined) continue;
      const rpm = ((kmh / 3.6) / car.wheelRadiusM) * ratio * car.finalDrive * (60 / (2 * Math.PI));
      const diff = Math.abs(rpm - targetRpm) + (rpm > car.redlineRpm * 0.96 ? 1800 : 0);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = g;
      }
    }
    return best;
  }

  private autoShiftTimer = 0;
  private autoClutch = 0;

  /** State machine used only while lane assist is on: clutch in → change gear → clutch out. */
  private autoGearbox(gasInput: number, assistBrake: number): { clutch: number; gas: number } {
    const s = this.state;
    const kmh = Math.abs(s.speedKmh);

    if (kmh < 6) {
      // Hold full clutch while parked/stopping; slip smoothly into the bite zone as soon as throttle is pressed
      const targetLaunchClutch = gasInput > 0.08 ? lerp(0.54, 0.12, kmh / 6) : 0.92;
      this.autoClutch += (targetLaunchClutch - this.autoClutch) * Math.min(1, FIXED_DT * 8);
    }

    const want = this.gearForSpeed(kmh, gasInput);
    const shiftDue = s.engineRunning && this.autoShiftTimer <= 0 && this.autoHold <= 0 && want !== s.gear;
    if (shiftDue) {
      this.autoShiftTimer = SHIFT_TIME;
      this.autoHold = SHIFT_HOLD;
      this.autoTarget = want;
    }
    if (this.autoHold > 0) this.autoHold -= FIXED_DT;

    if (this.autoShiftTimer > 0) {
      this.autoShiftTimer -= FIXED_DT;
      const t = SHIFT_TIME - this.autoShiftTimer; // time since the shift began
      if (t >= SHIFT_CLUTCH_IN && s.gear !== this.autoTarget) {
        this.requestGear(this.autoTarget, 1, 0);
      }
      this.autoClutch =
        t < SHIFT_CLUTCH_IN ? 1 : Math.max(0, 1 - (t - SHIFT_CLUTCH_IN) / SHIFT_RELEASE);
    } else if (kmh >= 6) {
      // Nothing to change: keep the clutch released, but slip it slightly when crawling
      this.autoClutch = kmh < 12 ? 0.45 : 0;
    }

    return { clutch: this.autoClutch, gas: clamp(gasInput * (1 - assistBrake), 0, 1) };
  }

  private autoHold = 0; // counts down after each change, during which no new change starts
  private autoTarget: Gear = '1';

  private step(dt: number, inputs: ControlInputs): void {
    const s = this.state;
    const car = this.car;

    s.elapsedSec += dt;

    if (this.stallCooldown > 0) this.stallCooldown -= dt;
    if (this.roughCooldown > 0) this.roughCooldown -= dt;
    if (this.overRevCooldown > 0) this.overRevCooldown -= dt;
    if (this.crashCooldown > 0) this.crashCooldown -= dt;
    if (this.handbrakeWarnCooldown > 0) this.handbrakeWarnCooldown -= dt;
    if (this.clutchHeldWarnCooldown > 0) this.clutchHeldWarnCooldown -= dt;
    if (this.offroadWarnCooldown > 0) this.offroadWarnCooldown -= dt;

    if (s.shiftAnim > 0) s.shiftAnim = Math.max(0, s.shiftAnim - dt * 2.4);

    // ---- Lane assist driving aids (only when lane assist is switched on) ----
    // 1. Speed control: look ahead and brake for bends and lane changes that are too tight
    //    for the current speed, the way a careful driver would.
    let assistBrake = 0;
    if (this.laneAssist && s.speedMs > 0.4) {
      const grip = (this.weather === 'rain' ? 0.68 : 0.98) * G * 0.6; // comfortable cornering, m/s²
      const braking = 4.0; // comfortable deceleration, m/s²
      let safeV = Infinity;
      for (const ahead of [20, 45, 70, 95]) {
        const zz = s.z + ahead;
        const bendV = Math.sqrt(grip / Math.max(1e-4, Math.abs(roadCurvature(zz))));
        // A lane change is itself a curve: moving `shift` metres sideways over `run` metres.
        // Sample the shift across the whole distance we can still brake over.
        const run = Math.max(30, ahead);
        const shift = Math.abs(this.getLaneLateral(zz + run) - this.getLaneLateral(zz));
        const shiftV = shift > 0.05 ? Math.sqrt((grip * run * run) / (2 * shift)) : Infinity;
        const limit = Math.min(bendV, shiftV);
        // Fastest we can go now and still slow down to `limit` within `ahead` metres
        safeV = Math.min(safeV, Math.sqrt(limit * limit + 2 * braking * ahead));
      }
      const over = Math.abs(s.speedMs) - safeV;
      if (over > 0.3) assistBrake = clamp(over / 5, 0.2, 1);
    }

    // 2. Gears: clutch in, select the right gear, clutch out, so slowing for a hill or a bend
    //    never leaves the engine labouring in too high a gear.
    const auto = this.laneAssist ? this.autoGearbox(inputs.gas, assistBrake) : null;

    // ---- Pedals ----
    const clutchPedal = auto ? auto.clutch : clamp(inputs.clutch, 0, 1);
    const brakePedal = clamp(Math.max(inputs.brake, assistBrake), 0, 1);
    const gasPedal = auto ? auto.gas : clamp(inputs.gas * (1 - assistBrake), 0, 1);
    const handbrake = inputs.handbrake;

    s.braking = brakePedal > 0.04;
    s.reversing = s.gear === 'R';

    // ------------------------------------------------------------------
    // 1. Starter motor
    // ------------------------------------------------------------------
    if (s.cranking) {
      s.crankTimer -= dt;
      const crankPulse = Math.sin(s.crankTimer * 38) * 32;
      s.rpm += (310 + crankPulse - s.rpm) * Math.min(1, dt * 16);
      s.shudderIntensity = Math.max(s.shudderIntensity, 0.34);

      if (s.crankTimer <= 0) {
        s.cranking = false;
        s.engineRunning = true;
        s.stalled = false;
        s.rpm = car.idleRpm + 240;
        this.callbacks.onEngineStart?.();
        this.callbacks.onFeedback?.('Engine running! Press Clutch & shift to 1st', 'good');
      }
    }

    // ------------------------------------------------------------------
    // 2. Where is the car relative to the road?
    // ------------------------------------------------------------------
    const roadCx = roadCenterX(s.z);
    const roadAngle = Math.atan(roadDX(s.z));
    const cosRoad = Math.cos(roadAngle);
    s.roadAngle = roadAngle;
    s.lateral = (s.x - roadCx) * cosRoad;
    const relHeading = wrapAngle(s.heading - roadAngle);

    const sliceZ = roadSliceZ(s.x, s.z);
    const slopeAlong = roadSlope(sliceZ) * Math.cos(s.heading - roadAngle);
    s.slopeRad = Math.atan(slopeAlong);
    s.slopePercent = slopeAlong * 100;
    s.y = roadElevation(sliceZ);

    // Outer wheels leave the asphalt once the car centre is ~0.75 m from the edge
    const targetOffroad = clamp((Math.abs(s.lateral) + 0.75 - roadHalfWidth(sliceZ)) / 0.9, 0, 1);
    s.offroad += (targetOffroad - s.offroad) * Math.min(1, dt * 12);

    const surfaceMu = (this.weather === 'rain' ? 0.68 : 0.98) * (1 - 0.32 * s.offroad);

    // ------------------------------------------------------------------
    // 3. Steering and cornering (bicycle model with stable high-speed taper up to 250+ km/h)
    // ------------------------------------------------------------------
    const absV = Math.abs(s.speedMs);
    const maxSteer = 0.58 / (1 + Math.pow(absV / 7.8, 2));

    let steerCmd = clamp(inputs.steer, -1, 1);
    if (this.laneAssist) {
      if (s.speedMs > 0.4) {
        const latErr = s.lateral - this.getLaneLateral(s.z);
        const wantedCurvature =
          roadCurvature(s.z) - 0.02 * latErr - 0.3 * Math.sin(relHeading);
        steerCmd = clamp(Math.atan(wantedCurvature * WHEELBASE) / maxSteer, -1, 1);

      } else {
        steerCmd = 0;
      }
    }

    s.steerInput += (steerCmd - s.steerInput) * Math.min(1, dt * 12);
    s.steerAngle += (steerCmd * maxSteer - s.steerAngle) * Math.min(1, dt * 10);

    let yawRate = (s.speedMs * Math.tan(s.steerAngle)) / WHEELBASE;
    let latAccel = s.speedMs * yawRate;
    const maxLatAccel = surfaceMu * G * 0.9;
    let slip = 0;
    if (Math.abs(latAccel) > maxLatAccel) {
      // Front tyres run out of grip: the SUV understeers and scrubs speed
      slip = clamp((Math.abs(latAccel) - maxLatAccel) / (maxLatAccel * 0.6), 0, 1);
      const k = maxLatAccel / Math.abs(latAccel);
      yawRate *= k;
      latAccel *= k;
    }
    s.yawRate = yawRate;
    s.latAccel = latAccel;
    s.tireSlip += (slip - s.tireSlip) * Math.min(1, dt * 10);

    const corneringDrag =
      car.massKg * (Math.abs(latAccel) * Math.abs(Math.sin(s.steerAngle)) + slip * 1.6);

    // Tall SUV body rolls away from the corner
    const targetRoll = clamp(-latAccel * 0.01, -0.085, 0.085);
    s.rollOffset += (targetRoll - s.rollOffset) * Math.min(1, dt * 6);

    // ------------------------------------------------------------------
    // 4. Clutch
    // ------------------------------------------------------------------
    const { engagement, inBiteZone } = this.computeClutchEngagement(clutchPedal);
    const clutchRate = (engagement - this.prevClutchEngagement) / dt;
    this.prevClutchEngagement = engagement;
    s.clutchEngagement = engagement;
    s.inBiteZone = inBiteZone;

    // ------------------------------------------------------------------
    // 5. Engine torque
    // ------------------------------------------------------------------
    const targetBoost =
      s.engineRunning && gasPedal > 0.1 && s.rpm > 1150
        ? clamp((s.rpm - 1150) / 850, 0, 1) * clamp(gasPedal * 1.15, 0, 1)
        : 0;
    const boostRate = targetBoost > s.turboBoost ? 5.2 : 6.8;
    s.turboBoost += (targetBoost - s.turboBoost) * Math.min(1, dt * boostRate);

    const coastBrakeTorque = s.rpm > 60 ? 15 + car.engineBrakeFactor * s.rpm : 0;
    let netEngineTorque = -coastBrakeTorque;

    if (s.engineRunning) {
      const fullLoadTorque = this.getEngineFullLoadTorque(s.rpm, s.turboBoost);
      const limiterStart = car.maxRpm - 280;
      const limiterScale =
        s.rpm > limiterStart ? clamp(1 - (s.rpm - limiterStart) / 220, 0, 1) : 1;
      const mappedGas = Math.pow(gasPedal, 0.72) * limiterScale;
      const driverNetTorque = lerp(-coastBrakeTorque, fullLoadTorque, mappedGas);

      // Idle governor: holds idle speed and gives a natural no-gas creep
      let idleGovernorTorque = -coastBrakeTorque;
      if (s.rpm < car.idleRpm + 90 && limiterScale > 0.5) {
        const idleError = car.idleRpm - s.rpm;
        if (idleError >= 0) {
          idleGovernorTorque = clamp(idleError / 145, 0, 1) * car.idleCreepTorqueNm;
        } else {
          idleGovernorTorque = -clamp(-idleError / 90, 0, 1) * coastBrakeTorque;
        }
      }

      netEngineTorque = Math.max(driverNetTorque, idleGovernorTorque);
    }

    // ------------------------------------------------------------------
    // 6. Forces acting along the car
    // ------------------------------------------------------------------
    const gravityForce = -car.massKg * G * Math.sin(s.slopeRad);
    const rollSpeedFactor = clamp(absV / 0.14, 0, 1);
    const rollingCoef = 0.0115 + 0.03 * s.offroad; // loose gravel drags much harder
    const rollingResistance =
      -Math.sign(s.speedMs) * rollSpeedFactor * (car.massKg * G * rollingCoef + corneringDrag);
    const aeroDrag =
      -0.5 * 1.225 * car.dragCoeff * car.frontalAreaM2 * s.speedMs * Math.abs(s.speedMs);

    const maxBrakeGrip = car.massKg * G * surfaceMu;
    const driveAxleShare = car.drivetrain === '4WD' ? 0.96 : 0.62;
    const maxDriveTraction = car.massKg * G * surfaceMu * driveAxleShare;

    const rawBrakeMag = brakePedal * car.brakeForceN + (handbrake ? car.handbrakeForceN : 0);
    s.absActive =
      brakePedal > 0.72 && Math.abs(s.speedKmh) > 16 && rawBrakeMag > maxBrakeGrip * 0.85;
    const clampedBrakeMag = Math.min(rawBrakeMag, maxBrakeGrip);

    // ------------------------------------------------------------------
    // 7. Clutch + gearbox solver (locked / slipping)
    // ------------------------------------------------------------------
    const omegaEng = (s.rpm * Math.PI * 2) / 60;
    const gearRatio = s.gear === 'N' ? 0 : (car.gearRatios[s.gear] ?? 0);
    const totalRatio = gearRatio * car.finalDrive;

    const nonBrakeRoadForce = gravityForce + rollingResistance + aeroDrag;
    let clutchTorque = 0;
    let driveForce = 0;
    let slipRpm = 0;
    let wheelSpinLevel = 0;
    let clutchLocked = false;
    let heldStaticByBrakes = false;

    if (s.gear !== 'N' && engagement > 0.001 && Math.abs(totalRatio) > 0.001) {
      const R = car.wheelRadiusM;
      const omegaTrans = (s.speedMs / R) * totalRatio;
      const omegaSlip = omegaEng - omegaTrans;
      slipRpm = (omegaSlip * 60) / (Math.PI * 2);

      const maxClutchCapacity = car.maxClutchTorqueNm * engagement;
      const invIeng = 1 / car.flywheelInertia;
      const alphaEngFree = netEngineTorque * invIeng;

      if (absV < 0.045 && clampedBrakeMag > 5) {
        const T_staticSync = (omegaEng / dt + alphaEngFree) / invIeng;
        const T_staticClamp = clamp(T_staticSync, -maxClutchCapacity, maxClutchCapacity);
        const rawStaticDrive = (T_staticClamp * totalRatio * DRIVETRAIN_EFF) / R;
        const limitedStaticDrive = clamp(rawStaticDrive, -maxDriveTraction, maxDriveTraction);

        if (Math.abs(limitedStaticDrive + gravityForce) <= clampedBrakeMag) {
          heldStaticByBrakes = true;
          clutchTorque = T_staticClamp;
          driveForce = limitedStaticDrive;
          clutchLocked = Math.abs(T_staticSync) <= maxClutchCapacity;
        }
      }

      if (!heldStaticByBrakes) {
        const brakeDir =
          absV > 0.03
            ? -Math.sign(s.speedMs)
            : -Math.sign(nonBrakeRoadForce + Math.sign(totalRatio) * 10);
        const F_ext = nonBrakeRoadForce + (clampedBrakeMag > 0 ? brakeDir * clampedBrakeMag : 0);

        const invItrans = (totalRatio * totalRatio * DRIVETRAIN_EFF) / (car.massKg * R * R);
        const alphaTransFree = (totalRatio / (car.massKg * R)) * F_ext;

        const T_sync = (omegaSlip / dt + alphaEngFree - alphaTransFree) / (invIeng + invItrans);
        clutchTorque = clamp(T_sync, -maxClutchCapacity, maxClutchCapacity);
        clutchLocked = Math.abs(T_sync) <= maxClutchCapacity && Math.abs(slipRpm) < 85;

        const rawDriveForce = (clutchTorque * totalRatio * DRIVETRAIN_EFF) / R;

        if (Math.abs(rawDriveForce) > maxDriveTraction) {
          driveForce = Math.sign(rawDriveForce) * maxDriveTraction * 0.94;
          wheelSpinLevel = clamp(
            (Math.abs(rawDriveForce) - maxDriveTraction) / (maxDriveTraction * 0.65),
            0,
            1
          );
          const tractionTorqueCap =
            (maxDriveTraction * 0.94 * R) / (Math.abs(totalRatio) * DRIVETRAIN_EFF);
          clutchTorque = clamp(clutchTorque, -tractionTorqueCap, tractionTorqueCap);
          clutchLocked = false;
        } else {
          driveForce = rawDriveForce;
        }
      }

      // Shift quality feedback
      if (
        this.pendingShiftEval &&
        engagement > 0.82 &&
        s.elapsedSec - this.lastGearChangeTime < 2.4
      ) {
        this.pendingShiftEval = false;
        const absSlip = Math.abs(slipRpm);
        if (absSlip > 1250 && clutchRate > 4.2) {
          if (this.roughCooldown <= 0) {
            this.roughCooldown = 1.6;
            s.pitchOffset -= 0.018;
            this.callbacks.onFeedback?.('Rough clutch drop — ease smoothly through the bite!', 'warn');
          }
        } else if (absSlip < 520) {
          this.stats.smoothShifts += 1;
          const prevNum = parseInt(this.lastShiftFrom, 10);
          const curNum = parseInt(s.gear, 10);
          if (
            !Number.isNaN(prevNum) &&
            !Number.isNaN(curNum) &&
            curNum < prevNum &&
            absSlip < 260 &&
            s.speedKmh > 25
          ) {
            this.callbacks.onFeedback?.('Smooth rev-matched downshift!', 'good');
          }
        }
      }

      if (s.rpm > car.redlineRpm + 520 && this.overRevCooldown <= 0) {
        this.overRevCooldown = 2.0;
        this.callbacks.onFeedback?.('OVER-REV! Shift up or match revs', 'error');
      }
    } else if (absV < 0.045 && Math.abs(gravityForce) <= clampedBrakeMag) {
      heldStaticByBrakes = true;
    }

    s.clutchSlipRpm = slipRpm;
    s.clutchLocked = clutchLocked;
    s.wheelSpin += (wheelSpinLevel - s.wheelSpin) * Math.min(1, dt * 14);

    // ------------------------------------------------------------------
    // 8. Integrate engine speed
    // ------------------------------------------------------------------
    if (!s.cranking) {
      const engineAccel = (netEngineTorque - clutchTorque) / car.flywheelInertia;
      const nextOmega = Math.max(0, omegaEng + engineAccel * dt);
      s.rpm = clamp((nextOmega * 60) / (Math.PI * 2), 0, car.maxRpm + 650);
    }

    // Fuel burned: proportional to the work the engine is doing, plus a small idle base
    if (s.engineRunning) {
      const diesel = car.engineType === 'diesel';
      const indicatedTorque = Math.max(0, netEngineTorque + coastBrakeTorque);
      const powerKw = (indicatedTorque * omegaEng) / 1000;
      const gramsPerSec = (powerKw * (diesel ? 235 : 265)) / 3600;
      const overrunCut = gasPedal < 0.02 && s.rpm > car.idleRpm + 350;
      const litresPerSec = overrunCut
        ? 0
        : gramsPerSec / (diesel ? 835 : 745) + 0.25 / 3600;
      s.fuelUsedL += litresPerSec * dt;
    }

    // ------------------------------------------------------------------
    // 9. Integrate road speed and body pitch
    // ------------------------------------------------------------------
    let accelMs2 = 0;
    if (heldStaticByBrakes) {
      s.speedMs = 0;
      if (s.gear !== 'N' && Math.abs(driveForce) > 350) {
        const strainPitch = clamp((driveForce / 5200) * 0.022, -0.024, 0.024);
        s.pitchOffset += (strainPitch - s.pitchOffset) * Math.min(1, dt * 10);
      } else {
        s.pitchOffset += (0 - s.pitchOffset) * Math.min(1, dt * 9);
      }
    } else {
      const brakeDir =
        absV > 0.03 ? -Math.sign(s.speedMs) : -Math.sign(driveForce + nonBrakeRoadForce);
      const brakeForce = clampedBrakeMag > 0 ? brakeDir * clampedBrakeMag : 0;
      const totalForce = driveForce + nonBrakeRoadForce + brakeForce;
      accelMs2 = totalForce / car.massKg;

      const prevSpeed = s.speedMs;
      s.speedMs += accelMs2 * dt;

      if (
        clampedBrakeMag > 50 &&
        Math.abs(driveForce + gravityForce) <= clampedBrakeMag &&
        Math.sign(prevSpeed) !== 0 &&
        Math.sign(s.speedMs) !== Math.sign(prevSpeed)
      ) {
        s.speedMs = 0;
      }

      const targetPitch = clamp(accelMs2 * 0.0055, -0.048, 0.042);
      s.pitchOffset += (targetPitch - s.pitchOffset) * Math.min(1, dt * 8.5);
    }
    s.accelMs2 = accelMs2;

    // ------------------------------------------------------------------
    // 10. Stall detection
    // ------------------------------------------------------------------
    if (
      s.engineRunning &&
      !s.cranking &&
      s.gear !== 'N' &&
      engagement > 0.22 &&
      s.rpm < car.stallRpm
    ) {
      this.stallUnderRpmTimer += dt;
      if (this.stallUnderRpmTimer >= 0.045 || s.rpm < car.stallRpm * 0.65) {
        s.engineRunning = false;
        s.stalled = true;
        s.rpm = 0;
        this.stallUnderRpmTimer = 0;
        s.shudderIntensity = 1.0;
        s.pitchOffset -= 0.032;
        if (this.stallCooldown <= 0) {
          this.stats.stalls += 1;
          this.stallCooldown = 1.2;
          const reason = handbrake
            ? 'STALLED — Release (P) Handbrake before releasing Clutch!'
            : brakePedal > 0.22 && Math.abs(s.speedKmh) < 14
              ? 'STALLED — Press Clutch before braking to a stop!'
              : s.gear !== '1' && s.gear !== 'R' && Math.abs(s.speedKmh) < 10
                ? `STALLED — Too high a gear (${s.gear})! Start in 1st gear`
                : 'STALLED — Ease Clutch gently through the amber bite zone!';
          this.callbacks.onStall?.(reason);
          this.callbacks.onFeedback?.(reason, 'error');
        }
      }
    } else {
      this.stallUnderRpmTimer = 0;
    }

    const pullingAgainstHandbrake =
      handbrake &&
      s.engineRunning &&
      s.gear !== 'N' &&
      engagement > 0.12 &&
      (gasPedal > 0.1 || engagement > 0.28);
    s.handbrakeDrag = pullingAgainstHandbrake;
    if (
      pullingAgainstHandbrake &&
      this.handbrakeWarnCooldown <= 0 &&
      Math.abs(s.slopePercent) < 6
    ) {
      this.handbrakeWarnCooldown = 3.0;
      this.callbacks.onFeedback?.('Handbrake (P) is ON — tap (P) or Space to move!', 'warn');
    }

    if (
      s.engineRunning &&
      s.gear !== 'N' &&
      !handbrake &&
      clutchPedal > car.biteStart &&
      gasPedal > 0.18 &&
      Math.abs(s.speedMs) < 0.7
    ) {
      this.clutchHeldWarnTimer += dt;
      if (this.clutchHeldWarnTimer > 0.55 && this.clutchHeldWarnCooldown <= 0) {
        this.clutchHeldWarnCooldown = 3.2;
        this.callbacks.onFeedback?.(
          'Clutch is still pressed! Lower the CLUTCH into the amber bite zone',
          'info'
        );
      }
    } else {
      this.clutchHeldWarnTimer = 0;
    }

    // ------------------------------------------------------------------
    // 11. Move the car
    // ------------------------------------------------------------------
    s.heading = wrapAngle(s.heading + yawRate * dt);
    s.x += s.speedMs * Math.sin(s.heading) * dt;
    s.z += s.speedMs * Math.cos(s.heading) * dt;
    s.wheelAngle +=
      (s.speedMs / car.wheelRadiusM + s.wheelSpin * 14 * Math.sign(totalRatio || 1)) * dt;
    s.tripM += Math.abs(s.speedMs) * dt;

    // ------------------------------------------------------------------
    // 12. Guardrails
    // ------------------------------------------------------------------
    const cx2 = roadCenterX(s.z);
    const angle2 = Math.atan(roadDX(s.z));
    const cos2 = Math.cos(angle2);
    let lat2 = (s.x - cx2) * cos2;
    const rel2 = wrapAngle(s.heading - angle2);
    // How far the body reaches sideways depends on how it is angled to the rail
    const reach = CAR_HALF_W * Math.abs(Math.cos(rel2)) + CAR_HALF_L * Math.abs(Math.sin(rel2));
    const limit = barrierLat(s.z) - 0.12 - reach;

    s.scraping = false;
    if (Math.abs(lat2) > limit) {
      const side = Math.sign(lat2);
      const intoRail = s.speedMs * Math.sin(rel2) * side; // speed straight into the rail
      lat2 = side * limit;
      s.x = cx2 + lat2 / cos2;

      if (intoRail > 0.05) {
        // Angle between the car and the line of the rail (works driving either way)
        const base = Math.abs(rel2) > Math.PI / 2 ? Math.PI * Math.sign(rel2) : 0;
        const dev = rel2 - base;
        if (Math.abs(dev) < 0.6) {
          // Glancing hit: the rail turns the car back along the road and eats speed
          s.heading = wrapAngle(angle2 + base - dev * 0.2);
          s.speedMs *= 1 - clamp(0.02 + intoRail * 0.06, 0, 0.7);
        } else {
          // Nose-on hit: the car stops dead with a tiny rebound
          s.speedMs *= -0.08;
        }
        if (intoRail > 0.8) this.registerCollision(intoRail, 'barrier');
      }

      if (Math.abs(s.speedMs) > 0.6) {
        s.scraping = true;
        s.speedMs -= Math.sign(s.speedMs) * Math.min(Math.abs(s.speedMs), 2.4 * dt);
      }
      s.lateral = lat2;
    }

    // Central raised concrete median divider on divided 4-, 6-, and 8-lane highways
    const medW = medianWeightAt(s.z);
    if (medW > 0.72) {
      const medLimit = MEDIAN_HALF_W + reach;
      const sideSign = s.lateral !== 0 ? Math.sign(s.lateral) : this.trafficSide === 'left' ? -1 : 1;
      if (Math.abs(lat2) < medLimit) {
        const intoMedian = -s.speedMs * Math.sin(rel2) * sideSign;
        lat2 = sideSign * medLimit;
        s.x = cx2 + lat2 / cos2;
        if (intoMedian > 0.05) {
          const base = Math.abs(rel2) > Math.PI / 2 ? Math.PI * Math.sign(rel2) : 0;
          const dev = rel2 - base;
          if (Math.abs(dev) < 0.6) {
            s.heading = wrapAngle(angle2 + base - dev * 0.22);
            s.speedMs *= 1 - clamp(0.02 + intoMedian * 0.055, 0, 0.68);
          } else {
            s.speedMs *= -0.08;
          }
          if (intoMedian > 0.85) this.registerCollision(intoMedian, 'barrier');
        }
        if (Math.abs(s.speedMs) > 0.6) {
          s.scraping = true;
          s.speedMs -= Math.sign(s.speedMs) * Math.min(Math.abs(s.speedMs), 2.2 * dt);
        }
        s.lateral = lat2;
      }
    }

    s.speedKmh = s.speedMs * 3.6;
    if (s.speedKmh > this.stats.maxSpeedKmh) this.stats.maxSpeedKmh = s.speedKmh;

    if (s.offroad > 0.6 && Math.abs(s.speedKmh) > 25 && this.offroadWarnCooldown <= 0) {
      this.offroadWarnCooldown = 6;
      this.callbacks.onFeedback?.('On the gravel shoulder — steer back onto the road', 'warn');
    }

    if (!this.launchFeedbackGiven && s.speedKmh > 8 && s.gear === '1') {
      this.launchFeedbackGiven = true;
      if (this.stats.stalls === 0) {
        this.callbacks.onFeedback?.(
          car.engineType === 'diesel'
            ? 'Clean launch! Shift to 2nd around 2,000–2,500 RPM'
            : 'Clean launch! Shift to 2nd around 2,500–3,000 RPM',
          'good'
        );
      }
    }

    // ------------------------------------------------------------------
    // 13. Clutch heat, vibration and the HUD bite bar
    // ------------------------------------------------------------------
    const slipPower = Math.abs(clutchTorque * ((slipRpm * Math.PI * 2) / 60));
    const heatGain = s.gear !== 'N' && inBiteZone ? clamp(slipPower / 32000, 0, 0.22) : 0;
    s.clutchTemp = clamp(s.clutchTemp + (heatGain - 0.065) * dt, 0, 1);

    let targetShudder = 0;
    if (s.engineRunning && s.gear !== 'N') {
      if (inBiteZone && Math.abs(slipRpm) > 140) {
        targetShudder = Math.max(targetShudder, 0.16 + 0.22 * engagement);
      }
      if (s.rpm < car.idleRpm - 105 && engagement > 0.35) {
        targetShudder = Math.max(
          targetShudder,
          clamp((car.idleRpm - 105 - s.rpm) / 240, 0.28, 0.95)
        );
      }
    }
    // Gravel shoulder rumble and guardrail scraping shake the whole car
    targetShudder = Math.max(targetShudder, s.offroad * clamp(absV / 14, 0, 1) * 0.4);
    if (s.scraping) targetShudder = Math.max(targetShudder, 0.55);
    s.shudderIntensity += (targetShudder - s.shudderIntensity) * Math.min(1, dt * 12);

    let targetBiteBar = 0;
    if (s.gear !== 'N' && s.engineRunning) {
      if (clutchPedal <= car.biteEnd) {
        targetBiteBar = 1;
      } else if (clutchPedal < car.biteStart) {
        targetBiteBar = (car.biteStart - clutchPedal) / (car.biteStart - car.biteEnd);
      }
    }
    s.biteMeter += (targetBiteBar - s.biteMeter) * Math.min(1, dt * 18);
  }
}
