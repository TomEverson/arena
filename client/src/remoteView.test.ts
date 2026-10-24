import * as THREE from "three";
import { describe, expect, it } from "vitest";

import type { Pose } from "./net/interpolation";
import { EntityKinds } from "./net/protocol.gen";
import { RemoteViews } from "./remoteView";

const pose = (over: Partial<Pose>): Pose => ({
  id: 7,
  teamId: 7,
  x: 0,
  y: 0,
  z: 0,
  yaw: 0,
  pitch: 0,
  flags: 0,
  kind: EntityKinds.player,
  hero: 0,
  ...over,
});

/** The facing of the body drawn for player 7 after a few frames of `p`, seen from `viewer`. */
function facing(p: Pose, viewer: THREE.Vector3): number {
  const scene = new THREE.Scene();
  const views = new RemoteViews(scene, () => ({ boxes: [], ramps: [] }));
  for (let i = 0; i < 30; i++) views.update([p], 1 / 60, viewer);
  const root = scene.children[0];
  if (!root) throw new Error("no body drawn");
  return root.rotation.y;
}

const sameAngle = (a: number, b: number) =>
  expect(Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))).toBeLessThan(1e-6);

describe("other players' bodies", () => {
  it("face where the player looks, not toward you", () => {
    // Standing still looking east (camera yaw -PI/2), with you to their north.
    const yaw = -Math.PI / 2;
    sameAngle(facing(pose({ yaw }), new THREE.Vector3(0, 1.7, -20)), yaw + Math.PI);
  });

  it("face where the player looks while moving another way (strafing)", () => {
    const scene = new THREE.Scene();
    const views = new RemoteViews(scene, () => ({ boxes: [], ramps: [] }));
    const yaw = 0.4;
    for (let i = 0; i < 30; i++)
      views.update([pose({ yaw, x: i * 0.1 })], 1 / 60, new THREE.Vector3(5, 1.7, 5));
    sameAngle(scene.children[0]?.rotation.y ?? NaN, yaw + Math.PI);
  });
});
