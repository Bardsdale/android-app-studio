// The rules of the game, with no React and no three.js: stages, the ground, rolling, steering, hits and lives.

export const STAGES = 30;
/** Stages that share one look: a new world every five stages. */
export const STAGES_PER_WORLD = 5;
/** How many block colours a world has; a block's `color` is an index into them. */
export const WORLD_COLORS = 5;
export const BALL_RADIUS = 0.6;
export const START_LIVES = 5;
/** Knocking down this many target blocks in a stage wins back one lost life. */
export const LIFE_EVERY = 5;
/** Seconds after a wrong hit during which another wrong hit costs nothing. */
export const HURT_TIME = 1;

const ACCEL = 22;
const DRAG_HELD = 1.4;
const DRAG_FREE = 2.2;
/** Extra drag while the ball is in water: its top speed drops to about a third. */
const DRAG_WATER = 3.2;
/** Extra drag while the finger is held down the screen. */
const DRAG_BRAKE = 4.5;
/** How fast sideways slip dies away, so the ball goes where it points. */
const GRIP = 4;
/** Radians a second at full sideways push. */
const TURN_RATE = 2.4;
/** Radians a second while turning right round. */
const SPIN_RATE = 5.5;
/** Braking below this speed for `FLIP_HOLD` seconds turns the ball right round. */
const FLIP_SPEED = 2;
const FLIP_HOLD = 0.35;
/** How hard a slope pulls the ball downhill. */
const SLOPE_PULL = 11;
const FALL_SPEED = 2.2;

export const STANDING = 0;
export const FALLING = 1;
export const DOWN = 2;

export type Block = {
  x: number;
  z: number;
  /** Height of the ground under it. */
  y: number;
  /** The ground's slope under it, for its contact shade. */
  gx: number;
  gz: number;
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

/** The ground of a stage: rolling hills made of a few crossing waves, flat at the start and at the edge. */
export type Terrain = {
  /** Half the width of the square map, in metres. */
  half: number;
  /** Height of the tallest hill and depth of the deepest valley. 0 is flat. */
  amp: number;
  /** Height of the water surface; ground below it is under water. `null` on a dry stage. */
  water: number | null;
  waves: { kx: number; kz: number; phase: number; a: number }[];
};

export type Phase = "ready" | "playing" | "cleared" | "over";

export type Game = {
  stage: number;
  target: number;
  blocks: Block[];
  terrain: Terrain;
  ball: { x: number; z: number; vx: number; vz: number };
  /** The way the ball points, which is the front: 0 looks along -z. The camera sits behind it. */
  heading: number;
  /** Radians still to turn while the ball turns right round. */
  spin: number;
  /** Seconds the finger has been held down with the ball nearly stopped. */
  braked: number;
  /** The ball has turned round under this finger, so holding down now drives it on. */
  flipped: boolean;
  wet: boolean;
  lives: number;
  remaining: number;
  toppled: number;
  hurt: number;
  phase: Phase;
};

/** The finger, as a push from where it first touched: `x` right and `y` up the screen, each -1..1. The camera sits behind the ball's front, so up the screen is always the way the ball points. */
export type Input = { held: boolean; x: number; y: number };

export type GameEvent =
  | { type: "topple"; block: number; speed: number }
  | { type: "wrong"; block: number }
  | { type: "bump"; block: number }
  | { type: "wall" }
  | { type: "splash" }
  | { type: "turn" }
  | { type: "life" }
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

function smooth(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function wrap(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/** The speed a block of this height needs before it falls: small ones go with a tap, tall ones need a run-up. */
export function speedToTopple(h: number): number {
  return 1.5 + Math.max(0, h - 1.6) * 2;
}

/** The stage a player may play next: one past the last stage they cleared. */
export function unlockedStage(cleared: number): number {
  return Math.max(1, Math.min(STAGES, cleared + 1));
}

/** What a stage is made of. Early stages are small, flat and dry; later ones are bigger, hillier, wetter and busier. */
export function stageSpec(stage: number) {
  const n = Math.max(1, Math.min(STAGES, Math.round(stage)));
  const amp = n === 1 ? 0 : Math.min(2.4, 0.4 + n * 0.075);
  // Water from stage 4 on; the first stage of each world stays dry.
  const wet = n >= 4 && (n - 1) % STAGES_PER_WORLD !== 0;
  return {
    stage: n,
    world: Math.floor((n - 1) / STAGES_PER_WORLD),
    half: 22 + Math.round(n * 0.5),
    amp,
    water: wet ? -amp * (0.5 - 0.008 * n) : null,
    colors: n <= 2 ? 2 : n <= 5 ? 3 : n <= 12 ? 4 : WORLD_COLORS,
    clusters: 4 + Math.round(n * 0.6),
    tallest: Math.min(4.2, 2.4 + n * 0.07),
  };
}

export function heightAt(t: Terrain, x: number, z: number): number {
  if (t.amp === 0) return 0;
  const edge = smooth((t.half - Math.max(Math.abs(x), Math.abs(z))) / 10);
  if (edge === 0) return 0;
  const start = smooth((Math.hypot(x, z) - 5) / 10);
  if (start === 0) return 0;
  let s = 0;
  for (const w of t.waves) s += w.a * Math.sin(w.kx * x + w.kz * z + w.phase);
  return t.amp * s * edge * start;
}

export function inWater(t: Terrain, x: number, z: number): boolean {
  return t.water !== null && heightAt(t, x, z) < t.water;
}

const slope = { x: 0, z: 0 };
/** How steeply the ground rises along x and z. The result is one shared object: read it before the next call. */
export function slopeAt(t: Terrain, x: number, z: number) {
  if (t.amp === 0) {
    slope.x = slope.z = 0;
    return slope;
  }
  const e = 0.3;
  slope.x = (heightAt(t, x + e, z) - heightAt(t, x - e, z)) / (2 * e);
  slope.z = (heightAt(t, x, z + e) - heightAt(t, x, z - e)) / (2 * e);
  return slope;
}

/** Lays out a stage: its ground, and clusters of mixed colours on dry, gentle land away from the start. */
export function buildStage(stage: number): { blocks: Block[]; target: number; terrain: Terrain } {
  const spec = stageSpec(stage);
  const rand = rng(spec.stage * 9973 + 17);
  const lengths = [55, 38, 27, 19];
  const weights = [0.4, 0.3, 0.2, 0.1];
  const terrain: Terrain = {
    half: spec.half,
    amp: spec.amp,
    water: spec.water,
    waves: lengths.map((length, i) => {
      const k = (Math.PI * 2) / (length * (0.85 + rand() * 0.3));
      const dir = rand() * Math.PI * 2;
      return { kx: Math.cos(dir) * k, kz: Math.sin(dir) * k, phase: rand() * Math.PI * 2, a: weights[i] };
    }),
  };
  // Neighbouring stages hunt different colours.
  const target = (spec.stage * 3 + Math.floor(rand() * 2)) % spec.colors;

  const reach = spec.half - 5;
  const dry = spec.water === null ? -Infinity : spec.water + 0.2;
  const blocks: Block[] = [];
  const fits = (x: number, z: number) => {
    if (Math.hypot(x, z) <= 7 || Math.abs(x) >= spec.half - 3 || Math.abs(z) >= spec.half - 3) return false;
    if (heightAt(terrain, x, z) < dry) return false;
    const g = slopeAt(terrain, x, z);
    if (Math.hypot(g.x, g.z) > 0.3) return false;
    return blocks.every((b) => Math.hypot(b.x - x, b.z - z) > 2.6);
  };

  for (let c = 0; c < spec.clusters; c++) {
    let placed = 0;
    // A cluster whose spot is all water or steep ground tries a few other spots.
    for (let spot = 0; spot < 6 && placed === 0; spot++) {
      const angle = rand() * Math.PI * 2;
      // The first cluster is always close, so a target is never far away. The rest lean towards the start.
      const dist = c === 0 ? 9 + rand() * 4 : 9 + Math.pow(rand(), 1.5) * (reach - 9);
      const cx = Math.sin(angle) * dist;
      const cz = -Math.cos(angle) * dist;
      const count = 3 + Math.floor(rand() * 4);
      for (let i = 0; i < count; i++) {
        for (let attempt = 0; attempt < 8; attempt++) {
          const x = cx + (rand() - 0.5) * 9;
          const z = cz + (rand() - 0.5) * 9;
          if (!fits(x, z)) continue;
          const g = slopeAt(terrain, x, z);
          blocks.push({
            x,
            z,
            y: heightAt(terrain, x, z),
            gx: g.x,
            gz: g.z,
            w: 0.9 + rand() * 0.7,
            d: 0.9 + rand() * 0.7,
            h: 1.4 + rand() * (spec.tallest - 1.4),
            yaw: rand() * Math.PI,
            // The first block of each cluster is a target, so every cluster is worth a visit.
            color: placed === 0 ? target : Math.floor(rand() * spec.colors),
            state: STANDING,
            fall: 0,
            downFor: 0,
            fx: 0,
            fz: 1,
          });
          placed++;
          break;
        }
      }
    }
  }
  // Every stage has something to dodge.
  if (!blocks.some((b) => b.color !== target)) {
    const last = blocks[blocks.length - 1];
    if (last) last.color = (target + 1) % spec.colors;
  }
  return { blocks, target, terrain };
}

/** The nearest standing target block, as the way to it from the ball. `null` when none is left. */
export function nearestTarget(game: Game): { dx: number; dz: number; dist: number } | null {
  let best: { dx: number; dz: number; dist: number } | null = null;
  for (const b of game.blocks) {
    if (b.state !== STANDING || b.color !== game.target) continue;
    const dx = b.x - game.ball.x;
    const dz = b.z - game.ball.z;
    const dist = Math.hypot(dx, dz);
    if (!best || dist < best.dist) best = { dx, dz, dist };
  }
  return best;
}

/** A fresh go at a stage, with full lives. Losing every life starts the same stage again this way. */
export function newGame(stage: number): Game {
  const spec = stageSpec(stage);
  const { blocks, target, terrain } = buildStage(spec.stage);
  return {
    stage: spec.stage,
    target,
    blocks,
    terrain,
    ball: { x: 0, z: 0, vx: 0, vz: 0 },
    heading: 0,
    spin: 0,
    braked: 0,
    flipped: false,
    wet: false,
    lives: START_LIVES,
    remaining: blocks.filter((b) => b.color === target).length,
    toppled: 0,
    hurt: 0,
    phase: "ready",
  };
}

/** Advances the game by `dt` seconds and reports what happened. */
export function step(game: Game, input: Input, dt: number, events: GameEvent[] = []): GameEvent[] {
  // Blocks keep falling and settling in every phase, so a stage ends with its last block on the ground.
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
  const terrain = game.terrain;
  game.hurt = Math.max(0, game.hurt - dt);

  // Steering. The ball's heading is the front, and the camera sits behind it: sideways turns the ball,
  // up drives it on, down brakes it and, if the finger stays down once it has all but stopped, turns it right round.
  const down = input.held && input.y < -0.5 && Math.abs(input.x) < -input.y;
  if (!down) {
    game.braked = 0;
    game.flipped = false;
  }
  let thrust = 0;
  let braking = false;
  if (game.spin !== 0) {
    const turn = Math.sign(game.spin) * Math.min(Math.abs(game.spin), SPIN_RATE * dt);
    game.heading = wrap(game.heading + turn);
    game.spin -= turn;
    if (Math.abs(game.spin) < 1e-6) game.spin = 0;
  } else if (input.held) {
    game.heading = wrap(game.heading + input.x * TURN_RATE * dt);
    if (down && !game.flipped) {
      braking = true;
      if (Math.hypot(ball.vx, ball.vz) < FLIP_SPEED) {
        game.braked += dt;
        if (game.braked >= FLIP_HOLD) {
          game.spin = input.x < 0 ? -Math.PI : Math.PI;
          game.flipped = true;
          game.braked = 0;
          events.push({ type: "turn" });
        }
      }
    } else {
      thrust = Math.min(1, Math.hypot(input.x, input.y));
    }
  }
  const fx = Math.sin(game.heading);
  const fz = -Math.cos(game.heading);
  ball.vx += fx * thrust * ACCEL * dt;
  ball.vz += fz * thrust * ACCEL * dt;
  if (thrust > 0) {
    // Sideways slip dies away, so the ball follows its front.
    const side = ball.vx * -fz + ball.vz * fx;
    const lose = side * (1 - Math.exp(-GRIP * dt));
    ball.vx -= -fz * lose;
    ball.vz -= fx * lose;
  }

  // Hills: downhill speeds the ball up, uphill slows it.
  const g = slopeAt(terrain, ball.x, ball.z);
  ball.vx -= g.x * SLOPE_PULL * dt;
  ball.vz -= g.z * SLOPE_PULL * dt;

  // Water slows the ball; it never costs a life.
  const wet = inWater(terrain, ball.x, ball.z);
  if (wet && !game.wet && Math.hypot(ball.vx, ball.vz) > 2) events.push({ type: "splash" });
  game.wet = wet;

  const drag = (input.held ? DRAG_HELD : DRAG_FREE) + (wet ? DRAG_WATER : 0) + (braking ? DRAG_BRAKE : 0);
  const keep = Math.exp(-drag * dt);
  ball.vx *= keep;
  ball.vz *= keep;
  ball.x += ball.vx * dt;
  ball.z += ball.vz * dt;

  // The low wall round the map.
  const limit = terrain.half - BALL_RADIUS;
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
      if (game.toppled % LIFE_EVERY === 0 && game.lives < START_LIVES) {
        game.lives += 1;
        events.push({ type: "life" });
      }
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
  return events;
}
