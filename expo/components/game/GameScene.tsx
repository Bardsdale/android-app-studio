import { Fredoka_600SemiBold, Fredoka_700Bold, useFonts } from "@expo-google-fonts/fredoka";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform, Pressable, Text, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as THREE from "three/webgpu";

import { Scene3D, type Scene3DApi } from "@/components/three";
import {
  BALL_RADIUS,
  type Block,
  buildStage,
  DOWN,
  type Game,
  type GameEvent,
  heightAt,
  nearestTarget,
  newGame,
  type Phase,
  slopeAt,
  STAGES,
  STANDING,
  START_LIVES,
  step,
  type Terrain,
  unlockedStage,
} from "@/lib/game/sim";
import { loadProgress, markCleared, useProgress } from "@/lib/game/progress";
import { pauseSound, playSound, setRoll, startSound, stopSound } from "@/lib/game/sound";
import { type World, WORLDS, worldOf } from "@/lib/game/worlds";
import { impact, success, tick } from "@/lib/haptics";

const MAX_BLOCKS = 160;
/** Points of finger travel for full push. */
const FULL_PUSH = 70;
/** Below this the finger has only been placed, so the ball rolls straight ahead. */
const PLACED = 8;
/** The ground mesh covers this far from the middle, in metres. The biggest map is smaller than this. */
const GRID_HALF = 44;
const WALL_HEIGHT = 1;

type Hud = { phase: Phase; stage: number; target: number; remaining: number; lives: number; toppled: number };

type Stage = {
  rig: THREE.Group;
  ball: THREE.Mesh;
  ballTexture: THREE.DataTexture;
  ballShade: THREE.Mesh;
  blocks: THREE.InstancedMesh;
  shades: THREE.InstancedMesh;
  rings: THREE.InstancedMesh;
  arrow: THREE.Mesh;
  ground: THREE.Mesh;
  outer: THREE.Mesh;
  water: THREE.Mesh;
  walls: THREE.Mesh[];
};

function hudOf(game: Game): Hud {
  return {
    phase: game.phase,
    stage: game.stage,
    target: game.target,
    remaining: game.remaining,
    lives: game.lives,
    toppled: game.toppled,
  };
}

function rgbOf(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function texture(data: Uint8Array, width: number, height: number) {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** The ball in the colour being hunted, with a pale stripe round the middle. */
function paintBall(tex: THREE.DataTexture, hex: string, stripeHex: string) {
  const data = tex.image.data as Uint8Array;
  const body = rgbOf(hex);
  const stripe = rgbOf(stripeHex);
  for (let row = 0; row < 16; row++) {
    const [r, g, b] = row === 7 || row === 8 ? stripe : body;
    data.set([r, g, b, 255], row * 4);
  }
  tex.needsUpdate = true;
}

// Scratch objects, reused every frame.
const m = new THREE.Matrix4();
const part = new THREE.Matrix4();
const axis = new THREE.Vector3();
const spin = new THREE.Quaternion();
const look = new THREE.Vector3();
const color = new THREE.Color();
const up = new THREE.Vector3(0, 1, 0);
const pos = new THREE.Vector3();
const tilt = new THREE.Quaternion();
const yawQ = new THREE.Quaternion();
const scl = new THREE.Vector3();
const cLow = new THREE.Color();
const cHigh = new THREE.Color();
const cShore = new THREE.Color();
const cOut = new THREE.Color();
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
/** How high the camera rides above the flat, following the ground under the ball. */
let camHeight = 0;
/** The way the camera faces. It swings round to stay behind the ball's front. */
let camYaw = 0;

/** Where a block stands, leans or lies: upright, tipping about its foot, then sinking into the ground. */
function placeBlock(b: Block, out: THREE.Matrix4) {
  const sink = b.state === DOWN ? Math.min(1, Math.max(0, (b.downFor - 0.7) / 0.6)) : 0;
  if (sink >= 1) return out.makeScale(0, 0, 0);
  // The foot is set a little into the hill, so a block on a slope never floats on its downhill side.
  out.makeTranslation(b.x, b.y - 0.2 - sink * 1.8, b.z);
  if (b.fall > 0) {
    const foot = Math.min(b.w, b.d) / 2;
    const px = b.fx * foot;
    const pz = b.fz * foot;
    axis.set(b.fz, 0, -b.fx);
    out.multiply(part.makeTranslation(px, 0, pz));
    out.multiply(part.makeRotationAxis(axis, b.fall * b.fall * (Math.PI / 2)));
    out.multiply(part.makeTranslation(-px, 0, -pz));
  }
  out.multiply(part.makeRotationY(b.yaw));
  out.multiply(part.makeTranslation(0, (b.h + 0.2) / 2, 0));
  return out.multiply(part.makeScale(b.w, b.h + 0.2, b.d));
}

/** A flat patch lying on the ground under a block, tilted to the slope, `size` metres across. */
function placeFlat(b: Block, lift: number, size: number, out: THREE.Matrix4) {
  pos.set(b.x, b.y + lift, b.z);
  tilt.setFromUnitVectors(up, axis.set(-b.gx, 1, -b.gz).normalize());
  yawQ.setFromAxisAngle(up, b.yaw);
  tilt.multiply(yawQ);
  scl.set(size, 1, size);
  return out.compose(pos, tilt, scl);
}

function placeShade(b: Block, out: THREE.Matrix4) {
  if (b.state !== STANDING) return out.makeScale(0, 0, 0);
  return placeFlat(b, 0.05, Math.max(b.w, b.d) * 2.1, out);
}

/** The glowing ring round a block that is still a target. */
function placeRing(b: Block, target: number, out: THREE.Matrix4) {
  if (b.state !== STANDING || b.color !== target) return out.makeScale(0, 0, 0);
  const radius = Math.hypot(b.w, b.d) / 2 + 0.55;
  return placeFlat(b, 0.12, radius / 0.9, out);
}

/** Shapes the ground into this stage's hills, and paints it by height: valleys, hilltops and the shore. */
function paintGround(ground: THREE.Mesh, terrain: Terrain, world: World) {
  const geometry = ground.geometry as THREE.BufferGeometry;
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const colors = geometry.attributes.color as THREE.BufferAttribute;
  cLow.set(world.low);
  cHigh.set(world.high);
  cShore.set(world.shore);
  for (let i = 0; i < position.count; i++) {
    const h = heightAt(terrain, position.getX(i), position.getZ(i));
    position.setY(i, h);
    const t = terrain.amp === 0 ? 0.5 : Math.min(1, Math.max(0, (h / terrain.amp + 1) / 2));
    cOut.copy(cLow).lerp(cHigh, t);
    if (terrain.water !== null) {
      const above = h - terrain.water;
      if (above < 0.5) cOut.lerp(cShore, Math.min(1, 1 - above / 0.5) * 0.85);
    }
    colors.setXYZ(i, cOut.r, cOut.g, cOut.b);
  }
  position.needsUpdate = true;
  colors.needsUpdate = true;
  geometry.computeVertexNormals();
}

/** Rebuilds the whole scene for the game's current stage: its world, ground, water, wall and blocks. */
function layOut(api: Scene3DApi, stage: Stage, game: Game) {
  const world = worldOf(game.stage);
  const terrain = game.terrain;
  api.setLook(world.look);

  paintGround(stage.ground, terrain, world);
  (stage.outer.material as THREE.MeshStandardMaterial).color.set(cLow.set(world.low).lerp(cHigh.set(world.high), 0.5));

  stage.water.visible = terrain.water !== null;
  if (terrain.water !== null) stage.water.position.y = terrain.water;
  (stage.water.material as THREE.MeshStandardMaterial).color.set(world.water);

  const length = terrain.half * 2 + 2;
  stage.walls.forEach((wall, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    wall.scale.set(length, WALL_HEIGHT, 1);
    if (i < 2) wall.position.set(0, WALL_HEIGHT / 2, side * (terrain.half + 0.5));
    else wall.position.set(side * (terrain.half + 0.5), WALL_HEIGHT / 2, 0);
    (wall.material as THREE.MeshStandardMaterial).color.set(world.wall);
  });

  const count = Math.min(MAX_BLOCKS, game.blocks.length);
  for (let i = 0; i < count; i++) {
    const b = game.blocks[i];
    stage.blocks.setMatrixAt(i, placeBlock(b, m));
    stage.blocks.setColorAt(i, color.set(world.colors[b.color].hex));
    stage.shades.setMatrixAt(i, placeShade(b, m));
    stage.rings.setMatrixAt(i, placeRing(b, game.target, m));
  }
  stage.blocks.count = count;
  stage.shades.count = count;
  stage.rings.count = count;
  stage.blocks.instanceMatrix.needsUpdate = true;
  stage.shades.instanceMatrix.needsUpdate = true;
  stage.rings.instanceMatrix.needsUpdate = true;
  if (stage.blocks.instanceColor) stage.blocks.instanceColor.needsUpdate = true;
  (stage.shades.material as THREE.MeshBasicMaterial).color.set(world.shade);
  (stage.ballShade.material as THREE.MeshBasicMaterial).color.set(world.shade);

  const targetHex = world.colors[game.target].hex;
  paintBall(stage.ballTexture, targetHex, world.stripe);
  (stage.arrow.material as THREE.MeshBasicMaterial).color.set(targetHex);
  stage.ball.quaternion.setFromAxisAngle(axis.set(0, 0, 1), Math.PI / 2);
  camHeight = 0;
  camYaw = game.heading;
}

export function GameScene() {
  const insets = useSafeAreaInsets();
  const [fontsLoaded] = useFonts({ Fredoka_600SemiBold, Fredoka_700Bold });
  const bold = fontsLoaded ? { fontFamily: "Fredoka_700Bold" } : { fontWeight: "800" as const };
  const semi = fontsLoaded ? { fontFamily: "Fredoka_600SemiBold" } : { fontWeight: "600" as const };

  const progress = useProgress();
  const unlocked = unlockedStage(progress.cleared);

  const game = useRef<Game>(newGame(1));
  const stage = useRef<Stage | null>(null);
  const input = useRef({ held: false, x: 0, y: 0 });
  /** Where the finger's "centre" is, in finger travel. It drifts after a finger that goes past full push. */
  const anchor = useRef({ x: 0, y: 0 });
  const events = useRef<GameEvent[]>([]);
  const needsLayout = useRef(true);
  const frames = useRef(0);
  const lastKnock = useRef(0);
  const chosen = useRef(false);
  const lastPick = useRef(0);

  const [hud, setHud] = useState<Hud>(() => hudOf(game.current));
  const [steered, setSteered] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  // The scene runs on the phone; elsewhere its picture stands in and there is nothing to steer.
  const live = Platform.OS !== "web" && !unavailable;

  /** Starts a fresh go at a stage, with the ball waiting on the "ready" card. */
  const choose = useCallback((n: number) => {
    game.current = newGame(n);
    needsLayout.current = true;
    input.current = { held: false, x: 0, y: 0 };
    setHud(hudOf(game.current));
  }, []);

  useEffect(() => {
    loadProgress();
    const sub = AppState.addEventListener("change", (state) => pauseSound(state !== "active"));
    return () => {
      sub.remove();
      stopSound();
    };
  }, []);

  // Once the saved progress is read, the first stage on offer is the first one not yet cleared.
  useEffect(() => {
    if (!progress.loaded || chosen.current) return;
    chosen.current = true;
    if (game.current.phase === "ready" && game.current.stage !== unlocked) choose(unlocked);
  }, [progress.loaded, unlocked, choose]);

  // A stage picked from a list elsewhere in the app. Each pick counts once, however `unlocked` changes later.
  useEffect(() => {
    if (progress.pick.id === lastPick.current) return;
    lastPick.current = progress.pick.id;
    if (progress.pick.stage > 0) choose(Math.min(unlocked, progress.pick.stage));
  }, [progress.pick, unlocked, choose]);

  const setup = useCallback(({ scene, markReady }: Scene3DApi) => {
    // The ground: a grid of 1 m squares. Its height and colour are set for each stage in `layOut`.
    const tileTexture = texture(new Uint8Array([255, 255, 255, 255, 238, 238, 238, 255, 238, 238, 238, 255, 255, 255, 255, 255]), 2, 2);
    tileTexture.wrapS = tileTexture.wrapT = THREE.RepeatWrapping;
    tileTexture.repeat.set((GRID_HALF * 2) / 8, (GRID_HALF * 2) / 8);
    tileTexture.magFilter = THREE.NearestFilter;
    tileTexture.minFilter = THREE.LinearMipmapLinearFilter;
    tileTexture.generateMipmaps = true;
    const groundGeometry = new THREE.PlaneGeometry(GRID_HALF * 2, GRID_HALF * 2, GRID_HALF * 2, GRID_HALF * 2).rotateX(-Math.PI / 2);
    groundGeometry.setAttribute(
      "color",
      new THREE.BufferAttribute(new Float32Array(groundGeometry.attributes.position.count * 3), 3),
    );
    const ground = new THREE.Mesh(
      groundGeometry,
      new THREE.MeshStandardMaterial({ map: tileTexture, vertexColors: true, roughness: 0.92 }),
    );
    ground.frustumCulled = false;
    scene.add(ground);

    // Flat ground beyond the mesh, just below it, in the colour the mesh has at height 0.
    const outer = new THREE.Mesh(
      new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: WORLDS[0].low, roughness: 0.95 }),
    );
    outer.position.y = -0.04;
    scene.add(outer);

    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(GRID_HALF * 2, GRID_HALF * 2).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: WORLDS[0].water, roughness: 0.15, transparent: true, opacity: 0.78 }),
    );
    water.visible = false;
    scene.add(water);

    const wallGeometry = new THREE.BoxGeometry(1, 1, 1);
    const walls: THREE.Mesh[] = [];
    for (let i = 0; i < 4; i++) {
      const wall = new THREE.Mesh(wallGeometry, new THREE.MeshStandardMaterial({ color: WORLDS[0].wall, roughness: 0.8 }));
      if (i >= 2) wall.rotation.y = Math.PI / 2;
      walls.push(wall);
      scene.add(wall);
    }

    // A soft dark patch, used under the ball and under each standing block.
    const soft = new Uint8Array(32 * 32 * 4);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const r = Math.min(1, Math.hypot(x - 15.5, y - 15.5) / 15.5);
        soft.set([255, 255, 255, Math.round(150 * (1 - r) * (1 - r))], (y * 32 + x) * 4);
      }
    }
    const softTexture = texture(soft, 32, 32);
    const flat = () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const shadeMaterial = () =>
      new THREE.MeshBasicMaterial({ map: softTexture, color: WORLDS[0].shade, transparent: true, depthWrite: false });

    // The ball sits in a group that rides the ground, so it rolls over hills.
    const rig = new THREE.Group();
    const ballTexture = texture(new Uint8Array(16 * 4), 1, 16);
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS, 28, 18),
      new THREE.MeshStandardMaterial({ map: ballTexture, roughness: 0.3 }),
    );
    ball.position.set(0, BALL_RADIUS, 0);
    rig.add(ball);
    scene.add(rig);
    const ballShade = new THREE.Mesh(flat(), shadeMaterial());
    ballShade.scale.set(BALL_RADIUS * 3.2, 1, BALL_RADIUS * 3.2);
    ballShade.material.opacity = 0.9;
    scene.add(ballShade);

    // Every block is one instance of one box: the whole field is a single draw.
    const blocks = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ roughness: 0.55 }),
      MAX_BLOCKS,
    );
    blocks.frustumCulled = false;
    for (let i = 0; i < MAX_BLOCKS; i++) blocks.setColorAt(i, color.set(WORLDS[0].colors[0].hex));
    scene.add(blocks);

    const shades = new THREE.InstancedMesh(flat(), shadeMaterial(), MAX_BLOCKS);
    shades.frustumCulled = false;
    scene.add(shades);

    // A bright ring on the ground round every block that is still a target, so it can be seen from afar.
    const rings = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.78, 1, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }),
      MAX_BLOCKS,
    );
    rings.frustumCulled = false;
    rings.renderOrder = 2;
    for (let i = 0; i < MAX_BLOCKS; i++) rings.setMatrixAt(i, HIDDEN);
    scene.add(rings);

    // An arrow that floats near the ball and points at the nearest target block.
    const arrow = new THREE.Mesh(
      new THREE.ConeGeometry(0.5, 1.4, 3).rotateZ(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#ffffff", depthTest: false, transparent: true, opacity: 0.95 }),
    );
    arrow.renderOrder = 10;
    arrow.visible = false;
    scene.add(arrow);

    stage.current = { rig, ball, ballTexture, ballShade, blocks, shades, rings, arrow, ground, outer, water, walls };
    needsLayout.current = true;
    markReady();
    return () => {
      stage.current = null;
    };
  }, []);

  const frame = useCallback((api: Scene3DApi, dt: number, elapsed: number) => {
    const { camera } = api;
    const s = stage.current;
    if (!s) return;
    const g = game.current;
    if (needsLayout.current) {
      needsLayout.current = false;
      layOut(api, s, g);
    }

    const beforeX = g.ball.x;
    const beforeZ = g.ball.z;
    const happened = events.current;
    happened.length = 0;
    // Small steps, so a fast ball never skips through a thin block.
    const steps = Math.max(1, Math.ceil(dt * 90));
    for (let i = 0; i < steps; i++) step(g, input.current, dt / steps, happened);

    let changed = false;
    for (const e of happened) {
      if (e.type === "topple") {
        changed = true;
        impact();
        if (elapsed - lastKnock.current > 0.09) {
          lastKnock.current = elapsed;
          playSound("knock", Math.min(1, 0.45 + e.speed / 20));
        }
      } else if (e.type === "wrong") {
        changed = true;
        impact();
        playSound("wrong");
      } else if (e.type === "life") {
        changed = true;
        success();
      } else if (e.type === "clear") {
        changed = true;
        markCleared(g.stage);
        success();
        playSound("clear");
      } else if (e.type === "over") {
        changed = true;
      } else {
        // A bump, a wall or a splash: a small tap, and nothing on screen changes.
        tick();
      }
    }
    if (changed) setHud(hudOf(g));

    // The ball: where it is, on the ground under it, and turned by how far it rolled.
    const dx = g.ball.x - beforeX;
    const dz = g.ball.z - beforeZ;
    const rolled = Math.hypot(dx, dz);
    if (rolled > 1e-5) {
      axis.set(dz / rolled, 0, -dx / rolled);
      s.ball.quaternion.premultiply(spin.setFromAxisAngle(axis, rolled / BALL_RADIUS));
    }
    const ground = heightAt(g.terrain, g.ball.x, g.ball.z);
    s.rig.position.set(g.ball.x, ground, g.ball.z);
    // After a wrong hit the ball blinks while it cannot be hurt again.
    const shown = g.hurt <= 0 || Math.floor(elapsed * 12) % 2 === 0;
    s.ball.visible = shown;
    const slope = slopeAt(g.terrain, g.ball.x, g.ball.z);
    s.ballShade.visible = shown;
    s.ballShade.position.set(g.ball.x, ground + 0.05, g.ball.z);
    s.ballShade.quaternion.setFromUnitVectors(up, axis.set(-slope.x, 1, -slope.z).normalize());

    // Only blocks on their way down need moving.
    let moved = false;
    const count = Math.min(MAX_BLOCKS, g.blocks.length);
    for (let i = 0; i < count; i++) {
      const b = g.blocks[i];
      if (b.state === STANDING || (b.state === DOWN && b.downFor > 1.5)) continue;
      s.blocks.setMatrixAt(i, placeBlock(b, m));
      s.shades.setMatrixAt(i, placeShade(b, m));
      s.rings.setMatrixAt(i, placeRing(b, g.target, m));
      moved = true;
    }
    if (moved) {
      s.blocks.instanceMatrix.needsUpdate = true;
      s.shades.instanceMatrix.needsUpdate = true;
      s.rings.instanceMatrix.needsUpdate = true;
    }
    (s.rings.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.3 * Math.sin(elapsed * 4);

    // The arrow floats ahead of the ball towards the nearest target, and goes away when it is close.
    const near = g.phase === "playing" ? nearestTarget(g) : null;
    if (near && near.dist > 6) {
      const nx = near.dx / near.dist;
      const nz = near.dz / near.dist;
      s.arrow.visible = true;
      s.arrow.position.set(g.ball.x + nx * 2.8, ground + 1.5 + Math.sin(elapsed * 5) * 0.12, g.ball.z + nz * 2.8);
      s.arrow.rotation.y = Math.atan2(-nz, nx);
    } else {
      s.arrow.visible = false;
    }

    // The camera stays behind the ball's front and swings round as the ball is steered. It looks almost
    // straight at the ball, so the ball sits near the middle of the screen, and rides the hills gently.
    const off = Math.atan2(Math.sin(g.heading - camYaw), Math.cos(g.heading - camYaw));
    camYaw += off * (1 - Math.exp(-7 * dt));
    const fx = Math.sin(camYaw);
    const fz = -Math.cos(camYaw);
    camHeight += (ground - camHeight) * Math.min(1, dt * 3);
    camera.position.set(g.ball.x - fx * 11, camHeight + 9, g.ball.z - fz * 11);
    camera.lookAt(look.set(g.ball.x + fx * 1.5, camHeight + 0.4, g.ball.z + fz * 1.5));

    if (frames.current++ % 6 === 0) {
      const speed = Math.hypot(g.ball.vx, g.ball.vz);
      setRoll(g.phase === "playing" ? Math.min(0.7, speed / 18) : 0);
    }
  }, []);

  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 0,
    enabled: hud.phase === "playing",
    onBegin: () => {
      // A finger placed, not yet moved: the ball sets off straight ahead.
      anchor.current = { x: 0, y: 0 };
      input.current = { held: true, x: 0, y: 0.6 };
      setSteered(true);
    },
    onUpdate: (e) => {
      // The finger steers from where it started: sideways turns the ball, up drives it, down brakes. Go past full push and the start
      // point follows the finger, so turning back never needs a long swipe.
      let vx = e.translationX - anchor.current.x;
      let vy = e.translationY - anchor.current.y;
      const far = Math.hypot(vx, vy);
      if (far > FULL_PUSH) {
        const pull = 1 - FULL_PUSH / far;
        anchor.current.x += vx * pull;
        anchor.current.y += vy * pull;
        vx = e.translationX - anchor.current.x;
        vy = e.translationY - anchor.current.y;
      }
      const now = Math.hypot(vx, vy);
      if (now < PLACED) {
        input.current = { held: true, x: 0, y: 0.6 };
        return;
      }
      const push = Math.min(1, now / FULL_PUSH) / now;
      input.current = { held: true, x: vx * push, y: -vy * push };
    },
    onFinalize: () => {
      input.current = { held: false, x: 0, y: 0 };
    },
  });

  const play = () => {
    startSound();
    const g = game.current;
    if (g.phase === "over") choose(g.stage);
    else if (g.phase === "cleared") choose(Math.min(STAGES, g.stage + 1));
    game.current.phase = "playing";
    input.current = { held: false, x: 0, y: 0 };
    setHud(hudOf(game.current));
  };

  const world = worldOf(hud.stage);
  const target = world.colors[hud.target];
  const nextWorld = worldOf(Math.min(STAGES, hud.stage + 1));
  const nextTarget = useMemo(
    () => (hud.phase === "cleared" && hud.stage < STAGES ? nextWorld.colors[buildStage(hud.stage + 1).target] : null),
    [hud.phase, hud.stage, nextWorld],
  );
  const upNext = nextTarget ?? target;
  const card = hud.phase !== "playing";
  const lastStage = hud.phase === "cleared" && hud.stage >= STAGES;

  return (
    <GestureDetector gesture={pan}>
      <Scene3D
        label="the ball and the blocks"
        poster={require("../../assets/poster.jpg")}
        look={WORLDS[0].look}
        camera={{ fov: 46, far: 240, position: [0, 9, 11], target: [0, 0.4, -1.5] }}
        setup={setup}
        frame={frame}
        onFail={() => setUnavailable(true)}
        style={{ flex: 1 }}
      >
        {hud.phase === "playing" ? (
          <View
            pointerEvents="none"
            className="absolute left-0 right-0 flex-row items-center justify-between px-margin"
            style={{ top: insets.top + 12 }}
          >
            <View
              accessible
              accessibilityLabel={`Knock down ${target.name}. ${hud.remaining} left.`}
              className="flex-row items-center gap-item rounded-full bg-card py-stack pl-stack pr-inset"
            >
              <View className="h-[36px] w-[28px] rounded-[7px]" style={{ backgroundColor: target.hex }} />
              <View>
                <Text className="text-[13px] leading-[16px] text-muted-foreground">{target.name}</Text>
                <Text
                  className="text-[22px] leading-[26px] text-card-foreground"
                  style={[bold, { fontVariant: ["tabular-nums"] }]}
                >
                  {hud.remaining} left
                </Text>
              </View>
            </View>
            <View
              accessible
              accessibilityLabel={`${hud.lives} of ${START_LIVES} lives`}
              className="min-h-[44px] flex-row items-center gap-stack rounded-full bg-card px-inset"
            >
              {Array.from({ length: START_LIVES }, (_, i) => (
                <View
                  key={i}
                  className={i < hud.lives ? "h-[14px] w-[14px] rounded-full bg-foreground" : "h-[14px] w-[14px] rounded-full bg-foreground/15"}
                />
              ))}
            </View>
          </View>
        ) : undefined}

        {hud.phase === "playing" && !steered ? (
          <View
            pointerEvents="none"
            className="absolute self-center rounded-full bg-card px-inset py-stack"
            style={{ bottom: insets.bottom + 32 }}
          >
            <Text className="text-[15px] leading-[20px] text-card-foreground" style={semi}>
              Hold to roll. Slide to steer, slide down to brake
            </Text>
          </View>
        ) : undefined}

        {card ? (
          <View
            className="absolute left-0 right-0 px-margin"
            style={{ bottom: insets.bottom + 20 }}
          >
            <View className="gap-inset rounded-hero bg-card p-margin">
              {hud.phase === "ready" ? (
                <View className="gap-inline">
                  <Text className="text-[64px] leading-[76px] text-primary" style={[bold, { letterSpacing: -1.5 }]}>
                    Topple
                  </Text>
                  <Text className="text-[17px] leading-[22px] text-card-foreground">
                    Knock down every block with a ring round it. Dodge the rest.
                  </Text>
                </View>
              ) : hud.phase === "cleared" ? (
                <Text className="text-[28px] leading-[34px] text-card-foreground" style={bold}>
                  {lastStage ? "Every stage cleared!" : `Stage ${hud.stage} cleared`}
                </Text>
              ) : (
                <View className="gap-inline">
                  <Text className="text-[17px] leading-[22px] text-muted-foreground" style={semi}>
                    Out of lives in stage {hud.stage}
                  </Text>
                  <Text
                    className="text-[64px] leading-[76px] text-card-foreground"
                    style={[bold, { fontVariant: ["tabular-nums"], letterSpacing: -1.5 }]}
                  >
                    {hud.toppled}
                    <Text className="text-[22px] text-muted-foreground" style={semi}>
                      {hud.toppled === 1 ? " block down" : " blocks down"}
                    </Text>
                  </Text>
                </View>
              )}

              <View className="flex-row items-center justify-between">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Previous stage"
                  disabled={hud.stage <= 1}
                  onPress={() => choose(hud.stage - 1)}
                  className="h-[44px] w-[44px] items-center justify-center rounded-full bg-foreground/10 active:opacity-70"
                  style={{ opacity: hud.stage <= 1 ? 0.3 : 1 }}
                >
                  <Text className="text-[24px] leading-[28px] text-card-foreground" style={bold}>
                    {"\u2039"}
                  </Text>
                </Pressable>
                <Text className="text-[17px] leading-[22px] text-card-foreground" style={semi}>
                  Stage {hud.stage} · {world.name}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Next stage"
                  disabled={hud.stage >= unlocked}
                  onPress={() => choose(hud.stage + 1)}
                  className="h-[44px] w-[44px] items-center justify-center rounded-full bg-foreground/10 active:opacity-70"
                  style={{ opacity: hud.stage >= unlocked ? 0.3 : 1 }}
                >
                  <Text className="text-[24px] leading-[28px] text-card-foreground" style={bold}>
                    {"\u203A"}
                  </Text>
                </Pressable>
              </View>

              {hud.phase !== "over" && !lastStage ? (
                <View className="flex-row items-center gap-item">
                  <View className="h-[36px] w-[28px] rounded-[7px]" style={{ backgroundColor: upNext.hex }} />
                  <Text className="flex-1 text-[17px] leading-[22px] text-card-foreground" style={semi}>
                    {hud.phase === "cleared" ? `Next: every ${upNext.name} block` : `First up: every ${upNext.name} block`}
                  </Text>
                </View>
              ) : undefined}

              {live ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={play}
                  className="min-h-[56px] items-center justify-center rounded-full bg-primary active:opacity-80"
                >
                  <Text className="text-[22px] leading-[28px] text-primary-foreground" style={bold}>
                    {hud.phase === "ready" ? "Play" : hud.phase === "cleared" ? (lastStage ? "Play again" : "Next stage") : "Try again"}
                  </Text>
                </Pressable>
              ) : (
                <Text className="text-[15px] leading-[20px] text-muted-foreground">
                  {unavailable ? "The 3D map isn't in this version of the app yet." : "The game plays in the app on your phone."}
                </Text>
              )}
            </View>
          </View>
        ) : undefined}
      </Scene3D>
    </GestureDetector>
  );
}
