/**
 * "Sheets: write the sheet index on the cover sheet" — the palette entry for
 * the generated drawing-set contents list (see modules/sheets/sheet-index).
 */

import { registerCommand } from "./command-palette";
import { writeSheetIndexToCover } from "../modules/sheets/sheet-index";
import { setVisible as setSheetsPanelVisible } from "./sheets-panel";
import {
  focusTitleblockTypes, openCadLayoutsSection, openSheets2dPanel,
  placeSheetListFromHeader,
} from "./sheets-2d-panel";

export function writeSheetIndexAndShow(): void {
  const res = writeSheetIndexToCover();
  const message = res
    ? `${res.listName} ${res.updated ? "updated" : "placed"} on ${res.sheetNumber} — ${res.count} sheet(s), live` +
      (res.outstanding ? `, ${res.outstanding} not at a recorded revision` : "")
    : "No sheets to index — create a sheet set first";
  try {
    window.dispatchEvent(
      new CustomEvent("obs-toast", { detail: { message, kind: res ? "success" : "error" } }),
    );
  } catch {
    /* toast bus not ready */
  }
  if (res) {
    try {
      setSheetsPanelVisible(true);
    } catch {
      /* sheets panel not ready */
    }
  }
}

try {
  // Batch 6 Wave 4: palette entries for the canonical Sheets panel's
  // sheet-list placement, titleblock types and CAD layouts section —
  // the same controls the panel header carries, no second surface.
  registerCommand({
    id: "sheets.sheet-list",
    label: "Sheets — Place Sheet List on current sheet",
    category: "Drawings",
    hint: "Live sheet-list table from the saved definition, on the current sheet",
    run: () => { openSheets2dPanel(); placeSheetListFromHeader(); },
  });
  registerCommand({
    id: "sheets.titleblock-types",
    label: "Sheets — Titleblock Types",
    category: "Drawings",
    hint: "Open Sheets and focus the titleblock-type picker for the active sheet",
    run: () => focusTitleblockTypes(),
  });
  registerCommand({
    id: "sheets.cad-layouts",
    label: "Sheets — CAD Layouts",
    category: "Drawings",
    hint: "Open Sheets with the current CAD drawing's layouts listed (read-only)",
    run: () => openCadLayoutsSection(),
  });
  registerCommand({
    id: "sheets.write-index",
    label: "Sheets — Write the sheet index on the cover sheet",
    category: "Drawings",
    hint: "Contents list generated from the live sheets, with revision currency",
    run: () => writeSheetIndexAndShow(),
  });
} catch {
  /* command palette deferred */
}
