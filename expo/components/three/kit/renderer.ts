import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import * as THREE from "three/webgpu";

import { scene3dFlags } from "./config";

export type ShadowMode = "blob" | "map" | "none";

/** A WebGPURenderer on the shared device, with the shell's shadow policy locked in. */
export function makeRenderer(context: GPUCanvasContext, device: GPUDevice, shadows: ShadowMode, transparent: boolean) {
  const renderer = new THREE.WebGPURenderer({
    canvas: context.canvas as unknown as HTMLCanvasElement,
    context,
    device,
    antialias: true,
    alpha: transparent,
  });
  renderer.toneMapping = THREE.NeutralToneMapping;
  const mapsAllowed = scene3dFlags.shadowMaps && shadows === "map";
  // App code setting shadowMap.enabled = true is ignored unless the shell allows shadow maps.
  const shadowMap = renderer.shadowMap as { enabled: boolean; type: THREE.ShadowMapType };
  let enabled = mapsAllowed;
  Object.defineProperty(shadowMap, "enabled", {
    get: () => enabled,
    set: (value: boolean) => {
      enabled = mapsAllowed && value;
    },
  });
  if (mapsAllowed) shadowMap.type = THREE.PCFShadowMap;
  if (transparent) renderer.setClearColor(0x000000, 0);
  return renderer;
}

/** Studio image-based lighting built in code: no HDR download, nothing to fail at runtime. */
export function applyStudioEnvironment(renderer: THREE.WebGPURenderer, scene: THREE.Scene) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = target.texture;
  pmrem.dispose();
  return target;
}

/**
 * Stops and frees a renderer. dispose() is what stops three's internal frame loop; the listener sweep works
 * around three keeping disposed renderers alive (react-native-webgpu issue #445).
 */
export function disposeRenderer(renderer: THREE.WebGPURenderer) {
  // A renderer on a lost device, or one that never started, can fail while freeing; it is going away either way.
  const ignore = () => {};
  try {
    renderer.setAnimationLoop(null).catch(ignore);
    renderer.dispose().catch(ignore);
  } catch {}
  const quad = new (THREE as unknown as { QuadMesh: new () => { geometry: THREE.BufferGeometry } }).QuadMesh();
  const targets: unknown[] = [quad.geometry, quad.geometry.index, ...Object.values(quad.geometry.attributes)];
  for (const target of targets) {
    const t = target as { _listeners?: unknown } | null;
    if (t && t._listeners) t._listeners = {};
  }
}
