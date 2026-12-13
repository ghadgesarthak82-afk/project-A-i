import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { effectiveLanesAt, ghatWeightAt, roadCenterX, roadCurvature } from './road';
import { CarSpec, ControlInputs, Gear, PhysicsState, WeatherMode } from './types';

/** Subtle lifelike warm medium-brown human skin canvas texture (pores & warm organic variation). */
function makeRealisticSkinTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 128, 128);
  g.addColorStop(0, '#cf9469');
  g.addColorStop(0.5, '#c18459');
  g.addColorStop(1, '#b0734a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  let seed = 4423;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 1600; i++) {
    const x = rand() * 128;
    const y = rand() * 128;
    const hi = rand() > 0.52;
    ctx.fillStyle = hi ? 'rgba(245,202,168,0.11)' : 'rgba(98,55,32,0.12)';
    ctx.fillRect(x, y, 1.4, 1.4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// High-detail procedural PBR textures for the Scorpio-N luxury cabin
// ---------------------------------------------------------------------------

/** Pebbled soft-touch leather grain (returns paired color & bump textures). */
function makeLeatherTextures(
  baseHex: string,
  grainContrast: number,
  quilted = false,
  stitchColor?: string
): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const b = document.createElement('canvas');
  b.width = size;
  b.height = size;
  const bctx = b.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  // Subtle tonal mottling
  let seed = quilted ? 9012 : 3417;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 65; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 16 + rand() * 34;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    const light = rand() > 0.5;
    g.addColorStop(0, light ? `rgba(255,245,235,${grainContrast * 0.45})` : `rgba(0,0,0,${grainContrast * 0.55})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Fine organic leather pebble grain
  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.8 + rand() * 1.4;
    const hi = rand() > 0.48;
    ctx.fillStyle = hi
      ? `rgba(255,248,240,${grainContrast * 0.48})`
      : `rgba(0,0,0,${grainContrast * 0.58})`;
    ctx.fillRect(x, y, r, r);

    bctx.fillStyle = hi ? 'rgba(220,220,220,0.42)' : 'rgba(40,40,40,0.42)';
    bctx.fillRect(x, y, r, r);
  }

  // Optional Scorpio-N diamond quilting & fine perforations (for seats & door cards)
  if (quilted) {
    const step = 48;
    // Soft padded puff gradient along horizontal ribs
    for (let y = 0; y < size; y += step) {
      const rg = bctx.createLinearGradient(0, y, 0, y + step);
      rg.addColorStop(0, 'rgba(30,30,30,0.7)');
      rg.addColorStop(0.25, 'rgba(185,185,185,0.45)');
      rg.addColorStop(0.5, 'rgba(225,225,225,0.5)');
      rg.addColorStop(0.75, 'rgba(185,185,185,0.45)');
      rg.addColorStop(1, 'rgba(30,30,30,0.7)');
      bctx.fillStyle = rg;
      bctx.fillRect(0, y, size, step);

      ctx.strokeStyle = 'rgba(18, 9, 5, 0.58)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();

      // Double contrast thread stitch along each rib
      if (stitchColor) {
        ctx.save();
        ctx.strokeStyle = stitchColor;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(0, y + 3);
        ctx.lineTo(size, y + 3);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Tiny breathable leather perforations
    ctx.fillStyle = 'rgba(12, 6, 4, 0.45)';
    for (let y = 10; y < size; y += 8) {
      if (y % step < 7 || y % step > step - 6) continue;
      for (let x = (y % 16 === 0 ? 4 : 0); x < size; x += 8) {
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    }
  } else if (stitchColor) {
    // Double French seam stitching running horizontally near top & bottom edge
    ctx.save();
    ctx.strokeStyle = stitchColor;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 4]);
    for (const y of [16, 24, size - 16]) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bump = new THREE.CanvasTexture(b);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  return { map, bump };
}

/** Brushed satin-silver metallic trim texture. */
function makeBrushedMetalTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, '#cfd6de');
  g.addColorStop(0.5, '#9aa3ae');
  g.addColorStop(1, '#bfc7d1');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 128);
  for (let y = 0; y < 128; y++) {
    const a = 0.04 + (y % 3) * 0.03;
    ctx.fillStyle = y % 2 === 0 ? `rgba(255,255,255,${a})` : `rgba(30,36,44,${a})`;
    ctx.fillRect(0, y, 256, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Woven fabric texture (for headliner & carpet). */
function makeFabricTexture(baseHex: string, contrast: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 2) {
    for (let x = 0; x < 128; x += 2) {
      const alt = ((x + y) >> 1) & 1;
      ctx.fillStyle = alt
        ? `rgba(255,255,255,${contrast})`
        : `rgba(0,0,0,${contrast * 1.15})`;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Perforated Sony 3D Audio speaker grille texture. */
function makeSpeakerGrilleTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1b1f25';
  ctx.fillRect(0, 0, 128, 128);

  // Outer satin ring
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(64, 64, 59, 0, Math.PI * 2);
  ctx.stroke();

  // Perforation dots
  ctx.fillStyle = '#07090c';
  for (let y = 12; y < 116; y += 7) {
    const offset = ((y / 7) | 0) % 2 === 0 ? 0 : 3.5;
    for (let x = 12 + offset; x < 116; x += 7) {
      if (Math.hypot(x - 64, y - 64) < 54) {
        ctx.beginPath();
        ctx.arc(x, y, 2.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Tiny center badge
  ctx.fillStyle = '#cbd5e1';
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('SONY', 64, 64);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Dual-zone HVAC climate control & toggle switchbank panel texture. */
function makeClimatePanelTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d')!;

  // Gloss piano-black panel background
  const bg = ctx.createLinearGradient(0, 0, 0, 192);
  bg.addColorStop(0, '#0c1017');
  bg.addColorStop(0.5, '#131822');
  bg.addColorStop(1, '#090c11');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 192);

  // Subtle top satin divider
  ctx.fillStyle = '#475569';
  ctx.fillRect(10, 6, 492, 3);

  // Digital dual-zone LCD strip at top
  ctx.fillStyle = '#060a10';
  ctx.fillRect(92, 18, 328, 46);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.strokeRect(92, 18, 328, 46);

  ctx.fillStyle = '#e0f2fe';
  ctx.font = 'bold 26px monospace';
  ctx.textAlign = 'left';
  ctx.fillText('21.5°', 106, 50);
  ctx.textAlign = 'right';
  ctx.fillText('22.0°', 406, 50);

  // Fan speed bars in center
  ctx.fillStyle = '#38bdf8';
  for (let i = 0; i < 5; i++) {
    const h = 8 + i * 5;
    ctx.fillStyle = i < 3 ? '#38bdf8' : '#1e293b';
    ctx.fillRect(232 + i * 10, 54 - h, 6, h);
  }
  ctx.fillStyle = '#34d399';
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('AUTO A/C', 256, 29);

  // Backlit climate buttons middle row
  const btns = ['A/C', 'AUTO', 'SYNC', 'FRONT', 'REAR', 'RECIRC'];
  btns.forEach((label, i) => {
    const x = 96 + i * 54;
    ctx.fillStyle = '#19202b';
    ctx.fillRect(x, 78, 46, 30);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, 78, 46, 30);
    ctx.fillStyle = i < 2 ? '#fbbf24' : '#cbd5e1';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, x + 23, 97);
    if (i < 2) {
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(x + 17, 81, 12, 3);
    }
  });

  // Lower row: drive mode & hazard indicator triangle
  const lower = ['ESP', 'HDC', '▲', 'CAM', 'SOS'];
  lower.forEach((label, i) => {
    const x = 104 + i * 62;
    ctx.fillStyle = i === 2 ? '#450a0a' : '#151b24';
    ctx.fillRect(x, 124, 52, 36);
    ctx.strokeStyle = i === 2 ? '#ef4444' : '#475569';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(x, 124, 52, 36);
    ctx.fillStyle = i === 2 ? '#f87171' : '#e2e8f0';
    ctx.font = i === 2 ? 'bold 20px sans-serif' : 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, x + 26, 148);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 6-speed + R engraved gear knob cap texture (R/1 | 2/3 | 4/5 | 6). */
function makeGearKnobCapTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0f131a';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(64, 64, 56, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  for (const x of [30, 52, 74]) {
    ctx.moveTo(x, 38);
    ctx.lineTo(x, 90);
  }
  // 4th column rises UP to 6th gear
  ctx.moveTo(96, 38);
  ctx.lineTo(96, 64);
  ctx.moveTo(30, 64);
  ctx.lineTo(96, 64);
  ctx.stroke();

  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f87171';
  ctx.fillText('R', 30, 26);
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('2', 52, 26);
  ctx.fillText('4', 74, 26);
  ctx.fillText('6', 96, 26);
  ctx.fillText('1', 30, 102);
  ctx.fillText('3', 52, 102);
  ctx.fillText('5', 74, 102);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Backlit steering wheel multifunction button pod texture. */
function makeWheelButtonsTexture(side: 'left' | 'right'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0f1319';
  ctx.fillRect(0, 0, 128, 64);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, 120, 56);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (side === 'left') {
    ctx.fillText('+', 30, 20);
    ctx.fillText('−', 30, 44);
    ctx.fillText('SRC', 68, 32);
    ctx.fillText('◀▶', 102, 32);
  } else {
    ctx.fillText('RES', 32, 20);
    ctx.fillText('SET', 32, 44);
    ctx.fillText('OK', 72, 32);
    ctx.fillText('CRZ', 104, 32);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Builds a sculpted 3D flat-bottom (D-cut) steering wheel rim curve. */
function makeFlatBottomRimGeometry(radius: number, tube: number): THREE.TubeGeometry {
  const pts: THREE.Vector3[] = [];
  const count = 48;
  const flatY = -radius * 0.82;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    let y = Math.sin(a) * radius;
    if (y < flatY) {
      // Gently flatten bottom arc with smooth blend (authentic Scorpio-N D-cut wheel)
      y = flatY + (y - flatY) * 0.18;
    }
    pts.push(new THREE.Vector3(x, y, 0));
  }
  const curve = new THREE.CatmullRomCurve3(pts, true);
  return new THREE.TubeGeometry(curve, 56, tube, 14, true);
}

/** Builds a realistic vertical chrome-framed AC vent with dark duct, louvers & chrome slider tab. */
function buildACVent(
  width: number,
  height: number,
  bezelMat: THREE.Material,
  darkMat: THREE.Material,
  chromeMat: THREE.Material
): THREE.Group {
  const g = new THREE.Group();
  // Outer satin chrome bezel
  const frame = new THREE.Mesh(
    new RoundedBoxGeometry(width, height, 0.032, 2, 0.008),
    bezelMat
  );
  g.add(frame);

  // Deep dark inner duct
  const duct = new THREE.Mesh(
    new THREE.BoxGeometry(width - 0.016, height - 0.016, 0.036),
    new THREE.MeshBasicMaterial({ color: 0x05070a })
  );
  duct.position.z = -0.001;
  g.add(duct);

  // Horizontal directional louver blades
  const slatCount = 5;
  for (let i = 0; i < slatCount; i++) {
    const t = (i / (slatCount - 1)) - 0.5;
    const slat = new THREE.Mesh(
      new THREE.BoxGeometry(width - 0.018, 0.006, 0.022),
      darkMat
    );
    slat.position.set(0, t * (height - 0.034), -0.012);
    slat.rotation.x = 0.25;
    g.add(slat);
  }

  // Center chrome slider tab
  const tab = new THREE.Mesh(
    new RoundedBoxGeometry(0.018, 0.012, 0.016, 2, 0.003),
    chromeMat
  );
  tab.position.set(0, 0, -0.02);
  g.add(tab);

  return g;
}

/** Builds a luxurious quilted & bolstered coffee-brown SUV seat with contrast piping. */
function buildLuxurySeat(
  quiltedMat: THREE.Material,
  bolsterMat: THREE.Material,
  pipingMat: THREE.Material,
  chromeMat: THREE.Material
): THREE.Group {
  const g = new THREE.Group();

  // Seat rails / base frame
  const baseFrame = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.08, 0.42),
    new THREE.MeshStandardMaterial({ color: 0x121418, roughness: 0.75 })
  );
  baseFrame.position.set(0, -0.02, 0.04);
  g.add(baseFrame);

  // Quilted seat cushion + side thigh bolsters
  const cushion = new THREE.Mesh(
    new RoundedBoxGeometry(0.46, 0.125, 0.5, 3, 0.042),
    quiltedMat
  );
  cushion.position.set(0, 0.065, 0.06);
  g.add(cushion);

  [-0.225, 0.225].forEach((bx) => {
    const thighBolster = new THREE.Mesh(
      new RoundedBoxGeometry(0.085, 0.145, 0.48, 3, 0.035),
      bolsterMat
    );
    thighBolster.position.set(bx, 0.08, 0.06);
    g.add(thighBolster);

    const sideBolster = new THREE.Mesh(
      new RoundedBoxGeometry(0.095, 0.52, 0.135, 3, 0.038),
      bolsterMat
    );
    sideBolster.position.set(bx * 0.96, 0.36, -0.15);
    sideBolster.rotation.x = -0.17;
    g.add(sideBolster);

    // Tan leather piping line down seat edge
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.49, 6), pipingMat);
    pipe.position.set(bx * 0.82, 0.36, -0.105);
    pipe.rotation.x = -0.17;
    g.add(pipe);
  });

  // Sculpted quilted backrest
  const back = new THREE.Mesh(
    new RoundedBoxGeometry(0.44, 0.55, 0.105, 3, 0.042),
    quiltedMat
  );
  back.position.set(0, 0.36, -0.18);
  back.rotation.x = -0.17;
  g.add(back);

  // Rear plastic seatback shell + magazine pocket (visible from Rear Cabin camera!)
  const backShell = new THREE.Mesh(
    new RoundedBoxGeometry(0.45, 0.46, 0.03, 2, 0.012),
    bolsterMat
  );
  backShell.position.set(0, 0.34, -0.232);
  backShell.rotation.x = -0.17;
  g.add(backShell);

  const pocket = new THREE.Mesh(
    new RoundedBoxGeometry(0.34, 0.2, 0.024, 2, 0.008),
    quiltedMat
  );
  pocket.position.set(0, 0.24, -0.235);
  pocket.rotation.x = -0.17;
  g.add(pocket);

  // Chrome headrest posts + slim low-profile headrest cradling neck so realistic occupant heads frame cleanly!
  [-0.064, 0.064].forEach((px) => {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.08, 8), chromeMat);
    post.position.set(px, 0.615, -0.22);
    g.add(post);
  });

  const headrest = new THREE.Mesh(
    new RoundedBoxGeometry(0.195, 0.105, 0.082, 3, 0.032),
    bolsterMat
  );
  headrest.position.set(0, 0.652, -0.222);
  headrest.rotation.x = 0.08;
  g.add(headrest);

  return g;
}

// Matches the custom H-gate physically (+x = forward top row R/2/4/6, -x = back 1/3/5; -z = left, +z = right)
const GEAR_LEVER_TILT: Record<Gear, { x: number; z: number }> = {
  N: { x: 0, z: -0.04 },
  R: { x: 0.22, z: -0.24 },
  '1': { x: -0.22, z: -0.24 },
  '2': { x: 0.22, z: -0.07 },
  '3': { x: -0.22, z: -0.07 },
  '4': { x: 0.22, z: 0.09 },
  '5': { x: -0.22, z: 0.09 },
  '6': { x: 0.22, z: 0.24 },
};

export interface ScorpioInteriorRig {
  group: THREE.Group;
  steeringColumnGroup: THREE.Group;
  steeringWheelSpin: THREE.Group;
  driverBinnacleGroup: THREE.Group;
  gearLeverPivot: THREE.Group;
  handbrakePivot: THREE.Group;
  pedalGroup: THREE.Group;
  cockpitHandsGroup: THREE.Group;
  update: (
    state: PhysicsState,
    inputs: ControlInputs | null,
    car: CarSpec,
    trafficSide: 'left' | 'right',
    weather: WeatherMode,
    isInteriorView: boolean,
    isCockpit: boolean,
    timeSec: number
  ) => void;
  dispose: () => void;
}

export function createScorpioInterior(
  emblemTex: THREE.Texture,
  chromeMat: THREE.Material,
  glossBlackMat: THREE.Material
): ScorpioInteriorRig {
  const group = new THREE.Group();
  const textures: THREE.Texture[] = [];

  // PBR Leather & Trim Materials
  const darkLeatherTex = makeLeatherTextures('#1a1d23', 0.22, false, '#6b4f3a');
  const coffeeQuiltTex = makeLeatherTextures('#623723', 0.24, true, '#c2906a');
  const coffeeSmoothTex = makeLeatherTextures('#542e1d', 0.2, false, '#b8845d');
  const metalTex = makeBrushedMetalTexture();
  const headlinerTex = makeFabricTexture('#c8c4bc', 0.045);
  const carpetTex = makeFabricTexture('#191b1f', 0.06);
  const speakerTex = makeSpeakerGrilleTexture();
  const climateTex = makeClimatePanelTexture();
  const knobCapTex = makeGearKnobCapTexture();
  const btnLeftTex = makeWheelButtonsTexture('left');
  const btnRightTex = makeWheelButtonsTexture('right');

  textures.push(
    darkLeatherTex.map,
    darkLeatherTex.bump,
    coffeeQuiltTex.map,
    coffeeQuiltTex.bump,
    coffeeSmoothTex.map,
    coffeeSmoothTex.bump,
    metalTex,
    headlinerTex,
    carpetTex,
    speakerTex,
    climateTex,
    knobCapTex,
    btnLeftTex,
    btnRightTex
  );

  const dashLeatherMat = new THREE.MeshStandardMaterial({
    map: darkLeatherTex.map,
    bumpMap: darkLeatherTex.bump,
    bumpScale: 0.004,
    roughness: 0.68,
    metalness: 0.05,
  });

  const coffeeQuiltMat = new THREE.MeshStandardMaterial({
    map: coffeeQuiltTex.map,
    bumpMap: coffeeQuiltTex.bump,
    bumpScale: 0.008,
    roughness: 0.58,
    metalness: 0.04,
  });

  const coffeeSmoothMat = new THREE.MeshStandardMaterial({
    map: coffeeSmoothTex.map,
    bumpMap: coffeeSmoothTex.bump,
    bumpScale: 0.004,
    roughness: 0.54,
    metalness: 0.04,
  });

  const tanPipingMat = new THREE.MeshStandardMaterial({
    color: 0xb6835c,
    roughness: 0.6,
  });

  const satinMetalMat = new THREE.MeshStandardMaterial({
    map: metalTex,
    roughness: 0.28,
    metalness: 0.78,
  });

  const headlinerMat = new THREE.MeshStandardMaterial({
    map: headlinerTex,
    roughness: 0.92,
    metalness: 0.0,
  });

  const pillarTrimMat = new THREE.MeshStandardMaterial({
    color: 0xbcb8af,
    roughness: 0.85,
    metalness: 0.0,
  });

  const carpetMat = new THREE.MeshStandardMaterial({
    map: carpetTex,
    roughness: 0.95,
    metalness: 0.0,
  });

  const ambientLedMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x38bdf8,
    emissiveIntensity: 0.9,
    roughness: 0.2,
  });

  const startBtnGlowMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0x22c55e,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });

  const speakerMat = new THREE.MeshStandardMaterial({
    map: speakerTex,
    roughness: 0.65,
    metalness: 0.25,
  });

  const skinTex = makeRealisticSkinTexture();
  textures.push(skinTex);
  const skinMat = new THREE.MeshStandardMaterial({
    map: skinTex,
    bumpMap: skinTex,
    bumpScale: 0.0012,
    roughness: 0.56,
    metalness: 0.02,
  });
  const nailMat = new THREE.MeshStandardMaterial({ color: 0xe6c4b0, roughness: 0.32 });
  // Matches exact pale ice-blue cotton polo texture in driver_front/side/back.jpg
  const sleeveMat = new THREE.MeshStandardMaterial({
    map: headlinerTex,
    color: 0xcbe0f4,
    roughness: 0.86,
  });

  // ================================================================
  // 1. LIVE-UPDATING 3D CANVAS DISPLAYS (Cluster, AdrenoX, Mirror)
  // ================================================================
  const clusterCanvas = document.createElement('canvas');
  clusterCanvas.width = 512;
  clusterCanvas.height = 192;
  const clusterCtx = clusterCanvas.getContext('2d')!;
  const clusterTex = new THREE.CanvasTexture(clusterCanvas);
  clusterTex.colorSpace = THREE.SRGBColorSpace;
  clusterTex.anisotropy = 4;
  textures.push(clusterTex);

  const infoCanvas = document.createElement('canvas');
  infoCanvas.width = 512;
  infoCanvas.height = 288;
  const infoCtx = infoCanvas.getContext('2d')!;
  const infoTex = new THREE.CanvasTexture(infoCanvas);
  infoTex.colorSpace = THREE.SRGBColorSpace;
  infoTex.anisotropy = 4;
  textures.push(infoTex);

  const mirrorCanvas = document.createElement('canvas');
  mirrorCanvas.width = 256;
  mirrorCanvas.height = 64;
  const mirrorCtx = mirrorCanvas.getContext('2d')!;
  const mirrorTex = new THREE.CanvasTexture(mirrorCanvas);
  mirrorTex.colorSpace = THREE.SRGBColorSpace;
  textures.push(mirrorTex);

  // ================================================================
  // 2. FLOOR, FIREWALL, CARPET MATS & HEADLINER / SUNROOF
  // ================================================================
  const cabinFloor = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.06, 2.78), carpetMat);
  cabinFloor.position.set(0, 0.68, -0.58);
  group.add(cabinFloor);

  // Dark firewall panel behind dash (eliminates any exterior light leak!)
  const firewall = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.56, 0.08), carpetMat);
  firewall.position.set(0, 0.94, 0.81);
  group.add(firewall);

  // Soft-touch black cowl bridging dash top seamlessly into windshield base
  const cowl = new THREE.Mesh(new RoundedBoxGeometry(1.58, 0.09, 0.22, 2, 0.02), dashLeatherMat);
  cowl.position.set(0, 1.18, 0.78);
  group.add(cowl);

  // Windshield defroster vent slots along cowl
  for (let i = -3; i <= 3; i++) {
    const slot = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.008, 0.028),
      new THREE.MeshBasicMaterial({ color: 0x06080b })
    );
    slot.position.set(i * 0.145, 1.227, 0.71);
    group.add(slot);
  }

  // Twin front windshield wipers resting at base of windscreen (visible from cockpit & 3/4 view!)
  [-0.36, 0.28].forEach((wx, idx) => {
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.018, 0.024),
      glossBlackMat
    );
    arm.position.set(wx, 1.21, 0.88);
    arm.rotation.z = idx === 0 ? -0.04 : -0.05;
    group.add(arm);
  });

  // Beige woven fabric headliner framing the recessed electric sunroof!
  const headlinerFront = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.03, 0.34), headlinerMat);
  headlinerFront.position.set(0, 1.725, 0.42);
  group.add(headlinerFront);

  const headlinerRear = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.03, 1.56), headlinerMat);
  headlinerRear.position.set(0, 1.725, -1.25);
  group.add(headlinerRear);

  [-0.58, 0.58].forEach((hx) => {
    const headSide = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.03, 0.76), headlinerMat);
    headSide.position.set(hx, 1.725, -0.09);
    group.add(headSide);
  });

  // Sunroof interior trim bezel
  const sunroofFrame = new THREE.Mesh(
    new RoundedBoxGeometry(0.86, 0.022, 0.74, 2, 0.008),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5 })
  );
  sunroofFrame.position.set(0, 1.728, -0.09);
  group.add(sunroofFrame);

  // Overhead reading-light & sunroof switch console
  const overheadConsole = new THREE.Mesh(
    new RoundedBoxGeometry(0.28, 0.048, 0.22, 3, 0.014),
    pillarTrimMat
  );
  overheadConsole.position.set(0, 1.7, 0.34);
  group.add(overheadConsole);

  const mapLedMat = new THREE.MeshStandardMaterial({
    color: 0xfff8eb,
    emissive: 0xffe4b5,
    emissiveIntensity: 0.7,
  });
  [-0.068, 0.068].forEach((lx) => {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.01, 0.036), mapLedMat);
    lamp.position.set(lx, 1.674, 0.33);
    group.add(lamp);
  });

  // Twin Sun Visors flanking overhead console
  [-0.42, 0.42].forEach((vx) => {
    const visor = new THREE.Mesh(
      new RoundedBoxGeometry(0.44, 0.022, 0.145, 2, 0.008),
      headlinerMat
    );
    visor.position.set(vx, 1.695, 0.42);
    visor.rotation.x = 0.22;
    group.add(visor);
  });

  // Interior A-pillar fabric trim covers + rugged SUV grab handles + Sony tweeter pods!
  [-1, 1].forEach((side) => {
    const aTrim = new THREE.Mesh(
      new RoundedBoxGeometry(0.088, 0.72, 0.095, 2, 0.022),
      pillarTrimMat
    );
    aTrim.position.set(side * 0.76, 1.45, 0.655);
    aTrim.rotation.x = -0.5;
    aTrim.rotation.z = side * 0.14;
    group.add(aTrim);

    // Rugged SUV A-pillar grab handle (signature Scorpio-N detail!)
    const handleCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.725, 1.34, 0.66),
      new THREE.Vector3(side * 0.685, 1.39, 0.61),
      new THREE.Vector3(side * 0.675, 1.49, 0.55),
      new THREE.Vector3(side * 0.71, 1.54, 0.55),
    ]);
    const grab = new THREE.Mesh(
      new THREE.TubeGeometry(handleCurve, 12, 0.014, 8, false),
      pillarTrimMat
    );
    group.add(grab);

    // Corner tweeter speaker pod near base of A-pillar
    const tweeter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.026, 0.028, 0.025, 12),
      speakerMat
    );
    tweeter.rotation.z = Math.PI / 2;
    tweeter.rotation.y = side * 0.35;
    tweeter.position.set(side * 0.73, 1.24, 0.64);
    group.add(tweeter);

    // Roof grab handles above front & rear doors
    [-0.02, -0.82].forEach((gz) => {
      const rGrab = new THREE.Mesh(
        new RoundedBoxGeometry(0.025, 0.028, 0.18, 2, 0.008),
        pillarTrimMat
      );
      rGrab.position.set(side * 0.71, 1.69, gz);
      group.add(rGrab);
    });
  });

  // ================================================================
  // 3. MULTI-TIER SCULPTED DASHBOARD, SONY SPEAKER & AMBIENT LED
  // ================================================================
  // Rear upper dash core (sits cleanly behind the recessed gauge cluster at z = 0.60..0.84!)
  const dashUpperCore = new THREE.Mesh(
    new RoundedBoxGeometry(1.52, 0.16, 0.24, 4, 0.036),
    dashLeatherMat
  );
  dashUpperCore.position.set(0, 1.155, 0.72);
  group.add(dashUpperCore);

  // Lower sculpted black dash skirt (from floor to mid-dash)
  const dashLower = new THREE.Mesh(
    new RoundedBoxGeometry(1.5, 0.22, 0.3, 3, 0.035),
    dashLeatherMat
  );
  dashLower.position.set(0, 0.87, 0.64);
  group.add(dashLower);

  // Signature Scorpio-N Coffee-Brown soft-touch stitched leather mid-dash pad
  const dashMidPad = new THREE.Mesh(
    new RoundedBoxGeometry(1.5, 0.15, 0.26, 4, 0.032),
    coffeeSmoothMat
  );
  dashMidPad.position.set(0, 1.03, 0.595);
  group.add(dashMidPad);

  // Full-width brushed satin-silver metallic accent belt + crisp glowing ambient LED strip!
  const dashSilverStrip = new THREE.Mesh(
    new RoundedBoxGeometry(1.48, 0.022, 0.024, 2, 0.006),
    satinMetalMat
  );
  dashSilverStrip.position.set(0, 1.098, 0.456);
  group.add(dashSilverStrip);

  const dashAmbientStrip = new THREE.Mesh(
    new THREE.BoxGeometry(1.44, 0.009, 0.012),
    ambientLedMat
  );
  dashAmbientStrip.position.set(0, 1.08, 0.451);
  group.add(dashAmbientStrip);

  // Contrast tan double-stitching piping along top edge of dash
  const dashStitch = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0035, 0.0035, 1.46, 6),
    tanPipingMat
  );
  dashStitch.rotation.z = Math.PI / 2;
  dashStitch.position.set(0, 1.225, 0.602);
  group.add(dashStitch);

  // Center top-of-dash Sony 3D audio center channel speaker grille
  const centerSpeaker = new THREE.Mesh(
    new THREE.CylinderGeometry(0.078, 0.088, 0.018, 20),
    speakerMat
  );
  centerSpeaker.position.set(0, 1.238, 0.68);
  group.add(centerSpeaker);

  // Outer left & right vertical chrome-framed AC vents
  [-0.65, 0.65].forEach((vx) => {
    const outerVent = buildACVent(0.085, 0.165, satinMetalMat, dashLeatherMat, chromeMat);
    outerVent.position.set(vx, 1.15, 0.475);
    outerVent.rotation.y = Math.sign(vx) * 0.14;
    group.add(outerVent);
  });

  // Passenger-side sculpted grab/glovebox seam & silver trim badge
  const passengerTrim = new THREE.Group();
  const glovebox = new THREE.Mesh(
    new RoundedBoxGeometry(0.44, 0.18, 0.03, 2, 0.01),
    dashLeatherMat
  );
  glovebox.position.set(0, 0.91, 0.485);
  passengerTrim.add(glovebox);
  const gloveLatch = new THREE.Mesh(
    new RoundedBoxGeometry(0.075, 0.02, 0.016, 2, 0.005),
    satinMetalMat
  );
  gloveLatch.position.set(0, 0.96, 0.468);
  passengerTrim.add(gloveLatch);
  const passDashBrow = new THREE.Mesh(
    new RoundedBoxGeometry(0.46, 0.085, 0.14, 3, 0.025),
    coffeeSmoothMat
  );
  passDashBrow.position.set(0, 1.16, 0.52);
  passengerTrim.add(passDashBrow);
  group.add(passengerTrim);

  // ================================================================
  // 4. CENTER STACK: 8" ADRENOX SCREEN, VERTICAL AC VENTS & HVAC
  // ================================================================
  // Gloss piano-black surround housing
  const centerStack = new THREE.Mesh(
    new RoundedBoxGeometry(0.49, 0.34, 0.14, 3, 0.022),
    glossBlackMat
  );
  centerStack.position.set(0, 1.12, 0.515);
  centerStack.rotation.x = 0.08;
  group.add(centerStack);

  // Floating 8-inch AdrenoX Touchscreen bezel + live canvas display
  const screenGroup = new THREE.Group();
  screenGroup.position.set(0, 1.195, 0.452);
  screenGroup.rotation.x = 0.12; // gently tilted upward toward driver/passenger
  group.add(screenGroup);

  const screenBezel = new THREE.Mesh(
    new RoundedBoxGeometry(0.31, 0.185, 0.024, 2, 0.01),
    glossBlackMat
  );
  screenGroup.add(screenBezel);

  const screenChromeTrim = new THREE.Mesh(
    new RoundedBoxGeometry(0.316, 0.191, 0.012, 2, 0.01),
    satinMetalMat
  );
  screenChromeTrim.position.z = 0.004;
  screenGroup.add(screenChromeTrim);

  const screenFace = new THREE.Mesh(
    new THREE.PlaneGeometry(0.286, 0.16),
    new THREE.MeshBasicMaterial({ map: infoTex })
  );
  screenFace.rotation.y = Math.PI;
  screenFace.position.z = -0.0135;
  screenGroup.add(screenFace);

  // Signature Scorpio-N tall vertical chrome-trimmed AC vents flanking the AdrenoX display
  [-0.205, 0.205].forEach((vx) => {
    const cVent = buildACVent(0.068, 0.182, satinMetalMat, dashLeatherMat, chromeMat);
    cVent.position.set(vx, 1.185, 0.452);
    cVent.rotation.x = 0.1;
    group.add(cVent);
  });

  // Dual-zone HVAC climate control panel + 3D knurled rotary knobs!
  const hvacGroup = new THREE.Group();
  hvacGroup.position.set(0, 1.032, 0.435);
  hvacGroup.rotation.x = 0.22;
  group.add(hvacGroup);

  const hvacFace = new THREE.Mesh(
    new THREE.PlaneGeometry(0.34, 0.125),
    new THREE.MeshBasicMaterial({ map: climateTex })
  );
  hvacFace.rotation.y = Math.PI;
  hvacFace.position.z = -0.008;
  hvacGroup.add(hvacFace);

  // Two 3D rotary temperature dials with knurled chrome rings
  [-0.135, 0.135].forEach((kx) => {
    const knob = new THREE.Mesh(
      new THREE.CylinderGeometry(0.021, 0.023, 0.018, 20),
      glossBlackMat
    );
    knob.rotation.x = Math.PI / 2;
    knob.position.set(kx, 0.015, -0.016);
    hvacGroup.add(knob);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.021, 0.0035, 8, 20), chromeMat);
    ring.position.set(kx, 0.015, -0.022);
    hvacGroup.add(ring);
  });

  // ================================================================
  // 5. CENTER CONSOLE TUNNEL: 6-SPD SHIFTER, 4XPLOR DIAL, HANDBRAKE
  // ================================================================
  const consoleTunnel = new THREE.Mesh(
    new RoundedBoxGeometry(0.32, 0.26, 1.18, 3, 0.028),
    dashLeatherMat
  );
  consoleTunnel.position.set(0, 0.84, 0.08);
  group.add(consoleTunnel);

  // Piano-black top console deck with brushed-silver side rails
  const consoleDeck = new THREE.Mesh(
    new RoundedBoxGeometry(0.27, 0.022, 0.62, 2, 0.008),
    glossBlackMat
  );
  consoleDeck.position.set(0, 0.972, 0.26);
  group.add(consoleDeck);

  [-0.135, 0.135].forEach((rx) => {
    const rail = new THREE.Mesh(
      new RoundedBoxGeometry(0.018, 0.03, 0.62, 2, 0.006),
      satinMetalMat
    );
    rail.position.set(rx, 0.978, 0.26);
    group.add(rail);

    const cLed = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.006, 0.56), ambientLedMat);
    cLed.position.set(rx * 1.07, 0.962, 0.26);
    group.add(cLed);
  });

  // Wireless charging tray forward of shifter + tiny green charging indicator LED
  const chargePad = new THREE.Mesh(
    new RoundedBoxGeometry(0.18, 0.012, 0.12, 2, 0.004),
    carpetMat
  );
  chargePad.position.set(0, 0.985, 0.45);
  group.add(chargePad);
  const chargeLed = new THREE.Mesh(
    new THREE.BoxGeometry(0.025, 0.004, 0.005),
    new THREE.MeshBasicMaterial({ color: 0x34d399 })
  );
  chargeLed.position.set(0, 0.992, 0.398);
  group.add(chargeLed);

  // Pleated stitched leather gear boot + chrome trim collar + animated 6-speed stick!
  const bootBezel = new THREE.Mesh(
    new RoundedBoxGeometry(0.145, 0.016, 0.145, 2, 0.008),
    satinMetalMat
  );
  bootBezel.position.set(-0.02, 0.985, 0.29);
  group.add(bootBezel);

  const gearBoot = new THREE.Mesh(
    new THREE.ConeGeometry(0.062, 0.105, 8),
    dashLeatherMat
  );
  gearBoot.position.set(-0.02, 1.028, 0.29);
  group.add(gearBoot);

  const gearLeverPivot = new THREE.Group();
  gearLeverPivot.position.set(-0.02, 0.98, 0.29);
  const gearShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.013, 0.16, 10),
    satinMetalMat
  );
  gearShaft.position.y = 0.085;
  gearLeverPivot.add(gearShaft);

  const gearCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.021, 0.019, 0.024, 14),
    satinMetalMat
  );
  gearCollar.position.y = 0.145;
  gearLeverPivot.add(gearCollar);

  const gearKnob = new THREE.Mesh(
    new THREE.SphereGeometry(0.032, 16, 14),
    dashLeatherMat
  );
  gearKnob.scale.set(0.95, 1.18, 0.95);
  gearKnob.position.y = 0.18;
  gearLeverPivot.add(gearKnob);

  const knobCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.025, 0.008, 16),
    new THREE.MeshBasicMaterial({ map: knobCapTex })
  );
  knobCap.position.y = 0.212;
  knobCap.rotation.y = Math.PI;
  gearLeverPivot.add(knobCap);
  group.add(gearLeverPivot);

  // 4XPLOR / Drive Mode rotary dial beside gear lever with backlit amber ring
  const driveDial = new THREE.Mesh(
    new THREE.CylinderGeometry(0.027, 0.03, 0.024, 20),
    glossBlackMat
  );
  driveDial.position.set(0.08, 0.992, 0.16);
  group.add(driveDial);
  const dialRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.027, 0.0035, 8, 20),
    new THREE.MeshBasicMaterial({ color: 0xf59e0b })
  );
  dialRing.rotation.x = Math.PI / 2;
  dialRing.position.set(0.08, 1.003, 0.16);
  group.add(dialRing);

  // Twin recessed cupholders with satin chrome rims
  [0.08, -0.01].forEach((cz) => {
    const cupHole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.034, 0.012, 16),
      new THREE.MeshBasicMaterial({ color: 0x05070a })
    );
    cupHole.position.set(0.075, 0.981, cz);
    group.add(cupHole);
    const cupRim = new THREE.Mesh(new THREE.TorusGeometry(0.037, 0.003, 8, 16), satinMetalMat);
    cupRim.rotation.x = Math.PI / 2;
    cupRim.position.set(0.075, 0.986, cz);
    group.add(cupRim);
  });

  // Animated 3D mechanical handbrake lever with chrome release button!
  const handbrakePivot = new THREE.Group();
  handbrakePivot.position.set(-0.07, 0.975, -0.02);
  const hbStem = new THREE.Mesh(
    new RoundedBoxGeometry(0.028, 0.03, 0.21, 2, 0.008),
    dashLeatherMat
  );
  hbStem.position.set(0, 0.015, 0.105);
  handbrakePivot.add(hbStem);
  const hbGrip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.019, 0.017, 0.11, 12),
    coffeeSmoothMat
  );
  hbGrip.rotation.x = Math.PI / 2;
  hbGrip.position.set(0, 0.016, 0.175);
  handbrakePivot.add(hbGrip);
  const hbButton = new THREE.Mesh(
    new THREE.CylinderGeometry(0.009, 0.009, 0.014, 10),
    chromeMat
  );
  hbButton.rotation.x = Math.PI / 2;
  hbButton.position.set(0, 0.016, 0.233);
  handbrakePivot.add(hbButton);
  group.add(handbrakePivot);

  // Stitched coffee-brown leather center armrest + rear 2nd-row AC vents
  const armrest = new THREE.Mesh(
    new RoundedBoxGeometry(0.28, 0.085, 0.38, 3, 0.028),
    coffeeSmoothMat
  );
  armrest.position.set(0, 1.01, -0.24);
  group.add(armrest);

  const rearVent = buildACVent(0.18, 0.085, satinMetalMat, dashLeatherMat, chromeMat);
  rearVent.position.set(0, 0.92, -0.51);
  group.add(rearVent);

  // ================================================================
  // 6. DRIVER RECESSED INSTRUMENT BINNACLE (LIVE 3D GAUGES!)
  // ================================================================
  const driverBinnacleGroup = new THREE.Group();
  driverBinnacleGroup.position.set(-0.4, 0, 0);
  group.add(driverBinnacleGroup);

  // Curved leather top hood brow (high enough so it never occludes the live gauges!)
  const binnacleTop = new THREE.Mesh(
    new RoundedBoxGeometry(0.41, 0.038, 0.22, 3, 0.016),
    dashLeatherMat
  );
  binnacleTop.position.set(0, 1.305, 0.56);
  binnacleTop.rotation.x = -0.06;
  driverBinnacleGroup.add(binnacleTop);

  // Left & right sculpted binnacle side cheeks (hollow open front facing driver!)
  [-0.195, 0.195].forEach((bx) => {
    const cheek = new THREE.Mesh(
      new RoundedBoxGeometry(0.032, 0.17, 0.18, 2, 0.01),
      dashLeatherMat
    );
    cheek.position.set(bx, 1.21, 0.55);
    driverBinnacleGroup.add(cheek);
  });

  // Lower binnacle sill & dark recessed housing back (clear of tilted cluster plane!)
  const binnacleBack = new THREE.Mesh(
    new THREE.BoxGeometry(0.39, 0.17, 0.02),
    glossBlackMat
  );
  binnacleBack.position.set(0, 1.205, 0.585);
  driverBinnacleGroup.add(binnacleBack);

  // Live 3D Instrument Cluster Display tilted cleanly upward toward driver eyes!
  const clusterPivot = new THREE.Group();
  clusterPivot.position.set(0, 1.208, 0.538);
  clusterPivot.rotation.x = 0.16;
  const clusterPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(0.365, 0.138),
    new THREE.MeshBasicMaterial({ map: clusterTex })
  );
  clusterPlane.rotation.y = Math.PI;
  clusterPivot.add(clusterPlane);
  driverBinnacleGroup.add(clusterPivot);

  // Illuminated Engine Start/Stop Push Button next to binnacle
  const startBtnHousing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.024, 0.016, 16),
    chromeMat
  );
  startBtnHousing.rotation.x = Math.PI / 2;
  startBtnHousing.position.set(0.22, 1.07, 0.455);
  driverBinnacleGroup.add(startBtnHousing);
  const startBtnRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.016, 0.0028, 8, 16),
    startBtnGlowMat
  );
  startBtnRing.position.set(0.22, 1.07, 0.445);
  driverBinnacleGroup.add(startBtnRing);

  // ================================================================
  // 7. SCULPTED D-CUT 3D STEERING WHEEL + STALKS + COCKPIT HANDS
  // ================================================================
  const steeringColumnGroup = new THREE.Group();
  steeringColumnGroup.position.set(-0.4, 1.15, 0.31);
  // Positive rotation.x tilts the wheel face (-Z) UPWARD toward driver eyes!
  steeringColumnGroup.rotation.x = 0.30;
  group.add(steeringColumnGroup);

  // Steering column shroud + indicator/wiper stalks behind wheel
  const colShroud = new THREE.Mesh(
    new RoundedBoxGeometry(0.11, 0.105, 0.22, 3, 0.028),
    dashLeatherMat
  );
  colShroud.position.set(0, -0.01, 0.12);
  steeringColumnGroup.add(colShroud);

  [-1, 1].forEach((sSide) => {
    const stalk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.009, 0.011, 0.16, 8),
      glossBlackMat
    );
    stalk.rotation.z = Math.PI / 2;
    stalk.position.set(sSide * 0.115, 0.025, 0.055);
    stalk.rotation.y = -sSide * 0.12;
    steeringColumnGroup.add(stalk);

    const tip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, 0.032, 10),
      satinMetalMat
    );
    tip.rotation.z = Math.PI / 2;
    tip.position.set(sSide * 0.185, 0.025, 0.045);
    steeringColumnGroup.add(tip);
  });

  const steeringWheelSpin = new THREE.Group();
  steeringColumnGroup.add(steeringWheelSpin);

  // Flat-bottom leather-wrapped rim
  const wheelRim = new THREE.Mesh(
    makeFlatBottomRimGeometry(0.185, 0.0205),
    dashLeatherMat
  );
  steeringWheelSpin.add(wheelRim);

  // Subtle metallic/amber 12-o'clock top centering ring
  const centerMarker = new THREE.Mesh(
    new THREE.TorusGeometry(0.0215, 0.0035, 8, 14),
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 })
  );
  centerMarker.rotation.y = Math.PI / 2;
  centerMarker.position.set(0, 0.185, 0);
  steeringWheelSpin.add(centerMarker);

  // Sculpted airbag center boss + chrome trim ring + Twin Peaks emblem
  const airbag = new THREE.Mesh(
    new RoundedBoxGeometry(0.125, 0.105, 0.044, 4, 0.028),
    dashLeatherMat
  );
  airbag.position.z = -0.004;
  steeringWheelSpin.add(airbag);

  const hubRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.036, 0.0025, 8, 24),
    chromeMat
  );
  hubRing.scale.set(1.18, 0.82, 1);
  hubRing.position.z = -0.0265;
  steeringWheelSpin.add(hubRing);

  const hubLogo = new THREE.Mesh(
    new THREE.PlaneGeometry(0.064, 0.032),
    new THREE.MeshBasicMaterial({ map: emblemTex, transparent: true })
  );
  hubLogo.rotation.y = Math.PI;
  hubLogo.position.z = -0.0275;
  steeringWheelSpin.add(hubLogo);

  // Satin-silver sculpted 3 spokes + backlit multifunction button pods!
  const spokeH = new THREE.Mesh(
    new RoundedBoxGeometry(0.35, 0.048, 0.026, 2, 0.01),
    satinMetalMat
  );
  spokeH.position.set(0, -0.006, 0.004);
  steeringWheelSpin.add(spokeH);

  const spokeV = new THREE.Mesh(
    new RoundedBoxGeometry(0.056, 0.145, 0.026, 2, 0.01),
    satinMetalMat
  );
  spokeV.position.set(0, -0.088, 0.004);
  steeringWheelSpin.add(spokeV);

  const spokeVInsert = new THREE.Mesh(
    new RoundedBoxGeometry(0.026, 0.11, 0.03, 2, 0.006),
    glossBlackMat
  );
  spokeVInsert.position.set(0, -0.088, 0.003);
  steeringWheelSpin.add(spokeVInsert);

  // Left & Right illuminated steering button pods (remember +X is screen left when facing +Z!)
  const btnLeft = new THREE.Mesh(
    new THREE.PlaneGeometry(0.082, 0.038),
    new THREE.MeshBasicMaterial({ map: btnLeftTex })
  );
  btnLeft.rotation.y = Math.PI;
  btnLeft.position.set(0.105, -0.004, -0.011);
  steeringWheelSpin.add(btnLeft);

  const btnRight = new THREE.Mesh(
    new THREE.PlaneGeometry(0.082, 0.038),
    new THREE.MeshBasicMaterial({ map: btnRightTex })
  );
  btnRight.rotation.y = Math.PI;
  btnRight.position.set(-0.105, -0.004, -0.011);
  steeringWheelSpin.add(btnRight);

  // Dedicated first-person hands & forearms gripping 9 and 3 o'clock cleanly in Cockpit camera!
  const cockpitHandsGroup = new THREE.Group();
  cockpitHandsGroup.visible = false;
  steeringWheelSpin.add(cockpitHandsGroup);

  const buildCockpitHand = (side: 1 | -1) => {
    const h = new THREE.Group();
    h.position.set(side * 0.185, 0.01, -0.012);

    // Sculpted realistic back-of-hand + 4 articulated fingers curled around the leather rim + thumb
    const palm = new THREE.Mesh(
      new RoundedBoxGeometry(0.044, 0.068, 0.036, 4, 0.014),
      skinMat
    );
    palm.position.set(side * 0.009, -0.002, -0.012);
    h.add(palm);

    const fingerYs = [0.024, 0.008, -0.008, -0.024];
    const fingerR = [0.0082, 0.0086, 0.0082, 0.0072];
    fingerYs.forEach((fy, fi) => {
      const knuckle = new THREE.Mesh(new THREE.SphereGeometry(fingerR[fi] * 1.12, 10, 8), skinMat);
      knuckle.position.set(side * 0.005, fy, 0.005);
      h.add(knuckle);

      const seg = new THREE.Mesh(new THREE.CapsuleGeometry(fingerR[fi], 0.026, 6, 10), skinMat);
      seg.rotation.z = Math.PI / 2;
      seg.rotation.y = side * 0.28;
      seg.position.set(-side * 0.006, fy, 0.016);
      h.add(seg);

      const nail = new THREE.Mesh(new THREE.BoxGeometry(0.009, fingerR[fi] * 1.1, 0.003), nailMat);
      nail.position.set(-side * 0.019, fy, 0.011);
      h.add(nail);
    });

    const thumbBase = new THREE.Mesh(new THREE.CapsuleGeometry(0.0105, 0.022, 6, 10), skinMat);
    thumbBase.position.set(-side * 0.012, 0.018, -0.017);
    thumbBase.rotation.z = side * 0.62;
    thumbBase.rotation.x = 0.25;
    h.add(thumbBase);

    const thumbTip = new THREE.Mesh(new THREE.CapsuleGeometry(0.0092, 0.018, 6, 10), skinMat);
    thumbTip.position.set(-side * 0.024, 0.031, -0.014);
    thumbTip.rotation.z = side * 0.25;
    h.add(thumbTip);

    // Coaxial forearm + wristwatch + clean folded shirt cuff (zero jagged intersection!)
    const armAxis = new THREE.Group();
    armAxis.position.set(side * 0.004, -0.008, -0.025);
    armAxis.rotation.x = Math.PI / 2 - 0.22;
    armAxis.rotation.z = side * 0.09;

    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.033, 0.145, 16), skinMat);
    forearm.position.y = -0.072;
    armAxis.add(forearm);

    if (side === 1) {
      const watch = new THREE.Mesh(
        new THREE.CylinderGeometry(0.0305, 0.0305, 0.018, 16),
        glossBlackMat
      );
      watch.position.y = -0.032;
      armAxis.add(watch);
      const watchFace = new THREE.Mesh(
        new THREE.CylinderGeometry(0.016, 0.016, 0.005, 14),
        chromeMat
      );
      watchFace.rotation.x = Math.PI / 2;
      watchFace.position.set(0, -0.032, 0.031);
      armAxis.add(watchFace);
    }

    const cuffRim = new THREE.Mesh(new THREE.TorusGeometry(0.037, 0.0065, 10, 20), sleeveMat);
    cuffRim.rotation.x = Math.PI / 2;
    cuffRim.position.y = -0.135;
    armAxis.add(cuffRim);

    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.046, 0.18, 16), sleeveMat);
    sleeve.position.y = -0.222;
    armAxis.add(sleeve);

    h.add(armAxis);
    return h;
  };
  const leftCockpitHand = buildCockpitHand(1);
  const rightCockpitHand = buildCockpitHand(-1);
  cockpitHandsGroup.add(leftCockpitHand, rightCockpitHand);

  // ================================================================
  // 8. 3D FOOTWELL & ANIMATED ALLOY PEDALS (Clutch, Brake, Gas)
  // ================================================================
  const pedalGroup = new THREE.Group();
  pedalGroup.position.set(-0.4, 0.72, 0.68);
  group.add(pedalGroup);

  const makePedal = (px: number, w: number, h: number) => {
    const piv = new THREE.Group();
    piv.position.set(px, 0.18, 0);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.16, 0.012), dashLeatherMat);
    arm.position.set(0, -0.07, -0.02);
    arm.rotation.x = 0.25;
    piv.add(arm);
    const pad = new THREE.Mesh(new RoundedBoxGeometry(w, h, 0.014, 2, 0.004), satinMetalMat);
    pad.position.set(0, -0.13, -0.05);
    pad.rotation.x = 0.35;
    piv.add(pad);
    pedalGroup.add(piv);
    return piv;
  };
  // Note: when looking forward (+Z), +X is driver's left foot (Clutch), -X is right foot (Gas)
  const clutchPedalMesh = makePedal(0.11, 0.058, 0.072);
  const brakePedalMesh = makePedal(0.0, 0.075, 0.068);
  const gasPedalMesh = makePedal(-0.11, 0.052, 0.115);

  // ================================================================
  // 9. OVERHEAD REARVIEW MIRROR (LIVE ATMOSPHERIC REFLECTION!)
  // ================================================================
  const rvStalk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.014, 0.09, 8),
    glossBlackMat
  );
  rvStalk.position.set(0, 1.665, 0.49);
  rvStalk.rotation.x = 0.35;
  group.add(rvStalk);

  const rvMirror = new THREE.Mesh(
    new RoundedBoxGeometry(0.245, 0.062, 0.026, 3, 0.01),
    glossBlackMat
  );
  rvMirror.position.set(0, 1.615, 0.465);
  group.add(rvMirror);

  const rvGlass = new THREE.Mesh(
    new THREE.PlaneGeometry(0.23, 0.05),
    new THREE.MeshBasicMaterial({ map: mirrorTex })
  );
  rvGlass.rotation.y = Math.PI;
  rvGlass.position.set(0, 1.615, 0.451);
  group.add(rvGlass);

  // ================================================================
  // 10. SCULPTED FRONT & REAR INNER DOOR CARDS + SONY SPEAKERS
  // ================================================================
  [-1, 1].forEach((side) => {
    const innerX = side * 0.732;
    const inward = -side;

    // Full-length upper black soft-touch door roll
    const doorCard = new THREE.Mesh(
      new RoundedBoxGeometry(0.032, 0.44, 2.35, 2, 0.01),
      dashLeatherMat
    );
    doorCard.position.set(innerX, 0.94, -0.45);
    group.add(doorCard);

    // Coffee-brown stitched leather mid-panel inserts (front & rear doors)
    [0.2, -0.68].forEach((dz) => {
      const insert = new THREE.Mesh(
        new RoundedBoxGeometry(0.016, 0.16, 0.72, 2, 0.006),
        coffeeQuiltMat
      );
      insert.position.set(innerX + inward * 0.012, 1.0, dz);
      group.add(insert);

      // Padded leather door armrest
      const dArm = new THREE.Mesh(
        new RoundedBoxGeometry(0.065, 0.045, 0.52, 2, 0.014),
        coffeeSmoothMat
      );
      dArm.position.set(innerX + inward * 0.03, 0.93, dz - 0.02);
      group.add(dArm);

      // Brushed silver door trim bar & ambient LED light strip!
      const dTrim = new THREE.Mesh(
        new THREE.BoxGeometry(0.012, 0.018, 0.74),
        satinMetalMat
      );
      dTrim.position.set(innerX + inward * 0.018, 1.095, dz);
      group.add(dTrim);

      const dLed = new THREE.Mesh(
        new THREE.BoxGeometry(0.006, 0.006, 0.7),
        ambientLedMat
      );
      dLed.position.set(innerX + inward * 0.021, 1.08, dz);
      group.add(dLed);

      // Chrome inner door-release pull lever
      const pull = new THREE.Mesh(
        new RoundedBoxGeometry(0.018, 0.026, 0.105, 2, 0.006),
        chromeMat
      );
      pull.position.set(innerX + inward * 0.024, 1.055, dz + 0.22);
      group.add(pull);

      // Power window switch pack on armrest
      const switches = new THREE.Mesh(
        new RoundedBoxGeometry(0.035, 0.014, 0.14, 2, 0.003),
        glossBlackMat
      );
      switches.position.set(innerX + inward * 0.035, 0.955, dz + 0.15);
      group.add(switches);

      // Sony 3D lower door speaker grille
      const spk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.085, 0.085, 0.012, 18),
        speakerMat
      );
      spk.rotation.z = Math.PI / 2;
      spk.position.set(innerX + inward * 0.018, 0.805, dz + 0.24);
      group.add(spk);
    });
  });

  // ================================================================
  // 11. LUXURY QUILTED COFFEE-BROWN FRONT & 2ND-ROW SEATS
  // ================================================================
  const seatRight = buildLuxurySeat(coffeeQuiltMat, coffeeSmoothMat, tanPipingMat, chromeMat);
  seatRight.position.set(-0.4, 0.78, -0.02);
  group.add(seatRight);

  const seatLeft = buildLuxurySeat(coffeeQuiltMat, coffeeSmoothMat, tanPipingMat, chromeMat);
  seatLeft.position.set(0.4, 0.78, -0.02);
  group.add(seatLeft);

  // 2nd-Row Quilted Bench Seat with center fold-down armrest & headrests
  const rearCushion = new THREE.Mesh(
    new RoundedBoxGeometry(1.38, 0.145, 0.5, 3, 0.042),
    coffeeQuiltMat
  );
  rearCushion.position.set(0, 0.855, -0.92);
  group.add(rearCushion);

  const rearBack = new THREE.Mesh(
    new RoundedBoxGeometry(1.36, 0.45, 0.115, 3, 0.042),
    coffeeQuiltMat
  );
  rearBack.position.set(0, 1.115, -1.16);
  rearBack.rotation.x = -0.15;
  group.add(rearBack);

  [-0.44, 0.44].forEach((rx) => {
    const rHead = new THREE.Mesh(
      new RoundedBoxGeometry(0.2, 0.11, 0.08, 3, 0.03),
      coffeeSmoothMat
    );
    rHead.position.set(rx, 1.38, -1.2);
    group.add(rHead);
  });

  // Warm overhead cabin dome fill + subtle cool dashboard glow at night
  const cabinLight = new THREE.PointLight(0xfff4e2, 0.65, 3.0);
  cabinLight.position.set(0, 1.62, -0.12);
  group.add(cabinLight);

  const dashGlow = new THREE.PointLight(0x7dd3fc, 0.18, 1.3);
  dashGlow.position.set(0, 1.16, 0.25);
  group.add(dashGlow);

  // ================================================================
  // 12. LIVE CANVAS RENDERERS (Cluster, AdrenoX Nav, Rearview Mirror)
  // ================================================================
  let lastCanvasUpdate = -10;
  let hbAngle = 0.45;

  const drawGaugeDial = (
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    ratio: number,
    ticks: number,
    labelFn: (i: number) => string,
    unit: string,
    redStartRatio: number,
    on: boolean
  ) => {
    // Dark recessed metallic dial face
    const bg = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r);
    bg.addColorStop(0, '#131b29');
    bg.addColorStop(0.85, '#090d14');
    bg.addColorStop(1, '#1e293b');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Outer chrome ring
    ctx.strokeStyle = on ? '#64748b' : '#334155';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    const startA = Math.PI * 0.75;
    const sweep = Math.PI * 1.5;

    // Redline arc
    if (redStartRatio < 1) {
      ctx.strokeStyle = on ? '#ef4444' : '#450a0a';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 6, startA + sweep * redStartRatio, startA + sweep);
      ctx.stroke();
    }

    // Active illuminated blue/amber sweep arc
    if (on && ratio > 0.01) {
      ctx.strokeStyle = ratio >= redStartRatio ? '#ef4444' : '#38bdf8';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 6, startA, startA + sweep * Math.min(1, ratio));
      ctx.stroke();
    }

    // Ticks & numerals
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 11px sans-serif';
    for (let i = 0; i <= ticks; i++) {
      const t = i / ticks;
      const a = startA + sweep * t;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const isRed = t >= redStartRatio;
      ctx.strokeStyle = !on ? '#334155' : isRed ? '#f87171' : '#f1f5f9';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx + cos * (r - 13), cy + sin * (r - 13));
      ctx.lineTo(cx + cos * (r - 4), cy + sin * (r - 4));
      ctx.stroke();

      ctx.fillStyle = !on ? '#475569' : isRed ? '#f87171' : '#e2e8f0';
      ctx.fillText(labelFn(i), cx + cos * (r - 24), cy + sin * (r - 24));
    }

    ctx.fillStyle = on ? '#94a3b8' : '#334155';
    ctx.font = 'bold 9px sans-serif';
    ctx.fillText(unit, cx, cy + r * 0.56);

    // Sweeping illuminated needle
    const na = startA + sweep * (on ? Math.max(0, Math.min(1, ratio)) : 0);
    ctx.strokeStyle = on ? '#fb7141' : '#475569';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(na) * 10, cy - Math.sin(na) * 10);
    ctx.lineTo(cx + Math.cos(na) * (r - 12), cy + Math.sin(na) * (r - 12));
    ctx.stroke();

    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, Math.PI * 2);
    ctx.fill();
  };

  const renderLiveCluster = (state: PhysicsState, handbrake: boolean, car: CarSpec) => {
    const ctx = clusterCtx;
    const w = 512;
    const h = 192;
    ctx.fillStyle = '#06090f';
    ctx.fillRect(0, 0, w, h);

    const on = state.engineRunning || state.cranking;
    const dialMaxK = Math.ceil(car.maxRpm / 1000);
    const rpmRatio = state.rpm / (dialMaxK * 1000);
    const redRatio = car.redlineRpm / (dialMaxK * 1000);
    const absKmh = Math.abs(state.speedKmh);

    // Left analog tachometer
    drawGaugeDial(
      ctx,
      92,
      98,
      78,
      rpmRatio,
      dialMaxK,
      (i) => String(i),
      '×1000 RPM',
      redRatio,
      on
    );

    // Right analog speedometer calibrated up to 260 km/h for tuned 250+ km/h top speed!
    drawGaugeDial(
      ctx,
      420,
      98,
      78,
      absKmh / 260,
      13,
      (i) => (i % 2 === 0 || i === 13 ? String(i * 20) : ''),
      'km/h',
      240 / 260,
      on
    );

    // Center 7-inch color TFT MID screen
    const mg = ctx.createLinearGradient(180, 14, 180, 178);
    mg.addColorStop(0, on ? '#0f1c2e' : '#090c12');
    mg.addColorStop(1, '#070c14');
    ctx.fillStyle = mg;
    ctx.fillRect(180, 14, 152, 164);
    ctx.strokeStyle = on ? '#1e3a5f' : '#1e293b';
    ctx.lineWidth = 2;
    ctx.strokeRect(180, 14, 152, 164);

    // Top warning lamps bar
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'left';
    if (handbrake) {
      ctx.fillStyle = '#ef4444';
      ctx.fillText('(P)', 190, 32);
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = state.gear === 'R' ? '#f87171' : '#fbbf24';
    ctx.font = 'bold 18px monospace';
    ctx.fillText(state.gear, 256, 35);

    if (state.stalled) {
      ctx.fillStyle = '#ef4444';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('ENG', 324, 32);
    } else if (on) {
      ctx.fillStyle = '#34d399';
      ctx.font = 'bold 10px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('90°C', 324, 32);
    }

    // Large digital speed readout
    ctx.textAlign = 'center';
    ctx.fillStyle = on ? '#f8fafc' : '#334155';
    ctx.font = '900 48px monospace';
    ctx.fillText(String(Math.round(absKmh)), 256, 98);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText('km/h', 256, 118);

    // Live turbo boost bar
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(202, 132, 108, 7);
    if (on) {
      ctx.fillStyle = state.turboBoost > 0.7 ? '#f59e0b' : '#38bdf8';
      ctx.fillRect(202, 132, Math.round(108 * Math.min(1, state.turboBoost)), 7);
    }

    // Trip odometer & fuel bar
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${(state.tripM / 1000).toFixed(1)} km`, 192, 162);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(car.badge, 320, 162);

    clusterTex.needsUpdate = true;
  };

  const renderLiveAdrenox = (state: PhysicsState, car: CarSpec) => {
    const ctx = infoCtx;
    const w = 512;
    const h = 288;

    ctx.fillStyle = '#080e18';
    ctx.fillRect(0, 0, w, h);

    // Top status bar
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, 34);
    ctx.fillStyle = '#f59e0b';
    ctx.font = '900 15px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('ADRENOX', 16, 22);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '12px monospace';
    ctx.textAlign = 'right';
    const mins = Math.floor(state.elapsedSec / 60);
    const secs = Math.floor(state.elapsedSec % 60);
    ctx.fillText(`5G  22°C  ${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`, w - 16, 22);

    // Left live navigation map panel
    ctx.save();
    ctx.fillStyle = '#0d1b2a';
    ctx.fillRect(14, 46, 292, 196);
    ctx.beginPath();
    ctx.rect(14, 46, 292, 196);
    ctx.clip();

    // Subtle map grid lines scrolling with travel distance
    ctx.strokeStyle = 'rgba(148,163,184,0.08)';
    ctx.lineWidth = 1;
    const scroll = (state.z * 2.2) % 36;
    for (let y = 46 + scroll; y < 242; y += 36) {
      ctx.beginPath();
      ctx.moveTo(14, y);
      ctx.lineTo(306, y);
      ctx.stroke();
    }
    for (let x = 32; x < 306; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 46);
      ctx.lineTo(x, 242);
      ctx.stroke();
    }

    // True GPS heading-up sampled road ribbon matching actual highway bends & width (-30 m .. +250 m)!
    const arrowX = 160;
    const arrowY = 198;
    const pxPerM = 0.68;
    const cosH = Math.cos(state.heading);
    const sinH = Math.sin(state.heading);
    const pts: { x: number; y: number; ghat: boolean; wPx: number }[] = [];
    for (let dz = -40; dz <= 250; dz += 10) {
      const sz = Math.max(0, state.z + dz);
      const wx = roadCenterX(sz) - state.x;
      const wz = sz - state.z;
      // Rotate world delta into player's forward-up frame (+rx = right of car, +rz = ahead of car)
      const rx = wx * cosH - wz * sinH;
      const rz = wx * sinH + wz * cosH;
      pts.push({
        x: arrowX + rx * pxPerM,
        y: arrowY - rz * pxPerM,
        ghat: ghatWeightAt(sz) > 0.4,
        wPx: Math.max(10, effectiveLanesAt(sz) * 3.1),
      });
    }

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // Outer asphalt road casing
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = Math.max(16, effectiveLanesAt(state.z) * 3.4);
    ctx.beginPath();
    pts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
    ctx.stroke();

    // Active illuminated GPS route spine (amber on mountain ghats, cyan on highways)
    ctx.strokeStyle = ghatWeightAt(state.z + 60) > 0.45 ? '#f59e0b' : '#38bdf8';
    ctx.lineWidth = 6;
    ctx.stroke();

    // Crisp heading-up car arrow centered at live vehicle GPS coordinate
    ctx.fillStyle = '#0ea5e9';
    ctx.beginPath();
    ctx.arc(arrowX, arrowY, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(arrowX, arrowY - 10);
    ctx.lineTo(arrowX - 8, arrowY + 8);
    ctx.lineTo(arrowX, arrowY + 4);
    ctx.lineTo(arrowX + 8, arrowY + 8);
    ctx.closePath();
    ctx.fill();

    // Live lane-count pill inside map corner
    const lanesHere = Math.round(effectiveLanesAt(state.z) / 2) * 2;
    ctx.fillStyle = ghatWeightAt(state.z) > 0.45 ? '#92400e' : '#065f46';
    ctx.fillRect(22, 54, 72, 26);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(22, 54, 72, 26);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(ghatWeightAt(state.z) > 0.45 ? `${lanesHere}L GHAT` : `${lanesHere}-LANE`, 58, 71);
    ctx.restore();

    // Right top card: Live Vehicle Telemetry
    ctx.fillStyle = '#142033';
    ctx.fillRect(320, 46, 178, 92);
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`SCORPIO-N ${car.badge}`, 332, 66);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 28px monospace';
    ctx.fillText(`${Math.round(Math.abs(state.speedKmh))}`, 332, 102);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '12px sans-serif';
    ctx.fillText('km/h', 392, 102);
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 18px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`G:${state.gear}`, 486, 102);

    // Torque/Boost bar
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(332, 116, 154, 8);
    ctx.fillStyle = '#34d399';
    ctx.fillRect(332, 116, Math.round(154 * Math.min(1, state.turboBoost)), 8);

    // Right bottom card: Sony 3D Sound / Trip
    ctx.fillStyle = '#142033';
    ctx.fillRect(320, 150, 178, 92);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText('SONY 3D AUDIO', 332, 172);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('Highway Cruise', 332, 196);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '12px monospace';
    const km = state.tripM / 1000;
    const econ = state.fuelUsedL > 0.01 && km > 0.05 ? `${(km / state.fuelUsedL).toFixed(1)} km/l` : '--.- km/l';
    ctx.fillText(econ, 332, 222);

    // Bottom dock icons
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 252, w, 36);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ['NAV', 'MEDIA', 'CAR', 'PHONE', '4XPLOR'].forEach((lbl, idx) => {
      ctx.fillStyle = idx === 0 ? '#38bdf8' : '#94a3b8';
      ctx.fillText(lbl, 52 + idx * 102, 274);
    });

    infoTex.needsUpdate = true;
  };

  const renderMirror = (weather: WeatherMode, state: PhysicsState) => {
    const ctx = mirrorCtx;
    const skyTop =
      weather === 'night'
        ? '#080e1a'
        : weather === 'sunset'
          ? '#6b5a7c'
          : weather === 'rain'
            ? '#5e6d7c'
            : '#6fa9e0';
    const skyBot =
      weather === 'night'
        ? '#172338'
        : weather === 'sunset'
          ? '#e8b484'
          : weather === 'rain'
            ? '#9aa8b6'
            : '#d6e9f8';
    const g = ctx.createLinearGradient(0, 0, 0, 36);
    g.addColorStop(0, skyTop);
    g.addColorStop(1, skyBot);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 36);

    // Grass & trailing road perspective
    ctx.fillStyle = weather === 'night' ? '#0d1510' : weather === 'sunset' ? '#4e5b2e' : '#4a7638';
    ctx.fillRect(0, 34, 256, 30);

    const shift = Math.max(-45, Math.min(45, -roadCurvature(state.z - 25) * 4000));
    ctx.fillStyle = weather === 'night' ? '#14181e' : '#2e343c';
    ctx.beginPath();
    ctx.moveTo(116 + shift, 34);
    ctx.lineTo(140 + shift, 34);
    ctx.lineTo(212, 64);
    ctx.lineTo(44, 64);
    ctx.closePath();
    ctx.fill();

    // Subtle trailing centerline dash
    ctx.strokeStyle = weather === 'night' ? 'rgba(220,230,240,0.4)' : 'rgba(240,244,248,0.75)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = (state.z * 2) % 12;
    ctx.beginPath();
    ctx.moveTo(128 + shift, 35);
    ctx.lineTo(128, 64);
    ctx.stroke();
    ctx.setLineDash([]);

    // Rear glass headrest silhouette at bottom corners for realistic depth
    ctx.fillStyle = 'rgba(18, 12, 10, 0.72)';
    ctx.fillRect(10, 48, 34, 16);
    ctx.fillRect(212, 48, 34, 16);

    mirrorTex.needsUpdate = true;
  };

  const update = (
    state: PhysicsState,
    inputs: ControlInputs | null,
    car: CarSpec,
    trafficSide: 'left' | 'right',
    weather: WeatherMode,
    isInteriorView: boolean,
    isCockpit: boolean,
    timeSec: number
  ) => {
    const isRHD = trafficSide === 'left';
    const driverX = isRHD ? -0.4 : 0.4;
    const passX = -driverX;

    driverBinnacleGroup.position.x = driverX;
    steeringColumnGroup.position.x = driverX;
    pedalGroup.position.x = driverX;
    passengerTrim.position.x = passX;
    startBtnHousing.position.x = isRHD ? 0.22 : -0.22;
    startBtnRing.position.x = isRHD ? 0.22 : -0.22;

    // 3D Steering Wheel rotation (clockwise when steering right!)
    steeringWheelSpin.rotation.z = state.steerInput * 2.5;

    // Show clean first-person hands on wheel only in Driver Cockpit view
    cockpitHandsGroup.visible = isCockpit;
    if (isCockpit) {
      const shiftDrop = Math.sin(state.shiftAnim * Math.PI);
      const innerHand = isRHD ? leftCockpitHand : rightCockpitHand;
      const outerHand = isRHD ? rightCockpitHand : leftCockpitHand;
      outerHand.position.y = 0.01;
      innerHand.position.y = 0.01 - shiftDrop * 0.08;
      innerHand.position.x = (isRHD ? 1 : -1) * (0.185 + shiftDrop * 0.07);
      outerHand.position.x = (isRHD ? -1 : 1) * 0.185;
    }

    // 3D 6-Speed Gear Lever smooth gate transition
    const lt = GEAR_LEVER_TILT[state.gear] ?? GEAR_LEVER_TILT.N;
    gearLeverPivot.rotation.x += (lt.x - gearLeverPivot.rotation.x) * 0.28;
    gearLeverPivot.rotation.z += (lt.z - gearLeverPivot.rotation.z) * 0.28;

    // 3D Mechanical Handbrake Lever raises cleanly when (P) is engaged!
    const handbrakeOn = inputs ? inputs.handbrake : true;
    const targetHb = handbrakeOn ? -0.46 : -0.04; // -X lifts +Z handle end upward!
    hbAngle += (targetHb - hbAngle) * 0.22;
    handbrakePivot.rotation.x = hbAngle;

    // 3D Footwell Alloy Pedals animate with actual player pedal travel
    if (inputs) {
      clutchPedalMesh.rotation.x = -inputs.clutch * 0.36;
      brakePedalMesh.rotation.x = -inputs.brake * 0.32;
      gasPedalMesh.rotation.x = -inputs.gas * 0.34;
    }

    // Push-Start button LED color (green = running, amber = cranking, red = off/stalled)
    if (state.engineRunning) {
      startBtnGlowMat.emissive.setHex(0x22c55e);
      startBtnGlowMat.emissiveIntensity = 1.2;
    } else if (state.cranking) {
      startBtnGlowMat.emissive.setHex(0xf59e0b);
      startBtnGlowMat.emissiveIntensity = 1.8;
    } else {
      startBtnGlowMat.emissive.setHex(0xef4444);
      startBtnGlowMat.emissiveIntensity = 1.5;
    }

    // Ambient cabin LED lighting responds naturally to time of day / weather
    const isDark = weather === 'night';
    const isDim = weather === 'sunset' || weather === 'rain';
    ambientLedMat.emissiveIntensity = isDark ? 1.85 : isDim ? 1.05 : 0.35;
    cabinLight.intensity = isDark ? 0.26 : isDim ? 0.45 : 0.72;
    dashGlow.intensity = isDark ? 0.42 : isDim ? 0.22 : 0.08;

    // Refresh live 3D gauges, AdrenoX map & rearview mirror (fast inside cabin, lightweight outside)
    const interval = isInteriorView ? 0.05 : 0.4;
    if (timeSec - lastCanvasUpdate >= interval || lastCanvasUpdate < 0) {
      lastCanvasUpdate = timeSec;
      renderLiveCluster(state, handbrakeOn, car);
      renderLiveAdrenox(state, car);
      renderMirror(weather, state);
    }
  };

  const dispose = () => {
    for (const t of textures) t.dispose();
  };

  return {
    group,
    steeringColumnGroup,
    steeringWheelSpin,
    driverBinnacleGroup,
    gearLeverPivot,
    handbrakePivot,
    pedalGroup,
    cockpitHandsGroup,
    update,
    dispose,
  };
}
