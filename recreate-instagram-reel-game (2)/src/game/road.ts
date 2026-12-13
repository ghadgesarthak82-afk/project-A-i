/**
 * Endless procedural Indian highway & mountain ghat generator.
 *
 * Transitions seamlessly between 4-lane highways, 6-lane divided highways,
 * 8-lane expressways, and steep serpentine 2-lane / 4-lane mountain ghat roads
 * with smooth width tapers, realistic mountain grades (up to ~13.5%), and
 * randomized long-distance chaining.
 *
 * Road space: +x = right, +z = forward.
 */

import { LaneCount, RoadKind } from './types';

export interface RoadSegment {
  id: number;
  start: number;
  length: number;
  lanes: LaneCount;
  kind: RoadKind;
  /** Which side the towering mountain cliff sits on in ghat sections (-1 = left, +1 = right). */
  cliffSide: -1 | 1;
  /** Signed destination banner text shown on overhead gantry boards. */
  label: string;
  /** Curve intensity multiplier (0.2 = sweeping expressway, 1.0 = steep serpentine ghat). */
  curveAmp: number;
  /** Elevation intensity multiplier (0.35 = gentle rolling, 1.0 = dramatic 13.5% ghat). */
  slopeAmp: number;
  /** Gentle steady uphill/downhill base grade (rise / run) for thrilling long climbs! */
  steadyGrade: number;
}

export const LANE_W = 3.55; // realistic highway lane width (m)
export const HARD_STRIP_M = 1.05; // paved asphalt strip outside outer white edge lines
export const SHOULDER_W = 2.05; // crushed Poly Haven gravel shoulder width outside asphalt
export const MEDIAN_HALF_W = 0.55; // raised concrete divider half-width on divided 4/6/8-lane roads
const TAPER_LEN = 160; // smooth lateral road-widening / narrowing run (m)
const SHAPE_BLEND = 260; // smooth transition run for hill slope & curve intensity (m)

// Pre-baked opening showcase sequence so players smoothly experience 4-lane, ghat, 6-lane, 8-lane,
// followed by an endless randomly shuffled mix forever!
const OPENING_TEMPLATES: Omit<RoadSegment, 'id' | 'start'>[] = [
  {
    length: 720,
    lanes: 4,
    kind: 'rolling',
    cliffSide: -1,
    label: '4-LANE HIGHWAY',
    curveAmp: 0.42,
    slopeAmp: 0.62,
    steadyGrade: 0.032,
  },
  {
    length: 1350,
    lanes: 4,
    kind: 'ghat',
    cliffSide: -1,
    label: '4-LANE GHAT CLIMB',
    curveAmp: 0.92,
    slopeAmp: 0.98,
    steadyGrade: 0.068,
  },
  {
    length: 1300,
    lanes: 6,
    kind: 'rolling',
    cliffSide: 1,
    label: '6-LANE HIGHWAY',
    curveAmp: 0.36,
    slopeAmp: 0.58,
    steadyGrade: -0.024,
  },
  {
    length: 1350,
    lanes: 8,
    kind: 'plain',
    cliffSide: -1,
    label: '8-LANE EXPRESSWAY',
    curveAmp: 0.22,
    slopeAmp: 0.36,
    steadyGrade: 0.01,
  },
  {
    length: 1350,
    lanes: 2,
    kind: 'ghat',
    cliffSide: 1,
    label: '2-LANE MOUNTAIN GHAT',
    curveAmp: 1.0,
    slopeAmp: 1.0,
    steadyGrade: -0.055,
  },
];

const RANDOM_TEMPLATES: Omit<RoadSegment, 'id' | 'start'>[] = [
  { length: 1250, lanes: 4, kind: 'rolling', cliffSide: -1, label: '4-LANE HIGHWAY', curveAmp: 0.45, slopeAmp: 0.68, steadyGrade: 0.025 },
  { length: 1350, lanes: 6, kind: 'rolling', cliffSide: 1, label: '6-LANE HIGHWAY', curveAmp: 0.35, slopeAmp: 0.58, steadyGrade: -0.022 },
  { length: 1400, lanes: 8, kind: 'plain', cliffSide: -1, label: '8-LANE EXPRESSWAY', curveAmp: 0.2, slopeAmp: 0.38, steadyGrade: 0.012 },
  { length: 1350, lanes: 8, kind: 'rolling', cliffSide: 1, label: '8-LANE VALLEY EXPRESSWAY', curveAmp: 0.3, slopeAmp: 0.56, steadyGrade: -0.028 },
  { length: 1350, lanes: 4, kind: 'ghat', cliffSide: -1, label: '4-LANE GHAT CLIMB', curveAmp: 0.94, slopeAmp: 0.98, steadyGrade: 0.068 },
  { length: 1350, lanes: 4, kind: 'ghat', cliffSide: 1, label: '4-LANE GHAT DESCENT', curveAmp: 0.92, slopeAmp: 0.95, steadyGrade: -0.062 },
  { length: 1300, lanes: 2, kind: 'ghat', cliffSide: -1, label: '2-LANE MOUNTAIN GHAT', curveAmp: 1.0, slopeAmp: 1.0, steadyGrade: 0.072 },
  { length: 1300, lanes: 2, kind: 'ghat', cliffSide: 1, label: '2-LANE VALLEY GHAT', curveAmp: 1.0, slopeAmp: 0.98, steadyGrade: -0.064 },
  { length: 1250, lanes: 6, kind: 'ghat', cliffSide: -1, label: '6-LANE HILL PASS', curveAmp: 0.72, slopeAmp: 0.85, steadyGrade: 0.048 },
];

function hash01(n: number): number {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

// Integrate steady base elevation per sample chunk (every 5 m) so elevation is guaranteed continuous
// with zero jumps regardless of randomized steadyGrade changes across infinite distances!
const SAMPLE_STEP = 5;
let routeSeed = 104729;
let segments: RoadSegment[] = [];
let elevCache: number[] = [0];
let centerXCache: number[] = [0];
let headingCache: number[] = [0];

function resetCaches(): void {
  segments = [];
  let cursor = 0;
  for (let i = 0; i < OPENING_TEMPLATES.length; i++) {
    const t = OPENING_TEMPLATES[i];
    segments.push({ ...t, id: i, start: cursor });
    cursor += t.length;
  }
  elevCache = [0];
  centerXCache = [0];
  headingCache = [0];
}

resetCaches();

/** Generates a brand-new random road sequence for a fresh trip. */
export function reseedRoad(seed?: number): void {
  routeSeed = seed ?? Math.floor(Math.random() * 1_000_000_000);
  resetCaches();
  // Shuffle everything after the short opening 4-lane warmup using the new seed
  const first = segments[0];
  segments = [first];
  ensureSegmentsTo(8000);
}

function ensureSegmentsTo(z: number): void {
  while (segments[segments.length - 1].start + segments[segments.length - 1].length < z + 2600) {
    const last = segments[segments.length - 1];
    const idx = segments.length;
    const pool = RANDOM_TEMPLATES.filter((t) => t.lanes !== last.lanes || t.kind !== last.kind);
    const pick = pool[Math.floor(hash01(routeSeed + idx * 17 + 11) * pool.length)];
    const lenJitter = Math.round((hash01(routeSeed + idx * 29 + 3) - 0.5) * 320);
    segments.push({
      ...pick,
      id: idx,
      start: last.start + last.length,
      length: Math.max(1050, pick.length + lenJitter),
      cliffSide: hash01(routeSeed + idx * 41 + 7) > 0.5 ? -1 : 1,
    });
  }
}

export function segmentIndexAt(z: number): number {
  if (z <= 0) return 0;
  ensureSegmentsTo(z);
  let lo = 0;
  let hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segments[mid].start <= z) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function segmentAt(z: number): RoadSegment {
  return segments[segmentIndexAt(z)];
}

export function nextSegmentAfter(z: number): RoadSegment {
  const i = segmentIndexAt(z);
  ensureSegmentsTo(segments[i].start + segments[i].length + 100);
  return segments[i + 1];
}

function blendedScalar(z: number, pick: (s: RoadSegment) => number, blendLen = SHAPE_BLEND): number {
  const i = segmentIndexAt(z);
  const seg = segments[i];
  const half = blendLen * 0.5;
  const distFromStart = z - seg.start;
  const distToEnd = seg.start + seg.length - z;

  if (i > 0 && distFromStart < half) {
    const w = smoothstep(-half, half, distFromStart);
    return pick(segments[i - 1]) * (1 - w) + pick(seg) * w;
  }
  if (distToEnd < half) {
    ensureSegmentsTo(z + blendLen);
    const w = smoothstep(-half, half, -distToEnd);
    return pick(seg) * (1 - w) + pick(segments[i + 1]) * w;
  }
  return pick(seg);
}

/** True discrete lane count for texture markings & HUD label (2, 4, 6 or 8). */
export function laneCountAt(z: number): LaneCount {
  return segmentAt(z).lanes;
}

/** Smooth continuous lane count that tapers gently over 160 m across width boundaries (no ugly step!). */
export function effectiveLanesAt(z: number): number {
  return blendedScalar(z, (s) => s.lanes, TAPER_LEN);
}

/** 0 = grassy meadow/highway, 1 = full dramatic mountain ghat road with towering cliff wall. */
export function ghatWeightAt(z: number): number {
  return blendedScalar(z, (s) => (s.kind === 'ghat' ? 1 : 0), 220);
}

/** 0 = undivided 2-lane road, 1 = divided 4/6/8-lane highway with central concrete median barrier. */
export function medianWeightAt(z: number): number {
  return blendedScalar(z, (s) => (s.lanes >= 4 ? 1 : 0), 110);
}

/** Smooth independent cliff-wall weight for left (-1) and right (+1) side so cliffs never flip abruptly mid-road! */
export function cliffWeightAt(z: number, side: -1 | 1): number {
  return blendedScalar(z, (s) => (s.kind === 'ghat' && s.cliffSide === side ? 1 : 0), 240);
}

/** Smooth independent valley-gorge drop weight for the opposite side of a mountain ghat! */
export function valleyWeightAt(z: number, side: -1 | 1): number {
  return blendedScalar(z, (s) => (s.kind === 'ghat' && s.cliffSide !== side ? 1 : 0), 240);
}

/** Projects a road-space position (x, z) perpendicularly onto its road centreline slice zFoot for flat-across-lane height sync. */
export function roadSliceZ(x: number, z: number): number {
  const cx = roadCenterX(z);
  const dx = roadDX(z);
  const invLen = 1 / Math.sqrt(1 + dx * dx);
  const sinA = dx * invLen;
  const lat = (x - cx) * invLen;
  return z + lat * sinA;
}

/** Dominant cliff side (-1 left, +1 right) for the current road segment. */
export function cliffSideAt(z: number): -1 | 1 {
  return segmentAt(z).cliffSide;
}

export function roadKindAt(z: number): RoadKind {
  return segmentAt(z).kind;
}

/** Smooth half-width of the paved asphalt (including painted outer strip & divided median allowance). */
export function roadHalfWidth(z: number): number {
  const med = medianWeightAt(z) * MEDIAN_HALF_W;
  return (effectiveLanesAt(z) * LANE_W) / 2 + HARD_STRIP_M + med;
}

/** Guardrail / ghat parapet distance from road centreline. */
export function barrierLat(z: number): number {
  return roadHalfWidth(z) + SHOULDER_W - 0.15;
}

/** Centre lateral position (m from road centreline, + right) for a given lane (0 = leftmost). */
export function laneCenter(lane: number, lanes: number, z?: number): number {
  const half = lanes / 2;
  const med = z !== undefined ? medianWeightAt(z) * MEDIAN_HALF_W : lanes >= 4 ? MEDIAN_HALF_W : 0;
  if (lane < half) {
    // Left carriageway: counted outward from median
    const idxFromMedian = half - 1 - lane;
    return -(med + (idxFromMedian + 0.5) * LANE_W);
  }
  const idxFromMedian = lane - half;
  return med + (idxFromMedian + 0.5) * LANE_W;
}

/** Smooth instantaneous road slope (rise over run) — guaranteed bounded & thrilling! */
function rawSlope(z: number): number {
  if (z <= 55) return 0;
  const open = smoothstep(55, 210, z);
  const amp = blendedScalar(z, (s) => s.slopeAmp, SHAPE_BLEND);
  const steady = blendedScalar(z, (s) => s.steadyGrade, SHAPE_BLEND);
  const d = z - 55;
  const ph = (routeSeed % 997) * 0.01;
  // Rolling long climb waves + lively medium undulations (steeper ~12-14% peaks in Ghat!)
  const wave =
    0.056 * Math.sin(d * 0.0052 + ph) +
    0.028 * Math.sin(d * 0.0124 + 1.1 + ph * 1.3) +
    0.012 * Math.sin(d * 0.023 + 2.4);
  const total = open * (steady + amp * wave);
  // Clamp smoothly to realistic steep highway/ghat limits (±14.2%)
  return Math.max(-0.142, Math.min(0.142, total));
}

/** Smooth instantaneous sideways angle dx/dz (bounded well below ±34° so z parameterization stays crisp!). */
function rawHeadingTarget(z: number): number {
  if (z <= 65) return 0;
  const open = smoothstep(65, 250, z);
  const amp = blendedScalar(z, (s) => s.curveAmp, SHAPE_BLEND);
  const d = z - 65;
  const ph = (routeSeed % 733) * 0.013;
  // Flowing highway curves transitioning into winding mountain ghat S-bends!
  const ang =
    open *
    amp *
    (0.32 * Math.sin(d * 0.0062 + ph) +
      0.24 * Math.sin(d * 0.0148 + 1.4 - ph) +
      0.11 * Math.sin(d * 0.026 + 0.5));
  return Math.max(-0.56, Math.min(0.56, ang));
}

function ensureIntegratedTo(z: number): void {
  const needed = Math.max(2, Math.ceil((z + 800) / SAMPLE_STEP) + 2);
  while (elevCache.length <= needed) {
    const i = elevCache.length - 1;
    const z0 = i * SAMPLE_STEP;
    const zm = z0 + SAMPLE_STEP * 0.5;
    // Midpoint integration yields silky C¹ height & centreline with ZERO boundary kinks!
    const slopeM = rawSlope(zm);
    elevCache.push(elevCache[i] + slopeM * SAMPLE_STEP);

    const hM = rawHeadingTarget(zm);
    headingCache.push(rawHeadingTarget(z0 + SAMPLE_STEP));
    centerXCache.push(centerXCache[i] + Math.tan(hM) * SAMPLE_STEP);
  }
}

function sampleCatmull(arr: number[], z: number): number {
  if (z <= 0) return arr[0];
  ensureIntegratedTo(z);
  const f = z / SAMPLE_STEP;
  const i = Math.floor(f);
  const t = f - i;
  const p0 = arr[Math.max(0, i - 1)];
  const p1 = arr[i];
  const p2 = arr[i + 1];
  const p3 = arr[i + 2];
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/** Sideways position of the road centreline (m, + right). Straight for first 65 m. */
export function roadCenterX(z: number): number {
  return sampleCatmull(centerXCache, z);
}

/** Sideways slope of the centreline (dx/dz). */
export function roadDX(z: number): number {
  if (z <= 65) return 0;
  return Math.tan(rawHeadingTarget(z));
}

/** Signed curvature of the road (1/m), positive when the road bends right. */
export function roadCurvature(z: number): number {
  if (z <= 65) return 0;
  const eps = 1.5;
  const h0 = rawHeadingTarget(z - eps);
  const h1 = rawHeadingTarget(z + eps);
  const dhdz = (h1 - h0) / (2 * eps);
  const cosH = Math.cos(rawHeadingTarget(z));
  return dhdz * cosH;
}

/** Height of the road surface (m). Flat for first 55 m, then rolling hills & steep mountain ghats. */
export function roadElevation(z: number): number {
  return sampleCatmull(elevCache, z);
}

/** Road gradient (rise over run) along z. */
export function roadSlope(z: number): number {
  return rawSlope(z);
}

/** Human-readable highway badge label for the current position. */
export function roadSectionLabel(z: number): string {
  return segmentAt(z).label;
}

/** Finds a safe start distance `z` for jumping straight to a requested road preset. */
export function findSectionZ(preset: '4-lane' | '6-lane' | '8-lane' | 'ghat'): number {
  ensureSegmentsTo(16000);
  const match = segments.find((s) => {
    if (preset === 'ghat') return s.kind === 'ghat';
    if (preset === '4-lane') return s.lanes === 4 && s.kind !== 'ghat';
    if (preset === '6-lane') return s.lanes === 6 && s.kind !== 'ghat';
    return s.lanes === 8;
  });
  if (!match) return 0;
  const targetZ = match.start === 0 ? 0 : match.start + 220;
  ensureIntegratedTo(targetZ + 400);
  return targetZ;
}
