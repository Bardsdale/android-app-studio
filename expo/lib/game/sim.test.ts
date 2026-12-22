import { describe, expect, test } from "bun:test";

import {
  BALL_RADIUS,
  buildStage,
  type Block,
  type Game,
  heightAt,
  HURT_TIME,
  LIFE_EVERY,
  nearestTarget,
  newGame,
  speedToTopple,
  STAGES,
  stageSpec,
  STANDING,
  START_LIVES,
  step,
  unlockedStage,
} from "./sim";

const idle = { held: false, x: 0, y: 0 };

function block(color: number, z: number, h = 1.6, x = 0): Block {
  return { x, z, y: 0, gx: 0, gz: 0, w: 1, d: 1, h, yaw: 0, color, state: STANDING, fall: 0, downFor: 0, fx: 0, fz: 1 };
}

/** A flat, dry game with the ball at the origin rolling along -z at `speed`, and only the given blocks. */
function setup(blocks: Block[], speed: number): Game {
  const game = newGame(1);
  game.blocks = blocks;
  game.target = 0;
  game.remaining = blocks.filter((b) => b.color === 0).length;
  game.phase = "playing";
  game.ball = { x: 0, z: 0, vx: 0, vz: -speed };
  return game;
}

function run(game: Game, seconds: number) {
  const types: string[] = [];
  for (let t = 0; t < seconds; t += 1 / 120) for (const e of step(game, idle, 1 / 120)) types.push(e.type);
  return types;
}

/** Like `run`, but the ball is kept at full speed, so a line of blocks all fall. */
function runFast(game: Game, seconds: number, speed = 12) {
  const types: string[] = [];
  for (let t = 0; t < seconds; t += 1 / 120) {
    game.ball.vz = -speed;
    for (const e of step(game, idle, 1 / 120)) types.push(e.type);
  }
  return types;
}

function push(game: Game, x: number, y: number, seconds = 0.5) {
  for (let t = 0; t < seconds; t += 1 / 60) step(game, { held: true, x, y }, 1 / 60);
}

describe("steering", () => {
  test("pushing up the screen rolls the ball away from the camera", () => {
    const game = setup([], 0);
    push(game, 0, 1);
    expect(game.ball.z).toBeLessThan(-1);
    expect(Math.abs(game.ball.x)).toBeLessThan(0.01);
  });

  test("holding the finger down brakes first, then turns the ball right round", () => {
    const game = setup([], 10);
    push(game, 0, -1, 0.3);
    // Braking: much slower, still facing the same way.
    expect(Math.hypot(game.ball.vx, game.ball.vz)).toBeLessThan(4);
    expect(game.heading).toBe(0);
    // The finger stays down: the ball turns round and rolls back the way it came.
    push(game, 0, -1, 2.5);
    expect(Math.abs(Math.abs(game.heading) - Math.PI)).toBeLessThan(0.01);
    expect(game.ball.vz).toBeGreaterThan(3);
  });

  test("lifting the finger during braking never turns the ball round", () => {
    const game = setup([], 10);
    push(game, 0, -1, 0.3);
    run(game, 2);
    expect(game.heading).toBe(0);
  });

  test("pushing right rolls the ball right, and left rolls it left", () => {
    const right = setup([], 0);
    push(right, 1, 0);
    expect(right.ball.x).toBeGreaterThan(1);
    const left = setup([], 0);
    push(left, -1, 0);
    expect(left.ball.x).toBeLessThan(-1);
  });

  test("the way the ball is steered becomes the front", () => {
    const game = setup([], 0);
    // Steer right for a moment, then push straight up the screen: the ball keeps to its new front.
    push(game, 1, 0, 0.4);
    const front = game.heading;
    expect(front).toBeGreaterThan(0.5);
    push(game, 0, 1, 1.5);
    expect(game.heading).toBe(front);
    const way = Math.atan2(game.ball.vx, -game.ball.vz);
    expect(Math.abs(way - front)).toBeLessThan(0.1);
  });

  test("a finger that is down but has not moved does not push the ball", () => {
    const game = setup([], 0);
    push(game, 0, 0);
    expect(game.ball.x).toBe(0);
    expect(game.ball.z).toBe(0);
  });
});

describe("the ground", () => {
  test("water slows the ball and never costs a life", () => {
    const dry = setup([], 0);
    dry.terrain = { half: 200, amp: 0, water: null, waves: [] };
    push(dry, 0, 1, 3);
    const wet = setup([], 0);
    wet.terrain = { half: 200, amp: 0, water: 1, waves: [] };
    push(wet, 0, 1, 3);
    expect(Math.hypot(wet.ball.vx, wet.ball.vz)).toBeLessThan(Math.hypot(dry.ball.vx, dry.ball.vz) * 0.5);
    expect(wet.lives).toBe(START_LIVES);
  });

  test("a ball left on a slope rolls downhill", () => {
    const game = setup([], 0);
    game.terrain = { half: 60, amp: 2, water: null, waves: [{ kx: 0.1, kz: 0, phase: 0, a: 1 }] };
    game.ball = { x: 20, z: 0, vx: 0, vz: 0 };
    const before = heightAt(game.terrain, game.ball.x, game.ball.z);
    run(game, 4);
    expect(heightAt(game.terrain, game.ball.x, game.ball.z)).toBeLessThan(before - 0.1);
  });
});

describe("blocks", () => {
  test("the right colour falls and is counted", () => {
    const game = setup([block(0, -4), block(0, -40)], 8);
    const events = run(game, 1);
    expect(events).toContain("topple");
    expect(game.blocks[0].state).not.toBe(STANDING);
    expect(game.remaining).toBe(1);
  });

  test("a tall block needs a faster ball than a short one", () => {
    expect(speedToTopple(3)).toBeGreaterThan(speedToTopple(1.6));
    const slow = setup([block(0, -4, 3.4), block(0, -40)], 2.5);
    run(slow, 1);
    expect(slow.blocks[0].state).toBe(STANDING);
  });

  test("a wrong colour costs one life, and only one while the ball is hurt", () => {
    const game = setup([block(1, -3), block(1, -3, 1.6, 0.8), block(0, -40)], 6);
    const events = run(game, 1);
    expect(events).toContain("wrong");
    expect(game.lives).toBe(START_LIVES - 1);
    expect(HURT_TIME).toBeGreaterThan(0);
  });

  test("losing every life ends the stage", () => {
    const game = setup([block(1, -3), block(0, -40)], 6);
    game.lives = 1;
    const events = run(game, 1);
    expect(events).toContain("over");
    expect(game.phase).toBe("over");
  });

  test("the last target block clears the stage", () => {
    const game = setup([block(0, -4)], 8);
    const events = run(game, 1);
    expect(events).toContain("clear");
    expect(game.phase).toBe("cleared");
  });
});

describe("lives", () => {
  test("a new game starts with five lives", () => {
    expect(START_LIVES).toBe(5);
    expect(newGame(1).lives).toBe(5);
  });

  test("knocking down enough target blocks wins a lost life back", () => {
    const blocks: Block[] = [];
    for (let i = 0; i < LIFE_EVERY + 1; i++) blocks.push(block(0, -4 - i * 3));
    const game = setup(blocks, 12);
    game.lives = 3;
    const events = runFast(game, 2.5);
    expect(game.toppled).toBeGreaterThanOrEqual(LIFE_EVERY);
    expect(events).toContain("life");
    expect(game.lives).toBe(4);
  });

  test("lives never go above the start count", () => {
    const blocks: Block[] = [];
    for (let i = 0; i < LIFE_EVERY + 1; i++) blocks.push(block(0, -4 - i * 3));
    const game = setup(blocks, 12);
    const events = runFast(game, 2.5);
    expect(game.toppled).toBeGreaterThanOrEqual(LIFE_EVERY);
    expect(events).not.toContain("life");
    expect(game.lives).toBe(START_LIVES);
  });
});

describe("stages", () => {
  test("maps are smaller than before, and grow slowly", () => {
    expect(stageSpec(1).half).toBeLessThan(30);
    expect(stageSpec(STAGES).half).toBeLessThanOrEqual(40);
    expect(stageSpec(STAGES).half).toBeGreaterThan(stageSpec(1).half);
  });

  test("every stage has target blocks to hit and other blocks to dodge", () => {
    for (let n = 1; n <= STAGES; n++) {
      const { blocks, target } = buildStage(n);
      expect(blocks.some((b) => b.color === target)).toBe(true);
      expect(blocks.some((b) => b.color !== target)).toBe(true);
    }
  });

  test("a target block is always close to the start", () => {
    for (let n = 1; n <= STAGES; n++) {
      const game = newGame(n);
      const near = nearestTarget(game);
      expect(near).not.toBeNull();
      expect(near!.dist).toBeLessThan(22);
    }
  });

  test("no block stands on the ball's start or outside the wall", () => {
    for (let n = 1; n <= STAGES; n++) {
      const { blocks, terrain } = buildStage(n);
      for (const b of blocks) {
        expect(Math.hypot(b.x, b.z)).toBeGreaterThan(BALL_RADIUS + 5);
        expect(Math.abs(b.x)).toBeLessThan(terrain.half);
        expect(Math.abs(b.z)).toBeLessThan(terrain.half);
      }
    }
  });

  test("the next stage unlocks only after the one before is cleared", () => {
    expect(unlockedStage(0)).toBe(1);
    expect(unlockedStage(7)).toBe(8);
    expect(unlockedStage(STAGES)).toBe(STAGES);
  });
});

describe("the arrow to the nearest target", () => {
  test("points at the closest standing target and ignores other colours", () => {
    const game = setup([block(1, -2), block(0, -10), block(0, 5, 1.6, 3)], 0);
    const near = nearestTarget(game)!;
    expect(near.dz).toBe(5);
    expect(near.dx).toBe(3);
  });

  test("is null when no target is left", () => {
    const game = setup([block(1, -2)], 0);
    expect(nearestTarget(game)).toBeNull();
  });
});
