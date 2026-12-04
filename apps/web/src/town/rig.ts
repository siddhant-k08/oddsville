/**
 * The camera rig: a point on the ground the camera looks at, plus how far, which way and how steeply it looks.
 * Pure math, so the scene only renders what this decides.
 */
export type Rig = { x: number; z: number; yaw: number; pitch: number; zoom: number };
export type Ground = { x: number; z: number };

const deg = (d: number) => (d * Math.PI) / 180;

/** Where the camera starts and returns to on reset: the town centre, from the south, at the mockup's tilt. */
export const HOME: Rig = { x: 0, z: 0.7, yaw: 0, pitch: deg(45), zoom: 1 };

/** The playable map: the town, its homes and the near countryside. Zoom is a multiple of the fitted distance. */
export const LIMITS = { x: [-20, 20], z: [-16, 18], pitch: [deg(22), deg(82)], zoom: [0.25, 1.8] } as const;

const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

export function clampRig(rig: Rig): Rig {
  return {
    x: clamp(rig.x, LIMITS.x),
    z: clamp(rig.z, LIMITS.z),
    yaw: rig.yaw,
    pitch: clamp(rig.pitch, LIMITS.pitch),
    zoom: clamp(rig.zoom, LIMITS.zoom),
  };
}

/** Moves the target along the ground in the camera's own terms: right, and forward (away from the camera). */
export function pan(rig: Rig, right: number, forward: number): Rig {
  const sin = Math.sin(rig.yaw);
  const cos = Math.cos(rig.yaw);
  return clampRig({ ...rig, x: rig.x + right * cos - forward * sin, z: rig.z - right * sin - forward * cos });
}

export function turn(rig: Rig, yaw: number, pitch: number): Rig {
  return clampRig({ ...rig, yaw: rig.yaw + yaw, pitch: rig.pitch + pitch });
}

/**
 * Zooms by a factor; with a ground point, the target slides towards it in step, so the point under the cursor
 * stays where it is on screen.
 */
export function zoomAt(rig: Rig, factor: number, toward?: Ground): Rig {
  const zoom = clamp(rig.zoom * factor, LIMITS.zoom);
  if (!toward) return { ...rig, zoom };
  const slide = 1 - zoom / rig.zoom;
  return clampRig({ ...rig, zoom, x: rig.x + (toward.x - rig.x) * slide, z: rig.z + (toward.z - rig.z) * slide });
}

/** Moves part of the way from one rig to another; the angle takes the short way round. */
export function ease(from: Rig, to: Rig, t: number): Rig {
  const lerp = (a: number, b: number) => a + (b - a) * t;
  const spin = Math.atan2(Math.sin(to.yaw - from.yaw), Math.cos(to.yaw - from.yaw));
  return { x: lerp(from.x, to.x), z: lerp(from.z, to.z), yaw: from.yaw + spin * t, pitch: lerp(from.pitch, to.pitch), zoom: lerp(from.zoom, to.zoom) };
}

export const settled = (a: Rig, b: Rig) =>
  Math.abs(a.x - b.x) + Math.abs(a.z - b.z) + Math.abs(a.yaw - b.yaw) + Math.abs(a.pitch - b.pitch) + Math.abs(a.zoom - b.zoom) < 1e-4;

/** Where the camera stands for a rig at a distance from its target. */
export function cameraAt(rig: Rig, distance: number): { x: number; y: number; z: number } {
  const flat = distance * Math.cos(rig.pitch);
  return { x: rig.x + Math.sin(rig.yaw) * flat, y: distance * Math.sin(rig.pitch), z: rig.z + Math.cos(rig.yaw) * flat };
}
