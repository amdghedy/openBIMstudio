/**
 * Point picking — the pure geometry behind "click a point in the 3D view"
 * for the GIS point inspector (pure, no DOM, no three.js, no app state).
 *
 * A pick resolves in this order, and the inspector always says which one
 * it was:
 *   1. Geometry — the raycast hit on model geometry (a face, edge or
 *      vertex snap from the OBC raycaster). This is the point the user
 *      meant: a wall face, a floor, a corner.
 *   2. Ground plane — when the click misses all geometry, the ray is met
 *      with the ground plane y = 0 (the app's site plane, the same
 *      fallback the measure tool uses in src/features/measure.ts). A
 *      click on empty site still means something: the point on the ground
 *      under the cursor. Without this fallback an empty model — or a
 *      click just past the model's edge — could never produce a point
 *      at all, and the inspector would be useless on a bare site.
 *   3. Nothing — when even the ground plane cannot be met (the camera
 *      looks up, or the ray runs parallel to the plane), there is no
 *      point to inspect and the pick mode stays armed so the user can
 *      try again, instead of closing on an empty result.
 *
 * Axes follow the app everywhere: model x = east, y = up, z = north,
 * metres. The ground plane is y = 0.
 */

import type { ModelPoint } from "./point-coordinate-system";

/** Where a picked point came from — shown in the inspector, never hidden. */
export type PickSource = "geometry" | "ground-plane";

export interface PickedPoint {
  point: ModelPoint;
  source: PickSource;
}

const isFiniteNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function validPoint(p: readonly number[] | null | undefined): p is ModelPoint {
  return Array.isArray(p) && p.length === 3 && p.every(isFiniteNum);
}

/**
 * Intersect a ray with the ground plane y = 0.
 * `origin` and `direction` are plain [x, y, z] triples (the direction
 * need not be normalised). Returns null when the ray is parallel to the
 * plane, points away from it, or starts on it looking along it — i.e.
 * whenever there is no point in front of the ray on the plane.
 */
export function rayGroundPlaneY0(
  origin: readonly [number, number, number],
  direction: readonly [number, number, number],
): ModelPoint | null {
  const [ox, oy, oz] = origin;
  const [dx, dy, dz] = direction;
  if (![ox, oy, oz, dx, dy, dz].every(isFiniteNum)) return null;
  if (Math.abs(dy) < 1e-12) return null; // parallel to the plane: never meets it
  const t = -oy / dy;
  if (!(t > 0)) return null; // behind the ray origin (or on the plane already)
  return [ox + dx * t, 0, oz + dz * t];
}

/** A viewport rectangle, as from getBoundingClientRect(). */
export interface ViewRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Client (pointer) coordinates → normalised device coordinates, the
 * [-1, 1] square a THREE.Raycaster expects. Returns null when the
 * rectangle has no size, so a hidden or zero-size viewport cannot
 * produce a bogus ray.
 */
export function clientToNdc(
  clientX: number,
  clientY: number,
  rect: ViewRect,
): { x: number; y: number } | null {
  if (![clientX, clientY, rect.left, rect.top, rect.width, rect.height].every(isFiniteNum)) return null;
  if (!(rect.width > 0) || !(rect.height > 0)) return null;
  return {
    x: ((clientX - rect.left) / rect.width) * 2 - 1,
    y: -((clientY - rect.top) / rect.height) * 2 + 1,
  };
}

/**
 * Resolve a pick: a geometry hit wins; otherwise the ground-plane point;
 * otherwise null (no point). A non-finite hit is treated as no hit, so a
 * broken raycast result can never smuggle NaN into the inspector.
 */
export function resolvePickedPoint(
  geometryHit: readonly number[] | null | undefined,
  groundPoint: readonly number[] | null | undefined,
): PickedPoint | null {
  if (validPoint(geometryHit)) return { point: [...geometryHit], source: "geometry" };
  if (validPoint(groundPoint)) return { point: [...groundPoint], source: "ground-plane" };
  return null;
}

/** Plain-language source label, for the inspector dialog and the HUD. */
export function describePickSource(source: PickSource): string {
  return source === "geometry"
    ? "picked on model geometry"
    : "picked on the ground plane (y = 0)";
}
