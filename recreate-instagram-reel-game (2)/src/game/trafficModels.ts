import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { TrafficKind } from './traffic';

export interface TrafficMesh {
  group: THREE.Group;
  brakeMat: THREE.MeshStandardMaterial;
  hazardMat: THREE.MeshStandardMaterial;
  headMat: THREE.MeshStandardMaterial;
}

const glassMat = new THREE.MeshStandardMaterial({ color: 0x17212b, roughness: 0.1, metalness: 0.75 });
const tireMat = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.9 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xb9c0c8, roughness: 0.3, metalness: 0.8 });
const darkMat = new THREE.MeshStandardMaterial({ color: 0x1b1e22, roughness: 0.75 });
const plateMat = new THREE.MeshStandardMaterial({ color: 0xf2f4f6, roughness: 0.6 });

let blobTexture: THREE.CanvasTexture | null = null;
function getBlobTexture(): THREE.CanvasTexture {
  if (blobTexture) return blobTexture;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 64, 6, 32, 64, 58);
  g.addColorStop(0, 'rgba(0,0,0,0.62)');
  g.addColorStop(0.7, 'rgba(0,0,0,0.3)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 128);
  blobTexture = new THREE.CanvasTexture(c);
  return blobTexture;
}

function addWheels(
  group: THREE.Group,
  halfTrack: number,
  radius: number,
  width: number,
  zs: number[]
): void {
  const tireGeom = new THREE.CylinderGeometry(radius, radius, width, 18);
  const rimGeom = new THREE.CylinderGeometry(radius * 0.58, radius * 0.58, width + 0.02, 12);
  for (const z of zs) {
    for (const side of [-1, 1]) {
      const tire = new THREE.Mesh(tireGeom, tireMat);
      tire.rotation.z = Math.PI / 2;
      tire.position.set(side * halfTrack, radius, z);
      group.add(tire);
      const rim = new THREE.Mesh(rimGeom, rimMat);
      rim.rotation.z = Math.PI / 2;
      rim.position.set(side * halfTrack, radius, z);
      group.add(rim);
    }
  }
}

interface CarShape {
  w: number;
  bodyH: number;
  len: number;
  bodyY: number;
  cabW: number;
  cabH: number;
  cabLen: number;
  cabZ: number;
  cabY: number;
  wheelR: number;
  wheelZf: number;
  wheelZr: number;
}

const CAR_SHAPES: Record<Exclude<TrafficKind, 'truck'>, CarShape> = {
  hatch: { w: 1.68, bodyH: 0.62, len: 3.86, bodyY: 0.64, cabW: 1.48, cabH: 0.5, cabLen: 2.15, cabZ: -0.3, cabY: 1.17, wheelR: 0.3, wheelZf: 1.22, wheelZr: -1.2 },
  sedan: { w: 1.74, bodyH: 0.56, len: 4.5, bodyY: 0.62, cabW: 1.5, cabH: 0.46, cabLen: 2.2, cabZ: -0.15, cabY: 1.1, wheelR: 0.31, wheelZf: 1.42, wheelZr: -1.38 },
  suv: { w: 1.86, bodyH: 0.8, len: 4.5, bodyY: 0.8, cabW: 1.66, cabH: 0.56, cabLen: 2.75, cabZ: -0.45, cabY: 1.46, wheelR: 0.37, wheelZf: 1.4, wheelZr: -1.4 },
};

/** Simple but recognisable road vehicles. All face +Z. */
export function buildTrafficMesh(kind: TrafficKind, color: number): TrafficMesh {
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';

  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.34, metalness: 0.45 });
  const brakeMat = new THREE.MeshStandardMaterial({
    color: 0xc81818,
    emissive: 0xff1a1a,
    emissiveIntensity: 0.9,
    roughness: 0.3,
  });
  const hazardMat = new THREE.MeshStandardMaterial({
    color: 0xe08a10,
    emissive: 0xff9500,
    emissiveIntensity: 0.1,
    roughness: 0.3,
  });
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff4d6,
    emissiveIntensity: 1.6,
    roughness: 0.2,
  });

  let halfLen: number;
  let halfW: number;
  let lampY: number;

  if (kind === 'truck') {
    halfLen = 3.8;
    halfW = 1.2;
    lampY = 1.05;

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.32, 7.4), darkMat);
    chassis.position.set(0, 0.78, 0);
    group.add(chassis);

    const cab = new THREE.Mesh(new RoundedBoxGeometry(2.36, 1.95, 1.95, 3, 0.16), paint);
    cab.position.set(0, 1.92, 2.78);
    cab.castShadow = true;
    group.add(cab);

    const screen = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.78, 0.06), glassMat);
    screen.position.set(0, 2.3, 3.75);
    group.add(screen);
    for (const side of [-1, 1]) {
      const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 0.9), glassMat);
      sideWin.position.set(side * 1.17, 2.32, 3.0);
      group.add(sideWin);
    }

    const cargoMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color).multiplyScalar(0.55).lerp(new THREE.Color(0x6b5a3c), 0.5),
      roughness: 0.85,
    });
    const cargo = new THREE.Mesh(new RoundedBoxGeometry(2.42, 2.3, 5.4, 2, 0.08), cargoMat);
    cargo.position.set(0, 2.1, -1.02);
    cargo.castShadow = true;
    group.add(cargo);

    const bumperF = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.3, 0.14), darkMat);
    bumperF.position.set(0, 0.72, 3.74);
    group.add(bumperF);
    const underrun = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.16, 0.1), darkMat);
    underrun.position.set(0, 0.68, -3.74);
    group.add(underrun);

    addWheels(group, 1.02, 0.5, 0.34, [2.6, -1.7, -2.85]);
  } else {
    const sh = CAR_SHAPES[kind];
    halfLen = sh.len / 2;
    halfW = sh.w / 2;
    lampY = sh.bodyY + sh.bodyH * 0.2;

    const body = new THREE.Mesh(new RoundedBoxGeometry(sh.w, sh.bodyH, sh.len, 3, 0.14), paint);
    body.position.set(0, sh.bodyY, 0);
    body.castShadow = true;
    group.add(body);

    const cabin = new THREE.Mesh(
      new RoundedBoxGeometry(sh.cabW, sh.cabH, sh.cabLen, 3, 0.12),
      glassMat
    );
    cabin.position.set(0, sh.cabY, sh.cabZ);
    cabin.castShadow = true;
    group.add(cabin);

    const roof = new THREE.Mesh(
      new RoundedBoxGeometry(sh.cabW - 0.02, 0.08, sh.cabLen - 0.34, 2, 0.03),
      paint
    );
    roof.position.set(0, sh.cabY + sh.cabH / 2, sh.cabZ);
    group.add(roof);

    // Body-coloured pillars so the glasshouse reads as windows
    for (const pz of [sh.cabLen * 0.02, -sh.cabLen * 0.36]) {
      const pillar = new THREE.Mesh(
        new THREE.BoxGeometry(sh.cabW + 0.02, sh.cabH * 0.92, 0.11),
        paint
      );
      pillar.position.set(0, sh.cabY, sh.cabZ + pz);
      group.add(pillar);
    }

    for (const end of [1, -1]) {
      const bumper = new THREE.Mesh(new THREE.BoxGeometry(sh.w - 0.06, 0.2, 0.12), darkMat);
      bumper.position.set(0, sh.bodyY - sh.bodyH * 0.3, end * (halfLen - 0.02));
      group.add(bumper);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.11, 0.03), plateMat);
      plate.position.set(0, sh.bodyY - sh.bodyH * 0.05, end * (halfLen + 0.005));
      group.add(plate);
    }

    addWheels(group, sh.w / 2 - 0.1, sh.wheelR, 0.22, [sh.wheelZf, sh.wheelZr]);
  }

  // Lamps at all four corners
  for (const side of [-1, 1]) {
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.13, 0.06), headMat);
    head.position.set(side * (halfW - 0.26), lampY, halfLen);
    group.add(head);

    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.14, 0.06), brakeMat);
    tail.position.set(side * (halfW - 0.26), lampY, -halfLen);
    group.add(tail);

    for (const end of [1, -1]) {
      const blinker = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.07), hazardMat);
      blinker.position.set(side * (halfW - 0.05), lampY, end * (halfLen - 0.01));
      group.add(blinker);
    }
  }

  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(halfW * 2.7, halfLen * 2.3),
    new THREE.MeshBasicMaterial({ map: getBlobTexture(), transparent: true, depthWrite: false })
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.035;
  group.add(blob);

  return { group, brakeMat, hazardMat, headMat };
}
