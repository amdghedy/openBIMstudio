/**
 * Sheet render core — the ONE sheet geometry every drawer shares
 * (Batch 6 Wave 4 consolidation).
 *
 * Before this module the four sheet renderers each carried their own
 * numbers: the live Sheets panel and the sheet PDF used a 6 mm border
 * margin, the SVG composer used 10 mm (so its titleblock, north arrow
 * and revision table sat 4 mm inside where the screen and the PDF put
 * them, and its border stopped above the titleblock instead of framing
 * the sheet), captions clamped against three different drawing bottoms
 * (titleblock top in the composer, page margin in the PDF/batch,
 * margin+1 in the live panel — so a caption could print over the
 * titleblock in PDF), and the placeholder watermark / missing-viewport
 * box were re-invented per surface.
 *
 * `sheetRenderLayout(sheet, tb)` resolves all of it once: paper size,
 * border rect, titleblock geometry (sheet-furniture), drawing area,
 * north-arrow placement (right-strip clamp included), revision-table
 * placement inputs and the placeholder watermark. The live panel, the
 * SVG composer and the sheet PDF draw from it directly. The batch
 * plotter keeps its distinct enterprise titleblock block (a transmittal
 * stamp, not the sheet's titleblock type) but takes its border,
 * caption clamp, watermark and missing-viewport treatment from here,
 * so the issued set cannot disagree with the sheet on screen about
 * where furniture sits.
 *
 * Pure data + geometry: no DOM, no pdf-lib. The unit test compiles
 * this file standalone in Node.
 */
import { paperSizeMm } from "../../core/paper-sizes";
import type { SheetDef, SheetViewport, TitleblockDef } from "../projects/types";
import {
  northArrowPlacement, titleblockLayout, viewportCaptionY,
  type NorthArrowPlacement, type TitleblockLayoutGeometry,
  type TitleblockRect, type ViewportCaptionLayout,
} from "./sheet-furniture";

/** Border inset (mm) — the historic live-panel/PDF margin, now everyone's. */
export const SHEET_BORDER_MARGIN_MM = 6;
/** North-arrow circle radius (mm). */
export const SHEET_NORTH_ARROW_R_MM = 8;
/** Graphic scale bar inset from the viewport's left edge (mm). */
export const SHEET_BAR_INSET_MM = 2;

/**
 * Placeholder watermark, identical on every surface: centred, rotated
 * -24° in top-down sheet coordinates (PDF drawers negate the angle,
 * pdf-lib rotation being counter-clockwise in bottom-up space).
 */
export const PLACEHOLDER_WATERMARK = {
  text: "PLACEHOLDER",
  fontSizeMm: 26,
  opacity: 0.35,
  angleDeg: -24,
  fill: "#94a3b8",
} as const;

/** Missing/empty viewport box: one colour story, one message shape. */
export const MISSING_VIEWPORT_STYLE = {
  fill: "#fee2e2",
  stroke: "#ef4444",
  textFill: "#991b1b",
  fontSizeMm: 4,
} as const;

export function missingViewportText(viewId: string): string {
  return "View missing: " + viewId;
}

export function emptyViewportText(title: string, viewKind?: string): string {
  // A 3D camera view (Batch 1b) is empty on a sheet by design, not
  // by failure: it has no 2D rendering yet, and the placeholder
  // says so instead of implying the drawing was lost.
  return viewKind === "3d"
    ? title + " — 3D camera view (no sheet rendering yet)"
    : title + " — empty view";
}

export interface SheetRenderLayout {
  /** Paper size in mm (orientation applied). */
  sheetW: number;
  sheetH: number;
  margin: number;
  /** Sheet border rect (top-down mm) framing the whole sheet. */
  border: TitleblockRect;
  /** Titleblock geometry (rect/identity/logo/fields) from sheet-furniture. */
  titleblock: TitleblockLayoutGeometry;
  /** Drawing-area bottom (top-down mm): captions/bars stay above this. */
  drawingBottom: number;
  /** Drawing-area right edge (top-down mm). */
  drawingRight: number;
  /** North arrow centre + visibility (right-strip clamp applied). */
  northArrow: NorthArrowPlacement & { r: number };
  /** Revision-table placement inputs (shared layout family + margin). */
  revisionTable: { margin: number; layout: TitleblockLayoutGeometry["layout"] };
  /** Placeholder watermark placement, or null on a real sheet. */
  placeholder: {
    cx: number; cy: number;
    text: string; fontSizeMm: number; opacity: number; angleDeg: number;
  } | null;
}

/**
 * Resolve the shared sheet geometry for one sheet + its titleblock type.
 * `trueNorthAngle` only moves the north arrow's N glyph (and with it the
 * collision box), exactly as northArrowPlacement already handled.
 */
export function sheetRenderLayout(
  sheet: Pick<SheetDef, "size" | "orientation" | "viewports" | "placeholder">,
  tb: Pick<TitleblockDef, "layout"> | undefined,
  opts?: { trueNorthAngle?: number },
): SheetRenderLayout {
  const { w: sheetW, h: sheetH } = paperSizeMm(sheet.size, sheet.orientation, "A1");
  const margin = SHEET_BORDER_MARGIN_MM;
  const titleblock = titleblockLayout(sheetW, sheetH, tb, margin);
  const na = northArrowPlacement(
    sheetW, sheetH, margin, SHEET_NORTH_ARROW_R_MM,
    sheet.viewports, opts?.trueNorthAngle ?? 0,
  );
  // A right-strip titleblock owns the right edge: keep the arrow clear
  // of it (the clamp every drawer used to re-derive, or forget).
  const naCx = titleblock.layout === "right-strip" || titleblock.layout === "studio-strip"
    ? Math.min(na.cx, titleblock.drawingRight - SHEET_NORTH_ARROW_R_MM - 2)
    : na.cx;
  return {
    sheetW,
    sheetH,
    margin,
    border: {
      x: margin, y: margin,
      width: sheetW - margin * 2, height: sheetH - margin * 2,
    },
    titleblock,
    drawingBottom: titleblock.drawingBottom,
    drawingRight: titleblock.drawingRight,
    northArrow: { cx: naCx, cy: na.cy, visible: na.visible, r: SHEET_NORTH_ARROW_R_MM },
    revisionTable: { margin, layout: titleblock.layout },
    placeholder: sheet.placeholder
      ? {
          cx: sheetW / 2, cy: sheetH / 2,
          text: PLACEHOLDER_WATERMARK.text,
          fontSizeMm: PLACEHOLDER_WATERMARK.fontSizeMm,
          opacity: PLACEHOLDER_WATERMARK.opacity,
          angleDeg: PLACEHOLDER_WATERMARK.angleDeg,
        }
      : null,
  };
}

/**
 * Caption/scale-bar baselines for a viewport, clamped to the shared
 * drawing bottom — never over the titleblock, on any surface.
 */
export function sheetCaptionLayout(
  vp: Pick<SheetViewport, "y" | "height">,
  layout: Pick<SheetRenderLayout, "drawingBottom">,
): ViewportCaptionLayout {
  return viewportCaptionY(vp.y + vp.height, layout.drawingBottom);
}

/**
 * Titleblock field-row pitch: the geometry's pitch, tightened when the
 * rows would run past the block's bottom edge (the formula the live
 * panel, composer and PDF each carried a copy of).
 */
export function titleblockFieldPitch(
  geo: TitleblockLayoutGeometry, rowCount: number,
): { perCol: number; pitch: number } {
  const perCol = Math.max(1, Math.ceil(rowCount / geo.fields.columns));
  const pitch = Math.min(
    geo.fields.rowPitch,
    Math.max(3.4, (geo.rect.y + geo.rect.height - 3 - geo.fields.y) / perCol),
  );
  return { perCol, pitch };
}
