// Genuine CC0 Poly Haven PBR texture maps (diffuse, OpenGL normal, roughness)
import asphaltDiffUrl from '../assets/pbr/asphalt_diff.webp';
import asphaltNorUrl from '../assets/pbr/asphalt_nor.webp';
import asphaltRoughUrl from '../assets/pbr/asphalt_rough.webp';

import grassDiffUrl from '../assets/pbr/grass_diff.webp';
import grassNorUrl from '../assets/pbr/grass_nor.webp';

import gravelDiffUrl from '../assets/pbr/gravel_diff.webp';
import gravelNorUrl from '../assets/pbr/gravel_nor.webp';
import gravelRoughUrl from '../assets/pbr/gravel_rough.webp';

import ghatgroundDiffUrl from '../assets/pbr/ghatground_diff.webp';
import ghatgroundNorUrl from '../assets/pbr/ghatground_nor.webp';

import cliffDiffUrl from '../assets/pbr/cliff_diff.webp';
import cliffNorUrl from '../assets/pbr/cliff_nor.webp';

import concreteDiffUrl from '../assets/pbr/concrete_diff.webp';
import concreteNorUrl from '../assets/pbr/concrete_nor.webp';

// Genuine CC0 Poly Haven 360° Pure Sky equirectangular panoramas
import skySunnyUrl from '../assets/sky/sky_sunny.webp';
import skySunsetUrl from '../assets/sky/sky_sunset.webp';
import skyRainUrl from '../assets/sky/sky_rain.webp';
import skyNightUrl from '../assets/sky/sky_night.webp';

// Real photographic alpha-cutout trees & roadside bush
import treeBanyanUrl from '../assets/trees/tree_banyan.webp';
import treePalmUrl from '../assets/trees/tree_palm.webp';
import treeAshokaUrl from '../assets/trees/tree_ashoka.webp';
import treePineUrl from '../assets/trees/tree_pine.webp';
import treeGulmoharUrl from '../assets/trees/tree_gulmohar.webp';
import bushTropicalUrl from '../assets/trees/bush_tropical.webp';

// Straight-on orthographic studio-photographed Scorpio-N exterior maps
import scorpioRearLowerUrl from '../assets/car/scorpio_rear_lower.webp';
import scorpioLampLUrl from '../assets/car/scorpio_lamp_l.webp';
import scorpioLampRUrl from '../assets/car/scorpio_lamp_r.webp';
import scorpioFrontLowerUrl from '../assets/car/scorpio_front_lower.webp';
import scorpioSideLowerUrl from '../assets/car/scorpio_side_lower.webp';
import scorpioWheelUrl from '../assets/car/scorpio_wheel.webp';

// Real photographic matched front / back / side-profile human occupant portraits
import driverFrontUrl from '../assets/humans/driver_front.jpg';
import driverBackUrl from '../assets/humans/driver_back.jpg';
import driverSideUrl from '../assets/humans/driver_side.jpg';
import passFrontUrl from '../assets/humans/pass_front.jpg';
import passBackUrl from '../assets/humans/pass_back.jpg';
import passSideUrl from '../assets/humans/pass_side.jpg';
import rearPassFrontUrl from '../assets/humans/rear_pass_front.jpg';
import rearPassBackUrl from '../assets/humans/rear_pass_back.jpg';

import { WeatherMode } from './types';

export const PBR_URLS = {
  asphalt: { diff: asphaltDiffUrl, nor: asphaltNorUrl, rough: asphaltRoughUrl },
  grass: { diff: grassDiffUrl, nor: grassNorUrl },
  gravel: { diff: gravelDiffUrl, nor: gravelNorUrl, rough: gravelRoughUrl },
  ghatground: { diff: ghatgroundDiffUrl, nor: ghatgroundNorUrl },
  cliff: { diff: cliffDiffUrl, nor: cliffNorUrl },
  concrete: { diff: concreteDiffUrl, nor: concreteNorUrl },
} as const;

export const SKY_URLS: Record<WeatherMode, string> = {
  sunny: skySunnyUrl,
  sunset: skySunsetUrl,
  rain: skyRainUrl,
  night: skyNightUrl,
};

export interface TreeAssetSpec {
  id: 'banyan' | 'palm' | 'ashoka' | 'pine' | 'gulmohar';
  url: string;
  aspect: number; // width / height measured strictly from trimmed alpha image
  minH: number;
  maxH: number;
  ghatWeight: number;
  plainWeight: number;
}

export const TREE_ASSETS: TreeAssetSpec[] = [
  { id: 'banyan', url: treeBanyanUrl, aspect: 1.156, minH: 10.5, maxH: 15.8, ghatWeight: 0.14, plainWeight: 0.28 },
  { id: 'palm', url: treePalmUrl, aspect: 0.506, minH: 10.0, maxH: 15.5, ghatWeight: 0.08, plainWeight: 0.22 },
  { id: 'ashoka', url: treeAshokaUrl, aspect: 0.271, minH: 9.5, maxH: 14.2, ghatWeight: 0.08, plainWeight: 0.2 },
  { id: 'pine', url: treePineUrl, aspect: 0.51, minH: 11.0, maxH: 17.5, ghatWeight: 0.62, plainWeight: 0.12 },
  { id: 'gulmohar', url: treeGulmoharUrl, aspect: 1.646, minH: 8.8, maxH: 13.0, ghatWeight: 0.08, plainWeight: 0.18 },
];

export const BUSH_ASSET = {
  url: bushTropicalUrl,
  aspect: 1.733,
} as const;

export const CAR_PHOTO_URLS = {
  rearLower: scorpioRearLowerUrl,
  lampL: scorpioLampLUrl,
  lampR: scorpioLampRUrl,
  frontLower: scorpioFrontLowerUrl,
  sideLower: scorpioSideLowerUrl,
  wheel: scorpioWheelUrl,
} as const;

export const HUMAN_PHOTO_URLS = {
  driver: { front: driverFrontUrl, back: driverBackUrl, side: driverSideUrl },
  frontPass: { front: passFrontUrl, back: passBackUrl, side: passSideUrl },
  rearPass: { front: rearPassFrontUrl, back: rearPassBackUrl },
} as const;
