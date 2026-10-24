import { PALETTE_HEX } from "./palette";
import type { Level } from "./sim/level";

/**
 * The minimap, top right: the level seen from above around you, turned so the way you face is
 * always up, with an N on the rim. Drawn once per map from the level data (any map works), shaded
 * by height: holes dark, the ground mid grey, cover lighter, walls and roofs lightest, raised
 * walkways as outlines.
 *
 * Enemies are not shown, only the sounds they make, each as a mark that fades (PING_SECONDS):
 *
 *   shot   a HAZARD dot where they fired from, at any range (pinned to the rim when far off);
 *   step   a footprint where a footstep was heard (turned the way they walk, left and right
 *          feet in turn), only within STEP_RANGE: a moving enemy leaves a trail;
 *   blast  a HAZARD ring growing out from an explosion (a grenade, a bombardment).
 *
 * That answers "where is he" without being a wallhack: a player who keeps still and quiet does not
 * show. Looks only: nothing here changes the game.
 */

/** How far from you the edge of the minimap is (metres). */
export const MINIMAP_RANGE = 40;
/** The kinds of sound the minimap shows. */
export type PingKind = "shot" | "step" | "blast";
/** How long each kind of mark stays on the minimap (seconds). */
export const PING_SECONDS: Record<PingKind, number> = { shot: 3, step: 2.5, blast: 1.5 };
/** Footsteps farther than this from you are not heard well enough to show (metres). */
export const STEP_RANGE = 25;
/** Size on screen (CSS pixels): it is a circle this wide. */
const SIZE = 190;
/** Detail of the map drawn once per level (pixels per metre). */
const PX_PER_M = 4;
/** Pieces whose bottom is higher than this (skybridges, roofs over the sky) are left off. */
const HIGHEST = 8;

/**
 * Where a world offset (dx, dz from you, metres) lands on the minimap, turned so that the way you
 * face (yaw, as the camera: 0 faces -Z) points up. Returns canvas pixels from the middle, +y down.
 */
export function toMinimap(dx: number, dz: number, yaw: number, pxPerM: number): [number, number] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [(dx * c - dz * s) * pxPerM, (dx * s + dz * c) * pxPerM];
}

interface Ping {
  kind: PingKind;
  x: number;
  z: number;
  age: number;
  /** Footprints: the way they were walking (atan2 of the move along X and Z), and which foot. */
  heading?: number;
  foot?: number;
}

export class Minimap {
  private readonly el = document.getElementById("minimap") as HTMLCanvasElement | null;
  private readonly ctx = this.el?.getContext("2d") ?? null;
  /** The level from above, PX_PER_M per metre, and the world point at its top-left corner. */
  private map: HTMLCanvasElement | null = null;
  private origin = { x: 0, z: 0 };
  private readonly pings: Ping[] = [];

  constructor() {
    if (!this.el) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.el.width = SIZE * dpr;
    this.el.height = SIZE * dpr;
    this.ctx?.scale(dpr, dpr);
  }

  /** Draw a new level from above (call when the map changes). */
  setLevel(level: Level): void {
    this.pings.length = 0;
    const pieces = [...level.boxes, ...level.ramps];
    if (pieces.length === 0) {
      this.map = null;
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const b of pieces) {
      minX = Math.min(minX, b.pos[0] - b.size[0] / 2);
      maxX = Math.max(maxX, b.pos[0] + b.size[0] / 2);
      minZ = Math.min(minZ, b.pos[2] - b.size[2] / 2);
      maxZ = Math.max(maxZ, b.pos[2] + b.size[2] / 2);
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil((maxX - minX) * PX_PER_M);
    canvas.height = Math.ceil((maxZ - minZ) * PX_PER_M);
    const g = canvas.getContext("2d");
    if (!g) return;
    this.origin = { x: minX, z: minZ };
    // Lowest first, so what stands higher is drawn over what it stands on.
    const top = (b: (typeof pieces)[number]) => b.pos[1] + b.size[1] / 2;
    const bottom = (b: (typeof pieces)[number]) => b.pos[1] - b.size[1] / 2;
    const sorted = pieces.filter((b) => bottom(b) <= HIGHEST).sort((a, b) => top(a) - top(b));
    const { INK, GRAPHITE, CONCRETE, HAZE, BONE } = PALETTE_HEX;
    const shade = (y: number) => (y < -0.5 ? GRAPHITE : y < 0.5 ? CONCRETE : y < 4.5 ? HAZE : BONE);
    g.fillStyle = INK;
    g.fillRect(0, 0, canvas.width, canvas.height);
    for (const b of sorted) {
      const x = (b.pos[0] - b.size[0] / 2 - minX) * PX_PER_M;
      const z = (b.pos[2] - b.size[2] / 2 - minZ) * PX_PER_M;
      const w = b.size[0] * PX_PER_M;
      const d = b.size[2] * PX_PER_M;
      // A raised walkway (thin, off the ground): an outline, so the ground under it still shows.
      if (bottom(b) > 1 && b.size[1] < 1.5) {
        g.strokeStyle = HAZE;
        g.lineWidth = 2;
        g.strokeRect(x + 1, z + 1, w - 2, d - 2);
        continue;
      }
      g.fillStyle = shade(top(b));
      g.fillRect(x, z, w, d);
    }
    this.map = canvas;
  }

  /** A sound at (x, z): someone else's shot, footstep, or an explosion. */
  ping(kind: PingKind, x: number, z: number): void {
    this.pings.push({ kind, x, z, age: 0 });
    if (this.pings.length > 64) this.pings.shift();
  }

  /** A footstep at (x, z), walking the way `heading` says, on the left (-1) or right (+1) foot. */
  step(x: number, z: number, heading: number, foot: number): void {
    this.pings.push({ kind: "step", x, z, age: 0, heading, foot });
    if (this.pings.length > 64) this.pings.shift();
  }

  /** Whether a footstep at (x, z) is near enough to (fromX, fromZ) to show. */
  static hears(fromX: number, fromZ: number, x: number, z: number): boolean {
    return Math.hypot(x - fromX, z - fromZ) <= STEP_RANGE;
  }

  /** Per frame: where you are and which way you face; `show` false hides it (menus, offline). */
  update(frameDt: number, show: boolean, x: number, z: number, yaw: number): void {
    for (const p of this.pings) p.age += frameDt;
    for (let i = this.pings.length - 1; i >= 0; i--) {
      const p = this.pings[i] as Ping;
      if (p.age > PING_SECONDS[p.kind]) this.pings.splice(i, 1);
    }
    if (!this.el || !this.ctx) return;
    this.el.style.visibility = show ? "visible" : "hidden";
    if (!show) return;
    const g = this.ctx;
    const r = SIZE / 2;
    const scale = r / MINIMAP_RANGE; // CSS pixels per metre
    const { INK, GRAPHITE, BONE, HAZARD, SIGNAL } = PALETTE_HEX;
    g.save();
    g.clearRect(0, 0, SIZE, SIZE);
    g.beginPath();
    g.arc(r, r, r - 1, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = INK;
    g.fillRect(0, 0, SIZE, SIZE);
    // The level, turned about you so the way you face is up.
    if (this.map) {
      g.save();
      g.translate(r, r);
      g.rotate(yaw);
      g.scale(scale / PX_PER_M, scale / PX_PER_M);
      g.translate(-(x - this.origin.x) * PX_PER_M, -(z - this.origin.z) * PX_PER_M);
      g.imageSmoothingEnabled = false;
      g.drawImage(this.map, 0, 0);
      g.restore();
    }
    // Sounds: each kind its own mark, fading out; held on the rim when out of range.
    for (const p of this.pings) {
      let [px, py] = toMinimap(p.x - x, p.z - z, yaw, scale);
      const far = Math.hypot(px, py);
      const edge = r - 7;
      if (far > edge) [px, py] = [(px / far) * edge, (py / far) * edge];
      const life = p.age / PING_SECONDS[p.kind];
      g.globalAlpha = 1 - life;
      g.beginPath();
      if (p.kind === "shot") {
        g.fillStyle = HAZARD;
        g.arc(r + px, r + py, 4, 0, Math.PI * 2);
        g.fill();
      } else if (p.kind === "step") {
        // A footprint: an oval turned the way they walk, a little to the side of their line.
        const h = p.heading ?? 0;
        const [fx, fy] = toMinimap(Math.sin(h), Math.cos(h), yaw, 1);
        g.save();
        g.translate(r + px, r + py);
        g.rotate(Math.atan2(fx, -fy));
        g.translate((p.foot ?? 1) * 2.6, 0);
        g.beginPath();
        g.ellipse(0, 0, 2.4, 4, 0, 0, Math.PI * 2);
        g.fillStyle = HAZARD;
        g.strokeStyle = INK;
        g.lineWidth = 1.2;
        g.fill();
        g.stroke();
        g.restore();
      } else {
        g.strokeStyle = HAZARD;
        g.lineWidth = 2;
        g.arc(r + px, r + py, 4 + 9 * life, 0, Math.PI * 2);
        g.stroke();
      }
    }
    g.globalAlpha = 1;
    // You: an arrow in the middle, pointing up.
    g.fillStyle = SIGNAL;
    g.strokeStyle = INK;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(r, r - 8);
    g.lineTo(r + 6, r + 6);
    g.lineTo(r, r + 3);
    g.lineTo(r - 6, r + 6);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
    // The rim, and an N where north is.
    g.strokeStyle = GRAPHITE;
    g.lineWidth = 3;
    g.beginPath();
    g.arc(r, r, r - 1.5, 0, Math.PI * 2);
    g.stroke();
    const [nx, ny] = toMinimap(0, -1, yaw, r - 11);
    g.fillStyle = BONE;
    g.font = "700 12px monospace";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("N", r + nx, r + ny);
  }
}
