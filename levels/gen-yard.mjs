// Generates levels/yard.json, the 1v1 duel map: `node levels/gen-yard.mjs`.
//
// A 60 x 60 m yard, small enough that two players find each other within seconds. Every piece is
// placed twice, the second time turned half round the centre (x, z) -> (-x, -z), so neither side
// has an advantage:
//
//   the pit       a 14 x 14 m hollow in the middle, 2 m deep, with a ramp out on each side, two
//                 crates for cover and low striped rims round its edge;
//   the high road two decks 4 m up (north and south of the pit) joined by a bridge over it, each
//                 reached by its own ramp;
//   the flanks    a long container and a stack of two, concrete blocks in two corners with a step up
//                 to their roofs, low walls and crates.
//
// Played by day (no `sky`), so a player stands out against the yard. Edit the layout here, not the
// JSON.

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const HALF = 30; // the yard is |x|, |z| <= HALF
const WALL_H = 16; // the perimeter: far above the decks, even with wall jumps and a mantle
const PIT = 7; // the pit is the square |x|, |z| <= PIT
const PIT_Y = -2;
const DECK_Y = 4;
const E = HALF + 1; // the shell reaches one metre past the yard

const boxes = [];
const ramps = [];
const spawnZones = [];
const signs = [];
const props = [];

/**
 * How a piece is drawn (the client's level kit; the server ignores it), from its name: first match
 * wins. Walkways carry a SIGNAL light strip along their long top edges.
 */
const SURFACES = [
  [/^floor-base$/, "pit"],
  [/^floor-/, "ground"],
  [/^crate/, "crate"],
  [/^box-.*-light$/, "container-light"],
  [/^box-/, "container"],
  [/^post/, "pillar"],
  [/^(deck|bridge)/, "metal"],
  [/^rim/, "stripe"],
  [/^wall-[nswe]$/, "panel"],
  [/^wall/, "barrier"],
];
const WALKWAY = /^(deck|bridge)/;
const look = (id) => {
  const surface = SURFACES.find(([re]) => re.test(id))?.[1] ?? "concrete";
  return WALKWAY.test(id) ? { surface, glow: "edges" } : { surface };
};

const shape = ([x0, x1], [y0, y1], [z0, z1]) => ({
  pos: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2],
  size: [x1 - x0, y1 - y0, z1 - z0],
});
/** The same span turned half round the centre. */
const turn = ([a, b]) => [-b, -a];
const FLIP = { "+x": "-x", "-x": "+x", "+z": "-z", "-z": "+z" };

const span = (id, xs, ys, zs) =>
  boxes.push({ id, ...shape(xs, ys, zs), ...look(id) });
const ramp = (id, xs, ys, zs, rises) =>
  ramps.push({ id, ...shape(xs, ys, zs), rises, surface: "ramp" });
/** A box, and its twin turned half round the centre (ids end -a and -b). */
const pair = (id, xs, ys, zs) => {
  const [base, suffix] = id.endsWith("-light")
    ? [id.slice(0, -6), "-light"]
    : [id, ""];
  span(`${base}-a${suffix}`, xs, ys, zs);
  span(`${base}-b${suffix}`, turn(xs), ys, turn(zs));
};
const rampPair = (id, xs, ys, zs, rises) => {
  ramp(`${id}-a`, xs, ys, zs, rises);
  ramp(`${id}-b`, turn(xs), ys, turn(zs), FLIP[rises]);
};
const spawnPair = (id, x, z) => {
  for (const [s, side] of [
    [1, "a"],
    [-1, "b"],
  ])
    spawnZones.push({
      id: `spawn-${id}-${side}`,
      pos: [s * x, 0, s * z],
      size: [4, 1, 4],
    });
};

// ============================== Ground ==============================
span("floor-base", [-E, E], [PIT_Y - 1, PIT_Y], [-E, E]);
span("floor-n", [-E, E], [PIT_Y, 0], [-E, -PIT]);
span("floor-s", [-E, E], [PIT_Y, 0], [PIT, E]);
span("floor-w", [-E, -PIT], [PIT_Y, 0], [-PIT, PIT]);
span("floor-e", [PIT, E], [PIT_Y, 0], [-PIT, PIT]);

// The perimeter: 1 m walls all round, from the pit floor to well above anything you can reach.
span("wall-n", [-E, E], [PIT_Y - 1, WALL_H], [-E, -HALF]);
span("wall-s", [-E, E], [PIT_Y - 1, WALL_H], [HALF, E]);
span("wall-w", [-E, -HALF], [PIT_Y - 1, WALL_H], [-HALF, HALF]);
span("wall-e", [HALF, E], [PIT_Y - 1, WALL_H], [-HALF, HALF]);

// ============================== The pit ==============================
// A ramp out of each side: up along the north edge to the west, and (turned) along the south edge
// to the east.
rampPair("pit-ramp", [-PIT, 1], [PIT_Y, 0], [-PIT, -4], "-x");
// Low striped rims round the edge, open where the ramps come out.
span("rim-n", [-PIT - 1, PIT + 1], [0, 1.2], [-PIT - 1, -PIT]);
span("rim-s", [-PIT - 1, PIT + 1], [0, 1.2], [PIT, PIT + 1]);
pair("rim-side", [-PIT - 1, -PIT], [0, 1.2], [-3, PIT]);
// Two crates on the pit floor.
pair("crate-pit", [-4, -2], [PIT_Y, PIT_Y + 1.2], [1, 3]);

// ============================== The high road ==============================
// A deck 4 m up north of the pit, its twin south, and a bridge over the pit between them.
pair("deck", [-8, 8], [DECK_Y - 0.5, DECK_Y], [-18, -12]);
span("bridge", [-1.5, 1.5], [DECK_Y - 0.5, DECK_Y], [-12, 12]);
for (const [x0, x1] of [
  [-8, -7.2],
  [7.2, 8],
])
  for (const [z0, z1] of [
    [-18, -17.2],
    [-12.8, -12],
  ])
    pair(
      `post-${x0 < 0 ? "w" : "e"}${z0 < -15 ? "n" : "s"}`,
      [x0, x1],
      [0, DECK_Y - 0.5],
      [z0, z1],
    );
// The way up: a ramp onto each deck's east end (west end, turned).
rampPair("deck-ramp", [8, 16], [0, DECK_Y], [-18, -15], "-x");

// ============================== The flanks ==============================
// A long container across the west field, and a stack of two along the south-west wall.
pair("box-long", [-24, -10], [0, 3], [-2, 1]);
pair("box-stack-low", [-29, -26], [0, 3], [5, 15]);
pair("box-stack-high-light", [-29, -26], [3, 6], [5, 15]);
// A concrete block in the north-east corner, with a step to mantle onto its roof.
pair("block", [18, 26], [0, 3.5], [-26, -20]);
pair("step", [16, 18], [0, 1.2], [-24, -22]);
// Low walls and crates to cut the long lines.
pair("wall-low-1", [-20, -16], [0, 2.5], [-9, -8]);
pair("wall-low-2", [3, 4], [0, 2.5], [-24, -20]);
pair("crate-1", [12, 14], [0, 1.2], [-24, -22]);
pair("crate-2", [-24, -20], [0, 1.2], [-11, -10]);
pair("crate-3", [-14, -12], [0, 1.2], [20, 22]);

// ============================== Spawns ==============================
// Three a side, far apart: the server picks the one farthest from the enemy and out of sight.
spawnPair("corner", -26, -26);
spawnPair("flank", -27, -6);
spawnPair("wall", 0, -26);

// ============================== Looks ==============================
// The wall letters, so a player can call where the enemy is.
for (const [text, face, x, z] of [
  ["N", "+z", 0, -HALF + 0.04],
  ["S", "-z", 0, HALF - 0.04],
  ["W", "+x", -HALF + 0.04, 0],
  ["E", "-x", HALF - 0.04, 0],
])
  signs.push({ id: `sign-wall-${text}`, text, pos: [x, 9, z], size: 5, face });

const prop = (kind, id, pos, extra = {}) =>
  props.push({ id: `${kind}-${id}`, kind, pos, ...extra });
// Lamps in the corners and halfway along each wall, their arms pointing into the yard.
const IN = HALF - 1.2;
for (const [x, z] of [
  [-IN, -IN],
  [IN, -IN],
  [-IN, IN],
  [IN, IN],
  [0, -IN],
  [0, IN],
  [-IN, 0],
  [IN, 0],
])
  prop("lamp", `${x}-${z}`, [x, 0, z], {
    yaw: Math.atan2(-Math.sign(x), -Math.sign(z)),
  });
// Pipes and wall units round the inside of the perimeter, masts on its corners.
for (const [name, face, fixed] of [
  ["n", "+z", -HALF],
  ["s", "-z", HALF],
  ["w", "+x", -HALF],
  ["e", "-x", HALF],
]) {
  const alongX = face[1] === "z";
  const at = (c, y) => (alongX ? [c, y, fixed] : [fixed, y, c]);
  prop("pipe", name, at(0, 7), { face, size: [2 * HALF, 0.22, 0.22] });
  for (const c of [-20, 20]) prop("unit", `${name}-${c}`, at(c, 5.5), { face });
}
for (const [x, z] of [
  [-HALF, -HALF],
  [HALF, -HALF],
  [-HALF, HALF],
  [HALF, HALF],
])
  prop("mast", `${x}-${z}`, [x * 1.01, WALL_H, z * 1.01], {
    size: [0.25, 6, 0.25],
  });
// The city beyond the wall, seen over the top of it.
{
  let seed = 11;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const N = 16;
  for (let i = 0; i < N; i++) {
    const a = ((i + rnd() * 0.6) / N) * Math.PI * 2;
    const far = HALF + 45 + rnd() * 50;
    prop(
      "tower",
      String(i),
      [Math.round(Math.sin(a) * far), 0, Math.round(Math.cos(a) * far)],
      {
        size: [
          Math.round(14 + rnd() * 12),
          Math.round(30 + rnd() * 40),
          Math.round(14 + rnd() * 12),
        ],
      },
    );
  }
}

const level = {
  name: "yard",
  version: 1,
  bounds: { min: [-HALF, PIT_Y - 1, -HALF], max: [HALF, WALL_H + 4, HALF] },
  boxes,
  ramps,
  controlPoints: [],
  spawnZones,
  targets: [],
  signs,
  props,
};

const out = fileURLToPath(new URL("./yard.json", import.meta.url));
writeFileSync(out, `${JSON.stringify(level, null, 2)}\n`);
console.log(
  `wrote ${out}: ${boxes.length} boxes, ${ramps.length} ramps, ${spawnZones.length} spawns, ${signs.length} signs, ${props.length} props`,
);
