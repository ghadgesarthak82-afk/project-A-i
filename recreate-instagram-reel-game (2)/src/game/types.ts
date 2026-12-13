export type Gear = 'N' | '1' | '2' | '3' | '4' | '5' | '6' | 'R';

export type RoadKind = 'plain' | 'rolling' | 'ghat';

export type LaneCount = 2 | 4 | 6 | 8;

export type CameraMode =
  | 'chase'
  | 'chase-far'
  | 'cockpit'
  | 'passenger'
  | 'rear-cabin'
  | 'bonnet'
  | 'bumper'
  | 'side'
  | 'top';

export interface CameraOption {
  id: CameraMode;
  shortLabel: string;
  label: string;
  group: 'exterior' | 'interior';
  hint?: string;
}

export const CAMERA_OPTIONS: CameraOption[] = [
  { id: 'chase', shortLabel: 'Chase', label: 'Chase camera', group: 'exterior' },
  { id: 'chase-far', shortLabel: 'Far', label: 'Far chase camera', group: 'exterior' },
  {
    id: 'cockpit',
    shortLabel: 'Driver',
    label: 'Driver cockpit',
    group: 'interior',
    hint: 'Drag screen to look around',
  },
  {
    id: 'passenger',
    shortLabel: 'Cabin',
    label: 'Passenger seat',
    group: 'interior',
    hint: 'Drag screen to look around',
  },
  {
    id: 'rear-cabin',
    shortLabel: 'Back Seat',
    label: 'Rear cabin view',
    group: 'interior',
    hint: 'Drag screen to look around',
  },
  { id: 'bonnet', shortLabel: 'Bonnet', label: 'Bonnet camera', group: 'exterior' },
  { id: 'bumper', shortLabel: 'Bumper', label: 'Low bumper camera', group: 'exterior' },
  {
    id: 'side',
    shortLabel: 'Orbit',
    label: '360° Orbit view',
    group: 'exterior',
    hint: 'Drag screen to orbit · scroll to zoom',
  },
  { id: 'top', shortLabel: 'Aerial', label: 'Aerial overhead camera', group: 'exterior' },
];

export function isInteriorCamera(mode: CameraMode): boolean {
  return mode === 'cockpit' || mode === 'passenger' || mode === 'rear-cabin';
}

export type WeatherMode = 'sunny' | 'sunset' | 'rain' | 'night';

export type SteeringMode = 'manual' | 'lane-assist';

export type SteeringSize = 'medium' | 'large' | 'xl';

export type TrafficSide = 'left' | 'right';

export type TrafficDensity = 'off' | 'light' | 'heavy';

export type HudWidgetId =
  | 'trip'
  | 'cluster'
  | 'shifter'
  | 'wheel'
  | 'clutch'
  | 'brake'
  | 'gas';

export type HudOffsets = Partial<Record<HudWidgetId, { x: number; y: number }>>;

export interface PaintOption {
  id: string;
  name: string;
  hex: number;
  swatch: string;
}

export interface CarSpec {
  id: string;
  name: string;
  badge: string;
  subtitle: string;
  engineType: 'diesel' | 'petrol';
  drivetrain: 'RWD' | '4WD';
  gearCount: 5 | 6;
  defaultPaintId: string;
  bodyColor: number;
  accentColor: string;
  massKg: number;
  wheelRadiusM: number;
  finalDrive: number;
  gearRatios: Partial<Record<Exclude<Gear, 'N'>, number>>;
  idleRpm: number;
  stallRpm: number;
  redlineRpm: number;
  maxRpm: number;
  peakTorqueNm: number;
  torquePlateauStart: number;
  torquePlateauEnd: number;
  idleCreepTorqueNm: number;
  flywheelInertia: number;
  maxClutchTorqueNm: number;
  biteStart: number;
  biteEnd: number;
  engineBrakeFactor: number;
  dragCoeff: number;
  frontalAreaM2: number;
  brakeForceN: number;
  handbrakeForceN: number;
}

export interface ControlInputs {
  clutch: number; // 0 (released / engaged) .. 1 (fully pressed / disengaged)
  brake: number; // 0 .. 1
  gas: number; // 0 .. 1
  steer: number; // -1 (full left) .. 1 (full right)
  handbrake: boolean;
}

export interface PhysicsState {
  // World position in road space: +x = right, +z = forward along the route
  x: number;
  z: number;
  y: number;
  heading: number; // yaw, 0 = +z, positive = turned to the right
  speedMs: number; // signed speed along heading
  speedKmh: number;
  accelMs2: number;
  slopeRad: number;
  slopePercent: number;

  // Position relative to the road
  lateral: number; // metres from road centreline, +right
  roadAngle: number; // direction of the road at the car
  offroad: number; // 0 (on asphalt) .. 1 (fully on gravel shoulder)
  scraping: boolean; // rubbing along a guardrail or median

  // Steering & cornering
  steerInput: number; // smoothed steering command -1..1
  steerAngle: number; // front wheel angle (rad), +right
  yawRate: number;
  latAccel: number; // m/s², + when turning right
  tireSlip: number; // 0..1 cornering beyond grip

  // Powertrain
  engineRunning: boolean;
  cranking: boolean;
  crankTimer: number;
  stalled: boolean;
  rpm: number;
  gear: Gear;
  clutchEngagement: number;
  clutchLocked: boolean;
  biteMeter: number;
  inBiteZone: boolean;
  clutchSlipRpm: number;
  clutchTemp: number;
  turboBoost: number;
  wheelSpin: number;
  absActive: boolean;
  handbrakeDrag: boolean;
  shiftAnim: number;

  // Chassis feel
  pitchOffset: number;
  rollOffset: number;
  shudderIntensity: number;
  wheelAngle: number;
  braking: boolean;
  reversing: boolean;

  // Trip computer
  elapsedSec: number;
  tripM: number;
  fuelUsedL: number;
}

export interface TripStats {
  stalls: number;
  grinds: number;
  collisions: number;
  smoothShifts: number;
  totalShifts: number;
  maxSpeedKmh: number;
}

export interface FeedbackBanner {
  id: number;
  text: string;
  tone: 'info' | 'good' | 'warn' | 'error';
}

export interface GameSettings {
  steeringMode: SteeringMode;
  steeringSize: SteeringSize;
  stickyMouseClutch: boolean;
  trafficSide: TrafficSide;
  trafficDensity: TrafficDensity;
  weather: WeatherMode;
  soundEnabled: boolean;
  soundVolume: number;
  cameraMode: CameraMode;
  selectedCarId: string;
  paintId: string;
}
