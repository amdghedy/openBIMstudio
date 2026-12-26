/**
 * Schedule editor policy — filters, conditional formatting, and the
 * sanitizers/validators behind the schedule editor dialog
 * (Batch 7 Wave 2, audit 66–67).
 *
 * Pure module (no DOM, no three.js, no stores) so it compiles
 * standalone for unit tests, matching schedule-fields.ts. This is
 * the ONE place condition semantics live: the generator's row
 * filters, the panel's conditional cell colours and the sheet
 * layout's conditional fills all evaluate through here, so a rule
 * can never mean one thing on screen and another on paper.
 */
import type {
  ConditionOperator,
  ConditionalRule,
  GroupLevel,
  ScheduleColumn,
  ScheduleFilter,
  SortKey,
} from "./schedule-types";
import { validateFormula } from "./schedule-formula";

export const CONDITION_OPERATORS: readonly ConditionOperator[] = [
  "eq", "neq", "gt", "gte", "lt", "lte", "contains", "empty", "notempty",
];

export const CONDITION_OPERATOR_LABELS: Record<ConditionOperator, string> = {
  eq: "equals",
  neq: "does not equal",
  gt: "greater than",
  gte: "greater than or equal",
  lt: "less than",
  lte: "less than or equal",
  contains: "contains",
  empty: "is empty",
  notempty: "is not empty",
};

export function isConditionOperator(v: unknown): v is ConditionOperator {
  return typeof v === "string" && (CONDITION_OPERATORS as readonly string[]).includes(v);
}

/* ════════════════════════════════════════════════════════════════════════
   Condition evaluation — the panel's original ruleMatches semantics,
   moved here unchanged so panel, sheet and filters agree exactly:
   eq/neq/contains compare case-insensitive text; gt/gte/lt/lte
   compare numbers and are false when either side is not numeric;
   empty is null or "".
   ════════════════════════════════════════════════════════════════════════ */

export type CellValue = string | number | null | undefined;

export function conditionMatches(
  op: ConditionOperator,
  actual: CellValue,
  expected: string | number | undefined,
): boolean {
  const s = String(actual ?? "").toLowerCase();
  const exp = String(expected ?? "").toLowerCase();
  const n = typeof actual === "number" ? actual : parseFloat(String(actual ?? ""));
  const en = parseFloat(String(expected ?? ""));
  switch (op) {
    case "eq": return s === exp;
    case "neq": return s !== exp;
    case "contains": return s.includes(exp);
    case "gt": return Number.isFinite(n) && Number.isFinite(en) && n > en;
    case "gte": return Number.isFinite(n) && Number.isFinite(en) && n >= en;
    case "lt": return Number.isFinite(n) && Number.isFinite(en) && n < en;
    case "lte": return Number.isFinite(n) && Number.isFinite(en) && n <= en;
    case "empty": return actual == null || actual === "";
    case "notempty": return actual != null && actual !== "";
    default: return false;
  }
}

/**
 * Row value for a field key, with the generator's case-insensitive
 * fallback (a filter on "Level" still finds the row's "level").
 * A field the row does not carry is null (blank), never invented.
 */
export function rowValueForField(
  values: Record<string, string | number | null>,
  field: string,
): string | number | null {
  if (field in values) return values[field] ?? null;
  const lower = field.toLowerCase();
  for (const [k, v] of Object.entries(values)) {
    if (k.toLowerCase() === lower) return v;
  }
  return null;
}

/* ════════════════════════════════════════════════════════════════════════
   Filters (AND semantics)
   ════════════════════════════════════════════════════════════════════════ */

export function filterMatches(
  filter: ScheduleFilter,
  values: Record<string, string | number | null>,
): boolean {
  return conditionMatches(filter.op, rowValueForField(values, filter.field), filter.value);
}

/** True when the row passes every filter (no filters = passes). */
export function rowPassesFilters(
  filters: readonly ScheduleFilter[] | undefined,
  values: Record<string, string | number | null>,
): boolean {
  if (!filters?.length) return true;
  return filters.every((f) => filterMatches(f, values));
}

/**
 * Apply filters to data rows. Returns the kept rows and how many
 * were excluded, so callers can distinguish "filters exclude
 * everything" from "there was nothing to schedule".
 */
export function applyScheduleFilters<T extends { values: Record<string, string | number | null> }>(
  rows: readonly T[],
  filters: readonly ScheduleFilter[] | undefined,
): { rows: T[]; excluded: number } {
  if (!filters?.length) return { rows: [...rows], excluded: 0 };
  const kept = rows.filter((r) => rowPassesFilters(filters, r.values));
  return { rows: kept, excluded: rows.length - kept.length };
}

/* ════════════════════════════════════════════════════════════════════════
   Conditional formatting — first matching rule wins, as the panel
   has always rendered it. A rule targets its own column, every
   column ("*"), or the whole row when wholeRow is set (the test
   still reads the rule's column; "*" tests each cell's own value).
   ════════════════════════════════════════════════════════════════════════ */

export function conditionalRuleMatches(
  rule: ConditionalRule,
  values: Record<string, string | number | null>,
  columnKey: string,
): boolean {
  const target = rule.column === "*" ? columnKey : rule.column;
  return conditionMatches(rule.op, rowValueForField(values, target), rule.value);
}

export interface ConditionalCellStyle {
  bg?: string;
  fg?: string;
}

/** Style for one cell, or null when no rule applies to it. */
export function conditionalCellStyle(
  rules: readonly ConditionalRule[] | undefined,
  values: Record<string, string | number | null>,
  columnKey: string,
): ConditionalCellStyle | null {
  if (!rules?.length) return null;
  for (const rule of rules) {
    const applies =
      rule.column === "*" || rule.column === columnKey || !!rule.wholeRow;
    if (applies && conditionalRuleMatches(rule, values, columnKey)) {
      return {
        ...(rule.bg ? { bg: rule.bg } : {}),
        ...(rule.fg ? { fg: rule.fg } : {}),
      };
    }
  }
  return null;
}

/**
 * Normalize a CSS colour to the hex + opacity the sheet scene (and
 * its SVG/PDF/CAD renderers, which parse hex only) can carry.
 * Accepts #rgb, #rrggbb, rgb() and rgba() — the template rules use
 * rgba() tints. Anything else returns null: the sheet then draws
 * no fill rather than a wrong colour. The panel keeps the original
 * CSS string untouched.
 */
export function parseScheduleColor(
  color: string | undefined,
): { color: string; opacity: number } | null {
  if (!color) return null;
  const s = color.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (hex) {
    const h = hex[1];
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    return { color: `#${full}`, opacity: 1 };
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([0-9]*\.?[0-9]+)\s*)?\)$/.exec(s);
  if (rgb) {
    const channel = (v: string) =>
      Math.max(0, Math.min(255, parseInt(v, 10))).toString(16).padStart(2, "0");
    const alpha = rgb[4] === undefined ? 1 : Math.max(0, Math.min(1, parseFloat(rgb[4])));
    return {
      color: `#${channel(rgb[1])}${channel(rgb[2])}${channel(rgb[3])}`,
      opacity: alpha,
    };
  }
  return null;
}

/* ════════════════════════════════════════════════════════════════════════
   Calculated (formula) columns
   ════════════════════════════════════════════════════════════════════════ */

/** Stable key for a new calculated column, unique against `taken`. */
export function calculatedColumnKey(header: string, taken: readonly string[]): string {
  const slug =
    header.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") ||
    "value";
  let key = `calc:${slug}`;
  let n = 2;
  while (taken.includes(key)) key = `calc:${slug}-${n++}`;
  return key;
}

export type CalculatedColumnResult =
  | { ok: true; column: ScheduleColumn }
  | { ok: false; error: string };

/**
 * Build (or rebuild, when `existingKey` is given) a calculated
 * column from the editor's inputs. An empty header, an empty
 * expression or an expression the formula engine rejects is
 * refused with the reason — a broken formula is never saved.
 */
export function makeCalculatedColumn(input: {
  header: string;
  expression: string;
  unit?: string;
  existingKey?: string;
  takenKeys?: readonly string[];
}): CalculatedColumnResult {
  const header = input.header.trim();
  if (!header) return { ok: false, error: "Give the calculated field a header." };
  const expression = input.expression.trim();
  if (!expression) return { ok: false, error: "Enter a formula expression." };
  const check = validateFormula(expression);
  if (check.ok === false) {
    return {
      ok: false,
      error:
        `Invalid formula: ${check.error}` +
        (check.position !== undefined ? ` (at character ${check.position + 1})` : ""),
    };
  }
  const unit = input.unit?.trim();
  return {
    ok: true,
    column: {
      key: input.existingKey ?? calculatedColumnKey(header, input.takenKeys ?? []),
      header,
      format: "formula",
      formula: expression,
      ...(unit ? { unit } : {}),
      width: 110,
      help: `Calculated: ${expression}`,
    },
  };
}

/* ════════════════════════════════════════════════════════════════════════
   Sanitizers — untrusted definitions (project file / import) keep
   only well-shaped editor state. A malformed entry is dropped, not
   repaired into something the user never wrote; an empty result
   drops the field entirely so defaults govern.
   ════════════════════════════════════════════════════════════════════════ */

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function cleanValue(v: unknown): string | number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string") return v;
  return undefined;
}

export function sanitizeScheduleFilters(raw: unknown): ScheduleFilter[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ScheduleFilter[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    if (typeof entry.field !== "string" || !entry.field.trim()) continue;
    if (!isConditionOperator(entry.op)) continue;
    const value = cleanValue(entry.value);
    out.push({
      field: entry.field.trim(),
      op: entry.op,
      ...(value !== undefined ? { value } : {}),
    });
  }
  return out.length ? out : undefined;
}

export function sanitizeConditionalRules(raw: unknown): ConditionalRule[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ConditionalRule[] = [];
  raw.forEach((entry, i) => {
    if (!isRecord(entry)) return;
    if (typeof entry.column !== "string" || !entry.column.trim()) return;
    if (!isConditionOperator(entry.op)) return;
    const value = cleanValue(entry.value);
    out.push({
      id: typeof entry.id === "string" && entry.id ? entry.id : `rule-${i + 1}`,
      column: entry.column.trim(),
      op: entry.op,
      ...(value !== undefined ? { value } : {}),
      // Preserved verbatim though not evaluated (pre-existing field);
      // dropping user data on import would be worse than keeping it.
      ...(typeof entry.formula === "string" && entry.formula ? { formula: entry.formula } : {}),
      ...(typeof entry.bg === "string" && entry.bg ? { bg: entry.bg } : {}),
      ...(typeof entry.fg === "string" && entry.fg ? { fg: entry.fg } : {}),
      ...(entry.wholeRow === true ? { wholeRow: true } : {}),
    });
  });
  return out.length ? out : undefined;
}

export function sanitizeSortKeys(raw: unknown): SortKey[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SortKey[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    if (typeof entry.key !== "string" || !entry.key.trim()) continue;
    if (entry.dir !== "asc" && entry.dir !== "desc") continue;
    out.push({ key: entry.key.trim(), dir: entry.dir });
  }
  return out.length ? out : undefined;
}

const GROUP_BUCKETS: readonly string[] = [
  "none", "thousands", "level", "firstLetter", "ifcPrefix",
  "classification", "classificationGroup", "classificationSub",
];

export function sanitizeGrouping(raw: unknown): GroupLevel[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: GroupLevel[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    if (typeof entry.key !== "string" || !entry.key.trim()) continue;
    out.push({
      key: entry.key.trim(),
      ...(typeof entry.bucket === "string" && GROUP_BUCKETS.includes(entry.bucket)
        ? { bucket: entry.bucket as GroupLevel["bucket"] }
        : {}),
      ...(typeof entry.subtotal === "boolean" ? { subtotal: entry.subtotal } : {}),
      ...(typeof entry.header === "boolean" ? { header: entry.header } : {}),
      ...(typeof entry.collapsed === "boolean" ? { collapsed: entry.collapsed } : {}),
    });
  }
  return out.length ? out : undefined;
}

/**
 * Per-column format fields from untrusted input, cleaned in place
 * on a column-shaped record: decimals clamp to an integer 0–6,
 * widthMM must be a positive finite number, align must be one of
 * the three, labels must be strings. Anything else is removed so
 * the column falls back to the default rendering.
 */
export function sanitizeColumnFormat(col: Record<string, unknown>): void {
  if (col.decimals !== undefined) {
    const d = typeof col.decimals === "number" ? Math.round(col.decimals) : NaN;
    if (Number.isFinite(d)) col.decimals = Math.max(0, Math.min(6, d));
    else delete col.decimals;
  }
  if (col.widthMM !== undefined) {
    if (!(typeof col.widthMM === "number" && Number.isFinite(col.widthMM) && col.widthMM > 0)) {
      delete col.widthMM;
    }
  }
  if (col.align !== undefined && col.align !== "left" && col.align !== "center" && col.align !== "right") {
    delete col.align;
  }
  for (const k of ["unitOverride", "prefix", "suffix"] as const) {
    if (col[k] !== undefined && typeof col[k] !== "string") delete col[k];
  }
  if (col.hidden !== undefined && typeof col.hidden !== "boolean") delete col.hidden;
}
