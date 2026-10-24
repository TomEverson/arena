import * as THREE from "three";

/**
 * The game's color palette. See spec/art/style-guide.md.
 * Every color in the game comes from this list: the screen effect in render.ts
 * snaps every pixel to these colors, so anything else can't reach the screen.
 */
export const PALETTE_HEX = {
  // Neutrals: the world (about 90% of the screen).
  INK: "#0b0b0d", // deepest shadows, outlines
  GRAPHITE: "#2a2c31", // dark metal, floors in shadow
  CONCRETE: "#7a7e86", // mid-grey structures
  HAZE: "#b9bcc2", // sky and distance fog
  BONE: "#e8e4d8", // clean off-white walls
  // Accents: small areas only, one meaning each.
  ACID: "#c6ff1a", // traversal: "you can go here"
  HAZARD: "#ff4b1f", // danger: gunfire, hits, enemies
  SIGNAL: "#2de2e6", // technology: light strips, screens, HUD
  // Team colors: characters only, never on world geometry.
  COBALT: "#3170d8", // the blue team (the trooper's armor stripes)
  VIOLET: "#5b3a9e", // the violet team (the assassin's sash)
  BRASS: "#c9a227", // gold trim on characters (thin lines only: it sits near ACID)
  // Container paint: shipping containers only (models/container-*.png). Muted, so the red never
  // reads as HAZARD and the blue never reads as COBALT.
  RUST: "#8e3a2c", // red containers
  RUST_DARK: "#5a2420", // the shadowed sides of their ribs
  NAVY: "#2f4b6e", // blue containers
  NAVY_DARK: "#1d2f47", // the shadowed sides of their ribs
  // The day sky: a morning blue overhead fading to a pale horizon. Sky only, never on anything
  // in the world (the blue is softer than COBALT, so it never reads as a team).
  SKY: "#6fa3d8", // straight up
  SKY_LOW: "#a9c8e6", // a third of the way up
  HORIZON: "#dde6ec", // the horizon, and the day fog
} as const;

export type PaletteName = keyof typeof PALETTE_HEX;

/** The same colors as THREE.Color objects. Shared: clone before modifying. */
export const PALETTE = Object.fromEntries(
  Object.entries(PALETTE_HEX).map(([name, hex]) => [name, new THREE.Color(hex)]),
) as Record<PaletteName, THREE.Color>;
