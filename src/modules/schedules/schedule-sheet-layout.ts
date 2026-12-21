/**
 * Schedule sheet layout — pure table layout + Scene2D assembly for
 * kind:"schedule" sheet views.
 *
 * A schedule is data, not a projection: the scene is emitted at true paper
 * size (1 scene unit = 1 mm of paper / 1000 world metres) and the sheet
 * viewport is placed at scale 1:1, so the table prints exactly as laid out.
 *
 * Layout mirrors the Schedules panel: hidden columns dropped, group indents,
 * subtotal rows from subtotalValues, grand-total row from run.totals,
 * "name (unit)" headers. Cell formatting intentionally mirrors the panel's
 * formatCell — kept pure here so the module stays DOM-free (house test
 * pattern compiles this file standalone).
 */

import type { Scene2D, SceneEntity, StrokeStyle } from "../views/scene";
import { emptyScene } from "../views/scene";
import type {
  ScheduleColumn,
  ScheduleDefinition,
  ScheduleRow,
  ScheduleRun,
} from "./schedule-types";
import { embeddedRowSummary, formatScheduleValue, scheduleColumnAlign, scheduleHeaderText, SCHEDULE_UNITS_METRIC, type ScheduleDisplayUnits } from "./schedule-display";

export { scheduleColumnAlign };
import { conditionalCellStyle, parseScheduleColor, type ConditionalCellStyle } from "./schedule-editor";

/* ── Paper metrics (mm) ──────────────────────────────────────────────── */

export const SCHEDULE_TITLE_H_MM = 7;
export const SCHEDULE_HEADER_H_MM = 6;
export const SCHEDULE_ROW_H_MM = 5;
/** Data-row height when an image column prints thumbnails (Wave 4). */
export const SCHEDULE_IMAGE_ROW_H_MM = 14;
/** Default paper width of an image column (Wave 4). */
export const SCHEDULE_IMAGE_COL_MM = 24;
export const SCHEDULE_CELL_PAD_MM = 1.5;
export const SCHEDULE_MIN_COL_MM = 18;
export const SCHEDULE_MAX_COL_MM = 60;
export const SCHEDULE_CELL_CHAR_MM = 1.35;

const COL_GRID: StrokeStyle = { color: "#9ca3af", widthPt: 0.18, dash: null };
const TABLE_BORDER: StrokeStyle = { color: "#111827", widthPt: 0.35, dash: null };
const HEADER_FILL = "#e5e7eb";
const SUBTOTAL_FILL = "#f3f4f6";
const HEADER_TEXT = "#374151";
const CELL_TEXT = "#111827";
const SUBTOTAL_TEXT = "#1e3a8a";

const TEXT_LAYER: keyof Scene2D["layers"] = "symbols";

/* ── Cell formatting (mirrors the Schedules panel) ───────────────────── */

export function formatScheduleCell(
  col: Pick<ScheduleColumn, "format"> &
    Partial<Pick<ScheduleColumn, "unit" | "decimals" | "unitOverride" | "prefix" | "suffix">>,
  value: string | number | null,
  units: ScheduleDisplayUnits = SCHEDULE_UNITS_METRIC,
): string {
  return formatScheduleValue(col, value, units);
}

/**
 * Keep text WinAnsi-safe: pdf-lib StandardFonts throw on code points
 * outside WinAnsi (e.g. CJK, ㎡). Latin-1 plus the common typographic
 * extras are kept; everything else becomes "?".
 */
const WINANSI_EXTRA = new Set<string>(
  ["€", "‚", "ƒ", "„", "…", "†", "‡", "ˆ", "‰", "Š", "‹", "Œ", "Ž", "‘", "’", "“",
   "”", "•", "–", "—", "˜", "™", "š", "›", "œ", "ž", "Ÿ"].map((c) => c),
);

export function sanitizeScheduleText(s: string): string {
  let out = "";
  for (const ch of String(s)) {
    const code = ch.codePointAt(0) ?? 0;
    out += code <= 0xff || WINANSI_EXTRA.has(ch) ? ch : "?";
  }
  return out;
}

/* ── Column widths ───────────────────────────────────────────────────── */

export interface ScheduleTableColumn {
  key: string;
  header: string;
  widthMM: number;
  numeric: boolean;
  format: ScheduleColumn["format"];
  /** SI unit label of the source column (used to class formula columns for unit conversion). */
  unit?: string;
  /** Resolved alignment (per-column override, else text left / numeric right). */
  align: "left" | "center" | "right";
  /** Per-column format carried through so cells format as in the panel. */
  decimals?: number;
  unitOverride?: string;
  prefix?: string;
  suffix?: string;
}


export function visibleScheduleColumns(defn: ScheduleDefinition): ScheduleColumn[] {
  return defn.columns.filter((c) => !c.hidden);
}

export function columnWidthsMM(
  defn: ScheduleDefinition,
  run: Pick<ScheduleRun, "rows">,
  units: ScheduleDisplayUnits = SCHEDULE_UNITS_METRIC,
): ScheduleTableColumn[] {
  const cols = visibleScheduleColumns(defn);
  return cols.map((col) => {
    const header = scheduleHeaderText(col, units);
    // Image column (Wave 4): the cell is a thumbnail, not text — the
    // reference string (a data URL can be kilobytes) must not size
    // the column. Fixed paper width unless widthMM overrides.
    if (col.format === "image") {
      const widthMM =
        typeof col.widthMM === "number" && Number.isFinite(col.widthMM) && col.widthMM > 0
          ? Math.max(8, Math.min(160, col.widthMM))
          : SCHEDULE_IMAGE_COL_MM;
      return {
        key: col.key, header, widthMM, numeric: false, format: col.format,
        align: scheduleColumnAlign(col),
      };
    }
    let maxChars = header.length;
    for (const row of run.rows) {
      const cell = cellValueFor(col, row);
      maxChars = Math.max(maxChars, formatScheduleCell(col, cell, units).length);
    }
    maxChars = Math.min(maxChars, 40);
    const contentW = Math.ceil(maxChars * SCHEDULE_CELL_CHAR_MM) + 2 * SCHEDULE_CELL_PAD_MM + 1;
    const hintW = (col.width ?? 0) * 0.12; // px → mm hint, default 120px ⇒ no floor effect
    // Per-column paper width override (Batch 7 Wave 2): honoured as
    // set, clamped only to a printable 8–160 mm.
    const widthMM =
      typeof col.widthMM === "number" && Number.isFinite(col.widthMM) && col.widthMM > 0
        ? Math.max(8, Math.min(160, col.widthMM))
        : Math.min(
            SCHEDULE_MAX_COL_MM,
            Math.max(SCHEDULE_MIN_COL_MM, contentW, hintW),
          );
    return {
      key: col.key,
      header,
      widthMM: Math.round(widthMM * 10) / 10,
      numeric: col.format !== "text" && col.format !== "date",
      format: col.format,
      align: scheduleColumnAlign(col),
      ...(col.unit !== undefined ? { unit: col.unit } : {}),
      ...(col.decimals !== undefined ? { decimals: col.decimals } : {}),
      ...(col.unitOverride !== undefined ? { unitOverride: col.unitOverride } : {}),
      ...(col.prefix !== undefined ? { prefix: col.prefix } : {}),
      ...(col.suffix !== undefined ? { suffix: col.suffix } : {}),
    };
  });
}

function cellValueFor(pick: Pick<ScheduleColumn, "key">, row: ScheduleRow): string | number | null {
  if (row.subtotal) {
    if (row.subtotalValues && pick.key in row.subtotalValues) return row.subtotalValues[pick.key];
    if (pick.key in row.values) return row.values[pick.key];
    return null;
  }
  return row.values[pick.key] ?? null;
}

/* ── Table layout ────────────────────────────────────────────────────── */

export interface ScheduleTableRow {
  kind: "data" | "subtotal" | "placeholder" | "embedded";
  depth: number;
  cells: string[];
  /** Image reference per cell (image columns, data rows); null elsewhere. */
  imageCells?: (string | null)[];
  /** Paper height of this row (image rows are taller). */
  heightMM: number;
  /** Conditional-formatting style per cell (data rows only, matching
   *  the panel); undefined where no rule applies. */
  cellStyles?: (ConditionalCellStyle | undefined)[];
}

export interface ScheduleTableLayout {
  title: string;
  cols: ScheduleTableColumn[];
  rows: ScheduleTableRow[];
  hasTotals: boolean;
  totalsCells: string[];
  tableW: number;
  tableH: number;
}

export interface ScheduleLayoutOptions {
  /** Printed title override (split parts: "Name (2 of 3)"). */
  title?: string;
  /** Placeholder text when the run slice is empty (split part past
   *  the end of a shrunken run). */
  emptyMessage?: string;
}

export function layoutScheduleTable(
  defn: ScheduleDefinition,
  run: Pick<ScheduleRun, "rows" | "totals" | "filteredOutCount">,
  units: ScheduleDisplayUnits = SCHEDULE_UNITS_METRIC,
  opts: ScheduleLayoutOptions = {},
): ScheduleTableLayout {
  const cols = columnWidthsMM(defn, run, units);
  const rows: ScheduleTableRow[] = [];

  if (!cols.length) {
    rows.push({ kind: "placeholder", depth: 0, cells: ["All columns hidden."], heightMM: SCHEDULE_ROW_H_MM });
    return {
      title: opts.title ?? defn.name,
      cols,
      rows,
      hasTotals: false,
      totalsCells: [],
      tableW: SCHEDULE_MIN_COL_MM,
      tableH: SCHEDULE_HEADER_H_MM + SCHEDULE_ROW_H_MM,
    };
  }

  let dataRows = 0;
  if (!run.rows.length) {
    // Honest empty state: filters that excluded real rows are not
    // "no elements" (Batch 7 Wave 2).
    const filtered = run.filteredOutCount ?? 0;
    rows.push({
      kind: "placeholder",
      depth: 0,
      heightMM: SCHEDULE_ROW_H_MM,
      cells: [
        opts.emptyMessage ??
          (filtered > 0
            ? `0 rows — filters exclude everything (${filtered} excluded).`
            : "No elements in this category."),
      ],
    });
  } else {
    for (const r of run.rows) {
      if (r.embedded) {
        // Embedded sub-row (Batch 7 Wave 3): its own columns as one
        // indented summary line under the parent, same text as the
        // panel. Not a data row for the grand-total count.
        const summary = embeddedRowSummary(
          defn.embedded?.columns ?? [],
          r.values,
          units,
        );
        rows.push({
          kind: "embedded",
          depth: 1,
          heightMM: SCHEDULE_ROW_H_MM,
          cells: cols.map((c, i) => (i === 0 ? `    ${summary}` : "")),
        });
      } else if (r.subtotal) {
        rows.push({
          kind: "subtotal",
          depth: Math.max(0, r.depth ?? 0),
          heightMM: SCHEDULE_ROW_H_MM,
          cells: cols.map((c) => formatScheduleCell(
            c,
            cellValueFor({ key: c.key } as ScheduleColumn, r),
            units,
          )),
        });
      } else {
        dataRows++;
        const hasImage = cols.some((c) => c.format === "image");
        rows.push({
          kind: "data",
          depth: Math.max(-1, r.depth ?? -1),
          heightMM: hasImage ? SCHEDULE_IMAGE_ROW_H_MM : SCHEDULE_ROW_H_MM,
          imageCells: cols.map((c) => {
            if (c.format !== "image") return null;
            const raw = c.key in r.values ? r.values[c.key] : null;
            return typeof raw === "string" && raw ? raw : null;
          }),
          cells: cols.map((c) => {
            const raw = c.key in r.values ? r.values[c.key] : null;
            // Image cells print the thumbnail (scene image entity),
            // not the reference text; no reference = blank cell.
            if (c.format === "image") return "";
            const text = formatScheduleCell(c, raw, units);
            // Group indent: text columns only — leading spaces would break numeric alignment.
            return c.numeric ? text : " ".repeat(Math.max(0, r.depth ?? 0) * 2) + text;
          }),
          // Same shared evaluation as the panel (schedule-editor.ts),
          // so the sheet shows exactly the fills the panel showed.
          cellStyles: cols.map(
            (c) => conditionalCellStyle(defn.conditionalFormatting, r.values, c.key) ?? undefined,
          ),
        });
      }
    }
  }

  const hasTotals = defn.showTotals !== false;
  const totalsCells = cols.map((c, i) => {
    if (i === 0) return `Grand total (${dataRows} rows)`;
    const t = run.totals?.[c.key];
    return t != null ? formatScheduleCell(c, t, units) : "";
  });

  const tableH =
    SCHEDULE_HEADER_H_MM +
    rows.reduce((sum, r) => sum + r.heightMM, 0) +
    (hasTotals ? SCHEDULE_ROW_H_MM + 1 : 0);
  const tableW = cols.reduce((sum, c) => sum + c.widthMM, 0);

  return {
    title: opts.title ?? defn.name,
    cols,
    rows,
    hasTotals,
    totalsCells,
    tableW: Math.round(tableW * 10) / 10,
    tableH,
  };
}

/* ── Scene assembly ──────────────────────────────────────────────────── */

const mm = (v: number): number => v / 1000;

function text(
  x: number, z: number, value: string, sizePt: number, color: string,
  anchor: "start" | "middle" | "end" = "start",
): SceneEntity {
  return {
    kind: "text", x: mm(x), z: mm(z), text: sanitizeScheduleText(value),
    anchor, sizePt, rotation: 0, color,
  };
}

function line(x1: number, z1: number, x2: number, z2: number, stroke: StrokeStyle): SceneEntity {
  return { kind: "line", x1: mm(x1), z1: mm(z1), x2: mm(x2), z2: mm(z2), stroke };
}

function filledRect(
  x0: number, z0: number, x1: number, z1: number, color: string, opacity = 1,
): SceneEntity {
  return {
    kind: "polyline", closed: true,
    points: [[mm(x0), mm(z0)], [mm(x1), mm(z0)], [mm(x1), mm(z1)], [mm(x0), mm(z1)]],
    stroke: COL_GRID, fill: { color, opacity },
  };
}

/** Text x + anchor for a cell, from the column's resolved alignment. */
function alignedText(
  align: "left" | "center" | "right", x0: number, x1: number,
): { x: number; anchor: "start" | "middle" | "end" } {
  if (align === "right") return { x: x1 - SCHEDULE_CELL_PAD_MM, anchor: "end" };
  if (align === "center") return { x: (x0 + x1) / 2, anchor: "middle" };
  return { x: x0 + SCHEDULE_CELL_PAD_MM, anchor: "start" };
}

export function buildScheduleSceneFromRun(
  defn: ScheduleDefinition,
  run: Pick<ScheduleRun, "rows" | "totals" | "filteredOutCount">,
  units: ScheduleDisplayUnits = SCHEDULE_UNITS_METRIC,
  opts: ScheduleLayoutOptions = {},
): Scene2D {
  const layout = layoutScheduleTable(defn, run, units, opts);
  const scene = emptyScene();
  const W = layout.tableW;
  const H = layout.tableH;

  // Title above the table (true paper size, bold-ish by darkness).
  scene.layers[TEXT_LAYER].push(text(0, SCHEDULE_TITLE_H_MM - 3, layout.title, 3.5, "#111827"));

  const colX: number[] = [];
  let acc = 0;
  for (const c of layout.cols) { colX.push(acc); acc += c.widthMM; }
  const colEdges = [...colX, W];

  const headerTop = 0;
  const headerBottom = headerTop - SCHEDULE_HEADER_H_MM;
  let y = headerBottom;

  // Header band + header labels
  scene.layers.project.push(filledRect(0, headerTop, W, headerBottom, HEADER_FILL));
  layout.cols.forEach((c, i) => {
    const { x, anchor } = alignedText(c.align, colX[i], colEdges[i + 1]);
    scene.layers[TEXT_LAYER].push(
      text(x, headerTop - (SCHEDULE_HEADER_H_MM + 2.1) / 2, c.header, 2.1, HEADER_TEXT, anchor),
    );
  });

  // Data / subtotal / placeholder rows
  for (const r of layout.rows) {
    const top = y;
    const bottom = y - r.heightMM;
    if (r.kind === "subtotal") scene.layers.project.push(filledRect(0, top, W, bottom, SUBTOTAL_FILL));
    // Conditional-formatting cell fills (Batch 7 Wave 2): one rect per
    // styled cell — a whole-row rule styles every cell, so the row
    // reads as one band. Colours are normalized to hex + opacity for
    // the SVG/PDF/CAD renderers; an unparseable colour draws nothing
    // rather than a wrong fill.
    if (r.kind === "data" && r.cellStyles) {
      r.cellStyles.forEach((style, i) => {
        const parsed = parseScheduleColor(style?.bg);
        if (!parsed || !layout.cols[i]) return;
        scene.layers.project.push(
          filledRect(colX[i], top, colEdges[i + 1], bottom, parsed.color, parsed.opacity),
        );
      });
    }
    if ((r.kind === "placeholder" || r.kind === "embedded") && layout.cols.length) {
      scene.layers[TEXT_LAYER].push(
        text(colX[0] + SCHEDULE_CELL_PAD_MM, top - (r.heightMM + 2.2) / 2, r.cells[0] ?? "", 2.2, "#6b7280"),
      );
    } else {
      r.cells.forEach((cell, i) => {
        const c = layout.cols[i];
        if (!c || cell === "") return;
        const { x, anchor } = alignedText(c.align, colX[i], colEdges[i + 1]);
        const z = top - (r.heightMM + 2.2) / 2;
        const fg = r.kind === "data" ? parseScheduleColor(r.cellStyles?.[i]?.fg) : null;
        const color = fg?.color ?? (r.kind === "subtotal" ? SUBTOTAL_TEXT : CELL_TEXT);
        scene.layers[TEXT_LAYER].push(text(x, z, cell, 2.2, color, anchor));
      });
    }
    // Image thumbnails (Wave 4): a raster scene entity inset in the
    // cell. SVG renders it as <image>; PDF embeds PNG/JPEG data
    // URLs and states the reference for anything else.
    if (r.kind === "data" && r.imageCells) {
      r.imageCells.forEach((href, i) => {
        if (!href || !layout.cols[i]) return;
        const inset = 1;
        scene.layers[TEXT_LAYER].push({
          kind: "image",
          x: mm(colX[i] + inset),
          z: mm(top - inset),
          w: mm(Math.max(1, layout.cols[i].widthMM - 2 * inset)),
          h: mm(Math.max(1, r.heightMM - 2 * inset)),
          href,
          alt: "Schedule image",
        });
      });
    }
    y = bottom;
  }

  // Grand-total row
  if (layout.hasTotals) {
    const top = y;
    const bottom = y - (SCHEDULE_ROW_H_MM + 1);
    scene.layers.project.push(line(0, top, W, top, TABLE_BORDER));
    layout.totalsCells.forEach((cell, i) => {
      const c = layout.cols[i];
      if (!c || cell === "") return;
      // The "Grand total (n rows)" label stays left whatever the
      // first column's alignment; the numbers follow their columns.
      const { x, anchor } = alignedText(i === 0 ? "left" : c.align, colX[i], colEdges[i + 1]);
      scene.layers[TEXT_LAYER].push(
        text(x, top - ((SCHEDULE_ROW_H_MM + 1) + 2.2) / 2, cell, 2.2, "#111827", anchor),
      );
    });
    y = bottom;
  }

  const tableBottom = y;

  // Grid: horizontal row rules + vertical column rules + outer border.
  {
    let z = headerBottom;
    scene.layers.project.push(line(0, z, W, z, COL_GRID));
    for (const r of layout.rows) {
      z -= r.heightMM;
      scene.layers.project.push(line(0, z, W, z, COL_GRID));
    }
  }
  for (const x of colEdges) {
    scene.layers.project.push(line(x, headerTop, x, tableBottom, COL_GRID));
  }
  scene.layers.project.push({
    kind: "polyline", closed: true,
    points: [[mm(0), mm(headerTop)], [mm(W), mm(headerTop)], [mm(W), mm(tableBottom)], [mm(0), mm(tableBottom)]],
    stroke: TABLE_BORDER,
  });

  scene.bounds = { minX: 0, minZ: mm(tableBottom), maxX: mm(W), maxZ: mm(SCHEDULE_TITLE_H_MM) };
  scene.generatedAt = Date.now();
  return scene;
}

/** Placeholder scene for a misconfigured schedule view. */
export function emptyScheduleScene(message: string): Scene2D {
  const scene = emptyScene();
  scene.layers[TEXT_LAYER].push(text(0, 0, message, 3, "#6b7280"));
  scene.bounds = { minX: 0, minZ: mm(-6), maxX: mm(90), maxZ: mm(3) };
  scene.generatedAt = Date.now();
  return scene;
}

