/**
 * Revision table for production sheets (Batch 6 Wave 3, audit 61).
 *
 * ONE shared model/layout, many drawers: the live Sheets panel, the
 * SVG composer, the sheet PDF and the batch plotter all read
 * `revisionTableRows` + `revisionTableLayout`, so the table cannot
 * disagree between screen and print. Columns are Rev / Date /
 * Description / Issued to / By — the issued-to data the record always
 * carried finally prints. Every visible revision for the sheet is
 * shown; when the space above/beside the titleblock cannot hold them
 * all, the latest rows print with an honest "+N earlier revisions"
 * row instead of the old silent six-row truncation. Placement follows
 * the titleblock layout family (Wave 1): bottom-band and compact sit
 * above the block at the right, a right-strip table sits to the left
 * of the strip, bottom-aligned with it.
 */
import type { RevisionRecord } from "./model";
import {
  titleblockLayout, type TitleblockRect,
} from "../sheets/sheet-furniture";
import type { TitleblockLayout } from "../projects/types";

export const REVISION_TABLE_ROW_HEIGHT_MM = 5.5;

export interface RevisionTableRow {
  rev: string;
  date: string;
  description: string;
  issuedTo: string;
  issuedBy: string;
  /** True for the "+N earlier revisions" honesty row. */
  note?: boolean;
}

export interface RevisionTableColumn {
  key: "rev" | "date" | "description" | "issuedTo" | "issuedBy";
  label: string;
  /** Offset from the table's left edge, mm. */
  x: number;
  width: number;
}

const COLUMN_DEFS: Array<{
  key: RevisionTableColumn["key"]; label: string; fraction: number;
}> = [
  { key: "rev", label: "REV", fraction: 0.14 },
  { key: "date", label: "DATE", fraction: 0.16 },
  { key: "description", label: "DESCRIPTION", fraction: 0.36 },
  { key: "issuedTo", label: "ISSUED TO", fraction: 0.20 },
  { key: "issuedBy", label: "BY", fraction: 0.14 },
];

/** Column geometry for a table of `width` mm (fractions of the width). */
export function revisionTableColumns(width: number): RevisionTableColumn[] {
  let x = 0;
  return COLUMN_DEFS.map((c) => {
    const w = width * c.fraction;
    const col = { key: c.key, label: c.label, x, width: w };
    x += w;
    return col;
  });
}

/**
 * Table rows for a sheet's revisions: visible only, oldest first by
 * sequence. `maxRows` caps the DATA rows printed (the header is
 * extra); overflow keeps the latest rows and prepends a note row
 * counting the earlier ones, so truncation is never silent.
 */
export function revisionTableRows(
  revisions: readonly RevisionRecord[],
  maxRows?: number,
): RevisionTableRow[] {
  const visible = revisions
    .filter((r) => r.visible !== false)
    .slice()
    .sort((a, b) => a.sequence - b.sequence);
  const toRow = (r: RevisionRecord): RevisionTableRow => ({
    rev: r.sequenceLabel || `Rev ${r.sequence}`,
    date: r.date || "",
    description: r.description || "",
    issuedTo: r.issuedTo || "",
    issuedBy: r.issuedBy || "",
  });
  if (maxRows === undefined || visible.length <= maxRows) {
    return visible.map(toRow);
  }
  const cap = Math.max(1, Math.floor(maxRows));
  // One of the capped rows is the note itself.
  const shown = visible.slice(-Math.max(0, cap - 1));
  const earlier = visible.length - shown.length;
  return [
    {
      rev: "", date: "",
      description: `+${earlier} earlier revision${earlier === 1 ? "" : "s"}`,
      issuedTo: "", issuedBy: "", note: true,
    },
    ...shown.map(toRow),
  ];
}

export interface RevisionTableLayout {
  /** Top-left, top-down sheet mm. */
  x: number;
  y: number;
  width: number;
  /** Header + data rows. */
  height: number;
  rowHeight: number;
  /** Data rows that fit (note row included when overflowing). */
  maxRows: number;
  columns: RevisionTableColumn[];
}

/**
 * Where the table sits for a titleblock layout family, and how many
 * rows fit there. The table grows upward from just above the
 * titleblock (bottom-band/compact, right-aligned with the block) or
 * leftward-adjacent to a right strip (bottom-aligned with the strip,
 * growing up). Height is capped at 45% of the sheet so a long history
 * cannot swallow the drawing — the note row says what was left out.
 * `titleblockRect` overrides the family geometry (the batch plotter's
 * enterprise block is not a TitleblockDef layout).
 */
export function revisionTableLayout(opts: {
  sheetW: number;
  sheetH: number;
  layout?: TitleblockLayout;
  margin?: number;
  rowCount: number;
  rowHeight?: number;
  titleblockRect?: TitleblockRect;
}): RevisionTableLayout {
  const margin = opts.margin ?? 6;
  const rowHeight = opts.rowHeight ?? REVISION_TABLE_ROW_HEIGHT_MM;
  const geo = titleblockLayout(
    opts.sheetW, opts.sheetH, { layout: opts.layout }, margin,
  );
  const rect = opts.titleblockRect ?? geo.rect;
  const layout = opts.layout ?? geo.layout;

  let width: number;
  let x: number;
  let bottom: number;
  if (layout === "right-strip" && !opts.titleblockRect) {
    width = Math.min(180, Math.max(80, rect.x - margin - 2));
    x = rect.x - 2 - width;
    bottom = rect.y + rect.height;
  } else {
    width = Math.min(190, Math.max(80, opts.sheetW - margin * 2));
    x = opts.sheetW - margin - width;
    bottom = rect.y - 2;
  }
  const available = Math.max(
    rowHeight * 2,
    Math.min(bottom - margin, opts.sheetH * 0.45),
  );
  const maxRows = Math.max(
    1, Math.floor(available / rowHeight) - 1,
  );
  const dataRows = Math.min(Math.max(0, opts.rowCount), maxRows);
  const height = (dataRows + 1) * rowHeight;
  return {
    x, y: bottom - height, width, height, rowHeight, maxRows,
    columns: revisionTableColumns(width),
  };
}

/** Escape text for SVG/XML. The old table injected raw user text. */
export function escapeRevisionTableText(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Truncate to a column's printable width (~1.7 mm per character). */
export function fitRevisionTableText(text: string, columnWidthMm: number): string {
  const max = Math.max(3, Math.floor((columnWidthMm - 3) / 1.7));
  const t = String(text ?? "");
  return t.length > max ? `${t.slice(0, max - 2)}..` : t;
}

/**
 * The table as an SVG fragment at (x, y) top-down mm. All rows print
 * unless `maxRows` caps them (with the earlier-revisions note row).
 */
export function renderRevisionTableSvg(
  revisions: RevisionRecord[],
  x: number,
  y: number,
  width: number = 170,
  rowHeight: number = REVISION_TABLE_ROW_HEIGHT_MM,
  maxRows?: number,
): string {
  const rows = revisionTableRows(revisions, maxRows);
  const columns = revisionTableColumns(width);
  let out = "";
  out += `<rect x="${x}" y="${y}" width="${width}" height="${rowHeight}" fill="#e2e8f0" stroke="#0f172a" stroke-width="0.4"/>`;
  for (const col of columns) {
    out += `<text x="${(x + col.x + 2).toFixed(2)}" y="${(y + rowHeight - 1.6).toFixed(2)}" font-family="sans-serif" font-size="3" font-weight="700" fill="#0f172a">${col.label}</text>`;
  }
  rows.forEach((row, i) => {
    const rowY = y + (i + 1) * rowHeight;
    out += `<rect x="${x}" y="${rowY}" width="${width}" height="${rowHeight}" fill="${i % 2 === 0 ? "#ffffff" : "#f8fafc"}" stroke="#cbd5e1" stroke-width="0.3"/>`;
    for (const col of columns) {
      const raw = row[col.key];
      if (!raw) continue;
      const text = fitRevisionTableText(raw, col.width);
      const weight = col.key === "rev" ? ` font-weight="600"` : "";
      const style = row.note ? ` font-style="italic"` : "";
      const fill = col.key === "description" || col.key === "rev"
        ? "#0f172a" : "#475569";
      out += `<text x="${(x + col.x + 2).toFixed(2)}" y="${(rowY + rowHeight - 1.6).toFixed(2)}" font-family="sans-serif" font-size="2.9" fill="${fill}"${weight}${style}>${escapeRevisionTableText(text)}</text>`;
    }
  });
  return `<g class="obs-titleblock-revision-table">${out}</g>`;
}

/** Table SVG placed by the shared layout for a whole sheet. */
export function revisionTableSvgForSheet(
  revisions: RevisionRecord[],
  sheetWidthMm: number,
  sheetHeightMm: number,
  layout?: TitleblockLayout,
  margin = 6,
): string {
  const visible = revisions.filter((r) => r.visible !== false);
  if (!visible.length) return "";
  const lay = revisionTableLayout({
    sheetW: sheetWidthMm, sheetH: sheetHeightMm, layout, margin,
    rowCount: visible.length,
  });
  return renderRevisionTableSvg(
    revisions, lay.x, lay.y, lay.width, lay.rowHeight, lay.maxRows,
  );
}

export function injectRevisionTableIntoSvg(
  sheetSvg: string,
  revisions: RevisionRecord[],
  sheetWidthMm: number,
  sheetHeightMm: number,
  layout?: TitleblockLayout,
  margin = 10,
): string {
  const tableSvg = revisionTableSvgForSheet(
    revisions, sheetWidthMm, sheetHeightMm, layout, margin,
  );
  if (!tableSvg) return sheetSvg;
  return sheetSvg.replace("</svg>", `${tableSvg}\n</svg>`);
}
