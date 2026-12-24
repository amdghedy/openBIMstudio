/** Plan view types. */

export type PlanLineKind =
  | "cut"        // element cut by the plan plane
  | "overhead"   // element above the cut plane (dashed)
  | "below"      // element below (dashed, lighter)
  | "beyond"     // element below Bottom but at/above View Depth: Revit <Beyond> line style
  | "fine"       // thin symbol line (R2: stair risers, arrows, tag circles)
  | "grid"       // grid line
  | "dimension"  // dimension line
  | "title";     // title-block line

export interface PlanSegment {
  x1: number; z1: number;
  x2: number; z2: number;
  kind: PlanLineKind;
  source?: string;
  /** Grid line segments carry the grid's id, so a dimension can reference the
   *  grid itself and keep following it when the grid moves. */
  gridId?: string;
  /** True when the source element's view VG marks its category halftone. */
  halftone?: boolean;
  /** View-graphics graphic overrides stamped from the element's category. */
  lineColor?: string | null;
  surfaceColor?: string | null;
  lineWeight?: number | null;
  /** Projection line pattern id stamped from the precedence cascade. */
  linePattern?: string | null;
  /** Cut-band fields (fall back to the projection fields when absent). */
  cutLineColor?: string | null;
  cutLineWeight?: number | null;
  cutLinePattern?: string | null;
  /** True when the source element's view VG (category or filter) marks it transparent. */
  transparent?: boolean;
  /** Resolved VG opacity 0–1 (graded transparency / transparent
   *  fade, Wave 4). Absent = opaque. Distinct from PlanFill.opacity,
   *  which is the colour-fill translucency. */
  vgOpacity?: number;
  /** Linked-model id when this geometry came from a link (Wave 4). */
  linkId?: string;
  /** Symbol sub-part tag (Batch 4 Wave 2): "Panel", "Swing", … */
  subcategory?: string;
  /** VG category of the source element, stamped for object styles. */
  category?: string;
  /** Detail-line style for mline runs (G7): "insulation" renders as batting
   *  in the plan view instead of the plain thick outline. Absent = plain. */
  lineStyle?: "insulation" | "detail";
}

export interface PlanArc {
  cx: number; cz: number;
  r: number;
  start: number; // radians
  end: number;
  // "door-swing" → dashed thin indicator
  // "fitting"    → solid MEP elbow outer/inner boundary arc
  // "wall-face"  → a curved wall's inner or outer face (real arc, not a chord)
  kind: "door-swing" | "fitting" | "wall-face";
  /** Authored element that produced this arc (for selection highlight). */
  source?: string;
  /** True when the source element's view VG marks its category halftone. */
  halftone?: boolean;
  /** View-graphics graphic overrides stamped from the element's category. */
  lineColor?: string | null;
  surfaceColor?: string | null;
  lineWeight?: number | null;
  linePattern?: string | null;
  cutLineColor?: string | null;
  cutLineWeight?: number | null;
  cutLinePattern?: string | null;
  /** True when the source element's view VG (category or filter) marks it transparent. */
  transparent?: boolean;
  /** Resolved VG opacity 0–1 (Wave 4). Absent = opaque. */
  vgOpacity?: number;
  /** Symbol sub-part tag (Batch 4 Wave 2): a door swing arc is "Swing". */
  subcategory?: string;
  /** VG category of the source element, stamped for object styles. */
  category?: string;
  /** Line kind of the swing (cut/overhead/below): lets the Scene2D path
   *  style an overhead door/window swing with the matching dashed style
   *  instead of solid-cut. Absent = cut. The main canvas already draws
   *  door swings dashed, so it ignores this. (R7) */
  lineKind?: "cut" | "overhead" | "below";
}

/**
 * Cut-fill polygon (wall poché): the solid face of an element cut by the plan
 * plane. Points are world XZ metres; `pattern` is a hatch id from
 * modules/views/hatch-patterns.ts or null/"poche" for a solid fill.
 */
export interface PlanFill {
  points: Array<[number, number]>;
  /** Authored element that produced this fill (selection highlight). */
  source?: string;
  /** Foreground fill pattern id, or null for a solid fill. */
  pattern?: string | null;
  /** Background tint / solid color. */
  color: string;
  /** Foreground pattern colour (Wave 3). Absent = POCHE_PATTERN_LINE. */
  patternColor?: string;
  /** Background pattern id / explicit background colour (Wave 3).
   *  Absent background colour keeps the pre-Wave-3 behaviour: the
   *  heuristic tint washes in the Plan Workspace only. */
  backgroundPattern?: string | null;
  backgroundColor?: string | null;
  /** Which face this fill is: cut poché (default) or a projection
   *  surface fill — decides whether the VG cut or surface pattern
   *  override replaces its pattern. */
  band?: "cut" | "surface";
  /** Pattern came from material graphics (outranks object style). */
  fromMaterial?: boolean;
  /** Fill opacity 0-1 (colour-fill room/area fills are translucent).
   *  Absent = opaque poché. Dropping this painted colour fills solid
   *  in the Plan Workspace while sheets showed them translucent. */
  opacity?: number;
  /** True when the source element's view VG marks its category halftone. */
  halftone?: boolean;
  /** View-graphics graphic overrides stamped from the element's category. */
  lineColor?: string | null;
  surfaceColor?: string | null;
  lineWeight?: number | null;
  linePattern?: string | null;
  cutLineColor?: string | null;
  cutLineWeight?: number | null;
  cutLinePattern?: string | null;
  /** True when the source element's view VG (category or filter) marks it transparent. */
  transparent?: boolean;
  /** Resolved VG opacity 0–1 (Wave 4). Absent = opaque; painters
   *  combine it with the colour-fill `opacity` above (fainter wins). */
  vgOpacity?: number;
  /** Linked-model id when this fill came from a link (Wave 4). */
  linkId?: string;
  /** VG category of the source element, stamped for object styles. */
  category?: string;
  subcategory?: string;
}

export interface PlanText {
  x: number; z: number;
  text: string;
  kind: "grid" | "level" | "room" | "title";
  rotation?: number;   // degrees
  anchor?: "start" | "middle" | "end";
  size?: number;       // metres (approximate)
  /** Explicit text colour (R2: M3 symbol colours). Absent = renderer default for the kind. */
  color?: string;
  /** Grid head: draw a bubble (circle) around this label. A grid bubble is
   *  annotation, not model geometry — every renderer draws it on the
   *  annotation layer and paper-scales it by the view. */
  bubble?: boolean;
  /** Bubble radius in paper millimetres. Absent = the grid-bubble default. */
  bubbleRadiusMm?: number;
  /** Grid head identity (Batch 2b): which grid end this bubble labels,
   *  so a view's hiddenGridBubbles list can hide this bubble (not the
   *  grid line) in that view only. Absent on non-grid texts. */
  gridId?: string;
  gridEnd?: "start" | "end";
}

/** A matchline as the plan carries it: a heavy dashed polyline with a label
 *  at each end. Annotation, not model geometry - see matchline-store.ts. */
export interface PlanMatchline {
  id: string;
  points: Array<{ x: number; z: number }>;
  leftLabel: string;
  rightLabel: string;
}

export interface PlanView {
  level: { name: string; elevation: number };
  cutElevation: number;
  segments: PlanSegment[];
  arcs: PlanArc[];
  texts: PlanText[];
  /** Matchlines bound to this plan (annotation; drawn on the annotation layer). */
  matchlines?: PlanMatchline[];
  /** Datum shapes (Batch 8 Wave 3, audit 75): scope-box footprints and
   *  reference-plane lines with name labels, drawn on the annotation
   *  layer under the ScopeBoxes / ReferencePlanes VG categories. */
  datums?: import("../datum/datum-2d").PlanDatum[];
  /** Wall poché: cut fills rendered under the outline segments. */
  fills: PlanFill[];
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  generatedAt: number;
  truncated: boolean;
  stats: {
    authoredElements: number;
    fragmentElements: number;
    segments: number;
    fragmentEdgeCount: number;
    /** Imported-model cut fills emitted (poche polygons). */
    fragmentFills?: number;
    /** Items that answered "no triangles" and drew a bounding-box footprint. */
    fragmentNoGeometry?: number;
    /** Items whose triangles came from the model's geometry API (Fragments 3.x tiles). */
    fragmentApiGeometry?: number;
    /** Items skipped because they are volumes, not construction (IfcSpace and friends). */
    fragmentSpacesSkipped?: number;
    /** Models whose categories the fragments model could not answer for. */
    fragmentSpacesUnknown?: number;
    /** Items whose triangles came from the viewport meshes (CPU position arrays present). */
    fragmentSceneGeometry?: number;
    /** Triangle edges dropped because a second triangle shares them: interior, not a line. */
    fragmentInteriorEdges?: number;
    /** Cut edges dropped because a poché fill covers them (the junction seam). */
    fragmentCoveredEdges?: number;
    /** Collinear outline pieces joined into one stroke (the hairline breaks at joins). */
    fragmentJoinedEdges?: number;
    /** Cut-plane chains that did not close — those elements keep their edges. */
    fragmentOpenChains?: number;
    /** Item ids skipped because their triangle set repeated within the model. */
    fragmentDuplicateItems?: number;
  };
}

import type { AuthoredElement } from "../projects/types";

/**
 * Per-element visibility supplied by the calling view. When present, the
 * generator skips elements the view hides and stamps halftone on the
 * geometry of elements the view marks halftone. When absent, every element
 * draws as before (no behaviour change for callers that do not pass it).
 *
 * The plan scene generator builds this from the view's effective VG
 * (template + local overrides) via view-templates/vg-apply; it is an
 * explicit option here so the generator stays testable without the stores.
 */
export interface PlanVisibility {
  isVisible(el: AuthoredElement): boolean;
  halftone(el: AuthoredElement): boolean;
  /**
   * False when the view draws this element as a projection instead of cutting
   * it (a V/G category set to Projection). Absent means "cut as usual".
   */
  cut?(el: AuthoredElement): boolean;
  /**
   * Optional per-element graphic override, resolved through the
   * precedence cascade (object style < VG < subcategory < filter).
   * `subcategory` is the symbol sub-part being stamped ("Panel",
   * "Swing", …) or null for the element's own geometry. Halftone is
   * carried here too so a subcategory row can halftone one part.
   */
  style?(el: AuthoredElement, subcategory?: string | null): {
    lineColor?: string | null;
    surfaceColor?: string | null;
    lineWeight?: number | null;
    linePattern?: string | null;
    cutLineColor?: string | null;
    cutLineWeight?: number | null;
    cutLinePattern?: string | null;
    /** Fill pattern overrides (Wave 3): VG cascade, then object style. */
    surfacePattern?: string | null;
    cutPattern?: string | null;
    objectSurfacePattern?: string | null;
    objectCutPattern?: string | null;
    transparent?: boolean;
    halftone?: boolean;
    /** Resolved opacity 0–1 (Wave 4); absent/1 = opaque. */
    opacity?: number;
  } | null;
  /**
   * Linked-fragment resolution (Wave 4): the view's answer for one
   * imported item — category VG plus the per-link override — or for
   * a whole model when itemId is "" (model-level hide skips the
   * model before any geometry is read). Absent = fragments draw
   * exactly as before Wave 4. `type` is the authored-type word the
   * IFC category maps to, null when the category is unknown.
   */
  fragment?(input: {
    modelId: string;
    itemId: string;
    category: string | null;
    type: string | null;
  }): {
    visible: boolean;
    halftone?: boolean;
    style?: {
      lineColor?: string | null;
      surfaceColor?: string | null;
      lineWeight?: number | null;
      linePattern?: string | null;
      cutLineColor?: string | null;
      cutLineWeight?: number | null;
      cutLinePattern?: string | null;
      surfacePattern?: string | null;
      cutPattern?: string | null;
      transparent?: boolean;
      opacity?: number;
    } | null;
  } | null;
  /**
   * False when this subcategory part of the element is hidden in the
   * view (category or subcategory row). Absent = every part draws.
   * Hosted opening symbols are emitted by their host wall, so this
   * is also what finally gates a hosted door by the Doors row.
   */
  partVisible?(el: AuthoredElement, subcategory: string | null): boolean;
}

/**
 * 2D crop for plan generation (R14 — Revit floor plan parity).
 *
 * World metres, XZ plane, axis-aligned. Geometry outside the rect is
 * clipped (segments / fills) or culled (arcs / texts) by the generator, so
 * Crop View clips the model, not just the picture. `minY` / `maxY` are an
 * optional elevation band (a scope box): they further intersect the
 * view-range band. A rect whose min exceeds its max (disjoint intersection
 * of crop region and scope box) culls everything — that is the correct
 * empty view, not "no crop".
 */
export interface PlanCrop {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  minY?: number;
  maxY?: number;
}

export interface PlanGenerationOptions {
  levelName: string;
  levelElevation: number;
  /** Cut height above level (metres). BIM default: 1.2. */
  cutHeight: number;
  /** Depth below level to include (metres). BIM default: 0.5. */
  cutDepth: number;
  /** Optional BIM-like view-range offsets relative to the associated level. */
  viewRangeTop?: number;
  viewRangeBottom?: number;
  viewDepth?: number;
  /** Include elements above the cut in dashed lines. When false, overhead
   *  elements are not emitted at all (R10 — the flag was accepted but
   *  never read before). */
  includeOverhead: boolean;
  /** Include elements below the level. When false, below AND beyond
   *  elements are not emitted at all (R10 — both bands are below-cut
   *  projections, so the one flag covers both). */
  includeBelow: boolean;
  /** Hard cap on generated segments; stops extraction if exceeded. */
  maxSegments: number;
  /**
   * 2D crop rect (world XZ metres) + optional elevation band (R14). When
   * present, geometry outside the rect is clipped/culled by the generator
   * and the returned bounds cover the cropped geometry only. Absent (or
   * null) = no cropping — every caller that does not pass it behaves
   * exactly as before.
   */
  crop?: PlanCrop | null;
  /** Optional per-view visibility (templates / VG). See PlanVisibility. */
  visibility?: PlanVisibility;
  /**
   * Plan regions: the cut plane elevation at a point, in metres above the
   * datum. Absent = one cut plane for the whole view (every caller before plan
   * regions behaves exactly as before). The generator resolves it at each
   * element's anchor point, because it classifies one element at a time.
   */
  cutPlaneAt?: (x: number, z: number) => number;
  /**
   * The ViewDef id this plan is being drawn for, so view-bound
   * annotation the generator carries (matchlines) honours its binding:
   * records bound to this view plus legacy unbound (null) records.
   * Null/absent = no named view (underlay, minimap): legacy records only.
   */
  viewId?: string | null;
  onProgress?: (p: { phase: string; current: number; total: number }) => void;
  signal?: { cancelled: boolean };
}