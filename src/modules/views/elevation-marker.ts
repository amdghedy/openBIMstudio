/**
 * Elevation markers and elevation-view direction maths (Batch 3 Wave 2).
 *
 * An elevation marker is DERIVED from the elevation ViewDef — there is
 * no marker annotation record to keep in sync. The marker sits at the
 * view's origin (x, z), its arrow points the way the view looks, and
 * its label is the view name, so renaming / moving / re-aiming the
 * view moves the marker on every plan for free. The marker draws on
 * every plan / RCP; per-plan hiding is the "Elevations" VG annotation
 * category (per-marker hide is deferred — see the wave report).
 *
 * Direction semantics, stated once for every consumer:
 *   direction = the direction the view LOOKS (not the facade it faces).
 *   north looks +z, south -z, east +x, west -x (project north is +z,
 *   up on the plan). The screen-right axis u follows from that with
 *   up = +y: north u=+x, south u=-x, east u=-z, west u=+z. East/west
 *   used to be the other way round, which mirrored those elevations.
 *
 * Pure: no DOM, no store access. Callers pass ViewDefs / configs.
 */
import type { ElevationConfig, ViewDef } from "./types";
import { paperToWorld, type SceneEntity } from "./scene";

export type ElevationDirection = ElevationConfig["direction"];

export const ELEVATION_DIRECTIONS: ElevationDirection[] = [
  "north", "south", "east", "west",
];

/** Unit vector (x, z) the view looks along, per direction. */
export function elevationForward(dir: ElevationDirection): [number, number] {
  switch (dir) {
    case "north": return [0, 1];
    case "south": return [0, -1];
    case "east": return [1, 0];
    case "west": return [-1, 0];
  }
}

/** Screen-right axis u as (x, z) coefficients: sceneX = x*u[0] + z*u[1]. */
export function elevationAxis(dir: ElevationDirection): [number, number] {
  switch (dir) {
    case "north": return [1, 0];
    case "south": return [-1, 0];
    // Looking east, north (+z) is on the viewer's left, so scene X
    // decreases as z grows. The old +z axis mirrored east elevations.
    case "east": return [0, -1];
    case "west": return [0, 1];
  }
}

/**
 * Where a new elevation of this direction stands: on the viewer's side
 * of the model, 15 m out, looking back across it. (North looks +z, so
 * its viewer stands at z=-15.)
 */
export function defaultElevationOrigin(
  dir: ElevationDirection,
): [number, number, number] {
  switch (dir) {
    case "north": return [0, 3, -15];
    case "south": return [0, 3, 15];
    case "east": return [-15, 3, 0];
    case "west": return [15, 3, 0];
  }
}

/**
 * The origin an elevation actually renders / marks from.
 *
 * Legacy shim: before Wave 2 every elevation was created with origin
 * [0, 3, 15] whatever its direction (the seed, createView, and the
 * bulk creators that only overwrote `direction`), and the origin was
 * editable nowhere — so an origin of exactly [0, 3, 15] on a
 * non-south view was never a user choice, it is the old default
 * sitting on the wrong side of the model. Read it as the corrected
 * per-direction default. A south view keeps [0, 3, 15]: that IS its
 * default, and a user who now edits a north origin to exactly
 * [0, 3, 15] will see the marker/generator treat it as the default —
 * documented, and the price of not migrating stored projects.
 */
export function resolvedElevationOrigin(
  cfg: ElevationConfig,
): [number, number, number] {
  const [x, y, z] = cfg.origin ?? [0, 3, 15];
  if (cfg.direction !== "south" && x === 0 && y === 3 && z === 15) {
    return defaultElevationOrigin(cfg.direction);
  }
  return [x, y, z];
}

/** Snap a look vector (dx, dz) to the nearest cardinal direction. */
export function snapElevationDirection(
  dx: number, dz: number,
): ElevationDirection | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return null;
  if (Math.hypot(dx, dz) < 1e-9) return null;
  if (Math.abs(dx) >= Math.abs(dz)) return dx >= 0 ? "east" : "west";
  return dz >= 0 ? "north" : "south";
}

/** Marker ink — same family as the section marker red, distinct hue. */
export const ELEVATION_MARKER_COLOR = "#7c3aed";

/** Marker circle radius in world metres at a view scale (4 mm paper). */
export function elevationMarkerRadius(viewScale: number): number {
  return paperToWorld(4, viewScale);
}

/** Double-click hit radius around a marker centre (6 mm paper). */
export function elevationMarkerHitRadius(viewScale: number): number {
  return paperToWorld(6, viewScale);
}

export interface ElevationMarker {
  viewId: string;
  name: string;
  direction: ElevationDirection;
  /** Marker centre in plan coordinates (origin x, z). */
  x: number;
  z: number;
  /** Unit look vector (x, z) — the arrow direction. */
  fwd: [number, number];
}

/** The marker one elevation ViewDef derives, or null for other kinds. */
export function elevationMarkerFor(view: ViewDef): ElevationMarker | null {
  if (view.kind !== "elevation" || !view.elevation) return null;
  const origin = resolvedElevationOrigin(view.elevation);
  return {
    viewId: view.id,
    name: view.name,
    direction: view.elevation.direction,
    x: origin[0],
    z: origin[2],
    fwd: elevationForward(view.elevation.direction),
  };
}

/** Every elevation marker a set of views derives, in store order. */
export function elevationMarkers(
  views: readonly ViewDef[],
): ElevationMarker[] {
  const out: ElevationMarker[] = [];
  for (const v of views) {
    const m = elevationMarkerFor(v);
    if (m) out.push(m);
  }
  return out;
}

/**
 * Marker geometry as scene entities: bubble circle, look-direction
 * arrow (shaft + head) reaching past the bubble, and the view name
 * beyond the arrow tip. The same entities feed the annotation layer
 * (Views panel / sheets / PDF / batch) and — via the same numbers —
 * the Plan Workspace canvas, so the surfaces cannot disagree.
 */
export function elevationMarkerEntities(
  marker: ElevationMarker,
  viewScale: number,
): SceneEntity[] {
  const r = elevationMarkerRadius(viewScale);
  const [fx, fz] = marker.fwd;
  const tip: [number, number] = [marker.x + fx * r * 1.9, marker.z + fz * r * 1.9];
  const head = paperToWorld(1.8, viewScale);
  // Arrowhead barbs: back along the shaft, out to each side.
  const px = -fz, pz = fx;
  const barb = (s: number): [number, number] => [
    tip[0] - fx * head + px * head * 0.55 * s,
    tip[1] - fz * head + pz * head * 0.55 * s,
  ];
  const stroke = { color: ELEVATION_MARKER_COLOR, widthPt: 0.35, dash: null };
  return [
    {
      kind: "circle", cx: marker.x, cz: marker.z, r,
      stroke, fill: { color: "#ffffff", opacity: 1 }, subcategory: "Head",
    },
    {
      kind: "line",
      x1: marker.x, z1: marker.z, x2: tip[0], z2: tip[1],
      stroke, subcategory: "Arrow",
    },
    { kind: "line", x1: tip[0], z1: tip[1], x2: barb(1)[0], z2: barb(1)[1], stroke, subcategory: "Arrow" },
    { kind: "line", x1: tip[0], z1: tip[1], x2: barb(-1)[0], z2: barb(-1)[1], stroke, subcategory: "Arrow" },
    {
      kind: "text",
      x: marker.x + fx * (r * 1.9 + paperToWorld(2.5, viewScale)),
      z: marker.z + fz * (r * 1.9 + paperToWorld(2.5, viewScale)),
      text: marker.name,
      anchor: "middle",
      sizePt: 2.5,
      rotation: 0,
      color: ELEVATION_MARKER_COLOR,
      subcategory: "Head",
    },
  ];
}

/**
 * The elevation marker a plan point double-clicks, if any: nearest
 * centre within the hit radius. Pure, so both plan surfaces share it.
 */
export function elevationMarkerAt(
  markers: readonly ElevationMarker[],
  x: number, z: number,
  viewScale: number,
): ElevationMarker | null {
  const radius = elevationMarkerHitRadius(viewScale);
  let best: ElevationMarker | null = null;
  let bestDist = Infinity;
  for (const m of markers) {
    const d = Math.hypot(x - m.x, z - m.z);
    if (d <= radius && d < bestDist) { best = m; bestDist = d; }
  }
  return best;
}
