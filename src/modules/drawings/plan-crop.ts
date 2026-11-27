/**
 * Plan crop — pure, unit-testable geometry behind audit gap R14
 * (REVIT_FLOORPLAN_PARITY_AUDIT.md §2 R14): the crop region clips the
 * model, the annotation crop clips annotation only, and a scope box
 * applied to a view crops that view.
 *
 * Revit behaviour (knowledge): the crop region clips model geometry at the
 * boundary (a wall crossing the boundary draws up to it); the annotation
 * crop is a separate, usually larger boundary that clips annotation only —
 * with Annotation Crop off, annotation is not clipped by the crop region
 * at all; a scope box applied to a view crops the view to the box.
 *
 * This module is pure: it knows nothing about the stores. Callers resolve
 * the effective crop from the view's stored crop + the scope boxes applied
 * to the view (see resolvePlanCrop) and hand it to generatePlanView via
 * PlanGenerationOptions.crop. The generator applies it with
 * applyCropToPlanGeometry just before computing bounds, so the returned
 * bounds cover the cropped geometry only.
 */

import type {
  PlanArc, PlanCrop, PlanFill, PlanSegment, PlanText,
} from "./plan-types";

/** A ViewDef.crop value: x = minX (world m), y = minZ (world m). */
export interface ViewCropRect {
  x: number; y: number; w: number; h: number;
}

/** A scope box footprint + elevation band, in the shape scope-box.ts stores. */
export interface ScopeBoxCropInput {
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
}

/** A 2D rect in world XZ metres. */
export interface CropRect {
  minX: number; minZ: number; maxX: number; maxZ: number;
}

/** True when the rect has positive area (degenerate rects cull everything). */
export function isValidCropRect(r: CropRect | null | undefined): r is CropRect {
  return !!r && Number.isFinite(r.minX) && Number.isFinite(r.minZ)
    && Number.isFinite(r.maxX) && Number.isFinite(r.maxZ)
    && r.maxX > r.minX && r.maxZ > r.minZ;
}

/** ViewDef.crop ({x, y, w, h}) → XZ rect, or null when there is no crop. */
export function viewDefCropToRect(crop: ViewCropRect | null | undefined): CropRect | null {
  if (!crop || !(crop.w > 0) || !(crop.h > 0)) return null;
  if (![crop.x, crop.y, crop.w, crop.h].every(Number.isFinite)) return null;
  return { minX: crop.x, minZ: crop.y, maxX: crop.x + crop.w, maxZ: crop.y + crop.h };
}

/** XZ rect → ViewDef.crop ({x, y, w, h}). */
export function rectToViewDefCrop(r: CropRect): ViewCropRect {
  return { x: r.minX, y: r.minZ, w: r.maxX - r.minX, h: r.maxZ - r.minZ };
}

/** Scope box → effective crop (XZ footprint + Y elevation band). */
export function scopeBoxToCrop(box: ScopeBoxCropInput): PlanCrop {
  return {
    minX: box.min.x, minZ: box.min.z, maxX: box.max.x, maxZ: box.max.z,
    minY: box.min.y, maxY: box.max.y,
  };
}

/**
 * Intersection of two crops. The result may be inverted (min > max) when
 * the inputs are disjoint — an inverted rect culls everything, which is
 * the correct empty view when a scope box does not overlap the crop
 * region. Y bands intersect only when both sides carry one; a side
 * without a band does not constrain Y.
 */
export function intersectCrops(a: PlanCrop, b: PlanCrop): PlanCrop {
  const minY = a.minY != null && b.minY != null ? Math.max(a.minY, b.minY)
    : (a.minY ?? b.minY);
  const maxY = a.maxY != null && b.maxY != null ? Math.min(a.maxY, b.maxY)
    : (a.maxY ?? b.maxY);
  return {
    minX: Math.max(a.minX, b.minX),
    minZ: Math.max(a.minZ, b.minZ),
    maxX: Math.min(a.maxX, b.maxX),
    maxZ: Math.min(a.maxZ, b.maxZ),
    ...(minY != null ? { minY } : {}),
    ...(maxY != null ? { maxY } : {}),
  };
}

/**
 * The effective crop for one view: the view's stored crop rect (null = the
 * whole model) intersected with every scope box applied to the view.
 * Returns null when there is nothing to crop by.
 */
export function resolvePlanCrop(opts: {
  viewCrop?: ViewCropRect | null;
  scopeBoxes?: ReadonlyArray<ScopeBoxCropInput>;
}): PlanCrop | null {
  let crop: PlanCrop | null = null;
  const rect = viewDefCropToRect(opts.viewCrop ?? null);
  if (rect) crop = { ...rect };
  for (const box of opts.scopeBoxes ?? []) {
    const boxCrop = scopeBoxToCrop(box);
    crop = crop ? intersectCrops(crop, boxCrop) : boxCrop;
  }
  return crop;
}

/** True when the point is inside the crop rect (edges count as inside). */
export function pointInCrop(x: number, z: number, crop: CropRect): boolean {
  return x >= crop.minX && x <= crop.maxX && z >= crop.minZ && z <= crop.maxZ;
}

/** True when the axis-aligned box intersects the crop rect. */
export function bboxIntersectsCrop(
  minX: number, minZ: number, maxX: number, maxZ: number, crop: CropRect,
): boolean {
  return minX <= crop.maxX && maxX >= crop.minX && minZ <= crop.maxZ && maxZ >= crop.minZ;
}

/**
 * Clip one segment to the rect (Liang–Barsky). Returns the clipped
 * endpoints, or null when the segment lies fully outside. A segment that
 * only touches the boundary keeps a zero-length clip and is dropped by the
 * caller via the min-length rule.
 */
export function clipSegmentToCrop(
  x1: number, z1: number, x2: number, z2: number, crop: CropRect,
): [number, number, number, number] | null {
  const dx = x2 - x1, dz = z2 - z1;
  let t0 = 0, t1 = 1;
  const p = [-dx, dx, -dz, dz];
  const q = [x1 - crop.minX, crop.maxX - x1, z1 - crop.minZ, crop.maxZ - z1];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
      continue;
    }
    const r = q[i] / p[i];
    if (p[i] < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  if (t0 > t1) return null;
  return [x1 + t0 * dx, z1 + t0 * dz, x1 + t1 * dx, z1 + t1 * dz];
}

/**
 * Clip a polygon to the rect (Sutherland–Hodgman, one edge at a time).
 * Returns the clipped ring, or an empty array when nothing survives.
 */
export function clipPolygonToCrop(
  points: ReadonlyArray<readonly [number, number]>, crop: CropRect,
): Array<[number, number]> {
  type Pt = [number, number];
  let poly: Pt[] = points.map(([x, z]) => [x, z] as Pt);
  const edges: Array<{ inside: (p: Pt) => boolean; cross: (a: Pt, b: Pt) => Pt }> = [
    { inside: ([x]) => x >= crop.minX, cross: (a, b) => [crop.minX, a[1] + ((b[1] - a[1]) * (crop.minX - a[0])) / (b[0] - a[0])] },
    { inside: ([x]) => x <= crop.maxX, cross: (a, b) => [crop.maxX, a[1] + ((b[1] - a[1]) * (crop.maxX - a[0])) / (b[0] - a[0])] },
    { inside: ([, z]) => z >= crop.minZ, cross: (a, b) => [a[0] + ((b[0] - a[0]) * (crop.minZ - a[1])) / (b[1] - a[1]), crop.minZ] },
    { inside: ([, z]) => z <= crop.maxZ, cross: (a, b) => [a[0] + ((b[0] - a[0]) * (crop.maxZ - a[1])) / (b[1] - a[1]), crop.maxZ] },
  ];
  for (const edge of edges) {
    if (!poly.length) break;
    const next: Pt[] = [];
    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i];
      const prev = poly[(i + poly.length - 1) % poly.length];
      const curIn = edge.inside(cur);
      const prevIn = edge.inside(prev);
      if (curIn) {
        if (!prevIn) next.push(edge.cross(prev, cur));
        next.push(cur);
      } else if (prevIn) {
        next.push(edge.cross(prev, cur));
      }
    }
    poly = next;
  }
  return poly;
}

/** True when the arc's bounding circle intersects the crop rect. */
export function arcIntersectsCrop(cx: number, cz: number, r: number, crop: CropRect): boolean {
  return bboxIntersectsCrop(cx - r, cz - r, cx + r, cz + r, crop);
}

/**
 * Apply a crop to generated plan geometry, in place of a fresh PlanView.
 * Segments are clipped to the boundary (a wall crossing the boundary
 * draws up to it); fills are clipped the same way; arcs survive whole
 * when their bounding circle intersects the rect (arc clipping is a
 * follow-up — a door swing near the boundary keeps its full arc); texts
 * are culled when their anchor falls outside, except grid bubbles, which
 * clamp onto the boundary like Revit grid heads at a crop edge.
 */
export function applyCropToPlanGeometry(
  input: {
    segments: PlanSegment[];
    arcs: PlanArc[];
    texts: PlanText[];
    fills: PlanFill[];
  },
  crop: PlanCrop,
): { segments: PlanSegment[]; arcs: PlanArc[]; texts: PlanText[]; fills: PlanFill[] } {
  const rect: CropRect = { minX: crop.minX, minZ: crop.minZ, maxX: crop.maxX, maxZ: crop.maxZ };
  const segments: PlanSegment[] = [];
  for (const s of input.segments) {
    const clipped = clipSegmentToCrop(s.x1, s.z1, s.x2, s.z2, rect);
    if (!clipped) continue;
    // Drop slivers left by the clip (same 5 mm floor as the generator).
    if (Math.hypot(clipped[2] - clipped[0], clipped[3] - clipped[1]) < 0.005) continue;
    segments.push({ ...s, x1: clipped[0], z1: clipped[1], x2: clipped[2], z2: clipped[3] });
  }
  const arcs = input.arcs.filter((a) => arcIntersectsCrop(a.cx, a.cz, a.r, rect));
  const texts: PlanText[] = [];
  for (const t of input.texts) {
    if (t.kind === "grid") {
      // Grid bubbles stay visible at the crop boundary (Revit grid heads).
      texts.push({
        ...t,
        x: Math.min(Math.max(t.x, rect.minX), rect.maxX),
        z: Math.min(Math.max(t.z, rect.minZ), rect.maxZ),
      });
      continue;
    }
    if (pointInCrop(t.x, t.z, rect)) texts.push(t);
  }
  const fills: PlanFill[] = [];
  for (const f of input.fills) {
    if (!f.points || f.points.length < 3) continue;
    const clipped = clipPolygonToCrop(f.points, rect);
    if (clipped.length < 3) continue;
    fills.push({ ...f, points: clipped });
  }
  return { segments, arcs, texts, fills };
}
