/**
 * Reference system — the thing that makes BIM dimensions follow walls.
 *
 * A Reference is an abstract pointer to a *feature* of an element:
 *   "the exterior face of Wall-4A"
 *   "the center axis of Column-C3"
 *   "the left end of Beam-B2"
 *
 * Dimensions and tags attach to References, not to coordinates. When the
 * element moves, the reference re-resolves and the annotation follows.
 */

import type { AuthoredElement, GridDatum, LevelDatum } from "../projects/types";

/**
 * Datum context for references that point at grids/levels rather than
 * elements. Grids and levels live in the authoring datum stores, not in
 * the element list, so callers that resolve dimensions/tags (annotation
 * layer, annotation interactions) pass them through here. When omitted,
 * grid/level references can only resolve against an authored element of
 * the same type, and otherwise return null — the same as before.
 */
export interface ReferenceContext {
  grids?: readonly GridDatum[];
  levels?: readonly LevelDatum[];
}

export type ReferenceKind =
  | "element-face"
  | "element-axis"
  | "element-endpoint"
  | "element-center"
  | "grid"
  | "level"
  | "work-plane"
  | "hosted"
  | "opening";

export interface Reference {
  id: string;
  kind: ReferenceKind;
  elementId: string;
  faceIndex?: number;
  endpointIndex?: 0 | 1;
  side?: "left" | "right" | "top" | "bottom";
  feature?: string;
  cachedPosition?: [number, number, number];
  cachedDirection?: [number, number, number];
  valid: boolean;
}

let seq = 0;
export function makeReference(
  kind: ReferenceKind,
  elementId: string,
  extra: Partial<Reference> = {},
): Reference {
  seq += 1;
  return {
    id: `ref-${Date.now().toString(36)}-${seq}`,
    kind,
    elementId,
    valid: false,
    ...extra,
  };
}

export function resolveReference(
  ref: Reference,
  elements: readonly AuthoredElement[],
  ctx: ReferenceContext = {},
): [number, number, number] | null {
  // Datum references (grid / level) point at the authoring datum stores,
  // not at elements — resolve them from the caller's context first, then
  // fall back to an authored element of the same type (the plan grid tool
  // also creates grid elements with start/end params).
  if (ref.kind === "grid") return resolveGridReference(ref, elements, ctx.grids);
  if (ref.kind === "level") return resolveLevelReference(ref, elements, ctx.levels);
  if (ref.kind === "work-plane") {
    // No work-plane model exists in the repo (no store, no geometry), so a
    // work-plane reference has nothing to resolve against. Returning null
    // keeps the dimension invalid ("?") instead of inventing a point.
    ref.valid = false;
    return null;
  }

  const el = elements.find((e) => e.id === ref.elementId);
  if (!el) {
    ref.valid = false;
    return null;
  }
  const p = el.params;

  // Hosted elements (door / window / opening) sit on a host wall: their
  // centre is the host-wall point at offsetAlongHost. Resolving against
  // the host is what makes the dimension follow the wall when it moves.
  if (ref.kind === "hosted" || ref.kind === "opening") {
    return resolveHostedReference(ref, el, elements);
  }

  if (ref.kind === "element-endpoint" && p.start && p.end) {
    const pt = ref.endpointIndex === 0 ? p.start : p.end;
    return [pt[0], p.elevation, pt[1]];
  }
  if (ref.kind === "element-center") {
    if (p.start && p.end) return [(p.start[0] + p.end[0]) / 2, p.elevation, (p.start[1] + p.end[1]) / 2];
    if (p.point) return [p.point[0], p.elevation, p.point[1]];
  }
  if (ref.kind === "element-axis") {
    if (p.start && p.end) return [(p.start[0] + p.end[0]) / 2, p.elevation, (p.start[1] + p.end[1]) / 2];
    if (p.point) return [p.point[0], p.elevation, p.point[1]];
  }
  if (ref.kind === "element-face" && p.start && p.end) {
    const dx = p.end[0] - p.start[0];
    const dz = p.end[1] - p.start[1];
    const L = Math.hypot(dx, dz) || 1;
    const nx = -dz / L;
    const nz = dx / L;
    const half = (p.thickness ?? 0.2) / 2;
    const side = (ref.faceIndex ?? 0) === 0 ? 1 : -1;
    const mx = (p.start[0] + p.end[0]) / 2;
    const mz = (p.start[1] + p.end[1]) / 2;
    return [mx + nx * half * side, p.elevation, mz + nz * half * side];
  }
  if (ref.kind === "element-face" && p.point) {
    return resolvePointFaceReference(ref, el);
  }
  return null;
}

/** Point on a grid line: endpointIndex 0 → start, 1 → end, else midpoint. */
function gridLinePoint(
  start: [number, number],
  end: [number, number],
  endpointIndex: 0 | 1 | undefined,
  elevation: number,
): [number, number, number] {
  const pt = endpointIndex === 0
    ? start
    : endpointIndex === 1
      ? end
      : [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  return [pt[0], elevation, pt[1]];
}

function resolveGridReference(
  ref: Reference,
  elements: readonly AuthoredElement[],
  grids: readonly GridDatum[] | undefined,
): [number, number, number] | null {
  const datum = grids?.find((g) => g.id === ref.elementId);
  // Grid datums carry no elevation; plan grids sit at elevation 0.
  if (datum) return gridLinePoint(datum.start, datum.end, ref.endpointIndex, 0);
  const el = elements.find((e) => e.id === ref.elementId && e.type === "grid");
  if (el?.params.start && el?.params.end) {
    return gridLinePoint(el.params.start, el.params.end, ref.endpointIndex, el.params.elevation ?? 0);
  }
  ref.valid = false;
  return null;
}

function resolveLevelReference(
  ref: Reference,
  elements: readonly AuthoredElement[],
  levels: readonly LevelDatum[] | undefined,
): [number, number, number] | null {
  const datum = levels?.find((l) => l.id === ref.elementId);
  if (datum) return [0, datum.elevation, 0];
  const el = elements.find((e) => e.id === ref.elementId && e.type === "level");
  if (el) return [0, el.params.elevation ?? 0, 0];
  // A level has no plan position of its own; the plan generator prints the
  // level label at the origin, so the origin is the level's plan point.
  ref.valid = false;
  return null;
}

/**
 * Centre of a hosted element (door / window / opening) on its host wall.
 * Mirrors the wall-hole path (authoring.ts computeClampedOffset): the
 * drawn opening sits at the clamped offset, so the dimension follows the
 * drawn opening, not a stale raw offset.
 */
function resolveHostedReference(
  ref: Reference,
  el: AuthoredElement,
  elements: readonly AuthoredElement[],
): [number, number, number] | null {
  const p = el.params;
  if (el.hostId) {
    const host = elements.find((e) => e.id === el.hostId);
    if (host?.params.start && host?.params.end) {
      const [ax, az] = host.params.start;
      const [bx, bz] = host.params.end;
      const dx = bx - ax;
      const dz = bz - az;
      const L = Math.hypot(dx, dz);
      if (L > 1e-9) {
        const w = p.width ?? (el.type === "door" ? 0.9 : 1.2);
        const half = w / 2;
        const raw = p.offsetAlongHost ?? L / 2;
        const off = L <= w + 0.02
          ? L / 2
          : Math.max(half, Math.min(L - half, raw));
        return [ax + (dx / L) * off, host.params.elevation, az + (dz / L) * off];
      }
    }
  }
  // Unhosted, or the host is gone: fall back to the element's own geometry.
  if (p.point) return [p.point[0], p.elevation, p.point[1]];
  if (p.start && p.end) {
    return [(p.start[0] + p.end[0]) / 2, p.elevation, (p.start[1] + p.end[1]) / 2];
  }
  ref.valid = false;
  return null;
}

/**
 * Face of a point element (column / footing / equipment): the face of the
 * rectangular footprint the plan generator draws — axis-aligned, centred
 * on params.point, half-width params.thickness/2, half-depth
 * (params.depth ?? params.thickness)/2, with no rotation applied
 * (plan-generator.ts). Face resolution matches the drawn footprint
 * exactly; if the generator ever honours rotation, this must rotate the
 * offset the same way. `side` wins over `faceIndex`; without either, 0 is
 * the +X face and 1 the −X face (the linear-face convention).
 */
function resolvePointFaceReference(
  ref: Reference,
  el: AuthoredElement,
): [number, number, number] {
  const p = el.params;
  const pt = p.point!;
  const halfX = (p.thickness ?? p.width ?? 0.2) / 2;
  const halfZ = (p.depth ?? p.thickness ?? 0.2) / 2;
  let ox = 0;
  let oz = 0;
  if (ref.side === "right") ox = halfX;
  else if (ref.side === "left") ox = -halfX;
  else if (ref.side === "top") oz = -halfZ;
  else if (ref.side === "bottom") oz = halfZ;
  else if ((ref.faceIndex ?? 0) === 0) ox = halfX;
  else ox = -halfX;
  return [pt[0] + ox, p.elevation, pt[1] + oz];
}

export function invalidateReferences(refs: Reference[]): void {
  for (const r of refs) {
    r.cachedPosition = undefined;
    r.cachedDirection = undefined;
    r.valid = false;
  }
}