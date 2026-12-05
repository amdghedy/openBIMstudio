/**
 * Visibility/Graphics resolution shared by the section and elevation generators.
 *
 * Mirrors what the plan generator does: the view's effective VG (template + local overrides) plus the
 * phase / design-option stores decide whether an element draws and whether it draws halftone, including
 * VG "Filters" rules (hide / halftone by parameter value). With no template, no overrides and no filters
 * this resolves to "everything visible, nothing halftone", so existing views render exactly as before.
 */
import type { ViewDef } from "../types";
import type { SceneEntity } from "../scene";
import { viewTemplatesStore } from "../../view-templates/view-templates-store";
import { lineWeightToPt, resolveElementVisibility, type ElementVisibilityInput, type ResolvedElementVisibility } from "../../view-templates/vg-apply";
import { phasesStore } from "../../phases/phases";
import { designOptionsStore } from "../../design-options/design-options";

export const HALFTONE_COLOR = "#9ca3af";
export const HALFTONE_WIDTH_PT = 0.15;

export function buildVisibilityResolver(def: ViewDef): (el: ElementVisibilityInput) => ResolvedElementVisibility {
  const vg = viewTemplatesStore.getEffectiveVg(def.id, def.templateId ?? null);
  const cache = new Map<string, ResolvedElementVisibility>();
  return (el) => {
    let r = cache.get(el.id);
    if (!r) {
      r = resolveElementVisibility(el, vg, {
        phaseVisible: (a) => phasesStore.isVisible(a),
        designOptionVisible: (id) => designOptionsStore.isVisible(id),
      });
      cache.set(el.id, r);
    }
    return r;
  };
}

/**
 * Restyle entities with the view's category graphic overrides: projection line
 * colour, surface colour and line weight. Elements with no override come back
 * untouched (the same array, no copies), so views that use no overrides render
 * exactly as before. Applied before halftone, which still wins: a halftoned
 * element draws grey and thin whatever colour its category asks for.
 */
export function applyGraphicOverride(
  list: SceneEntity[],
  v: { lineColor?: string | null; surfaceColor?: string | null; lineWeight?: number | null },
): SceneEntity[] {
  const color = v.lineColor ?? null;
  const surf = v.surfaceColor ?? null;
  const pt = lineWeightToPt(v.lineWeight ?? null);
  if (!color && !surf && pt === null) return list;
  return list.map((e): SceneEntity => {
    switch (e.kind) {
      case "line": case "arc":
        return { ...e, stroke: { ...e.stroke, ...(color ? { color } : {}), ...(pt !== null ? { widthPt: pt } : {}) } };
      case "polyline": case "circle":
        return {
          ...e,
          stroke: { ...e.stroke, ...(color ? { color } : {}), ...(pt !== null ? { widthPt: pt } : {}) },
          ...(surf && e.fill ? { fill: { ...e.fill, color: surf } } : {}),
        };
      case "hatch":
        return surf ? { ...e, color: surf } : e;
      default:
        return e;
    }
  });
}

/** Restyle entities produced for a halftone element: light grey thin strokes, faded fills. New objects; input untouched. */
export function halftoneEntities(list: SceneEntity[]): SceneEntity[] {
  return list.map((e): SceneEntity => {
    switch (e.kind) {
      case "line": case "arc":
        return { ...e, stroke: { color: HALFTONE_COLOR, widthPt: HALFTONE_WIDTH_PT, dash: null } };
      case "polyline": case "circle":
        return { ...e, stroke: { color: HALFTONE_COLOR, widthPt: HALFTONE_WIDTH_PT, dash: null }, ...(e.fill ? { fill: { ...e.fill, opacity: Math.min(e.fill.opacity ?? 1, 0.35) } } : {}) };
      case "hatch":
        return { ...e, color: HALFTONE_COLOR };
      default:
        return e;
    }
  });
}
