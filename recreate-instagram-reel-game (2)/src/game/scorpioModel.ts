import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { CAR_PHOTO_URLS, HUMAN_PHOTO_URLS } from './assets';
import { buildRealHumanFigure, RealHumanRig } from './realHumans';
import { createScorpioInterior, ScorpioInteriorRig } from './scorpioInterior';
import {
  CameraMode,
  CarSpec,
  ControlInputs,
  isInteriorCamera,
  PhysicsState,
  WeatherMode,
} from './types';

function makeTwinPeaksTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 128);
  drawTwinPeaks(ctx, 128, 64, 212, 92);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawTwinPeaks(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number
): void {
  ctx.save();
  ctx.translate(cx - w / 2, cy - h / 2);
  ctx.scale(w / 256, h / 128);

  const grad = ctx.createLinearGradient(0, 14, 0, 112);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.42, '#d8e0e8');
  grad.addColorStop(0.56, '#8c97a4');
  grad.addColorStop(1, '#eef3f8');

  ctx.shadowColor = 'rgba(0,0,0,0.68)';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 3;
  ctx.fillStyle = grad;
  ctx.strokeStyle = 'rgba(18,22,28,0.85)';
  ctx.lineWidth = 3.5;

  ctx.beginPath();
  ctx.moveTo(18, 108);
  ctx.lineTo(86, 16);
  ctx.lineTo(128, 74);
  ctx.lineTo(106, 96);
  ctx.lineTo(84, 60);
  ctx.lineTo(52, 108);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(238, 108);
  ctx.lineTo(170, 16);
  ctx.lineTo(128, 74);
  ctx.lineTo(150, 96);
  ctx.lineTo(172, 60);
  ctx.lineTo(204, 108);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawIndianPlate(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  text = 'MH 12 SN 2026'
): void {
  ctx.save();
  ctx.fillStyle = '#f2f5f8';
  ctx.fillRect(x, y, w, h);

  const shade = ctx.createLinearGradient(0, y, 0, y + h);
  shade.addColorStop(0, 'rgba(0,0,0,0.22)');
  shade.addColorStop(0.18, 'rgba(0,0,0,0)');
  shade.addColorStop(0.88, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.14)');

  const bw = Math.max(1.5, h * 0.055);
  ctx.strokeStyle = '#111827';
  ctx.lineWidth = bw;
  ctx.strokeRect(x + bw * 0.5, y + bw * 0.5, w - bw, h - bw);

  const indW = w * 0.11;
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(x + bw, y + bw, indW, h - bw * 2);

  ctx.strokeStyle = '#bfdbfe';
  ctx.lineWidth = Math.max(1, h * 0.024);
  ctx.beginPath();
  ctx.arc(x + bw + indW * 0.5, y + h * 0.36, h * 0.11, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${Math.max(6, Math.round(h * 0.19))}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('IND', x + bw + indW * 0.5, y + h * 0.72);

  ctx.fillStyle = '#0f172a';
  ctx.font = `900 ${Math.max(10, Math.round(h * 0.44))}px "Inter", "Arial Black", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + bw + indW + (w - bw * 2 - indW) * 0.5, y + h * 0.54);

  ctx.fillStyle = shade;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

/** Auto-locates the blank white rectangular license plate inside a normalized search region. */
function detectWhitePlateBox(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number
): { x: number; y: number; w: number; h: number } | null {
  const xStart = Math.floor(u0 * w);
  const xEnd = Math.floor(u1 * w);
  const yStart = Math.floor(v0 * h);
  const yEnd = Math.floor(v1 * h);
  let minX = xEnd;
  let maxX = xStart;
  let minY = yEnd;
  let maxY = yStart;
  let count = 0;

  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      if (r > 224 && g > 224 && b > 224 && Math.abs(r - b) < 18) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        count++;
      }
    }
  }
  const bw = maxX - minX;
  const bh = maxY - minY;
  if (count < 250 || bw < w * 0.12 || bh < h * 0.08) return null;
  return { x: minX, y: minY, w: bw, h: bh };
}

/** 4-connected BFS flood-fill starting strictly from image borders to remove pure white studio background corners. */
function clearOuterWhiteBorder(id: ImageData, lumThresh = 228, chromaMax = 24): void {
  const { data, width: w, height: h } = id;
  const total = w * h;
  const visited = new Uint8Array(total);
  const q = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const isWhite = (idx: number) => {
    const p = idx * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const cmax = r > g ? (r > b ? r : b) : g > b ? g : b;
    const cmin = r < g ? (r < b ? r : b) : g < b ? g : b;
    return cmax > lumThresh && cmin > lumThresh - 10 && cmax - cmin < chromaMax;
  };
  const push = (idx: number) => {
    if (!visited[idx] && isWhite(idx)) {
      visited[idx] = 1;
      q[tail++] = idx;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + (w - 1));
  }
  while (head < tail) {
    const cur = q[head++];
    data[cur * 4 + 3] = 0;
    const cx = cur % w;
    const cy = (cur - cx) / w;
    if (cx > 0) push(cur - 1);
    if (cx + 1 < w) push(cur + 1);
    if (cy > 0) push(cur - w);
    if (cy + 1 < h) push(cur + w);
  }
}

/** Recolors ONLY the metallic crimson body-paint pixels while leaving chrome, LEDs, cladding & plates untouched. */
function recolorMetallicCrimson(
  imgData: ImageData,
  targetHex: number,
  isProtectedPixel?: (u: number, v: number) => boolean
): void {
  if (targetHex === 0x8c141c) return;
  const tr = ((targetHex >> 16) & 255) / 255;
  const tg = ((targetHex >> 8) & 255) / 255;
  const tb = (targetHex & 255) / 255;

  const { data, width, height } = imgData;
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      if (isProtectedPixel && isProtectedPixel(u, v)) continue;
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const maxGB = g > b ? g : b;
      const redness = r - maxGB;
      if (redness <= 14 || r < 24) continue;
      const sat = redness / Math.max(r, 1);
      const weight =
        Math.min(1, Math.max(0, (sat - 0.16) / 0.34)) *
        Math.min(1, Math.max(0, (redness - 14) / 22));
      if (weight <= 0.001) continue;
      const shade = Math.min(1.65, r / 118);
      const spec = Math.max(0, maxGB - 22) * 0.92;
      data[i] = r + (Math.min(255, tr * 222 * shade + spec) - r) * weight;
      data[i + 1] = g + (Math.min(255, tg * 222 * shade + spec) - g) * weight;
      data[i + 2] = b + (Math.min(255, tb * 222 * shade + spec) - b) * weight;
    }
  }
}

function loadImg(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => resolve(im);
    im.onerror = reject;
    im.src = url;
  });
}

function makeTireTreadTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#15181c';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#090b0d';
  for (const gx of [46, 100, 156, 210]) ctx.fillRect(gx - 6, 0, 12, 256);
  for (let y = 0; y < 256; y += 22) {
    ctx.fillStyle = '#0a0c0f';
    ctx.fillRect(0, y, 256, 5);
    ctx.fillStyle = '#22272e';
    ctx.fillRect(6, y + 6, 32, 12);
    ctx.fillRect(218, y + 6, 32, 12);
    ctx.fillStyle = '#1d2228';
    ctx.fillRect(58, y + 8, 34, 10);
    ctx.fillRect(114, y + 5, 34, 11);
    ctx.fillRect(168, y + 8, 34, 10);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 5);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRearGlassTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  // Lighter crystal-clear smoky tint so the real DSLR human heads/hair inside read clearly!
  ctx.fillStyle = 'rgba(10, 18, 26, 0.34)';
  ctx.fillRect(0, 0, 512, 256);
  ctx.strokeStyle = 'rgba(7, 10, 14, 0.94)';
  ctx.lineWidth = 22;
  ctx.strokeRect(0, 0, 512, 256);
  ctx.strokeStyle = 'rgba(165, 116, 74, 0.24)';
  ctx.lineWidth = 1.2;
  for (let y = 38; y <= 218; y += 22) {
    ctx.beginPath();
    ctx.moveTo(18, y);
    ctx.lineTo(494, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeClearcoatFlakeBump(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(128, 128);
  let seed = 8821;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const v = 114 + (seed % 28);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  return tex;
}

/** Auto-detects the horizontal center & half-width of the dark circular tire at the bottom of the side flank. */
function detectSideWheelCenterU(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  uMin: number,
  uMax: number,
  fallbackU: number
): { cu: number; ru: number } {
  const x0 = Math.floor(uMin * w);
  const x1 = Math.floor(uMax * w);
  // Scan strictly below the side running board skirt (v = 0.92..0.99) where ONLY the two rubber tires appear!
  const y0 = Math.floor(h * 0.92);
  const y1 = Math.floor(h * 0.995);
  const bandH = Math.max(1, y1 - y0);
  const colCounts = new Int32Array(x1 - x0);
  let maxCnt = 0;
  for (let x = x0; x < x1; x++) {
    let cnt = 0;
    for (let y = y0; y < y1; y++) {
      const p = (y * w + x) * 4;
      if (data[p] < 165 && data[p + 1] < 165 && data[p + 2] < 165) cnt++;
    }
    colCounts[x - x0] = cnt;
    if (cnt > maxCnt) maxCnt = cnt;
  }
  if (maxCnt < bandH * 0.5) return { cu: fallbackU, ru: 0.089 };
  const thresh = maxCnt * 0.65;
  let left = -1;
  let right = -1;
  for (let i = 0; i < colCounts.length; i++) {
    if (colCounts[i] >= thresh) {
      if (left < 0) left = x0 + i;
      right = x0 + i;
    }
  }
  if (left < 0 || right - left < w * 0.08) return { cu: fallbackU, ru: 0.089 };
  const rawCu = (left + right) / (2 * w);
  // Compute full tire circle radius from chord width sampled below axle (yMid - SIDE_AXLE_V)
  const dy_m = ((0.955 - SIDE_AXLE_V) * SIDE_PLANE_H);
  const halfChord_m = ((right - left) / (2 * w)) * BODY_LEN;
  const estR_m = Math.hypot(halfChord_m, dy_m);
  const clampedCu = Math.max(fallbackU - 0.025, Math.min(fallbackU + 0.025, rawCu));
  const clampedRu = Math.max(0.085, Math.min(0.095, estR_m / BODY_LEN));
  return { cu: clampedCu, ru: clampedRu };
}

export interface ScorpioRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  interior: ScorpioInteriorRig;
  bodyPaintMat: THREE.MeshPhysicalMaterial;
  exhaustTipLocal: THREE.Vector3;
  setPaintColor: (hexColor: number) => void;
  setBadge: (variantBadge: string) => void;
  update: (
    state: PhysicsState,
    inputs: ControlInputs | null,
    car: CarSpec,
    trafficSide: 'left' | 'right',
    weather: WeatherMode,
    cameraMode: CameraMode,
    cameraWorldPos: THREE.Vector3,
    timeSec: number
  ) => void;
  dispose: () => void;
}

const BODY_LEN = 4.62; // z = -2.31 (rear) .. +2.31 (front)
const WHEEL_R = 0.382; // 255/60 R18 tire radius
const Y_BELT = 1.16;   // exact shared beltline seam height across rear, front, sides & glass
const SIDE_AXLE_V = 0.752; // measured exact axle row inside beltline-trimmed scorpio_side_lower.webp
const SIDE_PLANE_H = (Y_BELT - WHEEL_R) / SIDE_AXLE_V; // ~1.035 m so axle lands at exact y = 0.382 m!

export function createScorpioNModel(paintHex: number, initialBadge: string): ScorpioRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const disposableTextures: THREE.Texture[] = [];
  let currentPaintHex = paintHex;
  let currentBadge = initialBadge;

  const flakeBump = makeClearcoatFlakeBump();
  disposableTextures.push(flakeBump);

  // Automotive metallic clearcoat paint calibrated to match the Red Rage studio panels seamlessly
  const bodyPaintMat = new THREE.MeshPhysicalMaterial({
    color: paintHex,
    roughness: 0.23,
    metalness: 0.42,
    clearcoat: 0.96,
    clearcoatRoughness: 0.09,
    bumpMap: flakeBump,
    bumpScale: 0.0006,
    envMapIntensity: 1.1,
  });

  const claddingMat = new THREE.MeshStandardMaterial({ color: 0x191c21, roughness: 0.82, metalness: 0.06 });
  const sealMat = new THREE.MeshStandardMaterial({ color: 0x0d0f13, roughness: 0.72, metalness: 0.08 });
  const glossBlackMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b0e13,
    roughness: 0.14,
    metalness: 0.3,
    clearcoat: 0.88,
    envMapIntensity: 1.1,
  });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xeaf0f6, roughness: 0.13, metalness: 0.94, envMapIntensity: 1.35 });
  const silverSkidMat = new THREE.MeshStandardMaterial({ color: 0x9aa4af, roughness: 0.34, metalness: 0.75 });
  const mirrorMat = new THREE.MeshStandardMaterial({ color: 0x2c3a47, roughness: 0.14, metalness: 0.52, envMapIntensity: 0.75 });
  const amberMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.55, roughness: 0.25 });
  const brakeLightMat = new THREE.MeshStandardMaterial({ color: 0xcc141c, emissive: 0xff1616, emissiveIntensity: 0.85, roughness: 0.18 });
  const reverseLightMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, emissive: 0xffffff, emissiveIntensity: 0.05, roughness: 0.18 });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0f1a26,
    transparent: true,
    opacity: 0.32,
    roughness: 0.06,
    metalness: 0.16,
    clearcoat: 1.0,
    envMapIntensity: 1.3,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const rearGlassTex = makeRearGlassTexture();
  disposableTextures.push(rearGlassTex);
  const rearGlassMat = new THREE.MeshPhysicalMaterial({
    map: rearGlassTex,
    transparent: true,
    opacity: 0.86,
    roughness: 0.07,
    metalness: 0.14,
    clearcoat: 1.0,
    envMapIntensity: 1.2,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // ================================================================
  // Dynamic Photographic Canvas Textures (alpha-cleaned & auto-aligned!)
  // ================================================================
  const mkCanvasTex = (w: number, h: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = 8;
    tex.colorSpace = THREE.SRGBColorSpace;
    disposableTextures.push(tex);
    return { canvas, ctx: canvas.getContext('2d')!, tex };
  };

  const rearTexPack = mkCanvasTex(768, 448);
  const rearEmissivePack = mkCanvasTex(384, 224);
  const frontTexPack = mkCanvasTex(768, 416);
  const frontEmissivePack = mkCanvasTex(384, 208);
  const sideRightPack = mkCanvasTex(1024, 384);
  const sideLeftPack = mkCanvasTex(1024, 384);
  const lampLPack = mkCanvasTex(128, 384);
  const lampRPack = mkCanvasTex(128, 384);

  for (const p of [rearTexPack, frontTexPack, sideRightPack, sideLeftPack]) {
    p.ctx.fillStyle = '#6c1016';
    p.ctx.fillRect(0, 0, p.canvas.width, p.canvas.height);
    p.tex.needsUpdate = true;
  }

  const texLoader = new THREE.TextureLoader();
  const wheelFaceTex = texLoader.load(CAR_PHOTO_URLS.wheel);
  wheelFaceTex.colorSpace = THREE.SRGBColorSpace;
  wheelFaceTex.anisotropy = 8;
  disposableTextures.push(wheelFaceTex);

  const rearFasciaMat = new THREE.MeshPhysicalMaterial({
    map: rearTexPack.tex,
    transparent: true,
    alphaTest: 0.45,
    emissive: new THREE.Color(0xff1c1c),
    emissiveMap: rearEmissivePack.tex,
    emissiveIntensity: 0.9,
    roughness: 0.24,
    metalness: 0.25,
    clearcoat: 0.85,
    clearcoatRoughness: 0.11,
    envMapIntensity: 0.9,
  });

  const frontFasciaMat = new THREE.MeshPhysicalMaterial({
    map: frontTexPack.tex,
    transparent: true,
    alphaTest: 0.45,
    emissive: new THREE.Color(0xfff6e5),
    emissiveMap: frontEmissivePack.tex,
    emissiveIntensity: 0.95,
    roughness: 0.24,
    metalness: 0.28,
    clearcoat: 0.85,
    clearcoatRoughness: 0.11,
    envMapIntensity: 0.9,
  });

  const sideRightMat = new THREE.MeshPhysicalMaterial({
    map: sideRightPack.tex,
    transparent: true,
    alphaTest: 0.45,
    roughness: 0.24,
    metalness: 0.28,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
    envMapIntensity: 1.0,
  });

  const sideLeftMat = new THREE.MeshPhysicalMaterial({
    map: sideLeftPack.tex,
    transparent: true,
    alphaTest: 0.45,
    roughness: 0.24,
    metalness: 0.28,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
    envMapIntensity: 1.0,
  });

  const lampLMat = new THREE.MeshStandardMaterial({
    map: lampLPack.tex,
    transparent: true,
    alphaTest: 0.35,
    emissive: new THREE.Color(0xff2222),
    emissiveMap: lampLPack.tex,
    emissiveIntensity: 0.95,
    roughness: 0.14,
    metalness: 0.12,
  });

  const lampRMat = new THREE.MeshStandardMaterial({
    map: lampRPack.tex,
    transparent: true,
    alphaTest: 0.35,
    emissive: new THREE.Color(0xff2222),
    emissiveMap: lampRPack.tex,
    emissiveIntensity: 0.95,
    roughness: 0.14,
    metalness: 0.12,
  });

  // ================================================================
  // 1. UNDERBODY, LADDER-FRAME CHASSIS & SOLID REAR AXLE
  // ================================================================
  const chassisFloor = new THREE.Mesh(
    new RoundedBoxGeometry(1.16, 0.13, 3.9, 2, 0.04),
    claddingMat
  );
  chassisFloor.position.set(0, 0.40, 0);
  chassisFloor.castShadow = true;
  bodyGroup.add(chassisFloor);

  const axleTube = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.46, 12), claddingMat);
  axleTube.rotation.z = Math.PI / 2;
  axleTube.position.set(0, WHEEL_R, -1.50);
  root.add(axleTube);

  const diffPumpkin = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), claddingMat);
  diffPumpkin.position.set(0.05, WHEEL_R, -1.50);
  root.add(diffPumpkin);

  const spareTire = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.18, 18), claddingMat);
  spareTire.position.set(0, 0.33, -1.94);
  bodyGroup.add(spareTire);

  // ================================================================
  // 2. HOLLOW LOWER BODY SHELL (ZERO CLIPPING INSIDE WHEEL WELLS!)
  // ================================================================
  // Narrow inner engine bay block (strictly between the front steering tires!)
  const frontInnerCore = new THREE.Mesh(
    new RoundedBoxGeometry(1.1, 0.62, 1.5, 3, 0.06),
    claddingMat
  );
  frontInnerCore.position.set(0, 0.78, 1.46);
  bodyGroup.add(frontInnerCore);

  // Upper front fender ledge ABOVE front wheel arch tops (y = 0.87..1.15)
  const frontUpperShelf = new THREE.Mesh(
    new RoundedBoxGeometry(1.88, 0.27, 1.54, 4, 0.06),
    bodyPaintMat
  );
  frontUpperShelf.position.set(0, 1.015, 1.49);
  frontUpperShelf.castShadow = true;
  frontUpperShelf.receiveShadow = true;
  bodyGroup.add(frontUpperShelf);

  // Solid front nose bulkhead (strictly forward of front tires!)
  const frontNoseBulkhead = new THREE.Mesh(
    new RoundedBoxGeometry(1.86, 0.66, 0.34, 3, 0.06),
    bodyPaintMat
  );
  frontNoseBulkhead.position.set(0, 0.79, 2.09);
  bodyGroup.add(frontNoseBulkhead);

  // Solid rear tailgate cargo bulkhead (strictly behind rear tires!)
  const rearBulkhead = new THREE.Mesh(
    new RoundedBoxGeometry(1.86, 0.66, 0.34, 3, 0.06),
    bodyPaintMat
  );
  rearBulkhead.position.set(0, 0.79, -2.09);
  rearBulkhead.castShadow = true;
  bodyGroup.add(rearBulkhead);

  // Upper rear quarter ledge ABOVE rear wheel arch tops (y = 0.87..1.15)
  const rearUpperShelf = new THREE.Mesh(
    new RoundedBoxGeometry(1.88, 0.27, 1.24, 4, 0.06),
    bodyPaintMat
  );
  rearUpperShelf.position.set(0, 1.015, -1.64);
  rearUpperShelf.castShadow = true;
  bodyGroup.add(rearUpperShelf);

  // Lower dark bumper undersides bridging corners neatly
  const rearLowerCore = new THREE.Mesh(new RoundedBoxGeometry(1.86, 0.22, 0.24, 3, 0.04), claddingMat);
  rearLowerCore.position.set(0, 0.48, -2.16);
  bodyGroup.add(rearLowerCore);
  const frontLowerCore = new THREE.Mesh(new RoundedBoxGeometry(1.86, 0.22, 0.24, 3, 0.04), claddingMat);
  frontLowerCore.position.set(0, 0.48, 2.16);
  bodyGroup.add(frontLowerCore);

  // Hollow left & right structural door bodies (strictly between front & rear wheel arches!)
  [-0.815, 0.815].forEach((dx) => {
    const sign = Math.sign(dx);
    const doorCore = new THREE.Mesh(
      new RoundedBoxGeometry(0.20, 0.64, 1.94, 4, 0.05),
      bodyPaintMat
    );
    doorCore.position.set(dx, 0.82, -0.02);
    doorCore.castShadow = true;
    doorCore.receiveShadow = true;
    bodyGroup.add(doorCore);

    // Sleek upper curved metallic shoulder coping flush with Y_BELT = 1.16
    const shoulder = new THREE.Mesh(
      new RoundedBoxGeometry(0.16, 0.068, 4.46, 3, 0.03),
      bodyPaintMat
    );
    shoulder.position.set(sign * 0.865, 1.132, 0);
    bodyGroup.add(shoulder);

    // Subtle 3D underside lip for the side running board aligned cleanly at floor height (y = 0.24)
    const stepDeck = new THREE.Mesh(
      new RoundedBoxGeometry(0.14, 0.042, 1.96, 2, 0.014),
      claddingMat
    );
    stepDeck.position.set(sign * 0.90, 0.24, -0.02);
    bodyGroup.add(stepDeck);
  });

  // Recessed interior corner vertical seal columns (never poke outside the photographed bumpers!)
  [
    [-0.902, -2.254],
    [0.902, -2.254],
    [-0.902, 2.254],
    [0.902, 2.254],
  ].forEach(([cx, cz]) => {
    const upperCorner = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.54, 12), bodyPaintMat);
    upperCorner.position.set(cx, 0.88, cz);
    bodyGroup.add(upperCorner);
    const lowerCorner = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.24, 12), claddingMat);
    lowerCorner.position.set(cx, 0.49, cz);
    bodyGroup.add(lowerCorner);
  });

  // ---- Photorealistic HERO REAR LOWER FASCIA (top strictly flush at Y_BELT = 1.16!) ----
  const rearPhotoPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.916, 0.8), rearFasciaMat);
  rearPhotoPlane.rotation.y = Math.PI;
  rearPhotoPlane.position.set(0, Y_BELT - 0.4, -2.308);
  bodyGroup.add(rearPhotoPlane);

  // Horizontal black tailgate-to-glass weatherstrip bridging glass bottom straight onto tailgate top
  const rearBeltSeal = new THREE.Mesh(new RoundedBoxGeometry(1.76, 0.036, 0.14, 2, 0.012), sealMat);
  rearBeltSeal.position.set(0, Y_BELT + 0.004, -2.24);
  bodyGroup.add(rearBeltSeal);

  // Slim white LED reverse strips embedded cleanly along bumper lamp edge
  [-0.78, 0.78].forEach((rx) => {
    const rev = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.024, 0.018), reverseLightMat);
    rev.position.set(rx, 0.625, -2.313);
    bodyGroup.add(rev);
  });

  // Exhaust tip tucked cleanly beneath right side of rear skid plate
  const exhaustTipLocal = new THREE.Vector3(-0.56, 0.315, -2.29);
  const exhaustPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.2, 14), chromeMat);
  exhaustPipe.rotation.x = Math.PI / 2;
  exhaustPipe.position.copy(exhaustTipLocal).add(new THREE.Vector3(0, 0, 0.07));
  bodyGroup.add(exhaustPipe);

  // ---- Photorealistic FRONT LOWER FASCIA (top strictly flush at Y_BELT = 1.16!) ----
  const frontPhotoPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.916, 0.79), frontFasciaMat);
  frontPhotoPlane.position.set(0, Y_BELT - 0.395, 2.308);
  bodyGroup.add(frontPhotoPlane);

  // ---- Photorealistic LEFT & RIGHT SIDE FLANKS (beltline exact at Y_BELT = 1.16, axle exact at WHEEL_R = 0.382!) ----
  const sideCenterY = Y_BELT - SIDE_PLANE_H * 0.5;
  const sideRightPlane = new THREE.Mesh(new THREE.PlaneGeometry(BODY_LEN, SIDE_PLANE_H), sideRightMat);
  sideRightPlane.rotation.y = -Math.PI / 2;
  sideRightPlane.position.set(-0.958, sideCenterY, 0);
  bodyGroup.add(sideRightPlane);

  const sideLeftPlane = new THREE.Mesh(new THREE.PlaneGeometry(BODY_LEN, SIDE_PLANE_H), sideLeftMat);
  sideLeftPlane.rotation.y = Math.PI / 2;
  sideLeftPlane.position.set(0.958, sideCenterY, 0);
  bodyGroup.add(sideLeftPlane);

  // Sculpted muscular Scorpio-N Bonnet / Hood meeting the front fascia smoothly at Y_BELT
  const hoodBase = new THREE.Mesh(new RoundedBoxGeometry(1.86, 0.11, 1.54, 5, 0.055), bodyPaintMat);
  hoodBase.position.set(0, 1.152, 1.535);
  hoodBase.rotation.x = 0.048;
  hoodBase.castShadow = true;
  hoodBase.receiveShadow = true;
  bodyGroup.add(hoodBase);

  [-0.47, 0.47].forEach((hx) => {
    const bulge = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.046, 1.28, 4, 0.023), bodyPaintMat);
    bulge.position.set(hx, 1.202, 1.495);
    bulge.rotation.x = 0.048;
    bulge.receiveShadow = true;
    bodyGroup.add(bulge);
  });

  // ================================================================
  // 3. TAPERED HOLLOW GREENHOUSE, ROOF, RAILS, SUNROOF & PILLAR LAMPS
  // ================================================================
  const roofPanel = new THREE.Mesh(new RoundedBoxGeometry(1.62, 0.09, 2.74, 5, 0.044), bodyPaintMat);
  roofPanel.position.set(0, 1.78, -0.78);
  roofPanel.castShadow = true;
  roofPanel.receiveShadow = true;
  bodyGroup.add(roofPanel);

  const sunroof = new THREE.Mesh(new RoundedBoxGeometry(0.92, 0.022, 0.76, 2, 0.01), glossBlackMat);
  sunroof.position.set(0, 1.824, -0.05);
  bodyGroup.add(sunroof);

  [-0.67, 0.67].forEach((rx) => {
    const railBase = new THREE.Mesh(new RoundedBoxGeometry(0.054, 0.036, 2.28, 2, 0.015), claddingMat);
    railBase.position.set(rx, 1.832, -0.82);
    bodyGroup.add(railBase);
    const railTop = new THREE.Mesh(new RoundedBoxGeometry(0.042, 0.028, 2.18, 2, 0.014), silverSkidMat);
    railTop.position.set(rx, 1.86, -0.82);
    bodyGroup.add(railTop);
  });

  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(0.22, 0);
  finShape.quadraticCurveTo(0.14, 0.08, 0.02, 0.11);
  finShape.closePath();
  const finGeom = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.034,
    bevelEnabled: true,
    bevelSize: 0.008,
    bevelThickness: 0.008,
  });
  finGeom.center();
  const sharkFin = new THREE.Mesh(finGeom, bodyPaintMat);
  sharkFin.rotation.y = Math.PI / 2;
  sharkFin.position.set(0, 1.864, -1.78);
  bodyGroup.add(sharkFin);

  [-1, 1].forEach((side) => {
    const aPillar = new THREE.Mesh(new RoundedBoxGeometry(0.08, 0.72, 0.09, 3, 0.026), bodyPaintMat);
    aPillar.position.set(side * 0.80, 1.46, 0.68);
    aPillar.rotation.x = -0.5;
    aPillar.rotation.z = side * 0.14;
    aPillar.castShadow = true;
    bodyGroup.add(aPillar);

    const bPillar = new THREE.Mesh(new RoundedBoxGeometry(0.06, 0.64, 0.105, 2, 0.018), glossBlackMat);
    bPillar.position.set(side * 0.83, 1.46, -0.22);
    bPillar.rotation.z = side * 0.13;
    bodyGroup.add(bPillar);

    const cPillar = new THREE.Mesh(new RoundedBoxGeometry(0.062, 0.64, 0.115, 2, 0.018), glossBlackMat);
    cPillar.position.set(side * 0.825, 1.46, -1.16);
    cPillar.rotation.z = side * 0.13;
    bodyGroup.add(cPillar);

    const dPillar = new THREE.Mesh(new RoundedBoxGeometry(0.165, 0.67, 0.28, 3, 0.042), bodyPaintMat);
    dPillar.position.set(side * 0.785, 1.455, -2.075);
    dPillar.rotation.x = 0.18;
    dPillar.rotation.z = side * 0.125;
    dPillar.castShadow = true;
    bodyGroup.add(dPillar);

    // Tall photographed vertical smoked ruby-red LED tail lamp column aligned flush onto D-pillar & lower lamp!
    const lampPivot = new THREE.Group();
    lampPivot.position.set(side * 0.785, 1.462, -2.222);
    lampPivot.rotation.x = 0.175;
    lampPivot.rotation.z = side * 0.125;
    const lampFace = new THREE.Mesh(
      new THREE.PlaneGeometry(0.152, 0.615),
      side > 0 ? lampLMat : lampRMat
    );
    lampFace.rotation.y = Math.PI;
    lampFace.position.z = -0.022;
    lampPivot.add(lampFace);
    bodyGroup.add(lampPivot);

    // Signature sweeping "Scorpion Sting" chrome window-line trim flush along Y_BELT
    const stingCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.892, Y_BELT + 0.002, 0.82),
      new THREE.Vector3(side * 0.892, Y_BELT + 0.002, -0.22),
      new THREE.Vector3(side * 0.888, Y_BELT + 0.012, -1.16),
      new THREE.Vector3(side * 0.870, Y_BELT + 0.085, -1.78),
      new THREE.Vector3(side * 0.836, Y_BELT + 0.265, -1.94),
    ]);
    bodyGroup.add(new THREE.Mesh(new THREE.TubeGeometry(stingCurve, 24, 0.016, 8, false), chromeMat));

    // Side ORVM with LED indicator
    const mirrorStalk = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.058, 0.082), claddingMat);
    mirrorStalk.position.set(side * 0.91, 1.18, 0.61);
    bodyGroup.add(mirrorStalk);
    const mirrorCap = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.138, 0.128, 3, 0.042), bodyPaintMat);
    mirrorCap.position.set(side * 1.04, 1.228, 0.59);
    bodyGroup.add(mirrorCap);
    const blinker = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.018, 0.018), amberMat);
    blinker.position.set(side * 1.05, 1.21, 0.654);
    bodyGroup.add(blinker);
    const mirrorFace = new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.106), mirrorMat);
    mirrorFace.rotation.y = Math.PI;
    mirrorFace.position.set(side * 1.04, 1.228, 0.525);
    bodyGroup.add(mirrorFace);

    // Flush reflective side glass
    const sideGlassPivot = new THREE.Group();
    sideGlassPivot.position.set(side * 0.835, 1.46, -0.66);
    sideGlassPivot.rotation.z = side * 0.13;
    const sideGlass = new THREE.Mesh(new THREE.PlaneGeometry(2.64, 0.57), glassMat);
    sideGlass.rotation.y = Math.PI / 2;
    sideGlassPivot.add(sideGlass);
    bodyGroup.add(sideGlassPivot);
  });

  // Crystal-light front windshield (so the real DSLR faces of the occupants are vividly visible from front/orbit!)
  const windshieldMat = glassMat.clone();
  windshieldMat.opacity = 0.2;
  const frontGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.52, 0.72), windshieldMat);
  frontGlass.position.set(0, 1.46, 0.68);
  frontGlass.rotation.x = -0.5;
  bodyGroup.add(frontGlass);

  // Rear glass flush right onto the tailgate weatherstrip & framed between both vertical LED pillar lamps
  const rearGlassPivot = new THREE.Group();
  rearGlassPivot.position.set(0, 1.462, -2.205);
  rearGlassPivot.rotation.x = 0.175;
  const rearGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.60), rearGlassMat);
  rearGlass.rotation.y = Math.PI;
  rearGlassPivot.add(rearGlass);
  bodyGroup.add(rearGlassPivot);

  // Clean metallic body-colored rear roof spoiler matching the roof finish identically + crisp LED stop lamp
  const spoiler = new THREE.Mesh(new RoundedBoxGeometry(1.62, 0.078, 0.24, 4, 0.032), bodyPaintMat);
  spoiler.position.set(0, 1.792, -2.185);
  spoiler.castShadow = true;
  bodyGroup.add(spoiler);

  const thirdBrake = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.025, 0.024), brakeLightMat);
  thirdBrake.position.set(0, 1.768, -2.302);
  bodyGroup.add(thirdBrake);

  const wiperPivot = new THREE.Group();
  wiperPivot.position.set(0, 1.198, -2.275);
  const wiperCap = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.024, 0.032, 10), glossBlackMat);
  wiperCap.rotation.x = Math.PI / 2;
  wiperPivot.add(wiperCap);
  const wiperArm = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.024, 0.02, 2, 0.008), glossBlackMat);
  wiperArm.position.set(-0.19, 0.012, -0.008);
  wiperArm.rotation.z = -0.03;
  wiperPivot.add(wiperArm);
  bodyGroup.add(wiperPivot);

  // ================================================================
  // 4. LUXURY PBR INTERIOR + REAL PHOTOGRAPHIC HUMAN OCCUPANTS!
  // ================================================================
  const emblemTex = makeTwinPeaksTexture();
  disposableTextures.push(emblemTex);

  const interior = createScorpioInterior(emblemTex, chromeMat, glossBlackMat);
  bodyGroup.add(interior.group);

  const driver: RealHumanRig = buildRealHumanFigure({
    frontUrl: HUMAN_PHOTO_URLS.driver.front,
    backUrl: HUMAN_PHOTO_URLS.driver.back,
    sideUrl: HUMAN_PHOTO_URLS.driver.side,
    sideFaces: 'left',
    shirtColor: 0xcbe0f4, // exact pale ice-blue cotton polo
    pantsColor: 0x1e293b,
    skinColor: 0xc3865b,
    hairColor: 0x141210,
    isDriver: true,
    bustWidth: 0.44,
    bustHeight: 0.54,
    sideWidth: 0.33,
    scale: 1.0,
  });
  driver.root.position.set(-0.4, 0.85, -0.02);
  bodyGroup.add(driver.root);

  const frontPassenger: RealHumanRig = buildRealHumanFigure({
    frontUrl: HUMAN_PHOTO_URLS.frontPass.front,
    backUrl: HUMAN_PHOTO_URLS.frontPass.back,
    sideUrl: HUMAN_PHOTO_URLS.frontPass.side,
    sideFaces: 'right',
    shirtColor: 0xc9821e, // exact warm mustard-amber cotton top
    pantsColor: 0x26262a,
    skinColor: 0xcd9468,
    hairColor: 0x181210,
    isDriver: false,
    bustWidth: 0.42,
    bustHeight: 0.52,
    sideWidth: 0.32,
    scale: 0.99,
  });
  frontPassenger.root.position.set(0.4, 0.85, -0.04);
  bodyGroup.add(frontPassenger.root);

  const rearPassenger: RealHumanRig = buildRealHumanFigure({
    frontUrl: HUMAN_PHOTO_URLS.rearPass.front,
    backUrl: HUMAN_PHOTO_URLS.rearPass.back,
    shirtColor: 0x16596e, // exact deep teal-blue denim overshirt
    pantsColor: 0x1f2937,
    skinColor: 0xc4885c,
    hairColor: 0x141210,
    isDriver: false,
    bustWidth: 0.43,
    bustHeight: 0.51,
    scale: 0.96,
  });
  rearPassenger.root.position.set(0, 0.87, -0.92);
  bodyGroup.add(rearPassenger.root);

  // ================================================================
  // 5. 4 AUTO-ALIGNED REAL PHOTOGRAPHIC 18" DIAMOND-CUT ALLOY WHEELS
  // ================================================================
  const treadTex = makeTireTreadTexture();
  disposableTextures.push(treadTex);

  const tireMat = new THREE.MeshStandardMaterial({ map: treadTex, roughness: 0.86, metalness: 0.04 });
  const innerRimMat = new THREE.MeshStandardMaterial({ color: 0x12151a, roughness: 0.72 });
  const wheelFaceMat = new THREE.MeshStandardMaterial({
    map: wheelFaceTex,
    transparent: true,
    alphaTest: 0.15,
    roughness: 0.34,
    metalness: 0.56,
    envMapIntensity: 0.95,
  });

  const wheels: THREE.Object3D[] = [];
  const frontWheelPivots: THREE.Group[] = [];
  const rearWheelPivots: THREE.Group[] = [];
  const frontWellGroups: THREE.Group[] = [];
  const rearWellGroups: THREE.Group[] = [];

  const initialWheelSpecs: [number, number, boolean][] = [
    [-0.84, 1.467, true],
    [0.84, 1.467, true],
    [-0.84, -1.506, false],
    [0.84, -1.506, false],
  ];

  initialWheelSpecs.forEach(([wx, wz, isFront]) => {
    const sign = Math.sign(wx);

    // Deep pitch-black recessed cylindrical fender liner sitting tightly inside the cut arch opening
    const wellGroup = new THREE.Group();
    wellGroup.position.set(0, WHEEL_R + 0.015, wz);
    const wellArc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.435, 0.435, 0.39, 24, 1, false, 0, Math.PI),
      new THREE.MeshBasicMaterial({ color: 0x07080a, side: THREE.DoubleSide })
    );
    wellArc.rotation.z = Math.PI / 2;
    wellArc.position.x = sign * 0.76;
    wellGroup.add(wellArc);
    const backing = new THREE.Mesh(
      new THREE.CircleGeometry(0.435, 22),
      new THREE.MeshBasicMaterial({ color: 0x060709, side: THREE.DoubleSide })
    );
    backing.rotation.y = Math.PI / 2;
    backing.position.x = sign * 0.57;
    wellGroup.add(backing);
    bodyGroup.add(wellGroup);
    if (isFront) frontWellGroups.push(wellGroup);
    else rearWellGroups.push(wellGroup);

    const pivot = new THREE.Group();
    pivot.position.set(wx, WHEEL_R, wz);
    const spinGroup = new THREE.Group();

    const tire = new THREE.Mesh(
      new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.275, 32, 1, true),
      tireMat
    );
    tire.rotation.z = Math.PI / 2;
    tire.castShadow = true;
    spinGroup.add(tire);

    const innerCap = new THREE.Mesh(new THREE.CircleGeometry(WHEEL_R, 28), innerRimMat);
    innerCap.rotation.y = sign > 0 ? -Math.PI / 2 : Math.PI / 2;
    innerCap.position.x = -sign * 0.137;
    spinGroup.add(innerCap);

    const outerBack = new THREE.Mesh(new THREE.CircleGeometry(WHEEL_R - 0.006, 28), innerRimMat);
    outerBack.rotation.y = sign > 0 ? Math.PI / 2 : -Math.PI / 2;
    outerBack.position.x = sign * 0.135;
    spinGroup.add(outerBack);

    const faceDisc = new THREE.Mesh(new THREE.CircleGeometry(WHEEL_R + 0.002, 32), wheelFaceMat);
    faceDisc.rotation.y = sign > 0 ? Math.PI / 2 : -Math.PI / 2;
    faceDisc.position.x = sign * 0.139;
    spinGroup.add(faceDisc);

    const capLogo = new THREE.Mesh(
      new THREE.PlaneGeometry(0.054, 0.027),
      new THREE.MeshBasicMaterial({ map: emblemTex, transparent: true })
    );
    capLogo.rotation.y = sign > 0 ? Math.PI / 2 : -Math.PI / 2;
    capLogo.position.x = sign * 0.141;
    spinGroup.add(capLogo);

    pivot.add(spinGroup);
    root.add(pivot);
    wheels.push(spinGroup);
    if (isFront) frontWheelPivots.push(pivot);
    else rearWheelPivots.push(pivot);
  });

  // Grounded soft ambient occlusion shadow sitting flush on asphalt right beneath all 4 tires
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 256;
  shadowCanvas.height = 512;
  const sctx = shadowCanvas.getContext('2d')!;
  const sgrad = sctx.createRadialGradient(128, 256, 28, 128, 256, 232);
  sgrad.addColorStop(0, 'rgba(0,0,0,0.86)');
  sgrad.addColorStop(0.56, 'rgba(0,0,0,0.66)');
  sgrad.addColorStop(0.82, 'rgba(0,0,0,0.22)');
  sgrad.addColorStop(1, 'rgba(0,0,0,0)');
  sctx.fillStyle = sgrad;
  sctx.fillRect(0, 0, 256, 512);
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);
  disposableTextures.push(shadowTex);
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(2.64, 5.38),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.set(0, 0.036, 0);
  root.add(shadowPlane);

  // ================================================================
  // 6. PHOTO COMPOSITING & DYNAMIC EXACT WHEEL-ARCH REGISTRATION
  // ================================================================
  let loadedPhotos: {
    rear: HTMLImageElement;
    front: HTMLImageElement;
    side: HTMLImageElement;
    lampL: HTMLImageElement;
    lampR: HTMLImageElement;
  } | null = null;

  const syncWheelZ = (rearZ: number, frontZ: number) => {
    rearWheelPivots.forEach((p) => (p.position.z = rearZ));
    frontWheelPivots.forEach((p) => (p.position.z = frontZ));
    rearWellGroups.forEach((g) => (g.position.z = rearZ));
    frontWellGroups.forEach((g) => (g.position.z = frontZ));
    axleTube.position.z = rearZ;
    diffPumpkin.position.z = rearZ;
  };

  const rebuildPhotoMaps = () => {
    if (!loadedPhotos) return;

    // 1. Tall vertical smoked LED D-pillar tail lamps (alpha-clear sloped outer white triangles!)
    for (const [img, pack] of [
      [loadedPhotos.lampL, lampLPack],
      [loadedPhotos.lampR, lampRPack],
    ] as const) {
      const { canvas, ctx, tex } = pack;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
      clearOuterWhiteBorder(id, 214, 28);
      ctx.putImageData(id, 0, 0);
      tex.needsUpdate = true;
    }

    // 2. REAR LOWER FASCIA + alpha-cleaned perimeter + LED brake emissive map + badge + plate
    {
      const { canvas, ctx, tex } = rearTexPack;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(loadedPhotos.rear, 0, 0, w, h);
      const id = ctx.getImageData(0, 0, w, h);
      clearOuterWhiteBorder(id, 224, 24);
      const plate = detectWhitePlateBox(id.data, w, h, 0.36, 0.28, 0.64, 0.56);

      const ew = rearEmissivePack.canvas.width;
      const eh = rearEmissivePack.canvas.height;
      const eImg = rearEmissivePack.ctx.createImageData(ew, eh);
      for (let ey = 0; ey < eh; ey++) {
        const sy = Math.min(h - 1, ey * 2);
        const v = sy / h;
        for (let ex = 0; ex < ew; ex++) {
          const sx = Math.min(w - 1, ex * 2);
          const u = sx / w;
          const si = (sy * w + sx) * 4;
          const ei = (ey * ew + ex) * 4;
          const inLamp = (u < 0.145 || u > 0.855) && v > 0.08 && v < 0.72;
          const inRefl = (u < 0.19 || u > 0.81) && v > 0.74 && v < 0.88;
          const r = id.data[si];
          const g = id.data[si + 1];
          const b = id.data[si + 2];
          if ((inLamp || inRefl) && id.data[si + 3] > 200 && r > 125 && r - g > 68 && r - b > 68) {
            const boost = inLamp ? 1.0 : 0.4;
            eImg.data[ei] = Math.min(255, Math.round(r * boost));
            eImg.data[ei + 1] = Math.min(255, Math.round(g * 0.15 * boost));
            eImg.data[ei + 2] = Math.min(255, Math.round(b * 0.15 * boost));
          }
          eImg.data[ei + 3] = 255;
        }
      }
      rearEmissivePack.ctx.putImageData(eImg, 0, 0);
      rearEmissivePack.tex.needsUpdate = true;

      recolorMetallicCrimson(id, currentPaintHex, (u, v) => {
        if ((u < 0.155 || u > 0.845) && v > 0.07 && v < 0.73) return true;
        if ((u < 0.21 || u > 0.79) && v > 0.73 && v < 0.89) return true;
        if (u > 0.32 && u < 0.68 && v > 0.26 && v < 0.57) return true;
        if (v > 0.68) return true;
        return false;
      });
      ctx.putImageData(id, 0, 0);

      // Twin Peaks emblem centered directly between horizontal chrome bar and plate recess
      drawTwinPeaks(ctx, w * 0.5, h * 0.205, w * 0.12, h * 0.092);

      // Crisp embossed chrome SCORPIO-N & variant lettering
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 1.5;
      const chromeGrad = ctx.createLinearGradient(0, h * 0.54, 0, h * 0.62);
      chromeGrad.addColorStop(0, '#ffffff');
      chromeGrad.addColorStop(0.55, '#d3dce6');
      chromeGrad.addColorStop(1, '#9aa5b1');
      ctx.fillStyle = chromeGrad;
      ctx.font = '800 22px "Inter", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('SCORPIO-N', w * 0.17, h * 0.585);
      ctx.fillStyle = currentBadge === '4XPLOR' ? '#fbbf24' : '#e2e8f0';
      ctx.font = '800 17px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(currentBadge, w * 0.825, h * 0.585);
      ctx.restore();

      if (plate) {
        drawIndianPlate(ctx, plate.x - 1, plate.y - 1, plate.w + 2, plate.h + 2, 'MH 12 SN 2026');
      } else {
        drawIndianPlate(ctx, w * 0.38, h * 0.33, w * 0.24, h * 0.16, 'MH 12 SN 2026');
      }
      tex.needsUpdate = true;
    }

    // 3. FRONT LOWER FASCIA + alpha-cleaned lower bumper corners + LED DRL emissive map + grille logo + plate
    {
      const { canvas, ctx, tex } = frontTexPack;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      // Trim tiny bottom 5% studio reflection margin so skid plate forms a razor-sharp bottom edge
      const sh = Math.round((loadedPhotos.front.naturalHeight || h) * 0.945);
      ctx.drawImage(loadedPhotos.front, 0, 0, loadedPhotos.front.naturalWidth || w, sh, 0, 0, w, h);
      const id = ctx.getImageData(0, 0, w, h);
      clearOuterWhiteBorder(id, 224, 24);
      const plate = detectWhitePlateBox(id.data, w, h, 0.36, 0.52, 0.64, 0.88);

      const ew = frontEmissivePack.canvas.width;
      const eh = frontEmissivePack.canvas.height;
      const eImg = frontEmissivePack.ctx.createImageData(ew, eh);
      for (let ey = 0; ey < eh; ey++) {
        const sy = Math.min(h - 1, ey * 2);
        const v = sy / h;
        for (let ex = 0; ex < ew; ex++) {
          const sx = Math.min(w - 1, ex * 2);
          const u = sx / w;
          const si = (sy * w + sx) * 4;
          const ei = (ey * ew + ex) * 4;
          const inHead = (u < 0.235 || u > 0.765) && v > 0.08 && v < 0.44;
          const inFog = (u < 0.22 || u > 0.78) && v > 0.62 && v < 0.88;
          const r = id.data[si];
          const g = id.data[si + 1];
          const b = id.data[si + 2];
          const lum = (r + g + b) / 3;
          if ((inHead || inFog) && id.data[si + 3] > 200 && lum > 175 && Math.abs(r - b) < 40) {
            eImg.data[ei] = r;
            eImg.data[ei + 1] = g;
            eImg.data[ei + 2] = Math.min(255, b + 15);
          }
          eImg.data[ei + 3] = 255;
        }
      }
      frontEmissivePack.ctx.putImageData(eImg, 0, 0);
      frontEmissivePack.tex.needsUpdate = true;

      recolorMetallicCrimson(id, currentPaintHex, (u, v) => {
        if (u > 0.24 && u < 0.76 && v > 0.06 && v < 0.5) return true;
        if (v > 0.52) return true;
        return false;
      });
      ctx.putImageData(id, 0, 0);

      ctx.save();
      ctx.fillStyle = 'rgba(8,10,14,0.9)';
      ctx.beginPath();
      ctx.ellipse(w * 0.5, h * 0.285, w * 0.078, h * 0.068, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      drawTwinPeaks(ctx, w * 0.5, h * 0.285, w * 0.132, h * 0.095);

      if (plate) {
        drawIndianPlate(ctx, plate.x - 1, plate.y - 1, plate.w + 2, plate.h + 2, 'MH 12 SN 2026');
      } else {
        drawIndianPlate(ctx, w * 0.39, h * 0.61, w * 0.22, h * 0.18, 'MH 12 SN 2026');
      }
      tex.needsUpdate = true;
    }

    // 4. SIDE LOWER FLANKS — EXACT horizontal auto-trim + top beltline trim + dynamic wheel-well registration!
    {
      const srcW = loadedPhotos.side.naturalWidth || 1024;
      const srcH = loadedPhotos.side.naturalHeight || 320;
      const topTrim = Math.round(srcH * 0.034); // align v = 0 dead-on with the chrome window beltline!
      const trimH = srcH - topTrim;

      const tmpC = document.createElement('canvas');
      tmpC.width = srcW;
      tmpC.height = trimH;
      const tmpCtx = tmpC.getContext('2d')!;
      tmpCtx.drawImage(loadedPhotos.side, 0, topTrim, srcW, trimH, 0, 0, srcW, trimH);
      const raw = tmpCtx.getImageData(0, 0, srcW, trimH).data;

      let minX = srcW;
      let maxX = 0;
      const yLo = Math.floor(trimH * 0.16);
      const yHi = Math.floor(trimH * 0.7);
      for (let y = yLo; y < yHi; y += 2) {
        for (let x = 0; x < srcW; x += 2) {
          const idx = (y * srcW + x) * 4;
          if (raw[idx] < 216 || raw[idx + 1] < 216 || raw[idx + 2] < 216) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
      }
      const cropX = maxX > minX + 100 ? minX : 0;
      const cropW = maxX > minX + 100 ? maxX - minX + 1 : srcW;

      const w = sideRightPack.canvas.width;
      const h = sideRightPack.canvas.height;
      const rCtx = sideRightPack.ctx;
      rCtx.clearRect(0, 0, w, h);
      rCtx.drawImage(tmpC, cropX, 0, cropW, trimH, 0, 0, w, h);
      const id = rCtx.getImageData(0, 0, w, h);

      // Measure EXACT photographic rear & front tire centers so holes & 3D spinning wheels lock concentrically!
      const rearW = detectSideWheelCenterU(id.data, w, h, 0.06, 0.34, 0.175);
      const frontW = detectSideWheelCenterU(id.data, w, h, 0.66, 0.94, 0.817);
      const rearZ = -BODY_LEN * 0.5 + rearW.cu * BODY_LEN;
      const frontZ = -BODY_LEN * 0.5 + frontW.cu * BODY_LEN;
      syncWheelZ(rearZ, frontZ);

      recolorMetallicCrimson(id, currentPaintHex, (u, v) => {
        if (u < 0.032 && v < 0.42) return true;
        if (v > 0.66) return true; // lower black plastic cladding & aluminum running board
        return false;
      });

      // Strip pure white studio ground below running board & overhangs cleanly via border flood-fill
      clearOuterWhiteBorder(id, 224, 24);

      // Cut crisp concentric elliptical wheel-well openings sized to WHEEL_R + 3.2 cm realistic fender gap
      const holeR_m = WHEEL_R + 0.032;
      const ruRear = Math.max(holeR_m / BODY_LEN, rearW.ru * 1.015);
      const ruFront = Math.max(holeR_m / BODY_LEN, frontW.ru * 1.015);
      const rvRear = (ruRear * BODY_LEN) / SIDE_PLANE_H;
      const rvFront = (ruFront * BODY_LEN) / SIDE_PLANE_H;

      const wells = [
        { cu: rearW.cu, cv: SIDE_AXLE_V, ru: ruRear, rv: rvRear },
        { cu: frontW.cu, cv: SIDE_AXLE_V, ru: ruFront, rv: rvFront },
      ];
      const data = id.data;
      for (let y = 0; y < h; y++) {
        const v = y / h;
        for (let x = 0; x < w; x++) {
          const u = x / w;
          const pi = (y * w + x) * 4;
          if (data[pi + 3] === 0) continue;
          for (const ww of wells) {
            const du = (u - ww.cu) / ww.ru;
            const dv = (v - ww.cv) / ww.rv;
            const dist = Math.sqrt(du * du + dv * dv);
            if (dist < 1.0) {
              const a = Math.max(0, (dist - 0.94) / 0.06);
              data[pi + 3] = Math.min(data[pi + 3], Math.round(a * 255));
            }
          }
        }
      }
      rCtx.putImageData(id, 0, 0);
      sideRightPack.tex.needsUpdate = true;

      // Mirror cleanly onto +X side plane so front bumper faces +Z on BOTH sides!
      const lCtx = sideLeftPack.ctx;
      lCtx.clearRect(0, 0, w, h);
      lCtx.save();
      lCtx.translate(w, 0);
      lCtx.scale(-1, 1);
      lCtx.drawImage(sideRightPack.canvas, 0, 0);
      lCtx.restore();
      sideLeftPack.tex.needsUpdate = true;
    }
  };

  Promise.all([
    loadImg(CAR_PHOTO_URLS.rearLower),
    loadImg(CAR_PHOTO_URLS.frontLower),
    loadImg(CAR_PHOTO_URLS.sideLower),
    loadImg(CAR_PHOTO_URLS.lampL),
    loadImg(CAR_PHOTO_URLS.lampR),
  ])
    .then(([rear, front, side, lampL, lampR]) => {
      loadedPhotos = { rear, front, side, lampL, lampR };
      rebuildPhotoMaps();
    })
    .catch(() => {
      // Fallback metallic coat remains visible
    });

  const setPaintColor = (hexColor: number) => {
    currentPaintHex = hexColor;
    bodyPaintMat.color.setHex(hexColor);
    rebuildPhotoMaps();
  };

  const setBadge = (newBadge: string) => {
    currentBadge = newBadge;
    rebuildPhotoMaps();
  };

  const humanTint = new THREE.Color(0xffffff);

  const update = (
    state: PhysicsState,
    inputs: ControlInputs | null,
    car: CarSpec,
    trafficSide: 'left' | 'right',
    weather: WeatherMode,
    cameraMode: CameraMode,
    cameraWorldPos: THREE.Vector3,
    timeSec: number
  ) => {
    const isRHD = trafficSide === 'left';
    const driverX = isRHD ? -0.4 : 0.4;
    const passX = -driverX;
    const isCockpit = cameraMode === 'cockpit';
    const insideCabin = isInteriorCamera(cameraMode);

    driver.root.position.x = driverX;
    frontPassenger.root.position.x = passX;
    rearPassenger.root.position.x = 0;

    driver.root.visible = !isCockpit;
    frontPassenger.root.visible = cameraMode !== 'passenger';
    rearPassenger.root.visible = cameraMode !== 'rear-cabin';
    frontGlass.visible = !insideCabin;

    for (let i = 0; i < wheels.length; i++) wheels[i].rotation.x = state.wheelAngle;
    for (let i = 0; i < frontWheelPivots.length; i++) frontWheelPivots[i].rotation.y = -state.steerAngle;

    interior.update(state, inputs, car, trafficSide, weather, insideCabin, isCockpit, timeSec);

    // Subtle organic breathing & driving G-force posture
    const accelLean = Math.max(-0.1, Math.min(0.1, -state.accelMs2 * 0.015));
    const steerLean = -Math.max(-8, Math.min(8, state.latAccel)) * 0.009;
    const breath = Math.sin(timeSec * 2.1) * 0.007;
    const roadBob =
      Math.abs(state.speedKmh) > 2
        ? Math.sin(timeSec * 9.5) * Math.min(0.008, Math.abs(state.speedKmh) * 0.00012)
        : 0;
    const shudder = (Math.random() - 0.5) * state.shudderIntensity * 0.018;

    driver.upperBody.rotation.x = accelLean * 0.7 + breath + shudder;
    driver.upperBody.rotation.z = steerLean * 0.65;
    driver.upperBody.position.y = 0.11 + roadBob;

    const shiftPulse = Math.sin(state.shiftAnim * Math.PI);
    const leftIsInner = isRHD;
    driver.leftArm.rotation.x = -state.steerInput * 0.22 + (leftIsInner ? shiftPulse * 0.35 : 0);
    driver.leftArm.rotation.y = leftIsInner ? shiftPulse * 0.38 : 0;
    driver.leftArm.rotation.z = leftIsInner ? shiftPulse * 0.18 : 0;
    driver.rightArm.rotation.x = state.steerInput * 0.22 + (!leftIsInner ? shiftPulse * 0.35 : 0);
    driver.rightArm.rotation.y = !leftIsInner ? -shiftPulse * 0.38 : 0;
    driver.rightArm.rotation.z = !leftIsInner ? -shiftPulse * 0.18 : 0;

    frontPassenger.upperBody.rotation.x = accelLean + Math.sin(timeSec * 1.7 + 1.2) * 0.009;
    frontPassenger.upperBody.rotation.z = steerLean * 0.85;
    frontPassenger.upperBody.position.y = 0.11 + roadBob * 1.1;

    rearPassenger.upperBody.rotation.x = accelLean * 0.85 + Math.sin(timeSec * 1.9 + 2.5) * 0.009;
    rearPassenger.upperBody.rotation.z = steerLean * 0.85;
    rearPassenger.upperBody.position.y = 0.11 + roadBob * 0.9;

    // Match real human occupant lighting naturally to interior shade & weather/time of day
    if (weather === 'night') humanTint.setHex(0x4d5d73);
    else if (weather === 'sunset') humanTint.setHex(0xdcbba0);
    else if (weather === 'rain') humanTint.setHex(0xb4bec4);
    else humanTint.setHex(insideCabin ? 0xdedede : 0xcfcfcf);

    // Update smooth front/back/side DSLR crossfade relative to the live 3D camera
    bodyGroup.updateMatrixWorld(true);
    if (driver.root.visible) driver.updateViewBlend(cameraWorldPos, humanTint);
    if (frontPassenger.root.visible) frontPassenger.updateViewBlend(cameraWorldPos, humanTint);
    if (rearPassenger.root.visible) rearPassenger.updateViewBlend(cameraWorldPos, humanTint);

    const nightBoost = weather === 'night' ? 1.55 : weather === 'sunset' || weather === 'rain' ? 1.2 : 1.0;
    const lampGlow = state.braking ? 3.2 : state.engineRunning ? 0.92 * nightBoost : 0.22;
    lampLMat.emissiveIntensity = lampGlow;
    lampRMat.emissiveIntensity = lampGlow;
    rearFasciaMat.emissiveIntensity = state.braking ? 3.4 : state.engineRunning ? 0.95 * nightBoost : 0.18;
    brakeLightMat.emissiveIntensity = state.braking ? 3.8 : state.engineRunning ? 0.72 * nightBoost : 0.12;
    frontFasciaMat.emissiveIntensity = state.engineRunning ? (weather === 'night' ? 2.6 : 1.15) : 0.12;
    reverseLightMat.emissiveIntensity = state.reversing ? 3.5 : 0.04;
  };

  const dispose = () => {
    driver.dispose();
    frontPassenger.dispose();
    rearPassenger.dispose();
    interior.dispose();
    disposableTextures.forEach((t) => t.dispose());
  };

  return {
    root,
    bodyGroup,
    interior,
    bodyPaintMat,
    exhaustTipLocal,
    setPaintColor,
    setBadge,
    update,
    dispose,
  };
}
