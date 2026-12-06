/**
 * "Sheets: write the sheet index on the cover sheet" — the palette entry for
 * the generated drawing-set contents list (see modules/sheets/sheet-index).
 */

import { registerCommand } from "./command-palette";
import { writeSheetIndexToCover } from "../modules/sheets/sheet-index";
import { setVisible as setSheetsPanelVisible } from "./sheets-panel";

export function writeSheetIndexAndShow(): void {
  const res = writeSheetIndexToCover();
  const message = res
    ? `Sheet index written to ${res.sheetNumber} — ${res.count} sheet(s)` +
      (res.outstanding ? `, ${res.outstanding} marked REVISION REQUIRED` : "")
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
