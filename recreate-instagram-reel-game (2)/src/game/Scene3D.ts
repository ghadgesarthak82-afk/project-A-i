import * as THREE from 'three';
import { BUSH_ASSET, PBR_URLS, SKY_URLS, TREE_ASSETS } from './assets';
import {
  barrierLat,
  cliffWeightAt,
  effectiveLanesAt,
  HARD_STRIP_M,
  LANE_W,
  laneCountAt,
  MEDIAN_HALF_W,
  medianWeightAt,
  nextSegmentAfter,
  roadCenterX,
  roadCurvature,
  roadDX,
  roadElevation,
  roadHalfWidth,
  roadKindAt,
  roadSliceZ,
  roadSlope,
  segmentAt,
  SHOULDER_W,
  valleyWeightAt,
} from './road';
import { createScorpioNModel, ScorpioRig } from './scorpioModel';
import { TrafficVehicle } from './traffic';
import { buildTrafficMesh, TrafficMesh } from './trafficModels';
import {
  CameraMode,
  CarSpec,
  ControlInputs,
  isInteriorCamera,
  LaneCount,
  PhysicsState,
  RoadKind,
  WeatherMode,
} from './types';

// ---------------------------------------------------------------------------
// Road corridor dimensions
// ---------------------------------------------------------------------------
const SEG_COUNT = 156;
const SEG_LEN = 3.0; // ~468 m visible road corridor for crisp high-speed 250 km/h sightlines
const BEHIND = 36;
const CLIFF_RUN = 10.5; // inner welded shoulder-to-cliff-rim / meadow bank run (m)
const VERGE_MID = 38; // mid-ground shelf outer edge from shoulder (m)
const VERGE_FAR = 175; // distant rolling hill edge from shoulder (m)
const POST_SPACING = 4.0;
const POSTS_PER_SIDE = 114;
const STUD_SPACING = 10.0;
const STUD_ROWS = 44;
const ORIGIN_STEP = 2000;

function seededRand(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function angleDiff(target: number, current: number): number {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** Exact welded profile knots (relative to road slice elevation) shared by terrain ribbons & foliage! */
function vergeKnotHeights(z: number, side: -1 | 1): [number, number, number, number] {
  const y0 = -0.055; // flush with outer edge of Poly Haven gravel shoulder
  const cw = cliffWeightAt(z, side);
  const vw = valleyWeightAt(z, side);
  const flatW = Math.max(0, 1 - cw - vw);

  // Gentle meadow hills
  const undul =
    side < 0
      ? Math.sin(z * 0.015) * 4.4 + Math.cos(z * 0.0072 + 0.6) * 7.2 + 4.2
      : Math.cos(z * 0.014 + 1.4) * 4.6 + Math.sin(z * 0.0078) * 6.8 + 4.0;
  const m1 = -0.18 + Math.sin(z * 0.02 + side) * 0.14;
  const m2 = 0.65 + undul * 0.24;
  const m3 = undul * 1.15 + 2.5;

  // Smoothly emerging layered mountain cliff cut (zero flipping jumps across transitions!)
  const rockVar = Math.sin(z * 0.055 + side) * 4.5 + Math.cos(z * 0.14) * 1.6;
  const c1 = 15.5 + rockVar;
  const c2 = 25.0 + rockVar * 1.25;
  const c3 = 44.0 + rockVar * 1.5;

  // Scenic misty mountain valley drop on outer ghat side
  const valVar = Math.sin(z * 0.028) * 1.8;
  const v1 = -5.8 + valVar * 0.3;
  const v2 = -22.5 + valVar;
  const v3 = -48.0 + valVar * 1.8;

  return [
    y0,
    m1 * flatW + c1 * cw + v1 * vw,
    m2 * flatW + c2 * cw + v2 * vw,
    m3 * flatW + c3 * cw + v3 * vw,
  ];
}

/** Exact piecewise-linear height matching the actual rendered terrain triangles (0.00 m tree/bush/pole grounding!). */
function renderedVergeY(z: number, side: -1 | 1, distFromShoulder: number): number {
  const [y0, y1, y2, y3] = vergeKnotHeights(z, side);
  const d = Math.max(0, distFromShoulder);
  const hasCliffFace = cliffWeightAt(z, side) > 0.08;
  if (!hasCliffFace && d <= VERGE_MID) {
    return y0 + (y2 - y0) * (d / VERGE_MID);
  }
  if (d <= CLIFF_RUN) {
    return y0 + (y1 - y0) * (d / CLIFF_RUN);
  }
  if (d <= VERGE_MID) {
    return y1 + (y2 - y1) * ((d - CLIFF_RUN) / (VERGE_MID - CLIFF_RUN));
  }
  return y2 + (y3 - y2) * Math.min(1, (d - VERGE_MID) / (VERGE_FAR - VERGE_MID));
}

// ---------------------------------------------------------------------------
// Crisp procedural overlay textures (thermoplastic markings, guardrail, signs)
// ---------------------------------------------------------------------------

/**
 * Transparent thermoplastic highway marking overlay mapped U = 0..1 across full asphalt width.
 * Because Poly Haven's asphalt_05 PBR map sits underneath tiled uniformly in meters, the asphalt
 * mineral grain stays razor sharp on 2-, 4-, 6-, and 8-lane highways with zero stretching!
 */
function makeMarkingsOverlay(lanes: LaneCount, ghat: boolean): THREE.CanvasTexture {
  const W = 1024;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  const divided = lanes >= 4;
  const medM = divided ? MEDIAN_HALF_W : 0;
  const halfM = (lanes * LANE_W) / 2 + HARD_STRIP_M + medM;
  const totalM = halfM * 2;
  const toPx = (latM: number) => ((latM + halfM) / totalM) * W;
  const pxPerM = W / totalM;
  const halfLanes = lanes / 2;

  // Subtle translucent darker tire-wear rubber sheen in each lane center (huge realism cue!)
  for (let side = -1; side <= 1; side += 2) {
    for (let li = 0; li < halfLanes; li++) {
      const laneMid = side * (medM + (li + 0.5) * LANE_W);
      for (const off of [-0.82, 0.82]) {
        const cx = toPx(laneMid + off);
        const rw = Math.max(8, 0.72 * pxPerM);
        const g = ctx.createLinearGradient(cx - rw, 0, cx + rw, 0);
        g.addColorStop(0, 'rgba(6,8,12,0)');
        g.addColorStop(0.5, 'rgba(6,8,12,0.28)');
        g.addColorStop(1, 'rgba(6,8,12,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - rw, 0, rw * 2, H);
      }
    }
  }

  // Slight dark dirt accumulation along outermost edge strip & right beside center median curb
  for (const edgeX of [0, W]) {
    const dir = edgeX === 0 ? 1 : -1;
    const dw = Math.max(10, HARD_STRIP_M * 1.15 * pxPerM);
    const g = ctx.createLinearGradient(edgeX, 0, edgeX + dir * dw, 0);
    g.addColorStop(0, 'rgba(42,38,32,0.34)');
    g.addColorStop(1, 'rgba(42,38,32,0)');
    ctx.fillStyle = g;
    ctx.fillRect(Math.min(edgeX, edgeX + dir * dw), 0, dw, H);
  }

  const lineW = Math.max(3, 0.14 * pxPerM);
  const white = 'rgba(242, 245, 248, 0.92)';
  const yellow = 'rgba(244, 192, 42, 0.95)';

  // Outer solid white shoulder edge lines + subtle milled rumble notches just outside them
  for (const side of [-1, 1]) {
    const edgeLat = side * (halfM - HARD_STRIP_M);
    const ex = toPx(edgeLat);
    ctx.fillStyle = white;
    ctx.fillRect(ex - lineW * 0.5, 0, lineW, H);

    // Milled rumble ticks on paved hard strip
    const rx = toPx(edgeLat + side * 0.38);
    const rw = Math.max(2, 0.24 * pxPerM);
    ctx.fillStyle = 'rgba(12,14,18,0.42)';
    for (let y = 0; y < H; y += 16) {
      ctx.fillRect(rx - rw * 0.5, y, rw, 5);
    }

    // Crisp dashed white dividers between same-direction lanes (3 m paint / 6 m gap)
    ctx.fillStyle = white;
    for (let li = 1; li < halfLanes; li++) {
      const lx = toPx(side * (medM + li * LANE_W));
      ctx.fillRect(lx - lineW * 0.45, 0, lineW * 0.9, Math.round(H * 0.34));
    }
  }

  // Center markings: solid amber-yellow lines flanking raised median on 4/6/8-lane roads,
  // or bold double solid yellow (with crisp diagonal no-overtake hatching on ghats!) on 2-lane roads
  const midX = W * 0.5;
  ctx.fillStyle = yellow;
  if (divided) {
    for (const side of [-1, 1]) {
      const yx = toPx(side * (medM + 0.14));
      ctx.fillRect(yx - lineW * 0.5, 0, lineW, H);
    }
  } else {
    const gap = Math.max(4, 0.14 * pxPerM);
    ctx.fillRect(midX - gap - lineW, 0, lineW, H);
    ctx.fillRect(midX + gap, 0, lineW, H);
    if (ghat) {
      ctx.strokeStyle = 'rgba(244, 192, 42, 0.85)';
      ctx.lineWidth = Math.max(2.5, lineW * 0.85);
      for (let y = -H; y < H * 2; y += 64) {
        ctx.beginPath();
        ctx.moveTo(midX - gap, y);
        ctx.lineTo(midX + gap, y + 32);
        ctx.stroke();
      }
    }
  }

  // Subtle micro-wear specks punched through paint for photographic realism
  ctx.globalCompositeOperation = 'destination-out';
  let seed = lanes * 97 + (ghat ? 13 : 0);
  for (let i = 0; i < 650; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const x = (seed % W);
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const y = (seed % H);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Galvanized W-beam steel guardrail with bolt laps and amber retroreflector panels. */
function makeGuardrailTextures(): { color: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  const g = ctx.createLinearGradient(0, 0, 64, 0);
  g.addColorStop(0.0, '#5a6169');
  g.addColorStop(0.11, '#a9b1b9');
  g.addColorStop(0.22, '#e6ebf0');
  g.addColorStop(0.35, '#8f97a0');
  g.addColorStop(0.5, '#4c5259');
  g.addColorStop(0.65, '#9ea6ae');
  g.addColorStop(0.78, '#ecf0f4');
  g.addColorStop(0.9, '#aeb5bd');
  g.addColorStop(1.0, '#6c727a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 256);

  for (let i = 0; i < 240; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(32,36,42,0.09)' : 'rgba(255,255,255,0.08)';
    ctx.fillRect(Math.random() * 64, Math.random() * 256, 1.5, 6 + Math.random() * 20);
  }

  ctx.fillStyle = 'rgba(25,28,32,0.6)';
  ctx.fillRect(0, 0, 64, 3);
  ctx.fillRect(0, 253, 64, 3);
  ctx.fillStyle = '#363b42';
  for (const y of [8, 248]) {
    for (const x of [14, 32, 50]) {
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Amber retroreflector tab
  ctx.fillStyle = '#f5a614';
  ctx.fillRect(25, 120, 14, 16);
  ctx.strokeStyle = '#2d3238';
  ctx.lineWidth = 1;
  ctx.strokeRect(24.5, 119.5, 15, 17);

  const color = new THREE.CanvasTexture(c);
  color.wrapT = THREE.RepeatWrapping;
  color.colorSpace = THREE.SRGBColorSpace;

  const e = document.createElement('canvas');
  e.width = 64;
  e.height = 256;
  const ectx = e.getContext('2d')!;
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, 64, 256);
  ectx.fillStyle = '#ffb824';
  ectx.fillRect(25, 120, 14, 16);
  const glow = new THREE.CanvasTexture(e);
  glow.wrapT = THREE.RepeatWrapping;
  glow.colorSpace = THREE.SRGBColorSpace;
  return { color, glow };
}

/** Alternating black & yellow/white Indian highway Jersey median kerb striping texture. */
function makeMedianStripeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  // Concrete weathered upper body + bold painted yellow/black lower kerb chevron hazard band
  ctx.fillStyle = '#8b8f92';
  ctx.fillRect(0, 0, 128, 256);
  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, 38, 128);
  ctx.fillStyle = '#181b20';
  ctx.fillRect(0, 128, 38, 128);
  // Subtle grime dots
  for (let i = 0; i < 650; i++) {
    const shade = 40 + (i * 37) % 120;
    ctx.fillStyle = `rgba(${shade},${shade},${shade},0.16)`;
    ctx.fillRect((i * 73) % 128, (i * 139) % 256, 2, 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeChevronTexture(pointRight: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 160;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#111316';
  ctx.fillRect(0, 0, 128, 160);
  ctx.fillStyle = '#facc15';
  ctx.fillRect(7, 7, 114, 146);
  ctx.fillStyle = '#111316';
  ctx.beginPath();
  if (pointRight) {
    ctx.moveTo(30, 22);
    ctx.lineTo(62, 22);
    ctx.lineTo(102, 80);
    ctx.lineTo(62, 138);
    ctx.lineTo(30, 138);
    ctx.lineTo(70, 80);
  } else {
    ctx.moveTo(98, 22);
    ctx.lineTo(66, 22);
    ctx.lineTo(26, 80);
    ctx.lineTo(66, 138);
    ctx.lineTo(98, 138);
    ctx.lineTo(58, 80);
  }
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSpeedSignTexture(limit = '80'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#dc2626';
  ctx.beginPath();
  ctx.arc(64, 64, 62, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(64, 64, 47, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 54px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(limit, 64, 67);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Creates an authentic green Indian National Highway / Expressway overhead gantry canvas. */
function paintGantrySign(
  ctx: CanvasRenderingContext2D,
  title: string,
  subtitle: string,
  isGhat: boolean
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  ctx.fillStyle = isGhat ? '#0b4a6f' : '#0b5d38';
  ctx.fillRect(0, 0, w, h);

  // Crisp double white reflective border
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 7;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  // Yellow NH route shield on left
  ctx.fillStyle = '#facc15';
  ctx.fillRect(34, 34, 92, 60);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 4;
  ctx.strokeRect(34, 34, 92, 60);
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 28px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('NH-48', 80, 65);

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 40px "Inter", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, w * 0.54, 58);

  ctx.fillStyle = isGhat ? '#fde047' : '#d1fae5';
  ctx.font = '700 22px monospace';
  ctx.fillText(subtitle, w * 0.54, 102);

  // Crisp downward lane arrows along bottom edge
  ctx.fillStyle = '#ffffff';
  for (const ax of [w * 0.25, w * 0.5, w * 0.75]) {
    ctx.beginPath();
    ctx.moveTo(ax, 146);
    ctx.lineTo(ax - 15, 126);
    ctx.lineTo(ax + 15, 126);
    ctx.closePath();
    ctx.fill();
  }
}

/** Soft circular contact ambient occlusion texture grounded beneath each photographic tree. */
function makeTreeShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 31);
  g.addColorStop(0, 'rgba(0,0,0,0.52)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.26)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

/**
 * Builds a volumetric 3-plane crossed star-billboard geometry anchored flush at y = 0 (width = 1, height = 1).
 * Includes soft vertical ambient occlusion baked into vertex colors so trunks feel grounded and crowns glow in sun!
 */
function makeCrossCardGeometry(planes = 3, bottomShade = 0.64): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let p = 0; p < planes; p++) {
    const ang = (p / planes) * Math.PI;
    const dx = Math.cos(ang) * 0.5;
    const dz = Math.sin(ang) * 0.5;
    // Slightly upward-tilted soft foliage normals so cards never go black edge-on to sunlight!
    const nx = -Math.sin(ang) * 0.25;
    const nz = Math.cos(ang) * 0.25;
    const ny = 0.968;

    const base = p * 4;
    positions.push(
      -dx, 0, -dz,
       dx, 0,  dz,
       dx, 1,  dz,
      -dx, 1, -dz
    );
    for (let k = 0; k < 4; k++) normals.push(nx, ny, nz);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    colors.push(
      bottomShade, bottomShade * 1.01, bottomShade * 0.98,
      bottomShade, bottomShade * 1.01, bottomShade * 0.98,
      1.0, 1.0, 0.98,
      1.0, 1.0, 0.98
    );
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.setIndex(indices);
  return geom;
}

// ---------------------------------------------------------------------------
// Weather lighting presets calibrated to each genuine Poly Haven 360° Pure Sky
// ---------------------------------------------------------------------------
interface WeatherPreset {
  fog: number;
  fogDensity: number;
  sun: number;
  sunInt: number;
  sunDir: [number, number, number];
  hemiSky: number;
  hemiGround: number;
  hemiInt: number;
  fillInt: number;
  exposure: number;
  skyTint: number;
  treeTint: number;
  wet: boolean;
  rain: boolean;
  headlights: number;
}

const WEATHER: Record<WeatherMode, WeatherPreset> = {
  sunny: {
    fog: 0xc9dcf0,
    fogDensity: 0.0024,
    sun: 0xfff5e0,
    sunInt: 2.35,
    sunDir: [34, 48, 28],
    hemiSky: 0xbcdcf8,
    hemiGround: 0x4b5c34,
    hemiInt: 1.05,
    fillInt: 0.42,
    exposure: 1.02,
    skyTint: 0xffffff,
    treeTint: 0xf4f7ee,
    wet: false,
    rain: false,
    headlights: 0,
  },
  sunset: {
    fog: 0xdba982,
    fogDensity: 0.0029,
    sun: 0xffa85c,
    sunInt: 2.25,
    sunDir: [-44, 16, 48],
    hemiSky: 0xffcaa0,
    hemiGround: 0x3b3324,
    hemiInt: 0.86,
    fillInt: 0.35,
    exposure: 0.98,
    skyTint: 0xfff0e2,
    treeTint: 0xe6c8a8,
    wet: false,
    rain: false,
    headlights: 0.35,
  },
  rain: {
    fog: 0x8e9ba6,
    fogDensity: 0.0046,
    sun: 0xd4dde6,
    sunInt: 1.12,
    sunDir: [18, 42, 30],
    hemiSky: 0xa5b4c2,
    hemiGround: 0x2f3b28,
    hemiInt: 1.05,
    fillInt: 0.35,
    exposure: 0.95,
    skyTint: 0xd8e0e8,
    treeTint: 0xbcc7be,
    wet: true,
    rain: true,
    headlights: 0.42,
  },
  night: {
    fog: 0x0b1220,
    fogDensity: 0.0048,
    sun: 0x8fb0e8,
    sunInt: 0.36,
    sunDir: [-28, 36, 40],
    hemiSky: 0x344970,
    hemiGround: 0x0d1216,
    hemiInt: 0.44,
    fillInt: 0.14,
    exposure: 0.92,
    skyTint: 0x9ab2d8,
    treeTint: 0x2d3a4c,
    wet: false,
    rain: false,
    headlights: 1.0,
  },
};

interface Frame {
  z: number;
  cx: number;
  nx: number;
  nz: number;
  halfW: number;
  barLat: number;
  medW: number;
  ghatW: number;
}

interface TreeInstanceSlot {
  speciesIdx: number;
  side: -1 | 1;
  distFromShoulder: number;
  baseZ: number;
  height: number;
  rotY: number;
  shade: number;
}

interface BushInstanceSlot {
  side: -1 | 1;
  distFromShoulder: number;
  baseZ: number;
  height: number;
  rotY: number;
  shade: number;
}

interface Puff {
  mesh: THREE.Sprite;
  life: number;
  maxLife: number;
  vx: number;
  vy: number;
  vz: number;
  baseOpacity: number;
  grow: number;
  size: number;
}

export class Scene3D {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pmrem: THREE.PMREMGenerator;
  private envCache = new Map<WeatherMode, THREE.WebGLRenderTarget>();
  private skyTexCache = new Map<WeatherMode, THREE.Texture>();

  private sunLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private headlightL: THREE.SpotLight;
  private headlightR: THREE.SpotLight;
  private skyMesh: THREE.Mesh;
  private skyMat: THREE.MeshBasicMaterial;
  private hillBand: THREE.Group;
  private hillMats: THREE.MeshBasicMaterial[] = [];

  // Dynamic road & PBR terrain ribbons
  private frames: Frame[] = [];
  private asphaltGeom: THREE.BufferGeometry;
  private markingsGeom: THREE.BufferGeometry;
  private shoulderGeoms: [THREE.BufferGeometry, THREE.BufferGeometry];
  private vergeNearGeoms: [THREE.BufferGeometry, THREE.BufferGeometry];
  private vergeFarGeoms: [THREE.BufferGeometry, THREE.BufferGeometry];
  private cliffGeoms: [THREE.BufferGeometry, THREE.BufferGeometry];
  private railGeoms: [THREE.BufferGeometry, THREE.BufferGeometry];
  private medianLeftGeom: THREE.BufferGeometry;
  private medianRightGeom: THREE.BufferGeometry;
  private medianTopGeom: THREE.BufferGeometry;

  private asphaltMat: THREE.MeshStandardMaterial;
  private markingsMat: THREE.MeshStandardMaterial;
  private markingsCache = new Map<string, THREE.CanvasTexture>();
  private currentMarkKey = '';
  private activeMarkLanes: LaneCount = 4;
  private grassMat: THREE.MeshStandardMaterial;
  private ghatGroundMat: THREE.MeshStandardMaterial;
  private vergeFarMats: THREE.MeshStandardMaterial[];
  private cliffMat: THREE.MeshStandardMaterial;
  private railMat: THREE.MeshStandardMaterial;
  private medianSideMat: THREE.MeshStandardMaterial;
  private postMesh: THREE.InstancedMesh;
  private parapetMesh: THREE.InstancedMesh;
  private studAmberMesh: THREE.InstancedMesh;
  private studWhiteMesh: THREE.InstancedMesh;
  private studRedMesh: THREE.InstancedMesh;
  private studAmberMat: THREE.MeshBasicMaterial;
  private studWhiteMat: THREE.MeshBasicMaterial;
  private studRedMat: THREE.MeshBasicMaterial;

  // GPU-instanced REAL photographic trees & flowering bushes (zero low-poly cones!)
  private treeMeshes: THREE.InstancedMesh[] = [];
  private treeMats: THREE.MeshLambertMaterial[] = [];
  private treeSlots: TreeInstanceSlot[][] = [];
  private treeShadowMesh: THREE.InstancedMesh;
  private bushMesh: THREE.InstancedMesh;
  private bushMat: THREE.MeshLambertMaterial;
  private bushSlots: BushInstanceSlot[] = [];
  private medianBushMesh: THREE.InstancedMesh;

  // Overhead Indian expressway gantry signboard
  private gantryGroup: THREE.Group;
  private gantryCtx: CanvasRenderingContext2D;
  private gantryTex: THREE.CanvasTexture;
  private gantryLegL: THREE.Mesh;
  private gantryLegR: THREE.Mesh;
  private gantryBeam: THREE.Mesh;
  private gantryLabelKey = '';

  // Utility poles, sagging wires, chevron hairpin boards, speed signs & milestones
  private poleMeshes: THREE.Group[] = [];
  private wireLines: THREE.Line[] = [];
  private chevrons: { group: THREE.Group; board: THREE.Mesh }[] = [];
  private chevronMats: { right: THREE.Material; left: THREE.Material };
  private signMats: THREE.MeshStandardMaterial[] = [];
  private speedSigns: THREE.Group[] = [];
  private milestoneMesh: THREE.InstancedMesh;

  // Player Mahindra Scorpio-N & traffic
  private scorpio: ScorpioRig;
  private trafficMeshes: TrafficMesh[] = [];
  private puffs: Puff[] = [];
  private exhaustTimer = 0;
  private dustTimer = 0;
  private rainPoints: THREE.LineSegments;
  private rainActive = false;

  private lastSegIndex = Number.NaN;
  private originZ = 0;
  private cameraMode: CameraMode = 'chase';
  private weather: WeatherMode = 'sunny';
  private camYaw = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private orbitAzimuth = 0.68;
  private orbitElevation = 0.22;
  private orbitDist = 5.8;
  private isDraggingLook = false;
  private elapsed = 0;
  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private disposables: { dispose: () => void }[] = [];

  constructor(container: HTMLElement, car: CarSpec, paintHex: number, weather: WeatherMode) {
    this.container = container;
    this.weather = weather;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(
      container.clientWidth || window.innerWidth,
      container.clientHeight || window.innerHeight
    );
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();

    this.camera = new THREE.PerspectiveCamera(
      54,
      (container.clientWidth || window.innerWidth) /
        Math.max(1, container.clientHeight || window.innerHeight),
      0.1,
      780
    );

    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const loader = new THREE.TextureLoader();

    const loadPbr = (url: string, isColor: boolean, repeat = 1): THREE.Texture => {
      const t = loader.load(url);
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeat, repeat);
      t.anisotropy = isColor ? maxAniso : Math.min(4, maxAniso);
      if (isColor) t.colorSpace = THREE.SRGBColorSpace;
      this.disposables.push(t);
      return t;
    };

    // ---- 1. Real Poly Haven 360° Pure Sky Dome ----
    this.skyMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(680, 48, 28), this.skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -10;
    this.scene.add(this.skyMesh);

    // ---- 2. Lighting ----
    this.hemiLight = new THREE.HemisphereLight(0xbcdcf8, 0x4b5c34, 1.05);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff5e0, 2.35);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 145;
    const d = 24;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.00045;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight(0xb7d8f8, 0.42);
    this.scene.add(this.fillLight);

    // ---- 3. Real Poly Haven CC0 PBR Materials ----
    this.asphaltMat = new THREE.MeshStandardMaterial({
      map: loadPbr(PBR_URLS.asphalt.diff, true),
      normalMap: loadPbr(PBR_URLS.asphalt.nor, false),
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: loadPbr(PBR_URLS.asphalt.rough, false),
      roughness: 0.9,
      metalness: 0.06,
      envMapIntensity: 0.85,
      side: THREE.DoubleSide,
    });

    this.markingsMat = new THREE.MeshStandardMaterial({
      transparent: true,
      depthWrite: false,
      roughness: 0.72,
      metalness: 0.04,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });

    const gravelMat = new THREE.MeshStandardMaterial({
      map: loadPbr(PBR_URLS.gravel.diff, true),
      normalMap: loadPbr(PBR_URLS.gravel.nor, false),
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: loadPbr(PBR_URLS.gravel.rough, false),
      roughness: 0.96,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });

    this.grassMat = new THREE.MeshStandardMaterial({
      map: loadPbr(PBR_URLS.grass.diff, true),
      normalMap: loadPbr(PBR_URLS.grass.nor, false),
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughness: 0.93,
      metalness: 0,
      vertexColors: true,
      side: THREE.DoubleSide,
    });

    this.ghatGroundMat = new THREE.MeshStandardMaterial({
      map: loadPbr(PBR_URLS.ghatground.diff, true),
      normalMap: loadPbr(PBR_URLS.ghatground.nor, false),
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughness: 0.95,
      metalness: 0.02,
      vertexColors: true,
      side: THREE.DoubleSide,
    });

    this.vergeFarMats = [this.grassMat];

    this.cliffMat = new THREE.MeshStandardMaterial({
      map: loadPbr(PBR_URLS.cliff.diff, true),
      normalMap: loadPbr(PBR_URLS.cliff.nor, false),
      normalScale: new THREE.Vector2(1.35, 1.35),
      roughness: 0.94,
      metalness: 0.03,
      vertexColors: true,
      side: THREE.DoubleSide,
    });

    const concreteDiff = loadPbr(PBR_URLS.concrete.diff, true);
    const concreteNor = loadPbr(PBR_URLS.concrete.nor, false);
    const medianTopMat = new THREE.MeshStandardMaterial({
      map: concreteDiff,
      normalMap: concreteNor,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughness: 0.88,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const medianStripeTex = makeMedianStripeTexture();
    medianStripeTex.anisotropy = maxAniso;
    this.disposables.push(medianStripeTex);
    this.medianSideMat = new THREE.MeshStandardMaterial({
      map: medianStripeTex,
      normalMap: concreteNor,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.78,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });

    const railTex = makeGuardrailTextures();
    railTex.color.anisotropy = maxAniso;
    this.disposables.push(railTex.color, railTex.glow);
    this.railMat = new THREE.MeshStandardMaterial({
      map: railTex.color,
      emissive: 0xffffff,
      emissiveMap: railTex.glow,
      emissiveIntensity: 0.35,
      roughness: 0.38,
      metalness: 0.65,
      side: THREE.DoubleSide,
    });

    // ---- 4. Dynamic Corridor Ribbons ----
    for (let i = 0; i <= SEG_COUNT; i++) {
      this.frames.push({ z: 0, cx: 0, nx: 1, nz: 0, halfW: 8, barLat: 10, medW: 1, ghatW: 0 });
    }
    this.asphaltGeom = this.createRibbonMesh(this.asphaltMat, true, false, false);
    this.markingsGeom = this.createRibbonMesh(this.markingsMat, true, false, false);
    this.shoulderGeoms = [
      this.createRibbonMesh(gravelMat, true, false, false),
      this.createRibbonMesh(gravelMat, true, false, false),
    ];
    this.vergeNearGeoms = [
      this.createRibbonMesh(this.grassMat, true, false, true),
      this.createRibbonMesh(this.grassMat, true, false, true),
    ];
    this.vergeFarGeoms = [
      this.createRibbonMesh(this.grassMat, false, false, true),
      this.createRibbonMesh(this.grassMat, false, false, true),
    ];
    this.cliffGeoms = [
      this.createRibbonMesh(this.cliffMat, true, false, true),
      this.createRibbonMesh(this.cliffMat, true, false, true),
    ];
    this.railGeoms = [
      this.createRibbonMesh(this.railMat, false, true, false),
      this.createRibbonMesh(this.railMat, false, true, false),
    ];
    this.medianLeftGeom = this.createRibbonMesh(this.medianSideMat, true, true, false);
    this.medianRightGeom = this.createRibbonMesh(this.medianSideMat, true, true, false);
    this.medianTopGeom = this.createRibbonMesh(medianTopMat, true, false, false);

    // Steel guardrail posts (instanced)
    const postMat = new THREE.MeshStandardMaterial({ color: 0x7e8791, roughness: 0.48, metalness: 0.65 });
    this.postMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.86, 0.13), postMat, POSTS_PER_SIDE * 2);
    this.postMesh.frustumCulled = false;
    this.postMesh.castShadow = true;
    this.scene.add(this.postMesh);

    // Painted black-and-white concrete mountain ghat edge parapet blocks (visible on valley drop side in ghats!)
    const paraMat = new THREE.MeshStandardMaterial({ color: 0xebeef2, roughness: 0.72, map: concreteDiff });
    this.parapetMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.36, 0.82, 1.55), paraMat, 96);
    this.parapetMesh.frustumCulled = false;
    this.parapetMesh.castShadow = true;
    this.scene.add(this.parapetMesh);

    // Glowing 3D cat's-eye road studs (amber center, white lane dividers, red edge shoulders!)
    const studGeom = new THREE.BoxGeometry(0.14, 0.042, 0.22);
    this.studAmberMat = new THREE.MeshBasicMaterial({ color: 0xffbe2e });
    this.studWhiteMat = new THREE.MeshBasicMaterial({ color: 0xf0f6ff });
    this.studRedMat = new THREE.MeshBasicMaterial({ color: 0xff4040 });
    this.studAmberMesh = new THREE.InstancedMesh(studGeom, this.studAmberMat, STUD_ROWS * 2);
    this.studWhiteMesh = new THREE.InstancedMesh(studGeom, this.studWhiteMat, STUD_ROWS * 6);
    this.studRedMesh = new THREE.InstancedMesh(studGeom, this.studRedMat, STUD_ROWS * 2);
    for (const sm of [this.studAmberMesh, this.studWhiteMesh, this.studRedMesh]) {
      sm.frustumCulled = false;
      this.scene.add(sm);
    }

    // ---- 5. Layered Misty Distant Mountain Range Horizon ----
    this.hillBand = this.createDistantMountains();
    this.scene.add(this.hillBand);

    // ---- 6. GPU-Instanced Real Photographic 3D Trees & Roadside Bushes ----
    const treeCardGeom = makeCrossCardGeometry(3, 0.66);
    const bushCardGeom = makeCrossCardGeometry(3, 0.58);
    const shadowTex = makeTreeShadowTexture();
    this.disposables.push(treeCardGeom, bushCardGeom, shadowTex);

    const rand = seededRand(202607);
    const totalPerSpecies = [48, 42, 38, 62, 34]; // 224 full photographic trees in 5 draw calls!
    const spanZ = 420;
    let totalTrees = 0;

    TREE_ASSETS.forEach((spec, sIdx) => {
      const tTex = loader.load(spec.url);
      tTex.colorSpace = THREE.SRGBColorSpace;
      tTex.anisotropy = Math.min(4, maxAniso);
      this.disposables.push(tTex);

      const tMat = new THREE.MeshLambertMaterial({
        map: tTex,
        alphaTest: 0.44,
        side: THREE.DoubleSide,
        vertexColors: true,
      });
      this.treeMats.push(tMat);

      const count = totalPerSpecies[sIdx];
      totalTrees += count;
      const inst = new THREE.InstancedMesh(treeCardGeom, tMat, count);
      inst.frustumCulled = false;
      this.scene.add(inst);
      this.treeMeshes.push(inst);

      const slots: TreeInstanceSlot[] = [];
      for (let i = 0; i < count; i++) {
        const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
        // Denser scenic tree avenue framing the road corridor, thinning naturally out across rolling fields
        const distFromShoulder = 2.6 + Math.pow(rand(), 1.55) * 86;
        const height = spec.minH + rand() * (spec.maxH - spec.minH);
        slots.push({
          speciesIdx: sIdx,
          side,
          distFromShoulder,
          baseZ: ((i + rand() * 0.85) / count) * spanZ,
          height,
          rotY: rand() * Math.PI,
          shade: 0.82 + rand() * 0.28,
        });
      }
      this.treeSlots.push(slots);
    });

    // Soft grounded shadow pool beneath every tree trunk (1 instanced draw call)
    const shGeom = new THREE.PlaneGeometry(1, 1);
    shGeom.rotateX(-Math.PI / 2);
    const shMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    this.treeShadowMesh = new THREE.InstancedMesh(shGeom, shMat, totalTrees);
    this.treeShadowMesh.frustumCulled = false;
    this.scene.add(this.treeShadowMesh);

    // Flowering lush photographic roadside bushes + trimmed expressway median planter shrubs!
    const bushTex = loader.load(BUSH_ASSET.url);
    bushTex.colorSpace = THREE.SRGBColorSpace;
    bushTex.anisotropy = Math.min(4, maxAniso);
    this.disposables.push(bushTex);
    this.bushMat = new THREE.MeshLambertMaterial({
      map: bushTex,
      alphaTest: 0.44,
      side: THREE.DoubleSide,
      vertexColors: true,
    });

    const bushCount = 110;
    this.bushMesh = new THREE.InstancedMesh(bushCardGeom, this.bushMat, bushCount);
    this.bushMesh.frustumCulled = false;
    this.scene.add(this.bushMesh);
    for (let i = 0; i < bushCount; i++) {
      this.bushSlots.push({
        side: i % 2 === 0 ? -1 : 1,
        distFromShoulder: 0.65 + Math.pow(rand(), 2.2) * 28,
        baseZ: ((i + rand() * 0.9) / bushCount) * 380,
        height: 1.15 + rand() * 1.45,
        rotY: rand() * Math.PI,
        shade: 0.8 + rand() * 0.28,
      });
    }

    this.medianBushMesh = new THREE.InstancedMesh(bushCardGeom, this.bushMat, 48);
    this.medianBushMesh.frustumCulled = false;
    this.scene.add(this.medianBushMesh);

    // ---- 7. Overhead Indian Expressway Green Gantry Signboard ----
    const gCanvas = document.createElement('canvas');
    gCanvas.width = 768;
    gCanvas.height = 160;
    this.gantryCtx = gCanvas.getContext('2d')!;
    this.gantryTex = new THREE.CanvasTexture(gCanvas);
    this.gantryTex.colorSpace = THREE.SRGBColorSpace;
    this.gantryTex.anisotropy = maxAniso;
    this.disposables.push(this.gantryTex);
    const gantryFaceMat = new THREE.MeshStandardMaterial({
      map: this.gantryTex,
      emissive: 0xffffff,
      emissiveMap: this.gantryTex,
      emissiveIntensity: 0.16,
      roughness: 0.55,
    });
    this.signMats.push(gantryFaceMat);
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x9aa4af, roughness: 0.42, metalness: 0.72 });
    this.gantryGroup = new THREE.Group();
    this.gantryLegL = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 7.6, 10), steelMat);
    this.gantryLegR = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 7.6, 10), steelMat);
    this.gantryBeam = new THREE.Mesh(new THREE.BoxGeometry(1, 0.34, 0.34), steelMat);
    this.gantryBeam.position.y = 7.35;
    const signBox = new THREE.Mesh(new THREE.BoxGeometry(9.6, 2.0, 0.18), steelMat);
    signBox.position.set(0, 6.95, 0.08);
    const signFace = new THREE.Mesh(new THREE.PlaneGeometry(9.45, 1.88), gantryFaceMat);
    signFace.rotation.y = Math.PI;
    signFace.position.set(0, 6.95, -0.02);
    this.gantryGroup.add(this.gantryLegL, this.gantryLegR, this.gantryBeam, signBox, signFace);
    this.gantryGroup.visible = false;
    this.scene.add(this.gantryGroup);

    // ---- 8. Utility Poles, Chevrons, Speed Signs & Kilometer Milestones ----
    this.buildUtilityPoles();
    const chevR = makeChevronTexture(true);
    const chevL = makeChevronTexture(false);
    const speedTex = makeSpeedSignTexture('80');
    this.disposables.push(chevR, chevL, speedTex);
    const matR = new THREE.MeshStandardMaterial({ map: chevR, emissive: 0xffffff, emissiveMap: chevR, emissiveIntensity: 0.16, roughness: 0.55 });
    const matL = new THREE.MeshStandardMaterial({ map: chevL, emissive: 0xffffff, emissiveMap: chevL, emissiveIntensity: 0.16, roughness: 0.55 });
    const speedMat = new THREE.MeshStandardMaterial({ map: speedTex, emissive: 0xffffff, emissiveMap: speedTex, emissiveIntensity: 0.16, roughness: 0.55, transparent: true });
    this.chevronMats = { right: matR, left: matL };
    this.signMats.push(matR, matL, speedMat);
    this.buildSigns(speedMat);

    // Indian yellow-topped white kilometer milestone stones
    const mileMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.72 });
    this.milestoneMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 0.78, 0.24), mileMat, 6);
    this.milestoneMesh.frustumCulled = false;
    this.scene.add(this.milestoneMesh);

    // ---- 9. Player Mahindra Scorpio-N + Dual Night Headlamp Cones ----
    this.scorpio = createScorpioNModel(paintHex, car.badge);
    this.scorpio.root.rotation.order = 'YXZ';
    this.scene.add(this.scorpio.root);

    this.headlightL = new THREE.SpotLight(0xfff2da, 0, 165, 0.48, 0.68, 1.0);
    this.headlightL.position.set(0.68, 1.15, 2.25);
    this.headlightL.target.position.set(0.45, -0.5, 36);
    this.headlightR = new THREE.SpotLight(0xfff2da, 0, 165, 0.48, 0.68, 1.0);
    this.headlightR.position.set(-0.68, 1.15, 2.25);
    this.headlightR.target.position.set(-0.45, -0.5, 36);
    this.scorpio.root.add(this.headlightL, this.headlightL.target, this.headlightR, this.headlightR.target);

    this.initPuffs();
    this.rainPoints = this.createRainSystem();
    this.scene.add(this.rainPoints);

    this.refreshMarkingsTexture(0);
    this.setWeather(weather);
    this.rebuildRoad(0);
    this.handleResize();
  }

  private createRibbonMesh(
    material: THREE.Material,
    receiveShadow: boolean,
    castShadow: boolean,
    withVertexColors: boolean
  ): THREE.BufferGeometry {
    const verts = (SEG_COUNT + 1) * 2;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(verts * 2), 2));
    if (withVertexColors) {
      const cols = new Float32Array(verts * 3).fill(1);
      geom.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    }
    const indices: number[] = [];
    for (let i = 0; i < SEG_COUNT; i++) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    geom.setIndex(indices);
    const mesh = new THREE.Mesh(geom, material);
    mesh.frustumCulled = false;
    mesh.receiveShadow = receiveShadow;
    mesh.castShadow = castShadow;
    this.scene.add(mesh);
    this.disposables.push(geom);
    return geom;
  }

  private createDistantMountains(): THREE.Group {
    const group = new THREE.Group();
    const rings = [
      { radius: 420, baseH: 38, amp: 32, segs: 96, color: 0x6c8799 },
      { radius: 510, baseH: 64, amp: 48, segs: 96, color: 0x8da6ba },
    ];
    for (let rIdx = 0; rIdx < rings.length; rIdx++) {
      const r = rings[rIdx];
      const pos: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i <= r.segs; i++) {
        const a = (i / r.segs) * Math.PI * 2;
        const ridge =
          r.baseH +
          Math.sin(a * 7 + rIdx * 2.1) * r.amp * 0.52 +
          Math.cos(a * 13 - rIdx * 1.4) * r.amp * 0.30 +
          Math.sin(a * 23 + rIdx) * r.amp * 0.16 +
          Math.cos(a * 37) * r.amp * 0.08;
        const x = Math.sin(a) * r.radius;
        const z = Math.cos(a) * r.radius;
        pos.push(x, -45, z, x, ridge, z);
        if (i < r.segs) {
          const b = i * 2;
          idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
        }
      }
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geom.setIndex(idx);
      const mat = new THREE.MeshBasicMaterial({
        color: r.color,
        side: THREE.DoubleSide,
        fog: true,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.renderOrder = -5 + rIdx;
      group.add(mesh);
      this.hillMats.push(mat);
      this.disposables.push(geom);
    }
    return group;
  }

  private initPuffs(): void {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(255,255,255,0.88)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.34)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    this.disposables.push(tex);
    for (let i = 0; i < 28; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0, depthWrite: false })
      );
      sprite.visible = false;
      this.scene.add(sprite);
      this.puffs.push({ mesh: sprite, life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0, baseOpacity: 0.16, grow: 2, size: 0.25 });
    }
  }

  private spawnPuff(
    pos: THREE.Vector3,
    color: number,
    opacity: number,
    life: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    grow: number
  ): void {
    const puff = this.puffs.find((p) => p.life <= 0);
    if (!puff) return;
    puff.mesh.position.copy(pos);
    puff.life = life;
    puff.maxLife = life;
    puff.vx = vx;
    puff.vy = vy;
    puff.vz = vz;
    puff.baseOpacity = opacity;
    puff.grow = grow;
    puff.size = size;
    puff.mesh.visible = true;
    puff.mesh.scale.setScalar(size);
    puff.mesh.material.color.setHex(color);
    puff.mesh.material.opacity = opacity;
  }

  private buildUtilityPoles(): void {
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x4b3d2f, roughness: 0.92 });
    const insulMat = new THREE.MeshStandardMaterial({ color: 0xdbe2ea, roughness: 0.35 });
    const wireMat = new THREE.LineBasicMaterial({ color: 0x161a1f, transparent: true, opacity: 0.72 });
    const poleCount = 9;

    for (let i = 0; i < poleCount; i++) {
      const pole = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 8.8, 8), woodMat);
      post.position.y = 4.4;
      pole.add(post);
      const crossarm = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.13, 0.13), woodMat);
      crossarm.position.y = 8.1;
      pole.add(crossarm);
      for (const ix of [-0.82, 0, 0.82]) {
        const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.18, 6), insulMat);
        ins.position.set(ix, 8.26, 0);
        pole.add(ins);
      }
      this.poleMeshes.push(pole);
      this.scene.add(pole);
    }

    for (let w = 0; w < 3; w++) {
      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array((poleCount - 1) * 9 * 3), 3));
      const line = new THREE.Line(geom, wireMat);
      line.frustumCulled = false;
      this.wireLines.push(line);
      this.scene.add(line);
      this.disposables.push(geom);
    }
  }

  private buildSigns(speedMat: THREE.Material): void {
    const postMat = new THREE.MeshStandardMaterial({ color: 0x8b949e, roughness: 0.45, metalness: 0.65 });
    const backMat = new THREE.MeshStandardMaterial({ color: 0x6e7681, roughness: 0.58, metalness: 0.45 });

    for (let i = 0; i < 12; i++) {
      const group = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 2.15, 8), postMat);
      post.position.y = 1.07;
      group.add(post);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.84, 1.06, 0.03), backMat);
      back.position.y = 1.66;
      group.add(back);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 1.02), this.chevronMats.right);
      board.position.set(0, 1.66, 0.02);
      group.add(board);
      group.visible = false;
      this.scene.add(group);
      this.chevrons.push({ group, board });
    }

    for (let i = 0; i < 2; i++) {
      const group = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 2.55, 8), postMat);
      post.position.y = 1.27;
      group.add(post);
      const back = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.03, 20), backMat);
      back.rotation.x = Math.PI / 2;
      back.position.y = 2.18;
      group.add(back);
      const face = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.82), speedMat);
      face.position.set(0, 2.18, 0.02);
      group.add(face);
      this.scene.add(group);
      this.speedSigns.push(group);
    }
  }

  private createRainSystem(): THREE.LineSegments {
    const count = 820;
    const positions = new Float32Array(count * 6);
    for (let i = 0; i < count; i++) {
      const x = (Math.random() - 0.5) * 42;
      const y = Math.random() * 22;
      const z = (Math.random() - 0.5) * 56;
      positions.set([x, y, z, x + 0.06, y + 0.68, z], i * 6);
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const rain = new THREE.LineSegments(
      geom,
      new THREE.LineBasicMaterial({ color: 0xdbe6f2, transparent: true, opacity: 0.36 })
    );
    rain.frustumCulled = false;
    rain.visible = false;
    this.disposables.push(geom);
    return rain;
  }

  // -------------------------------------------------------------------------
  // Ribbon updates (Poly Haven PBR asphalt, gravel, grass/rock ground, cliff, median)
  // -------------------------------------------------------------------------
  private refreshMarkingsTexture(carZ: number): void {
    const lanes = laneCountAt(carZ + 24);
    const kind: RoadKind = roadKindAt(carZ + 24);
    const ghat = kind === 'ghat';
    const key = `${lanes}-${ghat}`;
    if (key === this.currentMarkKey) return;
    this.currentMarkKey = key;
    this.activeMarkLanes = lanes;
    this.lastSegIndex = Number.NaN; // immediately resync 3D cat's-eye studs to new lane texture!

    let tex = this.markingsCache.get(key);
    if (!tex) {
      tex = makeMarkingsOverlay(lanes, ghat);
      tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
      this.markingsCache.set(key, tex);
      this.disposables.push(tex);
    }
    this.markingsMat.map = tex;
    this.markingsMat.needsUpdate = true;

    // Switch side ground mesh material between lush Poly Haven grass & rocky mountain ghat terrain
    const targetGround = ghat ? this.ghatGroundMat : this.grassMat;
    if (this.vergeFarMats[0] !== targetGround) {
      this.vergeFarMats[0] = targetGround;
      this.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (
            obj.geometry === this.vergeNearGeoms[0] ||
            obj.geometry === this.vergeNearGeoms[1] ||
            obj.geometry === this.vergeFarGeoms[0] ||
            obj.geometry === this.vergeFarGeoms[1]
          ) {
            obj.material = targetGround;
          }
        }
      });
    }
  }

  private fillGeom(
    geom: THREE.BufferGeometry,
    vScale: number,
    fn: (
      f: Frame,
      vCoord: number
    ) => {
      latA: number;
      yA: number;
      uA: number;
      latB: number;
      yB: number;
      uB: number;
      colA?: [number, number, number];
      colB?: [number, number, number];
    }
  ): void {
    const pos = geom.attributes.position as THREE.BufferAttribute;
    const uv = geom.attributes.uv as THREE.BufferAttribute;
    const col = geom.attributes.color as THREE.BufferAttribute | undefined;
    const vBase = Math.floor(this.frames[0].z * vScale);

    for (let i = 0; i <= SEG_COUNT; i++) {
      const f = this.frames[i];
      const vCoord = f.z * vScale - vBase;
      const out = fn(f, vCoord);
      const ax = f.cx + out.latA * f.nx;
      const az = f.z + out.latA * f.nz;
      const bx = f.cx + out.latB * f.nx;
      const bz = f.z + out.latB * f.nz;
      // Flat cross-section slice elevation (eliminates unnatural twisted banking across wide sloped curves!)
      const sliceY = roadElevation(f.z);

      pos.setXYZ(i * 2, -ax, sliceY + out.yA, az - this.originZ);
      pos.setXYZ(i * 2 + 1, -bx, sliceY + out.yB, bz - this.originZ);
      uv.setXY(i * 2, out.uA, vCoord);
      uv.setXY(i * 2 + 1, out.uB, vCoord);

      if (col && out.colA && out.colB) {
        col.setXYZ(i * 2, out.colA[0], out.colA[1], out.colA[2]);
        col.setXYZ(i * 2 + 1, out.colB[0], out.colB[1], out.colB[2]);
      }
    }
    pos.needsUpdate = true;
    uv.needsUpdate = true;
    if (col) col.needsUpdate = true;
    geom.computeVertexNormals();
  }

  private rebuildRoad(carZ: number): void {
    const segIndex = Math.floor(carZ / SEG_LEN);
    if (segIndex === this.lastSegIndex) return;
    this.lastSegIndex = segIndex;

    const startZ = segIndex * SEG_LEN - BEHIND;
    for (let i = 0; i <= SEG_COUNT; i++) {
      const f = this.frames[i];
      const z = startZ + i * SEG_LEN;
      const dx = roadDX(z);
      const len = Math.sqrt(1 + dx * dx);
      f.z = z;
      f.cx = roadCenterX(z);
      f.nx = 1 / len;
      f.nz = -dx / len;
      f.halfW = roadHalfWidth(z);
      f.barLat = barrierLat(z);
      f.medW = medianWeightAt(z);
      f.ghatW = Math.max(cliffWeightAt(z, -1), cliffWeightAt(z, 1));
    }

    // 1. Uniform meter-scaled Poly Haven asphalt_05 surface (wound +Y upright; never stretches across 8 lanes!)
    const asphaltTileM = 5.4;
    this.fillGeom(this.asphaltGeom, 1 / asphaltTileM, (f) => ({
      latA: f.halfW,
      yA: 0.0,
      uA: f.halfW / asphaltTileM,
      latB: -f.halfW,
      yB: 0.0,
      uB: -f.halfW / asphaltTileM,
    }));

    // 2. Crisp thermoplastic lane-markings overlay (wound +Y upright; 0..1 across full tapered asphalt width)
    this.fillGeom(this.markingsGeom, 1 / 9.0, (f) => ({
      latA: f.halfW,
      yA: 0.024,
      uA: 1,
      latB: -f.halfW,
      yB: 0.024,
      uB: 0,
    }));

    // Helper guaranteeing latA > latB so EVERY horizontal terrain/shoulder surface normal points strictly UP (+Y)!
    const upright = (
      side: -1 | 1,
      dIn: number,
      yIn: number,
      uIn: number,
      dOut: number,
      yOut: number,
      uOut: number,
      colIn?: [number, number, number],
      colOut?: [number, number, number]
    ) => {
      const lIn = side * dIn;
      const lOut = side * dOut;
      if (lIn >= lOut) {
        return { latA: lIn, yA: yIn, uA: uIn, latB: lOut, yB: yOut, uB: uOut, colA: colIn, colB: colOut };
      }
      return { latA: lOut, yA: yOut, uA: uOut, latB: lIn, yB: yIn, uB: uIn, colA: colOut, colB: colIn };
    };

    // 3. Seamless welded 3-band PBR side terrain (0 -> CLIFF_RUN -> VERGE_MID -> VERGE_FAR) with correct +Y normals!
    const sides: [-1, 1] = [-1, 1];
    sides.forEach((side, sIdx) => {
      this.fillGeom(this.shoulderGeoms[sIdx], 1 / 3.4, (f) =>
        upright(side, f.halfW, 0.0, 0, f.halfW + SHOULDER_W, -0.055, SHOULDER_W / 3.4)
      );

      // Inner bank / welded mountain rock cliff sheet (dist 0 -> CLIFF_RUN = 10.5 m)
      this.fillGeom(this.cliffGeoms[sIdx], 1 / 11.0, (f) => {
        const sh = f.halfW + SHOULDER_W;
        const [y0, y1] = vergeKnotHeights(f.z, side);
        const cw = cliffWeightAt(f.z, side);
        const patch = 0.88 + 0.12 * Math.sin(f.z * 0.065 + side);
        const slopeLen = Math.hypot(CLIFF_RUN, y1 - y0);
        // Subtle lift of rock texture only where cliffWeight > 0.12; seamlessly merges into grass bank on plains!
        const yOff = cw > 0.08 ? 0.03 : -0.18;
        return upright(
          side,
          sh,
          y0 + yOff,
          0,
          sh + CLIFF_RUN,
          y1 + yOff,
          slopeLen / 10.0,
          [0.64 * patch, 0.62 * patch, 0.6 * patch],
          [patch, patch * 0.98, patch * 0.94]
        );
      });

      // Near ground band seamlessly welded from shoulder (0) -> CLIFF_RUN -> VERGE_MID
      // Uses grass/ghatground PBR across meadows & gently dips slightly under the rock sheet only on steep cliff faces!
      this.fillGeom(this.vergeNearGeoms[sIdx], 1 / 12.0, (f) => {
        const sh = f.halfW + SHOULDER_W;
        const [y0, y1, y2] = vergeKnotHeights(f.z, side);
        const cw = cliffWeightAt(f.z, side);
        const patch = 0.88 + 0.12 * Math.sin(f.z * 0.022 + side * 1.1) * Math.cos(f.z * 0.01);
        const startDist = cw > 0.08 ? CLIFF_RUN : 0;
        const startY = cw > 0.08 ? y1 : y0;
        const edgeShade = cw > 0.08 ? 0.92 : 0.8;
        return upright(
          side,
          sh + startDist,
          startY,
          startDist / 12.0,
          sh + VERGE_MID,
          y2,
          VERGE_MID / 12.0,
          [edgeShade * patch, edgeShade * 1.02 * patch, edgeShade * 0.97 * patch],
          [patch, patch * 1.01, patch * 0.97]
        );
      });

      // Far rolling horizon hills welded identically onto VERGE_MID -> VERGE_FAR
      this.fillGeom(this.vergeFarGeoms[sIdx], 1 / 22.0, (f) => {
        const sh = f.halfW + SHOULDER_W;
        const [, , y2, y3] = vergeKnotHeights(f.z, side);
        const patch = 0.86 + 0.14 * Math.cos(f.z * 0.016 - side * 1.7);
        return upright(
          side,
          sh + VERGE_MID,
          y2,
          0,
          sh + VERGE_FAR,
          y3,
          (VERGE_FAR - VERGE_MID) / 22.0,
          [patch, patch * 1.01, patch * 0.97],
          [0.78 * patch, 0.83 * patch, 0.78 * patch]
        );
      });

      // Galvanized W-beam steel guardrail with front normal pointing inward into the sunlit carriageway
      this.fillGeom(this.railGeoms[sIdx], 1 / POST_SPACING, (f) =>
        side < 0
          ? { latA: side * f.barLat, yA: 0.42, uA: 0, latB: side * f.barLat, yB: 0.76, uB: 1 }
          : { latA: side * f.barLat, yA: 0.76, uA: 1, latB: side * f.barLat, yB: 0.42, uB: 0 }
      );
    });

    // 4. Divided-highway central New Jersey concrete median barrier (correct outward & upward normals!)
    const medH = (f: Frame) => (f.medW > 0.02 ? -0.16 + f.medW * 0.98 : -0.95);
    this.fillGeom(this.medianLeftGeom, 1 / 4.2, (f) => {
      const top = medH(f);
      return { latA: -MEDIAN_HALF_W * 0.62, yA: top, uA: 1, latB: -MEDIAN_HALF_W, yB: top - 0.82, uB: 0 };
    });
    this.fillGeom(this.medianRightGeom, 1 / 4.2, (f) => {
      const top = medH(f);
      return { latA: MEDIAN_HALF_W, yA: top - 0.82, uA: 0, latB: MEDIAN_HALF_W * 0.62, yB: top, uB: 1 };
    });
    this.fillGeom(this.medianTopGeom, 1 / 4.2, (f) => {
      const top = medH(f);
      return { latA: MEDIAN_HALF_W * 0.62, yA: top, uA: 0.3, latB: -MEDIAN_HALF_W * 0.62, yB: top, uB: 0 };
    });

    // 5. Steel guardrail posts + painted mountain ghat concrete valley parapets
    const firstPost = Math.floor(startZ / POST_SPACING) + 1;
    let pIdx = 0;
    let paraIdx = 0;
    for (let k = 0; k < POSTS_PER_SIDE; k++) {
      const z = (firstPost + k) * POST_SPACING;
      const cx = roadCenterX(z);
      const dx = roadDX(z);
      const len = Math.sqrt(1 + dx * dx);
      const angle = Math.atan(dx);
      const sliceY = roadElevation(z);
      const bLat = barrierLat(z);

      for (const side of [-1, 1] as const) {
        const lat = side * (bLat + 0.08);
        const px = cx + lat / len;
        const pz = z - (lat * dx) / len;
        this.dummy.position.set(-px, sliceY + 0.34, pz - this.originZ);
        this.dummy.rotation.set(0, -angle, 0);
        this.dummy.scale.set(1, 1, 1);
        this.dummy.updateMatrix();
        this.postMesh.setMatrixAt(pIdx++, this.dummy.matrix);

        const vw = valleyWeightAt(z, side);
        if (vw > 0.25 && paraIdx < 96) {
          const vLat = side * (bLat + 0.38);
          const vx = cx + vLat / len;
          const vz = z - (vLat * dx) / len;
          this.dummy.position.set(-vx, sliceY + 0.36 * vw, vz - this.originZ);
          this.dummy.scale.set(1, vw, 1);
          this.dummy.updateMatrix();
          this.parapetMesh.setMatrixAt(paraIdx++, this.dummy.matrix);
        }
      }
    }
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    while (paraIdx < 96) this.parapetMesh.setMatrixAt(paraIdx++, this.dummy.matrix);
    this.postMesh.instanceMatrix.needsUpdate = true;
    this.parapetMesh.instanceMatrix.needsUpdate = true;

    // 6. Glowing 3D cat's-eye road studs (amber center, white lane lines, red outer shoulder edge!)
    const firstStud = Math.floor(startZ / STUD_SPACING) + 1;
    let ia = 0;
    let iw = 0;
    let ir = 0;
    const setStud = (mesh: THREE.InstancedMesh, slot: number, cx: number, sliceY: number, z: number, dx: number, len: number, lat: number, ang: number) => {
      const px = cx + lat / len;
      const pz = z - (lat * dx) / len;
      this.dummy.position.set(-px, sliceY + 0.032, pz - this.originZ);
      this.dummy.rotation.set(0, -ang, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(slot, this.dummy.matrix);
    };
    // Align 3D cat's-eyes to the exact normalized lane coordinates painted inside active makeMarkingsOverlay!
    const markLanes = this.activeMarkLanes;
    const markDivided = markLanes >= 4;
    const markMed = markDivided ? MEDIAN_HALF_W : 0;
    const markHalf = (markLanes * LANE_W) / 2 + HARD_STRIP_M + markMed;
    const markPerSide = markLanes / 2;

    for (let r = 0; r < STUD_ROWS; r++) {
      const z = (firstStud + r) * STUD_SPACING;
      const cx = roadCenterX(z);
      const sliceY = roadElevation(z);
      const dx = roadDX(z);
      const len = Math.sqrt(1 + dx * dx);
      const ang = Math.atan(dx);
      const scale = roadHalfWidth(z) / markHalf;

      for (const side of [-1, 1]) {
        const amberLat = side * (markDivided ? markMed + 0.14 : 0.22) * scale;
        const redLat = side * (markHalf - HARD_STRIP_M) * scale;
        if (ia < STUD_ROWS * 2) setStud(this.studAmberMesh, ia++, cx, sliceY, z, dx, len, amberLat, ang);
        if (ir < STUD_ROWS * 2) setStud(this.studRedMesh, ir++, cx, sliceY, z, dx, len, redLat, ang);
        for (let li = 1; li < markPerSide; li++) {
          const whiteLat = side * (markMed + li * LANE_W) * scale;
          if (iw < STUD_ROWS * 6) setStud(this.studWhiteMesh, iw++, cx, sliceY, z, dx, len, whiteLat, ang);
        }
      }
    }
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    while (ia < STUD_ROWS * 2) this.studAmberMesh.setMatrixAt(ia++, this.dummy.matrix);
    while (iw < STUD_ROWS * 6) this.studWhiteMesh.setMatrixAt(iw++, this.dummy.matrix);
    while (ir < STUD_ROWS * 2) this.studRedMesh.setMatrixAt(ir++, this.dummy.matrix);
    this.studAmberMesh.instanceMatrix.needsUpdate = true;
    this.studWhiteMesh.instanceMatrix.needsUpdate = true;
    this.studRedMesh.instanceMatrix.needsUpdate = true;

    // 7. Trimmed photographic median planter shrubs on wide 6- and 8-lane divided highways!
    const medSpacing = 9.0;
    const firstMed = Math.floor(startZ / medSpacing) + 1;
    let mbIdx = 0;
    for (let i = 0; i < 48; i++) {
      const z = (firstMed + i) * medSpacing;
      const effLanes = effectiveLanesAt(z);
      const medW = medianWeightAt(z);
      if (effLanes >= 5.2 && medW > 0.82) {
        const cx = roadCenterX(z);
        const y = roadElevation(z) + 0.72;
        this.dummy.position.set(-cx, y, z - this.originZ);
        this.dummy.rotation.set(0, i * 1.17, 0);
        this.dummy.scale.set(1.15, 0.82, 1.15);
        this.dummy.updateMatrix();
        this.medianBushMesh.setMatrixAt(mbIdx++, this.dummy.matrix);
      }
    }
    this.dummy.scale.set(0, 0, 0);
    this.dummy.updateMatrix();
    while (mbIdx < 48) this.medianBushMesh.setMatrixAt(mbIdx++, this.dummy.matrix);
    this.medianBushMesh.instanceMatrix.needsUpdate = true;

    // 8. Update GPU-instanced photographic trees & roadside bushes aligned to current road width & elevation!
    this.updatePhotographicFoliage(carZ);
    this.updateGantry(carZ);
  }

  private updatePhotographicFoliage(carZ: number): void {
    const spanZ = 440;
    const minZ = carZ - 36;
    let shadowCursor = 0;

    TREE_ASSETS.forEach((spec, sIdx) => {
      const inst = this.treeMeshes[sIdx];
      const slots = this.treeSlots[sIdx];

      for (let i = 0; i < slots.length; i++) {
        const sl = slots[i];
        const z = minZ + ((((sl.baseZ - minZ) % spanZ) + spanZ) % spanZ);
        const dx = roadDX(z);
        const invLen = 1 / Math.sqrt(1 + dx * dx);
        const sh = roadHalfWidth(z) + SHOULDER_W;
        const cw = cliffWeightAt(z, sl.side);
        const vw = valleyWeightAt(z, sl.side);

        // Keep tree trunks safely off the steep rock cliff face (0..CLIFF_RUN) so they crown the upper ridge!
        const minSafe = cw > 0.12 ? CLIFF_RUN + 3.2 : 3.2;
        const dist = sl.distFromShoulder < minSafe ? sl.distFromShoulder + minSafe : sl.distFromShoulder;

        const lat = sl.side * (sh + dist);
        const wx = -(roadCenterX(z) + lat * invLen);
        const wz = z - lat * dx * invLen - this.originZ;
        // Uses EXACT piecewise-linear height of the rendered terrain ribbon (zero floating trees!)
        const groundY = roadElevation(z) + renderedVergeY(z, sl.side, dist);
        const biomeScale =
          spec.id === 'pine'
            ? 0.92 + Math.max(cw, vw) * 0.28
            : spec.id === 'palm'
              ? 1.0 - Math.max(cw, vw) * 0.44
              : 1.0;
        const h = sl.height * biomeScale;
        const w = h * spec.aspect;

        // Slight extra embed on steep ghat ridges so the trunk base is firmly anchored into sloping earth
        const embed = 0.24 + (cw + vw) * 0.65;
        this.dummy.position.set(wx, groundY - embed, wz);
        this.dummy.rotation.set(0, sl.rotY, 0);
        this.dummy.scale.set(w, h, w);
        this.dummy.updateMatrix();
        inst.setMatrixAt(i, this.dummy.matrix);
        this.tmpColor.setRGB(sl.shade, sl.shade, sl.shade);
        inst.setColorAt(i, this.tmpColor);

        if (dist < 42 && cw < 0.15 && vw < 0.15) {
          const sr = w * 0.72;
          this.dummy.position.set(wx, groundY + 0.06, wz);
          this.dummy.rotation.set(-Math.atan(roadSlope(z)), -Math.atan(dx), 0);
          this.dummy.scale.set(sr, 1, sr);
        } else {
          this.dummy.scale.set(0, 0, 0);
        }
        this.dummy.updateMatrix();
        this.treeShadowMesh.setMatrixAt(shadowCursor++, this.dummy.matrix);
      }

      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    });
    this.treeShadowMesh.instanceMatrix.needsUpdate = true;

    // Roadside flowering lush tropical bushes aligned perpendicularly onto exact terrain height
    const bSpan = 400;
    for (let i = 0; i < this.bushSlots.length; i++) {
      const b = this.bushSlots[i];
      const z = minZ + ((((b.baseZ - minZ) % bSpan) + bSpan) % bSpan);
      const dx = roadDX(z);
      const invLen = 1 / Math.sqrt(1 + dx * dx);
      const cw = cliffWeightAt(z, b.side);
      const vw = valleyWeightAt(z, b.side);
      const sh = roadHalfWidth(z) + SHOULDER_W;
      const dist = cw > 0.12 ? b.distFromShoulder + CLIFF_RUN + 1.8 : b.distFromShoulder;
      const lat = b.side * (sh + dist);
      const wx = -(roadCenterX(z) + lat * invLen);
      const wz = z - lat * dx * invLen - this.originZ;
      const groundY = roadElevation(z) + renderedVergeY(z, b.side, dist);
      const w = b.height * BUSH_ASSET.aspect;
      this.dummy.position.set(wx, groundY - 0.16 - (cw + vw) * 0.35, wz);
      this.dummy.rotation.set(0, b.rotY, 0);
      this.dummy.scale.set(w, b.height, w);
      this.dummy.updateMatrix();
      this.bushMesh.setMatrixAt(i, this.dummy.matrix);
      this.tmpColor.setRGB(b.shade, b.shade, b.shade);
      this.bushMesh.setColorAt(i, this.tmpColor);
    }
    this.bushMesh.instanceMatrix.needsUpdate = true;
    if (this.bushMesh.instanceColor) this.bushMesh.instanceColor.needsUpdate = true;
  }

  private updateGantry(carZ: number): void {
    const cur = segmentAt(carZ);
    const nxt = nextSegmentAfter(carZ);
    // Place expressway overhead gantry 110 m before every upcoming highway/ghat section change
    const targetZ = Math.max(260, cur.start + cur.length - 110);
    const rel = targetZ - carZ;
    if (rel < -24 || rel > 370) {
      this.gantryGroup.visible = false;
      return;
    }
    this.gantryGroup.visible = true;
    const isGhat = nxt.kind === 'ghat';
    const key = `${nxt.id}-${nxt.label}`;
    if (key !== this.gantryLabelKey) {
      this.gantryLabelKey = key;
      const sub = isGhat ? 'STEEP GRADE & CURVES · USE LOW GEAR' : `${nxt.lanes} LANES AHEAD · SPEED LIMIT 80`;
      paintGantrySign(this.gantryCtx, nxt.label, sub, isGhat);
      this.gantryTex.needsUpdate = true;
    }
    const spanHalf = barrierLat(targetZ) + 0.85;
    this.gantryLegL.position.set(spanHalf, 3.65, 0);
    this.gantryLegR.position.set(-spanHalf, 3.65, 0);
    this.gantryBeam.scale.set(spanHalf * 2 + 0.6, 1, 1);

    const cx = roadCenterX(targetZ);
    const y = roadElevation(targetZ);
    this.gantryGroup.position.set(-cx, y, targetZ - this.originZ);
    this.gantryGroup.rotation.y = -Math.atan(roadDX(targetZ));
  }

  private updateUtilityPoles(carZ: number): void {
    const spacing = 46;
    const base = Math.floor(carZ / spacing) - 1;
    const poles: { x: number; y: number; z: number; cos: number; sin: number }[] = [];

    for (let i = 0; i < this.poleMeshes.length; i++) {
      const z = (base + i) * spacing;
      const dx = roadDX(z);
      const invLen = 1 / Math.sqrt(1 + dx * dx);
      const sinA = dx * invLen;
      const side: -1 | 1 = -1;
      const sh = roadHalfWidth(z) + SHOULDER_W;
      const cw = cliffWeightAt(z, side);
      const vw = valleyWeightAt(z, side);
      const dist = cw > 0.15 || vw > 0.15 ? 0.2 : 3.8;
      const lat = side * (sh + dist);
      const wx = -(roadCenterX(z) + lat * invLen);
      const wz = z - lat * sinA - this.originZ;
      const y = roadElevation(z) + renderedVergeY(z, side, dist) - 0.15;
      this.poleMeshes[i].position.set(wx, y, wz);
      this.poleMeshes[i].rotation.y = -Math.atan(dx);
      poles.push({ x: wx, y: y + 8.3, z: wz, cos: invLen, sin: sinA });
    }

    const samples = 8;
    [-0.82, 0, 0.82].forEach((armOff, wIdx) => {
      const pos = this.wireLines[wIdx].geometry.attributes.position as THREE.BufferAttribute;
      let cursor = 0;
      for (let i = 0; i < poles.length - 1; i++) {
        const a = poles[i];
        const b = poles[i + 1];
        const ax = a.x + armOff * a.cos;
        const az = a.z + armOff * a.sin;
        const bx = b.x + armOff * b.cos;
        const bz = b.z + armOff * b.sin;
        for (let s = 0; s <= samples; s++) {
          const t = s / samples;
          const sag = Math.sin(t * Math.PI) * 1.05;
          pos.setXYZ(cursor++, ax + (bx - ax) * t, a.y + (b.y - a.y) * t - sag, az + (bz - az) * t);
        }
      }
      pos.needsUpdate = true;
    });
  }

  private placeSign(group: THREE.Group, z: number, side: -1 | 1, extra = 0.85): void {
    const dx = roadDX(z);
    const invLen = 1 / Math.sqrt(1 + dx * dx);
    const lat = side * (barrierLat(z) + extra);
    const wx = -(roadCenterX(z) + lat * invLen);
    const wz = z - lat * dx * invLen - this.originZ;
    group.position.set(wx, roadElevation(z) - 0.06, wz);
    group.rotation.y = Math.PI - Math.atan(dx);
  }

  private updateSigns(carZ: number): void {
    const step = 34;
    const first = Math.floor(carZ / step) + 1;
    for (let i = 0; i < this.chevrons.length; i++) {
      const z = (first + i) * step;
      const k = roadCurvature(z);
      const sign = this.chevrons[i];
      if (Math.abs(k) < 0.0024) {
        sign.group.visible = false;
        continue;
      }
      sign.group.visible = true;
      const bendsRight = k > 0;
      sign.board.material = bendsRight ? this.chevronMats.right : this.chevronMats.left;
      this.placeSign(sign.group, z, bendsRight ? -1 : 1, 0.72);
    }

    const firstSpeed = Math.floor((carZ - 20) / 480) + 1;
    for (let i = 0; i < this.speedSigns.length; i++) {
      const sz = Math.max(120, (firstSpeed + i) * 480 - 240);
      this.placeSign(this.speedSigns[i], sz, -1, 1.05);
    }

    // Yellow kilometer milestones every 200 m on left edge
    const firstMile = Math.floor((carZ - 20) / 200) + 1;
    for (let i = 0; i < 6; i++) {
      const mz = Math.max(80, (firstMile + i) * 200);
      const mdx = roadDX(mz);
      const invLen = 1 / Math.sqrt(1 + mdx * mdx);
      const lat = -(barrierLat(mz) + 0.65);
      const wx = -(roadCenterX(mz) + lat * invLen);
      const wz = mz - lat * mdx * invLen - this.originZ;
      this.dummy.position.set(wx, roadElevation(mz) + 0.34, wz);
      this.dummy.rotation.set(0, -Math.atan(mdx), 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.milestoneMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.milestoneMesh.instanceMatrix.needsUpdate = true;
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------
  public initTraffic(vehicles: TrafficVehicle[]): void {
    for (const v of vehicles) {
      const mesh = buildTrafficMesh(v.kind, v.color);
      mesh.group.visible = false;
      this.scene.add(mesh.group);
      this.trafficMeshes.push(mesh);
    }
  }

  public forceRoadRebuild(): void {
    this.lastSegIndex = Number.NaN;
    this.currentMarkKey = '';
    this.gantryLabelKey = '';
  }

  public setCarColor(hexColor: number): void {
    this.scorpio.setPaintColor(hexColor);
  }

  public setCarBadge(badge: string): void {
    this.scorpio.setBadge(badge);
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.resetLook();
  }

  public setLookDragging(active: boolean): void {
    this.isDraggingLook = active;
  }

  public addLookDelta(dx: number, dy: number): void {
    if (this.cameraMode === 'side') {
      this.orbitAzimuth -= dx * 0.007;
      this.orbitElevation = Math.max(0.06, Math.min(1.15, this.orbitElevation + dy * 0.005));
    } else if (isInteriorCamera(this.cameraMode)) {
      this.lookYaw = Math.max(-1.35, Math.min(1.35, this.lookYaw + dx * 0.0045));
      this.lookPitch = Math.max(-0.62, Math.min(0.55, this.lookPitch - dy * 0.004));
    } else if (this.cameraMode === 'chase' || this.cameraMode === 'chase-far') {
      this.lookYaw = Math.max(-1.05, Math.min(1.05, this.lookYaw + dx * 0.005));
      this.lookPitch = Math.max(-0.25, Math.min(0.45, this.lookPitch + dy * 0.004));
    }
  }

  public addZoomDelta(deltaY: number): void {
    if (this.cameraMode === 'side') {
      this.orbitDist = Math.max(3.4, Math.min(12.5, this.orbitDist + deltaY * 0.004));
    }
  }

  public resetLook(): void {
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.orbitAzimuth = 0.68;
    this.orbitElevation = 0.2;
    this.orbitDist = 5.65;
  }

  private applySkyAndIBL(weather: WeatherMode): void {
    const cachedTex = this.skyTexCache.get(weather);
    const cachedEnv = this.envCache.get(weather);
    if (cachedTex && cachedEnv) {
      this.skyMat.map = cachedTex;
      this.skyMat.needsUpdate = true;
      this.scene.environment = cachedEnv.texture;
      return;
    }
    const loader = new THREE.TextureLoader();
    loader.load(SKY_URLS[weather], (tex) => {
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      const envRT = this.pmrem.fromEquirectangular(tex);
      this.skyTexCache.set(weather, tex);
      this.envCache.set(weather, envRT);
      this.disposables.push(tex);
      if (this.weather === weather) {
        this.skyMat.map = tex;
        this.skyMat.needsUpdate = true;
        this.scene.environment = envRT.texture;
      }
    });
  }

  public setWeather(weather: WeatherMode): void {
    this.weather = weather;
    const p = WEATHER[weather];

    this.skyMat.color.setHex(p.skyTint);
    this.scene.background = new THREE.Color(p.fog);
    this.applySkyAndIBL(weather);

    this.scene.fog = new THREE.FogExp2(p.fog, p.fogDensity);
    this.sunLight.color.setHex(p.sun);
    this.sunLight.intensity = p.sunInt;
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiInt;
    this.fillLight.intensity = p.fillInt;
    this.renderer.toneMappingExposure = p.exposure;

    // Tint photographic trees & mountain horizon silhouettes cleanly into the scene atmosphere!
    for (const tm of this.treeMats) tm.color.setHex(p.treeTint);
    this.bushMat.color.setHex(p.treeTint);

    const fogCol = new THREE.Color(p.fog);
    if (this.hillMats[0]) {
      this.hillMats[0].color.setHex(weather === 'night' ? 0x101a2a : 0x456055).lerp(fogCol, 0.42);
    }
    if (this.hillMats[1]) {
      this.hillMats[1].color.setHex(weather === 'night' ? 0x0c1422 : 0x56706d).lerp(fogCol, 0.68);
    }

    // Glossy rain-soaked asphalt reflections vs rich dry mineral grip
    this.asphaltMat.roughness = p.wet ? 0.24 : 0.9;
    this.asphaltMat.metalness = p.wet ? 0.34 : 0.06;
    this.asphaltMat.envMapIntensity = p.wet ? 1.55 : 0.78;
    this.asphaltMat.needsUpdate = true;

    // Dual headlamp beams, cat's-eyes & road signs pop dynamically at dusk/rain/night
    this.headlightL.intensity = 660 * p.headlights;
    this.headlightR.intensity = 660 * p.headlights;
    this.railMat.emissiveIntensity = 0.32 + 1.75 * p.headlights;
    for (const m of this.signMats) m.emissiveIntensity = 0.14 + 0.85 * p.headlights;
    for (const t of this.trafficMeshes) t.headMat.emissiveIntensity = 1.6 + 2.8 * p.headlights;
    this.studAmberMat.color.setHex(p.headlights > 0.3 ? 0xffcf40 : 0xd99b26);
    this.studWhiteMat.color.setHex(p.headlights > 0.3 ? 0xffffff : 0xcbd5e1);
    this.studRedMat.color.setHex(p.headlights > 0.3 ? 0xff4545 : 0xb91c1c);

    this.rainActive = p.rain;
    this.rainPoints.visible = p.rain;
  }

  public handleResize(): void {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private updatePuffs(state: PhysicsState, dt: number): void {
    if (state.engineRunning || state.cranking) {
      this.exhaustTimer += dt;
      if (this.exhaustTimer >= (state.turboBoost > 0.35 ? 0.05 : 0.16)) {
        this.exhaustTimer = 0;
        const tip = this.scorpio.exhaustTipLocal.clone();
        this.scorpio.bodyGroup.localToWorld(tip);
        const sooty = state.turboBoost > 0.5;
        this.spawnPuff(
          tip,
          sooty ? 0x5b6168 : 0xdfe3e7,
          sooty ? 0.2 : 0.07,
          0.55 + Math.random() * 0.25,
          (Math.random() - 0.5) * 0.22,
          0.2 + Math.random() * 0.18,
          -0.25,
          0.22,
          2.2
        );
      }
    }

    if (state.offroad > 0.3 && Math.abs(state.speedKmh) > 8) {
      this.dustTimer += dt;
      if (this.dustTimer >= 0.05) {
        this.dustTimer = 0;
        const local = new THREE.Vector3(state.lateral < 0 ? 0.86 : -0.86, 0.18, -1.7);
        this.scorpio.root.localToWorld(local);
        this.spawnPuff(
          local,
          0xbba889,
          0.32 * state.offroad,
          0.9 + Math.random() * 0.45,
          (Math.random() - 0.5) * 0.85,
          0.48 + Math.random() * 0.45,
          0,
          0.7,
          3.8
        );
      }
    }

    for (const p of this.puffs) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      const progress = 1 - p.life / p.maxLife;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.scale.setScalar(p.size * (1 + progress * p.grow));
      p.mesh.material.opacity = (1 - progress) * p.baseOpacity;
    }
  }

  private updateTraffic(traffic: TrafficVehicle[]): void {
    const blinkOn = Math.floor(this.elapsed * 2.6) % 2 === 0;
    for (let i = 0; i < traffic.length && i < this.trafficMeshes.length; i++) {
      const v = traffic[i];
      const m = this.trafficMeshes[i];
      m.group.visible = v.active;
      if (!v.active) continue;
      const dx = roadDX(v.z);
      const len = Math.sqrt(1 + dx * dx);
      const x = roadCenterX(v.z) + v.lateral / len;
      const z = v.z - (v.lateral * dx) / len;
      // Match flat cross-section elevation of slice v.z so AI tires sit 0.00 m flush on wide sloped curves!
      m.group.position.set(-x, roadElevation(v.z), z - this.originZ);
      m.group.rotation.set(
        -Math.atan(roadSlope(v.z)) * v.dir,
        -Math.atan(dx) + (v.dir < 0 ? Math.PI : 0),
        0
      );
      m.brakeMat.emissiveIntensity = v.braking ? 3.4 : 0.9;
      m.hazardMat.emissiveIntensity = v.crashedTimer > 0 && blinkOn ? 3.2 : 0.1;
    }
  }

  public render(
    state: PhysicsState,
    dt: number,
    trafficSide: 'left' | 'right',
    traffic: TrafficVehicle[],
    inputs: ControlInputs | null,
    car: CarSpec
  ): void {
    this.elapsed += dt;

    const origin = Math.floor(state.z / ORIGIN_STEP) * ORIGIN_STEP;
    if (origin !== this.originZ) {
      this.originZ = origin;
      this.lastSegIndex = Number.NaN;
      for (const p of this.puffs) {
        p.life = 0;
        p.mesh.visible = false;
      }
    }
    this.refreshMarkingsTexture(state.z);
    this.rebuildRoad(state.z);

    const carX = -state.x;
    const carZ = state.z - this.originZ;

    this.updateUtilityPoles(state.z);
    this.updateSigns(state.z);
    this.updateTraffic(traffic);

    // Player Scorpio-N
    const shudderX = (Math.random() - 0.5) * state.shudderIntensity * 0.025;
    const shudderY = (Math.random() - 0.5) * state.shudderIntensity * 0.02;
    this.scorpio.root.position.set(carX + shudderX, state.y + shudderY, carZ);
    this.scorpio.root.rotation.set(-state.slopeRad, -state.heading, 0);
    this.scorpio.bodyGroup.rotation.set(-state.pitchOffset, 0, state.rollOffset);
    this.scorpio.root.updateMatrixWorld(true);

    this.updatePuffs(state, dt);

    const preset = WEATHER[this.weather];
    this.sunLight.position.set(
      carX + preset.sunDir[0],
      state.y + preset.sunDir[1],
      carZ + preset.sunDir[2]
    );
    this.sunLight.target.position.set(carX, state.y, carZ + 5);
    this.fillLight.position.set(carX - preset.sunDir[0] * 0.6, state.y + 18, carZ - 26);

    // 9 Camera Viewpoints
    const jitterY = (Math.random() - 0.5) * state.shudderIntensity * 0.015;
    const isRHD = trafficSide === 'left';
    const driverX = isRHD ? -0.4 : 0.4;
    const passX = -driverX;
    let baseFov = 54;

    if (this.cameraMode === 'chase' || this.cameraMode === 'chase-far') {
      const isFar = this.cameraMode === 'chase-far';
      if (!this.isDraggingLook) {
        this.lookYaw += (0 - this.lookYaw) * Math.min(1, dt * 3.2);
        this.lookPitch += (0 - this.lookPitch) * Math.min(1, dt * 3.2);
      }
      this.camYaw += angleDiff(state.heading, this.camYaw) * Math.min(1, dt * 4.5);
      const yaw = this.camYaw + this.lookYaw;
      const fx = -Math.sin(yaw);
      const fz = Math.cos(yaw);
      const dist = (isFar ? 10.6 : 6.85) + Math.min(isFar ? 1.4 : 0.85, Math.abs(state.speedKmh) * 0.006);
      const height = (isFar ? 3.5 : 1.94) + this.lookPitch * 4.5;
      const px = carX - fx * dist;
      const pz = carZ - fz * dist;
      const camGroundY = roadElevation(roadSliceZ(-px, pz + this.originZ));
      this.camera.position.set(px, camGroundY + Math.max(0.85, height) + jitterY, pz);

      const hfx = -Math.sin(this.camYaw);
      const hfz = Math.cos(this.camYaw);
      const lookDist = isFar ? 28 : 24;
      const lx = carX + hfx * lookDist;
      const lz = carZ + hfz * lookDist;
      const lookGroundY = roadElevation(roadSliceZ(-lx, lz + this.originZ));
      this.camera.lookAt(lx, lookGroundY + (isFar ? 1.15 : 1.28), lz);
    } else {
      this.camYaw = state.heading;
      if (this.cameraMode === 'side') {
        baseFov = 48;
        const kerbSign = isRHD ? 1 : -1;
        const az = this.orbitAzimuth * kerbSign;
        const el = this.orbitElevation;
        const r = this.orbitDist;
        const camPos = new THREE.Vector3(
          Math.sin(az) * Math.cos(el) * r,
          1.05 + Math.sin(el) * r + jitterY,
          Math.cos(az) * Math.cos(el) * r
        );
        this.scorpio.root.localToWorld(camPos);
        this.camera.position.copy(camPos);
        const target = new THREE.Vector3(0, 1.02, 0.05);
        this.scorpio.root.localToWorld(target);
        this.camera.lookAt(target);
      } else if (this.cameraMode === 'top') {
        baseFov = 58;
        const camPos = new THREE.Vector3(0, 22.0, -18.5);
        this.scorpio.root.localToWorld(camPos);
        this.camera.position.copy(camPos);
        const target = new THREE.Vector3(0, 0.5, 13);
        this.scorpio.root.localToWorld(target);
        this.camera.lookAt(target);
      } else if (this.cameraMode === 'bonnet') {
        baseFov = 56;
        const camPos = new THREE.Vector3(0, 1.66 + jitterY, 0.72);
        this.scorpio.bodyGroup.localToWorld(camPos);
        this.camera.position.copy(camPos);
        const target = new THREE.Vector3(0, 1.22, 26);
        this.scorpio.root.localToWorld(target);
        this.camera.lookAt(target);
      } else if (this.cameraMode === 'bumper') {
        baseFov = 62;
        const camPos = new THREE.Vector3(0, 0.62 + jitterY * 1.2, 2.38);
        this.scorpio.root.localToWorld(camPos);
        this.camera.position.copy(camPos);
        const target = new THREE.Vector3(0, 0.75, 28);
        this.scorpio.root.localToWorld(target);
        this.camera.lookAt(target);
      } else if (this.cameraMode === 'cockpit') {
        baseFov = 66;
        const gBack = Math.max(-0.03, Math.min(0.03, -state.accelMs2 * 0.004));
        const gSide = Math.max(-0.025, Math.min(0.025, state.latAccel * 0.0035));
        const eye = new THREE.Vector3(driverX + gSide, 1.46 + jitterY * 0.6, -0.25 + gBack);
        const baseYaw = state.steerInput * 0.08 + this.lookYaw + (isRHD ? -0.05 : 0.05);
        const basePitch = -0.15 + this.lookPitch;
        const dir = new THREE.Vector3(
          -Math.sin(baseYaw) * Math.cos(basePitch),
          Math.sin(basePitch),
          Math.cos(baseYaw) * Math.cos(basePitch)
        );
        const target = eye.clone().add(dir.multiplyScalar(10));
        this.scorpio.bodyGroup.localToWorld(eye);
        this.scorpio.bodyGroup.localToWorld(target);
        this.camera.position.copy(eye);
        this.camera.lookAt(target);
      } else if (this.cameraMode === 'passenger') {
        baseFov = 66;
        const eye = new THREE.Vector3(passX * 0.9, 1.45 + jitterY * 0.5, -0.22);
        const baseYaw = (isRHD ? 0.25 : -0.25) + this.lookYaw;
        const basePitch = -0.17 + this.lookPitch;
        const dir = new THREE.Vector3(
          -Math.sin(baseYaw) * Math.cos(basePitch),
          Math.sin(basePitch),
          Math.cos(baseYaw) * Math.cos(basePitch)
        );
        const target = eye.clone().add(dir.multiplyScalar(10));
        this.scorpio.bodyGroup.localToWorld(eye);
        this.scorpio.bodyGroup.localToWorld(target);
        this.camera.position.copy(eye);
        this.camera.lookAt(target);
      } else {
        baseFov = 68;
        const eye = new THREE.Vector3(0, 1.47 + jitterY * 0.5, -0.82);
        const baseYaw = this.lookYaw;
        const basePitch = -0.14 + this.lookPitch;
        const dir = new THREE.Vector3(
          -Math.sin(baseYaw) * Math.cos(basePitch),
          Math.sin(basePitch),
          Math.cos(baseYaw) * Math.cos(basePitch)
        );
        const target = eye.clone().add(dir.multiplyScalar(10));
        this.scorpio.bodyGroup.localToWorld(eye);
        this.scorpio.bodyGroup.localToWorld(target);
        this.camera.position.copy(eye);
        this.camera.lookAt(target);
      }
    }

    // Update Scorpio-N wheels, live 3D gauges/nav, and photorealistic human portrait angle blend using fresh camera pos!
    this.scorpio.update(
      state,
      inputs,
      car,
      trafficSide,
      this.weather,
      this.cameraMode,
      this.camera.position,
      this.elapsed
    );

    const speedBoost = isInteriorCamera(this.cameraMode)
      ? Math.min(9, Math.abs(state.speedKmh) * 0.036)
      : Math.min(13, Math.abs(state.speedKmh) * 0.052);
    const fov = baseFov + speedBoost;
    if (Math.abs(fov - this.camera.fov) > 0.05) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }

    // Center real photographic Poly Haven 360° sky dome gently rotating for subtle living cloud drift
    this.skyMesh.position.copy(this.camera.position);
    this.skyMesh.rotation.y = this.elapsed * 0.0022;
    this.hillBand.position.set(this.camera.position.x, state.y - 6, this.camera.position.z);

    if (this.rainActive) {
      this.rainPoints.position.set(this.camera.position.x, state.y, this.camera.position.z + 14);
      const pos = this.rainPoints.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i += 2) {
        let ry = pos.getY(i) - dt * 32;
        if (ry < 0) ry += 22;
        pos.setY(i, ry);
        pos.setY(i + 1, ry + 0.68);
      }
      pos.needsUpdate = true;
    }

    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.scorpio.dispose();
    for (const d of this.disposables) d.dispose();
    for (const rt of this.envCache.values()) rt.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
