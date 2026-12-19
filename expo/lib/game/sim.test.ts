import { describe, expect, test } from "bun:test";

import {
  BALL_RADIUS,
  buildLevel,
  type Block,
  type Game,
  newGame,
  nextRound,
  speedToTopple,
  STANDING,
  START_LIVES,
  step,
} from "./sim";

const idle = { held: false, x: 0, y: 0 };

function block(color: number, z: number, h = 1.6): Block {
  return { x: 0, z, w: 1, d: 1, h, yaw: 0, color, state: STANDING, fall: 0, downFor: 0, fx: 0, fz: 1 };
}

/** A game with the ball at the origin rolling along -z at `speed`, and only the given blocks. */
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

describe("rolling", () => {
  test("holding a finger gets the ball moving away from the player", () => {
    const game = setup([], 0);
    for (let i = 0; i < 60; i++) step(game, { held: true, x: 0, y: 1 }, 1 / 60);
    expect(game.ball.z).toBeLessThan(-1);
    expect(Math.abs(game.ball.x)).toBeLessThan(0.01);
  });

  test("sliding the finger right steers the ball right", () => {
    const game = setup([], 0);
    for (let i = 0; i < 30; i++) step(game, { held: true, x: 1, y: 0 }, 1 / 60);
    expect(game.ball.vx).toBeGreaterThan(1);
  });
});

describe("blocks", () => {
  test("the right colour falls and is counted", () => {
    const game = setup([block(0, -4), block(0, -40)], 8);
    const events = run(game, 1);
    expect(events).toContain("topple");
    expect(game.blocks[0].state).not.toBe(STANDING);
    expect(game.remaining).toBe(1);
    expect(game.toppled).toBe(1);
    expect(game.lives).toBe(START_LIVES);
  });

  test("a wrong colour costs one life, stays up and bounces the ball back", () => {
    const game = setup([block(1, -4), block(0, -40)], 8);
    const events = run(game, 1);
    expect(events.filter((e) => e === "wrong").length).toBe(1);
    expect(game.lives).toBe(START_LIVES - 1);
    expect(game.blocks[0].state).toBe(STANDING);
    expect(game.ball.vz).toBeGreaterThan(0);
    expect(game.ball.z).toBeGreaterThan(-4 + 0.5 + BALL_RADIUS - 0.01);
  });

  test("three wrong hits end the game", () => {
    const game = setup([block(1, -3), block(0, -40)], 8);
    game.lives = 1;
    expect(run(game, 1)).toContain("over");
    expect(game.phase).toBe("over");
    expect(game.lives).toBe(0);
  });

  test("a tall block needs speed: a slow ball bumps it, a fast one knocks it down", () => {
    const need = speedToTopple(3.6);
    const slow = setup([block(0, -1.5, 3.6)], need - 1.5);
    expect(run(slow, 1)).toContain("bump");
    expect(slow.blocks[0].state).toBe(STANDING);
    expect(slow.lives).toBe(START_LIVES);
    const fast = setup([block(0, -1.5, 3.6)], need + 3);
    expect(run(fast, 1)).toContain("topple");
  });

  test("knocking down the last block of the colour clears the round", () => {
    const game = setup([block(0, -3), block(1, -40)], 8);
    expect(run(game, 1)).toContain("clear");
    expect(game.phase).toBe("cleared");
  });
});

describe("rounds", () => {
  test("every round has blocks of the target colour and leaves the start clear", () => {
    for (let round = 1; round <= 8; round++) {
      const { blocks, target } = buildLevel(round, 42);
      expect(blocks.filter((b) => b.color === target).length).toBeGreaterThan(3);
      expect(blocks.some((b) => b.color !== target)).toBe(true);
      expect(blocks.every((b) => Math.hypot(b.x, b.z) > 6)).toBe(true);
    }
  });

  test("the next round picks a different colour and keeps lives and score", () => {
    const game = newGame(5);
    game.lives = 2;
    game.toppled = 9;
    const before = game.target;
    nextRound(game);
    expect(game.round).toBe(2);
    expect(game.target).not.toBe(before);
    expect(game.lives).toBe(2);
    expect(game.toppled).toBe(9);
    expect(game.remaining).toBeGreaterThan(0);
  });
});
