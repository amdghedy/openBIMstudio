/**
 * Sheets panel — compatibility facade (Batch 6 Wave 4).
 *
 * There used to be two sheet panels: this production list panel
 * (sheet list, titleblock fields, paper size, place plan, export,
 * publish, CAD layouts) and the live Sheets 2D canvas panel. Two
 * panels meant two answers to "where do I manage sheets", controls
 * that existed on one and not the other, and ribbon/palette entries
 * opening different surfaces.
 *
 * The Sheets 2D panel is now the ONE canonical Sheets panel: it
 * carries the paper size/orientation controls, Default Set, Publish
 * PDF (active/all), composer-based Export SVG and the CAD layouts
 * section this panel used to own. This module remains only so the
 * many existing callers (ribbon, Project Browser, BIM toolbox,
 * link tools, sheet-index command, boot) keep working unchanged —
 * every export delegates to the canonical panel. Do not add UI here.
 */
import {
  closeSheets2dPanel,
  isSheets2dPanelVisible,
  openSheets2dPanel,
  setupSheets2dPanel,
  toggleSheets2dPanel,
} from "./sheets-2d-panel";
import { bootSheetsStore, ensureTitleblockLibrary } from "../modules/sheets/sheets";

export function setVisible(on: boolean): void {
  if (on) openSheets2dPanel();
  else closeSheets2dPanel();
}

export function toggleSheetsPanel(): void {
  toggleSheets2dPanel();
}

export function isSheetsPanelVisible(): boolean {
  return isSheets2dPanelVisible();
}

/**
 * Boot: hydrate the sheets store, then set up the canonical panel.
 * main.ts also calls setupSheets2dPanel() directly; that setup is
 * not idempotent (it builds the DOM), so this facade only ensures
 * the store/library are ready and lets the canonical setup run once
 * from its own boot step. If the canonical panel has not been set up
 * yet (a caller toggling before boot finished), openSheets2dPanel
 * still records visibility and the panel renders on setup.
 */
export function setupSheetsPanel(): void {
  bootSheetsStore(); // hydrate the session mirror before any panel renders
  ensureTitleblockLibrary();
}

// Re-exported so a future caller can reach the canonical setup
// through the historic module path without a second implementation.
export { setupSheets2dPanel };
