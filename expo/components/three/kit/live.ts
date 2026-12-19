// The real WebGPU scene. index.native.ts loads it only where the app's native build has react-native-webgpu.
export { Scene3D, type Look, type Scene3DApi, type Scene3DProps, type Scene3DStats, type Vec3 } from "./Scene3D";
export { loadGLB } from "./loadGLB";
export { blockSeams, makeBlades, makeWater, type BladesOptions, type WaterOptions } from "./world";
export type { BlobShadowOptions } from "./types";
