import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export interface PhotoHumanOptions {
  frontUrl: string;
  backUrl: string;
  sideUrl?: string;
  /** Direction the face points inside `sideUrl` ('left' = u=0, 'right' = u=1). */
  sideFaces?: 'left' | 'right';
  shirtColor: number;
  pantsColor: number;
  skinColor: number;
  hairColor: number;
  isDriver?: boolean;
  bustWidth?: number;
  bustHeight?: number;
  sideWidth?: number;
  scale?: number;
}

export interface RealHumanRig {
  root: THREE.Group;
  upperBody: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  updateViewBlend: (
    cameraWorldPos: THREE.Vector3,
    lightTint: THREE.Color
  ) => void;
  dispose: () => void;
}

/**
 * Converts a studio portrait photographed on a pure solid white backdrop into a crisp,
 * edge-decontaminated RGBA CanvasTexture using an outer-border flood fill (so pale shirts,
 * eye sclerae, teeth, skin speculars and shirt buttons remain 100% opaque!).
 * Crops the top whitespace tightly to crown height and centers horizontally on the head
 * so matched Front, Back, and Side portraits lock together cleanly in 3D space.
 */
function buildHumanPortraitTexture(
  img: HTMLImageElement,
  flipX: boolean,
  targetW = 360,
  targetH = 420,
  isSideProfile = false
): THREE.CanvasTexture {
  const srcW = Math.min(512, img.naturalWidth || targetW);
  const srcH = Math.max(64, Math.round(((img.naturalHeight || targetH) / (img.naturalWidth || targetW)) * srcW));

  const work = document.createElement('canvas');
  work.width = srcW;
  work.height = srcH;
  const wctx = work.getContext('2d')!;
  if (flipX) {
    wctx.translate(srcW, 0);
    wctx.scale(-1, 1);
  }
  wctx.drawImage(img, 0, 0, srcW, srcH);

  const id = wctx.getImageData(0, 0, srcW, srcH);
  const data = id.data;
  const total = srcW * srcH;

  // Strict outer studio-white classifier (keeps pale ice-blue polo RGB ~204,224,242 solid!)
  const isBgCandidate = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const cmax = r > g ? (r > b ? r : b) : g > b ? g : b;
    const cmin = r < g ? (r < b ? r : b) : g < b ? g : b;
    const chroma = cmax - cmin;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    // Neutral crisp studio white (very high brightness, near-zero color tint)
    if ((lum > 236 && chroma < 14) || (lum > 246 && chroma < 24)) {
      isBgCandidate[i] = 1;
    }
  }

  // Iterative BFS flood-fill strictly from top, left, and right canvas edges
  const bgMask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let qHead = 0;
  let qTail = 0;
  const enqueue = (idx: number) => {
    if (!bgMask[idx] && isBgCandidate[idx]) {
      bgMask[idx] = 1;
      queue[qTail++] = idx;
    }
  };
  for (let x = 0; x < srcW; x++) enqueue(x); // top edge
  for (let y = 0; y < srcH; y++) {
    enqueue(y * srcW); // left edge
    enqueue(y * srcW + (srcW - 1)); // right edge
  }

  while (qHead < qTail) {
    const cur = queue[qHead++];
    const cx = cur % srcW;
    const cy = (cur - cx) / srcW;
    if (cx > 0) enqueue(cur - 1);
    if (cx + 1 < srcW) enqueue(cur + 1);
    if (cy > 0) enqueue(cur - srcW);
    if (cy + 1 < srcH) enqueue(cur + srcW);
  }

  // Also release tiny bright pure-white air gaps trapped among wispy loose dark hair strands (upper 68%)
  const hairLimitY = Math.floor(srcH * 0.68);
  for (let y = 2; y < hairLimitY; y++) {
    for (let x = 2; x < srcW - 2; x++) {
      const idx = y * srcW + x;
      if (bgMask[idx]) continue;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      if (r > 247 && g > 247 && b > 247) {
        // Check if near dark pixels (hair), not near warm peach skin (eyes)
        let darkCount = 0;
        let skinCount = 0;
        for (const off of [-6, 6, -srcW * 6, srcW * 6]) {
          const ni = idx + off;
          if (ni < 0 || ni >= total) continue;
          const np = ni * 4;
          const nr = data[np];
          const ng = data[np + 1];
          const nb = data[np + 2];
          if (nr < 75 && ng < 75 && nb < 75) darkCount++;
          else if (nr > 130 && nr - nb > 35 && ng > 85) skinCount++;
        }
        if (darkCount >= 2 && skinCount === 0) {
          bgMask[idx] = 1;
        }
      }
    }
  }

  // Soft perimeter alpha feathering + white spill decontamination
  const alpha = new Float32Array(total);
  for (let i = 0; i < total; i++) alpha[i] = bgMask[i] ? 0 : 1;

  for (let y = 1; y < srcH - 1; y++) {
    for (let x = 1; x < srcW - 1; x++) {
      const idx = y * srcW + x;
      if (bgMask[idx]) continue;
      let bgNeighbors = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (bgMask[(y + dy) * srcW + (x + dx)]) bgNeighbors++;
        }
      }
      if (bgNeighbors > 0) {
        const p = idx * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        const cmax = Math.max(r, g, b);
        const cmin = Math.min(r, g, b);
        const sat = (cmax - cmin) / Math.max(1, cmax);
        const whiteness = lum * (1 - sat * 2.1);
        const a = Math.max(0.05, Math.min(1, (0.94 - whiteness) / 0.24));
        const finalA = Math.min(1, a * (1 - bgNeighbors * 0.06));
        alpha[idx] = finalA;
        // Un-premultiply studio white fringe on boundary hair/collar pixels
        const inv = 1 / Math.max(0.24, finalA);
        data[p] = Math.max(0, Math.min(255, (r - (1 - finalA) * 255) * inv * 0.92));
        data[p + 1] = Math.max(0, Math.min(255, (g - (1 - finalA) * 255) * inv * 0.92));
        data[p + 2] = Math.max(0, Math.min(255, (b - (1 - finalA) * 255) * inv * 0.92));
      }
    }
  }

  // 4-pass RGB dilation outward into transparent halo pixels to eliminate bright WebGL mip fringes
  const valid = new Uint8Array(total);
  for (let i = 0; i < total; i++) valid[i] = alpha[i] > 0.6 ? 1 : 0;
  for (let pass = 0; pass < 4; pass++) {
    const nextValid = new Uint8Array(valid);
    for (let y = 1; y < srcH - 1; y++) {
      for (let x = 1; x < srcW - 1; x++) {
        const idx = y * srcW + x;
        if (valid[idx]) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        for (const off of [-1, 1, -srcW, srcW]) {
          const ni = idx + off;
          if (valid[ni]) {
            const np = ni * 4;
            sr += data[np];
            sg += data[np + 1];
            sb += data[np + 2];
            cnt++;
          }
        }
        if (cnt > 0) {
          const p = idx * 4;
          data[p] = sr / cnt;
          data[p + 1] = sg / cnt;
          data[p + 2] = sb / cnt;
          nextValid[idx] = 1;
        }
      }
    }
    valid.set(nextValid);
  }

  // Write final alpha values
  for (let i = 0; i < total; i++) {
    data[i * 4 + 3] = Math.round(alpha[i] * 255);
  }
  wctx.putImageData(id, 0, 0);

  // Detect exact top of head crown & side bounds so front / back / side portraits share identical head scale!
  let headTop = srcH;
  let minX = srcW;
  let maxX = 0;
  for (let y = 0; y < srcH; y++) {
    for (let x = 0; x < srcW; x++) {
      if (alpha[y * srcW + x] > 0.72) {
        if (y < headTop) headTop = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }
  if (headTop >= srcH - 10) headTop = 0;

  const cropTop = Math.max(0, headTop - Math.round(srcH * 0.02));
  const cropH = srcH - cropTop;

  let cropLeft = 0;
  let cropW = srcW;
  if (isSideProfile && maxX > minX + 40) {
    // Tightly trim wide side whitespace while keeping natural nose-to-occiput padding
    const padX = Math.round((maxX - minX) * 0.08);
    cropLeft = Math.max(0, minX - padX);
    cropW = Math.min(srcW - cropLeft, maxX - minX + padX * 2);
  }

  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const octx = out.getContext('2d')!;
  octx.clearRect(0, 0, targetW, targetH);

  // Subtle realistic vertical depth darkening inside the shaded lower SUV seat pocket
  octx.drawImage(work, cropLeft, cropTop, cropW, cropH, 0, 0, targetW, targetH);
  octx.globalCompositeOperation = 'source-atop';
  const shade = octx.createLinearGradient(0, 0, 0, targetH);
  shade.addColorStop(0.0, 'rgba(0,0,0,0.06)'); // slight roof shadow on hair top
  shade.addColorStop(0.28, 'rgba(0,0,0,0.0)');
  shade.addColorStop(0.75, 'rgba(0,0,0,0.04)');
  shade.addColorStop(1.0, 'rgba(0,0,0,0.22)'); // ambient shade down near cushion
  octx.fillStyle = shade;
  octx.fillRect(0, 0, targetW, targetH);

  const tex = new THREE.CanvasTexture(out);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Creates a gently convex curved vertical portrait sheet anchored at bottom-center (y = 0). */
function makeCurvedPortraitGeometry(width: number, height: number, bulge: number): THREE.BufferGeometry {
  const segX = 12;
  const segY = 8;
  const geom = new THREE.PlaneGeometry(width, height, segX, segY);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i) + height * 0.5; // shift anchor flush to bottom shoulder edge
    const nx = x / (width * 0.5);
    const ny = (y / height) * 2 - 1;
    // Gentle oval human contour across shoulders & cranium (zero cardboard flatness!)
    const zCurve = Math.max(0, 1 - nx * nx * 0.85 - ny * ny * 0.16) * bulge;
    pos.setXYZ(i, x, y, zCurve);
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a photorealistic seated SUV occupant backed by matched front, back, and (for front seats)
 * 90° side-profile DSLR studio photographs with smooth angle-based crossfading, natural curved
 * depth volume, subtle breathing/inertia animation, and matching seated legs & driving arms.
 */
export function buildRealHumanFigure(opts: PhotoHumanOptions): RealHumanRig {
  const s = opts.scale ?? 1.0;
  const bustW = opts.bustWidth ?? 0.44;
  const bustH = opts.bustHeight ?? 0.54;
  const sideW = opts.sideWidth ?? 0.34;
  const hasSide = !!opts.sideUrl;

  const root = new THREE.Group();
  root.scale.setScalar(s);

  const disposableTex: THREE.Texture[] = [];
  const disposableGeom: THREE.BufferGeometry[] = [];
  const disposableMat: THREE.Material[] = [];

  const shirtMat = new THREE.MeshStandardMaterial({ color: opts.shirtColor, roughness: 0.86, metalness: 0.02 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: opts.pantsColor, roughness: 0.9 });
  const skinMat = new THREE.MeshStandardMaterial({ color: opts.skinColor, roughness: 0.62, metalness: 0.02 });
  const hairMat = new THREE.MeshStandardMaterial({ color: opts.hairColor, roughness: 0.78 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x1b1815, roughness: 0.58 });
  disposableMat.push(shirtMat, pantsMat, skinMat, hairMat, shoeMat);

  // Realistic seated lower torso & legs resting on the quilted SUV cushion extending to footwell
  const hips = new THREE.Mesh(new RoundedBoxGeometry(0.36, 0.14, 0.28, 3, 0.05), pantsMat);
  hips.position.set(0, 0.07, 0.03);
  root.add(hips);

  [-0.105, 0.105].forEach((lx) => {
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.066, 0.28, 6, 10), pantsMat);
    thigh.rotation.x = Math.PI / 2 - 0.1;
    thigh.position.set(lx, 0.085, 0.22);
    root.add(thigh);

    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.29, 6, 10), pantsMat);
    shin.rotation.x = 0.28;
    shin.position.set(lx, -0.1, 0.42);
    root.add(shin);

    const shoe = new THREE.Mesh(new RoundedBoxGeometry(0.095, 0.065, 0.2, 2, 0.02), shoeMat);
    shoe.position.set(lx, -0.26, 0.49);
    root.add(shoe);
  });

  // Lower stomach shirt column joining seat cushion cleanly to curved photographic chest/shoulders
  const upperBody = new THREE.Group();
  upperBody.position.set(0, 0.11, -0.04);
  root.add(upperBody);

  const waistTorso = new THREE.Mesh(
    new RoundedBoxGeometry(bustW * 0.80, 0.25, 0.17, 3, 0.055),
    shirtMat
  );
  waistTorso.position.set(0, 0.125, -0.01);
  waistTorso.rotation.x = -0.06;
  upperBody.add(waistTorso);

  // Subtle recessed inner core right between front & back portraits (adds dark shadow thickness at obliques!)
  const innerCoreHead = new THREE.Mesh(new THREE.SphereGeometry(0.088, 12, 10), hairMat);
  innerCoreHead.scale.set(0.84, 1.0, 0.94);
  innerCoreHead.position.set(0, 0.2 + bustH * 0.69, 0.0);
  innerCoreHead.visible = !hasSide; // rear passenger without side photo uses tiny tucked depth core
  upperBody.add(innerCoreHead);

  // Curved DSLR Front & Back photographic portrait materials (alphaTest stops sorting flicker, opacity fades smoothly!)
  const frontMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    alphaTest: 0.22,
    depthWrite: true,
    side: THREE.FrontSide,
  });
  const backMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    alphaTest: 0.22,
    depthWrite: true,
    side: THREE.FrontSide,
  });
  const sidePosXMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    alphaTest: 0.24,
    depthWrite: false,
    opacity: 0,
    side: THREE.FrontSide,
  });
  const sideNegXMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    alphaTest: 0.24,
    depthWrite: false,
    opacity: 0,
    side: THREE.FrontSide,
  });
  disposableMat.push(frontMat, backMat, sidePosXMat, sideNegXMat);

  const portraitBaseY = 0.205;
  const frontGeom = makeCurvedPortraitGeometry(bustW, bustH, 0.038);
  const backGeom = makeCurvedPortraitGeometry(bustW, bustH, 0.036);
  disposableGeom.push(frontGeom, backGeom);

  const frontMesh = new THREE.Mesh(frontGeom, frontMat);
  frontMesh.position.set(0, portraitBaseY, 0.016);
  upperBody.add(frontMesh);

  const backMesh = new THREE.Mesh(backGeom, backMat);
  backMesh.rotation.y = Math.PI;
  backMesh.position.set(0, portraitBaseY, -0.016);
  upperBody.add(backMesh);

  // Matched 90° DSLR side profile planes (smoothly cross-faded for side/passenger camera angles!)
  const sideGeom = makeCurvedPortraitGeometry(sideW, bustH * 0.97, 0.022);
  disposableGeom.push(sideGeom);

  const sidePosXMesh = new THREE.Mesh(sideGeom, sidePosXMat);
  sidePosXMesh.rotation.y = Math.PI / 2; // faces +X (viewed from car's left side)
  sidePosXMesh.position.set(0.012, portraitBaseY + 0.005, 0);
  sidePosXMesh.visible = false;
  upperBody.add(sidePosXMesh);

  const sideNegXMesh = new THREE.Mesh(sideGeom, sideNegXMat);
  sideNegXMesh.rotation.y = -Math.PI / 2; // faces -X (viewed from car's right side)
  sideNegXMesh.position.set(-0.012, portraitBaseY + 0.005, 0);
  sideNegXMesh.visible = false;
  upperBody.add(sideNegXMesh);

  // Subtle realistic diagonal seatbelt webbing hugging the passenger/driver chest
  const belt = new THREE.Mesh(
    new THREE.BoxGeometry(0.038, 0.24, 0.008),
    new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.72 })
  );
  belt.position.set(0, portraitBaseY + 0.1, 0.056);
  belt.rotation.z = opts.isDriver ? 0.56 : -0.56;
  upperBody.add(belt);

  // Articulated driving arms for the driver (matching exact pale ice-blue cotton polo + watch!)
  const makeDrivingArm = (side: 1 | -1): THREE.Group => {
    const piv = new THREE.Group();
    piv.position.set(side * (bustW * 0.42), 0.34, 0.02);
    if (!opts.isDriver) return piv;

    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.044, 0.18, 8, 12), shirtMat);
    upper.rotation.x = 1.96;
    upper.rotation.z = side * 0.11;
    upper.position.set(-side * 0.01, -0.045, 0.115);
    piv.add(upper);

    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.038, 0.21, 14), skinMat);
    forearm.rotation.x = 1.46;
    forearm.rotation.z = side * 0.11;
    forearm.position.set(-side * 0.028, -0.075, 0.295);
    piv.add(forearm);

    if (side === 1) {
      const watch = new THREE.Mesh(
        new THREE.CylinderGeometry(0.034, 0.034, 0.02, 14),
        new THREE.MeshStandardMaterial({ color: 0x11161d, metalness: 0.65, roughness: 0.28 })
      );
      watch.rotation.x = Math.PI / 2;
      watch.position.set(-0.035, -0.068, 0.36);
      piv.add(watch);
    }

    const hand = new THREE.Mesh(new RoundedBoxGeometry(0.055, 0.062, 0.068, 3, 0.022), skinMat);
    hand.position.set(-side * 0.04, -0.064, 0.415);
    piv.add(hand);
    return piv;
  };

  const leftArm = makeDrivingArm(1);
  const rightArm = makeDrivingArm(-1);
  upperBody.add(leftArm, rightArm);

  // Decode & process crisp outer-flood-filled transparent DSLR portraits asynchronously
  const loadPhoto = (url: string, cb: (img: HTMLImageElement) => void) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => cb(im);
    im.src = url;
  };

  loadPhoto(opts.frontUrl, (im) => {
    const tex = buildHumanPortraitTexture(im, false, 360, 420, false);
    disposableTex.push(tex);
    frontMat.map = tex;
    frontMat.needsUpdate = true;
  });

  loadPhoto(opts.backUrl, (im) => {
    const tex = buildHumanPortraitTexture(im, false, 360, 420, false);
    disposableTex.push(tex);
    backMat.map = tex;
    backMat.needsUpdate = true;
  });

  if (opts.sideUrl) {
    const facesLeft = (opts.sideFaces ?? 'left') === 'left';
    loadPhoto(opts.sideUrl, (im) => {
      // +X facing plane: u=0 sits at car FORWARD (+Z). So if photo already faces left (u=0), don't flip!
      const texPosX = buildHumanPortraitTexture(im, !facesLeft, 340, 400, true);
      // -X facing plane: u=1 sits at car FORWARD (+Z). So if photo faces left (u=0), flip horizontally!
      const texNegX = buildHumanPortraitTexture(im, facesLeft, 340, 400, true);
      disposableTex.push(texPosX, texNegX);
      sidePosXMat.map = texPosX;
      sidePosXMat.needsUpdate = true;
      sideNegXMat.map = texNegX;
      sideNegXMat.needsUpdate = true;
    });
  }

  const tmpLocalCam = new THREE.Vector3();

  const updateViewBlend = (cameraWorldPos: THREE.Vector3, lightTint: THREE.Color) => {
    // Apply smooth outdoor/cabin lighting tint (so humans darken naturally at night & warm up at sunset!)
    frontMat.color.copy(lightTint);
    backMat.color.copy(lightTint);
    sidePosXMat.color.copy(lightTint);
    sideNegXMat.color.copy(lightTint);

    if (!hasSide) {
      frontMesh.visible = true;
      backMesh.visible = true;
      return;
    }

    // Compute camera horizontal angle relative to the seated occupant's upperBody (+Z = front, ±X = sides)
    tmpLocalCam.copy(cameraWorldPos);
    upperBody.worldToLocal(tmpLocalCam);
    const hLen = Math.hypot(tmpLocalCam.x, tmpLocalCam.z);
    if (hLen < 0.001) return;
    const absSide = Math.abs(tmpLocalCam.x) / hLen; // 0 = dead front/back, 1 = dead 90° side profile

    // Smooth crossfade centered right around 56° off-axis (never shows two intersecting heads at once!)
    const sideMix = Math.max(0, Math.min(1, (absSide - 0.62) / 0.24));
    const fbMix = 1 - sideMix;

    const showFront = tmpLocalCam.z >= -0.05 && fbMix > 0.04;
    const showBack = tmpLocalCam.z <= 0.05 && fbMix > 0.04;
    frontMesh.visible = showFront;
    backMesh.visible = showBack;
    frontMat.opacity = fbMix;
    backMat.opacity = fbMix;
    frontMat.depthWrite = fbMix > 0.6;
    backMat.depthWrite = fbMix > 0.6;
    belt.visible = showFront && fbMix > 0.55;

    const showPosSide = tmpLocalCam.x > 0 && sideMix > 0.04;
    const showNegSide = tmpLocalCam.x <= 0 && sideMix > 0.04;
    sidePosXMesh.visible = showPosSide;
    sideNegXMesh.visible = showNegSide;
    sidePosXMat.opacity = sideMix;
    sideNegXMat.opacity = sideMix;
    sidePosXMat.depthWrite = sideMix > 0.6;
    sideNegXMat.depthWrite = sideMix > 0.6;
  };

  const dispose = () => {
    for (const t of disposableTex) t.dispose();
    for (const g of disposableGeom) g.dispose();
    for (const m of disposableMat) m.dispose();
  };

  return { root, upperBody, leftArm, rightArm, updateViewBlend, dispose };
}
