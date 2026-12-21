/**
 * Schedule display units — pure (imports only the import-free unit maths in viewer-math).
 *
 * Schedule DATA stays in SI (m, m², m³): sorting, grouping, formulas, cost rules and conditional formatting all
 * work on the raw numbers. Only the TEXT of a cell and the unit shown in a header are converted, to the project's
 * display units (so a US project reads ft-in / ft² / ft³ instead of metres).
 *
 * Default = metric metres, which reproduces the previous output byte-for-byte (3 decimals, "m"/"m²"/"m³").
 * Mass ("t"), currency and percent columns are never converted. Columns are classed by `format` first, then by an
 * exact SI unit label (formula columns such as "Net area (m²)").
 */
import { formatFeetInches } from "../cad-viewer/viewer-math";

export type ScheduleLengthUnit = "mm" | "cm" | "m" | "in" | "ft" | "ft-in";
export type ScheduleAreaUnit = "m2" | "ft2";
export type ScheduleVolumeUnit = "m3" | "ft3";

export interface ScheduleDisplayUnits {
  length: ScheduleLengthUnit;
  area: ScheduleAreaUnit;
  volume: ScheduleVolumeUnit;
}

export const SCHEDULE_UNITS_METRIC: ScheduleDisplayUnits = { length: "m", area: "m2", volume: "m3" };

export type ScheduleQuantity = "length" | "area" | "volume";

interface ColLike {
  format?: string;
  unit?: string;
  /** Per-column format (Batch 7 Wave 2) — absent = previous output. */
  decimals?: number;
  unitOverride?: string;
  prefix?: string;
  suffix?: string;
}

export function scheduleQuantity(col: ColLike): ScheduleQuantity | null {
  if (col.format === "length" || col.format === "area" || col.format === "volume") return col.format;
  if (col.format === "formula" || col.format === undefined) {
    if (col.unit === "m") return "length";
    if (col.unit === "m²") return "area";
    if (col.unit === "m³") return "volume";
  }
  return null;
}

/** Map the app's unit-service config (any LengthUnit/AreaUnit/VolumeUnit) onto what schedules can show; unknowns → metric metres. */
export function scheduleUnitsFromConfig(cfg: { length?: string; area?: string; volume?: string } | null | undefined): ScheduleDisplayUnits {
  const l = cfg?.length;
  const length: ScheduleLengthUnit = l === "mm" || l === "cm" || l === "m" || l === "in" || l === "ft" || l === "ft-in" ? l : "m";
  const area: ScheduleAreaUnit = cfg?.area === "ft2" ? "ft2" : "m2";
  const volume: ScheduleVolumeUnit = cfg?.volume === "ft3" ? "ft3" : "m3";
  return { length, area, volume };
}

const M_PER_FT = 0.3048;
const M2_PER_FT2 = M_PER_FT * M_PER_FT;
const M3_PER_FT3 = M_PER_FT * M_PER_FT * M_PER_FT;

const LENGTH_FACTOR: Record<Exclude<ScheduleLengthUnit, "ft-in">, number> = { mm: 1000, cm: 100, m: 1, in: 1 / 0.0254, ft: 1 / M_PER_FT };
const LENGTH_LABEL: Record<ScheduleLengthUnit, string> = { mm: "mm", cm: "cm", m: "m", in: "in", ft: "ft", "ft-in": "" };

/** Unit text for a header: converted label, original label for non-spatial columns, "" when the value text carries its own unit (ft-in). A per-column unitOverride replaces the label only (never converts); "" hides it. */
export function scheduleUnitLabel(col: ColLike, u: ScheduleDisplayUnits = SCHEDULE_UNITS_METRIC): string | undefined {
  if (col.unitOverride !== undefined) return col.unitOverride || undefined;
  const q = scheduleQuantity(col);
  if (q === "length") return LENGTH_LABEL[u.length] || undefined;
  if (q === "area") return u.area === "ft2" ? "ft²" : "m²";
  if (q === "volume") return u.volume === "ft3" ? "ft³" : "m³";
  return col.unit;
}

/** Header text: "Name (unit)" using the display unit. */
export function scheduleHeaderText(col: ColLike & { header: string }, u: ScheduleDisplayUnits = SCHEDULE_UNITS_METRIC): string {
  const unit = scheduleUnitLabel(col, u);
  return col.header + (unit ? ` (${unit})` : "");
}

/** Default precision per format — the pre-Wave-2 output, byte-for-byte. */
function defaultDecimals(col: ColLike): number {
  if (col.format === "count") return 0;
  if (col.format === "percent") return 1;
  if (col.format === "currency") return 2;
  return 3;
}

function columnDecimals(col: ColLike): number {
  const d = col.decimals;
  return typeof d === "number" && Number.isFinite(d)
    ? Math.max(0, Math.min(6, Math.round(d)))
    : defaultDecimals(col);
}

/**
 * Cell text. SI input; spatial columns converted to the display units,
 * everything else exactly as before. Per-column decimals/prefix/suffix
 * (Batch 7 Wave 2) apply only when set; decimals do not apply to ft-in
 * length text (the fraction is the precision) or to text/date cells.
 * An empty cell stays empty — no dangling currency symbol.
 */
export function formatScheduleValue(col: ColLike, value: string | number | null, u: ScheduleDisplayUnits = SCHEDULE_UNITS_METRIC): string {
  if (value == null || value === "") return "";
  const wrap = (text: string): string =>
    text === "" ? "" : `${col.prefix ?? ""}${text}${col.suffix ?? ""}`;
  if (col.format === "text" || col.format === "date" || col.format === "image") return wrap(String(value));
  const n = typeof value === "number" ? value : parseFloat(String(value));
  if (!Number.isFinite(n)) return wrap(String(value));
  const dec = columnDecimals(col);
  if (col.format === "count") {
    return wrap(col.decimals === undefined ? String(Math.round(n)) : n.toFixed(dec));
  }
  if (col.format === "currency") return wrap(n.toFixed(dec));
  if (col.format === "percent") return wrap(`${n.toFixed(dec)}%`);
  const q = scheduleQuantity(col);
  if (q === "length") {
    if (u.length === "ft-in") return wrap(formatFeetInches(n / 0.0254));
    return wrap((n * LENGTH_FACTOR[u.length]).toFixed(dec));
  }
  if (q === "area" && u.area === "ft2") return wrap((n / M2_PER_FT2).toFixed(dec));
  if (q === "volume" && u.volume === "ft3") return wrap((n / M3_PER_FT3).toFixed(dec));
  return wrap(n.toFixed(dec));
}

/** Alignment a column renders with, panel and sheet alike (Batch 7 Wave 2). */
export function scheduleColumnAlign(
  col: { format?: string; align?: string },
): "left" | "center" | "right" {
  if (col.align === "left" || col.align === "center" || col.align === "right") return col.align;
  return col.format !== "text" && col.format !== "date" && col.format !== "image" ? "right" : "left";
}

/**
 * One-line summary of an embedded sub-row (Batch 7 Wave 3): its own
 * columns rendered "Header: value · …", indented under the parent.
 * Panel and sheet share this so paper and screen list the same
 * embedded detail. Blank values are skipped, never printed as
 * empty labels.
 */
export function embeddedRowSummary(
  columns: readonly { key: string; header: string; format?: string; unit?: string }[],
  values: Record<string, string | number | null>,
  u: ScheduleDisplayUnits = SCHEDULE_UNITS_METRIC,
): string {
  const parts: string[] = [];
  for (const col of columns) {
    const text = formatScheduleValue(col, values[col.key] ?? null, u);
    if (text) parts.push(`${col.header}: ${text}`);
  }
  return parts.join(" · ");
}
