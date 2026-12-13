import { CAR_HALF_L, CAR_HALF_W, VehiclePhysics } from './physics';
import {
  HARD_STRIP_M,
  laneCenter,
  laneCountAt,
  LANE_W,
  MEDIAN_HALF_W,
  medianWeightAt,
  roadHalfWidth,
} from './road';
import { TrafficDensity } from './types';

export type TrafficKind = 'hatch' | 'sedan' | 'suv' | 'truck';

export interface TrafficVehicle {
  id: number;
  kind: TrafficKind;
  color: number;
  active: boolean;
  dir: 1 | -1; // +1 travels same direction as player, -1 is oncoming
  laneIdxFromMedian: number; // 0 = innermost next to divider, 1..3 = progressively slower outer lanes
  z: number;
  lateral: number;
  speed: number;
  cruise: number;
  braking: boolean;
  crashedTimer: number;
  halfLen: number;
  halfW: number;
  mass: number;
}

const KIND_SPECS: Record<TrafficKind, { halfLen: number; halfW: number; mass: number }> = {
  hatch: { halfLen: 1.93, halfW: 0.84, mass: 1100 },
  sedan: { halfLen: 2.25, halfW: 0.87, mass: 1350 },
  suv: { halfLen: 2.25, halfW: 0.93, mass: 1850 },
  truck: { halfLen: 3.8, halfW: 1.2, mass: 9000 },
};

const POOL: { kind: TrafficKind; color: number }[] = [
  { kind: 'hatch', color: 0xe2e6eb },
  { kind: 'sedan', color: 0x9aa3ad },
  { kind: 'truck', color: 0xc2571a },
  { kind: 'suv', color: 0x1e232a },
  { kind: 'hatch', color: 0x2659a3 },
  { kind: 'sedan', color: 0xf4f4f1 },
  { kind: 'truck', color: 0x235f84 },
  { kind: 'hatch', color: 0x8d1f24 },
  { kind: 'suv', color: 0x5c646c },
  { kind: 'sedan', color: 0x223d34 },
  { kind: 'hatch', color: 0xd99b26 },
  { kind: 'truck', color: 0x3b6e3c },
  { kind: 'suv', color: 0xd5dbe2 },
];

const FOLLOW_GAP = 8;

export class TrafficManager {
  public vehicles: TrafficVehicle[];
  private density: TrafficDensity = 'light';
  private spawnTimer = 1.6;

  constructor() {
    this.vehicles = POOL.map((p, i) => ({
      id: i,
      kind: p.kind,
      color: p.color,
      active: false,
      dir: 1,
      laneIdxFromMedian: 0,
      z: 0,
      lateral: 0,
      speed: 0,
      cruise: 0,
      braking: false,
      crashedTimer: 0,
      ...KIND_SPECS[p.kind],
    }));
  }

  public setDensity(density: TrafficDensity): void {
    this.density = density;
    if (density === 'off') this.reset();
  }

  public reset(): void {
    for (const v of this.vehicles) {
      v.active = false;
      v.crashedTimer = 0;
    }
    this.spawnTimer = 1.4;
  }

  private targetLateralFor(v: TrafficVehicle, laneSign: number): number {
    const sideSign = v.dir === 1 ? laneSign : -laneSign;
    const med = medianWeightAt(v.z) * MEDIAN_HALF_W;
    const minLat = med + LANE_W * 0.5;
    const maxLat = Math.max(minLat, roadHalfWidth(v.z) - HARD_STRIP_M - LANE_W * 0.5);
    const wanted = med + (v.laneIdxFromMedian + 0.5) * LANE_W;
    return sideSign * Math.max(minLat, Math.min(maxLat, wanted));
  }

  private trySpawn(playerZ: number, playerForwardSpeed: number, laneSign: number): void {
    const v = this.vehicles.find((c) => !c.active);
    if (!v) return;

    const active = this.vehicles.filter((c) => c.active);
    const sameWay = active.filter((c) => c.dir === 1).length;
    const oncoming = active.length - sameWay;

    const cruiseSameWay = v.kind === 'truck' ? 10 + Math.random() * 3.5 : 12 + Math.random() * 6.5;
    const canSameWay = playerForwardSpeed > 6 || sameWay < 2;
    const dir: 1 | -1 = canSameWay && sameWay <= oncoming && Math.random() < 0.58 ? 1 : -1;

    const z = playerZ + Math.max(310, playerForwardSpeed * 6.2) + Math.random() * 140;
    const lanes = laneCountAt(z);
    const perSide = lanes / 2;
    // Heavy trucks prefer slower outer lanes when multiple lanes are available
    const laneIdxFromMedian =
      v.kind === 'truck' && perSide > 1
        ? perSide - 1
        : Math.min(perSide - 1, Math.floor(Math.random() * perSide));

    const sideSign = dir === 1 ? laneSign : -laneSign;
    const laneFromLeft = sideSign < 0 ? perSide - 1 - laneIdxFromMedian : perSide + laneIdxFromMedian;
    const lateral = laneCenter(laneFromLeft, lanes, z);

    for (const o of active) {
      if (o.dir === dir && Math.abs(o.z - z) < 42 && Math.abs(o.lateral - lateral) < 3.1) return;
    }

    v.active = true;
    v.dir = dir;
    v.laneIdxFromMedian = laneIdxFromMedian;
    v.z = z;
    v.lateral = lateral;
    // Faster traffic on inner expressway lanes!
    const laneSpeedBonus = (perSide - 1 - laneIdxFromMedian) * 2.1;
    v.cruise =
      dir === 1
        ? cruiseSameWay + laneSpeedBonus
        : (v.kind === 'truck' ? 12 + Math.random() * 4 : 15 + Math.random() * 8) + laneSpeedBonus;
    v.speed = v.cruise;
    v.braking = false;
    v.crashedTimer = 0;
  }

  public update(dt: number, physics: VehiclePhysics): void {
    const s = physics.state;
    const laneSign = physics.trafficSide === 'left' ? -1 : 1;
    const relHeading = s.heading - s.roadAngle;
    const cosRel = Math.cos(relHeading);
    const playerForward = s.speedMs * cosRel;

    let activeCount = 0;
    for (const v of this.vehicles) {
      if (!v.active) continue;
      const rel = v.z - s.z;
      if ((v.dir === -1 && rel < -80) || (v.dir === 1 && (rel < -110 || rel > 540)) || rel > 620) {
        v.active = false;
        continue;
      }
      activeCount++;
    }

    const lanes = laneCountAt(s.z + 200);
    const widthFactor = lanes >= 6 ? 1.35 : 1.0;
    const maxActive =
      this.density === 'off'
        ? 0
        : Math.min(this.vehicles.length, Math.round((this.density === 'light' ? 5 : 10) * widthFactor));

    this.spawnTimer -= dt;
    if (activeCount < maxActive && this.spawnTimer <= 0) {
      this.trySpawn(s.z, playerForward, laneSign);
      this.spawnTimer =
        this.density === 'heavy' ? 0.65 + Math.random() * 1.4 : 1.8 + Math.random() * 3.0;
    }

    for (const v of this.vehicles) {
      if (!v.active) continue;

      // Smoothly glide laterally with road-width tapers so AI never clips shoulders or divider
      const wantedLat = this.targetLateralFor(v, laneSign);
      v.lateral += (wantedLat - v.lateral) * Math.min(1, dt * 2.8);

      let target = v.cruise;
      if (v.crashedTimer > 0) {
        target = 0;
        if (v.speed < 0.2) v.crashedTimer -= dt;
      } else {
        let bestGap = 90;
        let leadSpeed = 0;
        let found = false;

        for (const o of this.vehicles) {
          if (o === v || !o.active || o.dir !== v.dir) continue;
          if (Math.abs(o.lateral - v.lateral) > o.halfW + v.halfW + 0.4) continue;
          const gap = v.dir * (o.z - v.z) - (o.halfLen + v.halfLen);
          if (gap > -1 && gap < bestGap) {
            bestGap = gap;
            leadSpeed = o.speed;
            found = true;
          }
        }

        if (Math.abs(s.lateral - v.lateral) < CAR_HALF_W + v.halfW + 0.32) {
          const gap = v.dir * (s.z - v.z) - (CAR_HALF_L + v.halfLen);
          if (gap > -1 && gap < bestGap) {
            bestGap = gap;
            leadSpeed = Math.max(0, v.dir * playerForward);
            found = true;
          }
        }

        if (found) {
          const room = bestGap - FOLLOW_GAP;
          const follow =
            room > 0 ? leadSpeed + Math.sqrt(2 * 2.5 * room) : Math.max(0, leadSpeed - 1.5);
          target = Math.min(target, follow);
        }
      }

      const diff = target - v.speed;
      v.speed += diff > 0 ? Math.min(diff, 1.4 * dt) : Math.max(diff, -7.2 * dt);
      v.braking = diff < -0.5 || v.crashedTimer > 0;
      v.z += v.dir * v.speed * dt;

      // Player collision resolution
      const dz = s.z - v.z;
      const dlat = s.lateral - v.lateral;
      const overZ = CAR_HALF_L + v.halfLen - Math.abs(dz);
      const overLat = CAR_HALF_W + v.halfW - Math.abs(dlat);
      if (overZ <= 0 || overLat <= 0) continue;

      const vehicleVel = v.dir * v.speed;

      if (overLat < 0.45 && overLat < overZ) {
        const push = overLat * Math.sign(dlat || 1);
        s.x += push / Math.cos(s.roadAngle);
        s.speedMs *= 0.985;
        const rel = Math.abs(playerForward - vehicleVel);
        if (rel > 2) physics.registerCollision(Math.min(4, 1 + rel * 0.15), 'vehicle');
        continue;
      }

      const ahead = v.z > s.z ? 1 : -1;
      const closing = (playerForward - vehicleVel) * ahead;

      s.z -= ahead * overZ;
      s.x -= ahead * overZ * Math.tan(s.roadAngle);

      const toCarSpeed = (along: number) => (Math.abs(cosRel) > 0.2 ? along / cosRel : along);

      if (closing > 0.4) {
        const mP = physics.car.massKg;
        const common = (mP * playerForward + v.mass * vehicleVel) / (mP + v.mass);
        const playerAfter = common - 0.12 * (playerForward - common);
        s.speedMs = toCarSpeed(playerAfter);
        v.speed = Math.max(0, v.dir * common);
        if (closing > 1.5) {
          v.crashedTimer = 6;
          physics.registerCollision(
            Math.max(Math.abs(playerForward - playerAfter), closing * 0.5),
            'vehicle'
          );
        }
      } else if (ahead > 0 && playerForward > vehicleVel) {
        s.speedMs = toCarSpeed(vehicleVel);
      } else if (ahead < 0 && playerForward < vehicleVel) {
        s.speedMs = toCarSpeed(vehicleVel);
      }
    }
  }
}
