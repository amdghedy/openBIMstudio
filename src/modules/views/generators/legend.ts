/**
 * Legend view generator — the keynote legend as a paper-space table.
 *
 * Scope is the sheet by default: a legend sits on a sheet and lists the keynotes
 * tagged on the views that sheet places, which is what a reader of that sheet
 * needs. "project" lists every keynote tag in the model, for a cover sheet.
 *
 * Thin store shell over the pure table in modules/keynotes/legend-scene, the
 * same split the schedule view uses.
 */

import type { ViewDef } from "../types";
import type { Scene2D } from "../scene";
import { emptyScene } from "../scene";
import { listSheets } from "../../sheets/sheets";
import { getAssignments, listKeynotes } from "../../keynotes/types";
import { keynoteLegendRows, type KeynoteLegendRow } from "../../keynotes/render";
import { buildKeynoteLegendScene } from "../../keynotes/legend-scene";
import { annotationSourceViewId } from "../store";

/** The sheet holding this legend view, if it has been placed on one. */
export function sheetHostingLegend(legendViewId: string): string | null {
  for (const sheet of listSheets()) {
    if ((sheet.viewports ?? []).some((vp) => vp.viewId === legendViewId)) return sheet.id;
  }
  return null;
}

/**
 * View ids whose keynotes a sheet-scoped legend lists: every other view placed
 * on the same sheet. The legend's own view is skipped, since a legend has no
 * tags of its own.
 */
export function sheetScopeViewIds(legendViewId: string): string[] {
  const sheetId = sheetHostingLegend(legendViewId);
  if (!sheetId) return [];
  const sheet = listSheets().find((s) => s.id === sheetId);
  if (!sheet) return [];
  return (sheet.viewports ?? [])
    .map((vp) => vp.viewId)
    .filter((id) => !!id && id !== legendViewId);
}

/**
 * Legend rows for a legend view. A sheet-scoped legend with no sheet, or a sheet
 * with no tagged views, comes back empty and the table says so rather than
 * pretending there are no keynotes anywhere.
 */
export function keynoteRowsForLegend(view: ViewDef): KeynoteLegendRow[] {
  const scope = view.legend?.scope ?? "sheet";
  const titles = new Map(listKeynotes().map((k) => [k.code, k.title]));
  if (scope === "project") {
    return keynoteLegendRows(getAssignments(null), titles);
  }
  // A dependent view on the sheet draws its primary's keynotes, so the
  // legend scopes to the primary too.
  const viewIds = new Set(sheetScopeViewIds(view.id).flatMap((id) => [id, annotationSourceViewId(id)]));
  // A keynote with no view applies everywhere, so it belongs on every sheet's
  // legend; one scoped to a view belongs only when that view is on this sheet.
  const inScope = getAssignments(null).filter((a) => a.viewId === null || viewIds.has(a.viewId));
  return keynoteLegendRows(inScope, titles);
}

/** Full generator: resolve the rows for this legend's scope, then lay out the table. */
export async function generateLegendScene(viewDef: ViewDef): Promise<Scene2D> {
  if (viewDef.kind !== "legend") return emptyScene();
  const scope = viewDef.legend?.scope ?? "sheet";
  const rows = keynoteRowsForLegend(viewDef);
  const placed = scope === "project" || sheetHostingLegend(viewDef.id) !== null;
  return buildKeynoteLegendScene(rows, {
    title: scope === "project" ? "Keynote Legend (project)" : "Keynote Legend",
    emptyMessage: !placed
      ? "Place this legend on a sheet to list that sheet's keynotes"
      : scope === "project"
        ? "No keynotes in the project"
        : "No keynotes on this sheet",
  });
}
