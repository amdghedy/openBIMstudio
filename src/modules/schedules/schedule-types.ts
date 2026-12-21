/** Schedule types — v2 with grouping, formulas, formatting, snapshots. */

export type ScheduleSource = "authored" | "ifc" | "mixed";

export type ColumnFormat =
  | "text"
  | "number"
  | "length"
  | "area"
  | "volume"
  | "count"
  | "currency"
  | "percent"
  | "date"
  | "image"
  | "formula";

/**
 * A column in the schedule. `key` is either a built-in field key
 * (see COLUMN_TEMPLATES in schedule-builder.ts) or an arbitrary
 * parameter field "param:<name>" (Batch 7 Wave 1), resolved per row
 * from the element's properties/params — see schedule-fields.ts.
 * A parameter the row does not carry renders blank, never invented.
 */
export interface ScheduleColumn {
  key: string;
  header: string;
  format: ColumnFormat;
  unit?: string;
  width?: number;
  hidden?: boolean;
  /** For format: "formula". The expression source. */
  formula?: string;
  /** Optional tooltip text. */
  help?: string;
  /* ── Per-column format (Batch 7 Wave 2) ──────────────────────────
   * All optional; absent reproduces the previous output exactly.
   * `decimals` (0–6) overrides the format's default precision
   * (count 0, percent 1, currency 2, everything else 3); it does
   * not apply to ft-in length text, whose fraction is the precision.
   * `unitOverride` replaces the header's unit label only — it never
   * converts the value ("" hides the label). `prefix`/`suffix` wrap
   * the formatted cell (currency symbol, " kg", …); an empty cell
   * stays empty. `widthMM` is the exact paper width on a sheet
   * (clamped 8–160 mm in the layout); `width` stays the panel px
   * hint. `align` defaults to left for text/date, right otherwise. */
  decimals?: number;
  unitOverride?: string;
  prefix?: string;
  suffix?: string;
  widthMM?: number;
  align?: "left" | "center" | "right";
}

/** One level of grouping. Rows are grouped by the column key, in order. */
export interface GroupLevel {
  key: string;
  /** Optional bucket function applied to the value before grouping. */
  bucket?:
    | "none"
    | "thousands"
    | "level"
    | "firstLetter"
    | "ifcPrefix"
    // Classification hierarchy cuts (see schedule-classification.ts):
    // full code → 2-level prefix (e.g. "EF_25" / "B2" / "21-01 10") →
    // 3-level prefix (e.g. "EF_25_10" / "B2010" / "21-01 10 10").
    | "classification"
    | "classificationGroup"
    | "classificationSub";
  /** Show a subtotal (footer) row after each group. Default true. */
  subtotal?: boolean;
  /** Show the group header row before each group. Default true;
   *  false keeps only the data rows (and the footer, if on). */
  header?: boolean;
  /** Collapsed by default when the schedule opens. */
  collapsed?: boolean;
}

export type ConditionOperator =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "empty"
  | "notempty";

export interface ConditionalRule {
  id: string;
  /** Column key, or "*" for entire row. */
  column: string;
  op: ConditionOperator;
  value?: string | number;
  /** Optional formula expression — if set, condition is satisfied when
   *  expression evaluates to a truthy value. */
  formula?: string;
  /** CSS color, or a token like "#fca5a5". */
  bg?: string;
  fg?: string;
  /** If true, apply to the whole row rather than just the target column. */
  wholeRow?: boolean;
}

export interface SortKey {
  key: string;
  dir: "asc" | "desc";
}

/**
 * One row filter (Batch 7 Wave 2, audit 66). `field` is a column key
 * — a built-in key, "param:<name>", or a calculated column's key —
 * resolved against the row's values exactly like a conditional rule.
 * Filters combine with AND and are applied by the generator to every
 * row source before sorting, grouping and totals, so a filtered-out
 * row contributes to nothing. `value` is ignored for empty/notempty.
 */
export interface ScheduleFilter {
  field: string;
  op: ConditionOperator;
  value?: string | number;
}

/**
 * Schedule kind (Batch 7 Wave 3, audit 65/68). Absent = "standard"
 * (every pre-Wave-3 definition). "key" rows are key values driving
 * parameters on elements that reference the key; "material" rows are
 * a material takeoff aggregated per assigned material.
 */
export type ScheduleKind = "standard" | "key" | "material";

/** One key in a key schedule: a name plus the driven values it sets. */
export interface ScheduleKeyEntry {
  name: string;
  /** Driven parameter name → value an element referencing this key reads. */
  values: Record<string, string | number | null>;
}

/**
 * Key-schedule configuration (kind: "key"). Semantics, kept simple
 * and stated in the dialog: an element references a key by carrying
 * `properties[keyParameter] = <key name>`; each driven field is a
 * parameter name whose scheduled value then comes from the key row,
 * overriding the element's own value for that parameter (that is the
 * point of a key). Editing a key row therefore updates every
 * referencing element's scheduled value; the element's stored value
 * is untouched and reads again if the key assignment is cleared.
 * Keys persist inside the definition, which persists in the project
 * document (schedule-store), so they travel with the project.
 */
export interface KeyScheduleConfig {
  keyParameter: string;
  drivenFields: string[];
  keys: ScheduleKeyEntry[];
}

/**
 * Embedded sub-schedule (Batch 7 Wave 3): related authored elements
 * listed indented under each parent row, with their own columns.
 * Relations are only ones the data truly carries:
 *  - "hosted": children whose hostId is the parent (doors/windows/
 *    openings hosted in a wall);
 *  - "in-room": children whose plan centre falls inside the parent
 *    room's boundary polygon (parent must be a room row).
 * Embedded rows are display detail: they never enter totals,
 * grouping or filters, which describe the parent rows only.
 */
export interface EmbeddedScheduleConfig {
  relation: "hosted" | "in-room";
  /** Embedded category (IFC name) or null for any related element. */
  category: string | null;
  columns: ScheduleColumn[];
}

/** Material takeoff options (kind: "material"). */
export interface MaterialTakeoffConfig {
  /**
   * Also emit one row per wall-layer material (walls carrying a
   * layers string), with thickness/area/volume from wall geometry.
   * Layer rows are labelled as such and are NOT added into the
   * whole-element material rows' totals twice — see schedule-takeoff.
   */
  includeLayers?: boolean;
}

export interface ScheduleRow {
  id: string;
  source: ScheduleSource;
  values: Record<string, string | number | null>;
  /** Group path — array of group values, one per group level. */
  groupPath?: (string | number)[];
  /** True if this row is a subtotal row generated by the generator. */
  subtotal?: boolean;
  /** Depth in the group tree (0 = top-level, -1 = data row). */
  depth?: number;
  /** Column keys that are subtotalable for this row. */
  subtotalValues?: Record<string, number>;
  link?: {
    kind: "authored" | "ifc" | "room" | "area";
    modelId?: string;
    localId?: number;
    authoredId?: string;
  };
  /** Embedded sub-row under a parent row (see EmbeddedScheduleConfig). */
  embedded?: boolean;
  /** Parent row id for an embedded row. */
  parentId?: string;
  /**
   * Column key → key name, for cells whose value is driven by a key
   * schedule assignment. Such cells are read-only in the panel: the
   * value is edited on the key row, or the assignment is changed.
   */
  drivenKeys?: Record<string, string>;
  /** Key-schedule row: the key name this row defines. */
  keyName?: string;
}

export interface ScheduleDefinition {
  id: string;
  name: string;
  description?: string;
  /** Template this was created from, if any. */
  templateId?: string;
  /**
   * Legacy single category (an IFC class such as "IFCDOOR", or the
   * internal "AREAS" pseudo-category — see schedule-category.ts).
   * Null = all-elements schedule. When `categories` below is a
   * non-empty list it is authoritative and this field is only a
   * mirror of its first entry, kept so older readers (saved-file
   * consumers, hints, exports) still see a sensible category.
   */
  category: string | null;
  /**
   * Multi-category schedule (Batch 7 Wave 1): when non-empty, a row
   * belongs if it matches ANY listed category. Empty/absent falls
   * back to `category`; both empty/null = all elements. Resolve via
   * definitionCategories() in schedule-category.ts — never read the
   * two fields ad hoc, or the precedence rule will drift.
   */
  categories?: string[];
  levelName: string | null;
  columns: ScheduleColumn[];
  grouping?: GroupLevel[];
  sortBy?: string;
  sortKeys?: SortKey[];
  /** Row filters, AND semantics (see ScheduleFilter). */
  filters?: ScheduleFilter[];
  conditionalFormatting?: ConditionalRule[];
  /** Whether the schedule pulls quantities from the takeoff engine. */
  useLiveQuantities?: boolean;
  /** Whether the schedule pulls cost items and line costs. */
  useCostData?: boolean;
  /** Whether subtotal rows are shown (per group level, plus grand total). */
  showTotals?: boolean;
  /** Schedule kind; absent = "standard" (see ScheduleKind). */
  kind?: ScheduleKind;
  /** Key configuration; present when kind is "key". */
  keySchedule?: KeyScheduleConfig;
  /** Embedded sub-schedule under each parent row (standard kind). */
  embedded?: EmbeddedScheduleConfig;
  /** Material takeoff options; present when kind is "material". */
  materialTakeoff?: MaterialTakeoffConfig;
  /** Saved timestamp of when this definition was last edited. */
  updatedAt?: number;
}

export interface ScheduleRun {
  definition: ScheduleDefinition;
  rows: ScheduleRow[];
  /** Totals per column (grand total across all rows). */
  totals: Record<string, number>;
  /** Subtotals per group path per column. */
  groupTotals?: Record<string, Record<string, number>>;
  generatedAt: number;
  /** Data rows the definition's filters excluded (0/absent = none).
   *  Lets the panel and the sheet say "filters exclude everything"
   *  instead of the false "no elements in this category". */
  filteredOutCount?: number;
  /** Snapshot ID for diffing — set on request. */
  snapshotId?: string;
}

/** Compact snapshot for diffing schedules between revisions. */
export interface ScheduleSnapshot {
  id: string;
  label: string;
  definitionId: string;
  takenAt: number;
  /** Row id → serialized values. */
  rows: Record<string, Record<string, string | number | null>>;
}