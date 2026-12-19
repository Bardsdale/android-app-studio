import {
  densityFogFactor,
  fog,
  hash,
  mix,
  positionLocal,
  positionWorldDirection,
  screenCoordinate,
  smoothstep,
  uniform,
  vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";

import type { Look, Vec3 } from "./types";

const DEFAULTS = { ground: "#55704f", sun: "#fff1dc", sunElevation: 40, sunAzimuth: 35, haze: 0.35 };
// Haze reaches about 1.6% at the camera's distance to its target and caps at 60%, so the horizon stays readable.
const HAZE_PER_DISTANCE = 0.37;
const HAZE_CAP = 0.6;
const KEY_INTENSITY = 2.6;
const FILL_INTENSITY = 0.45;
const ENVIRONMENT_INTENSITY = 0.55;

/** The look a scene is lit by, held as uniforms so a day can run through it without recompiling a shader. */
export type LiveLook = {
  zenith: THREE.UniformNode<"color", THREE.Color>;
  horizon: THREE.UniformNode<"color", THREE.Color>;
  ground: THREE.UniformNode<"color", THREE.Color>;
  density: THREE.UniformNode<"float", number>;
  sun: THREE.Color;
  sunElevation: number;
  sunAzimuth: number;
  haze: number;
  /** The camera's starting direction and distance from its target: the sun stays put in the world as the camera orbits. */
  facing: number;
  distance: number;
};

export function createLook(look: Look): LiveLook {
  const live: LiveLook = {
    zenith: uniform(new THREE.Color()),
    horizon: uniform(new THREE.Color()),
    ground: uniform(new THREE.Color()),
    density: uniform(0),
    sun: new THREE.Color(),
    sunElevation: DEFAULTS.sunElevation,
    sunAzimuth: DEFAULTS.sunAzimuth,
    haze: DEFAULTS.haze,
    facing: 0,
    distance: 1,
  };
  updateLook(live, { ground: DEFAULTS.ground, sun: DEFAULTS.sun, ...look });
  return live;
}

/** Applies a partial look. Returns true when the sky's light changed and the environment needs baking again. */
export function updateLook(live: LiveLook, patch: Partial<Look>): boolean {
  let relight = false;
  if (patch.zenith != null) relight = setColor(live.zenith.value, patch.zenith) || relight;
  if (patch.horizon != null) relight = setColor(live.horizon.value, patch.horizon) || relight;
  if (patch.ground != null) relight = setColor(live.ground.value, patch.ground) || relight;
  if (patch.sun != null) relight = setColor(live.sun, patch.sun) || relight;
  if (patch.sunElevation != null && patch.sunElevation !== live.sunElevation) {
    live.sunElevation = patch.sunElevation;
    relight = true;
  }
  if (patch.sunAzimuth != null && patch.sunAzimuth !== live.sunAzimuth) {
    live.sunAzimuth = patch.sunAzimuth;
    relight = true;
  }
  if (patch.haze != null) live.haze = patch.haze;
  return relight;
}

function setColor(target: THREE.Color, value: string) {
  const before = target.getHex();
  target.set(value);
  return target.getHex() !== before;
}

/** The sun's direction: `sunAzimuth` degrees around from the starting camera (over the viewer's shoulder), `sunElevation` up. */
export function sunDirection(live: LiveLook, out = new THREE.Vector3()) {
  const azimuth = live.facing + THREE.MathUtils.degToRad(live.sunAzimuth);
  const elevation = THREE.MathUtils.degToRad(live.sunElevation);
  return out.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation));
}

const skyColor = (live: LiveLook, up: THREE.Node<"float">) =>
  vec3(mix(live.ground, mix(live.horizon, live.zenith, smoothstep(0.0, 0.5, up.max(0.0))), smoothstep(-0.03, 0.0, up)));

/**
 * Puts the scene under the look: a sky gradient behind it, haze in the horizon's colour, the key as the sun and the
 * hemisphere as the sky. The environment the sky lights things with is baked separately, per renderer.
 */
export function applyLook(
  live: LiveLook,
  scene: THREE.Scene,
  keyLight: THREE.DirectionalLight,
  fill: THREE.HemisphereLight,
  camera: THREE.PerspectiveCamera,
  target: Vec3,
  transparent: boolean,
) {
  live.facing = Math.atan2(camera.position.x - target[0], camera.position.z - target[2]);
  live.distance = Math.max(1, camera.position.distanceTo(new THREE.Vector3(...target)));
  if (!transparent) {
    scene.background = null;
    // A gradient sky bands in an 8-bit canvas; one step of noise per pixel hides it.
    const dither = hash(screenCoordinate.x.add(screenCoordinate.y.mul(1543.0)))
      .sub(0.5)
      .div(255.0);
    scene.backgroundNode = skyColor(live, positionWorldDirection.y).add(dither);
  }
  scene.fogNode = fog(live.horizon, densityFogFactor(live.density).min(HAZE_CAP));
  scene.environmentIntensity = ENVIRONMENT_INTENSITY;
  keyLight.intensity = KEY_INTENSITY;
  fill.intensity = FILL_INTENSITY;
  relightLook(live, keyLight, fill, target);
}

/** Moves the sun and the fill to the look's current values; cheap enough to run every frame. */
export function relightLook(
  live: LiveLook,
  keyLight: THREE.DirectionalLight,
  fill: THREE.HemisphereLight,
  target: Vec3,
) {
  const { distance } = live;
  live.density.value = (live.haze * HAZE_PER_DISTANCE) / distance;
  const sun = sunDirection(live);
  keyLight.position.set(target[0] + sun.x * distance, target[1] + sun.y * distance, target[2] + sun.z * distance);
  keyLight.target.position.set(...target);
  keyLight.color.copy(live.sun);
  fill.color.copy(live.zenith.value);
  fill.groundColor.copy(live.ground.value);
}

/** Bakes the look's sky (and its sun) into the image-based light that shades, water and metal reflect. */
export function bakeSkyEnvironment(renderer: THREE.WebGPURenderer, live: LiveLook, sun: THREE.Vector3) {
  const dome = new THREE.Scene();
  const domeMaterial = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide });
  domeMaterial.colorNode = skyColor(live, positionLocal.normalize().y);
  const domeGeometry = new THREE.SphereGeometry(100, 32, 16);
  dome.add(new THREE.Mesh(domeGeometry, domeMaterial));
  const sunMaterial = new THREE.MeshBasicNodeMaterial();
  sunMaterial.colorNode = vec3(live.sun.r, live.sun.g, live.sun.b).mul(6.0);
  const sunGeometry = new THREE.SphereGeometry(4, 16, 8);
  const disc = new THREE.Mesh(sunGeometry, sunMaterial);
  disc.position.copy(sun).multiplyScalar(80);
  dome.add(disc);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(dome, 0.02);
  pmrem.dispose();
  domeGeometry.dispose();
  domeMaterial.dispose();
  sunGeometry.dispose();
  sunMaterial.dispose();
  return target;
}
