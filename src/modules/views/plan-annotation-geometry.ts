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
import {
  getDimensionType, formatDimensionTypeValue, formatDimensionAngle,
  dimensionDisplayText, angularArcSpan, arcLengthMetres,
  chainSegmentPairs, chainSegmentsEqual, ordinateLabel,
  type DimensionType, type DimensionUnit,
} from "./dimension-types";
import {
  planSlopeLabel, planSpotLabel,
  type PlanSpotBinding, type SpotLevelLike, type SpotSurveyLookup,
} from "./spot-annotations";
import {
  resolveNoteStyle, wrapNoteText, alignAnchor, type TextAlign, type LeaderArrow,
} from "./text-types";
import {
  getTagType, tagTypeLabel, legacyPlanTagLabel, resolveTagStyle,
  tagEntities, ORPHAN_TAG_TEXT, ORPHAN_TAG_COLOR, type TagStyle,
} from "./tag-types";
import { elementAnchor, type TagMode } from "./plan-tags";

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
export interface PlanChainReference {
  x: number;
  z: number;
  ref?: PlanRefLike;
}

export interface PlanDimRecord extends DimLike {
  ref1?: PlanRefLike;
  ref2?: PlanRefLike;
  /** Dimension type id (Batch 5 Wave 1). Absent on pre-type records,
   *  which draw in the default seed type until migrated on load. */
  typeId?: string;
  /** Moved text: world-metre offset from the default label position. */
  textOffset?: { dx: number; dz: number };
  /** Locked: references cannot be moved, removed or deleted. */
  locked?: boolean;
  /** Chain (style "chain"): every reference of the one record. */
  refs?: PlanChainReference[];
  chainKind?: "continuous" | "baseline";
  segmentOverrides?: Array<string | null>;
  /** Ordinate (style "ordinate"): axis measured origin→target. */
  ordinateAxis?: "x" | "z";
  /** Angular vertex / arc centre, when known. */
  vx?: number;
  vz?: number;
  /** Angular: stored segment endpoints [x1,z1,x2,z2] per edge, so the
   *  arc spans the measured directions even without live segRefs. */
  seg1?: [number, number, number, number];
  seg2?: [number, number, number, number];
  /** Arc: true when the measured arc is the reflex one. */
  arcMajor?: boolean;
  /** The two edges an angular dimension measures between. Stored so the angle
   *  follows a wall that rotates instead of freezing at placement. */
  segRef1?: { elementId?: string };
  segRef2?: { elementId?: string };
  /** Spot binding (Batch 5 Wave 2): element/level the spot follows. */
  spotElementId?: string;
  spotLevelId?: string;
  spotLevelOffset?: number;
  /** Slope binding: element whose live slope the record reports. */
  slopeElementId?: string;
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
  const chainOrphan = (d.refs ?? []).some(
    (r) => r.ref && !resolvePlanRef(r.ref, elements),
  );
  // Spot/slope bindings (Batch 5 Wave 2): a spot whose element is
  // gone orphans like any lost reference. (A lost LEVEL orphans in
  // the spot label resolver, which owns the level list.)
  const spotEl = (d as PlanSpotBinding).spotElementId;
  const slopeEl = (d as PlanSpotBinding).slopeElementId;
  const spotOrphan = (!!spotEl && !findPlanElement(elements, spotEl))
    || (!!slopeEl && !findPlanElement(elements, slopeEl));
  return (!!d.ref1 && !r1) || (!!d.ref2 && !r2) || (!!d.segRef1 && !s1) || (!!d.segRef2 && !s2) || chainOrphan || spotOrphan;
}

/** The type a plan dimension names (default seed for pre-type records). */
export function planDimType(d: PlanDimRecord): DimensionType {
  return getDimensionType(d.typeId);
}

/** Live points of a chain record's references, in record order. */
export function planChainPoints(
  d: PlanDimRecord, elements: readonly any[],
): Pt[] {
  return (d.refs ?? []).map((r) => resolvePlanRef(r.ref, elements) ?? { x: r.x, z: r.z });
}

/**
 * Angular span of a plan angular dimension: directions from the live
 * segment references when they resolve, else the stored segment
 * endpoints, else the stored points about the vertex. Null when no
 * direction can be known (the caller marks it, never freezes a label
 * over a quarter arc).
 */
export function planAngularSpan(
  d: PlanDimRecord, elements: readonly any[],
): { deg: number; a0: number; a1: number; mid: number; vx: number; vz: number } | null {
  const vx = d.vx ?? d.x1, vz = d.vz ?? d.z1;
  const dirOf = (
    segRef: { elementId?: string } | undefined,
    stored: [number, number, number, number] | undefined,
  ): Pt | null => {
    const live = segmentOf(segRef, elements);
    const seg = live ?? stored;
    if (!seg) return null;
    const dx = seg[2] - seg[0], dz = seg[3] - seg[1];
    if (Math.hypot(dx, dz) < 1e-9) return null;
    // Ray from the vertex along the edge direction, oriented toward
    // the edge's midpoint so the arc sits between the edges as drawn.
    const mx = (seg[0] + seg[2]) / 2 - vx, mz = (seg[1] + seg[3]) / 2 - vz;
    const sign = dx * mx + dz * mz < 0 ? -1 : 1;
    return { x: vx + dx * sign, z: vz + dz * sign };
  };
  const p1 = dirOf(d.segRef1, d.seg1) ?? { x: d.x1, z: d.z1 };
  const p2 = dirOf(d.segRef2, d.seg2) ?? { x: d.x2, z: d.z2 };
  if (Math.hypot(p1.x - vx, p1.z - vz) < 1e-9) return null;
  if (Math.hypot(p2.x - vx, p2.z - vz) < 1e-9) return null;
  return { ...angularArcSpan({ x: vx, z: vz }, p1, p2), vx, vz };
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
export interface PlanTagLike {
  /** Stable record id (Batch 5 Wave 4), stamped on load/placement
   *  by the plan panel; per-view hiding keys on it. */
  id?: string;
  viewId?: string; x: number; z: number; text: string;
  elementId?: string; leader?: boolean;
  /** Legacy label mode (pre-type records resolve through it). */
  mode?: string;
  /** Tag type id (Batch 5 Wave 3): label/shape/size/orientation. */
  typeId?: string;
  /** Per-tag orientation override (else the type's). */
  orientation?: "horizontal" | "vertical";
}
export interface PlanNoteLike {
  id?: string;
  viewId?: string; x: number; z: number; text: string;
  /** Text type + per-note overrides (Batch 5 Wave 2). */
  typeId?: string;
  align?: TextAlign;
  /** Wrap width, paper mm. Absent = unwrapped. */
  widthMm?: number;
  /** Leader target (world x, z); present = leader drawn. */
  leaderTarget?: [number, number];
  leaderArrow?: LeaderArrow;
}
export interface PlanCalloutLike {
  id?: string;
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
/**
 * Stable identity of a section marker for per-view hiding
 * (Batch 5 Wave 4): a linked marker keys on its section view (one
 * key covers the canonical and plan-workspace records of the same
 * cut); an unlinked record keys on its id, else on its content
 * (moving a legacy marker unhides it — no identity to hold).
 */
export function sectionMarkerKey(marker: {
  id?: string;
  linkedViewId?: string;
  label?: string;
  start: [number, number];
  end: [number, number];
}): string {
  if (marker.linkedViewId) return `section-view:${marker.linkedViewId}`;
  if (marker.id) return `section:${marker.id}`;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return `section-legacy:${marker.label ?? ""}:${r(marker.start[0])},${r(marker.start[1])}`
    + `:${r(marker.end[0])},${r(marker.end[1])}`;
}

export interface PlanDimRecordWithView extends PlanDimRecord {
  id?: string;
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
  /** Room / area store records room & area tags resolve against
   *  (Batch 5 Wave 3): without them a room tag printed its frozen
   *  placement text on the sheet forever. Absent = unknown (legacy
   *  callers keep the stored text); present-but-missing = orphan. */
  rooms?: readonly any[];
  areas?: readonly any[];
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

export interface ResolvedPlanTag {
  text: string;
  style: TagStyle;
  /** Element/room/area the tag names is gone: draw "?", no leader. */
  orphaned: boolean;
  /** Leader anchor (element centre), when the target resolves. */
  anchor: { x: number; z: number } | null;
}

/**
 * Resolve one plan tag live (Batch 5 Wave 3) — the single resolution
 * the canvas and the sheet projection share, so they cannot disagree.
 * A typed tag reads its type's label parameter off the element (or
 * room/area record); a pre-type tag reads its stored mode; a free
 * tag (no element, or custom mode) keeps its typed text. A tag whose
 * target is gone orphans ("?") instead of printing frozen text —
 * except a room/area tag when no room/area set was supplied, where
 * "gone" cannot be distinguished from "not provided" and the stored
 * text stands (legacy callers).
 */
export function resolvePlanTag(
  t: PlanTagLike,
  elements: readonly any[],
  ctx: {
    rooms?: readonly any[];
    areas?: readonly any[];
    levels?: readonly { id: string; name?: string }[];
    viewId?: string | null;
  } = {},
): ResolvedPlanTag {
  const style = resolveTagStyle(t);
  if (!t.elementId || t.mode === "custom") {
    return { text: t.text, style, orphaned: false, anchor: null };
  }
  if (!t.typeId && !t.mode) {
    // Pre-mode record: its label was never live, so it keeps its
    // stored text (the leader still anchors to the element).
    const el = findPlanElement(elements, t.elementId);
    return {
      text: t.text, style, orphaned: false,
      anchor: el ? elementAnchor(el) ?? elementCentre(el) : null,
    };
  }
  const isRoom = t.mode === "room";
  const isArea = t.mode === "area";
  const pool = isRoom ? ctx.rooms : isArea ? ctx.areas : elements;
  if ((isRoom || isArea) && pool === undefined) {
    return { text: t.text, style, orphaned: false, anchor: null };
  }
  const target = (pool ?? []).find((e) => String(e?.id) === String(t.elementId))
    ?? (isRoom || isArea ? null : findPlanElement(elements, t.elementId));
  if (!target) {
    return { text: ORPHAN_TAG_TEXT, style, orphaned: true, anchor: null };
  }
  const text = t.typeId
    ? tagTypeLabel(getTagType(t.typeId), target, { levels: ctx.levels, viewId: ctx.viewId ?? t.viewId })
    : legacyPlanTagLabel(target, (t.mode ?? "category") as TagMode);
  const anchor = isRoom || isArea
    ? (Array.isArray(target.boundary) && target.boundary.length
      ? {
          x: target.boundary.reduce((s: number, p: any) => s + p.x, 0) / target.boundary.length,
          z: target.boundary.reduce((s: number, p: any) => s + p.z, 0) / target.boundary.length,
        }
      : null)
    : elementAnchor(target) ?? elementCentre(target);
  return { text, style, orphaned: false, anchor };
}

export function planAnnotationEntities(
  set: PlanAnnotationSet, viewId: string, viewScale: number, elements: readonly any[],
  visible: (kind: PlanAnnotationKind) => boolean = () => true,
  viewKind?: string,
  /** Linked section view's lookDir, for marker direction sync. The
   *  caller owns the store lookup; omitted = stored direction. */
  linkedLookDir: (callout: PlanCalloutLike) => "left" | "right" | null = () => null,
  /** Project length unit for types that follow it (seed types). */
  projectUnit?: DimensionUnit | null,
  /** Live spot context (Batch 5 Wave 2): levels for level-bound
   *  spots and the survey lookup for spot coordinates. Omitted by
   *  pure callers — level-bound spots then orphan honestly rather
   *  than print a frozen elevation, and coordinates read (model). */
  spotCtx?: {
    levels?: readonly SpotLevelLike[];
    surveyLookup?: SpotSurveyLookup | null;
    /** Per-view hidden keys (Batch 5 Wave 4): record ids and
     *  section-marker keys hidden in the view being drawn. The
     *  records stay in the shared set; only this projection
     *  omits them. */
    hiddenKeys?: ReadonlySet<string>;
  },
): SceneEntity[] {
  const out: SceneEntity[] = [];
  const unboundDraws = viewKind === undefined || viewKind === "plan";
  const boundDraws = viewKind === undefined || viewKind === "plan" || viewKind === "rcp";
  const inView = (r: { viewId?: string }) =>
    r.viewId ? boundDraws && r.viewId === viewId : unboundDraws;
  const hidden = spotCtx?.hiddenKeys;
  const isHidden = (id: string | undefined) => !!id && !!hidden?.has(id);

  for (const n of visible("notes") ? set.notes : []) {
    if (!inView(n) || !n.text || isHidden(n.id)) continue;
    // Typed notes (Batch 5 Wave 2): the note's text type governs
    // size/colour/bold/italic/alignment/spacing/width factor, its
    // wrap width breaks lines, and its leader draws as entities so
    // sheet/SVG/PDF/batch all carry it. A pre-type note resolves to
    // the 2.5 mm seed — exactly what it printed before.
    const style = resolveNoteStyle(n);
    if (n.leaderTarget) {
      out.push(...leaderEntities(
        n.x, n.z, n.leaderTarget[0], n.leaderTarget[1],
        style.color, style.leaderArrow, viewScale,
      ));
    }
    out.push({
      kind: "text", x: n.x, z: n.z,
      text: wrapNoteText(n.text, n.widthMm, style.sizeMm, style.widthFactor).join("\n"),
      anchor: alignAnchor(style.align), sizePt: style.sizeMm, rotation: 0,
      color: style.color, bold: style.bold, italic: style.italic,
      lineSpacing: style.lineSpacing, widthFactor: style.widthFactor,
      subcategory: "Text",
    });
  }

  for (const c of visible("callouts") ? set.callouts : []) {
    if (!inView(c) || hidden?.has(sectionMarkerKey(c))) continue;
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
    if (!inView(t) || !t.text || isHidden(t.id)) continue;
    // Live label + typed shape/size/orientation (Batch 5 Wave 3):
    // the sheet used to print the placement-frozen text at a fixed
    // size, so a renamed element updated the canvas but not the
    // sheet, and a deleted element kept its tag label forever.
    const r = resolvePlanTag(t, elements, {
      rooms: set.rooms, areas: set.areas,
      levels: spotCtx?.levels, viewId,
    });
    const color = r.orphaned ? ORPHAN_TAG_COLOR : r.style.color;
    if (t.leader && r.anchor && !r.orphaned) {
      out.push({ kind: "line", x1: t.x, z1: t.z, x2: r.anchor.x, z2: r.anchor.z, stroke: { color, widthPt: 0.25, dash: null }, subcategory: "Leader" });
    }
    out.push(...tagEntities(t.x, t.z, r.text, r.style, viewScale, {
      orphan: r.orphaned, anchorStart: true,
    }));
  }

  // EQ display for legacy chainId segment records (canvas parity): a
  // chain with eq on shows "EQ" on every segment while all segment
  // lengths match within 1 mm, and the real numbers again the moment
  // they diverge. One-record chains (style "chain") compute their own
  // EQ below from their segment lengths.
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
      if (chainSegmentsEqual(lens)) eqChains.add(chainId);
    }
  }

  // Tick termini in the dimension type's style, shared by every kind
  // that draws a dimension line. `inward` points along the line toward
  // the segment centre (arrow body inside), matching the canvas.
  const pushTick = (
    cx: number, cz: number, ux: number, uz: number,
    type: DimensionType, color: string, dash: number[] | null,
  ): void => {
    const nx = -uz, nz = ux;
    const tick = paperMmToWorldForScale(2.5, viewScale);
    if (type.tick === "dot") {
      out.push({
        kind: "circle", cx, cz, r: paperMmToWorldForScale(1.2, viewScale),
        stroke: { color, widthPt: type.lineWeightPt, dash },
        fill: { color, opacity: 1 }, subcategory: "Line",
      });
    } else if (type.tick === "arrow") {
      out.push({
        kind: "polyline",
        points: [
          [cx, cz],
          [cx + ux * tick + nx * tick * 0.55, cz + uz * tick + nz * tick * 0.55],
          [cx + ux * tick - nx * tick * 0.55, cz + uz * tick - nz * tick * 0.55],
        ],
        closed: true,
        stroke: { color, widthPt: type.lineWeightPt, dash },
        fill: { color, opacity: 1 }, subcategory: "Line",
      });
    } else {
      out.push({
        kind: "line",
        x1: cx - ux * tick * 0.3 - nx * tick, z1: cz - uz * tick * 0.3 - nz * tick,
        x2: cx + ux * tick * 0.3 + nx * tick, z2: cz + uz * tick * 0.3 + nz * tick,
        stroke: { color, widthPt: type.lineWeightPt * 1.25, dash },
        subcategory: "Line",
      });
    }
  };

  for (const d of visible("dimensions") ? set.dims : []) {
    if (!inView(d) || isHidden(d.id)) continue;
    // A dimension that lost the element it measured is marked, never printed as
    // a clean number: the sheet and the PDF built from it would otherwise state
    // a distance to a point where an element used to be.
    const orphaned = planDimOrphaned(d, elements);
    // Printed ink, not the type's workspace colour: DIMENSION_INK is
    // what a sheet prints (#831). Text size, tick, units format and
    // line weight are the type's and do print (Batch 5 Wave 1).
    const type = planDimType(d);
    const color = orphaned ? ORPHAN_DIM_COLOR : DIMENSION_INK;
    const dash = orphaned ? [2, 1] : null;
    const fmt = (m: number) => formatDimensionTypeValue(m, type, projectUnit);
    const tox = d.textOffset?.dx ?? 0, toz = d.textOffset?.dz ?? 0;
    const pushText = (x: number, z: number, text: string) => {
      out.push({
        kind: "text", x: x + tox, z: z + toz, text, anchor: "middle",
        sizePt: type.textSizePt, rotation: 0, color, subcategory: "Text",
      });
    };

    // ── One-record chain ──────────────────────────────────────────
    if (d.style === "chain") {
      const pts = planChainPoints(d, elements);
      if (pts.length < 2) continue;
      const first = pts[0], last = pts[pts.length - 1];
      let ux = 1, uz = 0;
      let lineOrigin: Pt;
      if (d.fixedLine) {
        ux = d.fixedLine.ux; uz = d.fixedLine.uz;
        lineOrigin = { x: d.fixedLine.ox, z: d.fixedLine.oz };
      } else {
        const dx = last.x - first.x, dz = last.z - first.z;
        const L = Math.hypot(dx, dz) || 1;
        ux = dx / L; uz = dz / L;
        const off = paperMmToWorldForScale(d.offsetMm ?? 12, viewScale);
        lineOrigin = { x: first.x - uz * off, z: first.z + ux * off };
      }
      const nx = -uz, nz = ux;
      const projected = pts.map((p) => {
        const t = (p.x - lineOrigin.x) * ux + (p.z - lineOrigin.z) * uz;
        return { x: lineOrigin.x + ux * t, z: lineOrigin.z + uz * t, t };
      });
      const pairs = chainSegmentPairs(pts.length, d.chainKind ?? "continuous");
      const lengths = pairs.map(([i, j]) => Math.abs(projected[j].t - projected[i].t));
      const showEq = !!d.eq && chainSegmentsEqual(lengths);
      pts.forEach((p, i) => {
        out.push({
          kind: "line", x1: p.x, z1: p.z, x2: projected[i].x, z2: projected[i].z,
          stroke: { color, widthPt: type.lineWeightPt * 0.7, dash }, subcategory: "Line",
        });
      });
      const lo = projected.reduce((a, b) => (b.t < a.t ? b : a));
      const hi = projected.reduce((a, b) => (b.t > a.t ? b : a));
      out.push({
        kind: "line", x1: lo.x, z1: lo.z, x2: hi.x, z2: hi.z,
        stroke: { color, widthPt: type.lineWeightPt, dash }, subcategory: "Line",
      });
      for (const q of projected) pushTick(q.x, q.z, ux, uz, type, color, dash);
      pairs.forEach(([i, j], seg) => {
        const measured = orphaned ? ORPHAN_DIM_TEXT
          : showEq ? "EQ" : fmt(lengths[seg]);
        const text = orphaned ? measured
          : dimensionDisplayText(d.segmentOverrides?.[seg] ?? d.textOverride, measured);
        pushText(
          (projected[i].x + projected[j].x) / 2 + nx * paperMmToWorldForScale(2, viewScale),
          (projected[i].z + projected[j].z) / 2 + nz * paperMmToWorldForScale(2, viewScale),
          text,
        );
      });
      continue;
    }

    const ends = planDimLineEnds(d, elements, viewScale);
    const { p1, p2 } = planDimPoints(d, elements);
    if (ends) {
      out.push({ kind: "line", x1: ends.a.x, z1: ends.a.z, x2: ends.b.x, z2: ends.b.z, stroke: { color, widthPt: type.lineWeightPt, dash }, subcategory: "Line" });
      // Extension lines from the measured points to the dimension line.
      out.push({ kind: "line", x1: p1.x, z1: p1.z, x2: ends.a.x, z2: ends.a.z, stroke: { color, widthPt: type.lineWeightPt * 0.7, dash }, subcategory: "Line" });
      out.push({ kind: "line", x1: p2.x, z1: p2.z, x2: ends.b.x, z2: ends.b.z, stroke: { color, widthPt: type.lineWeightPt * 0.7, dash }, subcategory: "Line" });
      const dx = ends.b.x - ends.a.x, dz = ends.b.z - ends.a.z;
      const L = Math.hypot(dx, dz);
      if (L > 1e-6) {
        const ux = dx / L, uz = dz / L;
        pushTick(ends.a.x, ends.a.z, ux, uz, type, color, dash);
        pushTick(ends.b.x, ends.b.z, -ux, -uz, type, color, dash);
      }
      const mx = (ends.a.x + ends.b.x) / 2, mz = (ends.a.z + ends.b.z) / 2;
      // Text precedence matches the canvas: orphan mark, then the
      // user's textOverride (marked " *"), then EQ, then the live
      // measured value in the dimension's type units.
      const measured = d.chainId && eqChains.has(d.chainId) ? "EQ" : fmt(L);
      const text = orphaned ? ORPHAN_DIM_TEXT
        : dimensionDisplayText(d.textOverride, measured);
      pushText(mx, mz, text);
      continue;
    }

    // ── Curve / spot kinds ────────────────────────────────────────
    const len = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const stored = typeof d.value === "number" && Number.isFinite(d.value) && d.value > 0 ? d.value : null;

    if (d.style === "angular") {
      // The arc spans the actual angle between the edges (live from
      // segRefs), labelled on the arc — the sheet used to draw a
      // straight line between the stored points.
      const span = orphaned ? null : planAngularSpan(d, elements);
      const vx = d.vx ?? d.x1, vz = d.vz ?? d.z1;
      const r = paperMmToWorldForScale(12, viewScale);
      if (span) {
        out.push({
          kind: "arc", cx: vx, cz: vz, r, a0: span.a0, a1: span.a1,
          stroke: { color, widthPt: type.lineWeightPt, dash }, subcategory: "Line",
        });
        const text = dimensionDisplayText(
          d.textOverride, formatDimensionAngle(span.deg, type),
        );
        pushText(
          vx + Math.cos(span.mid) * (r + paperMmToWorldForScale(3, viewScale)),
          vz + Math.sin(span.mid) * (r + paperMmToWorldForScale(3, viewScale)),
          text,
        );
      } else {
        out.push({
          kind: "line", x1: p1.x, z1: p1.z, x2: p2.x, z2: p2.z,
          stroke: { color, widthPt: type.lineWeightPt, dash }, subcategory: "Line",
        });
        pushText((p1.x + p2.x) / 2, (p1.z + p2.z) / 2, ORPHAN_DIM_TEXT);
      }
      continue;
    }

    if (d.style === "arc") {
      // True arc length about the stored centre. A pre-centre record
      // cannot state one: "ARC ?" dashed, never its chord as an arc.
      const centre = d.vx != null && d.vz != null ? { x: d.vx, z: d.vz } : null;
      const arcLen = centre && !orphaned
        ? arcLengthMetres(centre, p1, p2, !!d.arcMajor)
        : null;
      if (centre && arcLen != null) {
        const r = Math.hypot(p1.x - centre.x, p1.z - centre.z);
        const drawR = r + paperMmToWorldForScale(d.offsetMm ?? 0, viewScale);
        const span = angularArcSpan(centre, p1, p2);
        out.push({
          kind: "arc", cx: centre.x, cz: centre.z, r: drawR,
          a0: d.arcMajor ? span.a1 : span.a0,
          a1: d.arcMajor ? span.a0 + Math.PI * 2 : span.a1,
          stroke: { color, widthPt: type.lineWeightPt, dash }, subcategory: "Line",
        });
        for (const p of [p1, p2]) {
          const rr = Math.hypot(p.x - centre.x, p.z - centre.z) || 1;
          out.push({
            kind: "line", x1: p.x, z1: p.z,
            x2: centre.x + ((p.x - centre.x) / rr) * drawR,
            z2: centre.z + ((p.z - centre.z) / rr) * drawR,
            stroke: { color, widthPt: type.lineWeightPt * 0.7, dash }, subcategory: "Line",
          });
        }
        const mid = d.arcMajor ? span.mid + Math.PI : span.mid;
        const text = dimensionDisplayText(d.textOverride, `ARC ${fmt(arcLen)}`);
        pushText(
          centre.x + Math.cos(mid) * (drawR + paperMmToWorldForScale(3, viewScale)),
          centre.z + Math.sin(mid) * (drawR + paperMmToWorldForScale(3, viewScale)),
          text,
        );
      } else {
        out.push({
          kind: "line", x1: p1.x, z1: p1.z, x2: p2.x, z2: p2.z,
          stroke: { color, widthPt: type.lineWeightPt, dash: [2, 1] }, subcategory: "Line",
        });
        pushText(
          (p1.x + p2.x) / 2, (p1.z + p2.z) / 2,
          orphaned ? ORPHAN_DIM_TEXT
            : dimensionDisplayText(d.textOverride, "ARC ?"),
        );
      }
      continue;
    }

    if (d.style === "ordinate") {
      const axis = d.ordinateAxis ?? "x";
      const off = paperMmToWorldForScale(d.offsetMm ?? 12, viewScale);
      const end = axis === "x" ? { x: p2.x, z: p2.z + off } : { x: p2.x + off, z: p2.z };
      out.push({
        kind: "line", x1: p2.x, z1: p2.z, x2: end.x, z2: end.z,
        stroke: { color, widthPt: type.lineWeightPt, dash }, subcategory: "Line",
      });
      out.push({
        kind: "circle", cx: p1.x, cz: p1.z,
        r: paperMmToWorldForScale(1.2, viewScale),
        stroke: { color, widthPt: type.lineWeightPt, dash }, subcategory: "Line",
      });
      const text = orphaned ? ORPHAN_DIM_TEXT
        : dimensionDisplayText(
          d.textOverride, ordinateLabel(p1, p2, axis, type, projectUnit),
        );
      pushText(end.x, end.z + paperMmToWorldForScale(2, viewScale), text);
      continue;
    }

    // ── Spot elevation / coordinate / slope (Batch 5 Wave 2) ──────
    // Live-bound: the label recomputes from the bound element/level
    // and the survey frame at render time. Legacy unbound records
    // keep their stored label behind the stale "~" prefix; a lost
    // binding orphans. The frozen label is never printed clean.
    if (d.style === "elevation" || d.style === "coordinate") {
      const { text: spotText, resolved } = planSpotLabel(
        d.style, d as PlanSpotBinding,
        { x: d.x1, z: d.z1, elev: d.value, label: d.label },
        elements, spotCtx?.levels ?? [], fmt,
        spotCtx?.surveyLookup ?? undefined, ORPHAN_DIM_TEXT,
      );
      const spotColor = resolved.orphaned ? ORPHAN_DIM_COLOR : color;
      const leader = paperMmToWorldForScale(8, viewScale);
      out.push({
        kind: "circle", cx: resolved.x, cz: resolved.z,
        r: paperMmToWorldForScale(1.2, viewScale),
        stroke: { color: spotColor, widthPt: type.lineWeightPt, dash },
        subcategory: "Line",
      });
      out.push({
        kind: "line", x1: resolved.x, z1: resolved.z,
        x2: resolved.x, z2: resolved.z + leader,
        stroke: { color: spotColor, widthPt: type.lineWeightPt * 0.8, dash },
        subcategory: "Line",
      });
      out.push({
        kind: "text", x: resolved.x + tox, z: resolved.z + leader + paperMmToWorldForScale(1, viewScale) + toz,
        text: dimensionDisplayText(d.textOverride, spotText),
        anchor: "middle", sizePt: type.textSizePt, rotation: 0,
        color: spotColor, subcategory: "Text",
      });
      continue;
    }

    if (d.style === "slope") {
      const { text: slopeText, slope, orphaned: slopeOrphan } = planSlopeLabel(
        d as PlanSpotBinding, { label: d.label }, elements, ORPHAN_DIM_TEXT,
      );
      const slopeColor = slopeOrphan ? ORPHAN_DIM_COLOR : color;
      const a = slope ? { x: slope.x1, z: slope.z1 } : p1;
      const b = slope ? { x: slope.x2, z: slope.z2 } : p2;
      out.push({
        kind: "line", x1: a.x, z1: a.z, x2: b.x, z2: b.z,
        stroke: { color: slopeColor, widthPt: type.lineWeightPt, dash: slopeOrphan ? [2, 1] : dash },
        subcategory: "Line",
      });
      out.push({
        kind: "text",
        x: (a.x + b.x) / 2 + tox,
        z: (a.z + b.z) / 2 + paperMmToWorldForScale(2, viewScale) + toz,
        text: dimensionDisplayText(d.textOverride, slopeText),
        anchor: "middle", sizePt: type.textSizePt, rotation: 0,
        color: slopeColor, subcategory: "Text",
      });
      continue;
    }

    // Radial / diameter recompute from the resolved points, never the
    // frozen label: records saved before the glyph fix carry
    // "? 2000" / "? 1500" there, and the sheet / PDF must not print
    // that. Ø (U+00D8) is WinAnsi-safe. A degenerate (coincident)
    // pair falls back to the stored value — radius for radial,
    // diameter for diameter, as placement stored it.
    out.push({ kind: "line", x1: p1.x, z1: p1.z, x2: p2.x, z2: p2.z, stroke: { color, widthPt: type.lineWeightPt, dash }, subcategory: "Line" });
    const measured = d.style === "radial"
      ? (len > 0 || stored != null ? `R ${fmt(len > 0 ? len : stored!)}` : ORPHAN_DIM_TEXT)
      : d.style === "diameter"
        ? (len > 0 || stored != null ? `Ø ${fmt(len > 0 ? len * 2 : stored!)}` : ORPHAN_DIM_TEXT)
        : (d.label || fmt(len));
    const text = orphaned ? ORPHAN_DIM_TEXT
      : dimensionDisplayText(d.textOverride, measured);
    pushText((p1.x + p2.x) / 2, (p1.z + p2.z) / 2, text);
  }
  return out;
}

/**
 * Leader line + arrowhead/dot entities from a note to its target.
 * Entities, not text-entity fields, so every surface that draws the
 * scene (sheet SVG, PDF, batch, RCP mirror) carries the leader.
 */
export function leaderEntities(
  x: number, z: number, tx: number, tz: number,
  color: string, arrow: LeaderArrow, viewScale: number,
): SceneEntity[] {
  const out: SceneEntity[] = [{
    kind: "line", x1: x, z1: z, x2: tx, z2: tz,
    stroke: { color, widthPt: 0.18, dash: null }, subcategory: "Leader",
  }];
  if (arrow === "dot") {
    out.push({
      kind: "circle", cx: tx, cz: tz,
      r: paperMmToWorldForScale(0.8, viewScale),
      stroke: { color, widthPt: 0.18, dash: null },
      fill: { color, opacity: 1 }, subcategory: "Leader",
    });
  } else if (arrow === "arrow") {
    const dx = tx - x, dz = tz - z;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    const size = paperMmToWorldForScale(3, viewScale);
    const spread = 0.42;
    const rot = (vx: number, vz: number, a: number): [number, number] => [
      vx * Math.cos(a) - vz * Math.sin(a),
      vx * Math.sin(a) + vz * Math.cos(a),
    ];
    const [ax1, az1] = rot(-ux, -uz, spread);
    const [ax2, az2] = rot(-ux, -uz, -spread);
    out.push({
      kind: "polyline",
      points: [
        [tx + ax1 * size, tz + az1 * size],
        [tx, tz],
        [tx + ax2 * size, tz + az2 * size],
      ],
      closed: false,
      stroke: { color, widthPt: 0.18, dash: null }, subcategory: "Leader",
    });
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
