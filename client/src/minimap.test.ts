import { describe, expect, it } from "vitest";

import { Minimap, PING_SECONDS, STEP_RANGE, toMinimap } from "./minimap";

const close = ([x, y]: [number, number], [ex, ey]: [number, number]) => {
  expect(x).toBeCloseTo(ex);
  expect(y).toBeCloseTo(ey);
};

describe("the minimap's turn", () => {
  // The camera's yaw: 0 faces -Z (north), PI/2 faces -X (west). Forward is (-sin yaw, -cos yaw).
  it("puts whatever is straight ahead straight up, whichever way you face", () => {
    for (const yaw of [0, 0.7, Math.PI / 2, Math.PI, -2.1]) {
      close(toMinimap(-Math.sin(yaw) * 10, -Math.cos(yaw) * 10, yaw, 1), [0, -10]);
    }
  });

  it("puts what is on your right on the right", () => {
    // Facing north, east (+X) is on the right; facing west, north (-Z) is.
    close(toMinimap(5, 0, 0, 1), [5, 0]);
    close(toMinimap(0, -5, Math.PI / 2, 1), [5, 0]);
  });

  it("scales metres to pixels", () => {
    close(toMinimap(0, -4, 0, 2.5), [0, -10]);
  });
});

describe("the minimap's sounds", () => {
  it("shows footsteps only within earshot", () => {
    expect(Minimap.hears(0, 0, STEP_RANGE - 1, 0)).toBe(true);
    expect(Minimap.hears(0, 0, 0, -(STEP_RANGE + 1))).toBe(false);
  });

  it("keeps a shot longest: it is the loudest thing on the map", () => {
    expect(PING_SECONDS.shot).toBeGreaterThan(PING_SECONDS.blast);
    expect(PING_SECONDS.shot).toBeGreaterThan(PING_SECONDS.step);
  });
});

describe("footsteps", () => {
  it("know which way they went and alternate feet", async () => {
    const { StepCounter } = await import("./audio");
    const c = new StepCounter();
    const feet: number[] = [];
    let x = 0;
    c.update(0, 0, 0);
    for (let i = 0; i < 400; i++) {
      x += 0.05; // walking east (+X)
      if (c.update(x, 0, 0)) feet.push(c.foot);
    }
    expect(feet.length).toBeGreaterThan(5);
    expect(feet.every((f, i) => i === 0 || f === -(feet[i - 1] as number))).toBe(true);
    expect(c.heading).toBeCloseTo(Math.PI / 2); // atan2(dx, dz) of a move along +X
  });
});
