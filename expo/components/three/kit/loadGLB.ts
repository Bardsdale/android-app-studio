import type { GLTF } from "three/addons/loaders/GLTFLoader.js";

import { Asset } from "expo-asset";
import { File, Paths } from "expo-file-system";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

type GltfJson = {
  images?: { bufferView?: number; mimeType?: string; uri?: string }[];
  bufferViews?: { byteOffset?: number; byteLength: number }[];
};

// React Native sets both up at launch, and its types leave them out.
const text = globalThis as unknown as {
  TextDecoder: new () => { decode(bytes: Uint8Array): string };
  TextEncoder: new () => { encode(text: string): Uint8Array<ArrayBuffer> };
};
const decoder = new text.TextDecoder();
const encoder = new text.TextEncoder();

/**
 * Loads a bundled .glb (`loadGLB(require("@/assets/3d/chair.glb"))`).
 *
 * React Native can't make a Blob from an ArrayBuffer, so GLTFLoader can't decode textures embedded in a GLB.
 * Each embedded image is written to the cache once and the GLB is re-pointed at that file, which the native
 * image decoder reads directly.
 */
export async function loadGLB(module: number): Promise<GLTF> {
  const asset = Asset.fromModule(module);
  await asset.downloadAsync();
  const uri = asset.localUri ?? asset.uri;
  const bytes = await new File(uri).bytes();
  const glb = await externalizeImages(bytes, asset.hash ?? asset.name);
  return new GLTFLoader().parseAsync(glb.buffer as ArrayBuffer, "");
}

async function externalizeImages(bytes: Uint8Array, key: string): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error("loadGLB: not a binary glTF (.glb) file");
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(decoder.decode(bytes.subarray(20, 20 + jsonLength))) as GltfJson;
  const binStart = 20 + jsonLength;
  if (binStart + 8 > bytes.byteLength || !json.images?.some((image) => image.bufferView != null)) return bytes;
  const binLength = view.getUint32(binStart, true);
  const bin = bytes.subarray(binStart + 8, binStart + 8 + binLength);

  for (const [index, image] of json.images.entries()) {
    if (image.bufferView == null) continue;
    const bv = json.bufferViews![image.bufferView];
    const ext = image.mimeType === "image/jpeg" ? "jpg" : image.mimeType === "image/webp" ? "webp" : "png";
    const file = new File(Paths.cache, `glb-${key}-${index}.${ext}`);
    if (!file.exists) {
      const start = bv.byteOffset ?? 0;
      await file.write(bin.slice(start, start + bv.byteLength));
    }
    image.uri = file.uri;
    delete image.bufferView;
  }

  let jsonBytes = encoder.encode(JSON.stringify(json));
  const padded = (jsonBytes.length + 3) & ~3;
  if (padded !== jsonBytes.length) {
    const p = new Uint8Array(padded).fill(0x20);
    p.set(jsonBytes);
    jsonBytes = p;
  }
  const out = new Uint8Array(12 + 8 + jsonBytes.length + 8 + bin.byteLength);
  const o = new DataView(out.buffer);
  o.setUint32(0, 0x46546c67, true);
  o.setUint32(4, 2, true);
  o.setUint32(8, out.byteLength, true);
  o.setUint32(12, jsonBytes.length, true);
  o.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  const b = 20 + jsonBytes.length;
  o.setUint32(b, bin.byteLength, true);
  o.setUint32(b + 4, 0x004e4942, true);
  out.set(bin, b + 8);
  return out;
}
