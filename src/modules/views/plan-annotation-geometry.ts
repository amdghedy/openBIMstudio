/**
 * Plan annotations as the sheet sees them: the same records, the same geometry.
 *
 * The plan workspace keeps its annotations (dimensions, tags, notes, section
 * callouts) in its own stores. A sheet has to draw them too, and it must draw
 * them the same way, so the geometry lives here and both sides call it: the
 * canvas for its SVG, `buildAnnotationLayer` for the sheet SVG, the single PDF
 * and the batch plot.
 *
 * Pure: no DOM, no store access. Callers pass the records and the elements.
 */
import { dimLineEnds, type DimLike, type Pt } from "./plan-dim-geometry";
import { paperMmToWorldForScale } from "./plan-view-controls";
import { resolveElementRef } from "./element-snap-points";
import type { SceneEntity } from "./scene";
import { DIMENSION_INK } from "./dimension-engine";

/** A plan dimension's stored boundary reference (structural form of the panel's type). */
export interface PlanRefLike {
  kind: string;
  elementId?: string;
  t?: number;
  n?: number;
  side?: "left" | "right" | "start" | "end" | "top" | "bottom";
  index?: number;
  dx?: number;
  dz?: number;
  x?: number;
  z?: number;
}

/**
 * Find the element a stored reference names.
 *
 * A plan piece of a linked model is identified by the model element it was cut
 * from, and it keeps the slot name the plan used before that (`synth-N`) as an
 * alias, so a reference saved by an older build still finds it.
 */
export function findPlanElement(elements: readonly any[], id: unknown): any | null {
  if (id == null) return null;
  const key = String(id);
  for (const e of elements) {
    if (!e) continue;
    if (String(e.id) === key) return e;
    const al = (e as any).aliases;
    if (Array.isArray(al) && al.some((a: unknown) => String(a) === key)) return e;
  }
  return null;
}


/** Annotation text height on paper, in millimetres.
 *
 *  Dimensions, tags, notes and callouts all print at this height; the sheet
 *  scales it by the view scale the same way the canvas does, so one number
 *  decides how large every annotation reads.
 */
export const ANNOTATION_TEXT_MM = 2.5;

/** A plan dimension record as the plan workspace stores it. */
export interface PlanDimRecord extends DimLike {
  ref1?: PlanRefLike;
  ref2?: PlanRefLike;
  /** The two edges an angular dimension measures between. Stored so the angle
   *  follows a wall that rotates instead of freezing at placement. */
  segRef1?: { elementId?: string };
  segRef2?: { elementId?: string };
}

/** Start/end of the authored element a segment reference names, or null. */
function segmentOf(ref: { elementId?: string } | undefined, elements: readonly any[]): [number, number, number, number] | null {
  if (!ref?.elementId) return null;
  const el = elements.find((e) => String(e?.id) === String(ref.elementId));
  const p = el?.params;
  if (!p?.start || !p?.end) return null;
  return [Number(p.start[0]), Number(p.start[1]), Number(p.end[0]), Number(p.end[1])];
}

/**
 * The live interior angle of an angular dimension, in degrees.
 *
 * Null when the dimension names no edges (records saved before this existed) or
 * when an edge it names is gone — the caller marks that case rather than
 * printing the angle it was placed with.
 */
export function planAngularDegrees(d: PlanDimRecord, elements: readonly any[]): number | null {
  const a = segmentOf(d.segRef1, elements);
  const b = segmentOf(d.segRef2, elements);
  if (!a || !b) return null;
  const a1 = Math.atan2(a[3] - a[1], a[2] - a[0]);
  const a2 = Math.atan2(b[3] - b[1], b[2] - b[0]);
  let deg = Math.abs((a1 - a2) * 180 / Math.PI);
  if (deg > 180) deg = 360 - deg;
  return deg;
}

/**
 * Where a grid is now, by id.
 *
 * A dimension to a grid has to follow the grid: it is referenced by id, so
 * moving the grid moves the dimension and renaming it changes nothing. The app
 * injects this lookup once (the grids live in the authoring store, which this
 * module must not import); a grid that is gone resolves to null and the
 * dimension is reported as orphaned like any other lost reference.
 */
export type PlanGridLine = { start: readonly [number, number]; end: readonly [number, number] };
let planGridLookup: ((id: string) => PlanGridLine | null) | null = null;
export function setPlanGridLookup(fn: ((id: string) => PlanGridLine | null) | null): void {
  planGridLookup = fn;
}

/**
 * Resolve a plan boundary reference against the authored elements.
 *
 * Shared with the sheet: the canvas and the sheet must resolve the same
 * reference to the same point, or the dimension on the sheet disagrees with the
 * dimension on the plan it came from.
 */
export function resolvePlanRef(ref: PlanRefLike | undefined, elements: readonly any[]): Pt | null {
  if (!ref) return null;
  if (ref.kind === "static-boundary" && ref.x != null && ref.z != null) {
    return { x: Number(ref.x), z: Number(ref.z) };
  }
  if (ref.kind === "grid-line") {
    if (!ref.elementId || ref.x == null || ref.z == null || !planGridLookup) return null;
    const g = planGridLookup(ref.elementId);
    if (!g) return null;
    // Project the picked point onto the grid as it is now: the dimension keeps
    // measuring to the grid, not to where the grid used to be.
    const [ax, az] = g.start;
    const [bx, bz] = g.end;
    const dx = bx - ax, dz = bz - az;
    const L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((Number(ref.x) - ax) * dx + (Number(ref.z) - az) * dz) / L2));
    return { x: ax + t * dx, z: az + t * dz };
  }
  if (!ref.elementId) return null;
  if (ref.kind === "polygon-vertex" || ref.kind === "hosted") {
    return resolveElementRef(ref as any, elements);
  }
  const el = findPlanElement(elements, ref.elementId);
  if (!el?.params) return null;
  const p = el.params;
  if (ref.kind === "linear-side" || ref.kind === "linear-cap") {
    if (!p.start || !p.end) return null;
    const [ax, az] = p.start, [bx, bz] = p.end;
    const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1;
    const ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
    const half = Math.max(0.01, Number(p.thickness ?? p.width ?? 0.2) / 2);
    if (ref.kind === "linear-side") {
      const t = Math.max(0, Math.min(1, Number(ref.t ?? 0)));
      const side = ref.side === "right" ? -1 : 1;
      return { x: ax + dx * t + nx * half * side, z: az + dz * t + nz * half * side };
    }
    const n = Math.max(-half, Math.min(half, Number(ref.n ?? 0)));
    const t = ref.side === "end" ? 1 : 0;
    return { x: ax + dx * t + nx * n, z: az + dz * t + nz * n };
  }
  if (p.point && ref.dx != null && ref.dz != null) {
    return { x: Number(p.point[0]) + Number(ref.dx), z: Number(p.point[1]) + Number(ref.dz) };
  }
  return null;
}

/** Marker printed in place of a dimension's value when a reference no longer resolves. */
export const ORPHAN_DIM_TEXT = "?";

/** Warning colour for a dimension that lost the element it measured. */
export const ORPHAN_DIM_COLOR = "#b45309";

/**
 * True when the dimension still names an element that is gone.
 *
 * A reference that resolves is fine — move the wall and the dimension follows.
 * A reference that does NOT resolve is the dangerous case: the dimension keeps
 * drawing at the coordinates it was placed with, so it measures a distance to a
 * point where an element used to be. Left alone it prints that stale number as
 * if it were true, on the sheet and in the PDF someone builds from.
 */
export function planDimOrphaned(d: PlanDimRecord, elements: readonly any[]): boolean {
  const r1 = d.ref1 ? resolvePlanRef(d.ref1, elements) : null;
  const r2 = d.ref2 ? resolvePlanRef(d.ref2, elements) : null;
  const s1 = d.segRef1 ? segmentOf(d.segRef1, elements) : null;
  const s2 = d.segRef2 ? segmentOf(d.segRef2, elements) : null;
  return (!!d.ref1 && !r1) || (!!d.ref2 && !r2) || (!!d.segRef1 && !s1) || (!!d.segRef2 && !s2);
}

/** The two points a plan dimension measures between: resolved refs, else its stored points. */
export function planDimPoints(d: PlanDimRecord, elements: readonly any[]): { p1: Pt; p2: Pt } {
  const r1 = resolvePlanRef(d.ref1, elements);
  const r2 = resolvePlanRef(d.ref2, elements);
  return { p1: r1 ?? { x: d.x1, z: d.z1 }, p2: r2 ?? { x: d.x2, z: d.z2 } };
}

/**
 * Live radius of a radial / diameter dimension, in metres.
 *
 * The centre and the edge point come from the elements the picks referenced
 * (planDimPoints), so a round element that moves or is resized takes its radius
 * dimension with it. Null when the two points coincide.
 */
export function planRadialRadius(d: PlanDimRecord, elements: readonly any[]): number | null {
  const { p1, p2 } = planDimPoints(d, elements);
  const r = Math.hypot(p2.x - p1.x, p2.z - p1.z);
  return Number.isFinite(r) && r > 0 ? r : null;
}

/** The dimension line of a plan dimension, at a given view scale (1:viewScale). */
export function planDimLineEnds(
  d: PlanDimRecord, elements: readonly any[], viewScale: number, fallbackOffsetMm = 12,
): { a: Pt; b: Pt } | null {
  const { p1, p2 } = planDimPoints(d, elements);
  return dimLineEnds(d, p1, p2, paperMmToWorldForScale(d.offsetMm ?? fallbackOffsetMm, viewScale));
}


/** Structural shape of a plan tag / note / callout record (the plan panel's own types). */
export interface PlanTagLike { viewId?: string; x: number; z: number; text: string; elementId?: string; leader?: boolean }
export interface PlanNoteLike { viewId?: string; x: number; z: number; text: string }
export interface PlanCalloutLike {
  viewId?: string;
  start: [number, number];
  end: [number, number];
  label: string;
  direction: "left" | "right";
  /** The section view this marker created (Batch 3 Wave 2). Absent on
   *  records saved before the link existed — those keep their stored
   *  direction and cannot be double-clicked open. */
  linkedViewId?: string;
}

/**
 * Which way a section marker's arrow points, resolved at render
 * (Batch 3 Wave 2): the linked section view's lookDir is the single
 * source of truth, so flipping the section in its properties moves
 * the arrow on every plan and sheet. The marker's stored direction
 * is only the legacy fallback for unlinked markers (or a linked
 * view that no longer resolves).
 */
export function resolveSectionMarkerDirection(
  stored: "left" | "right",
  linkedLookDir: "left" | "right" | null | undefined,
): "left" | "right" {
  return linkedLookDir === "left" || linkedLookDir === "right"
    ? linkedLookDir
    : stored;
}

/** Distance from a point to a segment — section-marker hit testing. */
export function distanceToSegment(
  x: number, z: number,
  a: readonly [number, number], b: readonly [number, number],
): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const L2 = dx * dx + dz * dz;
  const t = L2 > 0
    ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2))
    : 0;
  return Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t));
}
export interface PlanDimRecordWithView extends PlanDimRecord {
  viewId?: string; label?: string; value?: number;
  /** Text typed by the user instead of the measured value (canvas parity). */
  textOverride?: string;
  /** Equality display: chain segments show "EQ" while all equal. */
  eq?: boolean;
}

export interface PlanAnnotationSet {
  dims: readonly PlanDimRecordWithView[];
  tags: readonly PlanTagLike[];
  notes: readonly PlanNoteLike[];
  callouts: readonly PlanCalloutLike[];
  /** The element set these records were placed against.
   *
   *  A dimension stores references into the elements it was picked on, and a
   *  linked-IFC plan has no authored elements at all: its picks resolve to the
   *  synthetic walls the plan frame builds from its own cut segments. The set
   *  that resolved a reference at placement has to be the set that resolves it
   *  later, or a saved dimension comes back looking orphaned. The provider
   *  supplies it so the sheet and the PDF read the same elements as the canvas
   *  instead of the authored store, which is empty for those models. */
  elements?: readonly any[];
}

/**
 * Turn the plan's own annotation records into scene entities for one view.
 *
 * Read at render time from the records the plan workspace owns, filtered by the
 * view id, so an edit on the canvas reaches the sheet with no copy step. The
 * geometry comes from the same functions the canvas uses (planDimLineEnds and
 * resolvePlanRef), so a dimension cannot sit differently on its sheet.
 *
 * A record with no viewId was saved before plan annotations were view-scoped.
 * Those legacy records are plan-frame coordinates, so they draw only on
 * plan-kind views (the canvas, and a plan's sheet) — never splashed across
 * a section, elevation, legend or schedule in plan coordinates. A record
 * bound to the view being drawn draws when that view is plan-frame
 * (plan or RCP — the layer mirrors RCP entities to match the mirrored
 * model); bound to a section/elevation/detail/drafting/legend/schedule
 * view it is preserved but not drawn, because its coordinates are plan
 * coordinates and no frame transform exists yet (Batch 2b).
 * `viewKind` is the kind of the view being drawn; omitted only by pure
 * geometry callers/tests, which keep the legacy every-plan behaviour.
 *
 * `visible` is the view's per-category VG answer (Dimensions / Tags /
 * TextNotes / Sections); it defaults to all-visible so pure geometry
 * callers and tests need no VG state.
 */
/** The four annotation kinds the plan workspace records, for VG gating. */
export type PlanAnnotationKind = "dimensions" | "tags" | "notes" | "callouts";

export function planAnnotationEntities(
  set: PlanAnnotationSet, viewId: string, viewScale: number, elements: readonly any[],
  visible: (kind: PlanAnnotationKind) => boolean = () => true,
  viewKind?: string,
  /** Linked section view's lookDir, for marker direction sync. The
   *  caller owns the store lookup; omitted = stored direction. */
  linkedLookDir: (callout: PlanCalloutLike) => "left" | "right" | null = () => null,
): SceneEntity[] {
  const out: SceneEntity[] = [];
  const unboundDraws = viewKind === undefined || viewKind === "plan";
  const boundDraws = viewKind === undefined || viewKind === "plan" || viewKind === "rcp";
  const inView = (r: { viewId?: string }) =>
    r.viewId ? boundDraws && r.viewId === viewId : unboundDraws;

  for (const n of visible("notes") ? set.notes : []) {
    if (!inView(n) || !n.text) continue;
    out.push({ kind: "text", x: n.x, z: n.z, text: n.text, anchor: "start", sizePt: ANNOTATION_TEXT_MM, rotation: 0, color: "#334155" });
  }

  for (const c of visible("callouts") ? set.callouts : []) {
    if (!inView(c)) continue;
    const [sx, sz] = c.start, [ex, ez] = c.end;
    const dx = ex - sx, dz = ez - sz, L = Math.hypot(dx, dz) || 1;
    const direction = resolveSectionMarkerDirection(c.direction, linkedLookDir(c));
    const sign = direction === "left" ? 1 : -1;
    const px = (-dz / L) * sign, pz = (dx / L) * sign;
    const color = "#dc2626";
    out.push({ kind: "line", x1: sx, z1: sz, x2: ex, z2: ez, stroke: { color, widthPt: 0.35, dash: null }, subcategory: "Line" });
    const arrow = paperMmToWorldForScale(2.0, viewScale);
    for (const [cx, cz] of [[sx, sz], [ex, ez]] as [number, number][]) {
      out.push({ kind: "line", x1: cx, z1: cz, x2: cx + px * arrow, z2: cz + pz * arrow, stroke: { color, widthPt: 0.3, dash: null }, subcategory: "Head" });
    }
    const off = paperMmToWorldForScale(3, viewScale);
    // The canvas draws the bare label for a plan's own section marker, so the
    // sheet does too: parity means the same text, not a nicer one.
    out.push({ kind: "text", x: (sx + ex) / 2 + px * off, z: (sz + ez) / 2 + pz * off, text: c.label, anchor: "middle", sizePt: ANNOTATION_TEXT_MM, rotation: 0, color, subcategory: "Head" });
  }

  for (const t of visible("tags") ? set.tags : []) {
    if (!inView(t) || !t.text) continue;
    const color = "#0f766e";
    if (t.leader && t.elementId) {
      const el = findPlanElement(elements, t.elementId);
      const anchor = el ? elementCentre(el) : null;
      if (anchor) {
        out.push({ kind: "line", x1: t.x, z1: t.z, x2: anchor.x, z2: anchor.z, stroke: { color, widthPt: 0.25, dash: null }, subcategory: "Leader" });
      }
    }
    out.push({ kind: "text", x: t.x, z: t.z, text: t.text, anchor: "start", sizePt: ANNOTATION_TEXT_MM, rotation: 0, color, subcategory: "Bubble" });
  }

  // EQ display (canvas parity): a chain with eq on shows "EQ" on every
  // segment while all segment lengths match within 1 mm, and the real
  // numbers again the moment they diverge. Lengths are dimension-line
  // lengths, the same measure the canvas's dimShowsEq uses.
  const eqChains = new Set<string>();
  {
    const byChain = new Map<string, PlanDimRecordWithView[]>();
    for (const d of set.dims) {
      if (!d.eq || !d.chainId) continue;
      const arr = byChain.get(d.chainId) ?? [];
      arr.push(d);
      byChain.set(d.chainId, arr);
    }
    for (const [chainId, segs] of byChain) {
      if (segs.length < 2) continue;
      const lens = segs.map((d) => {
        const e = planDimLineEnds(d, elements, viewScale);
        return e ? Math.hypot(e.b.x - e.a.x, e.b.z - e.a.z) : 0;
      });
      if (lens.every((l) => Math.abs(l - lens[0]) < 0.001)) eqChains.add(chainId);
    }
  }

  for (const d of visible("dimensions") ? set.dims : []) {
    if (!inView(d)) continue;
    // A dimension that lost the element it measured is marked, never printed as
    // a clean number: the sheet and the PDF built from it would otherwise state
    // a distance to a point where an element used to be.
    const orphaned = planDimOrphaned(d, elements);
    // Printed ink, not the style highlight: DIMENSION_INK is what a sheet prints.
    const color = orphaned ? ORPHAN_DIM_COLOR : DIMENSION_INK;
    const dash = orphaned ? [2, 1] : null;
    const ends = planDimLineEnds(d, elements, viewScale);
    const { p1, p2 } = planDimPoints(d, elements);
    if (ends) {
      out.push({ kind: "line", x1: ends.a.x, z1: ends.a.z, x2: ends.b.x, z2: ends.b.z, stroke: { color, widthPt: 0.18, dash }, subcategory: "Line" });
      // Extension lines from the measured points to the dimension line.
      out.push({ kind: "line", x1: p1.x, z1: p1.z, x2: ends.a.x, z2: ends.a.z, stroke: { color, widthPt: 0.13, dash }, subcategory: "Line" });
      out.push({ kind: "line", x1: p2.x, z1: p2.z, x2: ends.b.x, z2: ends.b.z, stroke: { color, widthPt: 0.13, dash }, subcategory: "Line" });
      // Diagonal tick termini, same geometry the canvas draws (2.5 mm
      // paper tick across each end of the dimension line) — a sheet
      // dimension without termini reads as a plain line, not a dimension.
      {
        const dx = ends.b.x - ends.a.x, dz = ends.b.z - ends.a.z;
        const L = Math.hypot(dx, dz);
        if (L > 1e-6) {
          const ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
          const tick = paperMmToWorldForScale(2.5, viewScale);
          for (const c of [ends.a, ends.b]) {
            out.push({
              kind: "line",
              x1: c.x - ux * tick * 0.3 - nx * tick, z1: c.z - uz * tick * 0.3 - nz * tick,
              x2: c.x + ux * tick * 0.3 + nx * tick, z2: c.z + uz * tick * 0.3 + nz * tick,
              stroke: { color, widthPt: 0.22, dash },
              subcategory: "Line",
            });
          }
        }
      }
      const mx = (ends.a.x + ends.b.x) / 2, mz = (ends.a.z + ends.b.z) / 2;
      const len = Math.hypot(p2.x - p1.x, p2.z - p1.z);
      // dimLineEnds only returns ends for aligned / linear, so this branch
      // never sees radial / diameter / arc / angular — those recompute in
      // the else branch below. Text precedence matches the canvas:
      // orphan mark, then the user's textOverride, then EQ, then label.
      const text = orphaned ? ORPHAN_DIM_TEXT
        : d.textOverride ?? (d.chainId && eqChains.has(d.chainId) ? "EQ" : (d.label || formatMetres(len)));
      out.push({ kind: "text", x: mx, z: mz, text, anchor: "middle", sizePt: ANNOTATION_TEXT_MM, rotation: 0, color, subcategory: "Text" });
    } else {
      // Radial / angular / spot dimensions: the canvas draws the line between
      // the two points and labels it; the sheet draws the same pair.
      out.push({ kind: "line", x1: p1.x, z1: p1.z, x2: p2.x, z2: p2.z, stroke: { color, widthPt: 0.18, dash }, subcategory: "Line" });
      const len = Math.hypot(p2.x - p1.x, p2.z - p1.z);
      const liveAng = d.style === "angular" ? planAngularDegrees(d, elements) : null;
      // Radial / diameter / arc recompute from the resolved points, never
      // the frozen label: records saved before the glyph fix carry
      // "? 2000" / "? 1500" there, and the sheet / PDF must not print that.
      // Ø (U+00D8) is WinAnsi-safe; ⌒ (U+2312) is not in the bundled PDF
      // font, so arc length takes the ASCII "ARC " prefix. A degenerate
      // (coincident) pair falls back to the stored value — radius for
      // radial, diameter for diameter, chord length for arc, as placement
      // stored it. Slope / spot kinds keep their stored label below.
      const stored = typeof d.value === "number" && Number.isFinite(d.value) && d.value > 0 ? d.value : null;
      const text = orphaned
        ? ORPHAN_DIM_TEXT
        : liveAng != null ? `${liveAng.toFixed(1)}°`
        : d.style === "radial" ? (len > 0 || stored != null ? `R ${formatMetres(len > 0 ? len : stored!)}` : ORPHAN_DIM_TEXT)
        : d.style === "diameter" ? (len > 0 || stored != null ? `Ø ${formatMetres(len > 0 ? len * 2 : stored!)}` : ORPHAN_DIM_TEXT)
        : d.style === "arc" ? (len > 0 || stored != null ? `ARC ${formatMetres(len > 0 ? len : stored!)}` : ORPHAN_DIM_TEXT)
        : (d.label || formatMetres(len));
      out.push({ kind: "text", x: (p1.x + p2.x) / 2, z: (p1.z + p2.z) / 2, text, anchor: "middle", sizePt: ANNOTATION_TEXT_MM, rotation: 0, color, subcategory: "Text" });
    }
  }
  return out;
}

/** Centre of an authored element, for a tag leader. */
function elementCentre(el: any): Pt | null {
  const c = el?.bbox?.center ?? el?.center;
  if (Array.isArray(c) && c.length >= 2) return { x: Number(c[0]), z: Number(c[2] ?? c[1]) };
  const p = el?.params?.point ?? el?.params?.start;
  if (Array.isArray(p) && p.length >= 2) return { x: Number(p[0]), z: Number(p[1]) };
  return null;
}

/** Label for a measured length, matching the plan canvas's default (mm, 0 dp, no unit). */
function formatMetres(metres: number): string {
  return (metres * 1000).toFixed(0);
}
