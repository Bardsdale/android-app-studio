// Where the scene never builds: setup doesn't run, so nothing calls these.
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";

import type * as World from "./world";

const notHere = (): never => {
  throw new Error("3D builds only where the scene renders");
};

/** Rejects: models load only where Scene3D renders. */
export function loadGLB(_module: number): Promise<GLTF> {
  return Promise.reject(new Error("3D models load only where the scene renders"));
}
export const makeWater: typeof World.makeWater = notHere;
export const makeBlades: typeof World.makeBlades = notHere;
export const blockSeams: typeof World.blockSeams = notHere;
