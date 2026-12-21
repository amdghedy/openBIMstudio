/**
 * Schedule run export (Batch 7 Wave 4, audit 69) — CSV and Excel of
 * the RUN, not the definition (definition JSON export already lives
 * in schedule-store).
 *
 * Both formats carry: title row, header row with units, every
 * display row (data, group header, subtotal footer, embedded) and
 * the grand-total row. A leading "Row" column marks non-data rows
 * ("Group" / "Subtotal" / "Embedded" / "Grand total") so a
 * spreadsheet reader can filter them out — they are never silently
 * mixed into the data.
 *
 * CSV values are the formatted panel text (display units, decimals,
 * prefix/suffix). Excel numeric cells carry the raw SI number so
 * they can be summed in Excel; the header names the unit. Image
 * columns export their reference text in both.
 *
 * The .xlsx is a real OOXML package written with the repo's stored
 * ZIP writer (modules/export/zip-store) — no spreadsheet library is
 * bundled, and the extension matches the content.
 */
import { zipStore } from "../export/zip-store";
import {
  embeddedRowSummary,
  formatScheduleValue,
  scheduleHeaderText,
  SCHEDULE_UNITS_METRIC,
  type ScheduleDisplayUnits,
} from "./schedule-display";
import type {
  ScheduleColumn,
  ScheduleDefinition,
  ScheduleRow,
  ScheduleRun,
} from "./schedule-types";

export interface ScheduleExportTable {
  title: string;
  headers: string[];
  /** Row-kind marker + formatted cells, aligned with headers. */
  rows: { kind: string; cells: string[]; raw: (string | number | null)[] }[];
}

function rowKind(row: ScheduleRow): string {
  if (row.embedded) return "Embedded";
  if (row.subtotal) return row.subtotalValues ? "Subtotal" : "Group";
  return "";
}

function cellRaw(col: ScheduleColumn, row: ScheduleRow): string | number | null {
  if (row.subtotal) {
    if (row.subtotalValues && col.key in row.subtotalValues) {
      return row.subtotalValues[col.key];
    }
    return col.key in row.values ? row.values[col.key] : null;
  }
  return row.values[col.key] ?? null;
}

/**
 * The export table shared by CSV and Excel: visible columns only
 * (hidden columns do not print, so they do not export), formatted
 * exactly as the panel/sheet format them.
 */
export function scheduleExportTable(
  defn: ScheduleDefinition,
  run: Pick<ScheduleRun, "rows" | "totals">,
  units: ScheduleDisplayUnits = SCHEDULE_UNITS_METRIC,
): ScheduleExportTable {
  const cols = defn.columns.filter((c) => !c.hidden);
  const headers = ["Row", ...cols.map((c) => scheduleHeaderText(c, units))];
  const rows: ScheduleExportTable["rows"] = [];
  let dataRows = 0;
  for (const row of run.rows) {
    if (row.embedded) {
      const summary = embeddedRowSummary(defn.embedded?.columns ?? [], row.values, units);
      rows.push({
        kind: "Embedded",
        cells: cols.map((_, i) => (i === 0 ? summary : "")),
        raw: cols.map((_, i) => (i === 0 ? summary : null)),
      });
      continue;
    }
    if (!row.subtotal) dataRows++;
    rows.push({
      kind: rowKind(row),
      cells: cols.map((c) => formatScheduleValue(c, cellRaw(c, row), units)),
      raw: cols.map((c) => cellRaw(c, row)),
    });
  }
  if (defn.showTotals !== false) {
    rows.push({
      kind: "Grand total",
      cells: cols.map((c, i) => {
        if (i === 0) return `Grand total (${dataRows} rows)`;
        const t = run.totals?.[c.key];
        return t != null ? formatScheduleValue(c, t, units) : "";
      }),
      raw: cols.map((c, i) =>
        i === 0 ? `Grand total (${dataRows} rows)` : run.totals?.[c.key] ?? null,
      ),
    });
  }
  return { title: defn.name, headers, rows };
}

/* ── CSV ─────────────────────────────────────────────────────────────── */

function csvField(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function scheduleRunToCsv(
  defn: ScheduleDefinition,
  run: Pick<ScheduleRun, "rows" | "totals">,
  units: ScheduleDisplayUnits = SCHEDULE_UNITS_METRIC,
): string {
  const table = scheduleExportTable(defn, run, units);
  const lines: string[] = [];
  lines.push(csvField(table.title));
  lines.push(table.headers.map(csvField).join(","));
  for (const row of table.rows) {
    lines.push([row.kind, ...row.cells].map(csvField).join(","));
  }
  // BOM so Excel reads UTF-8 (units like m²) correctly; CRLF per RFC 4180.
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

/* ── Excel (.xlsx, minimal OOXML) ────────────────────────────────────── */

function xmlEscape(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 0-based column index → spreadsheet letters (A, B, …, AA). */
export function xlsxColumnName(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sheetNameFor(title: string): string {
  const clean = title.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31);
  return clean || "Schedule";
}

const NUMERIC_FORMATS = new Set([
  "number", "length", "area", "volume", "count", "currency", "percent", "formula",
]);

/**
 * A real .xlsx: [Content_Types].xml, workbook, one worksheet,
 * minimal styles (bold title/header/total). Numeric columns write
 * raw numbers; everything else inline strings. No external refs,
 * no macros — the file opens in Excel/LibreOffice as written.
 */
export function scheduleRunToXlsx(
  defn: ScheduleDefinition,
  run: Pick<ScheduleRun, "rows" | "totals">,
  units: ScheduleDisplayUnits = SCHEDULE_UNITS_METRIC,
): Uint8Array {
  const table = scheduleExportTable(defn, run, units);
  const cols = defn.columns.filter((c) => !c.hidden);
  const enc = new TextEncoder();
  const sheetName = sheetNameFor(table.title);

  const cellXml = (
    colIdx: number,
    rowIdx: number,
    value: string | number | null,
    style: number,
    numeric: boolean,
  ): string => {
    const ref = `${xlsxColumnName(colIdx)}${rowIdx + 1}`;
    const s = style ? ` s="${style}"` : "";
    if (value === null || value === "") return `<c r="${ref}"${s}/>`;
    if (numeric && typeof value === "number" && Number.isFinite(value)) {
      return `<c r="${ref}"${s}><v>${value}</v></c>`;
    }
    return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(String(value))}</t></is></c>`;
  };

  const sheetRows: string[] = [];
  // Title (bold, style 1), header (bold, style 1), data, totals (bold).
  sheetRows.push(
    `<row r="1">${cellXml(0, 0, table.title, 1, false)}</row>`,
  );
  sheetRows.push(
    `<row r="2">${table.headers.map((h, i) => cellXml(i, 1, h, 1, false)).join("")}</row>`,
  );
  table.rows.forEach((row, r) => {
    const rowIdx = r + 2;
    const style = row.kind === "Grand total" || row.kind === "Subtotal" ? 1 : 0;
    const cells = [
      cellXml(0, rowIdx, row.kind, style, false),
      ...row.raw.map((v, i) =>
        cellXml(i + 1, rowIdx, v, style, NUMERIC_FORMATS.has(cols[i]?.format ?? "")),
      ),
    ];
    sheetRows.push(`<row r="${rowIdx + 1}">${cells.join("")}</row>`);
  });

  const colWidths = table.headers
    .map((h, i) => {
      const w = i === 0 ? 14 : Math.max(12, Math.min(42, h.length + 6));
      return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
    })
    .join("");

  const worksheet =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    `<cols>${colWidths}</cols>` +
    `<sheetData>${sheetRows.join("")}</sheetData></worksheet>`;

  const workbook =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="${xmlEscape(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`;

  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `</Types>`;

  const styles =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
    `<fills count="2"><fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill></fills>` +
    `<borders count="1"><border/></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>` +
    `</styleSheet>`;

  return zipStore([
    { name: "[Content_Types].xml", data: enc.encode(contentTypes) },
    { name: "_rels/.rels", data: enc.encode(rootRels) },
    { name: "xl/workbook.xml", data: enc.encode(workbook) },
    { name: "xl/_rels/workbook.xml.rels", data: enc.encode(workbookRels) },
    { name: "xl/worksheets/sheet1.xml", data: enc.encode(worksheet) },
    { name: "xl/styles.xml", data: enc.encode(styles) },
  ]);
}

/** Download filename from the schedule name, extension honest. */
export function scheduleExportFilename(name: string, ext: "csv" | "xlsx"): string {
  const clean = name.replace(/[\\/:*?"<>|]/g, " ").trim().replace(/\s+/g, "-");
  return `${clean || "schedule"}.${ext}`;
}
