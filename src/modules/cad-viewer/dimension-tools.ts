/**
 * Persistent 2D CAD dimension geometry.
 *
 * Dimensions are committed as ordinary DXF geometry and TEXT entities so they remain
 * visible, selectable, undoable, and exportable in DXF/DWG workflows that do
 * not preserve application-specific annotation objects.
 */
import type { DxfEntity } from "../drawings/dxf-types";

export interface DimensionPoint { x: number; y: number }
export type LinearDimensionMode = "aligned" | "linear";

const lineTagged = (
  layer: string,
  a: DimensionPoint,
  b: DimensionPoint,
  dimId: string | undefined,
  role: "ext" | "dimline" | "arrow",
): DxfEntity => ({
  type: "LINE", layer, start: { x: a.x, y: a.y }, end: { x: b.x, y: b.y },
  ...(dimId ? { meta: { dimId, role } } : {}),
});

export function buildLinearDimension(args: {
  first: DimensionPoint;
  second: DimensionPoint;
  placement: DimensionPoint;
  mode: LinearDimensionMode;
  /** Linear only: "x" draws a horizontal dimension line measuring dx, "y" a vertical one measuring dy. */
  axis?: "x" | "y";
  layer: string;
  text: string;
  textHeight: number;
  arrowSize?: number;
  /** Arrowhead form (DIMBLK family); default tick, the look every existing dimension has. */
  arrowType?: ArrowType;
  /** DIMBLK2 — the second end's form when DIMSAH is on (unset = arrowType). */
  arrowType2?: ArrowType;
  /** DIMEXO — gap between the measured point and the start of its extension line. */
  extOffset?: number;
  /** DIMEXE — how far an extension line runs past the dimension line. */
  extExtend?: number;
  /** DIMGAP — gap between the dimension line and its text. */
  textGap?: number;
  /** Group id — when set, every emitted entity carries meta {dimId, role}. */
  dimId?: string;
}): DxfEntity[] {
  const { first: p1, second: p2, placement, mode, layer, text, textHeight, dimId } = args;
  const dx = p2.x - p1.x, dy = p2.y - p1.y;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length < 1e-9) return [];

  let q1: DimensionPoint, q2: DimensionPoint;
  if (mode === "linear") {
    // The direction comes from the pick that placed the dimension line when
    // the record carries one (DIMLINEAR); older records keep the
    // larger-delta rule they were drawn with.
    const horizontal = args.axis ? args.axis === "x" : Math.abs(dx) >= Math.abs(dy);
    if (horizontal) {
      q1 = { x: p1.x, y: placement.y };
      q2 = { x: p2.x, y: placement.y };
    } else {
      q1 = { x: placement.x, y: p1.y };
      q2 = { x: placement.x, y: p2.y };
    }
  } else {
    const ux = dx / length, uy = dy / length;
    const nx = -uy, ny = ux;
    const offset = (placement.x - p1.x) * nx + (placement.y - p1.y) * ny;
    q1 = { x: p1.x + nx * offset, y: p1.y + ny * offset };
    q2 = { x: p2.x + nx * offset, y: p2.y + ny * offset };
  }

  const ddx = q2.x - q1.x, ddy = q2.y - q1.y;
  const dimLength = Math.hypot(ddx, ddy);
  if (dimLength < 1e-9) return [];
  const ux = ddx / dimLength, uy = ddy / dimLength;
  const nx = -uy, ny = ux;
  const offset = (placement.x - p1.x) * nx + (placement.y - p1.y) * ny;
  const sign = offset >= 0 ? 1 : -1;
  const arrow = Math.max(args.arrowSize ?? textHeight * 2.5, textHeight);
  const arrowType = resolveArrowType(args.arrowType);
  // DIMEXE: the extension past the dimension line. Unset keeps the historical
  // derivation so no existing dimension changes shape.
  const ext = Math.max(0, args.extExtend ?? Math.max(textHeight * 0.6, arrow * 0.18));
  const extOffset = Math.max(0, args.extOffset ?? 0);
  const out: DxfEntity[] = [];

  // DIMEXO: start each extension line `extOffset` away from the measured point
  // instead of on it (AutoCAD's clearance from the object).
  const startOf = (p: DimensionPoint, end: DimensionPoint): DimensionPoint => {
    if (extOffset <= 0) return p;
    const ex = end.x - p.x, ey = end.y - p.y;
    const len = Math.hypot(ex, ey);
    if (len <= extOffset) return p;
    return { x: p.x + (ex / len) * extOffset, y: p.y + (ey / len) * extOffset };
  };

  const e1 = { x: q1.x + nx * sign * ext, y: q1.y + ny * sign * ext };
  const e2 = { x: q2.x + nx * sign * ext, y: q2.y + ny * sign * ext };
  const s1 = startOf(p1, e1), s2 = startOf(p2, e2);
  if (Math.hypot(e1.x - s1.x, e1.y - s1.y) > 1e-9) out.push(lineTagged(layer, s1, e1, dimId, "ext"));
  if (Math.hypot(e2.x - s2.x, e2.y - s2.y) > 1e-9) out.push(lineTagged(layer, s2, e2, dimId, "ext"));
  out.push(lineTagged(layer, q1, q2, dimId, "dimline"));

  // Arrowheads at the measured ends, in the style's form (tick by default).
  // DIMBLK1 is the first end (q1) and DIMBLK2 the second (q2).
  const endForms = [arrowType, resolveArrowType(args.arrowType2 ?? args.arrowType)] as const;
  for (const [i, [tip, direction]] of ([[q1, 1], [q2, -1]] as Array<[DimensionPoint, number]>).entries()) {
    out.push(...arrowAt(layer, tip, ux, uy, arrow, dimId, direction, endForms[i]));
  }

  // DIMGAP: the text sits this far off the dimension line (unset = historical).
  const gap = Math.max(0, args.textGap ?? textHeight * 0.8);
  const mid = { x: (q1.x + q2.x) / 2 + nx * sign * gap, y: (q1.y + q2.y) / 2 + ny * sign * gap };
  let rotation = Math.atan2(uy, ux) * 180 / Math.PI;
  if (rotation > 90) rotation -= 180;
  if (rotation < -90) rotation += 180;
  out.push({
    type: "TEXT", layer, position: mid, height: textHeight, value: text,
    rotation, align: "center", valign: "middle",
    ...(dimId ? { meta: { dimId, role: "text" as const } } : {}),
  });
  return out;
}

/* ── Radial / diameter / angular / arc-length / center-mark dimensions ──
 * These builders mirror buildLinearDimension's entity contract: ordinary
 * DXF geometry and TEXT entities tagged with meta {dimId, role} so the dimension
 * stays selectable, undoable, exportable and rebuildable from its record. */

/** The supported DIMBLK arrowhead forms. Tick retains the legacy drawing. */
export const ARROW_TYPES = ["tick", "arrow", "dot", "open", "closed-blank", "none"] as const;
export type ArrowType = typeof ARROW_TYPES[number];

/** Resolves an arrow form, defaulting to the legacy tick. */
export function resolveArrowType(t?: ArrowType): ArrowType {
  return t && ARROW_TYPES.includes(t) ? t : "tick";
}

/** Retain fills through the existing DXF solid hatch path. */
function filledArrow(layer: string, points: DimensionPoint[], dimId?: string): DxfEntity {
  return {
    type: "LWPOLYLINE", layer, points, closed: true,
    hatch: { solid: true, pattern: "SOLID", loops: [points] },
    ...(dimId ? { meta: { dimId, role: "arrow" as const } } : {}),
  };
}

/** `dir` points from the tip toward the arrow base along the dimension line. */
function arrowAt(
  layer: string,
  tip: DimensionPoint,
  ux: number,
  uy: number,
  arrow: number,
  dimId: string | undefined,
  dir: number,
  requestedType?: ArrowType,
): DxfEntity[] {
  const type = resolveArrowType(requestedType);
  if (type === "none" || !(arrow > 0)) return [];
  if (type === "dot") {
    const radius = arrow * 0.15;
    // Solid HATCH uses polyline loops. A 32-sided loop reads as a circle
    // at dimension scale without needing a new entity or file field.
    const circle = Array.from({ length: 32 }, (_, i) => {
      const theta = i * 2 * Math.PI / 32;
      return { x: tip.x + radius * Math.cos(theta), y: tip.y + radius * Math.sin(theta) };
    });
    return [filledArrow(layer, circle, dimId)];
  }
  const nx = -uy, ny = ux;
  const bx = tip.x + ux * arrow * dir;
  const by = tip.y + uy * arrow * dir;
  const half = arrow * (type === "tick" ? 0.32 : 0.17);
  const b1 = { x: bx + nx * half, y: by + ny * half };
  const b2 = { x: bx - nx * half, y: by - ny * half };
  if (type === "arrow") return [filledArrow(layer, [tip, b1, b2], dimId)];
  const strokes = [lineTagged(layer, tip, b1, dimId, "arrow"), lineTagged(layer, tip, b2, dimId, "arrow")];
  if (type === "closed-blank") strokes.push(lineTagged(layer, b1, b2, dimId, "arrow"));
  return strokes;
}

/**
 * DIMORDINATE — datum dimension: the feature point's X or Y coordinate,
 * measured from the drawing origin (AutoCAD's UCS origin). The leader end
 * the user picked fixes the datum: a mostly-horizontal leader measures X,
 * a mostly-vertical one Y. X datum: horizontal dim line at the leader end
 * (feature → past the leader end), vertical extension from the feature.
 * Y datum: mirrored. Tick at the dim line's feature end, text past the
 * leader end (vertical for Y datums).
 */
export function buildOrdinateDimension(args: {
  feature: DimensionPoint;
  leaderEnd: DimensionPoint;
  axis: "x" | "y";
  layer: string;
  text: string;
  textHeight: number;
  arrowSize?: number;
  /** Arrowhead form; default tick. */
  arrowType?: ArrowType;
  dimId?: string;
}): DxfEntity[] {
  const { feature, leaderEnd, axis, layer, text, textHeight, dimId } = args;
  const arrow = Math.max(args.arrowSize ?? textHeight * 2.5, textHeight);
  const gap = textHeight * 0.25;
  const over = textHeight * 0.75;
  const isX = axis === "x";
  const s = isX
    ? Math.sign(leaderEnd.y - feature.y || 1)
    : Math.sign(leaderEnd.x - feature.x || 1);
  const t = isX
    ? Math.sign(leaderEnd.x - feature.x || 1)
    : Math.sign(leaderEnd.y - feature.y || 1);
  const dimStart: DimensionPoint = isX
    ? { x: feature.x, y: leaderEnd.y }
    : { x: leaderEnd.x, y: feature.y };
  const dimEnd: DimensionPoint = isX
    ? { x: leaderEnd.x + t * over, y: leaderEnd.y }
    : { x: leaderEnd.x, y: leaderEnd.y + t * over };
  const extStart: DimensionPoint = isX
    ? { x: feature.x, y: feature.y + s * gap }
    : { x: feature.x + s * gap, y: feature.y };
  const extEnd: DimensionPoint = isX
    ? { x: feature.x, y: leaderEnd.y + s * over }
    : { x: leaderEnd.x + s * over, y: feature.y };
  const out: DxfEntity[] = [lineTagged(layer, dimStart, dimEnd, dimId, "dimline")];
  out.push(lineTagged(layer, extStart, extEnd, dimId, "ext"));
  out.push(...arrowAt(layer, dimStart, isX ? t : 0, isX ? 0 : t, arrow, dimId, 1, args.arrowType));
  const textPos: DimensionPoint = isX
    ? { x: dimEnd.x + t * textHeight * 0.25, y: leaderEnd.y }
    : { x: leaderEnd.x, y: dimEnd.y + t * textHeight * 0.25 };
  out.push({
    type: "TEXT", layer, position: textPos, height: textHeight, value: text,
    rotation: isX ? 0 : 90, align: "left", valign: "middle",
    ...(dimId ? { meta: { dimId, role: "text" as const } } : {}),
  });
  return out;
}

/** DIMRADIUS — dimension line from the centre to the picked edge, tick at the edge. */
export function buildRadialDimension(args: {
  center: DimensionPoint;
  edge: DimensionPoint;
  layer: string;
  text: string;
  textHeight: number;
  arrowSize?: number;
  /** Arrowhead form; default tick. */
  arrowType?: ArrowType;
  dimId?: string;
}): DxfEntity[] {
  const { center, edge, layer, text, textHeight, dimId } = args;
  const r = Math.hypot(edge.x - center.x, edge.y - center.y);
  if (!Number.isFinite(r) || r < 1e-9) return [];
  const ux = (edge.x - center.x) / r, uy = (edge.y - center.y) / r;
  const nx = -uy, ny = ux;
  const arrow = Math.max(args.arrowSize ?? textHeight * 2.5, textHeight);
  const out: DxfEntity[] = [lineTagged(layer, center, edge, dimId, "dimline")];
  out.push(...arrowAt(layer, edge, ux, uy, arrow, dimId, -1, args.arrowType));
  const mid = { x: (center.x + edge.x) / 2 + nx * textHeight * 0.8, y: (center.y + edge.y) / 2 + ny * textHeight * 0.8 };
  let rotation = Math.atan2(uy, ux) * 180 / Math.PI;
  if (rotation > 90) rotation -= 180;
  if (rotation < -90) rotation += 180;
  out.push({
    type: "TEXT", layer, position: mid, height: textHeight, value: text,
    rotation, align: "center", valign: "middle",
    ...(dimId ? { meta: { dimId, role: "text" as const } } : {}),
  });
  return out;
}

/** DIMDIAMETER — dimension line through the centre between two opposite edges. */
export function buildDiameterDimension(args: {
  center: DimensionPoint;
  edge: DimensionPoint;
  layer: string;
  text: string;
  textHeight: number;
  arrowSize?: number;
  /** Arrowhead form; default tick. */
  arrowType?: ArrowType;
  /** DIMBLK2 — the far end's form when DIMSAH is on (unset = arrowType). */
  arrowType2?: ArrowType;
  dimId?: string;
}): DxfEntity[] {
  const { center, edge, layer, text, textHeight, dimId } = args;
  const r = Math.hypot(edge.x - center.x, edge.y - center.y);
  if (!Number.isFinite(r) || r < 1e-9) return [];
  const ux = (edge.x - center.x) / r, uy = (edge.y - center.y) / r;
  const nx = -uy, ny = ux;
  const far = { x: center.x - ux * r, y: center.y - uy * r };
  const arrow = Math.max(args.arrowSize ?? textHeight * 2.5, textHeight);
  const out: DxfEntity[] = [lineTagged(layer, edge, far, dimId, "dimline")];
  out.push(...arrowAt(layer, edge, ux, uy, arrow, dimId, -1, args.arrowType));
  out.push(...arrowAt(layer, far, ux, uy, arrow, dimId, 1, resolveArrowType(args.arrowType2 ?? args.arrowType)));
  const mid = { x: center.x + nx * textHeight * 0.8, y: center.y + ny * textHeight * 0.8 };
  let rotation = Math.atan2(ux, uy) * 180 / Math.PI;
  if (rotation > 90) rotation -= 180;
  if (rotation < -90) rotation += 180;
  out.push({
    type: "TEXT", layer, position: mid, height: textHeight, value: text,
    rotation, align: "center", valign: "middle",
    ...(dimId ? { meta: { dimId, role: "text" as const } } : {}),
  });
  return out;
}

/**
 * DIMANGULAR — the dimension arc between two rays from a common vertex,
 * drawn as short LINE chords (DXF-faithful: dimensions stay LINE + TEXT).
 * The sweep runs counter-clockwise from ray `a` to ray `b` (0–360°).
 */
export function buildAngularDimension(args: {
  vertex: DimensionPoint;
  a: DimensionPoint;
  b: DimensionPoint;
  layer: string;
  text: string;
  textHeight: number;
  arrowSize?: number;
  /** Arrowhead form; default tick. */
  arrowType?: ArrowType;
  /** DIMBLK2 — the far end's form when DIMSAH is on (unset = arrowType). */
  arrowType2?: ArrowType;
  dimId?: string;
  segments?: number;
}): DxfEntity[] {
  const { vertex, a, b, layer, text, textHeight, dimId } = args;
  const rA = Math.hypot(a.x - vertex.x, a.y - vertex.y);
  const rB = Math.hypot(b.x - vertex.x, b.y - vertex.y);
  if (rA < 1e-9 || rB < 1e-9) return [];
  const r = Math.min(rA, rB);
  const startAng = Math.atan2(a.y - vertex.y, a.x - vertex.x);
  const endAng = Math.atan2(b.y - vertex.y, b.x - vertex.x);
  let sweep = endAng - startAng;
  while (sweep <= 0) sweep += Math.PI * 2;
  if (sweep >= Math.PI * 2 - 1e-9) return [];
  const arrow = Math.max(args.arrowSize ?? textHeight * 2.5, textHeight);
  const steps = Math.max(6, Math.min(48, args.segments ?? 24));
  const out: DxfEntity[] = [];
  let prev = { x: vertex.x + r * Math.cos(startAng), y: vertex.y + r * Math.sin(startAng) };
  for (let i = 1; i <= steps; i++) {
    const ang = startAng + (sweep * i) / steps;
    const next = { x: vertex.x + r * Math.cos(ang), y: vertex.y + r * Math.sin(ang) };
    out.push(lineTagged(layer, prev, next, dimId, "dimline"));
    prev = next;
  }
  // Ticks at both arc ends, oriented along the local arc tangent.
  // DIMBLK1 at the sweep's start, DIMBLK2 at its end when DIMSAH is on.
  const endForms = [resolveArrowType(args.arrowType), resolveArrowType(args.arrowType2 ?? args.arrowType)] as const;
  for (const [i, [ang, dir]] of ([[startAng, 1], [startAng + sweep, -1]] as Array<[number, number]>).entries()) {
    const tip = { x: vertex.x + r * Math.cos(ang), y: vertex.y + r * Math.sin(ang) };
    const tx = -Math.sin(ang), ty = Math.cos(ang);
    out.push(...arrowAt(layer, tip, tx, ty, arrow, dimId, dir, endForms[i]));
  }
  const midAng = startAng + sweep / 2;
  const mid = {
    x: vertex.x + (r + textHeight * 0.8) * Math.cos(midAng),
    y: vertex.y + (r + textHeight * 0.8) * Math.sin(midAng),
  };
  let rotation = (midAng * 180) / Math.PI + 90;
  if (rotation > 90) rotation -= 180;
  if (rotation < -90) rotation += 180;
  out.push({
    type: "TEXT", layer, position: mid, height: textHeight, value: text,
    rotation, align: "center", valign: "middle",
    ...(dimId ? { meta: { dimId, role: "text" as const } } : {}),
  });
  return out;
}

/** DIMARC — arc-length dimension along the picked arc (LINE chords + ticks). */
export function buildArcLengthDimension(args: {
  center: DimensionPoint;
  start: DimensionPoint;
  end: DimensionPoint;
  layer: string;
  text: string;
  textHeight: number;
  arrowSize?: number;
  /** Arrowhead form; default tick. */
  arrowType?: ArrowType;
  /** DIMBLK2 — the far end's form when DIMSAH is on (unset = arrowType). */
  arrowType2?: ArrowType;
  dimId?: string;
  segments?: number;
}): DxfEntity[] {
  const { center, start, end, layer, text, textHeight, dimId } = args;
  const r = Math.hypot(start.x - center.x, start.y - center.y);
  if (!Number.isFinite(r) || r < 1e-9) return [];
  const startAng = Math.atan2(start.y - center.y, start.x - center.x);
  const endAng = Math.atan2(end.y - center.y, end.x - center.x);
  let sweep = endAng - startAng;
  while (sweep <= 0) sweep += Math.PI * 2;
  if (sweep >= Math.PI * 2 - 1e-9) return [];
  const arrow = Math.max(args.arrowSize ?? textHeight * 2.5, textHeight);
  const steps = Math.max(6, Math.min(48, args.segments ?? 24));
  const out: DxfEntity[] = [];
  let prev = { x: center.x + r * Math.cos(startAng), y: center.y + r * Math.sin(startAng) };
  for (let i = 1; i <= steps; i++) {
    const ang = startAng + (sweep * i) / steps;
    const next = { x: center.x + r * Math.cos(ang), y: center.y + r * Math.sin(ang) };
    out.push(lineTagged(layer, prev, next, dimId, "dimline"));
    prev = next;
  }
  // DIMBLK1 at the sweep's start, DIMBLK2 at its end when DIMSAH is on.
  const endForms = [resolveArrowType(args.arrowType), resolveArrowType(args.arrowType2 ?? args.arrowType)] as const;
  for (const [i, [ang, dir]] of ([[startAng, 1], [startAng + sweep, -1]] as Array<[number, number]>).entries()) {
    const tip = { x: center.x + r * Math.cos(ang), y: center.y + r * Math.sin(ang) };
    const tx = -Math.sin(ang), ty = Math.cos(ang);
    out.push(...arrowAt(layer, tip, tx, ty, arrow, dimId, dir, endForms[i]));
  }
  const midAng = startAng + sweep / 2;
  const mid = {
    x: center.x + (r + textHeight * 0.8) * Math.cos(midAng),
    y: center.y + (r + textHeight * 0.8) * Math.sin(midAng),
  };
  let rotation = (midAng * 180) / Math.PI + 90;
  if (rotation > 90) rotation -= 180;
  if (rotation < -90) rotation += 180;
  out.push({
    type: "TEXT", layer, position: mid, height: textHeight, value: text,
    rotation, align: "center", valign: "middle",
    ...(dimId ? { meta: { dimId, role: "text" as const } } : {}),
  });
  return out;
}

/** DIMCENTER — centre mark: a crosshair of two LINE strokes on the circle/arc centre. */
export function buildCenterMark(args: {
  center: DimensionPoint;
  layer: string;
  size: number;
  dimId?: string;
}): DxfEntity[] {
  const { center, layer, dimId } = args;
  const s = Math.max(1e-9, args.size);
  return [
    lineTagged(layer, { x: center.x - s, y: center.y }, { x: center.x + s, y: center.y }, dimId, "dimline"),
    lineTagged(layer, { x: center.x, y: center.y - s }, { x: center.x, y: center.y + s }, dimId, "dimline"),
  ];
}
