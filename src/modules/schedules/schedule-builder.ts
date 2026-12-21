/**
 * Programmatic schedule builder.
 *
 * Turns a concise spec — { name, category, columns, grouping } — into a
 * full ScheduleDefinition. This is what the AI calls when it wants to
 * create a schedule. It resolves column keys against the standard set of
 * column templates and applies sensible defaults from the catalog.
 */
import {
  findCategory,
  CATEGORY_CATALOG,
  type CategoryEntry,
} from "./schedule-catalog";
import { saveSchedule, type StoredSchedule } from "./schedule-store";
import { isParamColumnKey, makeParamColumn, paramNameFromKey } from "./schedule-fields";
import type {
  ScheduleColumn,
  ScheduleDefinition,
  GroupLevel,
  ConditionalRule,
  ScheduleFilter,
  SortKey,
  ScheduleKind,
  KeyScheduleConfig,
  EmbeddedScheduleConfig,
  MaterialTakeoffConfig,
} from "./schedule-types";
import { sanitizeScheduleFilters } from "./schedule-editor";
import {
  keyScheduleColumns,
  materialTakeoffColumns,
  sanitizeEmbedded,
  sanitizeKeySchedule,
} from "./schedule-keys";

/* ═════════════════════════════════════════════════════════════════════════
   Standard column shapes
   ═════════════════════════════════════════════════════════════════════════ */
const COLUMN_TEMPLATES: Record<string, ScheduleColumn> = {
  mark: { key: "mark", header: "Mark", format: "text", width: 90 },
  name: { key: "name", header: "Name", format: "text", width: 200 },
  type: { key: "type", header: "Type", format: "text", width: 140 },
  level: { key: "level", header: "Level", format: "text", width: 110 },
  category: { key: "category", header: "Category", format: "text", width: 140 },
  width: { key: "width", header: "Width", format: "length", unit: "m", width: 75 },
  height: { key: "height", header: "Height", format: "length", unit: "m", width: 75 },
  depth: { key: "depth", header: "Depth", format: "length", unit: "m", width: 75 },
  thickness: { key: "thickness", header: "Thickness", format: "length", unit: "m", width: 85 },
  length: { key: "length", header: "Length", format: "length", unit: "m", width: 85 },
  area: { key: "area", header: "Area", format: "area", unit: "m²", width: 90 },
  volume: { key: "volume", header: "Volume", format: "volume", unit: "m³", width: 90 },
  elevation: { key: "elevation", header: "Elevation", format: "length", unit: "m", width: 90 },
  count: { key: "count", header: "Qty", format: "count", width: 65 },
  material: { key: "material", header: "Material", format: "text", width: 140 },
  image: {
    key: "image", header: "Image", format: "image", width: 90,
    help: "Element image/photo/thumbnail parameter (URL or data URL) — blank where the element carries none; prints on sheets (PNG/JPEG embed in PDF, other formats state the reference)",
  },
  fireRating: { key: "fireRating", header: "Fire rating", format: "text", width: 90 },
  panel: { key: "panel", header: "Panel", format: "text", width: 100 },
  glazing: { key: "glazing", header: "Glazing", format: "text", width: 100 },
  systemType: { key: "systemType", header: "System", format: "text", width: 120 },
  classification: {
    key: "classification", header: "Classification code", format: "text", width: 130,
    help: "Assigned industry classification code (UniFormat II / Uniclass 2015 EF / OmniClass Table 21) — empty when the element is uncoded",
  },
  classificationTitle: {
    key: "classificationTitle", header: "Classification title", format: "text", width: 180,
    help: "Published title of the assigned classification code",
  },
  classificationSystem: {
    key: "classificationSystem", header: "Classification system", format: "text", width: 150,
    help: "Which classification system the code comes from",
  },
  number: { key: "number", header: "Number", format: "text", width: 90 },
  department: { key: "department", header: "Department", format: "text", width: 130 },
  occupancy: { key: "occupancy", header: "Occupancy", format: "text", width: 130 },
  perimeter: { key: "perimeter", header: "Perimeter", format: "length", unit: "m", width: 95 },
  areaType: { key: "areaType", header: "Area type", format: "text", width: 110 },
  scheme: { key: "scheme", header: "Area scheme", format: "text", width: 130 },
  categoryBreakdown: {
    key: "categoryBreakdown", header: "Categories", format: "text", width: 180,
    help: "Material takeoff: element categories contributing to the material, with counts",
  },
  mass: {
    key: "mass", header: "Mass", format: "number", unit: "kg", width: 100,
    help: "Material takeoff: volume × library density — blank when density is unknown",
  },
  costItem: { key: "costItem", header: "Cost item", format: "text", width: 160 },
  unitRate: { key: "unitRate", header: "Rate", format: "currency", unit: "$", width: 90 },
  lineCost: { key: "lineCost", header: "Total", format: "currency", unit: "$", width: 110 },
};

export function getColumnTemplate(key: string): ScheduleColumn | null {
  if (COLUMN_TEMPLATES[key]) return { ...COLUMN_TEMPLATES[key] };
  // Arbitrary parameter field ("param:<name>", Batch 7 Wave 1).
  if (isParamColumnKey(key)) return makeParamColumn(paramNameFromKey(key));
  return null;
}

/**
 * Canonical category key for a user/AI-supplied name: exact catalog
 * match first (so IFCWALLSTANDARDCASE is not swallowed by IFCWALL),
 * then the catalog's prefix lookup (so "area" finds AREAS), else the
 * upper-cased name as-is — an unknown category then honestly matches
 * nothing at generation instead of being silently remapped.
 */
export function canonicalScheduleCategory(name: string): string {
  const upper = name.trim().toUpperCase();
  const exact = CATEGORY_CATALOG.find((c) => c.ifc === upper);
  if (exact) return exact.ifc;
  return findCategory(upper)?.ifc ?? upper;
}

export function listColumnTemplates(): ScheduleColumn[] {
  return Object.values(COLUMN_TEMPLATES).map((c) => ({ ...c }));
}

/* ═════════════════════════════════════════════════════════════════════════
   Spec → definition
   ═════════════════════════════════════════════════════════════════════════ */
export interface ScheduleSpec {
  name: string;
  /** Single category (IFC name / "AREAS") or null for all elements. */
  category?: string | null;
  /**
   * Multi-category schedule: rows matching ANY listed category.
   * Non-empty wins over `category`. Column keys may include
   * arbitrary parameter fields as "param:<name>".
   */
  categories?: string[];
  /** Column keys in order. If omitted, uses the catalog default for the category. */
  columns?: string[];
  /** Extra column objects appended after the keys. */
  extraColumns?: ScheduleColumn[];
  /** Grouping column keys, top to bottom. */
  grouping?: string[];
  sortBy?: string;
  sortKeys?: SortKey[];
  /** Legacy name: conditional-formatting rules, not row filters. */
  filters?: ConditionalRule[];
  /** Row filters (AND semantics) — see ScheduleFilter. Malformed
   *  entries are dropped, never half-applied. */
  scheduleFilters?: ScheduleFilter[];
  /** Whether to compute live quantities for each row. */
  useLiveQuantities?: boolean;
  /** Whether to compute cost columns for each row. */
  useCostData?: boolean;
  showTotals?: boolean;
  description?: string;
  /**
   * Schedule kind (Batch 7 Wave 3). "key" needs keySchedule
   * (key parameter + driven fields; keys may start empty), "material"
   * is a material takeoff. A kind whose config is missing/malformed
   * falls back to a standard schedule rather than building a broken
   * definition. Embedded sub-schedules attach to standard schedules.
   */
  kind?: ScheduleKind;
  keySchedule?: KeyScheduleConfig;
  embedded?: EmbeddedScheduleConfig;
  materialTakeoff?: MaterialTakeoffConfig;
}

export function buildSchedule(spec: ScheduleSpec): ScheduleDefinition {
  // Multi-category (Batch 7 Wave 1): `categories` was declared on the
  // spec for years and silently ignored — the definition kept only
  // the single category, so a "walls + doors" request produced an
  // all-elements schedule. It is honoured now: a non-empty list is
  // canonicalised, de-duplicated and stored on the definition, with
  // `category` mirroring its first entry for older readers.
  const categories = spec.categories?.length
    ? [...new Set(spec.categories.map(canonicalScheduleCategory).filter(Boolean))]
    : undefined;
  const multi = !!categories && categories.length > 1;
  const single = categories?.length
    ? categories[0]
    : spec.category
      ? canonicalScheduleCategory(spec.category)
      : null;
  const cat: CategoryEntry | undefined = single
    ? CATEGORY_CATALOG.find((c) => c.ifc === single)
    : undefined;

  // Kind (Batch 7 Wave 3): a key schedule without a usable key
  // config is not built as one — it falls back to standard rather
  // than persisting a definition that renders meaningless rows.
  const keySchedule =
    spec.kind === "key" ? sanitizeKeySchedule(spec.keySchedule) : undefined;
  const kind: ScheduleKind =
    spec.kind === "key" && keySchedule
      ? "key"
      : spec.kind === "material"
        ? "material"
        : "standard";
  const embedded =
    kind === "standard" ? sanitizeEmbedded(spec.embedded) : undefined;

  // Resolve columns — explicit > multi-category set > catalog
  // default > generic fallback. A multi-category schedule leads with
  // the Category column: without it rows from different categories
  // are indistinguishable, which is the point of the schedule type.
  const columnKeys =
    spec.columns && spec.columns.length
      ? spec.columns
      : multi
        ? ["category", "mark", "type", "level", "area", "volume", "count"]
        : cat?.defaultColumns ?? ["type", "level", "count"];

  const columns: ScheduleColumn[] = [];
  for (const key of columnKeys) {
    if (columns.some((c) => c.key === key)) continue;
    const tpl = getColumnTemplate(key);
    if (tpl) columns.push(tpl);
    else
      columns.push({
        key,
        header: key.charAt(0).toUpperCase() + key.slice(1),
        format: "text",
        width: 120,
      });
  }
  if (spec.extraColumns) {
    for (const col of spec.extraColumns) {
      if (!columns.some((c) => c.key === col.key)) columns.push(col);
    }
  }
  // Key/material kinds have their own column sets unless the caller
  // named columns explicitly.
  const finalColumns =
    spec.columns?.length
      ? columns
      : kind === "key" && keySchedule
        ? keyScheduleColumns(keySchedule)
        : kind === "material"
          ? materialTakeoffColumns()
          : columns;

  // Grouping — explicit > multi-category (by category) > catalog default.
  // Key/material rows are already aggregates; no default grouping.
  const groupingKeys =
    spec.grouping ??
    (kind !== "standard" ? [] : multi ? ["category"] : cat?.defaultGrouping ?? []);
  const grouping: GroupLevel[] = groupingKeys.map((key) => ({
    key,
    subtotal: true,
  }));

  // Sort — explicit > multi-category (category) > catalog default
  const sortBy = spec.sortBy ?? (multi ? "category" : cat?.defaultSort ?? "type");

  const labels = categories
    ?.map((c) => CATEGORY_CATALOG.find((e) => e.ifc === c)?.label ?? c)
    .join(" + ");

  return {
    id: `sch-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name: spec.name,
    description:
      spec.description ??
      (multi
        ? `Multi-category schedule: ${labels}`
        : `Schedule for ${cat?.label ?? single ?? "all categories"}`),
    category: single,
    ...(categories?.length ? { categories } : {}),
    levelName: null,
    columns: finalColumns,
    ...(kind !== "standard" ? { kind } : {}),
    ...(kind === "key" && keySchedule ? { keySchedule } : {}),
    ...(embedded ? { embedded } : {}),
    ...(kind === "material"
      ? { materialTakeoff: { includeLayers: spec.materialTakeoff?.includeLayers === true } }
      : {}),
    grouping: grouping.length ? grouping : undefined,
    sortBy,
    sortKeys: spec.sortKeys,
    conditionalFormatting: spec.filters,
    ...(sanitizeScheduleFilters(spec.scheduleFilters)
      ? { filters: sanitizeScheduleFilters(spec.scheduleFilters) }
      : {}),
    useLiveQuantities: spec.useLiveQuantities ?? true,
    useCostData: spec.useCostData ?? true,
    showTotals: spec.showTotals ?? true,
    updatedAt: Date.now(),
  };
}

/** Build and persist in one call. */
export function buildAndSaveSchedule(spec: ScheduleSpec): StoredSchedule {
  const def = buildSchedule(spec);
  return saveSchedule(def);
}

/* ═════════════════════════════════════════════════════════════════════════
   AI-friendly helpers
   ═════════════════════════════════════════════════════════════════════════ */
export function availableColumnKeys(): string[] {
  return Object.keys(COLUMN_TEMPLATES);
}

export function availableCategories(): { ifc: string; label: string; discipline: string }[] {
  return CATEGORY_CATALOG.map((c) => ({
    ifc: c.ifc,
    label: c.label,
    discipline: c.discipline,
  }));
}