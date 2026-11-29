/**
 * Rebar module — public barrel + boot wiring.
 *
 * Imports the layout + geometry functions, registers a typed service
 * in the host's ServiceMap, and exposes it on ctx.features.rebar.
 */

import { ctx } from "../../core/context";
import { layoutRebar as layoutImpl } from "./layout";
import { generateRebarMesh as meshImpl, generateBarMesh } from "./geometry";
import { generateBBS, bbsToCSV, bbsToJSON, bbsToText, bbsToExcel, generateQuantityTakeoff } from "./schedule";
import { detectRebarClashes, clashReportToCSV, clashReportToHTML, type ClashReport } from "./clash-detection";
import { detectLapSplices, renderLapSpliceOverlay, type LapSpliceResult } from "./lap-splice";
import { REBAR_STANDARDS, type StandardCode, type RebarStandard } from "./standards";
import type { RebarLayout, RebarLayoutConfig, RebarHost, RebarBar } from "./types";

export * from "./types";
export { layoutRebar, layoutBeamRebar, layoutColumnRebar } from "./layout";
export { generateRebarMesh, generateBarMesh } from "./geometry";
export { generateBBS, bbsToCSV, bbsToJSON, bbsToText, bbsToExcel, generateQuantityTakeoff } from "./schedule";
export * from "./shapes";
export * from "./standards";
export * from "./clash-detection";
export * from "./lap-splice";

/** Public Rebar service interface. */
export interface RebarService {
  /** Compute a rebar layout for a host element. */
  layout(cfg: Partial<RebarLayoutConfig>): RebarLayout;
  /** Generate 3D mesh for a rebar layout. */
  generateMesh(bars: RebarLayout["bars"], segments?: number, color?: string): ReturnType<typeof meshImpl>;
  /** Generate a Bar Bending Schedule from a layout. */
  generateBBS(layout: RebarLayout, elementName?: string): ReturnType<typeof generateBBS>;
  /** Detect rebar collisions and clearance problems. */
  detectClashes(bars: RebarBar[], minClearance?: number, standard?: StandardCode): ClashReport;
  /** Check lap splice lengths against design standards. */
  detectLapSplices(bars: RebarBar[], standard?: StandardCode, fck?: number): LapSpliceResult[];
  /** Standards database. */
  standards: Record<StandardCode, RebarStandard>;
}

let installed = false;
let installedSvc: RebarService | null = null;

export function setupRebar(): RebarService {
  if (installed && installedSvc) return installedSvc;
  installed = true;

  const svc: RebarService = {
    layout: layoutImpl,
    generateMesh: meshImpl,
    generateBBS: generateBBS,
    detectClashes: detectRebarClashes,
    detectLapSplices: detectLapSplices,
    standards: REBAR_STANDARDS,
  };

  installedSvc = svc;
  try { (ctx.features as any).rebar = svc; } catch { /* ignore */ }

  console.log("[rebar] ready. Shape library + layout engine + standards + clash detector online.");

  return svc;
}

/** True after setupRebar() has run. */
export function isRebarReady(): boolean {
  return installed;
}
