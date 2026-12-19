import AsyncStorage from "@react-native-async-storage/async-storage";
import { Fredoka_600SemiBold, Fredoka_700Bold, useFonts } from "@expo-google-fonts/fredoka";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform, Pressable, Text, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as THREE from "three/webgpu";

import { Scene3D, type Scene3DApi } from "@/components/three";
import {
  BALL_RADIUS,
  type Block,
  buildLevel,
  COLORS,
  DOWN,
  type Game,
  type GameEvent,
  HALF,
  newGame,
  nextRound,
  type Phase,
  STANDING,
  START_LIVES,
  step,
} from "@/lib/game/sim";
import { pauseSound, playSound, setRoll, startSound, stopSound } from "@/lib/game/sound";
import { impact, success, tick } from "@/lib/haptics";

const MAX_BLOCKS = 160;
const BEST_KEY = "topple.best";
/** Points of finger travel for full push. */
const FULL_PUSH = 70;
/** Below this the finger has only been placed, so the ball rolls straight ahead. */
const PLACED = 8;
/** The floor's two tones, the wall, a block's contact shade and the ball's stripe: the scene's own paint. */
const PAINT = { tileA: "#e6cb98", tileB: "#dcbf88", wall: "#b08d5e", shade: "#3a2610", stripe: "#f6ead0" };

type Hud = { phase: Phase; round: number; target: number; remaining: number; lives: number; toppled: number };

type Stage = {
  ball: THREE.Mesh;
  ballTexture: THREE.DataTexture;
  blocks: THREE.InstancedMesh;
  shades: THREE.InstancedMesh;
};

function hudOf(game: Game): Hud {
  return {
    phase: game.phase,
    round: game.round,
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

/** The ball in the colour being hunted, with its pale stripe round the middle. */
function paintBall(tex: THREE.DataTexture, hex: string) {
  const data = tex.image.data as Uint8Array;
  const body = rgbOf(hex);
  const stripe = rgbOf(PAINT.stripe);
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

/** Where a block stands, leans or lies: upright, tipping about its foot, then sinking into the floor. */
function placeBlock(b: Block, out: THREE.Matrix4) {
  const sink = b.state === DOWN ? Math.min(1, Math.max(0, (b.downFor - 0.7) / 0.6)) : 0;
  if (sink >= 1) return out.makeScale(0, 0, 0);
  out.makeTranslation(b.x, -sink * 1.8, b.z);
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
  out.multiply(part.makeTranslation(0, b.h / 2, 0));
  return out.multiply(part.makeScale(b.w, b.h, b.d));
}

function placeShade(b: Block, out: THREE.Matrix4) {
  if (b.state !== STANDING) return out.makeScale(0, 0, 0);
  out.makeTranslation(b.x, 0.03, b.z);
  out.multiply(part.makeRotationY(b.yaw));
  return out.multiply(part.makeScale(b.w * 2.1, 1, b.d * 2.1));
}

/** Rebuilds the standing field for the game's current round. */
function layOut(stage: Stage, game: Game) {
  const count = Math.min(MAX_BLOCKS, game.blocks.length);
  for (let i = 0; i < count; i++) {
    const b = game.blocks[i];
    stage.blocks.setMatrixAt(i, placeBlock(b, m));
    stage.blocks.setColorAt(i, color.set(COLORS[b.color].hex));
    stage.shades.setMatrixAt(i, placeShade(b, m));
  }
  stage.blocks.count = count;
  stage.shades.count = count;
  stage.blocks.instanceMatrix.needsUpdate = true;
  stage.shades.instanceMatrix.needsUpdate = true;
  if (stage.blocks.instanceColor) stage.blocks.instanceColor.needsUpdate = true;
  paintBall(stage.ballTexture, COLORS[game.target].hex);
  stage.ball.quaternion.setFromAxisAngle(axis.set(0, 0, 1), Math.PI / 2);
}

export function GameScene() {
  const insets = useSafeAreaInsets();
  const [fontsLoaded] = useFonts({ Fredoka_600SemiBold, Fredoka_700Bold });
  const bold = fontsLoaded ? { fontFamily: "Fredoka_700Bold" } : { fontWeight: "800" as const };
  const semi = fontsLoaded ? { fontFamily: "Fredoka_600SemiBold" } : { fontWeight: "600" as const };

  const game = useRef<Game>(newGame(Date.now() % 100000));
  const stage = useRef<Stage | null>(null);
  const input = useRef({ held: false, x: 0, y: 0 });
  const events = useRef<GameEvent[]>([]);
  const needsLayout = useRef(true);
  const frames = useRef(0);
  const lastKnock = useRef(0);

  const [hud, setHud] = useState<Hud>(() => hudOf(game.current));
  const [best, setBest] = useState(0);
  const [steered, setSteered] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  // The scene runs on the phone; elsewhere its picture stands in and there is nothing to steer.
  const live = Platform.OS !== "web" && !unavailable;

  useEffect(() => {
    AsyncStorage.getItem(BEST_KEY)
      .then((saved) => setBest(Number(saved) || 0))
      .catch(() => {});
    const sub = AppState.addEventListener("change", (state) => pauseSound(state !== "active"));
    return () => {
      sub.remove();
      stopSound();
    };
  }, []);

  const setup = useCallback(({ scene, shadow, markReady }: Scene3DApi) => {
    // The floor: two close tones of plywood in 4 m tiles, so speed reads without shouting.
    const a = rgbOf(PAINT.tileA);
    const b = rgbOf(PAINT.tileB);
    const tiles = texture(new Uint8Array([...a, 255, ...b, 255, ...b, 255, ...a, 255]), 2, 2);
    tiles.wrapS = tiles.wrapT = THREE.RepeatWrapping;
    tiles.repeat.set(50, 50);
    tiles.magFilter = THREE.NearestFilter;
    tiles.minFilter = THREE.LinearMipmapLinearFilter;
    tiles.generateMipmaps = true;
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ map: tiles, roughness: 0.92 }),
    );
    scene.add(floor);

    const wallPaint = new THREE.MeshStandardMaterial({ color: PAINT.wall, roughness: 0.8 });
    const long = new THREE.BoxGeometry(HALF * 2 + 2, 1, 1);
    for (const side of [-1, 1]) {
      const across = new THREE.Mesh(long, wallPaint);
      across.position.set(0, 0.5, side * (HALF + 0.5));
      const along = new THREE.Mesh(long, wallPaint);
      along.position.set(side * (HALF + 0.5), 0.5, 0);
      along.rotation.y = Math.PI / 2;
      scene.add(across, along);
    }

    const ballTexture = texture(new Uint8Array(16 * 4), 1, 16);
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_RADIUS, 28, 18),
      new THREE.MeshStandardMaterial({ map: ballTexture, roughness: 0.3 }),
    );
    ball.position.set(0, BALL_RADIUS, 0);
    scene.add(ball);
    shadow(ball, { radius: BALL_RADIUS * 1.5, opacity: 0.45 });

    // Every block is one instance of one box: the whole field is a single draw.
    const blocks = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ roughness: 0.55 }),
      MAX_BLOCKS,
    );
    blocks.frustumCulled = false;
    for (let i = 0; i < MAX_BLOCKS; i++) blocks.setColorAt(i, color.set(COLORS[0].hex));
    scene.add(blocks);

    // A soft dark patch under each standing block grounds it.
    const soft = new Uint8Array(32 * 32 * 4);
    const shade = rgbOf(PAINT.shade);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const r = Math.min(1, Math.hypot(x - 15.5, y - 15.5) / 15.5);
        soft.set([...shade, Math.round(150 * (1 - r) * (1 - r))], (y * 32 + x) * 4);
      }
    }
    const shades = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: texture(soft, 32, 32), transparent: true, depthWrite: false }),
      MAX_BLOCKS,
    );
    shades.frustumCulled = false;
    scene.add(shades);

    stage.current = { ball, ballTexture, blocks, shades };
    needsLayout.current = true;
    markReady();
    return () => {
      stage.current = null;
    };
  }, []);

  const frame = useCallback(({ camera }: Scene3DApi, dt: number, elapsed: number) => {
    const s = stage.current;
    if (!s) return;
    const g = game.current;
    if (needsLayout.current) {
      needsLayout.current = false;
      layOut(s, g);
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
      changed = true;
      if (e.type === "topple") {
        impact();
        if (elapsed - lastKnock.current > 0.09) {
          lastKnock.current = elapsed;
          playSound("knock", Math.min(1, 0.45 + e.speed / 20));
        }
      } else if (e.type === "wrong") {
        impact();
        playSound("wrong");
      } else if (e.type === "clear") {
        success();
        playSound("clear");
      } else if (e.type === "bump" || e.type === "wall") {
        changed = false;
        tick();
      }
    }
    if (changed) setHud(hudOf(g));

    // The ball: where it is, and turned by how far it rolled.
    const dx = g.ball.x - beforeX;
    const dz = g.ball.z - beforeZ;
    const rolled = Math.hypot(dx, dz);
    if (rolled > 1e-5) {
      axis.set(dz / rolled, 0, -dx / rolled);
      s.ball.quaternion.premultiply(spin.setFromAxisAngle(axis, rolled / BALL_RADIUS));
    }
    s.ball.position.set(g.ball.x, BALL_RADIUS, g.ball.z);
    // After a wrong hit the ball blinks while it cannot be hurt again.
    s.ball.visible = g.hurt <= 0 || Math.floor(elapsed * 12) % 2 === 0;

    // Only blocks on their way down need moving.
    let moved = false;
    const count = Math.min(MAX_BLOCKS, g.blocks.length);
    for (let i = 0; i < count; i++) {
      const b = g.blocks[i];
      if (b.state === STANDING || (b.state === DOWN && b.downFor > 1.5)) continue;
      s.blocks.setMatrixAt(i, placeBlock(b, m));
      s.shades.setMatrixAt(i, placeShade(b, m));
      moved = true;
    }
    if (moved) {
      s.blocks.instanceMatrix.needsUpdate = true;
      s.shades.instanceMatrix.needsUpdate = true;
    }

    // High behind the ball, looking over it at what is coming.
    const fx = Math.sin(g.camYaw);
    const fz = -Math.cos(g.camYaw);
    camera.position.set(g.ball.x - fx * 11, 9, g.ball.z - fz * 11);
    camera.lookAt(look.set(g.ball.x + fx * 5, 0.6, g.ball.z + fz * 5));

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
      input.current = { held: true, x: 0, y: 0.6 };
      setSteered(true);
    },
    onUpdate: (e) => {
      const far = Math.hypot(e.translationX, e.translationY);
      if (far < PLACED) return;
      const push = Math.min(1, far / FULL_PUSH) / far;
      input.current = { held: true, x: e.translationX * push, y: -e.translationY * push };
    },
    onFinalize: () => {
      input.current = { held: false, x: 0, y: 0 };
    },
  });

  // The ending: when the lives run out, the run's count is kept if it beats the best.
  useEffect(() => {
    if (hud.phase !== "over" || hud.toppled <= best) return;
    setBest(hud.toppled);
    AsyncStorage.setItem(BEST_KEY, String(hud.toppled)).catch(() => {});
  }, [hud.phase, hud.toppled, best]);

  const play = () => {
    startSound();
    const g = game.current;
    if (g.phase === "over") {
      game.current = newGame(Date.now() % 100000);
      needsLayout.current = true;
    } else if (g.phase === "cleared") {
      nextRound(g);
      needsLayout.current = true;
    }
    game.current.phase = "playing";
    input.current = { held: false, x: 0, y: 0 };
    setHud(hudOf(game.current));
  };

  const target = COLORS[hud.target];
  const upNext =
    hud.phase === "cleared" ? COLORS[buildLevel(hud.round + 1, game.current.seed, hud.target).target] : target;
  const card = hud.phase !== "playing";

  return (
    <GestureDetector gesture={pan}>
      <Scene3D
        label="the ball and the blocks"
        poster={require("../../assets/poster.jpg")}
        look={{
          zenith: "#5f9fe0",
          horizon: "#f3e3c3",
          ground: "#e2c592",
          sun: "#fff0d2",
          sunElevation: 42,
          sunAzimuth: -40,
          haze: 0.45,
        }}
        camera={{ fov: 46, far: 240, position: [0, 9, 11], target: [0, 0.6, -5] }}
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
              Hold and slide to roll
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
                    Knock down every block of one colour. Dodge the rest.
                  </Text>
                </View>
              ) : hud.phase === "cleared" ? (
                <Text className="text-[28px] leading-[34px] text-card-foreground" style={bold}>
                  Round {hud.round} cleared
                </Text>
              ) : (
                <View className="gap-inline">
                  <Text className="text-[17px] leading-[22px] text-muted-foreground" style={semi}>
                    Out of lives in round {hud.round}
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

              {hud.phase !== "over" ? (
                <View className="flex-row items-center gap-item">
                  <View className="h-[36px] w-[28px] rounded-[7px]" style={{ backgroundColor: upNext.hex }} />
                  <Text className="flex-1 text-[17px] leading-[22px] text-card-foreground" style={semi}>
                    {hud.phase === "cleared" ? `Next: every ${upNext.name} block` : `First up: every ${upNext.name} block`}
                  </Text>
                </View>
              ) : undefined}

              {best > 0 ? (
                <Text className="text-[15px] leading-[20px] text-muted-foreground">
                  {hud.phase === "over" && hud.toppled >= best ? "Your best run yet" : `Best run: ${best} blocks down`}
                </Text>
              ) : undefined}

              {live ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={play}
                  className="min-h-[56px] items-center justify-center rounded-full bg-primary active:opacity-80"
                >
                  <Text className="text-[22px] leading-[28px] text-primary-foreground" style={bold}>
                    {hud.phase === "ready" ? "Play" : hud.phase === "cleared" ? "Next round" : "Play again"}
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
