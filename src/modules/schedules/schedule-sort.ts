/**
 * Schedule sorting policy — comparator, sort application and group order.
 *
 * Pure module (no DOM, no three.js) so it compiles standalone for unit
 * tests, matching the house pattern of schedule-totals.ts. The generator
 * (schedule-generator.ts) applies this policy; the panel
 * (schedules-panel.ts) derives its header arrow and click behaviour from
 * the same functions, so the arrow can never disagree with the row order.
 *
 * Revit semantics: Sorting/Grouping is part of the schedule definition.
 * Clicking a column header rewrites the definition's sort keys and the
 * schedule regenerates — the panel never reorders rendered rows itself,
 * because group header/subtotal rows are interleaved with data rows and a
 * flat re-sort would shred the groups. When the sorted column is also a
 * grouping level, that level's groups follow the sort direction.
 */

export type SortDirection = "asc" | "desc";

/** Structurally identical to SortKey in schedule-types.ts. */
export interface ScheduleSortKey {
  key: string;
  dir: SortDirection;
}

export type SortableValue = string | number | null | undefined;

export interface SortableRow {
  values: Record<string, string | number | null>;
}

/** The slice of a definition the sort policy reads. */
export interface SortableDefinition {
  sortBy?: string;
  sortKeys?: ScheduleSortKey[];
}

/**
 * Effective sort keys for a definition: explicit sortKeys win, otherwise
 * the legacy single sortBy column ascending. Empty when unsorted.
 */
export function resolveSortKeys(def: SortableDefinition): ScheduleSortKey[] {
  if (def.sortKeys?.length) return def.sortKeys;
  return def.sortBy ? [{ key: def.sortBy, dir: "asc" }] : [];
}

/** The primary (first) effective sort key, or null when unsorted. */
export function primarySortKey(def: SortableDefinition): ScheduleSortKey | null {
  return resolveSortKeys(def)[0] ?? null;
}

/**
 * What clicking a column header does: clicking the current primary column
 * while ascending flips it to descending; anything else sorts ascending
 * by the clicked column. (A descending primary flips back to ascending.)
 */
export function nextSortForColumn(
  def: SortableDefinition,
  columnKey: string,
): ScheduleSortKey {
  const cur = primarySortKey(def);
  const dir: SortDirection =
    cur?.key === columnKey && cur.dir === "asc" ? "desc" : "asc";
  return { key: columnKey, dir };
}

/** Null, undefined, "" and NaN are all "no value" for sorting. */
export function isEmptySortValue(value: SortableValue): boolean {
  return (
    value == null ||
    value === "" ||
    (typeof value === "number" && !Number.isFinite(value))
  );
}

/** Numeric value of a number or numeric string, else null. */
function asNumber(value: string | number): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/**
 * Compare two cell values in the given direction.
 *  - empty values (null / "" / NaN) sort last ascending, first descending;
 *  - numbers (and numeric strings) compare numerically, and sort before
 *    non-numeric text ascending (after it descending);
 *  - text compares with numeric collation, so "D2" < "D10", ignoring case.
 */
export function compareSortValues(
  a: SortableValue,
  b: SortableValue,
  dir: SortDirection,
): number {
  const aEmpty = isEmptySortValue(a);
  const bEmpty = isEmptySortValue(b);
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return dir === "asc" ? 1 : -1;
  if (bEmpty) return dir === "asc" ? -1 : 1;

  const sign = dir === "asc" ? 1 : -1;
  const na = asNumber(a as string | number);
  const nb = asNumber(b as string | number);
  if (na != null && nb != null) return (na - nb) * sign;
  if (na != null) return -sign;
  if (nb != null) return sign;
  return (
    String(a).localeCompare(String(b), undefined, {
      numeric: true,
      sensitivity: "base",
    }) * sign
  );
}

/**
 * Row value for a column key, with the generator's case-insensitive
 * fallback (a sort key "Level" still finds the row's "level" value).
 */
export function sortValueForKey(
  values: Record<string, string | number | null>,
  key: string,
): string | number | null {
  if (key in values) return values[key] ?? null;
  const lower = key.toLowerCase();
  for (const [k, v] of Object.entries(values)) {
    if (k.toLowerCase() === lower) return v;
  }
  return null;
}

/**
 * Sort rows in place by the given keys, in order, falling through to the
 * next key on ties. Stable: rows equal on every key keep their input
 * order regardless of engine sort stability.
 */
export function sortScheduleRows<T extends SortableRow>(
  rows: T[],
  sortKeys: readonly ScheduleSortKey[],
): T[] {
  if (!sortKeys.length || rows.length < 2) return rows;
  const decorated = rows.map((row, index) => ({ row, index }));
  decorated.sort((x, y) => {
    for (const sk of sortKeys) {
      const cmp = compareSortValues(
        sortValueForKey(x.row.values, sk.key),
        sortValueForKey(y.row.values, sk.key),
        sk.dir,
      );
      if (cmp !== 0) return cmp;
    }
    return x.index - y.index;
  });
  decorated.forEach((entry, i) => { rows[i] = entry.row; });
  return rows;
}

/**
 * Direction a grouping level's buckets are ordered in: the direction of
 * the sort key naming that level's column (Revit: the Sorting/Grouping
 * direction controls group order), ascending when no sort key matches.
 */
export function groupOrderDirection(
  levelKey: string,
  sortKeys: readonly ScheduleSortKey[],
): SortDirection {
  const lower = levelKey.toLowerCase();
  const match = sortKeys.find((sk) => sk.key.toLowerCase() === lower);
  return match?.dir ?? "asc";
}

/** Order one grouping level's bucket keys per the sort keys. */
export function sortGroupKeys(
  keys: readonly (string | number)[],
  levelKey: string,
  sortKeys: readonly ScheduleSortKey[],
): (string | number)[] {
  const dir = groupOrderDirection(levelKey, sortKeys);
  return [...keys].sort((a, b) => compareSortValues(a, b, dir));
}
