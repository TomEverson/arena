import * as THREE from "three";

import { type CharacterModel, characterModel, type ModelBone } from "./characterModels";
import { buildKatana } from "./katana";
import { PALETTE } from "./palette";
import { type Brick, buildBrick } from "./rifle";
import { PARAMS, SKILL } from "./sim/params";
import { buildSniper } from "./sniper";
import { buildSpear, SPEAR_PAIR_GAP } from "./spear";

/**
 * Third-person character body: chunky armored humanoid built from boxes and low-poly
 * cylinders, animated in code (visual only). Used for practice dummies today and for
 * other players once they arrive over the network: it only needs a position each frame
 * plus "on the ground?" and "sliding?" (see BodyState); speed and vertical motion are
 * worked out from how far it moved.
 *
 * Each limb hangs from a pivot at its joint, so rotating the pivot swings the limb:
 *
 *   root (feet position, facing)
 *   └─ body (leans for slides, falls on death)
 *      ├─ legs: pivots at the hips
 *      └─ upper (pivot at the hips: lean, bob, flinch)
 *         ├─ shorts, chest, collar, helmet, face, ear discs
 *         └─ arms: pivots at the shoulders
 *
 * Animations are poses blended by weights that fade in and out:
 * ground (idle -> walk -> run by speed), air (rising / falling), slide, plus landing squash,
 * hit flinch, death fall and respawn grow on top. Tune the numbers in the pose functions.
 *
 * Style (spec/art/style-guide.md, Characters): HAZARD armor (enemy), GRAPHITE suit,
 * INK shorts and eyes, BONE face, CONCRETE ear discs with SIGNAL lights.
 */

export interface BodyState {
  /** Feet position (centre of the hitbox footprint, at floor level). */
  x: number;
  y: number;
  z: number;
  onGround: boolean;
  sliding: boolean;
  alive: boolean;
  /** Running along a wall (airborne, but moving like a sprint). */
  wallRunning?: boolean;
  /**
   * Which side the wall is on while wall running: +1 the figure's own +X side, -1 its -X side,
   * 0 or missing when unknown. Only used for looks (the grappling cable).
   */
  wallSide?: number;
  /** Crouched (low and slow, feet planted). */
  crouching?: boolean;
  /** In the middle of a dash. */
  dashing?: boolean;
  /** Aiming down the sights: the rifle comes up to the shoulder. */
  aiming?: boolean;
  /** Carrying the Brick: arms hold it, in every animation. Turning this on plays the draw. */
  armed?: boolean;
  /** Which gun it carries when armed: 0 the rifle, 1 the sniper, 2 the spear launchers (one on each arm). */
  weapon?: number;
  /** In the middle of a melee swing (rising edge starts the animation). */
  meleeing?: boolean;
  /** In the middle of the Assassin's dash cut (rising edge starts the X cut with both blades). */
  slashing?: boolean;
  /** In the Assassin's rolling dive: the body tumbles forward for as long as this is set. */
  rolling?: boolean;
  /** Winding up the rolling dive: the blades are drawn from the hips and raised. */
  divePrep?: boolean;
  /**
   * While `rolling`: about how many seconds until the dive lands, if known. The one full turn
   * is paced by it, so the body comes down feet first.
   */
  diveLeft?: number;
  /** Which way the body faces (radians, the figure's own yaw), instead of toward its movement. */
  yaw?: number;
  /** Where it looks up (+) or down (-), radians (the camera's pitch): the upper body and gun follow. */
  lookPitch?: number;
}

const FLASH_SECONDS = 0.09;
const MELEE_SECONDS = 0.35; // the rifle thrust of a melee swing
// The dash cut, from the press (Tom: "pull the sword out, do the X, dash, unequip", and "at least
// 1 second"): the blades are drawn from the hips and cut an X during the wind-up, are held crossed
// through the dash, then go back on the hips. A new cut in overdrive starts it again.
const CUT_SECONDS = 1;
// The rolling dive, from the press (Tom: "dive, make a slash, land back on feet, full 360"): the
// blades are drawn from the hips and raised during the wind-up; the dive is one full forward
// turn, with both blades cut down across each other part way round; it lands on its feet and
// the blades go back on the hips.
/** How long the full turn takes when nothing says when the dive will land. */
const DIVE_TURN_SECONDS = 0.6;
/** The turn is over this share of the way to the landing, so the feet are under it in time. */
const DIVE_TURN_BY = 0.85;
/** A dive that ends before its turn is complete finishes the turn this fast (seconds a turn). */
const DIVE_FINISH_SECONDS = 0.25;
/** The cut happens between these shares of the turn. */
const DIVE_CUT = [0.4, 0.7] as const;
/** How long the blades take to go back on the hips after a dive, and when they are off the hands. */
const DIVE_SHEATHE_SECONDS = 0.45;
const DIVE_SHEATHED_AT = 0.2;
/** When the dash starts and ends, in seconds from the press. */
const CUT_DASH_AT = SKILL.slashWindup;
const CUT_DASH_END = SKILL.slashWindup + PARAMS.dashDuration;
/** The blades are in the hands (not on the hips) between these two moments. */
const CUT_DRAWN_AT = 0.3 * CUT_DASH_AT;
const CUT_SHEATHED_AT = CUT_DASH_END + 0.2;
const EQUIP_SECONDS = 0.5; // drawing the rifle: arms come up onto it with a little overshoot
const AIR_JUMP_SECONDS = 0.4; // the second jump in the air: knees up, then push off
const SHOT_SECONDS = 0.09; // recoil and muzzle flash after a shot
const FLINCH_DECAY = 10; // per second
const DEATH_SECONDS = 0.6;
const SPAWN_SECONDS = 0.25;
/** The joints (metres). A Blockbench model's bone pivots must sit exactly here (characterModels.ts). */
export const HIP_X = 0.1; // each side of the middle
export const HIP_Y = 0.92;
export const SHOULDER_Y = 0.46; // above the hips
export const HEAD_Y = 0.5; // the neck, above the hips: the head bone of a Blockbench model

/** Speeds (m/s) that shape the ground animation. Movement tops out at runSpeed = 11. */
const WALK_FULL = 3.5; // walk swing reaches full size
const RUN_START = 5; // starts blending from walk into run
const RUN_FULL = 11; // fully running
const WALK_STRIDE = 1.4; // metres per full step cycle when walking
const RUN_STRIDE = 2.6; // ... and when running

/** How fast pose weights fade in and out (per second; higher = snappier). */
const BLEND_RATE = 12;

/** The arms are two bones: shoulder to elbow, elbow to the middle of the fist. */
export const ARM_UPPER = 0.28;
const ARM_FORE = 0.32;
export const SHOULDER_X = 0.2;

/** Where the rifle sits (in the upper body's space) for each way of carrying it. */
interface GunSpot {
  x: number;
  y: number;
  z: number;
  /** Tilt about X: positive points the muzzle down. */
  pitch: number;
}
const GUN_HOLSTER: GunSpot = { x: 0.2, y: 0.02, z: 0.02, pitch: 1.4 }; // slung at the hip
const GUN_LOW: GunSpot = { x: 0.05, y: 0.18, z: 0.12, pitch: 0.1 }; // held low and ready
const GUN_AIM: GunSpot = { x: 0.06, y: 0.4, z: 0.14, pitch: 0 }; // up at the shoulder
/**
 * Scoped with the sniper: the rifle higher and in toward the cheek, so the scope is at the eye;
 * the torso leans in and the head drops onto the stock. It comes up more slowly than a rifle's
 * aim (SCOPE_BLEND_RATE), so others can see it happen.
 */
const GUN_SCOPE: GunSpot = { x: 0.035, y: 0.47, z: 0.18, pitch: 0 };
const SCOPE_LEAN = 0.14; // radians the upper body leans in
const SCOPE_HEAD_DOWN = 0.28; // radians the head tips down onto the stock
const SCOPE_HEAD_CANT = 0.12; // and over toward it
const SCOPE_BLEND_RATE = 6;
/** How much of the look up or down the upper body shows, and the most it shows (radians). */
const LOOK_PITCH_SHARE = 0.7;
const LOOK_PITCH_MAX = 1.1;
const GUN_MELEE: GunSpot = { x: -0.1, y: 0.38, z: 0.2, pitch: 0.9 }; // hanging from the left hand while the right punches
/** The right fist during a punch, in the upper body's space: resting, wound back, struck. */
const FIST_REST = [0.2, 0.16, 0.14] as const;
const FIST_WIND = [0.27, 0.3, -0.02] as const;
const FIST_STRIKE = [0.1, 0.44, 0.58] as const;
/**
 * Looks that wear the grappling rig (a gas tank and a blade on each hip): their melee is a slash
 * with the right blade instead of a punch, and they fire a cable at the wall when wall running.
 * Visual only: the melee hit and the wall run themselves are the same for every look (sim/).
 */
const RIG_LOOKS: readonly CharacterLook[] = ["assassin"];
/** The right hand during a slash, in the upper body's space: at the hip blade, raised high, cut through. */
const SLASH_DRAW = [0.25, -0.02, 0.05] as const;
const SLASH_WIND = [0.3, 0.55, -0.04] as const;
const SLASH_END = [-0.14, 0.12, 0.42] as const;
/** The right hand during the dash cut: up and out to its own side, then down across the body (the left mirrors it: an X). */
const CROSS_WIND = [0.4, 0.36, 0.34] as const;
const CROSS_END = [-0.15, 0.02, 0.46] as const;
/** The blade is in the hand (not on the hip) for this part of the swing. */
const SLASH_DRAWN = [0.13, 0.88] as const;
/** The cable: from the hip tank to a point on the wall up ahead (the figure's own space, metres). */
export const CABLE_FROM = [0.23, 0.91, 0.03] as const;
const CABLE_TO = [0.4, 2.8, 1.8] as const;
const CABLE_SHOOT_SECONDS = 0.12; // to fly out to the wall, and to reel back in
const CABLE_THICKNESS = 0.014;
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const mix3 = (a: readonly number[], b: readonly number[], t: number): [number, number, number] => [
  lerp(a[0] ?? 0, b[0] ?? 0, t),
  lerp(a[1] ?? 0, b[1] ?? 0, t),
  lerp(a[2] ?? 0, b[2] ?? 0, t),
];
/** The right fist during a punch (u = 0..1 through the swing): rest, wind back, strike, return. */
function punchHand(u: number): [number, number, number] {
  if (u < 0.2) return [FIST_REST[0], FIST_REST[1], FIST_REST[2]];
  if (u < 0.4) return mix3(FIST_REST, FIST_WIND, smooth((u - 0.2) / 0.2));
  if (u < 0.55) return mix3(FIST_WIND, FIST_STRIKE, smooth((u - 0.4) / 0.15));
  return mix3(FIST_STRIKE, FIST_REST, smooth((u - 0.55) / 0.45));
}

/**
 * The right hand during a blade slash: reach to the hip and draw, raise the blade high behind the
 * shoulder, cut down and across the body, then put it back on the hip.
 */
function slashHand(u: number): [number, number, number] {
  if (u < 0.15) return mix3(FIST_REST, SLASH_DRAW, smooth(u / 0.15));
  if (u < 0.35) return mix3(SLASH_DRAW, SLASH_WIND, smooth((u - 0.15) / 0.2));
  if (u < 0.5) return mix3(SLASH_WIND, SLASH_END, smooth((u - 0.35) / 0.15));
  return mix3(SLASH_END, SLASH_DRAW, smooth((u - 0.5) / 0.38));
}

/**
 * The right hand during the dash cut, `t` seconds after the press: to the hip to draw, up and
 * out, down across the body (the X) as the wind-up ends, held there through the dash, back to
 * the hip to sheathe, then to rest.
 */
function crossHand(t: number): [number, number, number] {
  const w = CUT_DASH_AT;
  if (t < 0.4 * w) return mix3(FIST_REST, SLASH_DRAW, smooth(t / (0.4 * w)));
  if (t < 0.7 * w) return mix3(SLASH_DRAW, CROSS_WIND, smooth((t - 0.4 * w) / (0.3 * w)));
  if (t < w) return mix3(CROSS_WIND, CROSS_END, smooth((t - 0.7 * w) / (0.3 * w)));
  if (t < CUT_DASH_END) return [CROSS_END[0], CROSS_END[1], CROSS_END[2]];
  if (t < CUT_SHEATHED_AT + 0.05)
    return mix3(CROSS_END, SLASH_DRAW, smooth((t - CUT_DASH_END) / 0.25));
  return mix3(
    SLASH_DRAW,
    FIST_REST,
    smooth((t - CUT_SHEATHED_AT - 0.05) / (CUT_SECONDS - CUT_SHEATHED_AT - 0.05)),
  );
}

/** The right hand during the dive, `u` = 0..1 through its turn: raised, then cut down and across. */
function diveHand(u: number): [number, number, number] {
  return mix3(CROSS_WIND, CROSS_END, smooth((u - DIVE_CUT[0]) / (DIVE_CUT[1] - DIVE_CUT[0])));
}

/** The right hand during the dive's wind-up, `t` seconds after the press: to the hip, then raised. */
function divePrepHand(t: number): [number, number, number] {
  const w = SKILL.rollWindup;
  if (t < 0.4 * w) return mix3(FIST_REST, SLASH_DRAW, smooth(t / (0.4 * w)));
  return mix3(SLASH_DRAW, CROSS_WIND, smooth((t - 0.4 * w) / (0.6 * w)));
}

/** The right hand after a dive, `t` seconds after it ended: back to the hip, then to rest. */
function diveSheatheHand(t: number): [number, number, number] {
  if (t < 0.25) return mix3(CROSS_END, SLASH_DRAW, smooth(t / 0.25));
  return mix3(SLASH_DRAW, FIST_REST, smooth((t - 0.25) / (DIVE_SHEATHE_SECONDS - 0.25)));
}

/** Where each hand grips, in the rifle's own space: the grip, and under the front of the receiver. */
const GRIP_RIGHT = [0, -0.075, 0] as const;
const GRIP_LEFT = [0, -0.07, 0.3] as const;
/** With the spear launchers the left hand holds the left one's grip: the right hand's place, a pair's width over. */
const SPEAR_GRIP_LEFT = [-SPEAR_PAIR_GAP, -0.075, 0] as const;

/** Joint pose that puts a hand at a point. */
export interface ArmSolution {
  /** Rotation of the shoulder group (the arm hangs along -Y when this is the identity). */
  q: THREE.Quaternion;
  /** Elbow bend about X (negative = forearm forward). */
  elbow: number;
}

// Scratch objects, so solving an arm allocates nothing.
const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Vector3();
const _e = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _euler = new THREE.Euler();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _c1 = new THREE.Vector3();
const _c2 = new THREE.Vector3();
const _zAxis = new THREE.Vector3(0, 0, 1);

/**
 * Two-bone arm IK. The shoulder is at (shoulderX, SHOULDER_Y, 0) in the upper body's space; the
 * hand (the middle of the fist) should be at (tx, ty, tz). A target out of reach gets a fully
 * straight arm pointing at it. The elbow bends about its own X axis, and the arm is rolled
 * about the shoulder-to-hand line so the elbow points down and a little outward and back.
 */
export function solveArm(
  shoulderX: number,
  tx: number,
  ty: number,
  tz: number,
  out: ArmSolution,
): ArmSolution {
  _v.set(tx - shoulderX, ty - SHOULDER_Y, tz);
  let d = _v.length();
  const reach = ARM_UPPER + ARM_FORE - 1e-4;
  if (d > reach) {
    _v.multiplyScalar(reach / d);
    d = reach;
  }
  const cosE = Math.min(
    1,
    Math.max(
      -1,
      (d * d - ARM_UPPER * ARM_UPPER - ARM_FORE * ARM_FORE) / (2 * ARM_UPPER * ARM_FORE),
    ),
  );
  const elbow = -Math.acos(cosE);
  // The hand in the shoulder's own frame with the arm hanging: P. Turn P onto the shoulder-to-hand line.
  _p.set(0, -(ARM_UPPER + ARM_FORE * cosE), -ARM_FORE * Math.sin(elbow));
  _c.copy(_v).divideScalar(d || 1);
  const q = _qa.setFromUnitVectors(_p.normalize(), _c);
  // Roll about that line so the elbow lies toward the pole (down, a little out and back).
  _e.set(0, -ARM_UPPER, 0).applyQuaternion(q);
  _pole.set(Math.sign(shoulderX) * 0.3, -1, -0.3);
  _e.addScaledVector(_c, -_e.dot(_c));
  _pole.addScaledVector(_c, -_pole.dot(_c));
  if (_e.lengthSq() > 1e-12 && _pole.lengthSq() > 1e-12) {
    _e.normalize();
    _pole.normalize();
    const angle = Math.atan2(_c.dot(_e.clone().cross(_pole)), _e.dot(_pole));
    _qb.setFromAxisAngle(_c, angle);
    q.premultiply(_qb);
  }
  out.q.copy(q);
  out.elbow = elbow;
  return out;
}

const easeOutBack = (x: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
};

const FLASH_GLOW = new THREE.Color(0x888888);
const NO_GLOW = new THREE.Color(0);
/** Armor glows a little so it reads as solid HAZARD even in shadow (readability rule). */
const HAZARD_GLOW = PALETTE.HAZARD.clone().multiplyScalar(0.4);

/** Every joint value an animation can set. Angles in radians, offsets in metres. */
interface Pose {
  /** Whole body lean (negative = lean back) and offset, used by the slide. */
  bodyPitch: number;
  bodyY: number;
  bodyZ: number;
  /** Upper body lean (positive = forward) and bob. */
  upperPitch: number;
  upperY: number;
  /** Leg swing (negative = foot forward). */
  legL: number;
  legR: number;
  /** Arm swing (negative = hand forward) and spread (left negative / right positive = out). */
  armLX: number;
  armRX: number;
  armLZ: number;
  armRZ: number;
  /** Elbow bend (negative = forearm forward). */
  elbowL: number;
  elbowR: number;
  /** Leg length multiplier (1 = full; the crouch squashes the legs so the feet stay planted). */
  legScale: number;
}

const zeroPose = (): Pose => ({
  bodyPitch: 0,
  bodyY: 0,
  bodyZ: 0,
  upperPitch: 0,
  upperY: 0,
  legL: 0,
  legR: 0,
  armLX: 0,
  armRX: 0,
  armLZ: 0,
  armRZ: 0,
  elbowL: 0,
  elbowR: 0,
  legScale: 1,
});

/** out = a + (b - a) * t, for every joint. */
function blendPose(out: Pose, a: Pose, b: Pose, t: number): Pose {
  for (const k of Object.keys(out) as (keyof Pose)[]) out[k] = a[k] + (b[k] - a[k]) * t;
  return out;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Exponential smoothing factor for one frame. */
const follow = (rate: number, dt: number) => 1 - Math.exp(-dt * rate);
/** Shortest signed difference between two angles, in -PI..PI. */
const angleDelta = (from: number, to: number) =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Place `geo` in `parent` with its centre at (x, y, z), optionally rotated. */
function part(
  parent: THREE.Object3D,
  mat: THREE.Material,
  geo: THREE.BufferGeometry,
  [x, y, z]: [number, number, number],
  [rx, ry, rz]: [number, number, number] = [0, 0, 0],
): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
/** Low-poly (8-sided) tapered cylinder, standing upright: chunky facets once pixelated. */
const tube = (top: number, bottom: number, h: number) =>
  new THREE.CylinderGeometry(top, bottom, h, 8);

/** An empty group placed at a joint; limbs are built hanging down from it. */
function pivot(parent: THREE.Object3D, x: number, y: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, 0);
  parent.add(g);
  return g;
}

/** The characters there are: each is a different set of parts on the same joints. */
export type CharacterLook = "trooper" | "assassin" | "dummy";

/** The look of each hero, by its HeroKinds value. */
export const HERO_LOOKS: readonly CharacterLook[] = ["trooper", "assassin"];
/** The heroes a player can choose, by HeroKinds value. */
export const HERO_NAMES: readonly string[] = ["Trooper", "Assassin"];

type Materials = Record<"armor" | "suit" | "ink" | "face" | "metal" | "light", THREE.Material>;
interface Limbs {
  legs: [THREE.Group, THREE.Group];
  upper: THREE.Group;
  arms: [THREE.Group, THREE.Group];
  elbows: [THREE.Group, THREE.Group];
}

export class CharacterBody {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly upper: THREE.Group;
  private readonly legs: [THREE.Group, THREE.Group];
  private readonly arms: [THREE.Group, THREE.Group];
  private readonly elbows: [THREE.Group, THREE.Group];
  private readonly materials: {
    mat: THREE.MeshLambertMaterial;
    color: THREE.Color;
    glow: THREE.Color;
  }[] = [];

  // Animation state.
  private flashT = 0;
  private flinch = 0;
  private phase = 0;
  private speed = 0;
  private vy = 0;
  private yaw = 0;
  private lastX = 0;
  private lastY = 0;
  private lastZ = 0;
  private started = false;
  private wasAlive = true;
  private deadFor = 0;
  private aliveFor = SPAWN_SECONDS;
  private time: number;
  private airW = 0;
  private slideW = 0;
  private wallW = 0;
  private crouchW = 0;
  private dashW = 0;
  private aimW = 0;
  /** How far into the sniper's scoped pose (0..1). */
  private scopeW = 0;
  /** The head's joint (Blockbench models only; the box-built bodies have their head on the upper body). */
  private headPivot: THREE.Group | null = null;
  /** 0 = the rifle is slung and the arms are free; 1 = both hands on it (overshoots when drawing). */
  private holdW = 0;
  private equipT = 0;
  /** 0 = not swinging; 0..1 = how far through a melee swing. */
  private meleeT = 0;
  private wasMeleeing = false;
  private wasSlashing = false;
  private wasRolling = false;
  /** Where the rolling dive's animation is: 0 none, 1 wind-up, 2 diving, 3 putting the blades away. */
  private divePhase = 0;
  /** Seconds spent in that phase, and (in the wind-up) seconds since the wind-up was last shown. */
  private diveClock = 0;
  private diveGap = 0;
  /** How far round the rolling dive's tumble has got (radians). */
  private tumble = 0;
  /** How far through the dash cut it is, 0..1 (0 = not cutting). */
  private cutT = 0;
  /** The Assassin's two blades, one in each hand (other looks have none). */
  private readonly blades: THREE.Mesh[] = [];
  /** A Blockbench model's blades sheathed on the hips: put away while the blades are in the hands. */
  private readonly hipBlades: THREE.Object3D[] = [];
  private wasArmed = false;
  private armInit = false;
  private firstPerson = false;
  private readonly ik: ArmSolution = { q: new THREE.Quaternion(), elbow: 0 };
  /** The solved shoulder rotations for the two hands, and how much of them to use. */
  private readonly handQ: [THREE.Quaternion, THREE.Quaternion] = [
    new THREE.Quaternion(),
    new THREE.Quaternion(),
  ];
  private handMixL = 0;
  private handMixR = 0;
  /** 0 = not air jumping; 0..1 = how far through the second jump it is. */
  private airJumpT = 0;
  private shootT = 0;
  private prevRawVy = 0;
  private readonly gun = new THREE.Group();
  private readonly muzzleFlash: THREE.Mesh;
  private readonly brick: Brick;
  private readonly sniper: Brick;
  /** The spear launchers: a pair, the right arm's at the grip and the left arm's beside it. */
  private readonly spear: Brick;
  private lastWeapon = 0;
  /** Helmet, face, ears, neck and collar: hidden in first person, where the camera sits inside the head. */
  private readonly headParts: THREE.Mesh[] = [];
  /** The Blockbench model this look is built from, if any, and its meshes (for the hit flash). */
  private readonly model: CharacterModel | undefined;
  /** Wears the grappling rig (RIG_LOOKS): slashes with a blade, fires a cable on wall runs. */
  private readonly rig: boolean;
  /** The blade in the right hand during a slash, and the one sheathed on the hip (a model part). */
  private readonly handBlade = new THREE.Group();
  private hipBlade: THREE.Object3D | null = null;
  private readonly cable: THREE.Mesh;
  /** 0 = reeled in; 1 = out at the wall. */
  private cableT = 0;
  private cableSide = 1;
  private readonly modelMeshes: THREE.Mesh[] = [];
  private flashing = false;
  private airTime = 0;
  private land = 0;
  private readonly ground = zeroPose();
  private readonly air = zeroPose();
  private readonly slide = zeroPose();
  private readonly wall = zeroPose();
  private readonly crouch = zeroPose();
  private readonly dash = zeroPose();
  private readonly pose = zeroPose();

  /**
   * `seed` offsets the idle animation so several characters don't breathe in sync; `look` picks
   * which character it is (the parts only: joints, hitbox and animations are shared).
   */
  constructor(scene: THREE.Scene, seed = 0, look: CharacterLook = "trooper") {
    this.time = seed * 1.7;
    const material = (color: THREE.Color, glow = NO_GLOW) => {
      const m = {
        mat: new THREE.MeshLambertMaterial({ color, emissive: glow, flatShading: true }),
        color,
        glow,
      };
      this.materials.push(m);
      return m.mat;
    };
    const armor = material(PALETTE.HAZARD, HAZARD_GLOW);
    const suit = material(PALETTE.GRAPHITE);
    const ink = material(PALETTE.INK);
    const face = material(PALETTE.BONE);
    const metal = material(PALETTE.CONCRETE);
    const light = material(PALETTE.SIGNAL, PALETTE.SIGNAL);

    // The figure faces +Z in its own space; `root.rotation.y` turns it.
    this.root.add(this.body);

    // A Blockbench model when one is loaded for this look (characterModels.ts), else the code-built parts.
    this.model = characterModel(look);
    const mats = { armor, suit, ink, face, metal, light };
    const limbs = this.model
      ? this.buildFromModel(this.model)
      : look === "assassin"
        ? this.buildAssassin(mats)
        : look === "dummy"
          ? this.buildDummy(mats)
          : this.buildTrooper(mats);
    this.legs = limbs.legs;
    this.upper = limbs.upper;
    this.arms = limbs.arms;
    this.elbows = limbs.elbows;
    const upper = this.upper;

    // The rifle: slung at the hip while walking, up at the shoulder when aiming.
    const gun = this.gun;
    upper.add(gun);
    // The Brick (rifle.ts) is built facing -Z; turn it to face +Z with the grip at the origin.
    this.brick = buildBrick();
    this.brick.root.rotation.y = Math.PI;
    this.brick.root.position.z = -0.1;
    gun.add(this.brick.root);
    this.sniper = buildSniper();
    this.sniper.root.rotation.y = Math.PI;
    this.sniper.root.position.z = -0.1;
    this.sniper.root.visible = false;
    gun.add(this.sniper.root);
    // (Turned round like the others, so its left launcher is built on the other side.)
    this.spear = buildSpear(SPEAR_PAIR_GAP);
    this.spear.root.rotation.y = Math.PI;
    this.spear.root.position.z = -0.1;
    this.spear.root.visible = false;
    gun.add(this.spear.root);
    this.muzzleFlash = part(
      gun,
      new THREE.MeshBasicMaterial({ color: PALETTE.HAZARD }),
      box(0.12, 0.12, 0.14),
      [0, 0.012, 0.76],
    );
    this.muzzleFlash.visible = false;

    // The grappling rig's moving parts: a blade for the right hand and a steel cable.
    this.rig = RIG_LOOKS.includes(look);
    const blade = this.handBlade;
    this.elbows[1].add(blade);
    blade.position.set(0, -ARM_FORE, 0.01); // in the fist
    blade.rotation.x = -0.5; // angled forward, out of the fist
    // A katana (katana.ts) pointing down out of the fist, its edge forward.
    const drawn = buildKatana();
    drawn.position.set(0, -0.05, 0);
    drawn.rotation.x = -Math.PI / 2;
    blade.add(drawn);
    blade.visible = false;
    if (this.rig) {
      // A blade in each hand, edge forward (hidden until the blades are what is held). Built here,
      // not with the body, so a Blockbench model gets them too.
      for (const elbow of this.elbows) {
        const held = buildKatana();
        held.position.set(0, -ARM_FORE, 0.05);
        held.rotation.y = Math.PI; // the katana points -Z; the body faces +Z
        elbow.add(held);
        held.visible = false;
        this.blades.push(held);
      }
    }
    this.cable = part(this.root, ink, box(1, 1, 1), [0, 0, 0]);
    this.cable.visible = false;

    scene.add(this.root);
  }

  /**
   * A Blockbench model: each bone's parts go onto the matching code joint (the bones' pivots are
   * the joints, so the parts keep their positions). The `head` bone's parts hang from the upper
   * body and are hidden in first person.
   */
  private buildFromModel(model: CharacterModel): Limbs {
    const attach = (parent: THREE.Object3D, bone: ModelBone) => {
      for (const mesh of model.parts[bone]) {
        const m = mesh.clone(); // shares the geometry and material
        parent.add(m);
        if (m.name === "blade_r") this.hipBlade = m; // drawn into the hand for a slash
        if (m.name === "blade_l" || m.name === "blade_r") this.hipBlades.push(m);
        this.modelMeshes.push(m);
        if (bone === "head") this.headParts.push(m);
      }
    };
    const legs = (["l", "r"] as const).map((side, i) => {
      const hip = pivot(this.body, (i === 0 ? -1 : 1) * HIP_X, HIP_Y);
      attach(hip, `hip_${side}`);
      return hip;
    }) as [THREE.Group, THREE.Group];
    const upper = pivot(this.body, 0, HIP_Y);
    attach(upper, "upper");
    this.headPivot = pivot(upper, 0, HEAD_Y);
    attach(this.headPivot, "head");
    const elbows: THREE.Group[] = [];
    const arms = (["l", "r"] as const).map((side, i) => {
      const shoulder = pivot(upper, (i === 0 ? -1 : 1) * SHOULDER_X, SHOULDER_Y);
      attach(shoulder, `shoulder_${side}`);
      const elbow = pivot(shoulder, 0, -ARM_UPPER);
      attach(elbow, `elbow_${side}`);
      elbows.push(elbow);
      return shoulder;
    }) as [THREE.Group, THREE.Group];
    return { legs, upper, arms, elbows: elbows as [THREE.Group, THREE.Group] };
  }

  /**
   * The trooper: chunky armor, a big round helmet with a face and ear discs, flared boots,
   * heavy forearms and fists.
   */
  private buildTrooper(m: Materials): Limbs {
    const { armor, suit, ink, face, metal, light } = m;
    // Legs: slim thigh, big flared boot with a toe cap (feet touch y = 0).
    const legs = [-1, 1].map((side) => {
      const hip = pivot(this.body, side * 0.1, HIP_Y);
      part(hip, suit, tube(0.055, 0.05, 0.36), [0, -0.18, 0]); // thigh
      part(hip, ink, tube(0.105, 0.105, 0.03), [0, -0.46, 0]); // boot rim
      part(hip, armor, tube(0.1, 0.12, 0.46), [0, -0.69, 0]); // boot
      part(hip, armor, box(0.19, 0.14, 0.14), [0, -0.85, 0.11]); // toe cap
      return hip;
    }) as [THREE.Group, THREE.Group];

    // Upper body, measured from the hips.
    const upper = pivot(this.body, 0, HIP_Y);
    part(upper, ink, box(0.3, 0.16, 0.21), [0, 0, 0]); // shorts
    part(upper, armor, box(0.3, 0.42, 0.2), [0, 0.29, 0]); // chest
    this.headParts.push(part(upper, suit, box(0.32, 0.08, 0.21), [0, 0.48, 0])); // collar
    this.headParts.push(part(upper, ink, tube(0.05, 0.05, 0.06), [0, 0.54, 0])); // neck

    // Big round helmet: wide rather than tall, so it stays inside the head hitbox (1.5..1.8 m).
    const helmet = part(upper, armor, new THREE.SphereGeometry(0.16, 8, 6), [0, 0.73, -0.01]);
    this.headParts.push(helmet);
    helmet.scale.set(1.18, 0.9, 1.05); // wider than the body, like a big-headed hero
    this.headParts.push(part(upper, face, box(0.2, 0.13, 0.06), [0, 0.7, 0.13])); // face, set into the helmet
    for (const side of [-1, 1]) {
      this.headParts.push(part(upper, ink, box(0.045, 0.065, 0.01), [side * 0.05, 0.715, 0.162])); // eye
      // Ear disc with a SIGNAL light (technology).
      this.headParts.push(
        part(upper, metal, tube(0.06, 0.06, 0.04), [side * 0.19, 0.72, 0], [0, 0, Math.PI / 2]),
      );
      this.headParts.push(
        part(upper, light, tube(0.028, 0.028, 0.012), [side * 0.213, 0.72, 0], [0, 0, Math.PI / 2]),
      );
    }

    // Arms: slim upper arm, then an elbow, chunky forearm and fist (outer edge 0.285 m: inside
    // the 0.3 hitbox). Two bones, so the hands can reach the rifle.
    const elbows: THREE.Group[] = [];
    const arms = [-1, 1].map((side) => {
      const shoulder = pivot(upper, side * SHOULDER_X, SHOULDER_Y);
      part(shoulder, suit, tube(0.045, 0.04, ARM_UPPER), [0, -ARM_UPPER / 2, 0]); // upper arm
      const elbow = pivot(shoulder, 0, -ARM_UPPER);
      part(elbow, armor, tube(0.072, 0.085, ARM_FORE - 0.06), [
        0,
        -(ARM_FORE - 0.06) / 2 - 0.02,
        0,
      ]); // forearm
      part(elbow, armor, box(0.12, 0.11, 0.13), [0, -ARM_FORE, 0.01]); // fist
      elbows.push(elbow);
      return shoulder;
    }) as [THREE.Group, THREE.Group];
    return { legs, upper, arms, elbows: elbows as [THREE.Group, THREE.Group] };
  }

  /**
   * The assassin: the fast one, built like a runner. Clean BONE plates over a dark suit, a wide
   * chest tapering to a narrow waist, strong thighs and light greaves, a low sleek helmet with
   * swept-back fins and a slanted HAZARD visor, and a HAZARD scarf whose tail hangs down the
   * back: the scarf is the silhouette you recognise it by, and with the visor and the ankle and
   * wrist bands it is what marks it as an enemy.
   * Same joints and the same hitbox as the trooper: only the parts differ.
   */
  private buildAssassin(m: Materials): Limbs {
    const { armor, suit, ink, face: plate, light } = m;

    // Legs: a strong thigh with a plate on the outside, a dark knee, a light greave, a low boot
    // with a toe (feet touch y = 0).
    const legs = [-1, 1].map((side) => {
      const hip = pivot(this.body, side * 0.095, HIP_Y);
      part(hip, suit, tube(0.078, 0.058, 0.4), [0, -0.2, 0]); // thigh
      part(hip, plate, box(0.03, 0.24, 0.1), [side * 0.07, -0.19, 0], [0, 0, side * 0.07]); // thigh plate
      part(hip, ink, tube(0.06, 0.06, 0.07), [0, -0.43, 0]); // knee
      part(hip, plate, box(0.07, 0.09, 0.04), [0, -0.43, 0.05]); // knee cap
      part(hip, plate, tube(0.062, 0.048, 0.34), [0, -0.63, 0]); // greave
      part(hip, armor, tube(0.055, 0.055, 0.035), [0, -0.8, 0]); // ankle band
      part(hip, ink, box(0.1, 0.1, 0.16), [0, -0.87, 0.01]); // boot
      part(hip, ink, box(0.09, 0.06, 0.1), [0, -0.89, 0.13]); // toe
      return hip;
    }) as [THREE.Group, THREE.Group];

    // Upper body, measured from the hips: hips, a narrow waist, ribs, and a wide chest.
    const upper = pivot(this.body, 0, HIP_Y);
    part(upper, ink, box(0.26, 0.13, 0.18), [0, 0, 0]); // hips
    part(upper, ink, box(0.28, 0.04, 0.2), [0, 0.07, 0]); // belt
    part(upper, light, box(0.05, 0.03, 0.012), [0, 0.07, 0.102]); // buckle light
    part(upper, suit, box(0.2, 0.12, 0.15), [0, 0.14, 0]); // waist
    part(upper, suit, box(0.25, 0.12, 0.17), [0, 0.25, 0]); // ribs
    part(upper, suit, box(0.33, 0.17, 0.19), [0, 0.385, 0]); // chest
    // Chest plate: two BONE halves with a dark line between them, and one plate across the upper back.
    for (const side of [-1, 1])
      part(upper, plate, box(0.135, 0.15, 0.02), [side * 0.078, 0.385, 0.1]);
    part(upper, plate, box(0.26, 0.12, 0.02), [0, 0.4, -0.1]);
    // Shoulder caps.
    for (const side of [-1, 1])
      part(upper, plate, tube(0.045, 0.065, 0.07), [side * 0.2, 0.485, 0]);

    // The scarf: a HAZARD wrap round the neck and a tail in two pieces down the back.
    this.headParts.push(part(upper, armor, box(0.25, 0.085, 0.22), [0, 0.5, 0])); // wrap
    this.headParts.push(part(upper, armor, box(0.11, 0.05, 0.06), [0.07, 0.5, 0.125])); // knot at the front
    part(upper, armor, box(0.1, 0.24, 0.03), [-0.05, 0.37, -0.135], [0.25, 0, 0.08]); // tail, upper
    part(upper, armor, box(0.085, 0.2, 0.025), [-0.065, 0.17, -0.175], [0.12, 0, 0.12]); // tail, lower
    this.headParts.push(part(upper, ink, tube(0.045, 0.045, 0.05), [0, 0.56, 0])); // neck

    // The helmet: a low BONE shell, wider than tall (it stays inside the head hitbox, 1.5..1.8 m),
    // with a dark face, a HAZARD visor of two slits slanting down to the middle, and a fin swept
    // back from each side.
    const shell = part(upper, plate, new THREE.SphereGeometry(0.15, 8, 6), [0, 0.725, -0.015]);
    shell.scale.set(1.05, 0.95, 1.1);
    this.headParts.push(shell);
    this.headParts.push(part(upper, ink, box(0.21, 0.15, 0.08), [0, 0.7, 0.1])); // face
    for (const side of [-1, 1]) {
      this.headParts.push(
        part(
          upper,
          armor,
          box(0.085, 0.026, 0.012),
          [side * 0.05, 0.725, 0.143],
          [0, 0, side * 0.32],
        ),
      ); // visor slit
      this.headParts.push(
        part(upper, plate, box(0.02, 0.07, 0.17), [side * 0.155, 0.76, -0.07], [0.45, 0, 0]),
      ); // fin
    }

    // Arms: a slim upper arm, a BONE gauntlet with a HAZARD wrist band, a dark glove. Two bones,
    // the same lengths as the trooper's, so the hands reach the rifle the same way.
    const elbows: THREE.Group[] = [];
    const arms = [-1, 1].map((side) => {
      const shoulder = pivot(upper, side * SHOULDER_X, SHOULDER_Y);
      part(shoulder, suit, tube(0.048, 0.04, ARM_UPPER), [0, -ARM_UPPER / 2, 0]); // upper arm
      const elbow = pivot(shoulder, 0, -ARM_UPPER);
      part(elbow, plate, tube(0.047, 0.058, 0.2), [0, -0.12, 0]); // gauntlet
      part(elbow, armor, tube(0.06, 0.06, 0.03), [0, -0.235, 0]); // wrist band
      part(elbow, ink, box(0.095, 0.1, 0.11), [0, -ARM_FORE, 0.01]); // glove
      elbows.push(elbow);
      return shoulder;
    }) as [THREE.Group, THREE.Group];
    return { legs, upper, arms, elbows: elbows as [THREE.Group, THREE.Group] };
  }

  /**
   * The dummy: the base model. A plain jointed mannequin with nothing on it, for practice targets
   * and for trying things out (a new animation, a hitbox change, a new look started from it).
   * BONE segments with dark joints, so each bone and the way it moves is easy to read, and the
   * two hit zones marked in HAZARD: a band round the head (the headshot zone) and a target on the
   * chest. Same joints and the same hitbox as every other look.
   */
  private buildDummy(m: Materials): Limbs {
    const { armor: mark, ink, face: shell, metal } = m;
    /** A dark disc at a joint, its axis along X (the way the knees and elbows hinge). */
    const joint = (parent: THREE.Object3D, r: number, y: number) =>
      part(parent, ink, tube(r, r, r * 2.2), [0, y, 0], [0, 0, Math.PI / 2]);

    const legs = [-1, 1].map((side) => {
      const hip = pivot(this.body, side * 0.095, HIP_Y);
      joint(hip, 0.06, -0.02);
      part(hip, shell, tube(0.068, 0.056, 0.34), [0, -0.22, 0]); // thigh
      joint(hip, 0.05, -0.43);
      part(hip, shell, tube(0.054, 0.044, 0.34), [0, -0.64, 0]); // shin
      part(hip, metal, box(0.1, 0.08, 0.23), [0, -0.88, 0.04]); // foot
      return hip;
    }) as [THREE.Group, THREE.Group];

    const upper = pivot(this.body, 0, HIP_Y);
    part(upper, metal, box(0.27, 0.13, 0.18), [0, 0, 0]); // pelvis
    part(upper, ink, tube(0.075, 0.085, 0.1), [0, 0.115, 0]); // waist joint
    part(upper, shell, box(0.3, 0.36, 0.19), [0, 0.345, 0]); // torso
    // The chest target: a ring and a dot.
    const flat: [number, number, number] = [Math.PI / 2, 0, 0];
    part(upper, mark, tube(0.075, 0.075, 0.012), [0, 0.37, 0.097], flat);
    part(upper, shell, tube(0.05, 0.05, 0.012), [0, 0.37, 0.101], flat);
    part(upper, mark, tube(0.022, 0.022, 0.012), [0, 0.37, 0.105], flat);
    this.headParts.push(part(upper, ink, tube(0.045, 0.05, 0.07), [0, 0.56, 0])); // neck

    // The head: a plain drum inside the head hitbox (1.5..1.8 m), with the band that marks it
    // and a cross on the face so you can tell which way it is looking.
    this.headParts.push(part(upper, shell, tube(0.115, 0.125, 0.25), [0, 0.725, 0]));
    this.headParts.push(part(upper, mark, tube(0.128, 0.13, 0.04), [0, 0.76, 0]));
    this.headParts.push(part(upper, ink, box(0.09, 0.016, 0.01), [0, 0.68, 0.119]));
    this.headParts.push(part(upper, ink, box(0.016, 0.09, 0.01), [0, 0.68, 0.119]));

    const elbows: THREE.Group[] = [];
    const arms = [-1, 1].map((side) => {
      const shoulder = pivot(upper, side * SHOULDER_X, SHOULDER_Y);
      joint(shoulder, 0.05, 0);
      part(shoulder, shell, tube(0.046, 0.04, ARM_UPPER - 0.08), [0, -ARM_UPPER / 2, 0]); // upper arm
      const elbow = pivot(shoulder, 0, -ARM_UPPER);
      joint(elbow, 0.042, 0);
      part(elbow, shell, tube(0.04, 0.046, 0.2), [0, -0.15, 0]); // forearm
      part(elbow, metal, box(0.085, 0.09, 0.1), [0, -ARM_FORE, 0.01]); // hand
      elbows.push(elbow);
      return shoulder;
    }) as [THREE.Group, THREE.Group];
    return { legs, upper, arms, elbows: elbows as [THREE.Group, THREE.Group] };
  }

  /**
   * Make this the player's own body: seen from inside, so the head, the arms and the rifle are
   * hidden (the first-person viewmodel supplies the arms and the rifle). What is left is the
   * torso and legs you see when you look down, with every pose the body has.
   */
  setFirstPerson(on: boolean): void {
    for (const m of this.headParts) m.visible = !on;
    for (const a of this.arms) a.visible = !on;
    this.firstPerson = on;
    this.gun.visible = false;
  }

  /** Fired a shot: recoil and a muzzle flash for a moment (raises the rifle too). */
  shoot(): void {
    this.shootT = 1;
    this.brick.shoot();
    this.sniper.shoot();
    this.spear.shoot();
  }

  /** Got shot: flash BONE and flinch. */
  hit(): void {
    this.flashT = FLASH_SECONDS;
    this.flinch = 1;
  }

  /**
   * Per frame. `viewer` is the camera position: a character standing still turns to face it.
   * (Real players will later pass their look direction instead.)
   */
  update(s: BodyState, dt: number, viewer: THREE.Vector3): void {
    if (dt <= 0) return;
    this.time += dt;

    // Life cycle: fall over when killed, grow back when respawned.
    if (!this.started || (!this.wasAlive && s.alive)) {
      this.started = true;
      if (s.alive && this.wasAlive === false) this.aliveFor = 0;
      this.lastX = s.x; // don't count a spawn teleport as movement
      this.lastY = s.y;
      this.lastZ = s.z;
    }
    if (this.wasAlive && !s.alive) this.deadFor = 0;
    this.wasAlive = s.alive;
    if (s.alive) this.aliveFor += dt;
    else this.deadFor += dt;
    this.root.visible = s.alive || this.deadFor < DEATH_SECONDS;
    if (!this.root.visible) return;

    // Movement since last frame. Positions only change on sim ticks, so smooth the speeds.
    const dx = s.x - this.lastX;
    const dz = s.z - this.lastZ;
    const dist = Math.hypot(dx, dz);
    this.speed += (dist / dt - this.speed) * follow(10, dt);
    const rawVy = (s.y - this.lastY) / dt;
    this.vy += (rawVy - this.vy) * follow(10, dt);
    this.lastX = s.x;
    this.lastY = s.y;
    this.lastZ = s.z;

    // Facing: the way it's moving, otherwise toward the viewer.
    const moving = s.alive && this.speed > 0.5 && dist > 1e-4;
    const targetYaw = moving ? Math.atan2(dx, dz) : Math.atan2(viewer.x - s.x, viewer.z - s.z);
    if (s.alive && s.yaw !== undefined) this.yaw = s.yaw;
    else if (s.alive) this.yaw += angleDelta(this.yaw, targetYaw) * follow(10, dt);
    this.root.position.set(s.x, s.y, s.z);
    // The dash cut: the blades are drawn, cut an X, are held through the dash and put away.
    if (s.slashing && !this.wasSlashing) this.cutT = 1e-6;
    this.wasSlashing = !!s.slashing;
    if (this.cutT > 0)
      this.cutT = this.cutT + dt / CUT_SECONDS >= 1 ? 0 : this.cutT + dt / CUT_SECONDS;
    this.root.rotation.y = this.yaw;
    // The rolling dive: one full turn forward about the middle of the body, paced so that it is
    // complete just before the landing (feet first). A dive that ends sooner finishes the turn
    // quickly instead of snapping upright.
    const TURN = Math.PI * 2;
    if (s.rolling) {
      if (!this.wasRolling) this.tumble = 0;
      const rest = TURN - this.tumble;
      if (rest > 0) {
        const rate =
          s.diveLeft !== undefined
            ? rest / Math.max(s.diveLeft * DIVE_TURN_BY, dt)
            : TURN / DIVE_TURN_SECONDS;
        this.tumble = Math.min(TURN, this.tumble + rate * dt);
      }
    } else if (this.tumble > 0) {
      this.tumble += (TURN / DIVE_FINISH_SECONDS) * dt;
      if (this.tumble >= TURN) this.tumble = 0;
    }
    this.wasRolling = !!s.rolling;
    this.root.rotation.x = this.tumble;
    if (this.tumble !== 0) {
      // Turn about the hips, not the feet: move the root so the hips stay where they are.
      const up = HIP_Y * (1 - Math.cos(this.tumble));
      const back = -HIP_Y * Math.sin(this.tumble);
      this.root.position.y += up;
      this.root.position.x += Math.sin(this.yaw) * back;
      this.root.position.z += Math.cos(this.yaw) * back;
    }
    // The blades show in the hands when they are what is held, and during a dash cut or a dive.
    // The dive's wind-up, the dive, then the blades going away. (Between the wind-up and the dive
    // a frame may show neither: wait a moment before taking the wind-up as called off.)
    this.diveClock += dt;
    if (s.rolling) {
      if (this.divePhase !== 2) this.diveClock = 0;
      this.divePhase = 2;
    } else if (this.divePhase === 2) {
      this.divePhase = 3;
      this.diveClock = 0;
    } else if (s.divePrep) {
      if (this.divePhase !== 1) this.diveClock = 0;
      this.divePhase = 1;
      this.diveGap = 0;
    } else if (this.divePhase === 1) {
      this.diveGap += dt;
      if (this.diveGap > 0.12) {
        this.divePhase = 3;
        this.diveClock = 0;
      }
    } else if (this.divePhase === 3 && this.diveClock >= DIVE_SHEATHE_SECONDS) {
      this.divePhase = 0;
    }
    const diveDrawn =
      (this.divePhase === 1 && this.diveClock > 0.3 * SKILL.rollWindup) ||
      this.divePhase === 2 ||
      (this.divePhase === 3 && this.diveClock < DIVE_SHEATHED_AT);
    const cutAt = this.cutT * CUT_SECONDS;
    const cutDrawn = this.cutT > 0 && cutAt > CUT_DRAWN_AT && cutAt < CUT_SHEATHED_AT;
    const bladesOut = cutDrawn || diveDrawn || (s.alive && s.armed === false);
    for (const b of this.blades) b.visible = bladesOut && !this.firstPerson;

    // Pose weights fade toward the current state.
    const wallRun = s.alive && s.wallRunning === true;
    const inAir = s.alive && !s.onGround && !s.sliding && !wallRun;
    this.airW += ((inAir ? 1 : 0) - this.airW) * follow(BLEND_RATE, dt);
    this.slideW += ((s.alive && s.sliding ? 1 : 0) - this.slideW) * follow(BLEND_RATE, dt);
    this.wallW += ((wallRun ? 1 : 0) - this.wallW) * follow(BLEND_RATE, dt);
    if (inAir) this.airTime += dt;
    else {
      if (this.airTime > 0.15) this.land = 1; // touched down after a real jump: squash
      this.airTime = 0;
    }
    this.land = Math.max(0, this.land - dt * 5);

    // Double jump: a sudden upward kick while already in the air starts the second jump.
    if (inAir && this.airTime > 0.12 && rawVy - this.prevRawVy > 5 && this.airJumpT === 0) {
      this.airJumpT = 1e-6;
    }
    this.prevRawVy = rawVy;
    if (!inAir || !s.alive) this.airJumpT = 0;
    else if (this.airJumpT > 0)
      this.airJumpT =
        this.airJumpT + dt / AIR_JUMP_SECONDS >= 1 ? 0 : this.airJumpT + dt / AIR_JUMP_SECONDS;

    const crouching = s.alive && s.crouching === true && !s.sliding;
    this.crouchW += ((crouching ? 1 : 0) - this.crouchW) * follow(BLEND_RATE, dt);
    this.dashW += ((s.alive && s.dashing ? 1 : 0) - this.dashW) * follow(BLEND_RATE * 1.5, dt);
    this.shootT = Math.max(0, this.shootT - dt / SHOT_SECONDS);
    // The rifle: draw it when armed turns on; the arms follow its hold weight.
    const armed = s.armed === true;
    if (!armed) this.equipT = 0;
    if (!this.armInit) {
      this.armInit = true;
      this.holdW = armed ? 1 : 0; // already carrying it when first seen: no draw
    } else if (armed && !this.wasArmed) {
      this.equipT = 1e-6;
      this.holdW = 0;
    }
    // Taking out a different gun while armed draws it again.
    const weapon = s.weapon === 1 || s.weapon === 2 ? s.weapon : 0;
    if (armed && this.wasArmed && weapon !== this.lastWeapon) {
      this.equipT = 1e-6;
      this.holdW = 0;
    }
    this.lastWeapon = weapon;
    this.brick.root.visible = weapon === 0;
    this.sniper.root.visible = weapon === 1;
    this.spear.root.visible = weapon === 2;
    this.wasArmed = armed;
    if (this.equipT > 0) {
      this.equipT += dt / EQUIP_SECONDS;
      if (this.equipT >= 1) {
        this.equipT = 0;
        this.holdW = 1;
      } else this.holdW = easeOutBack(this.equipT);
    } else {
      this.holdW += ((armed ? 1 : 0) - this.holdW) * follow(BLEND_RATE, dt);
    }
    const meleeing = s.meleeing === true;
    if (meleeing && !this.wasMeleeing) this.meleeT = 1e-6;
    this.wasMeleeing = meleeing;
    if (this.meleeT > 0)
      this.meleeT = this.meleeT + dt / MELEE_SECONDS >= 1 ? 0 : this.meleeT + dt / MELEE_SECONDS;
    const aiming = s.alive && armed && (s.aiming === true || this.shootT > 0);
    this.aimW += ((aiming ? 1 : 0) - this.aimW) * follow(BLEND_RATE, dt);
    // Scoping with the sniper (aiming, not just the moment after a shot).
    const scoping = s.alive && armed && s.aiming === true && this.lastWeapon === 1;
    this.scopeW += ((scoping ? 1 : 0) - this.scopeW) * follow(SCOPE_BLEND_RATE, dt);

    // Walk/run cycle advances with distance, so feet keep pace with the ground.
    const runW = clamp01((this.speed - RUN_START) / (RUN_FULL - RUN_START));
    if ((s.onGround && !s.sliding) || wallRun)
      this.phase += (dist / lerp(WALK_STRIDE, RUN_STRIDE, runW)) * Math.PI * 2;

    this.groundPose(runW);
    this.airPose();
    this.slidePose();
    this.wallPose();
    this.crouchPose();
    this.dashPose();
    const p = blendPose(this.pose, this.ground, this.air, this.airW);
    blendPose(p, p, this.slide, this.slideW);
    blendPose(p, p, this.wall, this.wallW);
    blendPose(p, p, this.crouch, this.crouchW);
    blendPose(p, p, this.dash, this.dashW);

    // Second jump in the air: sink a little with the knees pulled up, then drive off and
    // stretch out with the arms thrown up, like jumping again from nothing.
    if (this.airJumpT > 0) {
      const u = this.airJumpT;
      const bump = (from: number, to: number) =>
        u <= from || u >= to ? 0 : Math.sin((Math.PI * (u - from)) / (to - from));
      const knees = bump(0, 0.6);
      const swing = bump(0.15, 1);
      p.bodyY += -0.12 * bump(0, 0.35) + 0.05 * bump(0.35, 1);
      p.legL = lerp(p.legL, -1.25, knees);
      p.legR = lerp(p.legR, -0.8, knees);
      p.upperPitch = lerp(p.upperPitch, 0.35, knees);
      p.armLX = lerp(p.armLX, -2.3, swing);
      p.armRX = lerp(p.armRX, -2.3, swing);
      p.armLZ = lerp(p.armLZ, -0.45, swing);
      p.armRZ = lerp(p.armRZ, 0.45, swing);
    }

    // Aiming lifts the torso a touch (the arms and rifle are handled below).
    if (this.aimW > 0.001) {
      p.upperPitch = lerp(p.upperPitch, 0.05 - 0.08 * this.shootT, this.aimW);
    }
    // Scoped, the torso leans into the rifle (the rifle is turned back level below).
    p.upperPitch += SCOPE_LEAN * this.scopeW;
    // The upper body (and the gun with it) leans with the aim: back to look up, forward to look down.
    if (s.alive && s.lookPitch !== undefined)
      p.upperPitch -=
        LOOK_PITCH_SHARE * Math.max(-LOOK_PITCH_MAX, Math.min(LOOK_PITCH_MAX, s.lookPitch));

    // The rifle goes where the carry says (slung, low and ready, or up at the shoulder, with a
    // kick on each shot), and BOTH HANDS ARE SOLVED TO IT, so the arms follow the rifle in every
    // animation instead of swinging on their own.
    const g = this.gun;
    // (During a dash cut the hands are on the blades: the gun is out of sight until it is over.)
    g.visible =
      !this.firstPerson &&
      this.cutT === 0 &&
      this.divePhase === 0 &&
      (this.holdW > 0.02 || this.equipT > 0);
    const hw = this.holdW;
    const aw = this.aimW;
    const sw = this.scopeW;
    // Where the aimed gun goes: the shoulder, or with the sniper scoped, up at the eye.
    const aimAt: GunSpot = {
      x: lerp(GUN_AIM.x, GUN_SCOPE.x, sw),
      y: lerp(GUN_AIM.y, GUN_SCOPE.y, sw),
      z: lerp(GUN_AIM.z, GUN_SCOPE.z, sw),
      pitch: GUN_AIM.pitch - SCOPE_LEAN * sw, // level, though the torso leans in
    };
    const kick = this.shootT;
    // A melee swing is a punch: the rifle drops to the left hand at the hip and the right fist
    // winds back, strikes forward and returns (the hands are solved to the rifle and the fist).
    const mu = this.meleeT;
    const mm = mu <= 0 ? 0 : smooth(mu / 0.2) * (1 - smooth((mu - 0.8) / 0.2)); // 0..1 how much of the carry
    const punch = mu <= 0 ? 0 : Math.sin(Math.PI * clamp01((mu - 0.2) / 0.5)); // the strike itself
    if (mu > 0) p.upperPitch += 0.22 * punch;
    // (The spear launchers are a pair, one in each hand: held out to the right far enough that
    // the two sit either side of the body.)
    const pair = this.lastWeapon === 2;
    const gx =
      lerp(lerp(lerp(GUN_HOLSTER.x, GUN_LOW.x, hw), aimAt.x, aw), GUN_MELEE.x, mm) +
      (pair ? (SPEAR_PAIR_GAP / 2 - GUN_LOW.x) * hw * (1 - mm) : 0);
    const gy = lerp(lerp(lerp(GUN_HOLSTER.y, GUN_LOW.y, hw), aimAt.y, aw), GUN_MELEE.y, mm);
    const gz =
      lerp(lerp(lerp(GUN_HOLSTER.z, GUN_LOW.z, hw), aimAt.z, aw), GUN_MELEE.z, mm) - 0.04 * kick;
    const gp =
      lerp(lerp(lerp(GUN_HOLSTER.pitch, GUN_LOW.pitch, hw), aimAt.pitch, aw), GUN_MELEE.pitch, mm) -
      0.05 * kick;
    g.position.set(gx, gy, gz);
    g.rotation.set(gp, 0, 0);
    this.handMixL = 0;
    this.handMixR = 0;
    const holdMix = clamp01(hw);
    if (hw > 0.001 || mm > 0) {
      const cp = Math.cos(gp);
      const sp = Math.sin(gp);
      // A point in the rifle's space (about X only) to the upper body's space, then the arm.
      const grip = (o: readonly [number, number, number], shoulderX: number, left: boolean) => {
        const y = gy + o[1] * cp - o[2] * sp;
        const z = gz + o[1] * sp + o[2] * cp;
        const r = solveArm(shoulderX, gx + o[0], y, z, this.ik);
        this.handQ[left ? 0 : 1].copy(r.q);
        if (left) p.elbowL = lerp(p.elbowL, r.elbow, holdMix);
        else p.elbowR = lerp(p.elbowR, r.elbow, holdMix);
      };
      if (hw > 0.001) {
        this.handMixL = holdMix;
        this.handMixR = holdMix;
        // The left hand is under the front of the gun, or on the left launcher's own grip.
        grip(pair ? SPEAR_GRIP_LEFT : GRIP_LEFT, -SHOULDER_X, true);
        grip(GRIP_RIGHT, SHOULDER_X, false);
      }
      if (mm > 0) {
        const f = this.rig ? slashHand(mu) : punchHand(mu);
        const r = solveArm(SHOULDER_X, f[0], f[1], f[2], this.ik);
        // From the rifle grip (or the idle arm) to the fist, as far as the carry has got.
        if (this.handMixR > 0) this.handQ[1].slerp(r.q, mm);
        else this.handQ[1].copy(r.q);
        p.elbowR = lerp(p.elbowR, r.elbow, mm);
        this.handMixR = Math.max(this.handMixR, mm);
        // The Assassin with the blades out cuts with both at once: the left arm does the same, mirrored.
        if (this.blades.length > 0 && s.armed === false) {
          const l = solveArm(-SHOULDER_X, -f[0], f[1], f[2], this.ik);
          this.handQ[0].copy(l.q);
          p.elbowL = lerp(p.elbowL, l.elbow, mm);
          this.handMixL = Math.max(this.handMixL, mm);
        }
      }
    }
    if (this.cutT > 0 || this.divePhase !== 0) {
      // The dash cut and the dive take both arms: the right hand's path, and the left's mirrored.
      const cu = this.cutT;
      const dc = this.diveClock;
      const diving = this.divePhase !== 0;
      const cw = !diving
        ? smooth(cu / 0.15) * (1 - smooth((cu - 0.85) / 0.15))
        : this.divePhase === 1
          ? smooth(dc / 0.08)
          : this.divePhase === 3
            ? 1 - smooth((dc - (DIVE_SHEATHE_SECONDS - 0.12)) / 0.12)
            : 1;
      const f = !diving
        ? crossHand(cu * CUT_SECONDS)
        : this.divePhase === 1
          ? divePrepHand(dc)
          : this.divePhase === 3
            ? diveSheatheHand(dc)
            : diveHand(this.tumble > 0 ? this.tumble / (Math.PI * 2) : 1);
      const r = solveArm(SHOULDER_X, f[0], f[1], f[2], this.ik);
      if (this.handMixR > 0) this.handQ[1].slerp(r.q, cw);
      else this.handQ[1].copy(r.q);
      p.elbowR = lerp(p.elbowR, r.elbow, cw);
      this.handMixR = Math.max(this.handMixR, cw);
      const l = solveArm(-SHOULDER_X, -f[0], f[1], f[2], this.ik);
      if (this.handMixL > 0) this.handQ[0].slerp(l.q, cw);
      else this.handQ[0].copy(l.q);
      p.elbowL = lerp(p.elbowL, l.elbow, cw);
      this.handMixL = Math.max(this.handMixL, cw);
    }
    this.muzzleFlash.visible = this.shootT > 0.55;
    // With a gun, a slash draws the hip blade into the right hand; with the blades already in
    // the hands there is nothing to draw, and neither hip has one sheathed.
    const drawn = this.rig && !bladesOut && mu > SLASH_DRAWN[0] && mu < SLASH_DRAWN[1];
    this.handBlade.visible = drawn;
    for (const b of this.hipBlades) b.visible = !bladesOut;
    if (this.hipBlade) this.hipBlade.visible = !drawn && !bladesOut;
    this.updateCable(this.rig && wallRun ? (s.wallSide ?? 0) : 0, dt);
    this.brick.update(dt, 1, this.time);
    this.sniper.update(dt, 1, this.time);
    this.spear.update(dt, 1, this.time);

    // Landing squash: dip and lean forward for a moment.
    p.upperY -= 0.08 * this.land;
    p.upperPitch += 0.25 * this.land;

    // Hit flinch: upper body snaps back, arms fling out, then recover.
    this.flinch = Math.max(0, this.flinch - dt * FLINCH_DECAY * this.flinch - dt);
    p.upperPitch -= 0.35 * this.flinch;
    p.armLZ -= 0.4 * this.flinch;
    p.armRZ += 0.4 * this.flinch;

    // Death: tip over backward around the feet (replaces the lean).
    if (!s.alive) {
      const fall = Math.min(1, this.deadFor / (DEATH_SECONDS * 0.6));
      p.bodyPitch = -(1 - (1 - fall) ** 2) * (Math.PI / 2);
      p.bodyY = 0;
      p.bodyZ = 0;
    }
    this.apply(p);

    // Respawn: grow up from the floor.
    const grow = Math.min(1, this.aliveFor / SPAWN_SECONDS);
    this.root.scale.set(1, s.alive ? 1 - (1 - grow) ** 3 : 1, 1);

    // Hit flash: every part turns BONE for a moment.
    this.flashT = Math.max(0, this.flashT - dt);
    for (const m of this.materials) {
      m.mat.color.copy(this.flashT > 0 ? PALETTE.BONE : m.color);
      m.mat.emissive.copy(this.flashT > 0 ? FLASH_GLOW : m.glow);
    }
    // A Blockbench model shares its material with every character, so it swaps materials instead.
    if (this.model && this.flashT > 0 !== this.flashing) {
      this.flashing = this.flashT > 0;
      const mat = this.flashing ? this.model.flash : this.model.material;
      for (const m of this.modelMeshes) m.material = mat;
    }
  }

  /**
   * The grappling cable: shoots from the hip tank on the wall's side to a point up ahead on the
   * wall while `side` is set (+1 or -1), and reels back in when it is 0.
   */
  private updateCable(side: number, dt: number): void {
    if (side !== 0) this.cableSide = Math.sign(side);
    const step = dt / CABLE_SHOOT_SECONDS;
    this.cableT = side !== 0 ? Math.min(1, this.cableT + step) : Math.max(0, this.cableT - step);
    const c = this.cable;
    c.visible = this.cableT > 0 && !this.firstPerson;
    if (!c.visible) return;
    const k = this.cableSide;
    _c1.set(k * CABLE_FROM[0], CABLE_FROM[1], CABLE_FROM[2]);
    _c2
      .set(k * CABLE_TO[0], CABLE_TO[1], CABLE_TO[2])
      .sub(_c1)
      .multiplyScalar(this.cableT);
    const length = _c2.length();
    c.position.copy(_c1).addScaledVector(_c2, 0.5);
    c.quaternion.setFromUnitVectors(_zAxis, _c2.normalize());
    c.scale.set(CABLE_THICKNESS, CABLE_THICKNESS, Math.max(length, 1e-3));
  }

  /** Idle -> walk -> run, by speed. */
  private groundPose(runW: number): void {
    const g = this.ground;
    const walkW = clamp01(this.speed / WALK_FULL);
    const swing = Math.sin(this.phase) * walkW * lerp(0.6, 1.0, runW);
    const breathe = Math.sin(this.time * 2) * 0.008 * (1 - walkW);
    const idleSway = Math.sin(this.time * 1.5) * 0.04 * (1 - walkW);
    g.bodyPitch = 0;
    g.bodyY = 0;
    g.bodyZ = 0;
    g.upperPitch = 0.25 * runW; // lean into the run
    g.upperY = breathe + Math.abs(Math.cos(this.phase)) * lerp(0.04, 0.07, runW) * walkW;
    g.legL = swing;
    g.legR = -swing;
    // Arms swing opposite the legs, wider and pumping forward when running.
    g.armLX = -swing * lerp(0.8, 1.2, runW) + idleSway - 0.2 * runW;
    g.armRX = swing * lerp(0.8, 1.2, runW) - idleSway - 0.2 * runW;
    g.armLZ = -0.1 * runW;
    g.armRZ = 0.1 * runW;
  }

  /** Rising: one knee up, arms forward. Falling: legs reach down, arms out for balance. */
  private airPose(): void {
    const a = this.air;
    const falling = clamp01(0.5 - this.vy / 10); // 0 = going up fast, 1 = coming down fast
    a.bodyPitch = 0;
    a.bodyY = 0;
    a.bodyZ = 0;
    a.upperPitch = lerp(0.15, 0.05, falling);
    a.upperY = 0;
    a.legL = lerp(-0.9, -0.25, falling);
    a.legR = lerp(0.35, 0.1, falling);
    a.armLX = lerp(-0.6, -0.2, falling);
    a.armRX = lerp(-0.6, -0.2, falling);
    a.armLZ = lerp(-0.3, -0.9, falling);
    a.armRZ = lerp(0.3, 0.9, falling);
  }

  /** Feet-first slide: lean back, legs out front, one hand trailing on the floor. */
  private slidePose(): void {
    const sl = this.slide;
    // Worked out so the head and chest stay inside the 1.0 m slide hitbox; only the legs
    // reach out in front of it (a sliding person is longer than the box).
    sl.bodyPitch = -0.6;
    sl.bodyY = -0.48; // drop so the boots touch the floor
    sl.bodyZ = 0.6; // shift forward so the chest sits over the hitbox centre
    sl.upperPitch = 0.15; // sit up a little so the head stays up, looking ahead
    sl.upperY = 0;
    sl.legL = -0.8;
    sl.legR = -0.6;
    sl.armLX = 0.6;
    sl.armLZ = -0.6;
    sl.armRX = -1.0; // gun arm forward
    sl.armRZ = 0.15;
  }

  /** Wall run: a fast sprint leaning into it, arms out wide for balance. */
  private wallPose(): void {
    const w = this.wall;
    const swing = Math.sin(this.phase) * 1.1;
    w.bodyPitch = 0;
    w.bodyY = 0;
    w.bodyZ = 0;
    w.upperPitch = 0.4;
    w.upperY = 0;
    w.legL = swing;
    w.legR = -swing;
    w.armLX = -0.3;
    w.armRX = -0.3;
    w.armLZ = -0.9;
    w.armRZ = 0.9;
  }

  /** Crouch: hips dropped, legs squashed and planted in a low stance, leaning forward. */
  private crouchPose(): void {
    const c = this.crouch;
    const walkW = clamp01(this.speed / WALK_FULL);
    const swing = Math.sin(this.phase) * 0.18 * walkW;
    c.bodyPitch = 0;
    c.bodyY = -0.5;
    c.bodyZ = 0;
    c.upperPitch = 0.5;
    c.upperY = 0;
    c.legScale = 0.65;
    c.legL = -0.8 + swing;
    c.legR = 0.8 - swing;
    c.armLX = -0.5;
    c.armRX = -0.5;
    c.armLZ = -0.15;
    c.armRZ = 0.15;
  }

  /** Dash: stretched out forward, arms swept back, legs split. */
  private dashPose(): void {
    const d = this.dash;
    // A streamlined lean, not a fold: the whole body tips a little and the chest only a little
    // more, so the torso stays over the hips, and the legs stride rather than split.
    d.bodyPitch = 0.2;
    d.bodyY = 0;
    d.bodyZ = 0;
    d.upperPitch = 0.15;
    d.upperY = 0;
    d.legL = -0.65;
    d.legR = 0.65;
    d.armLX = 1.0;
    d.armRX = 1.0;
    d.armLZ = -0.25;
    d.armRZ = 0.25;
  }

  private apply(p: Pose): void {
    this.body.rotation.x = p.bodyPitch;
    this.body.position.set(0, p.bodyY, p.bodyZ);
    this.upper.rotation.x = p.upperPitch;
    if (this.headPivot) {
      // Scoped: the head drops onto the stock and cants toward it.
      this.headPivot.rotation.x = SCOPE_HEAD_DOWN * this.scopeW;
      this.headPivot.rotation.z = -SCOPE_HEAD_CANT * this.scopeW;
    }
    this.upper.position.y = HIP_Y + p.upperY;
    this.legs[0].scale.y = p.legScale;
    this.legs[1].scale.y = p.legScale;
    this.legs[0].rotation.x = p.legL;
    this.legs[1].rotation.x = p.legR;
    this.arms[0].quaternion.setFromEuler(_euler.set(p.armLX, 0, p.armLZ));
    this.arms[1].quaternion.setFromEuler(_euler.set(p.armRX, 0, p.armRZ));
    if (this.handMixL > 0) this.arms[0].quaternion.slerp(this.handQ[0], this.handMixL);
    if (this.handMixR > 0) this.arms[1].quaternion.slerp(this.handQ[1], this.handMixR);
    this.elbows[0].rotation.x = p.elbowL;
    this.elbows[1].rotation.x = p.elbowR;
  }
}
