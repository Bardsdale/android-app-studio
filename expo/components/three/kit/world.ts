import {
  abs,
  cameraPosition,
  color,
  cos,
  float,
  fract,
  fwidth,
  instanceIndex,
  min,
  mix,
  normalLocal,
  positionGeometry,
  positionLocal,
  positionView,
  positionWorld,
  reflector,
  sin,
  smoothstep,
  step,
  time,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";

export type WaterOptions = {
  /** Height of the surface. */
  level?: number;
  /** Width and depth of the plane; make it run out of frame. */
  size?: number;
  /** The water near the subject (turquoise over sand) and out in the open. A `THREE.Color` can change later (a day). */
  shallow?: string | THREE.Color;
  deep?: string | THREE.Color;
  /** Where the shallows are: their centre on the ground and the distances over which they deepen. */
  shore?: { center?: [x: number, z: number]; from: number; to: number };
  /** Wavelength of the main ripple in scene units (default 1.4): ripples sized to the subject, not to an ocean. */
  ripple?: number;
  /** Reflection resolution relative to the screen (default 0.5). */
  reflection?: number;
};

/**
 * Water that mirrors the scene, its sky and its sun, broken up by small ripples, over a body colour that deepens away
 * from the shore. The reflection renders the scene a second time at `reflection` resolution: one water surface per
 * scene. Add the returned mesh to the scene.
 */
export function makeWater(scene: THREE.Scene, options: WaterOptions = {}) {
  const { level = 0, size = 400, shallow = "#3cc8c0", deep = "#1d6f86", ripple = 1.4, reflection = 0.5 } = options;
  const mirror = reflector({ resolutionScale: reflection });
  mirror.target.rotateX(-Math.PI / 2);
  mirror.target.position.y = level;
  scene.add(mirror.target);

  // Four crossing ripples as analytic slopes; they flatten with distance so the far water doesn't shimmer.
  const p = positionWorld.xz;
  const k = (Math.PI * 2) / ripple;
  const slope = (dx: number, dz: number, scale: number, speed: number) => {
    const phase = p.x
      .mul(dx * k * scale)
      .add(p.y.mul(dz * k * scale))
      .add(time.mul(speed));
    const a = 0.054;
    return vec3(cos(phase).mul(a * dx), float(0), cos(phase).mul(a * dz));
  };
  const g = slope(0.8, 0.6, 1, 2.2)
    .add(slope(-0.5, 0.86, 1.55, 3.1))
    .add(slope(0.2, -0.98, 0.58, 1.5))
    .add(slope(-0.93, -0.36, 2.45, 4));
  const near = smoothstep(ripple * 64, ripple * 14, positionView.z.negate());
  const normal = vec3(g.x.mul(near).negate(), float(1), g.z.mul(near).negate()).normalize();
  mirror.uvNode = mirror.uvNode!.add(vec2(normal.x, normal.z).mul(0.05));

  const facing = normal.dot(cameraPosition.sub(positionWorld).normalize()).clamp(0.0, 1.0);
  const fresnel = mix(float(0.22), float(1.0), facing.oneMinus().pow(4.0));
  const center = options.shore?.center ?? [0, 0];
  const fromShore = positionWorld.xz.sub(vec2(center[0], center[1])).length();
  const tone = (c: string | THREE.Color) => (typeof c === "string" ? color(c) : uniform(c));
  const body = options.shore
    ? mix(tone(shallow), tone(deep), smoothstep(options.shore.from, options.shore.to, fromShore))
    : tone(deep);
  const material = new THREE.MeshBasicNodeMaterial();
  material.colorNode = mix(body, mirror.rgb, fresnel);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = level;
  return mesh;
}

export type BladesOptions = {
  /** Most blades this mesh can hold. */
  count: number;
  /** Blade height and base width in scene units (defaults 0.34 and 0.04). */
  height?: number;
  width?: number;
  /** Colour at the root and at the tip: darker at the root reads as depth. */
  root?: string;
  tip?: string;
  /** How far a tip travels in the wind, in scene units (default 0.07). */
  sway?: number;
};

/**
 * Many thin blades (grass, reeds, fur, bristles) in one draw call, each swaying in the wind on its own phase. Place
 * them with `place`, then `done(n)` with how many were placed; call it again whenever the surface changes.
 */
export function makeBlades(options: BladesOptions) {
  const { count, height = 0.34, width = 0.04, root = "#3f7f2c", tip = "#a4d45e", sway = 0.07 } = options;
  const geometry = new THREE.ConeGeometry(width, height, 3);
  geometry.translate(0, height / 2, 0);
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0 });
  const up = positionGeometry.y.div(height);
  material.colorNode = mix(color(root), color(tip), up);
  const bend = sin(time.mul(1.6).add(instanceIndex.toFloat().mul(0.37)))
    .mul(sway)
    .mul(up.mul(up));
  material.positionNode = positionLocal.add(vec3(bend, float(0), bend.mul(0.6)));
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false;
  mesh.count = 0;

  const matrix = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  return {
    mesh,
    /** One blade at (x, y, z), turned `yaw` radians, `scale` times as tall, leaning `lean` radians. */
    place(i: number, x: number, y: number, z: number, yaw = 0, heightScale = 1, lean = 0) {
      if (i >= count) return;
      rotation.setFromEuler(euler.set(lean * Math.cos(yaw), yaw, lean * Math.sin(yaw)));
      mesh.setMatrixAt(i, matrix.compose(position.set(x, y, z), rotation, scale.set(1, heightScale, 1)));
    },
    done(placed: number) {
      mesh.count = Math.min(placed, count);
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

/**
 * A colour node that draws a one-pixel seam at each face edge of unit-grid geometry (voxels, tiles, bricks), so merged
 * blocks read as blocks at any zoom; seams fade once a block is under about 8 pixels. Set it as a material's
 * `colorNode`; vertex colours still apply on top.
 */
export function blockSeams({ strength = 0.26, unit = 1 } = {}) {
  const f = fract(positionLocal.div(unit));
  const edge = min(f, f.oneMinus());
  const n = abs(normalLocal);
  const along = (e: THREE.Node<"float">, axis: THREE.Node<"float">) => mix(e, float(1), step(0.5, axis));
  const d = min(along(edge.x, n.x), min(along(edge.y, n.y), along(edge.z, n.z)));
  const pixel = fwidth(d);
  const line = smoothstep(pixel.mul(0.5), pixel.mul(1.5), d);
  const keep = smoothstep(0.14, 0.07, pixel);
  return vec3(mix(float(1), mix(float(1 - strength), float(1), line), keep));
}
