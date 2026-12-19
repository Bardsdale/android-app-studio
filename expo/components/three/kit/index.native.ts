// iOS and Android. Web (the builder's browser preview) resolves index.ts, which never loads react-native-webgpu.
import { TurboModuleRegistry } from "react-native";

import type * as Live from "./live";

import * as Unavailable from "./Unavailable";

export type { BlobShadowOptions, Look, Scene3DApi, Scene3DProps, Scene3DStats, Vec3 } from "./types";
export type { BladesOptions, WaterOptions } from "./world";

// `require` is untyped, so this assignment is what checks the stand-in's exports against the live kit's.
const standIn: typeof Live = Unavailable;

// react-native-webgpu throws when imported into an app whose native build lacks it, and Expo Router loads every
// route at launch, so one 3D screen would stop the whole app. Its native module decides which kit loads.
// oxlint-disable-next-line typescript/no-require-imports -- a static import would load react-native-webgpu everywhere.
const kit: typeof Live = TurboModuleRegistry.get("WebGPUModule") ? require("./live") : standIn;

export const Scene3D = kit.Scene3D;
export const loadGLB = kit.loadGLB;
export const makeWater = kit.makeWater;
export const makeBlades = kit.makeBlades;
export const blockSeams = kit.blockSeams;
