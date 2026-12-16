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
 * then phase / design-option filters, then the view's filter rules
 * (ViewFilterRule): a matching enabled rule hides the element (hide=true) or
 * applies its halftone/transparent override. Colour/pattern overrides are
 * carried on the result but not yet drawn by any renderer.
 *
 * Pure apart from the optional predicates, which default to "no filtering"
 * so node tests can exercise the resolver without the phase / design-option
 * stores. Callers in the app pass the real store predicates.
 */

import type { VisibilityGraphicsState, ViewFilterRule } from "./types";
import { toVgCategory } from "./category-map";
import { resolveCategoryCut } from "./vg-cut";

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
}

export interface PhaseAssignmentInput {
  phaseCreated: string | null;
  phaseDemolished: string | null;
}

export interface VisibilityPredicates {
  /** Return false when the element's phase assignment hides it. */
  phaseVisible?: (a: PhaseAssignmentInput) => boolean;
  /** Return false when the element's design option hides it. */
  designOptionVisible?: (id: string | null | undefined) => boolean;
}

export interface ResolvedElementVisibility {
  visible: boolean;
  halftone: boolean;
  /** Set when the category override or a matching filter rule asks for transparency. */
  transparent?: boolean;
  /** Category line-colour override (CSS hex), when the view sets one. */
  lineColor?: string | null;
  /** Category surface-colour override, when the view sets one. */
  surfaceColor?: string | null;
  /** Category line weight, BIM scale 1–16, when the view sets one. */
  lineWeight?: number | null;
  /** Set only when the category is drawn as a projection instead of cut. */
  cut?: "cut" | "projection";
}

/**
 * BIM line weights (1–16) as stroke width in points. Weight 1 is a hairline,
 * 16 a heavy section line; the table is the paper-true pen ladder the VG
 * dialog offers, so a plan drawn at 1:50 prints what the dialog promised.
 */
export const LINE_WEIGHT_PT: ReadonlyArray<number> = [
  0.10, 0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 0.90,
  1.20, 1.50, 1.80, 2.10, 2.50, 3.00, 3.50, 4.00,
];

/** Clamp a BIM weight to the pen ladder and return its stroke width in points. */
export function lineWeightToPt(w: number | null | undefined): number | null {
  if (w === null || w === undefined || !Number.isFinite(Number(w))) return null;
  const i = Math.min(LINE_WEIGHT_PT.length, Math.max(1, Math.round(Number(w)))) - 1;
  return LINE_WEIGHT_PT[i];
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
    return own === undefined || own === null || String(own) === "" ? undefined : own;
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

/** Does one enabled filter rule match this element? Never throws; a missing parameter never matches (except "exists" = false). */
export function vgRuleMatches(rule: ViewFilterRule, el: ElementVisibilityInput): boolean {
  if (!rule || rule.enabled === false) return false;
  const cat = toVgCategory(el.category ?? el.type ?? "");
  const rc = String(rule.category ?? "All");
  if (rc !== "All" && rc !== "" && toVgCategory(rc) !== cat) return false;
  const actual = elementParamValue(el, rule.parameter);
  const present = actual !== undefined && actual !== null && String(actual) !== "";
  if (rule.operator === "exists") return present;
  if (!present) return false;
  const a = String(actual).trim().toLowerCase();
  const b = String(rule.value ?? "").trim().toLowerCase();
  switch (rule.operator) {
    case "equals": return a === b || (a !== "" && b !== "" && Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Number(a) === Number(b));
    case "notEquals": return !(a === b || (a !== "" && b !== "" && Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Number(a) === Number(b)));
    case "contains": return a.includes(b);
    case "greater": case "less": {
      const x = Number(actual), y = Number(rule.value);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      return rule.operator === "greater" ? x > y : x < y;
    }
    default: return false;
  }
}

/**
 * Combined effect of all matching rules: any hide hides, halftone and
 * transparent OR together, and an emphasize override (a heavier line or a
 * highlight colour) is carried out so the draw path can lift the element
 * instead of dimming it.
 */
export interface FilterEffects {
  hide: boolean;
  halftone: boolean;
  transparent: boolean;
  /** True when a matching rule asked for emphasis rather than a hide or a dim. */
  emphasize: boolean;
  /** Highlight line colour from the emphasize override, when it sets one. */
  emphasizeColor: string | null;
  /** Line weight from the emphasize override, when it sets one. */
  emphasizeWeight: number | null;
}

export function resolveFilterEffects(el: ElementVisibilityInput, filters: ReadonlyArray<ViewFilterRule> | undefined): FilterEffects {
  const out: FilterEffects = { hide: false, halftone: false, transparent: false, emphasize: false, emphasizeColor: null, emphasizeWeight: null };
  if (!filters || !filters.length) return out;
  for (const r of filters) {
    if (!vgRuleMatches(r, el)) continue;
    if (r.hide) { out.hide = true; continue; }
    if (r.override?.halftone) out.halftone = true;
    if (r.override?.transparent) out.transparent = true;
    if (r.override?.lineColor || r.override?.lineWeight != null) {
      out.emphasize = true;
      if (r.override.lineColor) out.emphasizeColor = r.override.lineColor;
      if (r.override.lineWeight != null) out.emphasizeWeight = r.override.lineWeight;
    }
  }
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
 * Resolve visibility + halftone for one element under an effective VG state.
 * Never throws; unknown categories and missing predicates mean "visible".
 */
export function resolveElementVisibility(
  el: ElementVisibilityInput,
  vg: VisibilityGraphicsState,
  preds: VisibilityPredicates = {},
): ResolvedElementVisibility {
  if (!vg.showModel) return { visible: false, halftone: false };
  const cat = toVgCategory(el.category ?? el.type ?? "");
  const ov = cat ? vg.categoryOverrides[cat] : undefined;
  if (ov && ov.visible === false) return { visible: false, halftone: false };
  const tags = phaseTags(el);
  if (preds.phaseVisible && !preds.phaseVisible(tags)) {
    return { visible: false, halftone: false };
  }
  const optId = designOptionTag(el);
  if (preds.designOptionVisible && !preds.designOptionVisible(optId)) {
    return { visible: false, halftone: false };
  }
  const fx = resolveFilterEffects(el, vg.filters);
  if (fx.hide) return { visible: false, halftone: false };
  return {
    visible: true,
    halftone: !!ov?.halftone || fx.halftone,
    ...(resolveCategoryCut(ov) === "projection" ? { cut: "projection" as const } : {}),
    // Category transparency is carried on the result like a filter rule's;
    // the 3D visibility filter applies it (opacity), but no 2D generator
    // reads it yet (SceneEntity strokes have no opacity) — the VG dialog
    // labels the checkbox "3D only" for exactly that reason.
    ...(ov?.transparent || fx.transparent ? { transparent: true } : {}),
    // A filter's emphasize override paints the element it matched: the plan
    // generator stamps lineColor / lineWeight from here, so the emphasis
    // reaches the drawing through the same path the category overrides use.
    ...(fx.emphasizeColor || ov?.lineColor ? { lineColor: fx.emphasizeColor ?? ov?.lineColor } : {}),
    ...(ov?.surfaceColor ? { surfaceColor: ov.surfaceColor } : {}),
    ...(fx.emphasizeWeight != null || ov?.lineWeight != null
      ? { lineWeight: fx.emphasizeWeight ?? ov?.lineWeight }
      : {}),
  };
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
): boolean {
  return !!vg.showAnnotations && vg.categoryOverrides[category]?.visible !== false;
}
