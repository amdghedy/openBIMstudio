/**
 * View Filters — the named-filter registry (Batch 4 Wave 4).
 *
 * This module used to be a dead parallel system: multi-category
 * AND-rules with a full graphics override, persisted in the project,
 * that no renderer consumed and whose category vocabulary ("walls",
 * "beams") matched nothing the VG dialog wrote. Wave 4 absorbs it as
 * the real thing: the project-persisted registry of named, reusable
 * filters that views and templates apply (VisibilityGraphicsState.
 * appliedFilters, in priority order) and every 2D generator plus the
 * 3D visibility bridge evaluate through vg-apply. The legacy API
 * surface (createViewFilter / addFilterToView / matchesFilter / …)
 * is kept as a shim over the registry so existing consumers — the
 * View Tools Manager, ctx.features.viewFilters, saved projects —
 * keep working, now with a renderer behind them.
 *
 * Category ids are canonical VG ids ("Walls"); legacy lowercase
 * vocabulary is mapped through toVgCategory on the way in.
 */

import { notifyModuleStateChanged } from "../projects/module-state";
import { toVgCategory } from "../view-templates/category-map";
import {
  cleanGraphicOverride,
  type AppliedViewFilter,
  type FilterCondition,
  type FilterOperator,
  type GraphicOverride,
  type NamedViewFilter,
  type ViewFilterRule,
} from "../view-templates/types";

export type { AppliedViewFilter, FilterCondition, GraphicOverride, NamedViewFilter };
/** The registry's filter record (was the dead system's ViewFilter). */
export type ViewFilter = NamedViewFilter;

/** Legacy category vocabulary, still accepted on input. */
export type FilterCategory = "walls" | "doors" | "windows" | "floors" | "roofs" | "columns" | "beams" | "ducts" | "pipes" | "conduits" | "cable-trays" | "furniture" | "planting" | "rooms";

/** Legacy rule shape (operator spelled with hyphens, "between"). */
export interface FilterRule {
  parameter: string;
  operator: "equals" | "not-equals" | "greater" | "less" | "contains" | "between";
  value: string | number;
  upper?: number;
}

/** Legacy override shape (numeric colours, always-complete fields). */
export interface GraphicsOverride {
  projectionColor: number | null;
  cutColor: number | null;
  lineWeight: number;
  surfacePattern: string | null;
  cutPattern: string | null;
  transparency: number;
  halftone: boolean;
  visible: boolean;
}

export interface ViewFilterBinding {
  viewId: string;
  /** Ordered list of filter IDs (priority order, later wins). */
  filterIds: string[];
  enabled: Record<string, boolean>;
}

/**
 * Where applied-filter lists actually live: each view's local VG in
 * the view-templates store. That store registers this sink (it
 * imports this registry for legacy migration, so the registry must
 * not import it back). Without a sink — node tests, early boot —
 * bindings are held in the mirror map below and flushed into views
 * when the sink registers.
 */
export interface FilterApplicationSink {
  /** Replace a view's applied list; false when the view's template controls filters. */
  apply(viewId: string, applied: AppliedViewFilter[]): boolean;
  /** A view's current applied list, or null when unknown. */
  read(viewId: string): AppliedViewFilter[] | null;
  /** Drop a deleted filter from every view and template. */
  removeEverywhere(filterId: string): void;
  /** Filter ids the current views/templates apply. Project restore
   *  runs documentation (which migrates legacy per-view rules into
   *  this registry) BEFORE module state; import must not wipe the
   *  just-migrated definitions the restored views reference. */
  referencedIds?(): string[];
}

let sink: FilterApplicationSink | null = null;

export function registerFilterApplicationSink(next: FilterApplicationSink | null): void {
  sink = next;
  if (!sink) return;
  // Flush bindings recorded before the store existed (legacy project
  // restore order, standalone API use) into the views they name.
  for (const b of [...viewBindings.values()]) {
    if (!b.filterIds.length) continue;
    const applied = b.filterIds.map((filterId) => ({
      filterId, enabled: b.enabled[filterId] !== false, visible: true,
    }));
    if (sink.apply(b.viewId, applied)) viewBindings.delete(b.viewId);
  }
}

const filterRegistry = new Map<string, NamedViewFilter>();
const viewBindings = new Map<string, ViewFilterBinding>();
let counter = 0;

function changed(): void {
  notifyModuleStateChanged();
  // A definition edit restyles every view applying the filter.
  try {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent("obs:vg-changed", { detail: {} }));
    }
  } catch { /* non-browser runtime */ }
}

const OPERATORS: FilterOperator[] = [
  "equals", "notEquals", "contains", "notContains", "beginsWith", "endsWith",
  "greater", "less", "greaterOrEqual", "lessOrEqual", "exists", "notExists",
];

function cleanCondition(raw: unknown): FilterCondition | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.parameter !== "string" || !r.parameter.trim()) return null;
  // Legacy operator spellings.
  const opRaw = String(r.operator ?? "equals")
    .replace("not-equals", "notEquals");
  if (opRaw === "between") {
    // "between" was two bounds in one rule; the condition model
    // expresses it as a greaterOrEqual + lessOrEqual pair, expanded
    // by the caller (see cleanConditions).
    return null;
  }
  const operator = OPERATORS.includes(opRaw as FilterOperator)
    ? (opRaw as FilterOperator) : "equals";
  const value = typeof r.value === "string" || typeof r.value === "number"
    || typeof r.value === "boolean" ? r.value : "";
  return { parameter: r.parameter.trim(), operator, value };
}

function cleanConditions(raw: unknown): FilterCondition[] {
  if (!Array.isArray(raw)) return [];
  const out: FilterCondition[] = [];
  for (const entry of raw) {
    const r = entry as Record<string, unknown> | null;
    if (r && r.operator === "between" && typeof r.parameter === "string") {
      out.push({ parameter: r.parameter, operator: "greaterOrEqual", value: (r.value as string | number) ?? "" });
      if (typeof r.upper === "number") {
        out.push({ parameter: r.parameter, operator: "lessOrEqual", value: r.upper });
      }
      continue;
    }
    const c = cleanCondition(entry);
    if (c) out.push(c);
  }
  return out;
}

function hexColor(n: number): string {
  return `#${(n >>> 0).toString(16).padStart(6, "0").slice(-6)}`;
}

/** Legacy complete override → tri-state GraphicOverride. The legacy
 *  defaults (red, weight 3) were always present, so a stored legacy
 *  override cannot say which fields the user meant; every field it
 *  carries is honoured, as the dead system would have painted it. */
function legacyOverrideToGraphic(raw: unknown): GraphicOverride {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const o = raw as Record<string, unknown>;
  const out: GraphicOverride = {};
  if (typeof o.projectionColor === "number") out.lineColor = hexColor(o.projectionColor);
  if (typeof o.cutColor === "number") out.cutLineColor = hexColor(o.cutColor);
  if (typeof o.lineWeight === "number" && Number.isFinite(o.lineWeight)) {
    out.lineWeight = Math.min(16, Math.max(1, o.lineWeight));
  }
  if (typeof o.surfacePattern === "string" && o.surfacePattern) out.surfacePattern = o.surfacePattern;
  if (typeof o.cutPattern === "string" && o.cutPattern) out.cutPattern = o.cutPattern;
  if (typeof o.transparency === "number" && o.transparency > 0) {
    out.transparency = Math.min(100, o.transparency);
  }
  if (o.halftone === true) out.halftone = true;
  if (o.visible === false) out.visible = false;
  return out;
}

/**
 * Validate/normalise a filter record from any source: the current
 * shape, the legacy dead-system shape, or a hand-built partial.
 * Categories canonicalise to VG ids ("walls" → "Walls", "beams" →
 * "StructuralFraming", unknown words pass through as custom keys).
 */
/** The absorbed module's category vocabulary → VG categories. Most
 *  plural ids ("walls", "doors") canonicalise by case; these do not. */
const LEGACY_CATEGORY_MAP: Record<string, string> = {
  beams: "StructuralFraming",
  "cable-trays": "CableTrays",
  furniture: "GenericModels",
  planting: "Site",
};

export function canonicalFilterCategory(category: string): string {
  return LEGACY_CATEGORY_MAP[category.trim().toLowerCase()]
    ?? toVgCategory(category);
}

export function normalizeNamedFilter(raw: unknown): NamedViewFilter | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const f = raw as Record<string, unknown>;
  if (typeof f.id !== "string" || !f.id) return null;
  if (typeof f.name !== "string" || !f.name.trim()) return null;
  const categories = (Array.isArray(f.categories) ? f.categories : [])
    .map((c) => canonicalFilterCategory(String(c)))
    .filter((c) => c && c !== "All");
  const override = f.override !== undefined
    ? (cleanGraphicOverride(f.override) ?? {})
    : legacyOverrideToGraphic(f.overrides);
  return {
    id: f.id,
    name: f.name.trim(),
    categories: [...new Set(categories)],
    rules: cleanConditions(f.rules),
    ruleLogic: f.ruleLogic === "or" ? "or" : "and",
    override,
  };
}

/** Snapshot for the project document. */
export function exportViewFiltersState(): { filters: NamedViewFilter[]; bindings: ViewFilterBinding[] } {
  return JSON.parse(JSON.stringify({
    filters: [...filterRegistry.values()],
    bindings: [...viewBindings.values()],
  }));
}

/**
 * Replace the registry from a saved snapshot (current or legacy
 * shape; invalid entries skipped). Legacy bindings are applied to
 * their views through the sink when one is registered, else held
 * for the flush on registration.
 */
export function importViewFiltersState(data: unknown): void {
  // Preserve definitions the restored documentation references but
  // the snapshot does not carry — legacy per-view rules migrated
  // during documentation restore, which runs before module state.
  // Unreferenced entries still die, so a previous project's filters
  // cannot leak into this one.
  const referenced = new Set(sink?.referencedIds?.() ?? []);
  const preserved = [...filterRegistry.values()]
    .filter((f) => referenced.has(f.id));
  filterRegistry.clear();
  viewBindings.clear();
  counter = 0;
  const d = data as { filters?: unknown; bindings?: unknown } | null;
  if (!d || typeof d !== "object") {
    for (const f of preserved) filterRegistry.set(f.id, f);
    return;
  }
  for (const raw of Array.isArray(d.filters) ? d.filters : []) {
    const f = normalizeNamedFilter(raw);
    if (!f) continue;
    filterRegistry.set(f.id, f);
    const n = Number(/(\d+)$/.exec(f.id)?.[1] ?? 0);
    if (n > counter) counter = n;
  }
  for (const f of preserved) {
    if (!filterRegistry.has(f.id)) filterRegistry.set(f.id, f);
  }
  for (const raw of Array.isArray(d.bindings) ? d.bindings : []) {
    const b = raw as Partial<ViewFilterBinding> | null;
    if (!b || typeof b.viewId !== "string") continue;
    const ids = (Array.isArray(b.filterIds) ? b.filterIds : [])
      .map(String).filter((id) => filterRegistry.has(id));
    if (!ids.length) continue;
    const enabled: Record<string, boolean> = {};
    for (const id of ids) enabled[id] = b.enabled?.[id] !== false;
    viewBindings.set(b.viewId, { viewId: b.viewId, filterIds: ids, enabled });
  }
  if (sink) {
    for (const b of [...viewBindings.values()]) {
      const applied = b.filterIds.map((filterId) => ({
        filterId, enabled: b.enabled[filterId] !== false, visible: true,
      }));
      if (sink.apply(b.viewId, applied)) viewBindings.delete(b.viewId);
    }
  }
}

export interface CreateViewFilterInput {
  id?: string;
  name?: string;
  categories?: string[];
  rules?: Array<FilterCondition | FilterRule>;
  ruleLogic?: "and" | "or";
  override?: GraphicOverride;
  /** Legacy complete override, converted. */
  overrides?: Partial<GraphicsOverride>;
}

/** Create a named filter in the registry. */
export function createViewFilter(input: CreateViewFilterInput = {}): NamedViewFilter {
  const id = input.id && !filterRegistry.has(input.id)
    ? input.id : `vf-${++counter}`;
  const filter = normalizeNamedFilter({
    id,
    name: input.name ?? `Filter ${counter || 1}`,
    categories: input.categories ?? [],
    rules: input.rules ?? [],
    ruleLogic: input.ruleLogic ?? "and",
    ...(input.override !== undefined
      ? { override: input.override }
      : { overrides: input.overrides }),
  }) ?? {
    id, name: input.name ?? "Filter", categories: [], rules: [],
    ruleLogic: "and" as const, override: {},
  };
  filterRegistry.set(id, filter);
  changed();
  return filter;
}

/** Update a filter definition; every applying view restyles. */
export function updateViewFilter(
  id: string,
  patch: Partial<Omit<NamedViewFilter, "id">>,
): NamedViewFilter | null {
  const cur = filterRegistry.get(id);
  if (!cur) return null;
  const next = normalizeNamedFilter({ ...cur, ...patch, id });
  if (!next) return null;
  filterRegistry.set(id, next);
  changed();
  return next;
}

/** List all filters, name order. */
export function listViewFilters(): NamedViewFilter[] {
  return [...filterRegistry.values()]
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Get a filter by ID. */
export function getViewFilter(id: string): NamedViewFilter | undefined {
  return filterRegistry.get(id);
}

/** Delete a filter and remove it from every view/template applying it. */
export function deleteViewFilter(id: string): boolean {
  const ok = filterRegistry.delete(id);
  if (!ok) return false;
  for (const binding of viewBindings.values()) {
    binding.filterIds = binding.filterIds.filter((f) => f !== id);
    delete binding.enabled[id];
  }
  try { sink?.removeEverywhere(id); } catch { /* dangling entries are skipped at resolve */ }
  changed();
  return true;
}

/** A view's applied list through the sink, else the mirror binding. */
function appliedForView(viewId: string): AppliedViewFilter[] {
  const fromSink = sink?.read(viewId);
  if (fromSink) return fromSink;
  const b = viewBindings.get(viewId);
  return (b?.filterIds ?? []).map((filterId) => ({
    filterId, enabled: b!.enabled[filterId] !== false, visible: true,
  }));
}

function writeApplied(viewId: string, applied: AppliedViewFilter[]): boolean {
  if (sink) return sink.apply(viewId, applied);
  viewBindings.set(viewId, {
    viewId,
    filterIds: applied.map((a) => a.filterId),
    enabled: Object.fromEntries(applied.map((a) => [a.filterId, a.enabled])),
  });
  notifyModuleStateChanged();
  return true;
}

/** Get the binding for a view (legacy shape over the applied list). */
export function getViewBinding(viewId: string): ViewFilterBinding {
  const applied = appliedForView(viewId);
  return {
    viewId,
    filterIds: applied.map((a) => a.filterId),
    enabled: Object.fromEntries(applied.map((a) => [a.filterId, a.enabled])),
  };
}

/**
 * Apply a filter to a view (appended at lowest priority — the end of
 * the list, so it wins per field over earlier applications; reorder
 * in the VG dialog). False when the filter does not exist or the
 * view's template controls filters.
 */
export function addFilterToView(viewId: string, filterId: string, enabled = true): boolean {
  if (!filterRegistry.has(filterId)) return false;
  const applied = appliedForView(viewId);
  const existing = applied.find((a) => a.filterId === filterId);
  if (existing) existing.enabled = enabled;
  else applied.push({ filterId, enabled, visible: true });
  return writeApplied(viewId, applied);
}

/** Remove a filter application from a view. */
export function removeFilterFromView(viewId: string, filterId: string): boolean {
  const applied = appliedForView(viewId);
  const next = applied.filter((a) => a.filterId !== filterId);
  if (next.length === applied.length) return false;
  return writeApplied(viewId, next);
}

/** Toggle a filter application's enable state in a view. */
export function toggleFilterInView(viewId: string, filterId: string): boolean {
  const applied = appliedForView(viewId);
  const entry = applied.find((a) => a.filterId === filterId);
  if (!entry) return false;
  entry.enabled = !entry.enabled;
  return writeApplied(viewId, applied) ? entry.enabled : false;
}

/**
 * Migrate legacy per-view rules into named filters + applied
 * entries, losslessly: name, category, parameter, operator, value,
 * enabled, hide and the override all carry over (hide becomes
 * override.visible=false, which is what it always meant). Ids are
 * derived from the rule id so migrating the same rule from several
 * views (a template and its views, a reopened file) yields one
 * registry entry; a same-id rule with different content gets a
 * suffixed id rather than silently merging two different filters.
 */
export function migrateLegacyFilterRules(
  rules: ReadonlyArray<ViewFilterRule> | undefined,
): AppliedViewFilter[] {
  const out: AppliedViewFilter[] = [];
  for (const rule of rules ?? []) {
    if (!rule || typeof rule !== "object") continue;
    const override: GraphicOverride = { ...(cleanGraphicOverride(rule.override) ?? {}) };
    if (rule.hide) override.visible = false;
    const candidate: NamedViewFilter = {
      id: `vf-${String(rule.id || "legacy")}`,
      name: String(rule.name || "Filter"),
      categories: !rule.category || rule.category === "All"
        ? [] : [toVgCategory(rule.category)],
      rules: rule.parameter
        ? [{ parameter: rule.parameter, operator: rule.operator, value: rule.value }]
        : [],
      ruleLogic: "and",
      override,
    };
    let id = candidate.id;
    const same = (a: NamedViewFilter, b: NamedViewFilter) =>
      JSON.stringify({ ...a, id: "" }) === JSON.stringify({ ...b, id: "" });
    for (let n = 2; filterRegistry.has(id)
      && !same(filterRegistry.get(id)!, candidate); n++) {
      id = `${candidate.id}-${n}`;
    }
    if (!filterRegistry.has(id)) {
      filterRegistry.set(id, { ...candidate, id });
    }
    out.push({ filterId: id, enabled: rule.enabled !== false, visible: true });
  }
  return out;
}

/**
 * Evaluate one condition against a parameter bag (legacy shim;
 * renderers use vg-apply's element-aware matcher). Case-insensitive
 * text, numeric comparison where both sides parse.
 */
export function evaluateRule(
  rule: FilterRule | FilterCondition,
  params: Record<string, string | number>,
): boolean {
  const key = Object.keys(params).find(
    (k) => k.toLowerCase() === rule.parameter.toLowerCase(),
  );
  const actual = key === undefined ? undefined : params[key];
  const present = actual !== undefined && actual !== null && String(actual) !== "";
  const op = String(rule.operator).replace("not-equals", "notEquals");
  if (op === "exists") return present;
  if (op === "notExists") return !present;
  if (!present) return false;
  const a = String(actual).trim().toLowerCase();
  const b = String(rule.value ?? "").trim().toLowerCase();
  const numEq = a !== "" && b !== ""
    && Number.isFinite(Number(a)) && Number.isFinite(Number(b))
    && Number(a) === Number(b);
  switch (op) {
    case "equals": return a === b || numEq;
    case "notEquals": return !(a === b || numEq);
    case "contains": return a.includes(b);
    case "notContains": return !a.includes(b);
    case "beginsWith": return a.startsWith(b);
    case "endsWith": return a.endsWith(b);
    case "greater": case "less": case "greaterOrEqual": case "lessOrEqual": {
      const x = Number(actual), y = Number(rule.value);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      return op === "greater" ? x > y
        : op === "less" ? x < y
        : op === "greaterOrEqual" ? x >= y : x <= y;
    }
    case "between": {
      const upper = (rule as FilterRule).upper;
      const x = Number(actual), y = Number(rule.value);
      return Number.isFinite(x) && Number.isFinite(y)
        && upper !== undefined && x >= y && x <= upper;
    }
    default: return false;
  }
}

/** Test whether an element (category + parameter bag) matches a filter. */
export function matchesFilter(
  filter: NamedViewFilter,
  category: string,
  params: Record<string, string | number>,
): boolean {
  if (filter.categories.length
    && !filter.categories.includes(canonicalFilterCategory(category))) return false;
  if (!filter.rules.length) return true;
  return filter.ruleLogic === "or"
    ? filter.rules.some((r) => evaluateRule(r, params))
    : filter.rules.every((r) => evaluateRule(r, params));
}

/**
 * The merged graphic override a view's applied filters give an
 * element (priority order, later wins per field), or null when no
 * enabled filter matches. Renderers resolve through vg-apply; this
 * is the parameter-bag form for API consumers.
 */
export function resolveOverride(
  viewId: string,
  category: string,
  params: Record<string, string | number>,
): GraphicOverride | null {
  let out: GraphicOverride | null = null;
  for (const applied of appliedForView(viewId)) {
    if (!applied.enabled) continue;
    const filter = filterRegistry.get(applied.filterId);
    if (!filter || !matchesFilter(filter, category, params)) continue;
    out = {
      ...(out ?? {}), ...filter.override, ...(applied.override ?? {}),
      ...(applied.visible === false ? { visible: false } : {}),
    };
  }
  return out;
}

/** Clear all registries (used in tests). */
export function resetViewFilters(): void {
  filterRegistry.clear();
  viewBindings.clear();
  counter = 0;
}
