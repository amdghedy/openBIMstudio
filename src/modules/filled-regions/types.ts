/**
 * Filled regions & masking regions — 2D detail annotation.
 *
 * Filled regions are closed polygons drawn in 2D views (plans, sections,
 * details) with a hatch pattern fill. Masking regions hide underlying
 * geometry behind a solid mask. BIM: Annotate > Detail > Region >
 * Filled Region / Masking Region.
 *
 * Pure module: no DOM — safe to unit-test in Node and to persist through
 * the project document (serializeRegions / loadRegions).
 */

import { getPattern } from "../detail-patterns/hatch-patterns";
import { generateFillPatternGeometry } from "../fill-patterns/types";
import { fillPatternsStore } from "../fill-patterns/store";
import {
  clipLinesToPolygon, polygonBBox, pointInPolygon,
  translatePolygon, type PolyPt, type Segment2D,
} from "./polygon";

/** Region type: filled (hatch pattern) or masking (hide geometry). */
export interface Region2D {
  id: string;
  viewId: string;
  type: "filled" | "masking" | "plan-region";
  /**
   * Closed polygon boundary [x, z] in plan world metres — the same frame
   * every SceneEntity uses. (Batch 2 Wave 2: the contract used to say
   * y = -world Z, but the only writer, the plan workspace, always stored
   * [x, z]; the cut-plane test was the one reader that believed the doc,
   * so it tested the mirror image of the drawn outline. The stored data
   * was right and the doc was wrong, so the convention is now [x, z] and
   * existing records need no coordinate conversion.)
   */
  boundary: Array<[number, number]>;
  /** For filled regions: hatch pattern ID (from hatch-patterns.ts). */
  pattern?: string;
  /** For filled regions: user pattern multiplier (1 = paper-true spacing). */
  patternScale?: number;
  /** For filled regions: pattern rotation in degrees. */
  patternRotation?: number;
  /** For filled regions: pattern (foreground) color. */
  color?: string;
  /** For filled regions: solid tint drawn under the pattern (null = none). */
  background?: string;
  /** For masking regions: opacity (0 = fully transparent, 1 = opaque white). */
  maskOpacity?: number;
  /** Boundary line weight (paper mm). */
  lineWeightMm: number;
  /** Boundary line color. */
  lineColor: string;
  /**
   * Plan region only: the cut plane elevation (metres, absolute) this boundary
   * overrides the view's cut plane with. Revit's Plan Region tool does exactly
   * this: a low soffit or a raised counter shows cut inside the outline while
   * the rest of the view keeps the view's own cut plane.
   */
  cutPlane?: number;
  /**
   * Set when this record arrived under a legacy `plan:<levelName>` key
   * that no level in the open project resolves to. The record is kept
   * (lossless: it serializes back out untouched and migration retries on
   * the next load/render) but draws nowhere until its level exists.
   */
  legacyUnresolved?: boolean;
  createdAt: number;
}

export type RegionDraft = Omit<Region2D, "id" | "createdAt">;

const regionsByView = new Map<string, Region2D[]>();
let idCounter = 0;

function ensureArr(viewId: string): Region2D[] {
  let arr = regionsByView.get(viewId);
  if (!arr) {
    arr = [];
    regionsByView.set(viewId, arr);
  }
  return arr;
}

/** Add a filled or masking region to a view. */
export function addRegion(region: RegionDraft): Region2D {
  const r: Region2D = {
    ...region,
    id: `region-${++idCounter}`,
    createdAt: Date.now(),
  };
  ensureArr(r.viewId).push(r);
  return r;
}

/** Get all regions for a view. */
export function getRegions(viewId: string): Region2D[] {
  return regionsByView.get(viewId) ?? [];
}

/** Number of regions across all views (diagnostics/tests). */
export function countRegions(): number {
  let n = 0;
  for (const arr of regionsByView.values()) n += arr.length;
  return n;
}

/** Remove a region from a view. Returns true when something was removed. */
export function removeRegion(viewId: string, id: string): boolean {
  const arr = regionsByView.get(viewId);
  if (!arr) return false;
  const before = arr.length;
  regionsByView.set(viewId, arr.filter((r) => r.id !== id));
  return regionsByView.get(viewId)!.length < before;
}

/** Patch a region (pattern / colors / opacity / boundary). Returns the region or null. */
export function updateRegion(
  viewId: string, id: string, patch: Partial<RegionDraft>,
): Region2D | null {
  const r = (regionsByView.get(viewId) ?? []).find((x) => x.id === id);
  if (!r) return null;
  Object.assign(r, patch);
  return r;
}

/** Translate a region's whole boundary. Returns the region or null. */
export function moveRegion(viewId: string, id: string, dx: number, dy: number): Region2D | null {
  const r = (regionsByView.get(viewId) ?? []).find((x) => x.id === id);
  if (!r) return null;
  r.boundary = translatePolygon(r.boundary.map(([x, y]) => ({ x, y })), dx, dy)
    .map((p) => [p.x, p.y] as [number, number]);
  return r;
}

/**
 * Topmost region whose boundary segment lies within `tol` of the point, or
 * whose interior contains the point (masking beats filled at equal depth —
 * later-created wins first, matching paint order).
 */
export function hitTestRegion(
  viewId: string, x: number, y: number, tol = 0,
): Region2D | null {
  const arr = regionsByView.get(viewId) ?? [];
  for (let i = arr.length - 1; i >= 0; i--) {
    const r = arr[i];
    if (r.boundary.length < 3) continue;
    const poly: PolyPt[] = r.boundary.map(([px, py]) => ({ x: px, y: py }));
    if (pointInPolygon(x, y, poly)) return r;
    for (let a = 0, b = r.boundary.length - 1; a < r.boundary.length; b = a++) {
      const p1 = r.boundary[b], p2 = r.boundary[a];
      const d = distToSeg(x, y, p1[0], p1[1], p2[0], p2[1]);
      if (d <= tol) return r;
    }
  }
  return null;
}

function distToSeg(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}

export interface RegionEntity {
  region: Region2D;
  /** Closed boundary polygon (same frame as the boundary). */
  points: Array<[number, number]>;
  /** Mask fill: solid white at the given opacity. */
  maskOpacity?: number;
  /** Filled region solid tint under the pattern (if any). */
  fillColor?: string;
  /** Clipped hatch pattern lines (same frame as the boundary). */
  patternLines?: Segment2D[];
  lineColor: string;
  lineWeightMm: number;
}

/** Line-count safety valve for pathological bounding boxes. */
const MAX_PATTERN_LINES = 6000;

/**
 * Build render entities for a view: boundary polygon, mask/tint fill and
 * hatch pattern lines clipped to the region boundary. Pattern generation
 * happens in the caller's coordinate frame — supply `unitPerMm` to scale the
 * paper-true pattern spacing (1 unit = unitPerMm millimetres of paper);
 * omit it to treat coordinates as paper millimetres directly.
 */
export function regionsToEntities(viewId: string, unitPerMm = 1): RegionEntity[] {
  const out: RegionEntity[] = [];
  for (const r of getRegions(viewId)) {
    if (r.boundary.length < 3) continue;
    const poly: PolyPt[] = r.boundary.map(([px, py]) => ({ x: px, y: py }));
    const entity: RegionEntity = {
      region: r,
      points: r.boundary,
      lineColor: r.lineColor,
      lineWeightMm: r.lineWeightMm,
    };
    if (r.type === "plan-region") {
      // A plan region is a cut-plane override, not a drawing: it shows its
      // boundary (so it can be selected and moved) and nothing else.
      out.push(entity);
      continue;
    } else if (r.type === "masking") {
      entity.maskOpacity = r.maskOpacity ?? 1;
    } else {
      const pat = getPattern(r.pattern ?? "ANSI31");
      if (r.background) entity.fillColor = r.background;
      if (!pat && r.pattern) {
        // Unified registry (Wave 3): tile and user fill patterns fill
        // regions too, not only the detail library. Drafting patterns
        // are paper-true via unitPerMm; patternScale/rotation apply
        // about the region centroid.
        const viewScale = Math.max(1, unitPerMm * 1000);
        const scaleF = Math.max(0.1, r.patternScale ?? 1);
        const rot = ((r.patternRotation ?? 0) * Math.PI) / 180;
        const cx = r.boundary.reduce((a, q) => a + q[0], 0) / r.boundary.length;
        const cy = r.boundary.reduce((a, q) => a + q[1], 0) / r.boundary.length;
        // Generate over an expanded boundary so shrinking the pattern
        // (scaleF < 1) still covers the region after the transform.
        const grow = Math.max(1, 1 / scaleF) * 1.5;
        const genPoly = r.boundary.map(([x, y]) => [
          cx + (x - cx) * grow, cy + (y - cy) * grow,
        ] as [number, number]);
        const geo = generateFillPatternGeometry(
          r.pattern, genPoly, viewScale, fillPatternsStore.list(),
        );
        const xf = (x: number, y: number): [number, number] => {
          const dx = (x - cx) * scaleF, dy = (y - cy) * scaleF;
          return [
            cx + dx * Math.cos(rot) - dy * Math.sin(rot),
            cy + dx * Math.sin(rot) + dy * Math.cos(rot),
          ];
        };
        const lines: Segment2D[] = geo.lines.map((l) => {
          const [x1, y1] = xf(l.x0, l.y0);
          const [x2, y2] = xf(l.x1, l.y1);
          return { x1, y1, x2, y2 };
        });
        for (const dot of geo.dots) {
          const [x, y] = xf(dot.x, dot.y);
          const rr = dot.radius * scaleF;
          lines.push({ x1: x - rr, y1: y, x2: x + rr, y2: y });
          lines.push({ x1: x, y1: y - rr, x2: x, y2: y + rr });
        }
        if (lines.length <= MAX_PATTERN_LINES) {
          entity.patternLines = clipLinesToPolygon(lines, poly);
        }
      }
      if (pat) {
        // Pattern generators work in paper millimetres (spacing 3 = 3 mm at 1:1).
        // Scale the boundary into that frame, generate, then map back.
        const inv = 1 / Math.max(1e-9, unitPerMm);
        const paperPoly: PolyPt[] = poly.map((p) => ({ x: p.x * inv, y: p.y * inv }));
        const bb = polygonBBox(paperPoly);
        const scale = Math.max(0.1, r.patternScale ?? 1);
        const spacingGuess = 3 * scale;
        const diag = Math.hypot(bb.maxX - bb.minX, bb.maxY - bb.minY);
        if (diag / spacingGuess <= MAX_PATTERN_LINES) {
          const lines = pat.generate(bb, scale, r.patternRotation ?? 0);
          const clipped = clipLinesToPolygon(lines, paperPoly);
          entity.patternLines = clipped.map((l) => ({
            x1: l.x1 * unitPerMm, y1: l.y1 * unitPerMm,
            x2: l.x2 * unitPerMm, y2: l.y2 * unitPerMm,
          }));
        }
      }
    }
    out.push(entity);
  }
  return out;
}

/**
 * Plan regions of one view, as cut-plane overrides.
 *
 * Only regions that carry a cut plane are returned: a filled or masking region
 * is a drawing, and must not move the cut plane of anything.
 */
export function cutPlaneRegionsForView(viewId: string): Array<{
  id: string;
  /** Closed boundary as [x, z] plan world metres, like Region2D.boundary. */
  boundary: Array<[number, number]>;
  cutPlane: number;
}> {
  return getRegions(viewId)
    .filter((r) => typeof r.cutPlane === "number" && Number.isFinite(r.cutPlane) && r.boundary.length >= 3)
    .map((r) => ({ id: r.id, boundary: r.boundary, cutPlane: r.cutPlane as number }));
}

/**
 * A cut-plane function for one view: the region's plane inside its outline, the
 * view's own plane everywhere else. Null when the view has no plan regions, so
 * callers keep their existing single-plane path.
 *
 * The boundary is [x, z] plan world metres (see Region2D), and the
 * caller's fallback cut is absolute metres.
 */
export function planRegionCutPlaneAt(
  viewId: string,
  fallbackCut: number,
): ((x: number, z: number) => number) | null {
  const regions = cutPlaneRegionsForView(viewId);
  if (!regions.length) return null;
  return (x: number, z: number): number => {
    const y = z;
    for (const r of regions) {
      const poly = r.boundary;
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0], yi = poly[i][1];
        const xj = poly[j][0], yj = poly[j][1];
        const crosses = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
        if (crosses) inside = !inside;
      }
      if (inside) return r.cutPlane;
    }
    return fallbackCut;
  };
}

/** Highest cut plane among a view's plan regions (absolute metres), 0 when none. */
export function planRegionHighestCut(viewId: string): number {
  const regions = cutPlaneRegionsForView(viewId);
  return regions.length ? Math.max(...regions.map((r) => r.cutPlane)) : 0;
}

/** Serialize every region of every view for project persistence. */
export function serializeRegions(): Region2D[] {
  const all: Region2D[] = [];
  for (const arr of regionsByView.values()) all.push(...arr);
  return JSON.parse(JSON.stringify(all)) as Region2D[];
}

/** Legacy region key prefix: regions were keyed `plan:<levelName>`. */
export const LEGACY_REGION_KEY_PREFIX = "plan:";

/** Resolves a legacy level name to that level's plan ViewDef id, or null. */
export type LegacyRegionViewResolver = (levelName: string) => string | null;

let legacyResolver: LegacyRegionViewResolver | null = null;

/**
 * Register how legacy `plan:<levelName>` keys map to plan view ids. The
 * plan workspace registers this (it owns level selection); the annotation
 * layer and plan generator also run migration directly, so a sheet drawn
 * before the workspace ever opened still finds its regions.
 */
export function setLegacyRegionViewResolver(fn: LegacyRegionViewResolver | null): void {
  legacyResolver = fn;
}

/** True while any record still sits under a legacy `plan:<name>` key. */
export function hasLegacyRegionKeys(): boolean {
  for (const key of regionsByView.keys()) {
    if (key.startsWith(LEGACY_REGION_KEY_PREFIX)) return true;
  }
  return false;
}

/**
 * Rekey legacy `plan:<levelName>` records onto the level's plan ViewDef
 * id — the id a sheet names, and the id the plan generator looks the
 * cut plane up by. Lossless: boundary and every field ride along
 * unchanged; a name no level resolves to keeps its record under the
 * legacy key, flagged `legacyUnresolved`, for the next attempt.
 */
export function migrateLegacyRegionKeys(
  resolve: LegacyRegionViewResolver | null = legacyResolver,
): { migrated: number; unresolved: number } {
  let migrated = 0, unresolved = 0;
  if (!resolve) return { migrated, unresolved };
  for (const [key, arr] of [...regionsByView.entries()]) {
    if (!key.startsWith(LEGACY_REGION_KEY_PREFIX)) continue;
    const levelName = key.slice(LEGACY_REGION_KEY_PREFIX.length);
    let target: string | null = null;
    try { target = resolve(levelName); } catch { target = null; }
    if (!target || target === key) {
      for (const r of arr) r.legacyUnresolved = true;
      unresolved += arr.length;
      continue;
    }
    regionsByView.delete(key);
    for (const r of arr) {
      r.viewId = target;
      delete r.legacyUnresolved;
      ensureArr(target).push(r);
      migrated += 1;
    }
  }
  return { migrated, unresolved };
}

/** Replace the whole store from persisted data, migrating legacy keys. */
export function loadRegions(data: unknown): void {
  regionsByView.clear();
  if (!Array.isArray(data)) return;
  for (const raw of data) {
    try {
      const r = raw as Region2D;
      if (!r || typeof r.viewId !== "string" || !Array.isArray(r.boundary)) continue;
      ensureArr(r.viewId).push({ ...r });
      // keep the id counter ahead of restored ids
      const m = /^region-(\d+)$/.exec(r.id ?? "");
      if (m) idCounter = Math.max(idCounter, Number(m[1]));
    } catch {
      /* skip malformed entries */
    }
  }
  migrateLegacyRegionKeys();
}

/** Drop every region of one view. */
export function clearRegionsFor(viewId: string): void {
  regionsByView.delete(viewId);
}

/** Back-compat shape used by older callers (flat entity list with fill info). */
export function regionsToFlatEntities(viewId: string): Array<{
  points: Array<[number, number]>;
  closed: boolean;
  color: string;
  fillColor?: string;
  fillOpacity?: number;
  lineColor: string;
  lineWeight: number;
}> {
  return regionsToEntities(viewId).map((e) => ({
    points: e.points,
    closed: true,
    color: e.lineColor,
    fillColor: e.region.type === "masking" ? "#ffffff" : e.fillColor,
    fillOpacity: e.maskOpacity ?? (e.fillColor ? 1 : 0),
    lineColor: e.lineColor,
    lineWeight: e.lineWeightMm,
  }));
}
