// The phone type check has no DOM library, so the WebGPU types come from this package.
/// <reference types="@webgpu/types" />
import "react-native-webgpu";

// The features three.js asks for when it creates its own device; without "core-features-and-limits" three
// falls back to compatibility mode and drops MSAA.
const WANTED_FEATURES = [
  "core-features-and-limits",
  "depth-clip-control",
  "depth32float-stencil8",
  "texture-compression-bc",
  "texture-compression-etc2",
  "texture-compression-astc",
  "indirect-first-instance",
  "shader-f16",
  "rg11b10ufloat-renderable",
  "bgra8unorm-storage",
  "float32-filterable",
  "float32-blendable",
  "clip-distances",
  "dual-source-blending",
  "texture-formats-tier1",
] as const;

type LossListener = (info: GPUDeviceLostInfo) => void;

let pending: Promise<GPUDevice> | null = null;
let current: GPUDevice | null = null;
const lossListeners = new Set<LossListener>();
export const gpuStats = { devicesCreated: 0, losses: 0, uncapturedErrors: 0 };

/**
 * The app's one GPUDevice, created on the JS thread and shared by every Scene3D. A second device, or one
 * driven from a worklet thread, is what crashes react-native-webgpu (issue #455); nothing else creates one.
 */
export function getDevice(): Promise<GPUDevice> {
  if (pending) return pending;
  pending = (async () => {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error("No GPU adapter");
    const requiredFeatures = WANTED_FEATURES.filter((f) => adapter.features.has(f)) as GPUFeatureName[];
    const device = await adapter.requestDevice({ requiredFeatures });
    gpuStats.devicesCreated += 1;
    current = device;
    device.addEventListener?.("uncapturederror", () => {
      gpuStats.uncapturedErrors += 1;
    });
    void device.lost.then((info) => {
      if (current === device) {
        current = null;
        pending = null;
      }
      gpuStats.losses += 1;
      for (const listener of lossListeners) listener(info);
    });
    return device;
  })();
  pending.catch(() => {
    pending = null;
  });
  return pending;
}

export function onDeviceLost(listener: LossListener): () => void {
  lossListeners.add(listener);
  return () => lossListeners.delete(listener);
}

/** Destroys the shared device the way a GPU reset would. For tests of the recovery path only. */
export function loseDeviceForTest() {
  current?.destroy();
}
