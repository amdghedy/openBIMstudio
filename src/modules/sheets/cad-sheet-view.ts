/**
 * A CAD drawing carried on a sheet.
 *
 * A sheet's viewports normally point at BIM views (plan, section, schedule),
 * so a sheet could never show a DWG: placing one gave an empty page. A
 * "CAD sheet view" is a drafting view that carries a snapshot of one CAD
 * layout — the layout's own viewports and paper-space entities, already
 * transformed and clipped into sheet millimetres by collectCadLayoutGeometry
 * — so the sheet draws the drawing the user actually has open.
 *
 * The snapshot travels with the project (registerModuleState), so a sheet
 * still prints its drawing after a reload with the drawing closed.
 */
import type { CadPlotSegment, CadPlotText } from "../export/cad-layout-plot";

export interface CadSheetSnapshot {
  /** Drawing file name. */
  name: string;
  /** Layout name ("Layout1", "Model"…). */
  layoutName: string;
  /** Paper size in millimetres — the viewport is placed at this size, 1:1. */
  wMm: number;
  hMm: number;
  segs: CadPlotSegment[];
  texts: CadPlotText[];
}

const byView = new Map<string, CadSheetSnapshot>();

export function setCadSheetSnapshot(viewId: string, snap: CadSheetSnapshot): void {
  byView.set(viewId, snap);
}

export function getCadSheetSnapshot(viewId: string): CadSheetSnapshot | null {
  return byView.get(viewId) ?? null;
}

export function removeCadSheetSnapshot(viewId: string): void {
  byView.delete(viewId);
}

export function exportCadSheetViewsState(): Record<string, CadSheetSnapshot> | null {
  if (!byView.size) return null;
  return Object.fromEntries(byView.entries());
}

export function importCadSheetViewsState(state: unknown): void {
  byView.clear();
  const src = (state ?? {}) as Record<string, CadSheetSnapshot>;
  for (const [id, snap] of Object.entries(src)) {
    if (snap && Array.isArray(snap.segs)) byView.set(id, snap);
  }
}
