/**
 * Per-view element visibility resolution (View Templates + VG).
 *
 * The single place that answers "is this element visible in this view, and
 * should it draw halftone?" for a given effective VisibilityGraphicsState.
 * Both the 2D plan generator and (via the visibility filter) the 3D bridge
 * ultimately consult this logic; the plan path calls it directly because
 * the global visibility filter holds one view's state at a time while a
 * plan view carries its own template + local overrides.
 *
 * Order matches the VG dialog's stated rule: category visibility first,
 * then phase / design-option filters, then linked-model visibility,
 * then the view's filters (named filters in priority order, legacy
 * rules first), then the element override. Colour/weight/pattern/
 * fill overrides are carried on the result and painted by the
 * generators, resolved through the Batch 4 precedence chain (object
 * style < material < phase < VG category < VG subcategory < linked
 * < filter < element; see object-styles/types).
 *
 * The object-styles, filter-registry and phases stores are read
 * directly (all guarded, so node tests with stub stores still run);
 * phase/design-option *visibility* stays a caller predicate so a
 * caller can resolve without those stores.
 */

import type {
  AppliedViewFilter, CategoryGraphicOverride, FilterCondition,
  GraphicOverride, NamedViewFilter, VisibilityGraphicsState, ViewFilterRule,
} from "./types";
import { toVgCategory } from "./category-map";
import { STANDARD_CATEGORIES } from "./types";
import { resolveCategoryCut } from "./vg-cut";
import {
  LINE_WEIGHT_PT_50,
  explicitObjectStyle,
  lineWeightPt,
  resolveBandLineFields,
  subcategoryKey,
  type GraphicsBand,
  type ObjectStyleRow,
} from "../object-styles/types";
import { objectStylesStore } from "../object-styles/store";
import { getViewFilter } from "../view-filters/view-filters";
import { phasesStore } from "../phases/phases";
import { worksetForAuthoredElement } from "../worksets/worksets";

export interface ElementVisibilityInput {
  id: string;
  /** Authored element type ("wall", "duct", …) or a VG category id. */
  type?: string;
  /** Explicit category when the caller already knows it. */
  category?: string;
  phaseCreated?: string | null;
  phaseDemolished?: string | null;
  designOptionId?: string | null;
  /** Phase / design-option tags also live in properties (bridge parity). */
  properties?: Record<string, unknown>;
  /** Authored parameters (wall.params etc.) — searched by filter rules after properties. */
  params?: Record<string, unknown>;
  name?: string;
  /**
   * Linked-model id this element belongs to (Wave 4): an IFC fragment
   * model id, or "cad:<id>" for a CAD link. Absent = host element.
   * The view's linkedOverrides entry for it joins the cascade.
   */
  linkId?: string | null;
  /**
   * Workset id this element belongs to (Batch 8 Wave 3). Absent =
   * resolve from the workset registry (hashed-id assignment, then
   * the properties.workset name stamp); null = explicitly
   * unassigned, never hidden by workset visibility.
   */
  worksetId?: string | null;
}

export interface PhaseAssignmentInput {
  phaseCreated: string | null;
  phaseDemolished: string | null;
}

export interface VisibilityPredicates {
  /** Return false when the element's phase assignment hides it. */
  phaseVisible?: (a: PhaseAssignmentInput) => boolean;
  /** Per-view phase graphics (Batch 1b): replaces the global phase
   *  graphics lookup when the view carries its own phase/filter. */
  phaseGraphics?: (a: PhaseAssignmentInput) => GraphicOverride | null;
  /** View discipline (Batch 1b): "STR" halftones non-structural
   *  model categories, "MEP" halftones non-MEP ones — Revit's
   *  structural/MEP plan behaviour. ARC/COORD/absent change nothing. */
  discipline?: string;
  /** Return false when the element's design option hides it. */
  designOptionVisible?: (id: string | null | undefined) => boolean;
}

export interface ResolvedElementVisibility {
  visible: boolean;
  halftone: boolean;
  /** Set when any cascade layer asks for the fixed transparency fade. */
  transparent?: boolean;
  /**
   * Resolved opacity 0–1 from graded transparency and/or the fixed
   * transparent fade (the fainter wins). Absent = opaque. Painters
   * prefer this over the boolean.
   */
  opacity?: number;
  /** Projection line colour after object style < VG < subcategory < filter. */
  lineColor?: string | null;
  /** Category surface-colour override, when the view sets one. */
  surfaceColor?: string | null;
  /** Projection line weight, BIM scale 1–16, after the same cascade. */
  lineWeight?: number | null;
  /** Projection line pattern id, after the same cascade. */
  linePattern?: string | null;
  /** Cut-band line colour (cut fields, falling back to projection). */
  cutLineColor?: string | null;
  /** Cut-band line weight, BIM scale 1–16. */
  cutLineWeight?: number | null;
  /** Cut-band line pattern id. */
  cutLinePattern?: string | null;
  /** Set only when the category is drawn as a projection instead of cut. */
  cut?: "cut" | "projection";
  /** Surface fill pattern override (VG category < subcategory <
   *  filter), "none" for no pattern. Absent = material/object style. */
  surfacePattern?: string | null;
  /** Cut fill pattern override, same cascade. */
  cutPattern?: string | null;
  /** Object-style surface fill pattern (below material graphics in
   *  precedence, so restyle applies it only to faces whose pattern
   *  did not come from a material). */
  objectSurfacePattern?: string | null;
  /** Object-style cut fill pattern, same rule. */
  objectCutPattern?: string | null;
}

/**
 * BIM line weights (1–16) as stroke width in points at 1:50. Weight 1
 * is a hairline, 16 a heavy section line. Since Batch 4 Wave 2 this
 * ladder is the 1:50 column of the project's line-weight-by-scale
 * table (object-styles); lineWeightToPt reads the table.
 */
export const LINE_WEIGHT_PT: ReadonlyArray<number> = LINE_WEIGHT_PT_50;

/**
 * Opacity a VG "Transparent" category / filter action / annotation
 * category draws at in 2D (stroke and fill). One constant so plan,
 * section, elevation, the Plan Workspace, SVG and PDF all fade by the
 * same amount; halftone's fill fade uses the same value.
 */
export const VG_TRANSPARENT_OPACITY = 0.35;

/**
 * Stroke width in points for a BIM pen weight at a view scale, from
 * the project's line-weight-by-scale table (Manage ▸ Object Styles ▸
 * Line Weights). Without a scale the 1:50 column answers, which is
 * the historical fixed ladder exactly.
 */
export function lineWeightToPt(
  w: number | null | undefined,
  viewScale?: number | null,
): number | null {
  return lineWeightPt(objectStylesStore.getState().lineWeightTable, w, viewScale);
}

/** Value of a named parameter on an element: properties, then params, then top-level scalars; case-insensitive. */
export function elementParamValue(el: ElementVisibilityInput, name: string): unknown {
  const want = String(name ?? "").trim().toLowerCase();
  if (!want) return undefined;
  // "Category" is a parameter every element has — it is the element's own
  // category, the same value the rule's Category column matches on. Without
  // this an "Emphasize doors" rule (Category = Doors, parameter Category
  // exists) never matched anything: an element carries its category, not a
  // property named Category, so the preset looked saved and did nothing.
  if (want === "category") {
    const own = el.category ?? el.type;
    // Canonical VG category, so "Category equals Walls" matches a
    // wall whose type is "wall" (Wave 4).
    return own === undefined || own === null || String(own) === ""
      ? undefined : toVgCategory(String(own));
  }
  const e = el as unknown as Record<string, unknown>;
  const sources: Array<Record<string, unknown> | undefined> = [el.properties, el.params, e];
  for (const src of sources) {
    if (!src || typeof src !== "object") continue;
    for (const k of Object.keys(src)) {
      if (k.toLowerCase() !== want) continue;
      const v = src[k];
      if (v === undefined || (src === e && typeof v === "object")) continue;
      return v;
    }
  }
  return undefined;
}

/** Does one filter condition match this element? Never throws; a
 *  missing parameter matches only "notExists" ("has no value"). */
export function filterConditionMatches(
  cond: FilterCondition, el: ElementVisibilityInput,
): boolean {
  const actual = elementParamValue(el, cond.parameter);
  const present = actual !== undefined && actual !== null && String(actual) !== "";
  if (cond.operator === "exists") return present;
  if (cond.operator === "notExists") return !present;
  if (!present) return false;
  const a = String(actual).trim().toLowerCase();
  const b = String(cond.value ?? "").trim().toLowerCase();
  const numEq = a !== "" && b !== ""
    && Number.isFinite(Number(a)) && Number.isFinite(Number(b))
    && Number(a) === Number(b);
  switch (cond.operator) {
    case "equals": return a === b || numEq;
    case "notEquals": return !(a === b || numEq);
    case "contains": return a.includes(b);
    case "notContains": return !a.includes(b);
    case "beginsWith": return a.startsWith(b);
    case "endsWith": return a.endsWith(b);
    case "greater": case "less":
    case "greaterOrEqual": case "lessOrEqual": {
      const x = Number(actual), y = Number(cond.value);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      return cond.operator === "greater" ? x > y
        : cond.operator === "less" ? x < y
        : cond.operator === "greaterOrEqual" ? x >= y : x <= y;
    }
    default: return false;
  }
}

/** Does one enabled legacy filter rule match this element? */
export function vgRuleMatches(rule: ViewFilterRule, el: ElementVisibilityInput): boolean {
  if (!rule || rule.enabled === false) return false;
  const cat = toVgCategory(el.category ?? el.type ?? "");
  const rc = String(rule.category ?? "All");
  if (rc !== "All" && rc !== "" && toVgCategory(rc) !== cat) return false;
  return filterConditionMatches(
    { parameter: rule.parameter, operator: rule.operator, value: rule.value }, el,
  );
}

/**
 * Does a named filter match this element? Category membership first
 * (empty list = every category), then the conditions under the
 * filter's AND/OR logic; no conditions matches the categories
 * outright.
 */
export function namedFilterMatches(
  filter: NamedViewFilter, el: ElementVisibilityInput,
): boolean {
  if (filter.categories.length) {
    const cat = toVgCategory(el.category ?? el.type ?? "");
    if (!filter.categories.some((c) => toVgCategory(c) === cat)) return false;
  }
  if (!filter.rules.length) return true;
  return filter.ruleLogic === "or"
    ? filter.rules.some((r) => filterConditionMatches(r, el))
    : filter.rules.every((r) => filterConditionMatches(r, el));
}

/**
 * Combined effect of all matching filters: any hide hides (a later
 * filter cannot un-hide what an earlier one hid — Revit's rule),
 * graphic fields merge in priority order with later applications
 * winning per field. Legacy per-view rules evaluate first, then the
 * named applications in list order, so a migrated view keeps the
 * relative priority its rules had.
 */
export interface FilterEffects {
  hide: boolean;
  halftone: boolean;
  transparent: boolean;
  /** Tri-state halftone from the merged override (null = unset). */
  halftoneOverride: boolean | null;
  /** Tri-state transparent from the merged override (null = unset). */
  transparentOverride: boolean | null;
  /** Graded transparency 0–100 from the merged override, if set. */
  transparency: number | null;
  /** True when a matching filter asked for emphasis rather than a hide or a dim. */
  emphasize: boolean;
  /** Highlight line colour from the emphasize override, when it sets one. */
  emphasizeColor: string | null;
  /** Line weight from the emphasize override, when it sets one. */
  emphasizeWeight: number | null;
  /** Merged graphic override of every matching filter (later wins
   *  per field) — its layer of the precedence chain. */
  override: GraphicOverride | null;
}

export function resolveFilterEffects(
  el: ElementVisibilityInput,
  filters: ReadonlyArray<ViewFilterRule> | undefined,
  applied?: ReadonlyArray<AppliedViewFilter> | undefined,
): FilterEffects {
  const out: FilterEffects = {
    hide: false, halftone: false, transparent: false,
    halftoneOverride: null, transparentOverride: null, transparency: null,
    emphasize: false, emphasizeColor: null, emphasizeWeight: null, override: null,
  };
  const merge = (ov: GraphicOverride | undefined) => {
    if (!ov) return;
    if (ov.visible === false) out.hide = true;
    out.override = { ...(out.override ?? {}), ...ov };
    if (ov.lineColor || ov.lineWeight != null || ov.linePattern) {
      out.emphasize = true;
      if (ov.lineColor) out.emphasizeColor = ov.lineColor;
      if (ov.lineWeight != null) out.emphasizeWeight = ov.lineWeight;
    }
  };
  for (const r of filters ?? []) {
    if (!vgRuleMatches(r, el)) continue;
    if (r.hide) { out.hide = true; continue; }
    merge(r.override);
  }
  for (const entry of applied ?? []) {
    if (!entry || entry.enabled === false) continue;
    const filter = getViewFilter(entry.filterId);
    // A dangling application (filter deleted elsewhere) matches
    // nothing rather than hiding by accident.
    if (!filter || !namedFilterMatches(filter, el)) continue;
    merge(filter.override);
    merge(entry.override ?? undefined);
    if (entry.visible === false) out.hide = true;
  }
  out.halftoneOverride = out.override?.halftone ?? null;
  out.transparentOverride = out.override?.transparent ?? null;
  out.transparency = out.override?.transparency ?? null;
  out.halftone = out.halftoneOverride === true;
  out.transparent = out.transparentOverride === true;
  return out;
}

function phaseTags(el: ElementVisibilityInput): PhaseAssignmentInput {
  const pr = (el.properties ?? {}) as Record<string, unknown>;
  const pick = (v: unknown): string | null =>
    typeof v === "string" && v ? v : null;
  return {
    phaseCreated: el.phaseCreated ?? pick(pr.phaseCreated),
    phaseDemolished: el.phaseDemolished ?? pick(pr.phaseDemolished),
  };
}

function designOptionTag(el: ElementVisibilityInput): string | null {
  const pr = (el.properties ?? {}) as Record<string, unknown>;
  if (typeof el.designOptionId === "string" && el.designOptionId) return el.designOptionId;
  return typeof pr.designOptionId === "string" && pr.designOptionId
    ? (pr.designOptionId as string)
    : null;
}

/**
 * Resolve visibility + graphics for one element (or one subcategory
 * part of it) under an effective VG state. Never throws; unknown
 * categories and missing predicates mean "visible".
 *
 * Precedence (Batch 4, documented in object-styles/types): object
 * style < material (fill only, at restyle) < phase < VG category <
 * VG subcategory < linked < filter < element. Visibility is AND
 * across category, subcategory, phase filter, design option, linked
 * override, filter hide and element override — no layer resurrects
 * what a lower one hid, and an element override's visible=true does
 * not override a hidden category (Revit's rule). Halftone and
 * transparency cascade tri-state above the category rows: a defined
 * value in a higher layer wins, so a filter or element override can
 * un-halftone a halftoned category. With nothing set anywhere this
 * returns exactly what it always did.
 */
export function resolveElementVisibility(
  el: ElementVisibilityInput,
  vg: VisibilityGraphicsState,
  preds: VisibilityPredicates = {},
  subcategory?: string | null,
): ResolvedElementVisibility {
  if (!vg.showModel) return { visible: false, halftone: false };
  const cat = toVgCategory(el.category ?? el.type ?? "");
  const ov = cat ? vg.categoryOverrides[cat] : undefined;
  const subOv = cat && subcategory
    ? vg.categoryOverrides[subcategoryKey(cat, subcategory)]
    : undefined;
  if (ov && ov.visible === false) return { visible: false, halftone: false };
  if (subOv && subOv.visible === false) return { visible: false, halftone: false };
  const tags = phaseTags(el);
  if (preds.phaseVisible && !preds.phaseVisible(tags)) {
    return { visible: false, halftone: false };
  }
  const optId = designOptionTag(el);
  if (preds.designOptionVisible && !preds.designOptionVisible(optId)) {
    return { visible: false, halftone: false };
  }
  // Wave 4 layers. Element/linked overrides are keyed records on the
  // VG state; phase graphics come from the phases store (guarded —
  // node-test stubs may carry only isVisible).
  const elementOv = vg.elementOverrides?.[el.id];
  const linkedOv = el.linkId ? vg.linkedOverrides?.[el.linkId] : undefined;
  if (linkedOv?.visible === false) return { visible: false, halftone: false };
  // Per-view workset visibility (Batch 8 Wave 3, audit 75): AND with
  // everything else, like the linked override. The view's explicit
  // entry wins; absent, the workset's own default visibility applies
  // (Revit's "visible in all views" default). Unassigned elements
  // and linked fragments (no host workset) are never hidden here.
  if (!el.linkId && el.worksetId !== null) {
    const ws = el.worksetId
      ? { id: el.worksetId, defaultVisible: true }
      : worksetForAuthoredElement(el.id, el.properties);
    if (ws) {
      const viewEntry = vg.worksetVisibility?.[ws.id];
      const visible = viewEntry !== undefined ? viewEntry : ws.defaultVisible;
      if (!visible) return { visible: false, halftone: false };
    }
  }
  const fx = resolveFilterEffects(el, vg.filters, vg.appliedFilters);
  if (fx.hide) return { visible: false, halftone: false };
  if (elementOv?.visible === false) return { visible: false, halftone: false };
  const phaseOv = preds.phaseGraphics
    ? preds.phaseGraphics(tags)
    : typeof phasesStore.phaseGraphicsFor === "function"
      ? phasesStore.phaseGraphicsFor(tags) : null;

  const state = objectStylesStore.getState();
  const band = (b: GraphicsBand) => resolveBandLineFields({
    state, category: cat, subcategory, band: b,
    phaseOverride: phaseOv,
    vgCategory: ov ?? null, vgSubcategory: subOv ?? null,
    linkedOverride: linkedOv ?? null,
    filterOverride: fx.override,
    elementOverride: elementOv ?? null,
  });
  const proj = band("projection");
  const cut = band("cut");
  // Scalar fields cascade in the same layer order (later defined wins).
  const pick = <K extends keyof GraphicOverride>(key: K) =>
    elementOv?.[key] ?? fx.override?.[key] ?? linkedOv?.[key]
    ?? subOv?.[key] ?? ov?.[key] ?? phaseOv?.[key] ?? null;
  const surfaceColor = pick("surfaceColor");
  // Fill patterns (Wave 3/4): phase < VG category < subcategory <
  // linked < filter < element; the object-style band fill pattern
  // rides along separately because material graphics outrank it but
  // not any of these layers.
  const surfacePattern = pick("surfacePattern");
  const cutPattern = pick("cutPattern");
  const objStyle = explicitObjectStyle(state, cat, subcategory);
  const objectSurfacePattern = objStyle?.projection?.fillPattern ?? null;
  const objectCutPattern = objStyle?.cut?.fillPattern ?? null;
  // Halftone / transparency: category rows OR together (the base),
  // then each higher layer's defined value replaces it.
  // Discipline base layer (Batch 1b), below every VG layer: a
  // structural view halftones everything that is not structure
  // (structural walls count as structure), an MEP view everything
  // that is not MEP. Annotation/spatial categories are untouched,
  // and any VG/phase/filter/element halftone value still wins.
  const disciplineGroup = preds.discipline === "STR" ? "Structure"
    : preds.discipline === "MEP" ? "MEP" : null;
  let disciplineHalftone = false;
  if (disciplineGroup && cat) {
    const row = STANDARD_CATEGORIES.find((c) => c.id === cat);
    const structuralWall = cat === "Walls"
      && (el.properties as Record<string, unknown> | undefined)?.structural === true;
    if (row && row.group !== disciplineGroup
      && row.group !== "Annotation" && row.group !== "Spatial"
      && !structuralWall) {
      disciplineHalftone = true;
    }
  }
  let halftone = disciplineHalftone || !!ov?.halftone || !!subOv?.halftone;
  let transparent = !!ov?.transparent || !!subOv?.transparent;
  let transparency: number | null = subOv?.transparency ?? ov?.transparency ?? null;
  for (const layer of [phaseOv, linkedOv, fx.override, elementOv]) {
    if (!layer) continue;
    if (layer.halftone !== undefined) halftone = layer.halftone;
    if (layer.transparent !== undefined) transparent = layer.transparent;
    if (layer.transparency !== undefined) transparency = layer.transparency;
  }
  const opacity = Math.min(
    transparent ? VG_TRANSPARENT_OPACITY : 1,
    transparency != null ? 1 - Math.min(100, Math.max(0, transparency)) / 100 : 1,
  );
  return {
    visible: true,
    halftone,
    ...(resolveCategoryCut(ov) === "projection" ? { cut: "projection" as const } : {}),
    // Transparency is carried on the result; every 2D generator
    // paints it as stroke+fill opacity and the 3D bridge applies it.
    ...(transparent ? { transparent: true } : {}),
    ...(opacity < 1 ? { opacity } : {}),
    ...(proj.lineColor ? { lineColor: proj.lineColor } : {}),
    ...(surfaceColor ? { surfaceColor } : {}),
    ...(proj.lineWeight != null ? { lineWeight: proj.lineWeight } : {}),
    ...(proj.linePattern ? { linePattern: proj.linePattern } : {}),
    ...(cut.lineColor ? { cutLineColor: cut.lineColor } : {}),
    ...(cut.lineWeight != null ? { cutLineWeight: cut.lineWeight } : {}),
    ...(cut.linePattern ? { cutLinePattern: cut.linePattern } : {}),
    ...(surfacePattern ? { surfacePattern } : {}),
    ...(cutPattern ? { cutPattern } : {}),
    ...(objectSurfacePattern ? { objectSurfacePattern } : {}),
    ...(objectCutPattern ? { objectCutPattern } : {}),
  };
}

/**
 * Explicit object-style fields applying to a category/subcategory,
 * or null. Annotation restyle paths use this directly (annotation
 * has no element for resolveElementVisibility to match filters on).
 */
export function objectStyleFor(
  category: string,
  subcategory?: string | null,
): ObjectStyleRow | null {
  return explicitObjectStyle(objectStylesStore.getState(), category, subcategory);
}

/** Annotation categories (dimensions, tags, notes, grids…) for a view. */
export function annotationsVisible(vg: VisibilityGraphicsState): boolean {
  return !!vg.showAnnotations;
}

/**
 * Is one annotation category visible in a view? AND semantics: the
 * showAnnotations master switch gates every annotation category, and the
 * category's own override can hide it on top of that. A category with no
 * override is visible (when the master is on). Every annotation render
 * site — annotation layer, plan grids, M3 marks/room graphics, the Plan
 * Workspace — answers through this one predicate so the VG dialog's
 * Annotation tab cannot promise a toggle no renderer reads.
 */
export function annotationCategoryVisible(
  vg: VisibilityGraphicsState,
  category: string,
  subcategory?: string | null,
): boolean {
  if (!vg.showAnnotations) return false;
  if (vg.categoryOverrides[category]?.visible === false) return false;
  if (subcategory
    && vg.categoryOverrides[subcategoryKey(category, subcategory)]?.visible === false) {
    return false;
  }
  return true;
}

/** Graphic overrides for one annotation category (Batch 4 Wave 1). */
export interface AnnotationCategoryGraphics {
  halftone: boolean;
  transparent: boolean;
  /** Resolved opacity from graded transparency / transparent fade. */
  opacity: number | null;
  lineColor: string | null;
  surfaceColor: string | null;
  lineWeight: number | null;
  /** Projection line pattern id (Batch 4 Wave 2). */
  linePattern: string | null;
}

/**
 * The annotation category's graphic override after the precedence
 * cascade (object style < VG category < VG subcategory), or null
 * when nothing sets halftone / transparent / line colour / surface
 * colour / line weight / line pattern (the common case — renderers
 * then paint exactly as before). Visibility is
 * annotationCategoryVisible's job, not this one: a hidden category
 * contributes nothing whatever its graphics say.
 */
export function annotationCategoryGraphics(
  vg: VisibilityGraphicsState,
  category: string,
  subcategory?: string | null,
): AnnotationCategoryGraphics | null {
  const ov = vg.categoryOverrides[category];
  const subOv = subcategory
    ? vg.categoryOverrides[subcategoryKey(category, subcategory)]
    : undefined;
  const fields = resolveBandLineFields({
    state: objectStylesStore.getState(),
    category, subcategory, band: "projection",
    vgCategory: ov ?? null, vgSubcategory: subOv ?? null,
  });
  const transparency = subOv?.transparency ?? ov?.transparency ?? null;
  const transparent = !!ov?.transparent || !!subOv?.transparent;
  const opacity = Math.min(
    transparent ? VG_TRANSPARENT_OPACITY : 1,
    transparency != null ? 1 - Math.min(100, Math.max(0, transparency)) / 100 : 1,
  );
  const gfx: AnnotationCategoryGraphics = {
    halftone: !!ov?.halftone || !!subOv?.halftone,
    transparent,
    opacity: opacity < 1 ? opacity : null,
    lineColor: fields.lineColor,
    surfaceColor: subOv?.surfaceColor ?? ov?.surfaceColor ?? null,
    lineWeight: fields.lineWeight,
    linePattern: fields.linePattern,
  };
  return gfx.halftone || gfx.transparent || gfx.opacity != null
    || gfx.lineColor || gfx.surfaceColor
    || gfx.lineWeight != null || gfx.linePattern
    ? gfx
    : null;
}

/**
 * The view's answer for one linked fragment item (Wave 4), in the
 * shape the plan generator's fragment callback consumes: category
 * VG (the IFC category mapped to a VG category by the caller) plus
 * the per-link override, filters and an element override keyed
 * "<modelId>:<itemId>" through the same cascade as host elements.
 * itemId "" asks about the whole model (link visibility + showModel
 * + all-category filters). Fragments carry no phase assignment or
 * parameters, so phase graphics and parameter rules do not reach
 * them — named limitation, not a silent gap.
 */
export function resolveFragmentVisibility(
  vg: VisibilityGraphicsState,
  modelId: string,
  itemId: string,
  category: string | null,
): {
  visible: boolean;
  halftone: boolean;
  style: {
    lineColor: string | null; surfaceColor: string | null;
    lineWeight: number | null; linePattern: string | null;
    cutLineColor: string | null; cutLineWeight: number | null;
    cutLinePattern: string | null;
    surfacePattern: string | null; cutPattern: string | null;
    transparent: boolean; opacity?: number;
  };
} {
  const r = resolveElementVisibility(
    {
      id: `${modelId}:${itemId}`,
      category: category ?? undefined,
      linkId: modelId,
    },
    vg,
  );
  return {
    visible: r.visible,
    halftone: r.halftone,
    style: {
      lineColor: r.lineColor ?? null,
      surfaceColor: r.surfaceColor ?? null,
      lineWeight: r.lineWeight ?? null,
      linePattern: r.linePattern ?? null,
      cutLineColor: r.cutLineColor ?? null,
      cutLineWeight: r.cutLineWeight ?? null,
      cutLinePattern: r.cutLinePattern ?? null,
      surfacePattern: r.surfacePattern ?? null,
      cutPattern: r.cutPattern ?? null,
      transparent: !!r.transparent,
      ...(r.opacity !== undefined ? { opacity: r.opacity } : {}),
    },
  };
}
