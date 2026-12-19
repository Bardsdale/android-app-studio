// The rules of the game, with no React and no three.js: level layout, rolling, hits, lives and rounds.

export const COLORS = [
  { name: "Red", hex: "#d8402f" },
  { name: "Blue", hex: "#2f6fd0" },
  { name: "Yellow", hex: "#f0b92a" },
  { name: "Green", hex: "#3fa35a" },
  { name: "Purple", hex: "#8a55c8" },
] as const;

/** Half the width of the square map, in metres. */
export const HALF = 60;
export const BALL_RADIUS = 0.6;
export const START_LIVES = 3;
/** Seconds after a wrong hit during which another wrong hit costs nothing. */
export const HURT_TIME = 1;

const ACCEL = 22;
const DRAG_HELD = 1.4;
const DRAG_FREE = 2.2;
const FALL_SPEED = 2.2;

export const STANDING = 0;
export const FALLING = 1;
export const DOWN = 2;

export type Block = {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  yaw: number;
  color: number;
  state: 0 | 1 | 2;
  /** 0..1 while falling. */
  fall: number;
  /** Seconds since it landed. */
  downFor: number;
  /** The way it falls, a unit vector on the ground. */
  fx: number;
  fz: number;
};

export type Phase = "ready" | "playing" | "cleared" | "over";

export type Game = {
  round: number;
  target: number;
  blocks: Block[];
  ball: { x: number; z: number; vx: number; vz: number };
  /** The way the camera faces: 0 looks along -z. */
  camYaw: number;
  lives: number;
  remaining: number;
  toppled: number;
  hurt: number;
  phase: Phase;
  seed: number;
};

/** The finger: `x` right and `y` away from the player, each -1..1. */
export type Input = { held: boolean; x: number; y: number };

export type GameEvent =
  | { type: "topple"; block: number; speed: number }
  | { type: "wrong"; block: number }
  | { type: "bump"; block: number }
  | { type: "wall" }
  | { type: "clear" }
  | { type: "over" };

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The speed a block of this height needs before it falls: small ones go with a tap, tall ones need a run-up. */
export function speedToTopple(h: number): number {
  return 1.5 + Math.max(0, h - 1.6) * 2;
}

/** How many colours stand on the map in a round. */
export function colorsInRound(round: number): number {
  return Math.min(COLORS.length, 2 + round);
}

/** Lays out a round: clusters of mixed colours, none on the ball's starting spot. */
export function buildLevel(round: number, seed: number, previousTarget = -1): { blocks: Block[]; target: number } {
  const rand = rng(seed + round * 7919);
  const colors = colorsInRound(round);
  let target = Math.floor(rand() * colors);
  if (target === previousTarget) target = (target + 1) % colors;

  const reach = Math.min(HALF - 6, 24 + round * 5);
  const clusters = Math.min(22, 6 + round * 2);
  const blocks: Block[] = [];
  const fits = (x: number, z: number) =>
    Math.hypot(x, z) > 7 &&
    Math.abs(x) < HALF - 3 &&
    Math.abs(z) < HALF - 3 &&
    blocks.every((b) => Math.hypot(b.x - x, b.z - z) > 2.6);

  for (let c = 0; c < clusters; c++) {
    const angle = rand() * Math.PI * 2;
    const dist = 9 + rand() * (reach - 9);
    const cx = Math.sin(angle) * dist;
    const cz = -Math.cos(angle) * dist;
    const count = 3 + Math.floor(rand() * 4);
    for (let i = 0; i < count; i++) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const x = cx + (rand() - 0.5) * 9;
        const z = cz + (rand() - 0.5) * 9;
        if (!fits(x, z)) continue;
        blocks.push({
          x,
          z,
          w: 0.9 + rand() * 0.7,
          d: 0.9 + rand() * 0.7,
          h: 1.6 + rand() * 2,
          yaw: rand() * Math.PI,
          // The first block of each cluster is a target, so every cluster is worth a visit.
          color: i === 0 ? target : Math.floor(rand() * colors),
          state: STANDING,
          fall: 0,
          downFor: 0,
          fx: 0,
          fz: 1,
        });
        break;
      }
    }
  }
  return { blocks, target };
}

export function newGame(seed: number): Game {
  const { blocks, target } = buildLevel(1, seed);
  return {
    round: 1,
    target,
    blocks,
    ball: { x: 0, z: 0, vx: 0, vz: 0 },
    camYaw: 0,
    lives: START_LIVES,
    remaining: blocks.filter((b) => b.color === target).length,
    toppled: 0,
    hurt: 0,
    phase: "ready",
    seed,
  };
}

/** Moves on to the next round with a new target colour. Lives and the toppled count carry over. */
export function nextRound(game: Game): void {
  const { blocks, target } = buildLevel(game.round + 1, game.seed, game.target);
  game.round += 1;
  game.blocks = blocks;
  game.target = target;
  game.remaining = blocks.filter((b) => b.color === target).length;
  game.ball = { x: 0, z: 0, vx: 0, vz: 0 };
  game.camYaw = 0;
  game.hurt = 0;
  game.phase = "playing";
}

function wrap(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/** Advances the game by `dt` seconds and reports what happened. */
export function step(game: Game, input: Input, dt: number, events: GameEvent[] = []): GameEvent[] {
  // Blocks keep falling and settling in every phase, so a round ends with its last block on the ground.
  for (const b of game.blocks) {
    if (b.state === FALLING) {
      b.fall += dt * FALL_SPEED;
      if (b.fall >= 1) {
        b.fall = 1;
        b.state = DOWN;
      }
    } else if (b.state === DOWN) {
      b.downFor += dt;
    }
  }
  if (game.phase !== "playing") return events;

  const ball = game.ball;
  game.hurt = Math.max(0, game.hurt - dt);

  // The finger steers relative to the camera: up the screen is away, right is right.
  const sin = Math.sin(game.camYaw);
  const cos = Math.cos(game.camYaw);
  if (input.held) {
    const ax = cos * input.x + sin * input.y;
    const az = sin * input.x - cos * input.y;
    ball.vx += ax * ACCEL * dt;
    ball.vz += az * ACCEL * dt;
  }
  const drag = Math.exp(-(input.held ? DRAG_HELD : DRAG_FREE) * dt);
  ball.vx *= drag;
  ball.vz *= drag;
  ball.x += ball.vx * dt;
  ball.z += ball.vz * dt;

  // The low wall round the map.
  const limit = HALF - BALL_RADIUS;
  let hitWall = false;
  if (Math.abs(ball.x) > limit) {
    ball.x = Math.sign(ball.x) * limit;
    if (Math.abs(ball.vx) > 3) hitWall = true;
    ball.vx *= -0.5;
  }
  if (Math.abs(ball.z) > limit) {
    ball.z = Math.sign(ball.z) * limit;
    if (Math.abs(ball.vz) > 3) hitWall = true;
    ball.vz *= -0.5;
  }
  if (hitWall) events.push({ type: "wall" });

  for (let i = 0; i < game.blocks.length; i++) {
    const b = game.blocks[i];
    if (b.state !== STANDING) continue;
    const dx = ball.x - b.x;
    const dz = ball.z - b.z;
    if (Math.abs(dx) > 3 || Math.abs(dz) > 3) continue;
    // Into the block's own frame, where it is an axis-aligned box.
    const c = Math.cos(b.yaw);
    const s = Math.sin(b.yaw);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    const px = Math.max(-b.w / 2, Math.min(b.w / 2, lx));
    const pz = Math.max(-b.d / 2, Math.min(b.d / 2, lz));
    let nx = lx - px;
    let nz = lz - pz;
    let dist = Math.hypot(nx, nz);
    if (dist >= BALL_RADIUS) continue;

    const speed = Math.hypot(ball.vx, ball.vz);
    if (dist < 1e-4) {
      // The centre is inside the box: push back the way the ball came.
      nx = -(ball.vx * c - ball.vz * s);
      nz = -(ball.vx * s + ball.vz * c);
      dist = Math.hypot(nx, nz) || 1;
      nx /= dist;
      nz /= dist;
      dist = 0;
    } else {
      nx /= dist;
      nz /= dist;
    }
    // The normal back in the world, pointing from the block to the ball.
    const wx = nx * c + nz * s;
    const wz = -nx * s + nz * c;

    if (b.color === game.target && speed >= speedToTopple(b.h)) {
      b.state = FALLING;
      b.fx = -wx;
      b.fz = -wz;
      ball.vx *= 0.8;
      ball.vz *= 0.8;
      game.remaining -= 1;
      game.toppled += 1;
      events.push({ type: "topple", block: i, speed });
      if (game.remaining === 0) {
        game.phase = "cleared";
        events.push({ type: "clear" });
      }
      continue;
    }

    // It stays up: the ball is pushed out and bounces off.
    const push = BALL_RADIUS - dist;
    ball.x += wx * push;
    ball.z += wz * push;
    const into = ball.vx * wx + ball.vz * wz;
    if (into < 0) {
      ball.vx -= 1.5 * into * wx;
      ball.vz -= 1.5 * into * wz;
    }
    if (b.color === game.target) {
      events.push({ type: "bump", block: i });
    } else if (game.hurt <= 0) {
      game.lives -= 1;
      game.hurt = HURT_TIME;
      events.push({ type: "wrong", block: i });
      if (game.lives <= 0) {
        game.phase = "over";
        events.push({ type: "over" });
        return events;
      }
    }
  }

  // The camera swings round behind the way the ball rolls. Rolling straight back at it leaves it be.
  const speed = Math.hypot(ball.vx, ball.vz);
  if (speed > 1) {
    const heading = Math.atan2(ball.vx, -ball.vz);
    game.camYaw = wrap(game.camYaw + Math.sin(wrap(heading - game.camYaw)) * 1.1 * Math.min(1, speed / 8) * dt);
  }
  return events;
}
