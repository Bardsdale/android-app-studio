// Web (the builder's browser preview): no WebGPU. Same exports as index.native.ts, without loading three or the GPU module.
// TypeScript reads this file for every platform, so its types must match index.native.ts.
export { Scene3D, type Look, type Scene3DApi, type Scene3DProps, type Scene3DStats, type Vec3 } from "./Scene3D";
export type { BlobShadowOptions } from "./types";
export type { BladesOptions, WaterOptions } from "./world";
export { blockSeams, loadGLB, makeBlades, makeWater } from "./stubs";
