/**
 * Schedule fields — arbitrary parameter columns and spatial row
 * values (Batch 7 Wave 1, audit 63-65).
 *
 * Pure module (no DOM, no three.js, no stores) so it compiles
 * standalone for unit tests, matching schedule-category.ts and
 * schedule-totals.ts. The generator supplies the records; this
 * module decides what a field means.
 *
 * Parameter columns: a column key "param:<name>" reads <name> from
 * the row's own data at generation time — authored element
 * properties first, then params, then retained IFC property sets /
 * quantities; room/area record fields and their properties; IFC
 * row attributes. A parameter the row does not carry is blank
 * (null), never a default invented to fill the cell. Non-scalar
 * values (objects, arrays, geometry) are also blank: a schedule
 * cell cannot honestly print "[object Object]".
 */
import type { ScheduleColumn } from "./schedule-types";

export const PARAM_COLUMN_PREFIX = "param:";

export function isParamColumnKey(key: string): boolean {
  return key.startsWith(PARAM_COLUMN_PREFIX) && key.length > PARAM_COLUMN_PREFIX.length;
}

export function paramNameFromKey(key: string): string {
  return isParamColumnKey(key) ? key.slice(PARAM_COLUMN_PREFIX.length) : "";
}

export function paramColumnKey(name: string): string {
  return PARAM_COLUMN_PREFIX + name.trim();
}

/** Column definition for a parameter field; header defaults to the name. */
export function makeParamColumn(name: string, header?: string): ScheduleColumn {
  const clean = name.trim();
  return {
    key: paramColumnKey(clean),
    header: header?.trim() || clean,
    format: "text",
    width: 120,
    help: `Parameter "${clean}" — blank where the element does not carry it`,
  };
}

/**
 * One row's parameter sources, in precedence order. Each source is a
 * plain record; `propertySets` values may themselves be records
 * (Pset_WallCommon: { FireRating: "60" }), searched one level deep.
 */
export type ParamSource = Record<string, unknown> | null | undefined;

function scalarValue(v: unknown): string | number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") return v;
  // Yes/No is how a boolean parameter reads on a drawing; this is
  // formatting of a real value, not an invented one.
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return null;
}

function lookupIn(record: Record<string, unknown>, name: string): unknown {
  if (Object.prototype.hasOwnProperty.call(record, name)) return record[name];
  const lower = name.toLowerCase();
  for (const k of Object.keys(record)) {
    if (k.toLowerCase() === lower) return record[k];
  }
  return undefined;
}

/**
 * Resolve one parameter for one row. Exact-name match wins over
 * case-insensitive, earlier sources win over later ones, and a
 * present-but-non-scalar value does not shadow a scalar one in a
 * later source. Returns null (blank) when nothing carries it.
 */
export function resolveParamValue(
  sources: ParamSource[],
  name: string,
): string | number | null {
  const wanted = name.trim();
  if (!wanted) return null;
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    const direct = scalarValue(lookupIn(source, wanted));
    if (direct !== null) return direct;
    // One level into nested records (IFC property sets / quantities).
    for (const v of Object.values(source)) {
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const nested = scalarValue(
          lookupIn(v as Record<string, unknown>, wanted),
        );
        if (nested !== null) return nested;
      }
    }
  }
  return null;
}

/**
 * Parameter names actually present (with a scalar value) across a
 * set of rows' sources — the field picker's honest list. Sorted,
 * de-duplicated case-insensitively (first spelling kept). Nested
 * property-set names are included; the set name itself is not.
 */
export function collectParameterNames(sources: ParamSource[]): string[] {
  const seen = new Map<string, string>();
  const add = (name: string) => {
    const key = name.toLowerCase();
    if (name && !seen.has(key)) seen.set(key, name);
  };
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    for (const [k, v] of Object.entries(source)) {
      if (scalarValue(v) !== null) add(k);
      else if (v && typeof v === "object" && !Array.isArray(v)) {
        for (const [nk, nv] of Object.entries(v as Record<string, unknown>)) {
          if (scalarValue(nv) !== null) add(nk);
        }
      }
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** Fill every "param:<name>" column of a definition into a row's values. */
export function attachParamColumns(
  values: Record<string, string | number | null>,
  columns: ScheduleColumn[],
  sources: ParamSource[],
): void {
  for (const col of columns) {
    if (!isParamColumnKey(col.key)) continue;
    values[col.key] = resolveParamValue(sources, paramNameFromKey(col.key));
  }
}

/* ════════════════════════════════════════════════════════════════════════
   Column list editing (field picker)
   Pure helpers so the panel dialog and the tests share one rule set:
   keys are unique, moves clamp at the ends, renaming never blanks a
   header (an empty rename keeps the old header rather than leaving
   an unlabelled column on a drawing).
   ════════════════════════════════════════════════════════════════════════ */

export function addScheduleColumn(
  columns: ScheduleColumn[],
  column: ScheduleColumn,
): ScheduleColumn[] {
  if (columns.some((c) => c.key === column.key)) return columns;
  return [...columns, column];
}

export function removeScheduleColumn(
  columns: ScheduleColumn[],
  key: string,
): ScheduleColumn[] {
  return columns.filter((c) => c.key !== key);
}

export function moveScheduleColumn(
  columns: ScheduleColumn[],
  key: string,
  dir: -1 | 1,
): ScheduleColumn[] {
  const i = columns.findIndex((c) => c.key === key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= columns.length) return columns;
  const out = [...columns];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

export function renameScheduleColumn(
  columns: ScheduleColumn[],
  key: string,
  header: string,
): ScheduleColumn[] {
  const clean = header.trim();
  if (!clean) return columns;
  return columns.map((c) => (c.key === key ? { ...c, header: clean } : c));
}

/* ════════════════════════════════════════════════════════════════════════
   Room / Area row values
   Structural record shapes (not imports of rooms.ts) so this module
   stays dependency-free; the generator passes the real records.
   Fields the record does not carry (an Area has no department or
   occupancy field; scheme lives in properties when set) come out
   blank, never defaulted.
   ════════════════════════════════════════════════════════════════════════ */

export interface RoomRecordLike {
  number: string;
  name: string;
  area: number;
  perimeter: number;
  height: number;
  department?: string;
  occupancy?: string;
  properties?: Record<string, unknown>;
}

export interface AreaRecordLike {
  number: string;
  name: string;
  area: number;
  perimeter: number;
  areaType: string;
  properties?: Record<string, unknown>;
}

function r3(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
}

function propText(
  properties: Record<string, unknown> | undefined,
  ...names: string[]
): string {
  for (const name of names) {
    const v = properties ? scalarValue(lookupIn(properties, name)) : null;
    if (v !== null && v !== "") return String(v);
  }
  return "";
}

export function roomRowValues(
  room: RoomRecordLike,
  level: string,
): Record<string, string | number | null> {
  return {
    mark: room.number,
    number: room.number,
    name: room.name,
    type: "Room",
    category: "SPACE",
    level,
    area: r3(room.area),
    volume: r3(room.area * room.height),
    perimeter: r3(room.perimeter),
    height: r3(room.height),
    department: room.department ?? propText(room.properties, "department"),
    occupancy: room.occupancy ?? propText(room.properties, "occupancy"),
    scheme: propText(room.properties, "scheme", "areaScheme"),
    count: 1,
  };
}

export function areaRowValues(
  area: AreaRecordLike,
  level: string,
): Record<string, string | number | null> {
  return {
    mark: area.number,
    number: area.number,
    name: area.name,
    // Type shows the area type (gross/rentable/net/custom) — that is
    // what an Area Schedule groups by; areaType carries it too so a
    // column named for the record field resolves identically.
    type: area.areaType,
    areaType: area.areaType,
    category: "AREAS",
    level,
    area: r3(area.area),
    perimeter: r3(area.perimeter),
    scheme: propText(area.properties, "scheme", "areaScheme"),
    department: propText(area.properties, "department"),
    occupancy: propText(area.properties, "occupancy"),
    count: 1,
  };
}

/* ════════════════════════════════════════════════════════════════════════
   Image field (Batch 7 Wave 4, audit 67)
   A column with format "image" (built-in key "image") reads the
   element's image reference: properties/params image, photo or
   thumbnail (case-insensitive, same sources as param columns), a
   URL or data URL. No reference = blank, never a stock picture.
   Only http(s)/data:image references are honoured — a javascript:
   or file: value is not an image and renders as no image, stated
   in the cell, rather than being handed to an <img>/SVG href.
   ════════════════════════════════════════════════════════════════════════ */

export const IMAGE_PARAM_NAMES = ["image", "photo", "thumbnail"] as const;

export function isImageColumn(col: { key: string; format?: string }): boolean {
  return col.format === "image" || col.key === "image";
}

/** A reference safe to hand to <img>/SVG/PDF, or null. */
export function sanitizeImageRef(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v) return null;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);/i.test(v)) return v;
  if (/^https?:\/\//i.test(v)) return v;
  return null;
}

export function resolveImageValue(sources: ParamSource[]): string | null {
  for (const name of IMAGE_PARAM_NAMES) {
    const v = resolveParamValue(sources, name);
    const ref = sanitizeImageRef(v);
    if (ref) return ref;
  }
  return null;
}

/** Fill every image column of a definition into a row's values. */
export function attachImageColumns(
  values: Record<string, string | number | null>,
  columns: ScheduleColumn[],
  sources: ParamSource[],
): void {
  const imageCols = columns.filter(isImageColumn);
  if (!imageCols.length) return;
  const ref = resolveImageValue(sources);
  for (const col of imageCols) values[col.key] = ref;
}
