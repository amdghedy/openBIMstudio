/**
 * VG "Filters" tab: pure edit helpers for a view-filter rule.
 *
 * Only actions the renderer really supports are offered: hide, halftone and
 * transparent (see resolveFilterEffects in ./vg-apply). Colour / pattern /
 * line-weight overrides are NOT drawn by the filter path, so they are not
 * exposed here. Pure and dependency-free so node tests can compile it.
 */

import type { ViewFilterRule } from "./types";

export type FilterAction = "hide" | "halftone" | "transparent";

export const FILTER_ACTIONS: ReadonlyArray<{ id: FilterAction; label: string }> = [
  { id: "hide", label: "Hide" },
  { id: "halftone", label: "Halftone" },
  { id: "transparent", label: "Transparent" },
];

export const FILTER_OPERATORS: ReadonlyArray<{ id: ViewFilterRule["operator"]; label: string }> = [
  { id: "equals", label: "equals" },
  { id: "notEquals", label: "does not equal" },
  { id: "contains", label: "contains" },
  { id: "greater", label: "greater than" },
  { id: "less", label: "less than" },
  { id: "exists", label: "exists" },
];

/** The action a rule performs when it matches. */
export function filterAction(r: ViewFilterRule): FilterAction {
  if (r.hide) return "hide";
  if (r.override?.halftone) return "halftone";
  if (r.override?.transparent) return "transparent";
  return "hide";
}

/** Returns a copy of the rule set to the given action (override cleared for hide). */
export function withFilterAction(r: ViewFilterRule, action: FilterAction): ViewFilterRule {
  const next: ViewFilterRule = { ...r, hide: action === "hide" };
  if (action === "hide") {
    delete next.override;
  } else {
    next.override = action === "halftone" ? { halftone: true } : { transparent: true };
  }
  return next;
}

export type FilterEditField = "name" | "category" | "parameter" | "operator" | "value" | "action";

/** Apply one edited field from the dialog; unknown operators / actions are ignored. */
export function patchFilterRule(r: ViewFilterRule, field: FilterEditField, raw: string): ViewFilterRule {
  switch (field) {
    case "name": return { ...r, name: raw.trim() || r.name };
    case "category": return { ...r, category: raw || "All" };
    case "parameter": return { ...r, parameter: raw.trim() };
    case "value": return { ...r, value: raw };
    case "operator":
      return FILTER_OPERATORS.some((o) => o.id === raw) ? { ...r, operator: raw as ViewFilterRule["operator"] } : r;
    case "action":
      return FILTER_ACTIONS.some((a) => a.id === raw) ? withFilterAction(r, raw as FilterAction) : r;
    default:
      return r;
  }
}
