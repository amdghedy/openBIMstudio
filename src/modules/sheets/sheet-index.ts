/**
 * Sheet index for the cover sheet (Batch 6 Wave 3, audit 59).
 *
 * The index is a placed Sheet List table: one sheet annotation of
 * kind "sheet-list" naming a saved SheetListDef, rendered live from
 * the current sheets/revisions on every surface (live panel, SVG,
 * PDF, batch). Renaming or revising a sheet updates the cover list
 * with no rewrite step — the static text lines this replaces went
 * stale the moment the set changed. The legacy line builder stays
 * for callers that read it, and rewriting an index removes any
 * legacy static lines so a cover never carries both.
 */
import type { SheetDef } from "../projects/types";
import { getSheetRevisions } from "../revisions/model";
import { sheetCurrency } from "../revisions/currency";
import {
  addSheetAnnotation, defaultSheetList, getSheet, getSheetList,
  getSheetSizeMm, listSheets, removeSheetAnnotation, updateSheetAnnotation,
} from "./sheets";
import {
  buildSheetListRows, sheetListTableWidth,
} from "./sheet-list";

export const SHEET_INDEX_KIND = "sheet-index";
export const SHEET_LIST_KIND = "sheet-list";

export interface SheetIndexLine {
  number: string;
  name: string;
  revision: string;
  currency: string;
  placeholder: boolean;
  text: string;
}

function pad(text: string, width: number): string {
  return text.length >= width ? text : text + " ".repeat(width - text.length);
}

export function buildSheetIndexLines(sheets: SheetDef[]): SheetIndexLine[] {
  return sheets.map((s) => {
    const revs = getSheetRevisions(s.id);
    const revision = revs.length ? revs[revs.length - 1].sequenceLabel : "-";
    const cur = sheetCurrency(s).state;
    const flag = s.placeholder
      ? "  (PLACEHOLDER)"
      : cur === "current" ? "" : "  (REVISION REQUIRED)";
    return {
      number: s.number,
      name: s.name,
      revision,
      currency: cur,
      placeholder: !!s.placeholder,
      text: `${pad(s.number, 10)}${pad(s.name, 32)}${pad(revision, 8)}${flag}`.trimEnd(),
    };
  });
}

/** The sheet the index belongs on: an explicit id, a cover sheet, or the first sheet. */
export function pickCoverSheet(sheets: SheetDef[], sheetId?: string): SheetDef | undefined {
  if (sheetId) return sheets.find((s) => s.id === sheetId);
  return (
    sheets.find((s) => /cover/i.test(s.name) || /-001$/.test(s.number)) ?? sheets[0]
  );
}

export interface SheetIndexResult {
  sheetId: string;
  sheetNumber: string;
  count: number;
  outstanding: number;
  /** The list definition placed (Wave 3). */
  listId: string;
  listName: string;
  /** True when an existing placed table was updated in place. */
  updated: boolean;
}

/**
 * Place (or update in place) a Sheet List table on a sheet. One
 * table per list per sheet: re-placing moves/refreshes the existing
 * annotation instead of stacking duplicates, and legacy static
 * index lines on that sheet are removed. Returns null when the
 * sheet or list does not exist — nothing is placed on a guess.
 */
export function placeSheetListOnSheet(
  sheetId: string,
  listId?: string,
  opts: { x?: number; y?: number; width?: number } = {},
): SheetIndexResult | null {
  const sheet = getSheet(sheetId);
  if (!sheet) return null;
  const def = listId ? getSheetList(listId) : defaultSheetList();
  if (!def) return null;

  for (const ann of [...(sheet.annotations ?? [])]) {
    if (ann.kind === SHEET_INDEX_KIND) removeSheetAnnotation(sheet.id, ann.id);
  }
  const fresh = getSheet(sheet.id) ?? sheet;
  const existing = (fresh.annotations ?? []).find(
    (a) => a.kind === SHEET_LIST_KIND && a.listId === def.id,
  );
  const sheetW = getSheetSizeMm(sheet.size, sheet.orientation).w;
  const x = opts.x ?? existing?.x ?? 20;
  const width = Math.max(80, Math.min(
    opts.width ?? existing?.width ?? sheetListTableWidth(def),
    sheetW - x - 6,
  ));
  let updated = false;
  if (existing) {
    updateSheetAnnotation(sheet.id, existing.id, {
      text: def.name,
      x,
      y: opts.y ?? existing.y,
      width,
    });
    updated = true;
  } else {
    addSheetAnnotation(sheet.id, {
      kind: SHEET_LIST_KIND,
      text: def.name,
      x,
      y: opts.y ?? 30,
      listId: def.id,
      width,
    });
  }
  const rows = buildSheetListRows(listSheets(), def);
  return {
    sheetId: sheet.id,
    sheetNumber: sheet.number,
    count: rows.length,
    outstanding: rows.filter((r) => r.currency !== "current").length,
    listId: def.id,
    listName: def.name,
    updated,
  };
}

/**
 * Write the sheet index on the cover sheet: the Default Sheet List
 * (or the named list) as a live table. Repeated use updates the one
 * placed table.
 */
export function writeSheetIndexToCover(
  sheetId?: string, listId?: string,
): SheetIndexResult | null {
  const sheets = listSheets();
  const cover = pickCoverSheet(sheets, sheetId);
  if (!cover) return null;
  return placeSheetListOnSheet(cover.id, listId);
}
