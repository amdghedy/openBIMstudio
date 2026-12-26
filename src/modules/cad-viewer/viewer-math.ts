/**
 * Pure geometry for the CAD Editor: view transform, picking, snapping, measuring, units, text search.
 * No DOM, no rendering; everything works on the flattened DxfEntity vocabulary the DXF/DWG readers produce.
 */
import { findFont } from "../drawings/cad-styles";
import { fontStackFor } from "./font-catalogue";
import { resolvedOf } from "../drawings/block-refs";
import type { DxfEntity, DxfInsert, DxfLayout, DxfPoint, DxfUnits, DxfViewport } from "../drawings/dxf-types";
import { bulgeArc, polylineArea, polylineBBox, polylineLength, tessellatePolyline } from "../drawings/dxf-geometry";
import { pointInPolygon } from "../drawings/hatch-patterns";
import { tableCorners, tableFrame, tableHeight, tableWidth, translateTable } from "../drawings/cad-table";
import { mtextLineBreaks, percentRuns } from "../drawings/mtext";

export type Pt = { x: number; y: number };
export interface BBox { minX: number; minY: number; maxX: number; maxY: number }

/* ── INSERT resolution ─────────────────────────────────────────────── */
/**
 * 2D-24: how an INSERT's geometry is resolved for bbox / pick / snap.
 * The plain resolver returns the definition as stored; a dynamic block
 * whose parameters move geometry (a stretch, a flip, a visibility state)
 * resolves differently, and the base geometry is stale for it — its bbox
 * is too small, its snap points sit where the geometry used to be, and
 * picks near the moved geometry miss. The viewer installs its
 * dynamic-aware resolver (resolvedDynOf) at open; everything else keeps
 * the plain default. This mirrors block-refs' setActiveBlocks: a
 * module-level hook, not an import of viewer state into this pure module.
 */
let insertResolver: (ins: DxfInsert) => DxfEntity[] = resolvedOf;
/** Install the INSERT resolver for entityBBox / distToEntity / keyPoints. Pass nothing to restore the plain resolver. */
export function setInsertResolver(fn?: (ins: DxfInsert) => DxfEntity[]): void {
  insertResolver = fn ?? resolvedOf;
}

/* ───────────────────────── view transform ───────────────────────── */

/** World point (cx, cy) at canvas centre; scale = px per world unit; screen Y down.
 *  `rot` (deg): extra upright rotation applied in world space before projection
 *  so drawings saved at an angle match the embedded PNG/top view orientation. */
export interface View { cx: number; cy: number; scale: number; w: number; h: number; rot?: number }

function rotPair(v: View, x: number, y: number): Pt {
  const a = ((v.rot ?? 0) * Math.PI) / 180;
  if (!a) return { x, y };
  const c = Math.cos(a), s = Math.sin(a);
  const dx = x - v.cx, dy = y - v.cy;
  return { x: v.cx + dx * c - dy * s, y: v.cy + dx * s + dy * c };
}

function invRotPair(v: View, x: number, y: number): Pt {
  const a = (-(v.rot ?? 0) * Math.PI) / 180;
  if (!a) return { x, y };
  const c = Math.cos(a), s = Math.sin(a);
  const dx = x - v.cx, dy = y - v.cy;
  return { x: v.cx + dx * c - dy * s, y: v.cy + dx * s + dy * c };
}

export const worldToScreen = (v: View, x: number, y: number): Pt => {
  const p = rotPair(v, x, y);
  return { x: v.w / 2 + (p.x - v.cx) * v.scale, y: v.h / 2 - (p.y - v.cy) * v.scale };
};
export const screenToWorld = (v: View, sx: number, sy: number): Pt => {
  const x = v.cx + (sx - v.w / 2) / v.scale;
  const y = v.cy - (sy - v.h / 2) / v.scale;
  return invRotPair(v, x, y);
};

/**
 * Bounds after adding geometry `added`. A blank drawing carries a placeholder frame (0,0)-(100,100) so the canvas has
 * something to show; the first real geometry must REPLACE it, otherwise ZOOM EXTENTS fits the placeholder and a small
 * drawing is drawn tiny in a corner (and off-screen for picks).
 */
export function extendBounds(current: BBox | null, wasEmpty: boolean, added: BBox): BBox {
  return wasEmpty || !current ? added : unionBBox(current, added);
}

/**
 * The box a file declares as its extents, or null when it cannot say where the
 * drawing sits.
 *
 * Both axes must have real extent. A DXF without a HEADER section reports
 * extents from entity insertion points only, so its box has height 0 (and stops
 * at the last insertion point, not at the glyphs). Fitting that box divides by
 * a zero height: the open frames nothing, the drawing fills the screen at a
 * random zoom, and a two-text file renders both texts at a size where a thin
 * stroke and a bold one cover the same pixels. Such a box is not an answer to
 * "where am I", so the caller falls back to the drawing's own geometry.
 */
export function usableExtentsBox(ex: { min?: Pt | null; max?: Pt | null } | null | undefined): BBox | null {
  if (!ex || !ex.min || !ex.max) return null;
  const b: BBox = { minX: ex.min.x, minY: ex.min.y, maxX: ex.max.x, maxY: ex.max.y };
  if (!Number.isFinite(b.minX + b.minY + b.maxX + b.maxY)) return null;
  if (!(b.maxX > b.minX) || !(b.maxY > b.minY)) return null;
  return b;
}


/**
 * The extent of the geometry in the frame the user actually sees.
 *
 * fitView() fits the axis-aligned world box, so on a rotated view it fits the
 * box's rotated corners - a diamond - and zooms out to twice the drawing's real
 * footprint. His file is the case that shows it: the corridor's world box is
 * 7,925 x 5,637 ft but the corridor itself is about 8,800 x 2,000 ft once turned
 * by the 41.4 degrees the file stores. Fitting the world box leaves the corridor
 * a band across 38% of the window; his native viewer fills the width.
 *
 * This measures the geometry in view space instead: every entity box is rotated
 * by the view rotation, and the union of those boxes is what gets fitted. The
 * centre is mapped back to world coordinates by the caller.
 *
 * `within` keeps the fit to the part of the drawing the file declares as its
 * extents, so stray geometry 3 million units away cannot pull the frame open.
 */
export function viewSpaceExtent(
  boxes: BBox[], rot = 0, within?: BBox | null, trim = false,
): BBox | null {
  const a = (rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let keep = boxes;
  if (trim && boxes.length >= 40) {
    // Drop boxes that sit far from the bulk of the drawing, measured in the
    // frame the user sees. This is the same idea as robustEntityBounds, but it
    // has to happen after the rotation: a box that is near the corridor in world
    // space can be far from it once the view is turned.
    const vc = boxes.map((b) => {
      const x = (b.minX + b.maxX) / 2, y = (b.minY + b.maxY) / 2;
      return { b, x: x * c - y * s, y: x * s + y * c };
    });
    const med = (a2: number[]) => a2.slice().sort((p, q) => p - q)[Math.floor(a2.length / 2)];
    const mx = med(vc.map((v) => v.x)), my = med(vc.map((v) => v.y));
    const dist = vc.map((v) => Math.hypot(v.x - mx, v.y - my)).sort((p, q) => p - q);
    const limit = dist[Math.floor(dist.length * 0.98)] * 1.05 + 1e-6;
    keep = vc.filter((v) => Math.hypot(v.x - mx, v.y - my) <= limit).map((v) => v.b);
    if (!keep.length) keep = boxes;
  }
  for (const b of keep) {
    if (!Number.isFinite(b.minX + b.minY + b.maxX + b.maxY)) continue;
    if (within && (b.maxX < within.minX || b.minX > within.maxX || b.maxY < within.minY || b.minY > within.maxY)) continue;
    // Clip to the declared extents: an entity that merely crosses them (a long
    // construction line, a leader back to the origin) must not pull the frame
    // open to its own size.
    const cb = within
      ? { minX: Math.max(b.minX, within.minX), minY: Math.max(b.minY, within.minY), maxX: Math.min(b.maxX, within.maxX), maxY: Math.min(b.maxY, within.maxY) }
      : b;
    for (const [x, y] of [[cb.minX, cb.minY], [cb.maxX, cb.minY], [cb.minX, cb.maxY], [cb.maxX, cb.maxY]] as [number, number][]) {
      const vx = x * c - y * s, vy = x * s + y * c;
      if (vx < minX) minX = vx; if (vx > maxX) maxX = vx;
      if (vy < minY) minY = vy; if (vy > maxY) maxY = vy;
    }
  }
  if (!Number.isFinite(minX + minY + maxX + maxY)) return null;
  return { minX, minY, maxX, maxY };
}

/**
 * The extent of the geometry in the frame the user sees, and the view that fits
 * it there.
 */
export function fitViewToGeometry(
  boxes: BBox[], w: number, h: number, margin = 0.06, rot = 0, within?: BBox | null,
  trim = false,
): View | null {
  const ext = viewSpaceExtent(boxes, rot, within, trim);
  if (!ext) return null;
  if (!(ext.maxX > ext.minX) && !(ext.maxY > ext.minY)) return null;
  const a = (rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const bw = Math.max(ext.maxX - ext.minX, 1e-9), bh = Math.max(ext.maxY - ext.minY, 1e-9);
  const scale = Math.min((w * (1 - 2 * margin)) / bw, (h * (1 - 2 * margin)) / bh);
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const vcx = (ext.minX + ext.maxX) / 2, vcy = (ext.minY + ext.maxY) / 2;
  // View space -> world: the inverse of the +rot used above.
  return { cx: vcx * c + vcy * s, cy: -vcx * s + vcy * c, scale, w, h, ...(rot ? { rot } : {}) };
}

/**
 * The frame a saved view's zoom gives when it is centred on `box`.
 *
 * A file can carry a view record that points at empty space and still holds the
 * zoom the native app opens at: his file stores height 1472.23 ft centred at
 * (960.07, 25.64), 610,000 ft away from its geometry at (610,000, 810,000), and
 * his native viewer opens on the geometry at that same height. Keep the stored
 * zoom, put the centre on the drawing.
 */
export function recentreSavedView(
  sv: { height: number; twist?: number } | null | undefined, box: BBox | null,
  w: number, h: number, applyTwist = true,
): View | null {
  if (!sv || !box || !(w > 0) || !(h > 0)) return null;
  if (!Number.isFinite(sv.height) || !(sv.height > 0)) return null;
  const twist = sv.twist && Math.abs(sv.twist % 360) > 0.01 ? norm180(sv.twist) : 0;
  return {
    cx: (box.minX + box.maxX) / 2, cy: (box.minY + box.maxY) / 2,
    scale: h / sv.height, w, h, ...(twist && applyTwist ? { rot: twist } : {}),
  };
}

/**
 * How much of the drawing a frame covers in its tighter dimension: 0.2 means the
 * frame holds a fifth of it, 4 means the frame is four times the drawing and the
 * drawing is a speck inside it. Used to refuse a stored zoom that would open on
 * a sliver or on nothing.
 */
export function frameCoverage(v: View, extent: BBox): number {
  const scale = Math.max(v.scale, 1e-12);
  const fw = v.w / scale, fh = v.h / scale;
  const bw = Math.max(extent.maxX - extent.minX, 1e-9), bh = Math.max(extent.maxY - extent.minY, 1e-9);
  return Math.min(fw / bw, fh / bh);
}

/**
 * Which box a space's tab frames when it is opened.
 *
 * The Model tab frames what the drawing opened on: the file's declared extents
 * (openFit) when it has them, not the box around every bit of geometry it
 * holds. On a real sheet drawing the two differ by more than 2x, and framing
 * the geometry box made Model open as a blob at a 500,000 mm scale bar while
 * the same drawing framed correctly from its DWG. A paper layout keeps its own
 * sheet bounds.
 */
export function tabFitBounds(isModel: boolean, openFit: BBox | null | undefined, spaceBounds: BBox): BBox {
  if (isModel && openFit) return openFit;
  return spaceBounds;
}

/**
 * What the zoom readout measures 100% against.
 *
 * In model space 100% is the view the drawing opened on, not a fit of the content
 * box: contentBounds is the union of everything drawn, which a georeferenced file
 * can widen by millions of units of junk, so an ordinary view of the corridor
 * reads 250,737% and the number means nothing.
 *
 * In a layout the view is paper millimetres, and the model open-fit is a
 * different unit altogether - comparing the two made a sheet that fills the
 * screen read 125,120%. There the base is the sheet's own paper bounds, so a
 * fitted layout reads 100% the way a fitted model view does.
 */
export function zoomReadoutBase(
  layoutIndex: number,
  paperBounds: BBox | null,
  openFit: BBox | null,
): BBox | null {
  if (layoutIndex >= 0) return paperBounds ?? openFit;
  return openFit ?? paperBounds;
}

export function fitView(b: BBox, w: number, h: number, margin = 0.06, rot = 0): View {
  const a = (rot * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const cx0 = (b.minX + b.maxX) / 2, cy0 = (b.minY + b.maxY) / 2;
  // Bounds of the four corners after rotation about centre
  const corners: Pt[] = [
    { x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY },
    { x: b.minX, y: b.maxY }, { x: b.maxX, y: b.maxY },
  ].map((p) => {
    const dx = p.x - cx0, dy = p.y - cy0;
    return { x: cx0 + dx * c - dy * s, y: cy0 + dx * s + dy * c };
  });
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of corners) {
    if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y;
  }
  const bw = Math.max(maxX - minX, 1e-9), bh = Math.max(maxY - minY, 1e-9);
  const scale = Math.min((w * (1 - 2 * margin)) / bw, (h * (1 - 2 * margin)) / bh);
  return {
    cx: cx0,
    cy: cy0,
    scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
    w,
    h,
    rot: rot || undefined,
  };
}

/**
 * View saved in the file (centre + model-space height shown) -> screen view, or null when it is
 * unusable (non-finite, zero size, twisted, or nowhere near the drawing).
 */
const norm180 = (deg: number): number => {
  const x = ((deg + 180) % 360 + 360) % 360 - 180;
  return x === -180 ? 180 : x;
};

/** The saved model view -> editor View. A non-zero $VIEWTWIST is the DVIEW
 *  rotation the native app displays the drawing with — mapped onto View.rot
 *  so the drawing opens exactly as saved (upright for twisted files).
 *  applyTwist=false restores centre/height only (raw world coordinates). */
export function savedViewToView(sv: { cx: number; cy: number; height: number; twist?: number } | undefined, b: BBox | null, w: number, h: number, applyTwist = true): View | null {
  if (!sv || !b || !(w > 0) || !(h > 0)) return null;
  if (![sv.cx, sv.cy, sv.height].every(Number.isFinite) || !(sv.height > 0)) return null;
  const bw = b.maxX - b.minX, bh = b.maxY - b.minY, pad = Math.max(bw, bh) * 0.25;
  if (sv.cx < b.minX - pad || sv.cx > b.maxX + pad || sv.cy < b.minY - pad || sv.cy > b.maxY + pad) return null;
  // A saved view hundreds of times larger/smaller than the drawing is a stale default, not a real view.
  const dim = Math.max(bh, 1e-9);
  if (sv.height > dim * 20 || sv.height < dim / 5000) return null;
  const twist = sv.twist && Math.abs(sv.twist % 360) > 0.01 ? norm180(sv.twist) : 0;
  // VIEWTWIST is applied as a view rotation, and View.rot turns world points by
  // +rot before projection (rotPair). His corridor lies at -37.1 degrees in
  // world space and the stored twist is 41.4, so rot = +twist puts it at +4.3 -
  // horizontal, as his native viewer shows it. rot = -twist put it at -78.6,
  // which is vertical; measured on his file by pixels, both ways.
  return { cx: sv.cx, cy: sv.cy, scale: h / sv.height, w, h, ...(twist && applyTwist ? { rot: twist } : {}) };
}

/**
 * A world point expressed in the drawing's own UCS (name, origin, axes).
 * Native CAD keeps geometry in world coordinates and shows the UCS in its
 * coordinate readout and crosshair; this is that readout's transform. The axes
 * are used as given (unit vectors from the file); a degenerate UCS falls back
 * to world so a malformed file cannot turn the readout into NaN.
 */
export function worldToUcs(p: Pt, ucs: { origin: Pt; xAxis: Pt; yAxis: Pt } | null | undefined): Pt {
  if (!ucs) return { x: p.x, y: p.y };
  const { origin, xAxis, yAxis } = ucs;
  const vals = [origin.x, origin.y, xAxis.x, xAxis.y, yAxis.x, yAxis.y];
  if (!vals.every(Number.isFinite)) return { x: p.x, y: p.y };
  const det = xAxis.x * yAxis.y - xAxis.y * yAxis.x;
  if (Math.abs(det) < 1e-9) return { x: p.x, y: p.y };
  const dx = p.x - origin.x, dy = p.y - origin.y;
  return { x: dx * xAxis.x + dy * xAxis.y, y: dx * yAxis.x + dy * yAxis.y };
}

/**
 * Estimate the dominant axis angle of LINE geometry (degrees, -90..90).
 * Used to upright drawings that were saved with a rotated UCS / view.
 */
export function estimatePrincipalAngle(entities: DxfEntity[], sampleCap = 12000): number {
  const samples: Pt[] = [];
  for (const e of entities) {
    if (samples.length >= sampleCap) break;
    if (e.type === "LINE") {
      samples.push({ x: e.start.x, y: e.start.y }, { x: e.end.x, y: e.end.y });
    } else if (e.type === "LWPOLYLINE" && e.points?.length) {
      for (const pt of e.points) {
        samples.push({ x: pt.x, y: pt.y });
        if (samples.length >= sampleCap) break;
      }
    } else if (e.type === "CIRCLE" || e.type === "ARC") {
      samples.push({ x: e.center.x, y: e.center.y });
    } else if (e.type === "TEXT" || e.type === "POINT") {
      samples.push({ x: e.position.x, y: e.position.y });
    }
  }
  if (samples.length < 16) return 0;

  // Full-circle min-area oriented bounding box (0.5° steps) — reliable for sheets
  // drawn at an arbitrary angle (door schedules, rotated UCS, etc.).
  let bestArea = Infinity;
  let bestAng = 0;
  for (let deg = 0; deg < 180; deg += 0.5) {
    const a = (deg * Math.PI) / 180;
    const c = Math.cos(a), s = Math.sin(a);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of samples) {
      const x = p.x * c - p.y * s;
      const y = p.x * s + p.y * c;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const area = (maxX - minX) * (maxY - minY);
    if (area < bestArea) {
      bestArea = area;
      bestAng = deg;
    }
  }

  // Rotate by -bestAng so the tight box axes align with world X/Y.
  // Prefer the orientation closer to horizontal for the long side.
  let rot = -bestAng;
  // Normalize to [-90, 90]
  while (rot > 90) rot -= 180;
  while (rot < -90) rot += 180;

  // Compare area at rot vs rot±90 — pick the one with larger width (landscape schedules)
  const areaAt = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    const c = Math.cos(a), s = Math.sin(a);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of samples) {
      const x = p.x * c - p.y * s;
      const y = p.x * s + p.y * c;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    return { area: (maxX - minX) * (maxY - minY), w: maxX - minX, h: maxY - minY };
  };
  const a0 = areaAt(-rot);
  const a90 = areaAt(-(rot + 90));
  // Prefer landscape (w >= h) for typical schedule sheets
  if (a90.w >= a90.h && a0.w < a0.h) rot = rot + 90;
  while (rot > 90) rot -= 180;
  while (rot < -90) rot += 180;

  if (Math.abs(rot) < 0.75) return 0;
  return rot;
}

/** Axis-aligned bounds ignoring the farthest 2% of entity centres (outlier junk). */
/**
 * Bounds of everything the drawing contains, with no outlier rejection.
 *
 * This is what fit and the zoom floor use. robustEntityBounds below drops
 * geometry whose centre sits beyond the 98th percentile distance from the
 * median, which is right for a scale bar on a georeferenced file and wrong for
 * navigation: a real drawing can hold two legitimate clusters (a site plan at
 * grid coordinates and a detail block near the origin), and fitting to the
 * trimmed bounds leaves the other cluster off screen with no way to reach it
 * except blind panning.
 */
export function contentBounds(entities: DxfEntity[]): BBox | null {
  let out: BBox | null = null;
  for (const e of entities) {
    const b = entityBBox(e);
    if (!Number.isFinite(b.minX + b.maxX + b.minY + b.maxY)) continue;
    if (b.maxX - b.minX > 1e15 || b.maxY - b.minY > 1e15) continue;
    out = unionBBox(out, b);
  }
  return out;
}

/**
 * The boxes of the primitives a list draws, one per drawn shape: a block
 * reference contributes its resolved geometry, not a single box around it.
 *
 * The outlier trim in the ZOOM EXTENTS fit counts boxes, so the same drawing
 * must give the same sample whether its references are kept native or expanded.
 * A reference-level box made the sample shrink from 96,936 primitives to 5,563
 * references on his layout file, the far geometry went from 1.8% of the sample
 * to 2.0%, the 98th-percentile limit inflated from 4,672 mm to 2,130,633 mm,
 * and ZOOM EXTENTS framed the raw content box: an empty frame. Counting
 * primitives is sample-stable by construction.
 */
export function primitiveBoxes(list: DxfEntity[], max = 400000): BBox[] {
  const out: BBox[] = [];
  const walk = (es: DxfEntity[], depth: number): void => {
    for (const e of es) {
      if (out.length >= max) return;
      if (e.type === "INSERT") {
        // A reference that resolves to nothing (a missing definition) still
        // contributes its insertion point, as it does on screen.
        const kids = depth < 8 ? insertResolver(e) : [];
        if (!kids.length) out.push(entityBBox(e));
        else walk(kids, depth + 1);
      } else out.push(entityBBox(e));
    }
  };
  walk(list, 0);
  return out;
}

export function robustEntityBounds(entities: DxfEntity[]): BBox | null {
  const centers: Pt[] = [];
  const boxes: BBox[] = [];
  for (const e of entities) {
    const b = entityBBox(e);
    if (!Number.isFinite(b.minX + b.maxX + b.minY + b.maxY)) continue;
    if (b.maxX - b.minX > 1e15 || b.maxY - b.minY > 1e15) continue;
    centers.push({ x: (b.minX + b.maxX) * 0.5, y: (b.minY + b.maxY) * 0.5 });
    boxes.push(b);
  }
  if (!boxes.length) return null;
  if (boxes.length < 20) {
    return boxes.reduce((a, b) => unionBBox(a, b)!, boxes[0]);
  }
  const mx = centers.map((c) => c.x).sort((a, b) => a - b);
  const my = centers.map((c) => c.y).sort((a, b) => a - b);
  const med = (a: number[]) => a[Math.floor(a.length / 2)]!;
  const cx = med(mx), cy = med(my);
  const dist = centers.map((c) => Math.hypot(c.x - cx, c.y - cy)).sort((a, b) => a - b);
  const limit = dist[Math.floor(dist.length * 0.98)]! * 1.05 + 1e-6;
  let out: BBox | null = null;
  for (let i = 0; i < boxes.length; i++) {
    if (Math.hypot(centers[i].x - cx, centers[i].y - cy) > limit) continue;
    out = unionBBox(out, boxes[i]);
  }
  return out ?? boxes.reduce((a, b) => unionBBox(a, b)!, boxes[0]);
}

/**
 * What a view actually shows: how many drawable entities sit inside the world
 * rectangle the view covers.
 *
 * A drawing can carry a saved view that points at empty space - a view record
 * from a session spent in an empty corner - and opening on it leaves the user
 * staring at a blank canvas with the drawing loaded. The bounds guard in
 * savedViewToView cannot catch that: the empty corner is inside the content
 * bounds whenever the file also holds anything near the origin. Counting what
 * is in the box is the only honest test, and it is cheap.
 *
 * "Drawable" matters: a box full of zero-extent POINTs and ATTDEFs draws
 * nothing, so an entity counts only when it intersects the box and has extent.
 * The box is axis-aligned in screen space, so a rotated view covers a slightly
 * larger world rectangle; the extra corners are included rather than
 * under-reporting what is visible.
 */
/**
 * True when the view saved inside the file actually frames model-space geometry.
 * A plot layout usually holds more entities than model space (every viewport
 * repeats the drawing and the title block is added), so a density comparison
 * alone opens the sheet on a file the user last left in model space. This
 * answers the question the density comparison cannot: was the file saved
 * looking at the drawing?
 */
/**
 * True when the view's frame covers the whole of `bounds`.
 *
 * A file can carry a saved view that is a small window on part of the drawing.
 * Applying it on open crops the plan at the edges and drags in whatever sits
 * beside it, which is not what "opened the way it was saved" means to the
 * person looking at it: a CAD app opening the same file frames the drawing.
 */
export function viewContainsBounds(v: View, bounds: BBox | null, w: number, h: number): boolean {
  if (!bounds) return false;
  const scale = Math.max(v.scale, 1e-12);
  const hw = w / (2 * scale), hh = h / (2 * scale);
  const a = ((v.rot ?? 0) * Math.PI) / 180;
  const ex = Math.abs(Math.cos(a)) * hw + Math.abs(Math.sin(a)) * hh;
  const ey = Math.abs(Math.sin(a)) * hw + Math.abs(Math.cos(a)) * hh;
  const tol = 1e-6;
  return bounds.minX >= v.cx - ex - tol && bounds.maxX <= v.cx + ex + tol
    && bounds.minY >= v.cy - ey - tol && bounds.maxY <= v.cy + ey + tol;
}

export function savedViewFramesModel(
  sv: { cx: number; cy: number; height: number; twist?: number } | undefined,
  bounds: BBox | null,
  entities: DxfEntity[],
  w: number,
  h: number,
  twistOn = false,
): boolean {
  if (!sv || !entities.length) return false;
  const v = savedViewToView(sv, bounds, w, h, twistOn);
  if (!v) return false;
  const shown = viewShowsContent(v, entities);
  return shown.shown > 0;
}

export function viewShowsContent(v: View, entities: DxfEntity[]): { shown: number; total: number; share: number } {
  const scale = Math.max(v.scale, 1e-12);
  const hw = v.w / (2 * scale), hh = v.h / (2 * scale);
  const a = ((v.rot ?? 0) * Math.PI) / 180;
  const ca = Math.abs(Math.cos(a)), sa = Math.abs(Math.sin(a));
  const ex = ca * hw + sa * hh, ey = sa * hw + ca * hh;
  const minX = v.cx - ex, maxX = v.cx + ex, minY = v.cy - ey, maxY = v.cy + ey;
  let shown = 0, total = 0;
  for (const e of entities) {
    const b = entityBBox(e);
    if (!Number.isFinite(b.minX + b.maxX + b.minY + b.maxY)) continue;
    if (b.maxX - b.minX > 1e15 || b.maxY - b.minY > 1e15) continue;
    total++;
    if (!(b.maxX - b.minX > 0) && !(b.maxY - b.minY > 0)) continue; // a point draws nothing
    if (b.maxX < minX || b.minX > maxX || b.maxY < minY || b.minY > maxY) continue;
    shown++;
  }
  return { shown, total, share: total ? shown / total : 0 };
}

export function zoomAt(v: View, sx: number, sy: number, factor: number, minScale = 1e-9, maxScale = 1e9): View {
  const before = screenToWorld(v, sx, sy);
  const scale = Math.min(maxScale, Math.max(minScale, v.scale * factor));
  const next = { ...v, scale };
  const after = screenToWorld(next, sx, sy);
  return { ...next, cx: v.cx + (before.x - after.x), cy: v.cy + (before.y - after.y), rot: v.rot };
}

export function panBy(v: View, dxPx: number, dyPx: number): View {
  // Screen drag -> world motion must un-rotate by the view rotation, or a
  // rotated view (saved twist / 3DORBIT roll) drifts diagonally while panning.
  const a = ((v.rot ?? 0) * Math.PI) / 180;
  const wx = dxPx / v.scale, wy = -dyPx / v.scale; // screen Y is down
  if (!a) return { ...v, cx: v.cx - wx, cy: v.cy - wy };
  const c = Math.cos(a), sn = Math.sin(a);
  const rx = wx * c + wy * sn, ry = -wx * sn + wy * c;
  return { ...v, cx: v.cx - rx, cy: v.cy - ry };
}

/** Zoom so the screen rectangle (two corners) fills the view. */
export function zoomWindow(v: View, a: Pt, b: Pt): View {
  const p = screenToWorld(v, Math.min(a.x, b.x), Math.max(a.y, b.y)), q = screenToWorld(v, Math.max(a.x, b.x), Math.min(a.y, b.y));
  if (Math.abs(q.x - p.x) < 1e-12 || Math.abs(q.y - p.y) < 1e-12) return v;
  return fitView({ minX: p.x, minY: p.y, maxX: q.x, maxY: q.y }, v.w, v.h, 0);
}

export const bboxVisible = (b: BBox, v: View): boolean => {
  // All four corners: under a view rotation the frustum un-maps to a rotated
  // quad — two corners alone cull content that is actually on screen.
  const cs = [screenToWorld(v, 0, 0), screenToWorld(v, v.w, 0), screenToWorld(v, v.w, v.h), screenToWorld(v, 0, v.h)];
  const tlx = Math.min(...cs.map((p) => p.x)), brx = Math.max(...cs.map((p) => p.x));
  const tly = Math.min(...cs.map((p) => p.y)), bry = Math.max(...cs.map((p) => p.y));
  return !(b.maxX < tlx || b.minX > brx || b.maxY < tly || b.minY > bry);
};

/* ───────────────────────── entity geometry ───────────────────────── */

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

const norm360 = (a: number) => ((a % 360) + 360) % 360;
/** True when angle `a` (deg) lies on the CCW sweep from `s` to `e`. */
export function angleInArc(a: number, s: number, e: number): boolean {
  const sweep = norm360(e - s) || 360;
  return norm360(a - s) <= sweep + 1e-9;
}
/** Segment/segment intersection points (DIMBREAK, snap aids). */
export const segmentIntersections = (a: Pt, b: Pt, c: Pt, d: Pt): Pt[] => {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return [];
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return [];
  return [{ x: a.x + rx * t, y: a.y + ry * t }];
};

/** Segment/circle intersection points; with an arc span only crossings that
 *  lie on the arc (start angle, CCW sweep in degrees) are returned. */
export const segmentCircleIntersections = (
  a: Pt, b: Pt, centre: Pt, radius: number, arc?: { startAngle: number; sweepDeg: number },
): Pt[] => {
  const rx = b.x - a.x, ry = b.y - a.y;
  const fx = a.x - centre.x, fy = a.y - centre.y;
  const A = rx * rx + ry * ry, B = 2 * (fx * rx + fy * ry), C = fx * fx + fy * fy - radius * radius;
  const disc = B * B - 4 * A * C;
  if (A < 1e-12 || disc < 0) return [];
  const out: Pt[] = [];
  for (const t of [(-B - Math.sqrt(disc)) / (2 * A), (-B + Math.sqrt(disc)) / (2 * A)]) {
    if (t < 0 || t > 1) continue;
    const p = { x: a.x + rx * t, y: a.y + ry * t };
    if (arc) {
      const ang = norm360(Math.atan2(p.y - centre.y, p.x - centre.x) * 180 / Math.PI - arc.startAngle);
      if (ang > arc.sweepDeg + 1e-9) continue;
    }
    out.push(p);
  }
  return out;
};

export const arcSweepDeg = (s: number, e: number) => norm360(e - s) || 360;

/**
 * Canvas font stack for a TEXT. DWG SHX stroke fonts have no web equivalent, so they map to the
 * closest look: simplex/iso/romans/standard -> clean sans, txt/monotxt -> monospace, roman/times/serif TTFs -> serif.
 */
export function textFontCss(e: Extract<DxfEntity, { type: "TEXT" }>, px: number): string {
  const raw = String(e.font ?? "").trim();
  const known = findFont(raw);
  // A face the catalogue ships leads the stack: it is metrically compatible with
  // the name the drawing asks for, so the notes keep their line lengths and word
  // spacing even on a machine that has never had the original installed. The
  // original name stays behind it, so a machine that does have the face still
  // uses it when the shipped file cannot load.
  if (known && known.kind !== "stroke") {
    const fallback = known.kind === "serif" ? "serif" : known.kind === "mono" ? "monospace" : known.kind === "script" ? "cursive" : "sans-serif";
    return `${e.italic ? "italic " : ""}${e.bold ? "bold " : ""}${px}px ${fontStackFor(raw, fallback)}`;
  }
  const base = raw.replace(/\.(shx|ttf|otf|ttc)$/i, "").replace(/[^A-Za-z0-9 _-]/g, "");
  const k = base.toLowerCase();
  let stack = "sans-serif";
  if (/^(txt|monotxt|mono|courier|consolas|lucida console)/.test(k)) stack = base ? `"${base}", "Courier New", monospace` : "monospace";
  else if (/^(romanc|romant|romand|times|roman|georgia|garamond|palatino|cambria|serif|scriptc|scripts)/.test(k)) stack = `"${/^(roman[cdt]?|script[cs])$/.test(k) ? "Times New Roman" : base}", "Times New Roman", serif`;
  else if (base && !/^(simplex|iso|isocp|isocpeur|romans|standard|gothic[a-z]*|italic[a-z]*|complex|monotxt)/.test(k)) stack = `"${base}", sans-serif`;
  return `${e.italic ? "italic " : ""}${e.bold ? "bold " : ""}${px}px ${fontStackFor(raw, stack)}`;
}

/** DWG default MTEXT line pitch = 5/3 of the text height. */
export const TEXT_LINE_PITCH = 5 / 3;

/** A styled slice of text inside a TEXT/MTEXT (from inline MTEXT format codes). */
export interface TextViewRun {
  text: string;
  color?: number;
  rgb?: number;
  bold?: boolean;
  italic?: boolean;
  /** `\H<n>x;` relative height, or `\H<n>;` absolute height in drawing units. */
  heightScale?: number;
  heightAbs?: number;
  /** `\W<n>;` width factor (n/100). */
  widthFactor?: number;
  /** `%%u` was in force over this run: draw it underlined. */
  underline?: boolean;
  /** `%%o` was in force over this run: draw it overlined. */
  overline?: boolean;
  /** `\S1^2;` stacked fraction. */
  stack?: { num: string; den: string; bar: boolean };
}

const estCharW = (e: Extract<DxfEntity, { type: "TEXT" }>): number =>
  Math.max(e.height * 0.6 * (e.widthFactor && e.widthFactor > 0 ? e.widthFactor : 1), 1e-9);

const linePitch = (e: Extract<DxfEntity, { type: "TEXT" }>): number =>
  e.height * Math.max(e.lineSpacing ?? 1, 0.1) * TEXT_LINE_PITCH;

/**
 * Offscreen 2D context used to measure text in the face it is actually drawn in.
 *
 * Wrapping used to count characters against a flat 0.6 em estimate, which is the
 * stroke font's advance. A note that names a real typeface draws at about 0.36 em
 * per character, so the same box wrapped at roughly 60% of its declared width and
 * broke in the middle of a line that fits: his PK-1 callout declared 9,280.2 mm
 * at 800 mm height, measures 7,226 mm on one line, and broke after "an" at
 * 4,890 mm. Wrap and draw now measure the same way; node has no canvas, so the
 * estimate stays as the fallback and the pure functions keep working headless.
 */
let measureCtx: CanvasRenderingContext2D | null | undefined;
function textMeasurer(): CanvasRenderingContext2D | null {
  if (measureCtx !== undefined) return measureCtx;
  try {
    measureCtx = typeof document !== "undefined" && typeof document.createElement === "function"
      ? document.createElement("canvas").getContext("2d")
      : null;
  } catch { measureCtx = null; }
  return measureCtx;
}

/** Width of `text` in drawing units, in the face the run is drawn with; null when nothing can measure. */
function measuredWidth(
  e: Extract<DxfEntity, { type: "TEXT" }>,
  run: { bold?: boolean; italic?: boolean; widthFactor?: number },
  text: string,
  size: number,
): number | null {
  const ctx = textMeasurer();
  if (!ctx || !text) return text ? null : 0;
  const wf = run.widthFactor && run.widthFactor > 0 ? run.widthFactor : (e.widthFactor && e.widthFactor > 0 ? e.widthFactor : 1);
  ctx.font = textFontCss(
    { ...e, ...(run.bold != null ? { bold: run.bold } : {}), ...(run.italic != null ? { italic: run.italic } : {}) },
    size,
  );
  const w = ctx.measureText(text).width;
  return Number.isFinite(w) ? w * wf : null;
}

/**
 * Greedy wrap of one logical line at a measured column width. Words move to the
 * next line when they no longer fit; a word wider than the whole column is split
 * by characters, as native CAD does. Every width comes from the same per-glyph
 * measurement the canvas uses to draw, so a line that fits is never broken.
 */
function wrapLineByWidth(
  e: Extract<DxfEntity, { type: "TEXT" }>,
  line: TextViewRun[],
  wrapWidth: number,
): TextViewRun[][] {
  const size = Math.max(e.height, 1e-9);
  const widthOf = (run: TextViewRun, text: string): number =>
    measuredWidth(e, run, text, size) ?? text.length * estCharW(e);
  const out: TextViewRun[][] = [];
  let cur: TextViewRun[] = [];
  let curW = 0;
  const flush = () => {
    while (cur.length && /^\s+$/.test(cur[cur.length - 1].text)) {
      curW -= widthOf(cur[cur.length - 1], cur[cur.length - 1].text);
      cur.pop();
    }
    out.push(cur);
    cur = [];
    curW = 0;
  };
  for (const tk of tokensOf(line)) {
    const w = widthOf(tk.run, tk.text);
    if (/^\s+$/.test(tk.text)) {
      if (!cur.length) continue; // a wrapped line never starts with a gap
      if (curW + w > wrapWidth + 1e-9) { flush(); continue; } // a trailing gap that no longer fits is invisible
      cur.push({ ...tk.run, text: tk.text });
      curW += w;
      continue;
    }
    if (curW && curW + w > wrapWidth + 1e-9) flush();
    if (w > wrapWidth + 1e-9) {
      // Longer than the whole column: fill the rest of the line, then keep splitting.
      let rest = tk.text;
      while (rest) {
        let take = 0, acc = 0;
        while (take < rest.length) {
          const next = widthOf(tk.run, rest[take]);
          if (curW + acc + next > wrapWidth + 1e-9 && (acc > 0 || curW > 0)) break;
          acc += next;
          take++;
        }
        if (!take) take = 1;
        cur.push({ ...tk.run, text: rest.slice(0, take) });
        curW += acc;
        rest = rest.slice(take);
        if (rest) flush();
      }
      continue;
    }
    cur.push({ ...tk.run, text: tk.text });
    curW += w;
  }
  flush();
  return out;
}

/** Words and gaps of one logical line, keeping the run each token came from. */
function tokensOf(line: TextViewRun[]): Array<{ text: string; run: TextViewRun }> {
  const out: Array<{ text: string; run: TextViewRun }> = [];
  for (const run of line)
    for (const tk of run.text.split(/(\s+)/)) if (tk) out.push({ text: tk, run });
  return out;
}

/**
 * Greedy word-wrap of one logical line at `maxChars` estimated characters —
 * native CAD wraps MTEXT at its column width and hard-splits words that do not fit.
 */
function wrapLine(line: TextViewRun[], maxChars: number): TextViewRun[][] {
  if (maxChars < 1) return [line];
  const out: TextViewRun[][] = [];
  let cur: TextViewRun[] = [];
  let curLen = 0;
  const flush = () => {
    // A trailing gap at a wrap point is invisible — drop it like native CAD.
    while (cur.length && /^\s+$/.test(cur[cur.length - 1].text)) {
      curLen -= cur[cur.length - 1].text.length;
      cur.pop();
    }
    out.push(cur);
    cur = [];
    curLen = 0;
  };
  for (const tk of tokensOf(line)) {
    if (/^\s+$/.test(tk.text)) {
      // Wrapped lines never start with the leftover gap, and a trailing gap that no
      // longer fits is simply dropped — it would be invisible anyway.
      if (!curLen || curLen + tk.text.length > maxChars) continue;
      cur.push({ ...tk.run, text: tk.text });
      curLen += tk.text.length;
      continue;
    }
    if (curLen && curLen + tk.text.length > maxChars) flush();
    let rem = tk.text;
    if (rem.length > maxChars) {
      // A single word longer than the whole column is hard-split like native CAD.
      if (curLen) {
        const take = Math.max(0, maxChars - curLen);
        if (take) { cur.push({ ...tk.run, text: rem.slice(0, take) }); rem = rem.slice(take); }
        flush();
      }
      while (rem.length > maxChars) {
        cur.push({ ...tk.run, text: rem.slice(0, maxChars) });
        rem = rem.slice(maxChars);
        flush();
      }
    }
    if (rem) { cur.push({ ...tk.run, text: rem }); curLen += rem.length; }
  }
  flush();
  return out;
}

/**
 * Visual runs per line of a TEXT/MTEXT: explicit "\n" breaks first, then the
 * MTEXT column width (wrapWidth) word-wrap. This is the single source of truth
 * for drawing, hit-testing and the bounding box.
 */
export function textRuns(e: Extract<DxfEntity, { type: "TEXT" }>): TextViewRun[][] {
  // %%c / %%d / %%p / %%u / %%o: a reader decodes the codes it sees, but a
  // value can reach the entity another way (a block attribute, a dimension
  // override, a proxy entity, a drawing saved by another app) still carrying
  // them. Decoding here, at the last stop before the canvas, is what keeps a
  // control code from ever printing as text - which is what put "%%C160 mm"
  // on a live drawing instead of a diameter symbol.
  const raw: TextViewRun[] = [];
  const push = (text: string, style: Omit<TextViewRun, "text">): void => {
    for (const p of percentRuns(text)) {
      raw.push({
        ...style,
        ...(p.underline ? { underline: true } : {}),
        ...(p.overline ? { overline: true } : {}),
        text: p.text,
      });
    }
  };
  if (e.runs?.length) {
    for (const r of e.runs) {
      const style: Omit<TextViewRun, "text"> = {
        color: r.color, rgb: r.rgb, bold: r.bold, italic: r.italic,
        // \H and \W and \S ride along: dropping them here is how a note keeps its
        // codes applied in the decoder and loses them on the way to the canvas.
        ...(r.heightScale != null ? { heightScale: r.heightScale } : {}),
        ...(r.heightAbs != null ? { heightAbs: r.heightAbs } : {}),
        ...(r.widthFactor != null ? { widthFactor: r.widthFactor } : {}),
        ...(r.underline ? { underline: true } : {}),
        ...(r.overline ? { overline: true } : {}),
      };
      // A stacked run is drawn as numerator over denominator, never scanned.
      if (r.stack) raw.push({ ...style, stack: r.stack, text: String(r.text ?? "") });
      else push(String(r.text ?? ""), style);
    }
  } else {
    push(String(e.value ?? ""), {});
  }
  const logical: TextViewRun[][] = [[]];
  for (const r of raw) {
    // `\P` / `\N` in a note typed in the editor are paragraph breaks, not letters:
    // the same value reaches the file as a code and has to draw as two lines here.
    const parts = mtextLineBreaks(r.text).split("\n");
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) logical.push([]);
      if (parts[i]) logical[logical.length - 1].push({ ...r, text: parts[i] });
    }
  }
  if (!e.wrapWidth || e.wrapWidth <= 0) return logical;
  const out: TextViewRun[][] = [];
  if (textMeasurer()) {
    for (const line of logical) for (const wrapped of wrapLineByWidth(e, line, e.wrapWidth)) out.push(wrapped);
    return out;
  }
  const maxChars = Math.max(1, Math.floor(e.wrapWidth / estCharW(e) + 1e-9));
  for (const line of logical) for (const wrapped of wrapLine(line, maxChars)) out.push(wrapped);
  return out;
}

export function textBox(e: Extract<DxfEntity, { type: "TEXT" }>): { w: number; h: number } {
  const lines = textRuns(e);
  const longest = Math.max(...lines.map((l) => l.reduce((s, r) => s + r.text.length, 0)), 0);
  return {
    w: Math.max(e.height * 0.6 * longest * (e.widthFactor && e.widthFactor > 0 ? e.widthFactor : 1), e.height * 0.3),
    h: e.height + (lines.length - 1) * linePitch(e),
  };
}

/**
 * Baseline offset (world units, y up, relative to the insertion point) of every line of a TEXT/MTEXT,
 * honouring the vertical anchor. Single-line text keeps the previous behaviour.
 */
export function textLineBaselines(e: Extract<DxfEntity, { type: "TEXT" }>): number[] {
  const n = textRuns(e).length, h = e.height, H = textBox(e).h;
  const top = e.valign === "top" ? 0 : e.valign === "middle" ? H / 2 : e.valign === "bottom" ? H : h;
  return Array.from({ length: n }, (_, i) => top - h - i * linePitch(e));
}

/** Lower-left corner of the text box relative to its insertion point, in the text's own frame. */
export function textOrigin(e: Extract<DxfEntity, { type: "TEXT" }>): { dx: number; dy: number } {
  const { w, h } = textBox(e);
  return {
    dx: e.align === "center" ? -w / 2 : e.align === "right" ? -w : 0,
    dy: e.valign === "top" ? -h : e.valign === "middle" ? -h / 2 : 0,
  };
}

export function entityBBox(e: DxfEntity): BBox {
  switch (e.type) {
    case "IMAGE": {
      // The raster occupies the parallelogram spanned by its pixel axes.
      const c = [
        e.position,
        { x: e.position.x + e.u.x * e.pixelSize.w, y: e.position.y + e.u.y * e.pixelSize.w },
        { x: e.position.x + e.u.x * e.pixelSize.w + e.v.x * e.pixelSize.h, y: e.position.y + e.u.y * e.pixelSize.w + e.v.y * e.pixelSize.h },
        { x: e.position.x + e.v.x * e.pixelSize.h, y: e.position.y + e.v.y * e.pixelSize.h },
      ];
      const xs = c.map((q) => q.x), ys = c.map((q) => q.y);
      return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
    }
    case "INSERT": {
      // Union of the resolved geometry; an unresolvable reference is its insertion point.
      let b: BBox | null = null;
      for (const c of insertResolver(e)) {
        const cb = entityBBox(c);
        if (!Number.isFinite(cb.minX + cb.minY + cb.maxX + cb.maxY)) continue;
        b = b ? { minX: Math.min(b.minX, cb.minX), minY: Math.min(b.minY, cb.minY), maxX: Math.max(b.maxX, cb.maxX), maxY: Math.max(b.maxY, cb.maxY) } : cb;
      }
      return b ?? { minX: e.position.x, minY: e.position.y, maxX: e.position.x, maxY: e.position.y };
    }
    case "LINE": return { minX: Math.min(e.start.x, e.end.x), minY: Math.min(e.start.y, e.end.y), maxX: Math.max(e.start.x, e.end.x), maxY: Math.max(e.start.y, e.end.y) };
    // Infinite construction lines: a degenerate box at the anchor point so
    // zoom-extents and the spatial index ignore the unbounded extent (native
    // CAD also ignores RAY/XLINE for ZOOM Extents). Drawing culls these by
    // type instead of by box.
    case "RAY":
    case "XLINE": return { minX: e.start.x, minY: e.start.y, maxX: e.start.x, maxY: e.start.y };
    case "CIRCLE": return { minX: e.center.x - e.radius, minY: e.center.y - e.radius, maxX: e.center.x + e.radius, maxY: e.center.y + e.radius };
    case "ARC": {
      const pts: Pt[] = [arcPt(e, e.startAngle), arcPt(e, e.endAngle)];
      for (const q of [0, 90, 180, 270]) if (angleInArc(q, e.startAngle, e.endAngle)) pts.push(arcPt(e, q));
      return boxOf(pts);
    }
    case "LWPOLYLINE": {
      if (e.hatch) return boxOf(e.hatch.loops.flat());
      // A7: a bulged arc reaches past its chord, and a wide polyline
      // reaches past its centreline by half its width — the box must
      // cover both, or picks and ZOOM E miss the drawn geometry.
      const mw = Math.max(0, e.width ?? 0, ...(e.startWidths ?? []), ...(e.endWidths ?? []));
      const b = polylineBBox(e.points, e.bulges, !!e.closed, mw / 2);
      return { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
    }
    case "TEXT": {
      const { w, h } = textBox(e), o = textOrigin(e), r = (e.rotation ?? 0) * DEG, c = Math.cos(r), s = Math.sin(r);
      return boxOf([{ x: o.dx, y: o.dy }, { x: o.dx + w, y: o.dy }, { x: o.dx + w, y: o.dy + h }, { x: o.dx, y: o.dy + h }].map((p) => ({ x: e.position.x + p.x * c - p.y * s, y: e.position.y + p.x * s + p.y * c })));
    }
    case "POINT": return { minX: e.position.x, minY: e.position.y, maxX: e.position.x, maxY: e.position.y };
    case "TABLE": return boxOf(tableCorners(e));
    case "DIMENSION": {
      // The drawn geometry lives in the anonymous block; the definition
      // points bound where the dimension measures.
      const pts = [e.defPoint, e.extOrigin1, e.extOrigin2, e.curvePoint, e.textPoint].filter((p): p is Pt => !!p);
      return boxOf(pts);
    }
  }
}

function boxOf(pts: Array<{ x: number; y: number }>): BBox {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) { if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y; if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y; }
  return { minX, minY, maxX, maxY };
}
const arcPt = (e: { center: DxfPoint; radius: number }, deg: number): Pt => ({ x: e.center.x + e.radius * Math.cos(deg * DEG), y: e.center.y + e.radius * Math.sin(deg * DEG) });

export const isHatchEntity = (e: DxfEntity): boolean => e.type === "LWPOLYLINE" && !!e.hatch;

/**
 * Is a block reference smaller than `minPx` on screen, so its definition cannot
 * be seen and need not be drawn stroke by stroke? The longer side decides: a
 * thin reference turned sideways is still visible along its length, and only a
 * reference that is under the threshold in every direction is a dot. Display
 * only - the reference and its block are untouched.
 */
export function referenceIsSubPixel(
  box: BBox,
  scale: { x: number; y: number },
  viewScale: number,
  minPx = 1,
): boolean {
  const w = (box.maxX - box.minX) * Math.abs(scale.x) * viewScale;
  const h = (box.maxY - box.minY) * Math.abs(scale.y) * viewScale;
  return Math.max(w, h) < minPx;
}

export function unionBBox(a: BBox | null, b: BBox): BBox {
  return a ? { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) } : { ...b };
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(px - nearestOnSeg(px, py, ax, ay, bx, by).x, py - nearestOnSeg(px, py, ax, ay, bx, by).y);
}
export function nearestOnSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): Pt {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return { x: ax + t * dx, y: ay + t * dy };
}

function polySegs(e: Extract<DxfEntity, { type: "LWPOLYLINE" }>): Array<[Pt, Pt]> {
  // A7: bulged segments read as their tessellated arcs — picking,
  // snapping, midpoints and intersections all see the arc, not its
  // chord. Straight polylines take the exact old path. (The stored
  // entity keeps its bulges; only the segment view is tessellated.)
  const pts = e.bulges?.some((b) => b) ? tessellatePolyline(e.points, e.bulges, !!e.closed) : e.points;
  const out: Array<[Pt, Pt]> = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push([pts[i], pts[i + 1]]);
  if (e.closed && pts.length > 2) out.push([pts[pts.length - 1], pts[0]]);
  return out;
}

/** Straight segments of line-like entities (used for intersections). */
export function entitySegments(e: DxfEntity): Array<[Pt, Pt]> {
  if (e.type === "LINE") return [[e.start, e.end]];
  if (e.type === "LWPOLYLINE") return polySegs(e);
  return [];
}

export function distToEntity(e: DxfEntity, x: number, y: number): number {
  switch (e.type) {
    case "IMAGE": {
      // Distance to the raster's frame: inside the parallelogram is zero.
      const bw = e.pixelSize.w, bh = e.pixelSize.h;
      const dx = x - e.position.x, dy = y - e.position.y;
      const det = e.u.x * e.v.y - e.u.y * e.v.x;
      if (Math.abs(det) > 1e-12) {
        const a = (dx * e.v.y - dy * e.v.x) / det;
        const b = (dy * e.u.x - dx * e.u.y) / det;
        if (a >= 0 && a <= bw && b >= 0 && b <= bh) return 0;
      }
      const corners = [
        e.position,
        { x: e.position.x + e.u.x * bw, y: e.position.y + e.u.y * bw },
        { x: e.position.x + e.u.x * bw + e.v.x * bh, y: e.position.y + e.u.y * bw + e.v.y * bh },
        { x: e.position.x + e.v.x * bh, y: e.position.y + e.v.y * bh },
      ];
      let best = Infinity;
      for (let i = 0; i < 4; i++) {
        const p1 = corners[i], p2 = corners[(i + 1) % 4];
        best = Math.min(best, segDist(x, y, p1.x, p1.y, p2.x, p2.y));
      }
      return best;
    }
    case "INSERT": {
      const kids = insertResolver(e);
      if (!kids.length) return Math.hypot(x - e.position.x, y - e.position.y);
      let d = Infinity;
      for (const c of kids) { const v = distToEntity(c, x, y); if (v < d) d = v; }
      return d;
    }
    case "LINE": return segDist(x, y, e.start.x, e.start.y, e.end.x, e.end.y);
    case "CIRCLE": return Math.abs(Math.hypot(x - e.center.x, y - e.center.y) - e.radius);
    case "ARC": {
      const a = Math.atan2(y - e.center.y, x - e.center.x) / DEG;
      if (angleInArc(a, e.startAngle, e.endAngle)) return Math.abs(Math.hypot(x - e.center.x, y - e.center.y) - e.radius);
      const p = arcPt(e, e.startAngle), q = arcPt(e, e.endAngle);
      return Math.min(Math.hypot(x - p.x, y - p.y), Math.hypot(x - q.x, y - q.y));
    }
    case "LWPOLYLINE": { let d = Infinity; for (const [a, b] of polySegs(e)) d = Math.min(d, segDist(x, y, a.x, a.y, b.x, b.y)); return e.points.length === 1 ? Math.hypot(x - e.points[0].x, y - e.points[0].y) : d; }
    case "TEXT": {
      const { w, h } = textBox(e), o = textOrigin(e), r = -(e.rotation ?? 0) * DEG, c = Math.cos(r), s = Math.sin(r);
      const lx = (x - e.position.x) * c - (y - e.position.y) * s - o.dx, ly = (x - e.position.x) * s + (y - e.position.y) * c - o.dy;
      const dx = Math.max(-lx, 0, lx - w), dy = Math.max(-ly, 0, ly - h);
      return Math.hypot(dx, dy);
    }
    case "POINT": return Math.hypot(x - e.position.x, y - e.position.y);
    case "TABLE": {
      // Distance to the table's rectangle (0 inside it), in the table's own
      // frame — a click anywhere inside the grid picks the table as one entity.
      const f = tableFrame(e);
      const px = x - e.position.x, py = y - e.position.y;
      const lx = px * f.ux + py * f.uy, ly = px * f.dx + py * f.dy;
      const dx = Math.max(-lx, 0, lx - tableWidth(e)), dy = Math.max(-ly, 0, ly - tableHeight(e));
      return Math.hypot(dx, dy);
    }
    case "RAY":
    case "XLINE": {
      // Perpendicular distance to the infinite line; a RAY clamps behind its start.
      const l2 = e.direction.x * e.direction.x + e.direction.y * e.direction.y;
      const t = l2 < 1e-18 ? 0 : ((x - e.start.x) * e.direction.x + (y - e.start.y) * e.direction.y) / l2;
      const tc = e.type === "RAY" && t < 0 ? 0 : t;
      return Math.hypot(x - (e.start.x + tc * e.direction.x), y - (e.start.y + tc * e.direction.y));
    }
    case "DIMENSION": {
      // Distance to the nearest definition point (the drawn geometry is
      // what gets picked in practice; the entity itself never lives in the doc).
      const pts = [e.defPoint, e.extOrigin1, e.extOrigin2, e.curvePoint, e.textPoint].filter((p): p is Pt => !!p);
      let d = Infinity;
      for (const p of pts) d = Math.min(d, Math.hypot(x - p.x, y - p.y));
      return d;
    }
  }
}
export function nearestOnEntity(e: DxfEntity, x: number, y: number): Pt | null {
  switch (e.type) {
    case "LINE": return nearestOnSeg(x, y, e.start.x, e.start.y, e.end.x, e.end.y);
    case "RAY":
    case "XLINE": {
      const l2 = e.direction.x * e.direction.x + e.direction.y * e.direction.y;
      let t = l2 < 1e-18 ? 0 : ((x - e.start.x) * e.direction.x + (y - e.start.y) * e.direction.y) / l2;
      if (e.type === "RAY" && t < 0) t = 0;
      return { x: e.start.x + t * e.direction.x, y: e.start.y + t * e.direction.y };
    }
    case "LWPOLYLINE": {
      let best: Pt | null = null, bd = Infinity;
      for (const [a, b] of polySegs(e)) { const p = nearestOnSeg(x, y, a.x, a.y, b.x, b.y), d = Math.hypot(x - p.x, y - p.y); if (d < bd) { bd = d; best = p; } }
      return best;
    }
    case "CIRCLE": { const a = Math.atan2(y - e.center.y, x - e.center.x); return { x: e.center.x + e.radius * Math.cos(a), y: e.center.y + e.radius * Math.sin(a) }; }
    case "ARC": {
      const a = Math.atan2(y - e.center.y, x - e.center.x) / DEG;
      if (angleInArc(a, e.startAngle, e.endAngle)) return arcPt(e, a);
      const p = arcPt(e, e.startAngle), q = arcPt(e, e.endAngle);
      return Math.hypot(x - p.x, y - p.y) <= Math.hypot(x - q.x, y - q.y) ? p : q;
    }
    default: return null;
  }
}

/* ───────────────────────── infinite lines (RAY / XLINE) ───────────────────────── */

/**
 * Visible segment of an infinite construction line clipped against the view
 * rect (plus a 5% margin), in world coordinates — null when the line never
 * crosses the view. RAY clips the half-line (t ≥ 0), XLINE the full line.
 * Native CAD draws construction lines edge-to-edge like this.
 */
export function infiniteLineSegment(
  e: { type: "RAY" | "XLINE"; start: DxfPoint; direction: DxfPoint },
  v: View,
): [Pt, Pt] | null {
  const tl = screenToWorld(v, 0, 0), br = screenToWorld(v, v.w, v.h);
  const pad = 0.05 * Math.max(Math.abs(tl.x - br.x), Math.abs(tl.y - br.y));
  const xmin = Math.min(tl.x, br.x) - pad, xmax = Math.max(tl.x, br.x) + pad;
  const ymin = Math.min(tl.y, br.y) - pad, ymax = Math.max(tl.y, br.y) + pad;
  const dx = e.direction.x, dy = e.direction.y;
  let t0 = e.type === "RAY" ? 0 : -Infinity, t1 = Infinity;
  if (Math.abs(dx) < 1e-12) { if (e.start.x < xmin || e.start.x > xmax) return null; }
  else {
    let ta = (xmin - e.start.x) / dx, tb = (xmax - e.start.x) / dx;
    if (ta > tb) { const s = ta; ta = tb; tb = s; }
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
  }
  if (Math.abs(dy) < 1e-12) { if (e.start.y < ymin || e.start.y > ymax) return null; }
  else {
    let ta = (ymin - e.start.y) / dy, tb = (ymax - e.start.y) / dy;
    if (ta > tb) { const s = ta; ta = tb; tb = s; }
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
  }
  if (!(t0 < t1)) return null;
  return [
    { x: e.start.x + t0 * dx, y: e.start.y + t0 * dy },
    { x: e.start.x + t1 * dx, y: e.start.y + t1 * dy },
  ];
}

/* ───────────────────────── measurements ───────────────────────── */

/** Direction a→b in degrees, 0..360 CCW from +X. */
export const norm360Deg = (a: Pt, b: Pt) => norm360((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
export const distance = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);

/** Constrain point B to the nearest axis-aligned direction from A (Ortho mode). */
export function orthoConstrain(a: Pt, b: Pt): Pt {
  const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
  return dx >= dy ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
}

/**
 * Polar tracking: preserve the cursor distance while constraining its angle
 * to the nearest configured increment. Invalid increments leave B unchanged.
 */
export function polarConstrain(a: Pt, b: Pt, angleStep = 90): Pt {
  if (!Number.isFinite(angleStep) || angleStep <= 0 || angleStep > 360) return { ...b };
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || len < 1e-12) return { ...b };
  const increment = (angleStep * Math.PI) / 180;
  const angle = Math.round(Math.atan2(dy, dx) / increment) * increment;
  return { x: a.x + Math.cos(angle) * len, y: a.y + Math.sin(angle) * len };
}

/** Shortest distance from point P to segment AB, and the foot of the perpendicular. */
export function distPointToSeg(p: Pt, a: Pt, b: Pt): { dist: number; foot: Pt; t: number } {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-18) return { dist: distance(p, a), foot: { ...a }, t: 0 };
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const foot = { x: a.x + t * dx, y: a.y + t * dy };
  return { dist: distance(p, foot), foot, t };
}

/** Compass bearing degrees clockwise from +Y (north), 0–360. */
export function bearingDeg(a: Pt, b: Pt): number {
  const ang = Math.atan2(b.x - a.x, b.y - a.y) * 180 / Math.PI; // from north toward east
  return ((ang % 360) + 360) % 360;
}

/** Simple revision-cloud polyline (rounded scallops along path). */
export function revisionCloudPoints(path: Pt[], bulge = 0.35, segsPerArc = 6): Pt[] {
  if (path.length < 2) return path.slice();
  const out: Pt[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const len = distance(a, b);
    if (len < 1e-9) continue;
    const n = Math.max(2, Math.round(len / (len * 0.25 + 1e-6) * 3));
    const steps = Math.max(2, Math.min(24, n));
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps, t1 = (s + 1) / steps;
      const mx = a.x + (b.x - a.x) * ((t0 + t1) / 2);
      const my = a.y + (b.y - a.y) * ((t0 + t1) / 2);
      const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
      const amp = len / steps * bulge;
      for (let k = 0; k <= segsPerArc; k++) {
        const u = k / segsPerArc;
        const t = t0 + (t1 - t0) * u;
        const px = a.x + (b.x - a.x) * t;
        const py = a.y + (b.y - a.y) * t;
        const off = Math.sin(u * Math.PI) * amp;
        out.push({ x: px + nx * off, y: py + ny * off });
      }
    }
  }
  return out;
}


/** Angle in degrees at vertex `v` between rays to `a` and `b` (0..180). */
export function angleAt(v: Pt, a: Pt, b: Pt): number {
  const ux = a.x - v.x, uy = a.y - v.y, wx = b.x - v.x, wy = b.y - v.y;
  const l = Math.hypot(ux, uy) * Math.hypot(wx, wy);
  if (l < 1e-18) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, (ux * wx + uy * wy) / l))) * 180) / Math.PI;
}
export function polygonArea(p: Pt[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i].x * q.y - q.x * p[i].y; }
  return Math.abs(a) / 2;
}
export function pathLength(p: Pt[], closed = false): number {
  let l = 0;
  for (let i = 0; i + 1 < p.length; i++) l += distance(p[i], p[i + 1]);
  if (closed && p.length > 2) l += distance(p[p.length - 1], p[0]);
  return l;
}

export interface EntityMetrics { length?: number; area?: number; radius?: number; diameter?: number; angle?: number; sweep?: number }
export function entityMetrics(e: DxfEntity): EntityMetrics {
  switch (e.type) {
    case "LINE": return { length: distance(e.start, e.end), angle: norm360((Math.atan2(e.end.y - e.start.y, e.end.x - e.start.x) * 180) / Math.PI) };
    case "CIRCLE": return { radius: e.radius, diameter: e.radius * 2, length: TAU * e.radius, area: Math.PI * e.radius * e.radius };
    case "ARC": { const sw = arcSweepDeg(e.startAngle, e.endAngle); return { radius: e.radius, diameter: e.radius * 2, sweep: sw, length: e.radius * sw * DEG }; }
    case "LWPOLYLINE":
      if (e.hatch) {
        const [outer, ...holes] = e.hatch.loops;
        return { length: e.hatch.loops.reduce((a, l) => a + pathLength(l, true), 0), area: Math.max(0, polygonArea(outer) - holes.reduce((a, l) => a + polygonArea(l), 0)) };
      }
      // A7: bulged segments count as arcs, not chords — a semicircle
      // segment is π·r long, not the chord. Width does not change the
      // centreline length; area counts the filled region of a closed ring.
      return { length: polylineLength(e.points, e.bulges, !!e.closed), ...(e.closed && e.points.length > 2 ? { area: polylineArea(e.points, e.bulges, true) } : {}) };
    case "TABLE": return { area: tableWidth(e) * tableHeight(e) };
    default: return {};
  }
}

/* ───────────────────────── units ───────────────────────── */

const gcdInt = (a: number, b: number): number => (b ? gcdInt(b, a % b) : a);

/** Architectural length from inches: 12'-6 1/2". Fractions are rounded to 1/denom and reduced; zero is 0". */
export function formatFeetInches(inches: number, denom = 16): string {
  if (!Number.isFinite(inches)) return "n/a";
  const d = [1, 2, 4, 8, 16, 32, 64, 128, 256].includes(denom) ? denom : 16;
  const neg = inches < 0;
  const units = Math.round(Math.abs(inches) * d);
  if (units === 0) return '0"';
  const whole = Math.floor(units / d);
  let num = units % d, den = d;
  if (num) { const g = gcdInt(num, den); num /= g; den /= g; }
  const feet = Math.floor(whole / 12), inch = whole % 12;
  const frac = num ? `${num}/${den}` : "";
  let body: string;
  if (feet > 0) body = `${feet}'-${inch}${frac ? " " + frac : ""}"`;
  else if (inch > 0) body = `${inch}${frac ? " " + frac : ""}"`;
  else body = `${frac}"`;
  return (neg ? "-" : "") + body;
}

const UNIT_M: Record<DxfUnits, number> = { unitless: 1, mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 };
export type DisplayUnit = "drawing" | "mm" | "cm" | "m" | "in" | "ft" | "ft-in";

/** Convert a length in drawing units to the display unit (areas: pass the squared factor via `power`). */
export function convertLength(v: number, from: DxfUnits | undefined, to: DisplayUnit, power = 1): number {
  const src = from ?? "unitless";
  if (to === "drawing" || src === "unitless") return v;
  const target = to === "ft-in" ? (power === 1 ? "in" : "ft") : to;
  return v * Math.pow(UNIT_M[src] / UNIT_M[target], power);
}
export function unitLabel(from: DxfUnits | undefined, to: DisplayUnit): string {
  const u = to === "drawing" ? (from ?? "unitless") : to === "ft-in" ? (from && from !== "unitless" ? "in" : "unitless") : to;
  return u === "unitless" ? "units" : u;
}
export function formatQty(v: number, from: DxfUnits | undefined, to: DisplayUnit, power = 1, digits = 3): string {
  const n = convertLength(v, from, to, power);
  if (to === "ft-in") {
    if (power === 1 && from && from !== "unitless") return formatFeetInches(n);
    // areas: plain decimal ft²; a unitless drawing has no real unit to convert, so it stays "units"
    return formatQty(v, from, from && from !== "unitless" ? "ft" : "drawing", power, digits);
  }
  const d = Math.abs(n) >= 1000 ? 1 : Math.abs(n) >= 10 ? 2 : digits;
  return `${n.toFixed(d)} ${unitLabel(from, to)}${power === 2 ? "²" : ""}`;
}

/**
 * UNITS dialog — Length Type → display unit mapping (same `du` state the
 * settings-bar selector drives, so the dialog and the toolbar cannot disagree).
 * Decimal keeps drawing units; Architectural shows feet; Engineering inches.
 */
export function displayUnitForLengthType(lengthType: string): DisplayUnit {
  const k = (lengthType || "").trim().toLowerCase();
  if (k.startsWith("arch")) return "ft";
  if (k.startsWith("eng")) return "in";
  return "drawing";
}

/** Inverse of displayUnitForLengthType — preselects the dialog's Length Type. */
export function lengthTypeForDisplayUnit(du: DisplayUnit): string {
  if (du === "ft") return "Architectural";
  if (du === "in") return "Engineering";
  return "Decimal";
}

/** "0.0000" → 4 decimals, "0.00" → 2, "0.000000" → 6; unparseable keeps the 4-digit default. */
export function coordDigitsForPrecisionLabel(precisionLabel: string): number {
  const m = /0\.(0+)/.exec(precisionLabel || "");
  return m ? Math.min(m[1].length, 8) : 4;
}

/* ───────────────────────── spatial index ───────────────────────── */

export interface SpatialIndex {
  cell: number; minX: number; minY: number; cols: number; rows: number; cells: Map<number, number[]>;
  /** Second level for entities too large for the fine grid: the same frame on a BIG_FACTOR-coarser grid. */
  bigCell: number; bigCols: number; bigRows: number; bigCells: Map<number, number[]>;
  /** Entities too large even for the coarse grid (drawing-scale boundaries), scanned per query. */
  huge: number[];
  infinite: number[];
  boxes: BBox[];
}

/** Fine-grid cells one entity may occupy before it moves up a level (8x8). */
const MAX_CELLS_PER_ENTITY = 64;
/** Coarse-level stride, in fine cells. */
const BIG_FACTOR = 8;

export function buildIndex(entities: DxfEntity[], bounds: BBox, targetCells = 256): SpatialIndex {
  const w = Math.max(bounds.maxX - bounds.minX, 1e-9), h = Math.max(bounds.maxY - bounds.minY, 1e-9);
  const cell = Math.max(w, h) / targetCells;
  const cols = Math.ceil(w / cell) + 1, rows = Math.ceil(h / cell) + 1;
  const bigCell = cell * BIG_FACTOR;
  const bigCols = Math.ceil(w / bigCell) + 1, bigRows = Math.ceil(h / bigCell) + 1;
  const idx: SpatialIndex = {
    cell, minX: bounds.minX, minY: bounds.minY, cols, rows, cells: new Map(),
    bigCell, bigCols, bigRows, bigCells: new Map(),
    huge: [], infinite: [], boxes: new Array(entities.length),
  };
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i]!;
    const b = entityBBox(e); idx.boxes[i] = b;
    if (e.type === "RAY" || e.type === "XLINE") idx.infinite.push(i);
    insertIntoIndex(idx, i, b);
  }
  return idx;
}

/**
 * File one entity's box into the finest grid level that can hold it cheaply.
 * Entities larger than 8x8 fine cells used to sit in a flat `big` list that every query
 * walked end to end, so a drawing with thousands of long walls or hatch boundaries made
 * each hover, snap and repaint scale with the count of large entities rather than with
 * what was actually near the cursor. They now live on a coarser grid; only entities
 * bigger than 8x8 coarse cells (drawing-scale boundaries) stay in a flat list.
 */
function insertIntoIndex(idx: SpatialIndex, i: number, b: BBox): void {
  const c0 = Math.floor((b.minX - idx.minX) / idx.cell), c1 = Math.floor((b.maxX - idx.minX) / idx.cell);
  const r0 = Math.floor((b.minY - idx.minY) / idx.cell), r1 = Math.floor((b.maxY - idx.minY) / idx.cell);
  if ((c1 - c0 + 1) * (r1 - r0 + 1) <= MAX_CELLS_PER_ENTITY) {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const k = r * idx.cols + c; const a = idx.cells.get(k); if (a) a.push(i); else idx.cells.set(k, [i]);
    }
    return;
  }
  const bc0 = Math.floor((b.minX - idx.minX) / idx.bigCell), bc1 = Math.floor((b.maxX - idx.minX) / idx.bigCell);
  const br0 = Math.floor((b.minY - idx.minY) / idx.bigCell), br1 = Math.floor((b.maxY - idx.minY) / idx.bigCell);
  if ((bc1 - bc0 + 1) * (br1 - br0 + 1) > MAX_CELLS_PER_ENTITY) { idx.huge.push(i); return; }
  for (let r = br0; r <= br1; r++) for (let c = bc0; c <= bc1; c++) {
    const k = r * idx.bigCols + c; const a = idx.bigCells.get(k); if (a) a.push(i); else idx.bigCells.set(k, [i]);
  }
}

/**
 * Incrementally index entities appended at the end of the list (`entities[from..]`), O(added) instead of
 * O(total). Returns false — leaving the index untouched — when any new entity falls outside the index frame
 * (the caller then rebuilds). Deletions/modifications shift indices and always need a rebuild.
 */
export function indexAppend(idx: SpatialIndex, entities: DxfEntity[], from: number): boolean {
  if (idx.boxes.length !== from) return false;
  const maxX = idx.minX + (idx.cols - 1) * idx.cell, maxY = idx.minY + (idx.rows - 1) * idx.cell;
  const added: { i: number; b: BBox }[] = [];
  for (let i = from; i < entities.length; i++) {
    const b = entityBBox(entities[i]!);
    if (!(b.minX >= idx.minX && b.minY >= idx.minY && b.maxX <= maxX && b.maxY <= maxY)) return false;
    added.push({ i, b });
  }
  for (const { i, b } of added) {
    const e = entities[i]!;
    idx.boxes[i] = b;
    if (e.type === "RAY" || e.type === "XLINE") idx.infinite.push(i);
    insertIntoIndex(idx, i, b);
  }
  return true;
}

/** Entity indices whose bounding box could be within `radius` of (x, y). */
export function queryIndex(idx: SpatialIndex, x: number, y: number, radius: number): number[] {
  const out = new Set<number>();
  for (let k = 0; k < idx.huge.length; k++) out.add(idx.huge[k]!);
  for (let k = 0; k < idx.infinite.length; k++) out.add(idx.infinite[k]!);
  const c0 = Math.floor((x - radius - idx.minX) / idx.cell), c1 = Math.floor((x + radius - idx.minX) / idx.cell);
  const r0 = Math.floor((y - radius - idx.minY) / idx.cell), r1 = Math.floor((y + radius - idx.minY) / idx.cell);
  for (let r = Math.max(r0, 0); r <= Math.min(r1, idx.rows - 1); r++) for (let c = Math.max(c0, 0); c <= Math.min(c1, idx.cols - 1); c++) {
    const a = idx.cells.get(r * idx.cols + c); if (a) for (const i of a) out.add(i);
  }
  collectCoarse(idx, out, x - radius, y - radius, x + radius, y + radius);
  const res: number[] = [];
  const infinite = idx.infinite.length ? new Set(idx.infinite) : null;
  for (const i of out) {
    if (infinite && infinite.has(i)) { res.push(i); continue; }
    const b = idx.boxes[i];
    if (b && x >= b.minX - radius && x <= b.maxX + radius && y >= b.minY - radius && y <= b.maxY + radius) res.push(i);
  }
  return res;
}

/** Add the coarse-level cells overlapping a world-space box to `out`. */
function collectCoarse(idx: SpatialIndex, out: Set<number>, minX: number, minY: number, maxX: number, maxY: number): void {
  if (!idx.bigCells.size) return;
  const c0 = Math.floor((minX - idx.minX) / idx.bigCell), c1 = Math.floor((maxX - idx.minX) / idx.bigCell);
  const r0 = Math.floor((minY - idx.minY) / idx.bigCell), r1 = Math.floor((maxY - idx.minY) / idx.bigCell);
  for (let r = Math.max(r0, 0); r <= Math.min(r1, idx.bigRows - 1); r++) for (let c = Math.max(c0, 0); c <= Math.min(c1, idx.bigCols - 1); c++) {
    const a = idx.bigCells.get(r * idx.bigCols + c); if (a) for (const i of a) out.add(i);
  }
}

/**
 * Entity indices whose bounds intersect a world-space viewport / selection box.
 * Cell lookup avoids walking the complete drawing on every repaint. Results
 * are sorted to preserve DXF draw order; long construction lines are always
 * returned because their anchor-only bounding boxes do not describe visibility.
 */
export function queryIndexBox(idx: SpatialIndex, entities: DxfEntity[], box: BBox): number[] {
  const candidates = new Set<number>();
  for (let k = 0; k < idx.huge.length; k++) candidates.add(idx.huge[k]!);
  const c0 = Math.floor((box.minX - idx.minX) / idx.cell);
  const c1 = Math.floor((box.maxX - idx.minX) / idx.cell);
  const r0 = Math.floor((box.minY - idx.minY) / idx.cell);
  const r1 = Math.floor((box.maxY - idx.minY) / idx.cell);
  for (let r = Math.max(0, r0); r <= Math.min(idx.rows - 1, r1); r++) {
    for (let c = Math.max(0, c0); c <= Math.min(idx.cols - 1, c1); c++) {
      const cell = idx.cells.get(r * idx.cols + c);
      if (cell) for (const i of cell) candidates.add(i);
    }
  }
  const infinite = new Set(idx.infinite);
  for (const i of infinite) candidates.add(i);
  collectCoarse(idx, candidates, box.minX, box.minY, box.maxX, box.maxY);
  const out = [...candidates].filter((i) => {
    if (infinite.has(i)) return true;
    const b = idx.boxes[i];
    return !!b && !(b.maxX < box.minX || b.minX > box.maxX || b.maxY < box.minY || b.minY > box.maxY);
  }).sort((a, b) => a - b);
  // Avoid a needless candidate sort in the common zoom-extents / tiny drawing case.
  if (entities.length && out.length >= entities.length * 0.8) {
    return Array.from({ length: entities.length }, (_, i) => i);
  }
  return out;
}

export interface PickCandidate { index: number; distance: number }

/**
 * Return all visible entities hit by a point, ordered by geometric distance.
 * Equal-distance hits prefer later drawing order (the visually top-most entity).
 * Kept separate from pickEntity so existing modify tools retain their behavior.
 */
/** True when (x, y) lands inside the fill of a closed hatched polyline (even-odd over its loops). */
export function hatchFillHit(e: DxfEntity, x: number, y: number): boolean {
  if (e.type !== "LWPOLYLINE" || !e.hatch || !e.closed || e.hatch.wipeout) return false;
  // Even-odd across the loops, the way the fill is drawn: a click in an island
  // hole passes through to whatever is under it instead of selecting the hatch.
  let inside = false;
  for (const loop of e.hatch.loops) {
    if (pointInPolygon({ x, y }, loop)) inside = !inside;
  }
  return inside;
}

/**
 * Pick distance for one entity: edge distance (+ hatch penalty when it is a
 * hatch edge, so a line under the cursor beats it), or a inside-fill hit at
 * 0.75·tol — clicking inside an empty hatch area selects the hatch, but an
 * object actually under the cursor still wins.
 */
function pickDistance(e: DxfEntity, x: number, y: number, tol: number): number {
  const d0 = distToEntity(e, x, y);
  if (d0 <= tol) return d0 + (isHatchEntity(e) ? tol * 0.6 : 0);
  if (hatchFillHit(e, x, y)) return tol * 0.75;
  return d0;
}

export function pickEntities(
  idx: SpatialIndex, entities: DxfEntity[], x: number, y: number, tol: number,
  visible: (e: DxfEntity) => boolean = () => true, maxResults = 32,
): PickCandidate[] {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(tol) || tol < 0) return [];
  const hits: PickCandidate[] = [];
  for (const index of queryIndex(idx, x, y, tol)) {
    const entity = entities[index];
    if (!entity || !visible(entity)) continue;
    const d = pickDistance(entity, x, y, tol);
    if (Number.isFinite(d) && d <= tol + 1e-12) hits.push({ index, distance: d });
  }
  hits.sort((a, b) => {
    const delta = a.distance - b.distance;
    return Math.abs(delta) <= 1e-12 ? b.index - a.index : delta;
  });
  const limit = Number.isFinite(maxResults) ? Math.max(1, Math.min(256, Math.floor(maxResults))) : 32;
  return hits.slice(0, limit);
}
/** Index of the entity nearest the point within `tol` (world units), preferring smaller entities on ties. */
export function pickEntity(idx: SpatialIndex, entities: DxfEntity[], x: number, y: number, tol: number, visible: (e: DxfEntity) => boolean = () => true): number {
  let best = -1, bd = tol;
  for (const i of queryIndex(idx, x, y, tol)) {
    const e = entities[i];
    if (!visible(e)) continue;
    const d = pickDistance(e, x, y, tol); // a line near the cursor beats a hatch edge; inside a hatch fill selects the hatch
    if (d < bd - 1e-12) { bd = d; best = i; }
  }
  return best;
}

/* ───────────────────────── snapping ───────────────────────── */

/** Legacy + extended CAD object-snap kinds (AutoCAD parity). */
export type SnapKind =
  | "endpoint"
  | "midpoint"
  | "center"
  | "quadrant"
  | "intersection"
  | "perpendicular"
  | "nearest"
  | "extension"
  | "parallel"
  | "tangent"
  | "node"
  | "insertion"
  | "apparent"
  | "geometric-center";
export interface Snap { x: number; y: number; kind: SnapKind; direction?: { x: number; y: number }; entityIndex?: number }
export const ALL_SNAPS: SnapKind[] = [
  "endpoint", "midpoint", "center", "quadrant", "intersection", "perpendicular", "nearest",
  "extension", "parallel", "tangent", "node", "insertion", "apparent", "geometric-center",
];
/**
 * AutoCAD's OSNAP mode names, as typed on the command line. Long names are
 * accepted too, so "ENDPOINT" and "END" both mean the same snap.
 */
export const SNAP_MODE_NAMES: Readonly<Record<string, SnapKind>> = {
  end: "endpoint", endpoint: "endpoint",
  mid: "midpoint", midpoint: "midpoint",
  cen: "center", center: "center", centre: "center",
  nod: "node", node: "node",
  qua: "quadrant", quadrant: "quadrant",
  int: "intersection", intersection: "intersection",
  ext: "extension", extension: "extension",
  ins: "insertion", insertion: "insertion",
  per: "perpendicular", perpendicular: "perpendicular",
  tan: "tangent", tangent: "tangent",
  nea: "nearest", nearest: "nearest",
  app: "apparent", apparent: "apparent",
  par: "parallel", parallel: "parallel",
  gcen: "geometric-center", "geometric-center": "geometric-center",
};

/**
 * Parses an OSNAP mode list ("END,MID,CEN" or "END MID CEN") into snap kinds.
 * "NONE" gives an empty list, "ALL" gives every mode. Returns null when any
 * token is not a snap name, so the caller can report it instead of silently
 * dropping it.
 */
export function parseSnapModeList(text: string): SnapKind[] | null {
  const tokens = String(text ?? "").split(/[\s,;]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!tokens.length) return null;
  if (tokens.length === 1 && (tokens[0] === "none" || tokens[0] === "off")) return [];
  if (tokens.length === 1 && (tokens[0] === "all" || tokens[0] === "*")) return [...ALL_SNAPS];
  const out: SnapKind[] = [];
  for (const t of tokens) {
    const k = SNAP_MODE_NAMES[t];
    if (!k) return null;
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

/** Default modes for new drawings (AutoCAD-like). */
export const DEFAULT_SNAP_MODES: SnapKind[] = [
  "endpoint", "midpoint", "center", "intersection", "perpendicular", "extension", "nearest",
];

function keyPoints(e: DxfEntity): Snap[] {
  switch (e.type) {
    case "INSERT": {
      // Insertion point first, then the snaps of the geometry inside the reference (as native CAD does).
      const pts: Snap[] = [{ x: e.position.x, y: e.position.y, kind: "insertion" }];
      for (const c of insertResolver(e)) pts.push(...keyPoints(c));
      return pts;
    }
    case "LINE": {
      const out: Snap[] = [
        { ...e.start, kind: "endpoint" },
        { ...e.end, kind: "endpoint" },
        { x: (e.start.x + e.end.x) / 2, y: (e.start.y + e.end.y) / 2, kind: "midpoint" },
      ];
      const L = Math.hypot(e.end.x - e.start.x, e.end.y - e.start.y);
      if (L > 1e-12) {
        const ux = (e.end.x - e.start.x) / L, uy = (e.end.y - e.start.y) / L;
        out.push({ x: e.start.x, y: e.start.y, kind: "extension", direction: { x: -ux, y: -uy } });
        out.push({ x: e.end.x, y: e.end.y, kind: "extension", direction: { x: ux, y: uy } });
      }
      return out;
    }
    case "CIRCLE": return [
      { x: e.center.x, y: e.center.y, kind: "center" },
      { x: e.center.x, y: e.center.y, kind: "geometric-center" },
      ...[0, 90, 180, 270].map((q) => ({ ...arcPt(e, q), kind: "quadrant" as const })),
    ];
    case "ARC": {
      const mid = e.startAngle + arcSweepDeg(e.startAngle, e.endAngle) / 2;
      return [
        { x: e.center.x, y: e.center.y, kind: "center" },
        { ...arcPt(e, e.startAngle), kind: "endpoint" },
        { ...arcPt(e, e.endAngle), kind: "endpoint" },
        { ...arcPt(e, mid), kind: "midpoint" },
      ];
    }
    case "LWPOLYLINE": {
      const out: Snap[] = e.points.map((p) => ({ x: p.x, y: p.y, kind: "endpoint" as const }));
      // Midpoints are computed on the stored segments, not the tessellated
      // ones — a bulged arc has ONE midpoint (the arc's own), not one per
      // tessellation chord.
      const n = e.points.length;
      const segCount = e.closed ? n : n - 1;
      for (let i = 0; i < segCount; i++) {
        const a = e.points[i], b = e.points[(i + 1) % n];
        const arc = bulgeArc(a, b, e.bulges?.[i] ?? 0);
        if (arc) {
          const mid = ((arc.startAngleDeg + arc.sweepDeg / 2) * Math.PI) / 180;
          out.push({ x: arc.center.x + arc.radius * Math.cos(mid), y: arc.center.y + arc.radius * Math.sin(mid), kind: "midpoint" });
        } else {
          out.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, kind: "midpoint" });
        }
      }
      if (e.points.length >= 3) {
        let sx = 0, sy = 0;
        for (const p of e.points) { sx += p.x; sy += p.y; }
        out.push({ x: sx / e.points.length, y: sy / e.points.length, kind: "geometric-center" });
      }
      return out;
    }
    case "TEXT": return [{ x: e.position.x, y: e.position.y, kind: "endpoint" }, { x: e.position.x, y: e.position.y, kind: "insertion" }];
    case "TABLE": {
      const cs = tableCorners(e);
      return [
        ...cs.map((p) => ({ ...p, kind: "endpoint" as const })),
        { x: e.position.x, y: e.position.y, kind: "insertion" as const },
        { x: (cs[0].x + cs[2].x) / 2, y: (cs[0].y + cs[2].y) / 2, kind: "geometric-center" as const },
      ];
    }
    case "POINT": return [{ x: e.position.x, y: e.position.y, kind: "endpoint" }, { x: e.position.x, y: e.position.y, kind: "node" }];
    case "RAY":
    case "XLINE": return [{ x: e.start.x, y: e.start.y, kind: "endpoint" }];
  }
  return [];
}

export function segSegIntersection(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-14) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den, u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return { x: a.x + t * r.x, y: a.y + t * r.y };
}

/** Intersection of the infinite lines through AB and CD (no bounds check); null when parallel. */
export function lineLineIntersection(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-14) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  return { x: a.x + t * r.x, y: a.y + t * r.y };
}

// Priority tiers are a TIE-BREAK only (A15): AutoCAD picks the nearest
// snap candidate inside the aperture, so a higher-priority snap no longer
// beats a closer lower-priority one. Two candidates the same distance
// apart (within TIE_EPS) fall back to tier order.
const TIER: Record<SnapKind, number> = {
  endpoint: 0, midpoint: 0, center: 0, quadrant: 0, node: 0, insertion: 0, "geometric-center": 0,
  intersection: 1, apparent: 1, extension: 1, perpendicular: 1, tangent: 1, parallel: 1, nearest: 2,
};

/**
 * Object snap. Optional `fromPt` enables AutoCAD-style PERPENDICULAR: the foot
 * of the perpendicular from `fromPt` onto nearby segments, when that foot is
 * within `tol` of the cursor (so the user is aiming near the true foot).
 */

/** Closest point on segment AB to point P (clamped to the segment). */
export function nearestOnSegment(p: Pt, a: Pt, b: Pt): Pt {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-24) return { x: a.x, y: a.y };
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/**
 * Snap-mode membership set. The editor passes the same mode array on every pointer move,
 * so a one-entry memo keeps `new Set(modes)` off a path that runs per mouse event.
 */
let lastSnapModes: SnapKind[] | null = null;
let lastSnapModeSet = new Set<SnapKind>();
function snapModeSet(modes: SnapKind[]): Set<SnapKind> {
  if (modes !== lastSnapModes) { lastSnapModes = modes; lastSnapModeSet = new Set(modes); }
  return lastSnapModeSet;
}

export function findSnap(
  idx: SpatialIndex,
  entities: DxfEntity[],
  x: number,
  y: number,
  tol: number,
  modes: SnapKind[] = ALL_SNAPS,
  visible: (e: DxfEntity) => boolean = () => true,
  fromPt?: Pt | null,
): Snap | null {
  const on = snapModeSet(modes);
  const near = queryIndex(idx, x, y, tol);
  const ids: number[] = [];
  for (const i of near) if (visible(entities[i]) && !isHatchEntity(entities[i])) ids.push(i);
  let best: Snap | null = null, bd = tol;
  // Nearest inside the aperture wins; tiers only break (near-)ties.
  const TIE_EPS = 1e-9;
  const consider = (s: Snap) => {
    if (!on.has(s.kind)) return;
    const d = Math.hypot(s.x - x, s.y - y);
    if (d > tol) return;
    if (!best) { best = s; bd = d; return; }
    if (d < bd - TIE_EPS) { best = s; bd = d; return; }
    if (d <= bd + TIE_EPS && TIER[s.kind] < TIER[best.kind]) { best = s; bd = d; }
  };
  // Segments of the entities under the cursor, tessellated at most once per call: the
  // intersection, apparent-intersection and perpendicular passes all read the same list.
  // Hatched polylines keep their own list because only PERPENDICULAR has ever offered
  // them (a hatch edge must not win an endpoint or midpoint pick).
  let segCache: { plain: Array<[Pt, Pt]>; hatched: Array<[Pt, Pt]> } | null = null;
  const nearSegs = (): { plain: Array<[Pt, Pt]>; hatched: Array<[Pt, Pt]> } => {
    if (segCache) return segCache;
    const plain: Array<[Pt, Pt]> = [], hatched: Array<[Pt, Pt]> = [];
    for (const i of near) {
      const e = entities[i];
      if (!visible(e)) continue;
      const own = entitySegments(e);
      const target = isHatchEntity(e) ? hatched : plain;
      for (let k = 0; k < own.length; k++) target.push(own[k]!);
    }
    return (segCache = { plain, hatched });
  };
  // EXTENSION points come out of the same key-point pass as every other kind, so an
  // entity's key points are built once per call instead of once per pass.
  let extensionKeys: Array<{ i: number; k: Snap }> | null = null;
  for (const i of ids) {
    for (const k of keyPoints(entities[i]!)) {
      if (k.kind === "extension") { (extensionKeys ??= []).push({ i, k }); continue; }
      consider({ ...k, entityIndex: i });
    }
  }
  if (on.has("intersection") || on.has("apparent")) {
    const list = nearSegs().plain;
    for (let i = 0; i < list.length && i < 80; i++) for (let j = i + 1; j < list.length && j < 80; j++) {
      const p = segSegIntersection(list[i]![0], list[i]![1], list[j]![0], list[j]![1]);
      if (p) consider({ ...p, kind: "intersection" });
    }
    // APPARENT INTERSECTION (A15): the crossing of the infinite lines
    // through two segments that do not meet within their bounds. The
    // mode was accepted but could never fire — only bounded crossings
    // were ever computed. A bounded crossing is an "intersection",
    // never "apparent"; only the extension crossing is offered, and
    // only when it lands inside the aperture.
    if (on.has("apparent")) {
      for (let i = 0; i < list.length && i < 80; i++) for (let j = i + 1; j < list.length && j < 80; j++) {
        if (segSegIntersection(list[i]![0], list[i]![1], list[j]![0], list[j]![1])) continue;
        const p = lineLineIntersection(list[i]![0], list[i]![1], list[j]![0], list[j]![1]);
        if (p) consider({ ...p, kind: "apparent" });
      }
    }
  }
  // EXTENSION: project cursor onto infinite rays past endpoints
  if (on.has("extension") && extensionKeys) {
    for (const { i, k } of extensionKeys) {
      const dir = k.direction;
      if (!dir) continue;
      const t = (x - k.x) * dir.x + (y - k.y) * dir.y;
      if (t < 0) continue;
      consider({ x: k.x + t * dir.x, y: k.y + t * dir.y, kind: "extension", direction: dir, entityIndex: i });
    }
  }
  // PERPENDICULAR (AutoCAD PERP): from the previous point drop a foot onto nearby
  // segments; offer it when the cursor is close to that foot. A foot inside the
  // aperture means a point of its segment is inside the aperture, so the entities under
  // the cursor are the complete candidate set — the extra fromPt-anchored wide query
  // this used to run only produced feet that `consider` then rejected.
  if (on.has("perpendicular") && fromPt) {
    const { plain, hatched } = nearSegs();
    const seen = new Set<string>();
    const check = (a: Pt, b: Pt) => {
      const key = `${a.x},${a.y},${b.x},${b.y}`;
      if (seen.has(key)) return;
      seen.add(key);
      consider({ ...nearestOnSegment(fromPt, a, b), kind: "perpendicular" });
    };
    for (const [a, b] of plain) check(a!, b!);
    for (const [a, b] of hatched) check(a!, b!);
  }
  // TANGENT from fromPt to circle/arc
  if (on.has("tangent") && fromPt) {
    for (const i of ids) {
      const e = entities[i]!;
      if (e.type !== "CIRCLE" && e.type !== "ARC") continue;
      const cx = e.center.x, cy = e.center.y, r = e.radius;
      const dx = fromPt.x - cx, dy = fromPt.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 <= r * r + 1e-12) continue;
      const d = Math.sqrt(d2);
      const a = Math.asin(Math.min(1, r / d));
      const base = Math.atan2(dy, dx);
      for (const sign of [-1, 1] as const) {
        const ang = base + sign * (Math.PI / 2 - a);
        consider({ x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang), kind: "tangent", entityIndex: i });
      }
    }
  }
  // PARALLEL: keep new segment parallel to a nearby segment. Parallel references live
  // near the anchor point, not the cursor, so this is the one pass that needs the wide
  // fromPt-anchored query — built once, and only when PARALLEL is on.
  if (on.has("parallel") && fromPt) {
    const seenIds = new Set<number>(ids);
    for (const i of queryIndex(idx, fromPt.x, fromPt.y, Math.max(tol * 40, 1))) {
      if (visible(entities[i]) && !isHatchEntity(entities[i])) seenIds.add(i);
    }
    for (const i of seenIds) {
      for (const [a, b] of entitySegments(entities[i]!)) {
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        if (L < 1e-12) continue;
        const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L;
        const t = (x - fromPt.x) * ux + (y - fromPt.y) * uy;
        consider({ x: fromPt.x + t * ux, y: fromPt.y + t * uy, kind: "parallel", direction: { x: ux, y: uy }, entityIndex: i });
      }
    }
  }
  if (!best && on.has("nearest")) {
    let nd = tol;
    for (const i of ids) { const p = nearestOnEntity(entities[i]!, x, y); if (!p) continue; const d = Math.hypot(p.x - x, p.y - y); if (d < nd) { nd = d; best = { ...p, kind: "nearest" }; } }
  }
  return best;
}

/** Snap only to what is under the cursor, then fall back to the raw point. */
export function snapOrRaw(idx: SpatialIndex, entities: DxfEntity[], x: number, y: number, tol: number, modes: SnapKind[], visible?: (e: DxfEntity) => boolean): Snap {
  return findSnap(idx, entities, x, y, tol, modes, visible) ?? { x, y, kind: "nearest" as SnapKind } as Snap;
}

/* ───────────────────────── text search ───────────────────────── */

export interface TextHit { index: number; text: string; x: number; y: number }
export function searchText(entities: DxfEntity[], query: string, visible: (e: DxfEntity) => boolean = () => true): TextHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: TextHit[] = [];
  entities.forEach((e, index) => { if (e.type === "TEXT" && visible(e) && e.value.toLowerCase().includes(q)) out.push({ index, text: e.value, x: e.position.x, y: e.position.y }); });
  return out;
}

/* ───────────────────────── layer statistics ───────────────────────── */

export function countByLayer(entities: DxfEntity[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of entities) m.set(e.layer, (m.get(e.layer) ?? 0) + 1);
  return m;
}
export function countByType(entities: DxfEntity[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of entities) m.set(e.type, (m.get(e.type) ?? 0) + 1);
  return m;
}

/* ───────────────────────── rectangle selection ───────────────────────── */

export const boxContains = (outer: BBox, b: BBox) => b.minX >= outer.minX && b.maxX <= outer.maxX && b.minY >= outer.minY && b.maxY <= outer.maxY;
export const boxesIntersect = (a: BBox, b: BBox) => !(a.maxX < b.minX || a.minX > b.maxX || a.maxY < b.minY || a.minY > b.maxY);

function segHitsRect(a: Pt, b: Pt, r: BBox): boolean {
  const inside = (p: Pt) => p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY;
  if (inside(a) || inside(b)) return true;
  const c: Pt[] = [{ x: r.minX, y: r.minY }, { x: r.maxX, y: r.minY }, { x: r.maxX, y: r.maxY }, { x: r.minX, y: r.maxY }];
  for (let i = 0; i < 4; i++) if (segSegIntersection(a, b, c[i], c[(i + 1) % 4])) return true;
  return false;
}

/**
 * True when an infinite construction line (or forward-only ray) intersects a
 * selection rectangle. The start point may be far outside the selection box.
 */
function infiniteLineHitsRect(e: Extract<DxfEntity, { type: "RAY" | "XLINE" }>, rect: BBox): boolean {
  const dx = e.direction.x, dy = e.direction.y;
  if (Math.hypot(dx, dy) < 1e-18) return false;
  let tMin = e.type === "RAY" ? 0 : -Infinity;
  let tMax = Infinity;
  const clipAxis = (origin: number, direction: number, min: number, max: number): boolean => {
    if (Math.abs(direction) < 1e-18) return origin >= min && origin <= max;
    const a = (min - origin) / direction;
    const b = (max - origin) / direction;
    tMin = Math.max(tMin, Math.min(a, b));
    tMax = Math.min(tMax, Math.max(a, b));
    return tMin <= tMax;
  };
  return clipAxis(e.start.x, dx, rect.minX, rect.maxX) &&
    clipAxis(e.start.y, dy, rect.minY, rect.maxY) &&
    tMin <= tMax;
}

/**
 * Entities picked by a world-space rectangle.
 * "window": entity must lie fully inside. "crossing": entity only has to touch the rectangle.
 */
export function selectInRect(idx: SpatialIndex, entities: DxfEntity[], rect: BBox, mode: "window" | "crossing", visible: (e: DxfEntity) => boolean = () => true): number[] {
  const out: number[] = [];
  for (const i of queryIndexBox(idx, entities, rect)) {
    const b = idx.boxes[i], e = entities[i];
    if (!visible(e)) continue;
    if (e.type === "RAY" || e.type === "XLINE") {
      // Infinite construction lines cannot be fully enclosed by a window
      // selection, but must participate in crossing selection along their path.
      if (mode === "crossing" && infiniteLineHitsRect(e, rect)) out.push(i);
      continue;
    }
    if (mode === "window") { if (boxContains(rect, b)) out.push(i); continue; }
    if (!boxesIntersect(b, rect)) continue;
    const segs = entitySegments(e);
    if (segs.length) { if (segs.some(([p, q]) => segHitsRect(p, q, rect))) out.push(i); }
    else if (e.type === "CIRCLE" || e.type === "ARC") {
      const cx = Math.max(rect.minX, Math.min(e.center.x, rect.maxX)), cy = Math.max(rect.minY, Math.min(e.center.y, rect.maxY));
      const dNear = Math.hypot(cx - e.center.x, cy - e.center.y);
      const dFar = Math.max(...[[rect.minX, rect.minY], [rect.maxX, rect.minY], [rect.maxX, rect.maxY], [rect.minX, rect.maxY]].map(([x, y]) => Math.hypot(x - e.center.x, y - e.center.y)));
      if (dNear <= e.radius && dFar >= e.radius) { if (e.type === "CIRCLE" || boxesIntersect(b, rect)) out.push(i); }
    } else out.push(i);
  }
  return out;
}

export const rectOf = (a: Pt, b: Pt): BBox => ({ minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) });

/** Bounding box of a set of entities, or null when empty. */
export function bboxOfSet(idx: SpatialIndex, ids: Iterable<number>): BBox | null {
  let r: BBox | null = null;
  for (const i of ids) r = unionBBox(r, idx.boxes[i]);
  return r;
}

/** Round scale-bar length (world units) whose on-screen width is close to `targetPx`. */
export function niceScaleBar(scale: number, targetPx = 120): { length: number; px: number } {
  const raw = targetPx / scale, pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / pow, step = n >= 5 ? 5 : n >= 2 ? 2 : 1;
  const length = step * pow;
  return { length, px: length * scale };
}

/** Grid spacing (world units) so lines stay roughly `minPx` apart. */
export function gridStep(scale: number, minPx = 18): number {
  const raw = minPx / scale, pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

/** CSV text for a list of measurement result lines. */
export function resultsToCsv(lines: string[]): string {
  return "No,Measurement\n" + lines.map((l, i) => `${i + 1},"${l.replace(/"/g, '""')}"`).join("\n");
}


/* ───────────────────────── hatch patterns ───────────────────────── */

export interface HatchFamily { angle: number; spacing: number }

const PAT: Array<[RegExp, Array<[number, number]>]> = [
  [/^ANSI3[7-8]$|^NET$|^GRID$|^SQUARE$|^AR-B816$|^BRICK$|^AR-B88$/i, [[45, 3.175], [135, 3.175]]],
  [/^NET3$/i, [[0, 3.175], [60, 3.175], [120, 3.175]]],
  [/^ANSI32$|^STEEL$/i, [[45, 9.525], [45, 11.1]]],
  [/^ANSI33$/i, [[45, 6.35], [45, 8]]],
  [/^ANSI34$|^ANSI35$|^ANSI36$/i, [[45, 4.5]]],
  [/^LINE$|^AR-CONC$|^EARTH$|^ESCHER$/i, [[0, 3.175]]],
  [/^DOTS$|^DOT$|^GRAVEL$|^AR-SAND$|^AR-HBONE$|^HONEY$|^HEX$|^CROSS$/i, [[0, 3.175], [90, 3.175]]],
  [/^ANSI31$|^ANSI3\d$|^ANGLE$|^ZIGZAG$|^SOLID$/i, [[45, 3.175]]],
];

/** Parallel-line families for a (non-solid) CAD hatch pattern. Spacing is in drawing units. */
export function hatchFamilies(pattern: string | undefined, angle = 0, scale = 1): HatchFamily[] {
  const name = (pattern ?? "ANSI31").trim();
  const row = PAT.find(([re]) => re.test(name))?.[1] ?? [[45, 3.175]];
  const sc = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return row.map(([a, sp]) => ({ angle: a + angle, spacing: sp * sc }));
}

/**
 * How a patterned hatch is drawn (#893).
 *
 * A hatch has two honest appearances: its pattern lines when they are far
 * enough apart to be lines, and a light tone when they are not. What it must
 * never be is a near-opaque block that reads as a solid fill, which is what the
 * 0.35 fill this replaces looked like on a dark canvas.
 *
 * The first attempt at this drew the lines at every zoom, and a per-hatch cap
 * multiplied by every hatch on screen killed a real drawing on load (#896). The
 * budget below is the bound that fix was missing: it is shared by every hatch in
 * a render, so the work is bounded by the scene, not by the number of hatches.
 */
export const HATCH_UNDERLAY_ALPHA = 0.1;
/** Lines closer together than this on screen are not lines: at a fraction of a pixel the strokes overlap into a wash. */
export const HATCH_LINE_MIN_PX = 1;
/** Most pattern lines drawn for one hatch. */
export const HATCH_MAX_SEGMENTS = 4000;
/**
 * Most pattern lines drawn for all hatches in one render.
 *
 * A hatch past this bound draws nothing rather than a tone: a missing hatch
 * reads as a thin drawing, a toned one reads as a drawing the file does not
 * contain, and inventing tone is the one thing a native render may not do. A
 * drawable pattern is never toned at any point in the budget (see
 * `hatchUnderlayAlpha`, which returns 0 from one pixel of spacing up).
 *
 * The number is measured, not guessed. His RCP's ceiling field - 248 hatches
 * in a whole-hall view at 110 mm per pixel - asks for 21,697 segments, so the
 * old 20,000 cut 198 of the 248 hatches out of the frame and the ceiling read
 * as a thin drawing. 60,000 leaves that view room and still bounds the work:
 * zoomed in far enough for the dashed pattern lines to multiply, a frame asks
 * for far more than this and degrades to the hatches that fit.
 */
export const HATCH_FRAME_LINES = 60000;
/**
 * One line per this many square pixels of the area a hatch covers on screen.
 *
 * The frame budget alone is shared, so a single enormous hatch can take the
 * whole render's allowance and thin every other hatch on the sheet to nothing.
 * Giving each hatch a share proportional to what it actually covers on screen
 * spreads the budget the way the eye sees it: a big area gets more lines than a
 * small one, and no single hatch can starve the rest.
 */
export const HATCH_PX_PER_LINE = 64;
/** Lines one hatch may draw, given the screen area it covers (floor 8, ceiling the per-hatch cap). */
export function hatchLineBudget(areaPx: number, max = HATCH_MAX_SEGMENTS): number {
  if (!Number.isFinite(areaPx) || areaPx <= 0) return 0;
  return Math.max(8, Math.min(max, Math.round(areaPx / HATCH_PX_PER_LINE)));
}

/**
 * The tone a patterned hatch paints when its lines are too close together to
 * draw, which is the pattern's coverage: the stroke it would have drawn, over
 * the spacing between lines.
 *
 * It was a constant 0.1, and that is what made a real drawing open dark. His RCP
 * carries its grey ceiling fields as 575 patterned hatches in true colour
 * rgb(147,149,152) on A-CLNG-PATT, and its wall pattern as 1,696 hatches in ACI 7
 * on A-WALL-PATT. Both are dense enough to be sub-pixel at plan zoom, so both
 * took the 0.1 tone: a 10% grey over a dark canvas composites to about #363b43,
 * which reads as background, and the plan came out a dark sketch with speckle
 * where the native viewers show a light solid field with white wall bars. No
 * colour change could fix that - the tone could never exceed a tenth of the
 * colour the file asks for.
 *
 * Coverage has no such ceiling. Lines a pixel apart with a one-pixel stroke
 * cover the area completely and paint solid; one line every ten pixels paints a
 * tenth. Nothing extra is drawn, so the line budget that bounds this render is
 * untouched.
 */
export function hatchUnderlayAlpha(spacingPx: number, strokePx = HATCH_LINE_MIN_PX): number {
  if (!Number.isFinite(spacingPx) || !(spacingPx > 0)) return 0;
  if (!Number.isFinite(strokePx) || !(strokePx > 0)) return 0;
  // Far enough apart to be lines: they are drawn, so the fill adds no tone.
  if (spacingPx >= HATCH_LINE_MIN_PX) return 0;
  return Math.min(1, strokePx / spacingPx);
}

/** Whether a pattern `spacingPx` apart still draws as lines at this zoom. */
export function hatchDrawsLines(spacingPx: number): boolean {
  return Number.isFinite(spacingPx) && spacingPx >= HATCH_LINE_MIN_PX;
}

/**
 * How many pattern lines to skip between drawn ones so a hatch covering
 * `spanPx` on screen draws at most `max` lines. Thinned evenly, never dropped:
 * dropping a dense family is what makes a hatch vanish.
 */
export function hatchLineStride(spanPx: number, spacingPx: number, max = HATCH_MAX_SEGMENTS): number {
  if (!Number.isFinite(spanPx) || !Number.isFinite(spacingPx) || !(spacingPx > 0) || max < 1) return 1;
  const needed = spanPx / spacingPx;
  return needed > max ? Math.ceil(needed / max) : 1;
}

/** Lines of one hatch family covering `box`, anchored at the drawing origin like DWG. Segment = [x1,y1,x2,y2]. */
export function hatchLineSegments(box: BBox, angleDeg: number, spacing: number, maxLines = 4000): Array<[number, number, number, number]> {
  if (!(spacing > 0)) return [];
  const a = angleDeg * DEG, dx = Math.cos(a), dy = Math.sin(a), nx = -dy, ny = dx;
  const cs = [[box.minX, box.minY], [box.maxX, box.minY], [box.maxX, box.maxY], [box.minX, box.maxY]];
  let nMin = Infinity, nMax = -Infinity, tMin = Infinity, tMax = -Infinity;
  for (const [x, y] of cs) { const n = x * nx + y * ny, t = x * dx + y * dy; nMin = Math.min(nMin, n); nMax = Math.max(nMax, n); tMin = Math.min(tMin, t); tMax = Math.max(tMax, t); }
  const k0 = Math.ceil(nMin / spacing), k1 = Math.floor(nMax / spacing);
  if (k1 - k0 + 1 > maxLines) return [];
  const out: Array<[number, number, number, number]> = [];
  for (let k = k0; k <= k1; k++) { const o = k * spacing; out.push([o * nx + tMin * dx, o * ny + tMin * dy, o * nx + tMax * dx, o * ny + tMax * dy]); }
  return out;
}

/**
 * Exact DXF hatch pattern definition → clipped dashed segments.
 *
 * Each family is one pattern-line definition straight from the file (already
 * transformed into drawing space by the mapper): `angle` in radians, `base`
 * the line's anchor point, `offset` the vector to the next parallel line
 * (perpendicular spacing plus the along-line shift DWG uses) and `dashes`
 * the alternating dash(+)/gap(−) lengths anchored at each line origin.
 * Segment = [x1,y1,x2,y2] in world coordinates.
 */
export function hatchPatternLineSegments(
  box: BBox,
  fams: Array<{ angle: number; base: [number, number]; offset: [number, number]; dashes: number[] }>,
  maxLines = 4000,
): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  const cs = [
    [box.minX, box.minY],
    [box.maxX, box.minY],
    [box.maxX, box.maxY],
    [box.minX, box.maxY],
  ];
  for (const f of fams) {
    const a = Number.isFinite(f.angle) ? f.angle : 0;
    const ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
    const step = f.offset[0] * nx + f.offset[1] * ny;
    if (!(Math.abs(step) > 1e-9)) continue; // degenerate: lines coincide
    const shift = f.offset[0] * ux + f.offset[1] * uy;
    const baseN = f.base[0] * nx + f.base[1] * ny;
    let nMin = Infinity, nMax = -Infinity, uMin = Infinity, uMax = -Infinity;
    for (const [x, y] of cs) {
      const n = x * nx + y * ny, u = x * ux + y * uy;
      if (n < nMin) nMin = n;
      if (n > nMax) nMax = n;
      if (u < uMin) uMin = u;
      if (u > uMax) uMax = u;
    }
    // Lines exist where nMin <= baseN + k*step <= nMax; when step is negative
    // the k range inverts, so normalise the interval first.
    let lo = (nMin - baseN) / step, hi = (nMax - baseN) / step;
    if (step < 0) { const tmp = lo; lo = hi; hi = tmp; }
    const k0 = Math.ceil(lo), k1 = Math.floor(hi);
    const count = k1 - k0 + 1;
    if (count < 1 || count > maxLines) continue;
    const patternLen = f.dashes.reduce((s, d) => s + Math.abs(d), 0);
    const hasDashes = f.dashes.length > 0 && patternLen > 1e-9;
    for (let k = k0; k <= k1; k++) {
      const ox = f.base[0] + k * f.offset[0], oy = f.base[1] + k * f.offset[1];
      const originU = ox * ux + oy * uy;
      const wMin = uMin - originU, wMax = uMax - originU;
      if (!hasDashes) {
        // Continuous family line.
        out.push([
          ox + wMin * ux, oy + wMin * uy,
          ox + wMax * ux, oy + wMax * uy,
        ]);
        continue;
      }
      // Dashed family line: dash pattern repeats with period patternLen,
      // anchored at the line origin (w = 0) like DWG.
      const first = Math.floor(wMin / patternLen);
      const last = Math.ceil(wMax / patternLen);
      for (let rep = first; rep <= last; rep++) {
        let w = rep * patternLen;
        for (const d of f.dashes) {
          const len = Math.abs(d);
          if (d > 0) {
            const s0 = Math.max(w, wMin), s1 = Math.min(w + len, wMax);
            if (s1 > s0) {
              out.push([ox + s0 * ux, oy + s0 * uy, ox + s1 * ux, oy + s1 * uy]);
            }
          }
          w += len;
        }
        if (out.length > maxLines * 64) return out; // hard safety valve
      }
    }
  }
  return out;
}

/* ───────────────────────── linetypes ───────────────────────── */

/** On-screen dash patterns (px) used when the file does not define a linetype. */
/**
 * AutoCAD's standard linetypes (ACAD.LIN / ACADISO.LIN), in drawing units and
 * in the order a pattern definition reads them: a positive length is a dash, a
 * negative one a gap, and a zero is a dot.
 *
 * These are the fallback for a drawing that names a standard linetype but does
 * not carry its definition - a DWG whose LTYPE table the converter could not
 * read, or a DXF written without the table. A name that is not here still
 * draws continuous: inventing a pattern for an unknown name is drawing
 * something the file never said.
 */
export const STANDARD_LINETYPES: Record<string, number[]> = {
  BORDER: [0.5, -0.25, 0.5, -0.25],
  BORDER2: [0.25, -0.125, 0.25, -0.125],
  BORDERX2: [1, -0.5, 1, -0.5],
  CENTER: [1.25, -0.25, 0.25, -0.25],
  CENTER2: [0.625, -0.125, 0.125, -0.125],
  CENTERX2: [2.5, -0.5, 0.5, -0.5],
  DASHDOT: [0.5, -0.25, 0, -0.25],
  DASHDOT2: [0.25, -0.125, 0, -0.125],
  DASHDOTX2: [1, -0.5, 0, -0.5],
  DASHED: [0.5, -0.25],
  DASHED2: [0.25, -0.125],
  DASHEDX2: [1, -0.5],
  DIVIDE: [0.5, -0.25, 0, -0.25, 0, -0.25],
  DIVIDE2: [0.25, -0.125, 0, -0.125, 0, -0.125],
  DIVIDEX2: [1, -0.5, 0, -0.5, 0, -0.5],
  DOT: [0, -0.25],
  DOT2: [0, -0.125],
  DOTX2: [0, -0.5],
  HIDDEN: [0.25, -0.125],
  HIDDEN2: [0.125, -0.0625],
  HIDDENX2: [0.5, -0.25],
  PHANTOM: [1.25, -0.25, 0.25, -0.25, 0.25, -0.25],
  PHANTOM2: [0.625, -0.125, 0.125, -0.125, 0.125, -0.125],
  PHANTOMX2: [2.5, -0.5, 0.5, -0.5, 0.5, -0.5],
  // ISO dash family, the millimetre definitions ACADISO.LIN ships.
  ISO02W100: [12, -3],
  ISO04W100: [24, -3, 6, -3],
  ISO05W100: [24, -3, 0, -3],
  ISO07W100: [0, -3],
  ISO08W100: [48, -3, 6, -3, 6, -3],
  ISO09W100: [48, -3, 6, -3],
};

/** `CENTER2` / `DASHEDX2` / `ACAD_ISO02W100` -> the base pattern and its scale. */
function standardPattern(key: string): number[] | undefined {
  const k = key.trim().toUpperCase().replace(/^ACAD[_-]/, "");
  const direct = STANDARD_LINETYPES[k];
  if (direct) return direct;
  const m = /^(.+?)(X2|2)$/.exec(k);
  if (!m) return undefined;
  const base = STANDARD_LINETYPES[m[1]];
  if (!base) return undefined;
  return base.map((v) => v * (m[2] === "X2" ? 2 : 0.5));
}

const FALLBACK_DASH: Array<[RegExp, number[]]> = [
  [/PHANTOM/i, [1.25, -0.25, 0.25, -0.25, 0.25, -0.25]],
  [/CENTER|ISO04|ISO08|ISO10/i, [1.25, -0.25, 0.25, -0.25]],
  [/DASHDOT|ISO03|ISO05|ISO09|ISO12|ISO13|ISO14|ISO15/i, [0.5, -0.25, 0, -0.25]],
  [/HIDDEN|ISO02|ISO06/i, [0.25, -0.125]],
  [/DASH|BORDER|ISO01/i, [0.5, -0.25]],
  [/DOT|DIVIDE|ISO07|ISO11/i, [0, -0.25]],
];

export function isContinuousLinetype(name: string | undefined): boolean {
  if (!name) return true;
  const n = name.trim().toUpperCase();
  return n === "" || n === "CONTINUOUS" || n === "BYLAYER" || n === "BYBLOCK";
}

/**
 * Canvas dash array (px) for a linetype, or [] for a continuous line.
 *
 * The pattern is a length in drawing units, so it is multiplied by the
 * drawing's linetype scale and by the view scale - that is what makes a dash
 * the same length on the paper as it is in the file. A dot (a zero-length
 * element) draws as a short dash with its own gap untouched, which is how a
 * native CAD keeps a dotted line's rhythm instead of drifting.
 */
export function resolveDash(name: string | undefined, defs: Record<string, number[]> | undefined, ltscale: number | undefined, viewScale: number): number[] {
  if (isContinuousLinetype(name)) return [];
  const key = name!.trim().toUpperCase();
  // A pattern the file defines is drawn at its true size. A standard name with
  // no definition of its own has no true size in this drawing, so its library
  // pattern is drawn at a legible on-screen size instead of shrinking with the
  // zoom - the two cases are different facts, so they are resolved differently.
  const own = defs?.[key] ?? defs?.[key.replace(/^ACAD[_-]/, "")];
  const def = own ?? standardPattern(key) ?? FALLBACK_DASH.find(([re]) => re.test(key))?.[1];
  if (!def || def.length < 2) return [];
  const k = (ltscale && ltscale > 0 ? ltscale : 1) * (viewScale > 0 ? viewScale : 1);
  let px = def.map((v) => Math.abs(v) * k);
  // A dot is a mark of its own length, not a length the zoom shrinks: it stays
  // one pixel while the gaps around it carry the pattern's real spacing.
  px = px.map((v, i) => (def[i] === 0 ? 1 : v));
  let total = px.reduce((a, b) => a + b, 0);
  // Sub-pixel: the ink and the gaps are both smaller than a pixel, so the line
  // reads as continuous - a native CAD shows the same. The old cut-off was
  // 3.5 px, which turned every fine dashed and dotted line in a real drawing
  // solid at working zoom; 0.8 px only catches patterns that truly cannot be
  // resolved.
  if (total < 0.8) {
    if (own) return [];
    // A library pattern has no size of its own: give it a legible one.
    const f = 8 / Math.max(total, 1e-9);
    px = px.map((v) => v * f);
    total = px.reduce((a, b) => a + b, 0);
  }
  // Deep zoom: keep the proportions, cap the length so a pattern is never
  // absurdly long. Returning [] here drew a solid line where CAD still dashes.
  if (total > 8000) {
    const f = 8000 / total;
    px = px.map((v) => v * f);
  }
  // Every element stays visible: a 0.3 px dash antialiases away to nothing and
  // reads as a gap, which is how a dashed line loses its dashes. The floor is
  // for the pattern's own lengths; a dot's mark is already decided above.
  return px.map((v, i) => (def[i] === 0 ? v : Math.max(v, 0.5)));
}

/* ───────────────────────── paper-space layouts ───────────────────────── */

export const viewportRect = (vp: DxfViewport): BBox => ({ minX: vp.center.x - vp.width / 2, maxX: vp.center.x + vp.width / 2, minY: vp.center.y - vp.height / 2, maxY: vp.center.y + vp.height / 2 });
/** Sheet units per model unit through this viewport. A8: an explicitly set scale wins; otherwise the derived ratio. */
export const viewportScale = (vp: DxfViewport): number =>
  vp.scale != null && Number.isFinite(vp.scale) && vp.scale > 0 ? vp.scale : vp.height / vp.viewHeight;

/** Model point -> sheet point through a viewport (view twist rotates the model by -twist). */
export function modelToSheet(vp: DxfViewport, p: Pt): Pt {
  const s = viewportScale(vp), a = -(vp.twist ?? 0) * DEG, c = Math.cos(a), sn = Math.sin(a);
  const dx = (p.x - vp.viewCenter.x) * s, dy = (p.y - vp.viewCenter.y) * s;
  return { x: vp.center.x + dx * c - dy * sn, y: vp.center.y + dx * sn + dy * c };
}

export function layoutBounds(l: DxfLayout): BBox | null {
  let b: BBox | null = null;
  for (const e of l.entities) { const eb = entityBBox(e); if (Number.isFinite(eb.minX + eb.maxX + eb.minY + eb.maxY)) b = unionBBox(b, eb); }
  for (const vp of l.viewports) b = unionBBox(b, viewportRect(vp));
  return b;
}

/* ───────────────────────── drawing compare ───────────────────────── */

function sigNum(v: number, q: number): number { return Math.round(v / q); }
function pointSig(p: Pt, q: number): string { return `${sigNum(p.x, q)},${sigNum(p.y, q)}`; }

/** Geometry-only signature of an entity (layer ignored), quantised to `tol`. Polylines match in either direction. */
export function entitySignature(e: DxfEntity, tol: number): string {
  const q = Math.max(tol, 1e-9);
  switch (e.type) {
    case "INSERT": return `I|${e.name}|${pointSig(e.position, q)}|${Math.round((e.scale?.x ?? 1) / q)},${Math.round((e.scale?.y ?? 1) / q)}|${Math.round((e.rotation ?? 0) * 1e4)}`;
    case "LINE": { const a = pointSig(e.start, q), b = pointSig(e.end, q); return "L" + (a < b ? `${a}|${b}` : `${b}|${a}`); }
    case "CIRCLE": return `C${pointSig(e.center, q)}r${sigNum(e.radius, q)}`;
    case "ARC": return `A${pointSig(e.center, q)}r${sigNum(e.radius, q)}a${Math.round(norm360(e.startAngle) * 100)}-${Math.round(norm360(e.endAngle) * 100)}`;
    case "LWPOLYLINE": { const f = e.points.map((p) => pointSig(p, q)).join(";"), r = [...e.points].reverse().map((p) => pointSig(p, q)).join(";"); return "P" + (e.closed ? "c" : "o") + (f < r ? f : r) + (e.hatch ? "h" : ""); }
    case "TEXT": return `T${pointSig(e.position, q)}${e.value}`;
    case "TABLE": return `B${pointSig(e.position, q)}|${e.colWidths.map((w) => sigNum(w, q)).join(",")}|${e.rowHeights.map((h) => sigNum(h, q)).join(",")}|${e.cells.flat().join("\u001f")}`;
    case "POINT": return `O${pointSig(e.position, q)}`;
    case "IMAGE": return `M${pointSig(e.position, q)}|${sigNum(e.u.x, q)},${sigNum(e.u.y, q)}|${sigNum(e.v.x, q)},${sigNum(e.v.y, q)}|${e.pixelSize.w}x${e.pixelSize.h}|${e.file ?? ""}`;
    case "RAY": return `R${pointSig(e.start, q)}${pointSig(e.direction, q)}`;
    case "XLINE": return `X${pointSig(e.start, q)}${pointSig(e.direction, q)}`;
    case "DIMENSION": {
      const parts = [pointSig(e.defPoint, q)];
      if (e.extOrigin1) parts.push(pointSig(e.extOrigin1, q));
      if (e.extOrigin2) parts.push(pointSig(e.extOrigin2, q));
      if (e.curvePoint) parts.push(pointSig(e.curvePoint, q));
      return `D${e.dimType}|${parts.join("|")}${e.text ?? ""}`;
    }
  }
}

/** Multiset diff of two entity lists. Returns indices in `a` that vanished and in `b` that are new. */
export function diffEntities(a: DxfEntity[], b: DxfEntity[], tol: number): { removed: number[]; added: number[]; same: number } {
  const bag = new Map<string, number>();
  for (const e of b) { const k = entitySignature(e, tol); bag.set(k, (bag.get(k) ?? 0) + 1); }
  const removed: number[] = []; let same = 0;
  const seen = new Map<string, number>();
  a.forEach((e, i) => { const k = entitySignature(e, tol); const left = bag.get(k) ?? 0; if (left > 0) { bag.set(k, left - 1); same++; seen.set(k, (seen.get(k) ?? 0) + 1); } else removed.push(i); });
  const added: number[] = [];
  const used = new Map<string, number>(); 
  b.forEach((e, i) => { const k = entitySignature(e, tol); const matched = seen.get(k) ?? 0; const u = used.get(k) ?? 0; if (u < matched) used.set(k, u + 1); else added.push(i); });
  return { removed, added, same };
}

/** Compare tolerance: a small fraction of the drawing size. */
export const compareTolerance = (b: BBox): number => Math.max(Math.max(b.maxX - b.minX, b.maxY - b.minY) * 1e-5, 1e-9);

/* ───────────────────────── plotting ───────────────────────── */

export const PAPER_MM: Record<string, [number, number]> = {
  A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189], Letter: [215.9, 279.4], Tabloid: [279.4, 431.8],
  // US sizes (short × long, mm) — literal because this module is loaded standalone by tests; tests/paper-sizes.test.cjs
  // pins every value to src/core/paper-sizes.ts.
  "ANSI-C": [431.8, 558.8], "ANSI-D": [558.8, 863.6], "ANSI-E": [863.6, 1117.6],
  "Arch-A": [228.6, 304.8], "Arch-B": [304.8, 457.2], "Arch-C": [457.2, 609.6], "Arch-D": [609.6, 914.4], "Arch-E": [914.4, 1219.2], "Arch-E1": [762, 1066.8],
  Legal: [215.9, 355.6],
};

export function paperMm(name: string, landscape: boolean): { w: number; h: number } {
  const [s, l] = PAPER_MM[name] ?? PAPER_MM.A4;
  return landscape ? { w: l, h: s } : { w: s, h: l };
}

/** Paper size name for a width/height pair in mm (either orientation), or null when no standard size matches. */
export function paperNameForMm(w: number, h: number): string | null {
  const tol = 0.6;
  for (const [name, [a, b]] of Object.entries(PAPER_MM)) {
    if ((Math.abs(w - a) < tol && Math.abs(h - b) < tol) || (Math.abs(w - b) < tol && Math.abs(h - a) < tol)) return name;
  }
  return null;
}

/** Pixel size of the printable area for a raster plot (longest side capped). */
export function plotPixels(paperW: number, paperH: number, marginMm: number, dpi = 150, maxSide = 6000): { w: number; h: number } {
  const pw = Math.max(paperW - 2 * marginMm, 10), ph = Math.max(paperH - 2 * marginMm, 10);
  let k = dpi / 25.4; const longest = Math.max(pw, ph) * k;
  if (longest > maxSide) k *= maxSide / longest;
  return { w: Math.max(1, Math.round(pw * k)), h: Math.max(1, Math.round(ph * k)) };
}

/* ───────────────────────── quick measure text ───────────────────────── */

/** One-line summary for the quick-measure tooltip (values in drawing units; caller formats). */
export function quickMeasureParts(e: DxfEntity): Array<{ label: string; value: number; power: 1 | 2 | 0 }> {
  const m = entityMetrics(e), out: Array<{ label: string; value: number; power: 1 | 2 | 0 }> = [];
  if (m.radius != null) out.push({ label: "R", value: m.radius, power: 1 });
  if (m.length != null) out.push({ label: e.type === "CIRCLE" ? "Circumference" : "Length", value: m.length, power: 1 });
  if (m.area != null) out.push({ label: "Area", value: m.area, power: 2 });
  if (m.sweep != null) out.push({ label: "Sweep°", value: m.sweep, power: 0 });
  return out;
}

/* ───────────────────────── grip editing ───────────────────────── */

/** One DWG grip hotspot on an entity (unselected: blue, hover: green, hot: red). */
export interface Grip {
  x: number;
  y: number;
  /** What dragging this grip does. */
  role: "move" | "start" | "end" | "vertex" | "center" | "radius";
  /** LWPOLYLINE: vertex index for "vertex" grips. ARC: 0 = start angle, 1 = end angle. */
  vi?: number;
}

const gripCircle = (e: Extract<DxfEntity, { type: "CIRCLE" }>): Grip[] => [
  { x: e.center.x, y: e.center.y, role: "move" },
  ...[0, 90, 180, 270].map((q) => ({ ...arcPt(e, q), role: "radius" as const })),
];

/**
 * DWG grip hotspots for an entity: blue squares that can be dragged to
 * stretch (LINE ends, polyline vertices), move (center / insertion), or
 * resize (circle/arc radius, arc angles). Grip count is naturally bounded —
 * callers may cap it for huge selections.
 */
export function entityGrips(e: DxfEntity): Grip[] {
  switch (e.type) {
    case "LINE":
      return [
        { x: e.start.x, y: e.start.y, role: "start" },
        { x: (e.start.x + e.end.x) / 2, y: (e.start.y + e.end.y) / 2, role: "move" },
        { x: e.end.x, y: e.end.y, role: "end" },
      ];
    case "CIRCLE":
      return gripCircle(e);
    case "ARC":
      return [
        { x: e.center.x, y: e.center.y, role: "move" },
        { ...arcPt(e, e.startAngle), role: "vertex" as const, vi: 0 },
        { ...arcPt(e, e.endAngle), role: "vertex" as const, vi: 1 },
        { ...arcPt(e, e.startAngle + arcSweepDeg(e.startAngle, e.endAngle) / 2), role: "radius" as const },
      ];
    case "LWPOLYLINE": {
      if (e.hatch) return []; // hatched boundaries edit through HATCHEDIT-style flows, not grips
      const out: Grip[] = e.points.map((p, i) => ({ x: p.x, y: p.y, role: "vertex" as const, vi: i }));
      return out;
    }
    case "TEXT":
      return [{ x: e.position.x, y: e.position.y, role: "move" }];
    case "TABLE":
      // One move grip at the top-left corner, like TEXT's insertion grip —
      // a table resizes through TABLEADDROW / TABLEADDCOL, not grip drags.
      return [{ x: e.position.x, y: e.position.y, role: "move" }];
    case "POINT":
      return [{ x: e.position.x, y: e.position.y, role: "move" }];
    case "RAY":
    case "XLINE":
      return [{ x: e.start.x, y: e.start.y, role: "move" }];
    default:
      return [];
  }
}

/**
 * GRIP DRAG: return a NEW entity with the grip `gi` of `entityGrips(e)` moved
 * to `to`. Immutable like every modify helper — returns null when the grip
 * does not apply (index stale, wrong role).
 */
export function applyGripDrag(e: DxfEntity, gi: number, to: Pt): DxfEntity | null {
  const grips = entityGrips(e);
  const g = grips[gi];
  if (!g) return null;
  switch (e.type) {
    case "LINE": {
      if (g.role === "start") return { ...e, start: { x: to.x, y: to.y } };
      if (g.role === "end") return { ...e, end: { x: to.x, y: to.y } };
      // Midpoint grip: move the whole line.
      const d = { x: to.x - g.x, y: to.y - g.y };
      return { ...e, start: { x: e.start.x + d.x, y: e.start.y + d.y }, end: { x: e.end.x + d.x, y: e.end.y + d.y } };
    }
    case "CIRCLE": {
      if (g.role === "move") return { ...e, center: { x: to.x, y: to.y } };
      if (g.role === "radius") {
        const r = Math.hypot(to.x - e.center.x, to.y - e.center.y);
        return r > 1e-12 ? { ...e, radius: r } : null;
      }
      return null;
    }
    case "ARC": {
      if (g.role === "move") return { ...e, center: { x: to.x, y: to.y } };
      if (g.role === "vertex") {
        const a = (Math.atan2(to.y - e.center.y, to.x - e.center.x) * 180) / Math.PI;
        return g.vi === 0 ? { ...e, startAngle: norm360(a) } : { ...e, endAngle: norm360(a) };
      }
      if (g.role === "radius") {
        const r = Math.hypot(to.x - e.center.x, to.y - e.center.y);
        return r > 1e-12 ? { ...e, radius: r } : null;
      }
      return null;
    }
    case "LWPOLYLINE": {
      if (g.role === "vertex" && g.vi != null && g.vi >= 0 && g.vi < e.points.length) {
        const pts = e.points.map((q) => ({ ...q }));
        pts[g.vi] = { x: to.x, y: to.y };
        return { ...e, points: pts, hatch: e.hatch ? { ...e.hatch, loops: [pts, ...e.hatch.loops.slice(1)] } : undefined };
      }
      return null;
    }
    case "TEXT":
    case "POINT":
      return { ...e, position: { x: to.x, y: to.y } };
    case "TABLE":
      return translateTable(e, to.x - e.position.x, to.y - e.position.y);
    case "RAY":
    case "XLINE":
      return { ...e, start: { x: to.x, y: to.y } };
    default:
      return null;
  }
}


export interface GradientRamp {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Radial ramp: centred on the box, radius reaching its far corner. */
  radial?: boolean;
  stops: Array<{ o: number; rgb: number }>;
}
/**
 * Geometry of an AutoCAD gradient hatch in world space: the ramp runs along the gradient angle across the loops' bounding box
 * (centre +/- half the box's extent projected on that direction). LINEAR is exact; CYLINDER / INVCYLINDER mirror the ramp about
 * the centre; SPHERICAL and HEMISPHERICAL are radial, centred on the box and reaching its far corner; CURVED is drawn as the
 * linear ramp, which is what its name means in AutoCAD (a curved two-colour blend, not a radial one). Single-colour gradients
 * with only one stop ramp to white by the tint.
 */
export function gradientRamp(
  g: { name: string; angle: number; single: boolean; tint: number; stops: Array<{ pos: number; rgb: number }> },
  box: BBox,
): GradientRamp | null {
  if (!g.stops.length || !(box.maxX >= box.minX) || !(box.maxY >= box.minY)) return null;
  const w = box.maxX - box.minX, h = box.maxY - box.minY;
  const dx = Math.cos(g.angle), dy = Math.sin(g.angle);
  const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
  const cx = (box.minX + box.maxX) / 2, cy = (box.minY + box.maxY) / 2;
  let stops = g.stops.slice().sort((a, b) => a.pos - b.pos).map((s) => ({ o: s.pos, rgb: s.rgb }));
  if (stops.length === 1) {
    const c = stops[0].rgb, t = Math.min(1, Math.max(0, Number.isFinite(g.tint) ? g.tint : 1));
    const mix = (a: number) => Math.round(a + (255 - a) * (1 - t));
    stops = [{ o: 0, rgb: c }, { o: 1, rgb: (mix((c >> 16) & 255) << 16) | (mix((c >> 8) & 255) << 8) | mix(c & 255) }];
  }
  const nm = g.name.toUpperCase();
  if (nm === "CYLINDER" || nm === "INVCYLINDER") {
    const a = nm === "CYLINDER" ? stops[0].rgb : stops[stops.length - 1].rgb;
    const b = nm === "CYLINDER" ? stops[stops.length - 1].rgb : stops[0].rgb;
    stops = [{ o: 0, rgb: a }, { o: 0.5, rgb: b }, { o: 1, rgb: a }];
  }
  const radial = nm === "SPHERICAL" || nm === "HEMISPHERICAL";
  return { x0: cx - dx * half, y0: cy - dy * half, x1: cx + dx * half, y1: cy + dy * half, ...(radial ? { radial: true } : {}), stops };
}
