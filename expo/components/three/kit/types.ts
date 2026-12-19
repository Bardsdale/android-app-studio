import type { ReactNode } from "react";
import type { ImageSourcePropType, StyleProp, ViewStyle } from "react-native";
import type * as THREE from "three/webgpu";

export type Vec3 = [x: number, y: number, z: number];

/**
 * The world a scene sits in, from its poster: one sky that draws the background, lights shade, water and metal, and
 * fills the air between near and far. Colours are hex strings.
 */
export type Look = {
  /** The sky straight up. */
  zenith: string;
  /** The sky at the horizon, and the haze: far things dissolve into it. */
  horizon: string;
  /** What lies below the horizon (sea, grass, floor): the light bouncing up and what reflections show beneath. */
  ground?: string;
  /** The sun or lamp: warm by day ("#ffebd0"), orange when low ("#ffb46e"), pale blue for the moon. */
  sun?: string;
  /** Degrees above the horizon (default 40). */
  sunElevation?: number;
  /** Degrees around from the camera (default 35): the light comes over the viewer's shoulder, so lit sides face you. */
  sunAzimuth?: number;
  /** Air between near and far: 0 none, 1 thick (default 0.35). */
  haze?: number;
};

export type BlobShadowOptions = {
  /** Shadow radius on the ground when the object touches it. */
  radius: number;
  /** Darkness at contact, 0..1. */
  opacity?: number;
  /** y of the surface the shadow lies on, in the target's parent space. */
  groundY?: number;
  /** Height above the ground at which the shadow has faded out. */
  fadeHeight?: number;
  /** Shifts the shadow away from the key light, per unit of height. */
  lightOffset?: [x: number, z: number];
  /** Track the target in its parent's space (set automatically when the target has a parent). */
  local?: boolean;
};

export type Scene3DApi = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Replaced after a GPU device loss; read it from the api each time, never keep it. */
  renderer: THREE.WebGPURenderer;
  /** The key light: the sun under a `look` (placed for you), a white studio key otherwise. */
  keyLight: THREE.DirectionalLight;
  /** The fill: a hemisphere light, the sky from above and the ground from below under a `look`. */
  fill: THREE.HemisphereLight;
  /** Changes the look over time (a day, a mood): sky, haze and sun follow at once, reflected light within 0.25 s. */
  setLook: (look: Partial<Look>) => void;
  /** Canvas size in points. */
  size: { width: number; height: number };
  /** Gives an object a ground shadow: a soft blob by default, a real shadow map only when the shell allows it. */
  shadow: (target: THREE.Object3D, options: BlobShadowOptions) => void;
  /** Call once the real content shows (models loaded): the time to it is reported in the stats. */
  markReady: () => void;
};

export type Scene3DStats = {
  frames: number;
  fps: number;
  p50: number;
  p95: number;
  max: number;
  over20: number;
  firstFrameMs: number | null;
  readyMs: number | null;
  recoveries: number;
  pausedFrames: number;
  backgroundTicks: number;
  shadowMaps: boolean;
  /** Rebuilt without shadow maps at pixel ratio 1 after repeated device loss. */
  safeMode: boolean;
  pixelRatio: number;
  canvas: [number, number];
  /** ms from mount to the end of each startup step. */
  timings: Record<string, number>;
};

export type Scene3DProps = {
  /** Builds the scene once. May be async (load models here); may return a cleanup function. */
  setup: (api: Scene3DApi) => void | (() => void) | Promise<void | (() => void)>;
  /** Runs every frame before drawing. `dt` is clamped, in seconds. Keep per-frame state in refs, never React state. */
  frame?: (api: Scene3DApi, dt: number, elapsed: number) => void;
  camera?: { fov?: number; near?: number; far?: number; position?: Vec3; target?: Vec3 };
  /** Outdoors, or any scene with a world around it: a sky, a sun and haze from these colours. Replaces `environment`. */
  look?: Look;
  /** Without a `look`: "studio" (default) lights a product in a white room; "none" leaves the lighting to you. */
  environment?: "studio" | "none";
  /** A color, or "transparent" to show the React Native views behind the canvas. Under a `look` the sky is drawn instead, unless "transparent". */
  background?: string;
  /** "blob" (default) is always safe. "map" asks for real shadow maps and gets them only when the shell allows. */
  shadows?: "blob" | "map" | "none";
  maxPixelRatio?: number;
  /** What the scene shows, for VoiceOver and the fallback, e.g. "Marble maze". */
  label?: string;
  /** A still shipped with the app, shown where 3D can't run (the builder's browser preview, a build without WebGPU) or fails. */
  poster?: ImageSourcePropType;
  onStats?: (stats: Scene3DStats) => void;
  onFail?: (error: unknown) => void;
  /** Guardrail events: device-lost, safe-mode, recovered, paused, resumed. */
  onEvent?: (what: string, detail?: unknown) => void;
  style?: StyleProp<ViewStyle>;
  /** Overlays (HUD, buttons) drawn above the canvas. */
  children?: ReactNode;
};
