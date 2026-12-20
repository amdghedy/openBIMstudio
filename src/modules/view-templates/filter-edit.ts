/**
 * VG "Filters" tab: pure edit helpers for view filters (Wave 4).
 *
 * The four fixed actions of the legacy tab — hide, halftone,
 * transparent, emphasize — survive as presets over the now-editable
 * graphic override: choosing one sets the override fields, and every
 * field stays individually editable afterwards (line colour/weight/
 * pattern, cut fields, surface/cut fill, transparency, halftone).
 * Pure and dependency-free so node tests can compile it.
 */

import type {
  FilterOperator, GraphicOverride, NamedViewFilter, ViewFilterRule,
} from "./types";

export type FilterAction = "hide" | "halftone" | "transparent" | "emphasize";

/** The override an emphasize filter carries: heavier line, highlight colour. */
export const EMPHASIS_OVERRIDE = { lineWeight: 2.5, lineColor: "#b45309" } as const;

export const FILTER_ACTIONS: ReadonlyArray<{ id: FilterAction; label: string }> = [
  { id: "hide", label: "Hide" },
  { id: "halftone", label: "Halftone" },
  { id: "transparent", label: "Transparent" },
  { id: "emphasize", label: "Emphasize" },
];

export const FILTER_OPERATORS: ReadonlyArray<{ id: FilterOperator; label: string }> = [
  { id: "equals", label: "equals" },
  { id: "notEquals", label: "does not equal" },
  { id: "contains", label: "contains" },
  { id: "notContains", label: "does not contain" },
  { id: "beginsWith", label: "begins with" },
  { id: "endsWith", label: "ends with" },
  { id: "greater", label: "greater than" },
  { id: "greaterOrEqual", label: "greater than or equal" },
  { id: "less", label: "less than" },
  { id: "lessOrEqual", label: "less than or equal" },
  { id: "exists", label: "has a value" },
  { id: "notExists", label: "has no value" },
];

/** The preset override for an action (hide is visible=false). */
export function filterActionOverride(action: FilterAction): GraphicOverride {
  switch (action) {
    case "hide": return { visible: false };
    case "halftone": return { halftone: true };
    case "transparent": return { transparent: true };
    case "emphasize": return { ...EMPHASIS_OVERRIDE };
  }
}

/**
 * The preset an override most resembles, for labelling. A custom
 * override (fields beyond a preset) reports the closest preset;
 * the editor shows the fields themselves, so nothing is hidden.
 */
export function overrideAction(ov: GraphicOverride | null | undefined): FilterAction {
  if (!ov || ov.visible === false) return "hide";
  if (ov.halftone) return "halftone";
  if (ov.transparent || (ov.transparency ?? 0) > 0) return "transparent";
  if (ov.lineWeight != null || ov.lineColor) return "emphasize";
  return "hide";
}

/** One-line summary of a filter for list rows. */
export function filterSummary(f: NamedViewFilter): string {
  const cats = f.categories.length ? f.categories.join(", ") : "All categories";
  const rules = f.rules.length
    ? f.rules.map((r) => {
      const op = FILTER_OPERATORS.find((o) => o.id === r.operator)?.label ?? r.operator;
      return r.operator === "exists" || r.operator === "notExists"
        ? `${r.parameter} ${op}`
        : `${r.parameter} ${op} ${String(r.value)}`;
    }).join(f.ruleLogic === "or" ? " OR " : " AND ")
    : "no rules";
  return `${cats} · ${rules}`;
}

/* ── Legacy per-view rule helpers (pre-Wave-4 shape) ─────────────── */

/** The action a legacy rule performs when it matches. */
export function filterAction(r: ViewFilterRule): FilterAction {
  if (r.hide) return "hide";
  return overrideAction(r.override);
}

/** Returns a copy of the legacy rule set to the given action. */
export function withFilterAction(r: ViewFilterRule, action: FilterAction): ViewFilterRule {
  const next: ViewFilterRule = { ...r, hide: action === "hide" };
  if (action === "hide") {
    delete next.override;
  } else {
    next.override = filterActionOverride(action);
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
      return FILTER_OPERATORS.some((o) => o.id === raw) ? { ...r, operator: raw as FilterOperator } : r;
    case "action":
      return FILTER_ACTIONS.some((a) => a.id === raw) ? withFilterAction(r, raw as FilterAction) : r;
    default:
      return r;
  }
}
