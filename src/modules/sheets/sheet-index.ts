/**
 * Sheet index for the cover sheet.
 *
 * A drawing set is issued with a contents list on its cover. Building that list
 * by hand goes stale the moment a sheet is renamed or revised, so this writes
 * it from the live sheet store instead: one line per sheet with its number,
 * title, current revision label, and — when the sheet no longer matches its
 * recorded revision — a visible REVISION REQUIRED marker.
 *
 * The index is written as ordinary sheet annotations (kind `sheet-index`), so it
 * renders wherever sheet notes render, appears in the exports, and can be
 * rewritten in place without piling up duplicates.
 */
import type { SheetDef } from "../projects/types";
import { getSheetRevisions } from "../revisions/model";
import { sheetCurrency } from "../revisions/currency";
import { addSheetAnnotation, listSheets, removeSheetAnnotation } from "./sheets";

export const SHEET_INDEX_KIND = "sheet-index";

export interface SheetIndexLine {
  number: string;
  name: string;
  revision: string;
  currency: string;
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
    const flag = cur === "current" ? "" : "  (REVISION REQUIRED)";
    return {
      number: s.number,
      name: s.name,
      revision,
      currency: cur,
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
}

/**
 * Rewrite the sheet index on the cover sheet. Removes any index lines from a
 * previous run first, so repeated use keeps exactly one list.
 */
export function writeSheetIndexToCover(sheetId?: string): SheetIndexResult | null {
  const sheets = listSheets();
  const cover = pickCoverSheet(sheets, sheetId);
  if (!cover) return null;

  for (const ann of [...(cover.annotations ?? [])]) {
    if (ann.kind === SHEET_INDEX_KIND) removeSheetAnnotation(cover.id, ann.id);
  }

  const lines = buildSheetIndexLines(sheets);
  lines.forEach((line, i) => {
    addSheetAnnotation(cover.id, {
      kind: SHEET_INDEX_KIND,
      text: line.text,
      x: 20,
      y: 30 + i * 8,
    });
  });

  return {
    sheetId: cover.id,
    sheetNumber: cover.number,
    count: lines.length,
    outstanding: lines.filter((l) => l.currency !== "current").length,
  };
}
