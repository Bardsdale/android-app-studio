import * as THREE from "three/webgpu";

import type { BlobShadowOptions } from "./types";

export type { BlobShadowOptions };

let sharedTexture: THREE.DataTexture | null = null;

/** A soft radial falloff, made once in code (no canvas on native to draw a gradient with). */
function blobTexture() {
  if (sharedTexture) return sharedTexture;
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const r = Math.min(1, Math.sqrt(dx * dx + dy * dy) * 2);
      const a = Math.pow(1 - r * r * (3 - 2 * r), 1.4);
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
      data[i + 3] = Math.round(a * 255);
    }
  }
  sharedTexture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  sharedTexture.needsUpdate = true;
  return sharedTexture;
}

export type BlobShadow = { mesh: THREE.Mesh; update: () => void; dispose: () => void };

/**
 * A contact shadow under one object: a soft dark disc that follows it on the ground, shrinks and fades
 * as it lifts. Costs one transparent quad and never touches the shadow-map path.
 */
export function makeBlobShadow(target: THREE.Object3D, options: BlobShadowOptions): BlobShadow {
  const { radius, opacity = 0.55, groundY = 0, fadeHeight = radius * 6, lightOffset = [0, 0], local = false } = options;
  const material = new THREE.MeshBasicMaterial({
    map: blobTexture(),
    transparent: true,
    depthWrite: false,
    opacity,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 1;
  const world = new THREE.Vector3();
  const update = () => {
    if (local) world.copy(target.position);
    else target.getWorldPosition(world);
    const h = Math.max(0, world.y - groundY);
    const lift = Math.min(1, h / fadeHeight);
    const s = radius * (1 + lift * 0.8);
    mesh.position.set(world.x + lightOffset[0] * h, groundY + 0.002, world.z + lightOffset[1] * h);
    mesh.scale.set(s, s, 1);
    material.opacity = opacity * (1 - lift) * (1 - lift);
    mesh.visible = target.visible && material.opacity > 0.01;
  };
  update();
  return {
    mesh,
    update,
    dispose: () => {
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
