/**
 * VG "Filters" tab: pure edit helpers for a view-filter rule.
 *
 * Actions offered: hide, halftone, transparent, and emphasize. Emphasize draws
 * the matching elements heavier and in a highlight colour, the opposite of
 * halftone: the filter lifts what it matches instead of dimming it.
 * Pure and dependency-free so node tests can compile it.
 */

import type { ViewFilterRule } from "./types";

export type FilterAction = "hide" | "halftone" | "transparent" | "emphasize";

/** The override an emphasize rule carries: heavier line, highlight colour. */
export const EMPHASIS_OVERRIDE = { lineWeight: 2.5, lineColor: "#b45309" } as const;

export const FILTER_ACTIONS: ReadonlyArray<{ id: FilterAction; label: string }> = [
  { id: "hide", label: "Hide" },
  { id: "halftone", label: "Halftone" },
  { id: "transparent", label: "Transparent" },
  { id: "emphasize", label: "Emphasize" },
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
  if (r.override?.lineWeight != null || r.override?.lineColor) return "emphasize";
  return "hide";
}

/** Returns a copy of the rule set to the given action (override cleared for hide). */
export function withFilterAction(r: ViewFilterRule, action: FilterAction): ViewFilterRule {
  const next: ViewFilterRule = { ...r, hide: action === "hide" };
  if (action === "hide") {
    delete next.override;
  } else if (action === "halftone") {
    next.override = { halftone: true };
  } else if (action === "transparent") {
    next.override = { transparent: true };
  } else {
    next.override = { ...EMPHASIS_OVERRIDE };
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
