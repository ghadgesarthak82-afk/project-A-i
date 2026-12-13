import { CarSpec, PaintOption } from './types';

export const PAINT_OPTIONS: PaintOption[] = [
  { id: 'red-rage', name: 'Red Rage', hex: 0x8c141c, swatch: '#b91c22' },
  { id: 'napoli-black', name: 'Napoli Black', hex: 0x181d25, swatch: '#1c222b' },
  { id: 'everest-white', name: 'Everest White', hex: 0xdce1e8, swatch: '#eef2f6' },
  { id: 'deep-forest', name: 'Deep Forest', hex: 0x173b30, swatch: '#1c4d3e' },
  { id: 'dazzling-silver', name: 'Dazzling Silver', hex: 0x8f99a6, swatch: '#aeb7c2' },
  { id: 'grand-canyon', name: 'Grand Canyon', hex: 0x623926, swatch: '#78462f' },
];

/**
 * Performance-tuned Mahindra Scorpio-N 6-speed + Reverse specs calibrated so every
 * variant launches naturally with realistic idle creep & stall behavior while pulling
 * cleanly to 250+ km/h in 6th gear on flat expressways.
 */
export const CARS: CarSpec[] = [
  {
    id: 'scorpio-n-diesel',
    name: 'Mahindra Scorpio-N Z8L',
    badge: 'mHAWK',
    subtitle: '2.2L mHawk Bi-Turbo Diesel · 545 Nm · 256 km/h · 6-MT',
    engineType: 'diesel',
    drivetrain: 'RWD',
    gearCount: 6,
    defaultPaintId: 'red-rage',
    bodyColor: 0x8c141c,
    accentColor: '#b91c22',
    massKg: 1980,
    wheelRadiusM: 0.381, // 255/60 R18 SUV tire radius
    finalDrive: 3.55,
    gearRatios: {
      '1': 3.82, // ~51 km/h @ 4800 RPM
      '2': 2.24, // ~87 km/h @ 4800 RPM
      '3': 1.48, // ~131 km/h @ 4800 RPM
      '4': 1.06, // ~183 km/h @ 4800 RPM
      '5': 0.81, // ~240 km/h @ 4800 RPM
      '6': 0.67, // 250 km/h @ ~4140 RPM, natural top ~258 km/h
      R: -3.65,
    },
    idleRpm: 800,
    stallRpm: 440,
    redlineRpm: 5000,
    maxRpm: 5600,
    peakTorqueNm: 545,
    torquePlateauStart: 1500,
    torquePlateauEnd: 3950,
    idleCreepTorqueNm: 162,
    flywheelInertia: 0.33,
    maxClutchTorqueNm: 760,
    biteStart: 0.68,
    biteEnd: 0.28,
    engineBrakeFactor: 0.014,
    dragCoeff: 0.33,
    frontalAreaM2: 2.66,
    brakeForceN: 21800, // upgraded ventilated discs for safe 250→0 braking
    handbrakeForceN: 13800,
  },
  {
    id: 'scorpio-n-4x4',
    name: 'Scorpio-N Z8L 4XPLOR',
    badge: '4XPLOR',
    subtitle: '2.2L mHawk Bi-Turbo 4WD · 570 Nm · 255 km/h · 6-MT',
    engineType: 'diesel',
    drivetrain: '4WD',
    gearCount: 6,
    defaultPaintId: 'deep-forest',
    bodyColor: 0x173b30,
    accentColor: '#1f5443',
    massKg: 2070,
    wheelRadiusM: 0.385,
    finalDrive: 3.62,
    gearRatios: {
      '1': 3.9,
      '2': 2.28,
      '3': 1.5,
      '4': 1.07,
      '5': 0.82,
      '6': 0.67, // 250 km/h @ ~4177 RPM, natural top ~257 km/h
      R: -3.72,
    },
    idleRpm: 800,
    stallRpm: 420,
    redlineRpm: 5000,
    maxRpm: 5600,
    peakTorqueNm: 570,
    torquePlateauStart: 1420,
    torquePlateauEnd: 3950,
    idleCreepTorqueNm: 176,
    flywheelInertia: 0.36,
    maxClutchTorqueNm: 800,
    biteStart: 0.7,
    biteEnd: 0.27,
    engineBrakeFactor: 0.015,
    dragCoeff: 0.34,
    frontalAreaM2: 2.7,
    brakeForceN: 23000,
    handbrakeForceN: 14600,
  },
  {
    id: 'scorpio-n-petrol',
    name: 'Scorpio-N mStallion 2.0T',
    badge: 'TGDi',
    subtitle: '2.0L Turbo Petrol Stage-2 · 515 Nm · 262 km/h · 6-MT',
    engineType: 'petrol',
    drivetrain: 'RWD',
    gearCount: 6,
    defaultPaintId: 'napoli-black',
    bodyColor: 0x181d25,
    accentColor: '#3b82f6',
    massKg: 1900,
    wheelRadiusM: 0.381,
    finalDrive: 3.68,
    gearRatios: {
      '1': 3.72,
      '2': 2.18,
      '3': 1.46,
      '4': 1.08,
      '5': 0.85,
      '6': 0.72, // 250 km/h @ ~4612 RPM, natural top ~264 km/h
      R: -3.55,
    },
    idleRpm: 850,
    stallRpm: 445,
    redlineRpm: 6200,
    maxRpm: 6800,
    peakTorqueNm: 515,
    torquePlateauStart: 1700,
    torquePlateauEnd: 4950,
    idleCreepTorqueNm: 155,
    flywheelInertia: 0.28,
    maxClutchTorqueNm: 730,
    biteStart: 0.68,
    biteEnd: 0.28,
    engineBrakeFactor: 0.012,
    dragCoeff: 0.33,
    frontalAreaM2: 2.66,
    brakeForceN: 22200,
    handbrakeForceN: 13500,
  },
];

export function getCarById(id: string): CarSpec {
  return CARS.find((c) => c.id === id) ?? CARS[0];
}

export function getPaintById(id: string): PaintOption {
  return PAINT_OPTIONS.find((p) => p.id === id) ?? PAINT_OPTIONS[0];
}
