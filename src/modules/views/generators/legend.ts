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
import { annotationSourceViewId, getView, resolveViewColorScheme } from "../store";
import { effectiveColorSchemeId, getScheme, schemeUsesAreas } from "../../area-plans/types";
import {
  buildColorSchemeLegendScene, colorSchemeLegendRows,
  type ColorSchemeLegendRow,
} from "../../area-plans/legend-scene";
import { colorFillSpatialFor, getPlanOptions } from "../../bim-gaps/m3-register";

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

/**
 * Colour-fill legend resolution (Batch 3 Wave 3). Sheet scope: the
 * scheme of a plan view placed on the same sheet (the pinned
 * sourceViewId when it is placed there, else the first plan view with
 * an effective scheme), rows from that view's level-filtered spatial
 * source — the identical source its fill colours. Project scope: the
 * stored schemeId over every room/area. The empty message names the
 * actual reason (no sheet / no scheme on the sheet / nothing to
 * colour) rather than a generic blank.
 */
export function colorSchemeLegendFor(view: ViewDef): {
  rows: ColorSchemeLegendRow[]; title: string; emptyMessage: string;
} {
  const scope = view.legend?.scope ?? "sheet";
  if (scope === "project") {
    const scheme = view.legend?.schemeId ? getScheme(view.legend.schemeId) : null;
    if (!scheme) {
      return {
        rows: [], title: "Color Fill Legend (project)",
        emptyMessage: "No colour scheme stored on this legend",
      };
    }
    const spatial = colorFillSpatialFor(null, scheme.id);
    return {
      rows: colorSchemeLegendRows(scheme, spatial),
      title: `Color Fill Legend \u2014 ${scheme.name} (project)`,
      emptyMessage: schemeUsesAreas(scheme.id)
        ? "No areas in the project" : "No rooms in the project",
    };
  }
  if (!sheetHostingLegend(view.id)) {
    return {
      rows: [], title: "Color Fill Legend",
      emptyMessage: "Place this legend on a sheet to list that sheet's colour scheme",
    };
  }
  const planViews = sheetScopeViewIds(view.id)
    .map((id) => getView(id))
    .filter((v): v is ViewDef => !!v && (v.kind === "plan" || v.kind === "rcp") && !!v.plan);
  const global = getPlanOptions();
  const effective = (v: ViewDef) =>
    effectiveColorSchemeId(resolveViewColorScheme(v.id), global);
  const pinned = view.legend?.sourceViewId
    ? planViews.find((v) => v.id === view.legend?.sourceViewId)
    : undefined;
  const source = pinned ?? planViews.find((v) => effective(v));
  if (!source || !effective(source)) {
    return {
      rows: [], title: "Color Fill Legend",
      emptyMessage: planViews.length
        ? "No colour scheme on this sheet \u2014 set Color Scheme on the plan view"
        : "No plan view on this sheet",
    };
  }
  const scheme = getScheme(effective(source) as string);
  if (!scheme) {
    return {
      rows: [], title: "Color Fill Legend",
      emptyMessage: `Unknown colour scheme on "${source.name}"`,
    };
  }
  return {
    rows: colorSchemeLegendRows(scheme, colorFillSpatialFor(source, scheme.id)),
    title: `Color Fill Legend \u2014 ${scheme.name}`,
    emptyMessage: schemeUsesAreas(scheme.id)
      ? `No areas on "${source.name}"` : `No rooms on "${source.name}"`,
  };
}

/** Full generator: resolve the rows for this legend's scope, then lay out the table. */
export async function generateLegendScene(viewDef: ViewDef): Promise<Scene2D> {
  if (viewDef.kind !== "legend") return emptyScene();
  if (viewDef.legend?.kind === "color-scheme") {
    const { rows, title, emptyMessage } = colorSchemeLegendFor(viewDef);
    return buildColorSchemeLegendScene(rows, { title, emptyMessage });
  }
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
