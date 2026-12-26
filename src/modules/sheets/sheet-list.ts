/**
 * True Sheet List (Batch 6 Wave 3, audit 59).
 *
 * A saved SheetListDef — fields in order, filter, sort, grouping —
 * persisted with the project (sheets store, like viewport types) and
 * rendered LIVE wherever it is placed: the register panel table, a
 * "sheet-list" sheet annotation on a cover sheet, the SVG composer,
 * the sheet PDF and the batch plotter all build rows from the current
 * sheets + revisions at render time. Nothing is baked into static
 * text, so a renamed or revised sheet updates every placed list —
 * the stale hand-written index is exactly what this replaces.
 *
 * Rows derive from the drawing register (discipline/status from sheet
 * parameters, placeholder flag, revision currency), so the list, the
 * register and the transmittal cannot disagree.
 */
import type { SheetDef, SheetListDef, SheetListField } from "../projects/types";
import { buildDrawingRegister } from "./sheet-register";

export type { SheetListDef, SheetListField };

export const SHEET_LIST_FIELDS: SheetListField[] = [
  "number", "name", "discipline", "scale", "size", "revision",
  "revisionDate", "status", "drawnBy", "checkedBy", "placeholder",
  "currency",
];

export const SHEET_LIST_FIELD_LABELS: Record<SheetListField, string> = {
  number: "Sheet Number",
  name: "Sheet Name",
  discipline: "Discipline",
  scale: "Scale",
  size: "Size",
  revision: "Revision",
  revisionDate: "Revision Date",
  status: "Status",
  drawnBy: "Drawn By",
  checkedBy: "Checked By",
  placeholder: "Placeholder",
  currency: "Revision Currency",
};

/** Relative column widths for the printed table. */
const FIELD_WEIGHTS: Record<SheetListField, number> = {
  number: 1.1, name: 2.6, discipline: 1.4, scale: 0.9, size: 0.7,
  revision: 1.0, revisionDate: 1.1, status: 1.2, drawnBy: 1.0,
  checkedBy: 1.0, placeholder: 1.1, currency: 1.4,
};

export const DEFAULT_SHEET_LIST_ID = "sheet-list-default";

export function defaultSheetListDef(): SheetListDef {
  return {
    id: DEFAULT_SHEET_LIST_ID,
    name: "Default Sheet List",
    fields: [
      "number", "name", "discipline", "scale", "size",
      "revision", "revisionDate", "status", "currency",
    ],
    filter: { placeholder: "include" },
    sort: { field: "number", dir: "asc" },
    groupBy: "none",
  };
}

export function cloneSheetListDef(def: SheetListDef): SheetListDef {
  return {
    ...def,
    fields: [...def.fields],
    filter: { ...def.filter },
    sort: { ...def.sort },
  };
}

function isField(v: unknown): v is SheetListField {
  return typeof v === "string"
    && (SHEET_LIST_FIELDS as string[]).includes(v);
}

/** Validate/coerce an untrusted definition (project file, UI patch). */
export function normalizeSheetListDef(raw: unknown): SheetListDef | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  const fallback = defaultSheetListDef();
  const fieldsRaw = Array.isArray(r.fields) ? r.fields.filter(isField) : [];
  const fields = [...new Set(fieldsRaw)];
  const filterRaw = (r.filter && typeof r.filter === "object"
    ? r.filter : {}) as Record<string, unknown>;
  const placeholder = filterRaw.placeholder === "exclude"
    || filterRaw.placeholder === "only"
    ? filterRaw.placeholder : "include";
  const sortRaw = (r.sort && typeof r.sort === "object"
    ? r.sort : {}) as Record<string, unknown>;
  return {
    id: r.id,
    name: typeof r.name === "string" && r.name.trim()
      ? r.name.trim() : "Sheet List",
    fields: fields.length ? fields : [...fallback.fields],
    filter: {
      discipline: typeof filterRaw.discipline === "string"
        && filterRaw.discipline.trim()
        ? filterRaw.discipline.trim() : undefined,
      status: typeof filterRaw.status === "string" && filterRaw.status.trim()
        ? filterRaw.status.trim() : undefined,
      placeholder,
      search: typeof filterRaw.search === "string" && filterRaw.search.trim()
        ? filterRaw.search.trim() : undefined,
    },
    sort: {
      field: isField(sortRaw.field) ? sortRaw.field : "number",
      dir: sortRaw.dir === "desc" ? "desc" : "asc",
    },
    groupBy: r.groupBy === "discipline" || r.groupBy === "status"
      ? r.groupBy : "none",
  };
}

export interface SheetListRow {
  sheetId: string;
  /** Printed value per field (all fields, not only the chosen ones). */
  values: Record<SheetListField, string>;
  /** Group heading this row sits under ("" when ungrouped). */
  group: string;
  placeholder: boolean;
  currency: string;
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

/**
 * Rows for a definition against the current sheets: register data +
 * sheet parameters, filtered, sorted, grouped. Grouping sorts by the
 * group first (a grouped list reads discipline by discipline), then
 * by the chosen sort field; sheet number breaks ties.
 */
export function buildSheetListRows(
  sheets: SheetDef[], def: SheetListDef,
): SheetListRow[] {
  const register = new Map(
    buildDrawingRegister(sheets).map((r) => [r.sheetId, r]),
  );
  const f = def.filter;
  const search = (f.search ?? "").trim().toLowerCase();
  const rows: SheetListRow[] = [];
  for (const sheet of sheets) {
    const reg = register.get(sheet.id);
    if (!reg) continue;
    if (f.placeholder === "exclude" && reg.placeholder) continue;
    if (f.placeholder === "only" && !reg.placeholder) continue;
    if (f.discipline
      && reg.discipline.toLowerCase() !== f.discipline.toLowerCase()) continue;
    if (f.status
      && reg.status.toLowerCase() !== f.status.toLowerCase()) continue;
    const values: Record<SheetListField, string> = {
      number: reg.sheetNumber,
      // The register suffixes "(Placeholder)"; the list has its own
      // placeholder field, so the name stays the sheet's own name.
      name: sheet.name,
      discipline: reg.discipline,
      scale: reg.scale,
      size: reg.paperSize,
      revision: reg.currentRevision,
      revisionDate: reg.revisionDate,
      status: reg.status,
      drawnBy: reg.drawnBy,
      checkedBy: reg.sheetCheckedBy,
      placeholder: reg.placeholder ? "Yes" : "No",
      currency: reg.currencyLabel,
    };
    if (search) {
      const hay = [values.number, values.name, values.discipline,
        values.status, values.revision].join(" ").toLowerCase();
      if (!hay.includes(search)) continue;
    }
    const group = def.groupBy === "discipline"
      ? values.discipline
      : def.groupBy === "status" ? values.status : "";
    rows.push({
      sheetId: sheet.id, values, group,
      placeholder: reg.placeholder, currency: reg.currency,
    });
  }
  const dir = def.sort.dir === "desc" ? -1 : 1;
  rows.sort((a, b) => {
    if (def.groupBy !== "none") {
      const g = compareText(a.group, b.group);
      if (g) return g;
    }
    const primary = compareText(
      a.values[def.sort.field], b.values[def.sort.field],
    );
    if (primary) return primary * dir;
    return compareText(a.values.number, b.values.number);
  });
  return rows;
}

/** Consecutive groups in row order, for grouped rendering/exports. */
export function groupSheetListRows(
  rows: SheetListRow[],
): Array<{ group: string; rows: SheetListRow[] }> {
  const out: Array<{ group: string; rows: SheetListRow[] }> = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    if (last && last.group === row.group) last.rows.push(row);
    else out.push({ group: row.group, rows: [row] });
  }
  return out;
}

// ── Printed table layout (shared by live panel, SVG, PDF, batch) ────

export const SHEET_LIST_ROW_HEIGHT_MM = 6;

export interface SheetListTableCell {
  field: SheetListField;
  x: number;
  width: number;
  text: string;
}

export interface SheetListTableLine {
  kind: "title" | "header" | "group" | "row";
  /** Top of the line, sheet mm (top-down). */
  y: number;
  height: number;
  cells: SheetListTableCell[];
  /** Title/group text spanning the table. */
  text?: string;
  sheetId?: string;
}

export interface SheetListTableLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  rowHeight: number;
  lines: SheetListTableLine[];
}

/** Default printed width for a definition's chosen fields. */
export function sheetListTableWidth(def: SheetListDef): number {
  const total = def.fields.reduce((n, f) => n + FIELD_WEIGHTS[f], 0);
  return Math.min(380, Math.max(120, total * 22));
}

/**
 * The table as lines of cells at (x, y) sheet mm: list name title,
 * field header, group headings and one line per row. Every drawer
 * paints these lines, so columns and row height agree everywhere.
 */
export function sheetListTableLayout(
  def: SheetListDef,
  rows: SheetListRow[],
  x: number,
  y: number,
  width?: number,
  rowHeight: number = SHEET_LIST_ROW_HEIGHT_MM,
): SheetListTableLayout {
  const w = width && width > 40 ? width : sheetListTableWidth(def);
  const totalWeight = def.fields.reduce((n, f) => n + FIELD_WEIGHTS[f], 0);
  const columns: Array<{ field: SheetListField; x: number; width: number }> = [];
  let cx = x;
  for (const field of def.fields) {
    const cw = (FIELD_WEIGHTS[field] / totalWeight) * w;
    columns.push({ field, x: cx, width: cw });
    cx += cw;
  }
  const lines: SheetListTableLine[] = [];
  let cy = y;
  lines.push({
    kind: "title", y: cy, height: rowHeight + 1.5, cells: [],
    text: def.name,
  });
  cy += rowHeight + 1.5;
  lines.push({
    kind: "header", y: cy, height: rowHeight,
    cells: columns.map((c) => ({
      field: c.field, x: c.x, width: c.width,
      text: SHEET_LIST_FIELD_LABELS[c.field],
    })),
  });
  cy += rowHeight;
  for (const group of groupSheetListRows(rows)) {
    if (def.groupBy !== "none" && group.group) {
      lines.push({
        kind: "group", y: cy, height: rowHeight, cells: [],
        text: group.group,
      });
      cy += rowHeight;
    }
    for (const row of group.rows) {
      lines.push({
        kind: "row", y: cy, height: rowHeight, sheetId: row.sheetId,
        cells: columns.map((c) => ({
          field: c.field, x: c.x, width: c.width,
          text: row.values[c.field],
        })),
      });
      cy += rowHeight;
    }
  }
  if (!rows.length) {
    lines.push({
      kind: "group", y: cy, height: rowHeight, cells: [],
      text: "No sheets match this list.",
    });
    cy += rowHeight;
  }
  return { x, y, width: w, height: cy - y, rowHeight, lines };
}

export function escapeSheetListText(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Truncate to a column's printable width (~1.7 mm per character). */
export function fitSheetListText(text: string, columnWidthMm: number): string {
  const max = Math.max(3, Math.floor((columnWidthMm - 3) / 1.7));
  const t = String(text ?? "");
  return t.length > max ? `${t.slice(0, max - 2)}..` : t;
}

/** The placed table as an SVG fragment (composer + live panel). */
export function sheetListTableSvg(
  def: SheetListDef,
  rows: SheetListRow[],
  x: number,
  y: number,
  width?: number,
): string {
  const lay = sheetListTableLayout(def, rows, x, y, width);
  let out = "";
  for (const line of lay.lines) {
    if (line.kind === "title") {
      out += `<text x="${lay.x}" y="${(line.y + line.height - 2).toFixed(2)}" font-family="sans-serif" font-size="5" font-weight="700" fill="#0f172a">${escapeSheetListText(line.text ?? "")}</text>`;
      continue;
    }
    const fill = line.kind === "header"
      ? "#e2e8f0" : line.kind === "group" ? "#f1f5f9" : "#ffffff";
    out += `<rect x="${lay.x}" y="${line.y.toFixed(2)}" width="${lay.width}" height="${line.height}" fill="${fill}" stroke="#cbd5e1" stroke-width="0.3"/>`;
    if (line.kind === "group") {
      out += `<text x="${lay.x + 2}" y="${(line.y + line.height - 1.8).toFixed(2)}" font-family="sans-serif" font-size="3.2" font-weight="700" fill="#334155">${escapeSheetListText(line.text ?? "")}</text>`;
      continue;
    }
    for (const cell of line.cells) {
      const weight = line.kind === "header" || cell.field === "number"
        ? ` font-weight="700"` : "";
      const text = fitSheetListText(cell.text, cell.width);
      out += `<text x="${(cell.x + 2).toFixed(2)}" y="${(line.y + line.height - 1.8).toFixed(2)}" font-family="sans-serif" font-size="3.1" fill="#0f172a"${weight}>${escapeSheetListText(text)}</text>`;
    }
  }
  return `<g class="obs-sheet-list" data-sheet-list="${escapeSheetListText(def.id)}">${out}</g>`;
}

// ── Exports (selected fields only) ──────────────────────────────────

function csvCell(v: string): string {
  return `"${String(v ?? "").replace(/"/g, '""')}"`;
}

export function sheetListToCSV(def: SheetListDef, rows: SheetListRow[]): string {
  const lines: string[] = [
    def.fields.map((f) => SHEET_LIST_FIELD_LABELS[f]).join(","),
  ];
  for (const group of groupSheetListRows(rows)) {
    if (def.groupBy !== "none" && group.group) {
      lines.push(csvCell(group.group));
    }
    for (const row of group.rows) {
      lines.push(def.fields.map((f) => csvCell(row.values[f])).join(","));
    }
  }
  return lines.join("\n");
}

export function sheetListToHTML(
  def: SheetListDef, rows: SheetListRow[],
  projectName: string = "OpenBIM Studio Project",
): string {
  const esc = escapeSheetListText;
  const outstanding = rows.filter((r) => r.currency !== "current").length;
  const body: string[] = [];
  for (const group of groupSheetListRows(rows)) {
    if (def.groupBy !== "none" && group.group) {
      body.push(
        `<tr><td colspan="${def.fields.length}" style="background:#f1f5f9;font-weight:700;">${esc(group.group)}</td></tr>`,
      );
    }
    for (const row of group.rows) {
      body.push(`<tr>${def.fields.map((f) =>
        `<td>${f === "number" ? `<strong>${esc(row.values[f])}</strong>` : esc(row.values[f])}</td>`,
      ).join("")}</tr>`);
    }
  }
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${esc(def.name)} — ${esc(projectName)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 30px; color: #0f172a; }
    h1 { font-size: 20px; border-bottom: 2px solid #0284c7; padding-bottom: 8px; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 13px; }
    th, td { padding: 8px 12px; border: 1px solid #cbd5e1; text-align: start; }
    th { background: #f1f5f9; font-weight: 600; }
    tr:nth-child(even) { background: #f8fafc; }
    .warn { margin-top: 12px; padding: 10px 14px; border: 1px solid #fca5a5; background: #fef2f2; color: #991b1b; font-size: 13px; }
  </style>
</head>
<body>
  <h1>${esc(def.name)}</h1>
  <p>Project: <strong>${esc(projectName)}</strong> | Date: <strong>${new Date().toISOString().slice(0, 10)}</strong></p>
  ${outstanding
    ? `<div class="warn"><strong>${outstanding} of ${rows.length} sheet(s) are not at a recorded revision.</strong> Do not issue this transmittal until they are revised.</div>`
    : `<p>All ${rows.length} sheet(s) match their recorded revision.</p>`}
  <table>
    <thead><tr>${def.fields.map((f) => `<th>${esc(SHEET_LIST_FIELD_LABELS[f])}</th>`).join("")}</tr></thead>
    <tbody>${body.join("\n")}</tbody>
  </table>
</body>
</html>`;
}
