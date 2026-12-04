import { describe, expect, it } from "vitest";
import { cameraAt, clampRig, ease, HOME, LIMITS, pan, turn, zoomAt } from "./rig";

describe("camera rig", () => {
  it("pans in the camera's own directions, whichever way it faces", () => {
    // Facing north (from the south), right is east and forward is north.
    expect(pan(HOME, 2, 0)).toMatchObject({ x: 2, z: HOME.z });
    expect(pan(HOME, 0, 3).z).toBeCloseTo(HOME.z - 3);
    // Turned a quarter round, forward becomes west.
    const quarter = { ...HOME, yaw: Math.PI / 2 };
    expect(pan(quarter, 0, 3).x).toBeCloseTo(-3);
    expect(pan(quarter, 2, 0).z).toBeCloseTo(HOME.z - 2);
  });

  it("never leaves the map, goes below the ground or flips over", () => {
    const far = clampRig({ x: 99, z: -99, yaw: 7, pitch: 3, zoom: 50 });
    expect(far).toMatchObject({ x: LIMITS.x[1], z: LIMITS.z[0], pitch: LIMITS.pitch[1], zoom: LIMITS.zoom[1], yaw: 7 });
    expect(turn(HOME, 0, -5).pitch).toBe(LIMITS.pitch[0]);
    expect(cameraAt(turn(HOME, 0, -5), 30).y).toBeGreaterThan(0);
  });

  it("zooms towards the point under the cursor, keeping it in view", () => {
    const point = { x: 10, z: 0.7 };
    const closer = zoomAt(HOME, 0.5, point);
    expect(closer.zoom).toBe(0.5);
    expect(closer.x).toBeCloseTo(5);
    // Zooming back out by the same factor returns to where it was.
    const back = zoomAt(closer, 2, point);
    expect(back.x).toBeCloseTo(0);
    expect(zoomAt(HOME, 0.5)).toMatchObject({ x: HOME.x, z: HOME.z, zoom: 0.5 });
  });

  it("stops zooming at the limits without sliding further", () => {
    const tight = zoomAt({ ...HOME, zoom: LIMITS.zoom[0] }, 0.5, { x: 10, z: 0 });
    expect(tight).toMatchObject({ zoom: LIMITS.zoom[0], x: HOME.x });
  });

  it("eases part of the way, turning the short way round", () => {
    const half = ease(HOME, { ...HOME, x: 4, yaw: -0.2 }, 0.5);
    expect(half.x).toBe(2);
    expect(half.yaw).toBeCloseTo(-0.1);
    const across = ease({ ...HOME, yaw: 3.1 }, { ...HOME, yaw: -3.1 }, 0.5);
    expect(Math.abs(across.yaw)).toBeGreaterThan(3.1);
  });

  it("stands the camera south of its target at the start, looking down at the set tilt", () => {
    const at = cameraAt(HOME, 10);
    expect(at.x).toBeCloseTo(0);
    expect(at.z).toBeGreaterThan(HOME.z);
    expect(at.y).toBeCloseTo(10 * Math.sin(HOME.pitch));
  });
});
