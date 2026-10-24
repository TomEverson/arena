import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { parseLevel } from "./level";

const raw = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../levels/yard.json", import.meta.url)), "utf8"),
) as unknown;
const level = parseLevel(raw);
/** The yard is the square |x|, |z| <= HALF. */
const HALF = 30;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

describe("the 1v1 yard", () => {
  it("is named yard, played by day, with no practice targets", () => {
    expect(level.name).toBe("yard");
    expect(level.sky).toBeUndefined();
    expect(level.targets).toHaveLength(0);
  });

  it("is fair: every piece has a twin turned half round the centre", () => {
    for (const b of [...level.boxes, ...level.ramps]) {
      const twin = [...level.boxes, ...level.ramps].find(
        (o) =>
          near(o.pos[0], -b.pos[0]) &&
          near(o.pos[1], b.pos[1]) &&
          near(o.pos[2], -b.pos[2]) &&
          near(o.size[0], b.size[0]) &&
          near(o.size[1], b.size[1]) &&
          near(o.size[2], b.size[2]),
      );
      expect(twin, b.id).toBeDefined();
    }
    for (const s of level.spawnZones)
      expect(
        level.spawnZones.some((o) => near(o.pos[0], -s.pos[0]) && near(o.pos[2], -s.pos[2])),
        s.id,
      ).toBe(true);
  });

  it("is small: every spawn is within 80 m of every other", () => {
    expect(level.spawnZones).toHaveLength(6);
    for (const a of level.spawnZones)
      for (const b of level.spawnZones)
        expect(Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[2])).toBeLessThan(80);
  });

  it("gives every spawn standing room on the ground, inside the walls", () => {
    for (const s of level.spawnZones) {
      const [x, y, z] = s.pos;
      expect(Math.abs(x) + 2 <= HALF && Math.abs(z) + 2 <= HALF, s.id).toBe(true);
      for (const b of level.boxes) {
        const overlaps =
          Math.abs(x - b.pos[0]) < 2 + b.size[0] / 2 &&
          Math.abs(z - b.pos[2]) < 2 + b.size[2] / 2 &&
          y + 1.8 > b.pos[1] - b.size[1] / 2 &&
          y < b.pos[1] + b.size[1] / 2 - 1e-6;
        expect(overlaps, `${s.id} is inside ${b.id}`).toBe(false);
      }
    }
  });

  it("puts props only where nobody walks: thin lamp posts, up on the walls, or outside", () => {
    for (const p of level.props) {
      const outside = Math.abs(p.pos[0]) >= HALF || Math.abs(p.pos[2]) >= HALF;
      expect(p.kind === "lamp" || outside || p.pos[1] >= 5, p.id).toBe(true);
    }
  });

  it("carries a surface on every piece, for the level kit", () => {
    expect(level.boxes.every((b) => typeof b.surface === "string")).toBe(true);
    expect(level.ramps.every((r) => r.surface === "ramp")).toBe(true);
  });
});
