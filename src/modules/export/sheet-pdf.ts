/**
 * Sheet PDF composition - draws a titleblocked sheet with viewports.
 *
 * All strokes / fills are passed as options on each pdf-lib call.
 */

import { rgb, degrees, PDFPage, PDFFont, type PDFDocument } from "pdf-lib";
import type {
  PrintSettingsDef, SheetDef, SheetViewport, TitleblockDef,
} from "../projects/types";
import {
  getPrintSettings, getSheet, getSheetList, getSheetSizeMm, getViewportType,
  listSheets, listTitleblocks,
} from "../sheets/sheets";
import {
  expandFileNamePattern, normalizePrintSettings, pdfFileName,
  uniqueFileNames,
} from "../sheets/print-setup";
import {
  addPdfBookmarks, applyPrintSettingsToPdf, downloadPdfBytes, downloadPdfZip,
} from "./pdf-output";
import { resolveViewportStyle } from "../sheets/viewport-types";
import {
  stackedRowSlots,
  SCALE_BAR_HEIGHT_MM, SCALE_BAR_LABEL_GAP_MM, northArrowGeometry,
  scaleBarLayout, sheetIdentityText, titleblockRows, viewTitleText,
  type TitleblockRect,
} from "../sheets/sheet-furniture";
import {
  SHEET_BAR_INSET_MM, emptyViewportText, missingViewportText,
  sheetCaptionLayout, sheetRenderLayout, titleblockFieldPitch,
  type SheetRenderLayout,
} from "../sheets/sheet-render-core";
import { getView } from "../views/store";
import { generateSceneForView } from "../views/generators/index";
import { buildAnnotationLayer } from "../views/annotation-layer";
import { withAnnotationLayer } from "../views/scene-annotation-merge";
import { emptyScene, type Scene2D } from "../views/scene";
import { createPdfDocument, drawScene2DToPdf, embedSceneImages, MM_TO_PT } from "./pdf";
import { computeViewportTransform } from "../views/sheet-layout";
import {
  getSheetRevisions, listAllRevisions, listCloudsForSheet,
  revisionShortLabel,
} from "../revisions/model";
import {
  fitRevisionTableText, revisionTableLayout, revisionTableRows,
} from "../revisions/titleblock";
import {
  buildSheetListRows, fitSheetListText, sheetListTableLayout,
  type SheetListDef, type SheetListRow,
} from "../sheets/sheet-list";
import { sheetCloudDrawList } from "../revisions/cloud-renderer";
import { createPlotTextRenderer, loadPlotFont, type PlotTextRenderer } from "./print-text";
import { getNorthState } from "../north/north";
import { getProjectInfoContext } from "../projects/project-info-context";

async function baseSceneForView(viewId: string): Promise<Scene2D> {
  const v = getView(viewId);
  if (!v) return emptyScene();
  return generateSceneForView(v);
}

function parseScale(s: string | number | undefined, fallback = 100): number {
  if (typeof s === "number" && Number.isFinite(s) && s > 0) return s;
  if (typeof s === "string") {
    const m = s.match(/1\s*:\s*(\d+(?:\.\d+)?)/);
    if (m) return parseFloat(m[1]);
    const n = parseFloat(s);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return fallback;
}

function sizeMmH(sheet: SheetDef): number {
  return getSheetSizeMm(sheet.size, sheet.orientation).h;
}

/**
 * Missing/empty viewport box + message — the same treatment the live
 * panel and SVG composer draw (sheet-render-core), so a broken
 * viewport says so identically in the issued PDF.
 */
export function drawMissingViewport(
  page: PDFPage, vp: SheetViewport, pageH: number,
  regular: PDFFont, plotText: PlotTextRenderer, message: string,
): void {
  page.drawRectangle({
    x: vp.x * MM_TO_PT,
    y: pageH - (vp.y + vp.height) * MM_TO_PT,
    width: vp.width * MM_TO_PT,
    height: vp.height * MM_TO_PT,
    color: rgb(0.996, 0.886, 0.886),
    borderWidth: 0.5,
    borderColor: rgb(0.937, 0.267, 0.267),
    borderDashArray: [3, 2],
  });
  const size = 4 * MM_TO_PT;
  plotText.draw(page, message, {
    x: (vp.x + vp.width / 2) * MM_TO_PT - plotText.width(message, size, regular) / 2,
    y: pageH - (vp.y + vp.height / 2) * MM_TO_PT - size * 0.35,
    size,
    font: regular,
    color: rgb(0.6, 0.11, 0.11),
  });
}

/**
 * Placeholder watermark from the shared render core — centred, same
 * size/angle/opacity as the live panel and SVG. Shared with the batch
 * plotter, whose placeholder pages used to carry only a status line.
 */
export function drawPlaceholderWatermark(
  page: PDFPage, layout: SheetRenderLayout,
  bold: PDFFont, plotText: PlotTextRenderer,
): void {
  const wm = layout.placeholder;
  if (!wm) return;
  const size = wm.fontSizeMm * MM_TO_PT;
  plotText.draw(page, wm.text, {
    x: wm.cx * MM_TO_PT - plotText.width(wm.text, size, bold) / 2,
    y: (layout.sheetH - wm.cy) * MM_TO_PT - size * 0.35,
    size,
    font: bold,
    color: rgb(0.58, 0.64, 0.72),
    opacity: wm.opacity,
    // Core angle is top-down clockwise; pdf-lib rotates counter-
    // clockwise in bottom-up space, hence the negation.
    rotate: degrees(-wm.angleDeg),
  });
}

function sceneEntityCount(scene: Scene2D): number {
  const l = scene.layers;
  return l.cut.length + l.project.length + l.overhead.length + l.below.length +
    l.grid.length + (l.detail?.length ?? 0) + l.annotation.length + l.symbols.length;
}

async function drawViewportOnPage(
  doc: PDFDocument,
  page: PDFPage,
  sheet: SheetDef,
  vp: SheetViewport,
  pageH: number,
  regular: PDFFont,
  bold: PDFFont,
  plotText: PlotTextRenderer,
  italicFonts?: { italic: PDFFont; boldItalic: PDFFont } | null,
  sharedLayout?: SheetRenderLayout,
): Promise<number | undefined> {
  const renderLayout = sharedLayout ?? sheetRenderLayout(
    sheet, listTitleblocks().find((t) => t.id === sheet.titleblockId),
  );
  const view = getView(vp.viewId);
  if (!view) {
    drawMissingViewport(page, vp, pageH, regular, plotText, missingViewportText(vp.viewId));
    return undefined;
  }

  // Annotations must be built at the viewport's EFFECTIVE scale (the scale
  // the viewport actually shows) — a content-fit viewport recomputes
  // scaleDenom from the scene bounds, so the view's declared scale is wrong
  // whenever they differ. Keep the SVG / live-panel / PDF paths identical.
  const base = await baseSceneForView(vp.viewId);
  const tf = computeViewportTransform(vp, sheet, view, base);
  const scaleDenom = tf.scaleDenom;
  const ann = buildAnnotationLayer(vp.viewId, scaleDenom, undefined, { fallbackTemplateId: view.templateId ?? null });
  const scene: Scene2D = withAnnotationLayer(base, ann.entities, ann.detailEntities);
  const empty = sceneEntityCount(scene) === 0;
  const worldToPt = (tf.widthMm * MM_TO_PT) / Math.max(tf.viewBox.w, 1e-9);

  const sceneCx = tf.viewBox.x + tf.viewBox.w / 2;
  const sceneCz = -(tf.viewBox.y + tf.viewBox.h / 2);

  const vpCxMm = vp.x + vp.width / 2;
  const vpCyTopDown = vp.y + vp.height / 2;
  const vpCyBottomUpPt = (sizeMmH(sheet) - vpCyTopDown) * MM_TO_PT;

  const originX = vpCxMm * MM_TO_PT - sceneCx * worldToPt;
  const originY = vpCyBottomUpPt - (-sceneCz) * worldToPt;

  const style = resolveViewportStyle(vp, getViewportType(vp.viewportTypeId));

  // Clip the viewport content to its frame, the way the SVG composer does: an
  // annotation that leaves the viewport must not print across the sheet.
  // Rotated content (Batch 6 Wave 2) rotates inside that same frame.
  if (empty) {
    // Same empty-view box the composer prints, instead of a blank frame.
    drawMissingViewport(
      page, vp, pageH, regular, plotText, emptyViewportText(vp.title || view.name, view.kind),
    );
  } else drawScene2DToPdf(page, regular, bold, scene, worldToPt, originX, originY, {
    x: vp.x * MM_TO_PT,
    y: pageH - (vp.y + vp.height) * MM_TO_PT,
    w: vp.width * MM_TO_PT,
    h: vp.height * MM_TO_PT,
  }, plotText, italicFonts, tf.rotation ? {
    degClockwise: tf.rotation,
    centerXPt: vpCxMm * MM_TO_PT,
    centerYPt: vpCyBottomUpPt,
  } : null, await embedSceneImages(doc, scene));

  // Viewport border (type/override style; "none" prints no frame)
  if (style.borderStyle !== "none") {
    page.drawRectangle({
      x: vp.x * MM_TO_PT,
      y: pageH - (vp.y + vp.height) * MM_TO_PT,
      width: vp.width * MM_TO_PT,
      height: vp.height * MM_TO_PT,
      borderWidth: 0.3,
      borderColor: rgb(0.2, 0.25, 0.3),
      borderDashArray: style.borderStyle === "dashed" ? [3, 2] : undefined,
    });
  }

  // Revit-style caption below the viewport: name · scale, with a graphic
  // scale bar. Both stay horizontal however the content is rotated; a
  // "none" title style prints no caption.
  // Caption clamps to the shared drawing bottom (titleblock top), not
  // the page margin — captions used to print over the titleblock here
  // while the composer clamped them above it.
  const drawingBottomMm = renderLayout.drawingBottom;
  const caption = sheetCaptionLayout(vp, renderLayout);
  const captionTitle = viewTitleText(vp, view.name, scaleDenom, style.titleStyle);
  if (captionTitle) {
    plotText.draw(page, captionTitle, {
      x: vp.x * MM_TO_PT,
      y: pageH - caption.titleY * MM_TO_PT,
      size: 6,
      font: bold,
      color: rgb(0.2, 0.25, 0.3),
    });
  }

  const layout = vp.viewType === "schedule" || !style.showScaleBar
    ? null : scaleBarLayout(scaleDenom);
  if (layout && vp.width >= layout.barLengthMm + SHEET_BAR_INSET_MM && caption.barBaselineY < drawingBottomMm) {
    const barX = (vp.x + SHEET_BAR_INSET_MM) * MM_TO_PT;
    const barBottomY = pageH - caption.barBaselineY * MM_TO_PT;
    const segW = layout.segmentMm * MM_TO_PT;
    const segH = SCALE_BAR_HEIGHT_MM * MM_TO_PT;
    for (let i = 0; i < layout.segments; i++) {
      page.drawRectangle({
        x: barX + i * segW,
        y: barBottomY,
        width: segW,
        height: segH,
        borderWidth: 0.25,
        borderColor: rgb(0.06, 0.09, 0.16),
        color: layout.filled[i] ? rgb(0.06, 0.09, 0.16) : rgb(1, 1, 1),
      });
    }
    for (const l of layout.labels) {
      const size = 4.5;
      const wPx = plotText.width(l.text, size, regular);
      const x = barX + l.offsetMm * MM_TO_PT - (l.offsetMm > 0 ? wPx / 2 : 0);
      plotText.draw(page, l.text, {
        x,
        y: barBottomY + segH + SCALE_BAR_LABEL_GAP_MM * MM_TO_PT,
        size,
        font: regular,
        color: rgb(0.06, 0.09, 0.16),
      });
    }
  }

  // The scale this viewport was drawn at, so the titleblock Scale row can print
  // the same number as the caption and the scale bar above it.
  return scaleDenom;
}

/**
 * Embed a titleblock logo (PNG/JPEG data URL) fitted into `boxMm`
 * (top-down sheet mm). Other formats (SVG/WebP/GIF) cannot embed in
 * pdf-lib: the logo name prints instead, so the sheet says what is
 * missing rather than silently dropping it. Shared with the batch plotter.
 */
export async function drawTitleblockLogo(
  page: PDFPage,
  doc: PDFDocument,
  tb: TitleblockDef | undefined,
  boxMm: TitleblockRect,
  sheetHMm: number,
  regular: PDFFont,
  plotText: PlotTextRenderer,
): Promise<void> {
  if (!tb?.logoDataUrl && !tb?.logoName) return;
  const m = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/.exec(tb.logoDataUrl ?? "");
  if (m) {
    try {
      const binary = atob(m[2].replace(/\s/g, ""));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const img = m[1] === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
      const scale = Math.min(
        (boxMm.width * MM_TO_PT) / img.width,
        (boxMm.height * MM_TO_PT) / img.height,
      );
      const wPt = img.width * scale;
      const hPt = img.height * scale;
      page.drawImage(img, {
        x: boxMm.x * MM_TO_PT + (boxMm.width * MM_TO_PT - wPt) / 2,
        y: (sheetHMm - boxMm.y - boxMm.height) * MM_TO_PT
          + (boxMm.height * MM_TO_PT - hPt) / 2,
        width: wPt,
        height: hPt,
      });
      return;
    } catch {
      /* corrupt image data — fall through to the name, never fail the plot */
    }
  }
  if (tb.logoName) {
    plotText.draw(page, tb.logoName, {
      x: boxMm.x * MM_TO_PT,
      y: (sheetHMm - boxMm.y - 6) * MM_TO_PT,
      size: 5,
      font: regular,
      color: rgb(0.35, 0.4, 0.47),
    });
  }
}

async function drawTitleblock(
  page: PDFPage,
  doc: PDFDocument,
  sheet: SheetDef,
  pageW: number,
  pageH: number,
  regular: PDFFont,
  bold: PDFFont,
  drawnScales: Array<number | undefined> = [],
  plotText: PlotTextRenderer,
): Promise<void> {
  void pageW;
  void pageH;
  const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
  const tb = listTitleblocks().find((t) => t.id === sheet.titleblockId);
  // One shared sheet geometry (Batch 6 Wave 4 render core): the same
  // border, titleblock rect, identity, logo box and field columns the
  // live panel and SVG composer draw.
  const renderLayout = sheetRenderLayout(sheet, tb);
  const geo = renderLayout.titleblock;
  const toPdfY = (topDownMm: number) => (sizeMm.h - topDownMm) * MM_TO_PT;

  page.drawRectangle({
    x: geo.rect.x * MM_TO_PT,
    y: toPdfY(geo.rect.y + geo.rect.height),
    width: geo.rect.width * MM_TO_PT,
    height: geo.rect.height * MM_TO_PT,
    borderWidth: 0.4,
    borderColor: rgb(0.06, 0.09, 0.16),
    color: rgb(0.97, 0.98, 0.99),
  });

  drawPlaceholderWatermark(page, renderLayout, bold, plotText);

  // The sheet's own editable titleblock is the source of truth, bound to
  // Project Info and this sheet's parameters — no hardcoded identity.
  const today = new Date().toISOString().slice(0, 10);
  const revs = getSheetRevisions(sheet.id);
  const rows = titleblockRows(
    tb, sheet, today, sheet.viewports.map((v) => v.scale), drawnScales,
    {
      project: getProjectInfoContext(),
      revisionLabel: revs.length ? revs[revs.length - 1].sequenceLabel : undefined,
    },
  );

  await drawTitleblockLogo(page, doc, tb, geo.logo, sizeMm.h, regular, plotText);
  // The studio strip sets the identity up the sheet: same two lines, rotated
  // a quarter turn about the strip's baseline, so a narrow right-edge block
  // reads the way a vertical title strip is normally read.
  const idRotate = geo.identityRotated ? degrees(90) : undefined;
  const subX = geo.identityRotated ? geo.identity.x - 6 : geo.identity.x;
  plotText.draw(page, sheetIdentityText(sheet), {
    x: geo.identity.x * MM_TO_PT,
    y: toPdfY(geo.identity.y),
    size: 11,
    font: bold,
    color: rgb(0.06, 0.09, 0.16),
    rotate: idRotate,
  });
  plotText.draw(page, "Open BIM Studio · Production Sheet", {
    x: subX * MM_TO_PT,
    y: toPdfY(geo.identityRotated ? geo.identity.y : geo.identity.y + 6),
    size: 5,
    font: regular,
    color: rgb(0.55, 0.6, 0.66),
    rotate: idRotate,
  });

  const { perCol, pitch } = titleblockFieldPitch(geo, rows.length);
  const labelW = 17 * MM_TO_PT;
  const slots = geo.fieldStacked
    ? stackedRowSlots(geo, rows, (t, size) => regular.widthOfTextAtSize(t, size), 5, 3.4, geo.fields.columnWidth * MM_TO_PT)
    : [];
  rows.forEach((r, i) => {
    const col = Math.floor(i / perCol);
    const row = i % perCol;
    const x = (geo.fields.x + col * geo.fields.columnWidth) * MM_TO_PT;
    const y = toPdfY(geo.fields.y + row * pitch);
    if (geo.fieldStacked) {
      // Narrow strip: label above value, a long value wrapping to a second line
      // at its own size, last line ellipsised.
      const slot = slots[i];
      plotText.draw(page, r.label, {
        x, y: toPdfY(slot.labelY), size: 4.2, font: bold, color: rgb(0.4, 0.45, 0.52),
      });
      slot.lines.forEach((ln, k) => {
        plotText.draw(page, ln, {
          x, y: toPdfY(slot.labelY + 3 + k * 3.4), size: 5, font: regular, color: rgb(0.06, 0.09, 0.16),
        });
      });
      return;
    }
    plotText.draw(page, r.label + ":", {
      x, y, size: 5.5, font: bold, color: rgb(0.3, 0.35, 0.42),
    });
    plotText.draw(page, r.value, {
      x: x + labelW, y, size: 5.5, font: regular, color: rgb(0.06, 0.09, 0.16),
    });
  });
}

/** North arrow at the sheet's top-right (inside the border, skipped on viewport collision). */
export function drawNorthArrow(page: PDFPage, sheet: SheetDef, sizeMm: { w: number; h: number }, bold: PDFFont, plotText: PlotTextRenderer): void {
  const trueNorthAngle = getNorthState().trueNorthAngle;
  const tb = listTitleblocks().find((t) => t.id === sheet.titleblockId);
  // Shared placement incl. the right-strip clamp (render core).
  const na = sheetRenderLayout(sheet, tb, { trueNorthAngle }).northArrow;
  const r = na.r;
  if (!na.visible) return;
  const g = northArrowGeometry(r, trueNorthAngle);
  const pt = (p: [number, number]) => ({
    x: (na.cx + p[0]) * MM_TO_PT,
    y: (sizeMm.h - na.cy - p[1]) * MM_TO_PT, // geometry y-negative = north/up
  });
  page.drawCircle({
    x: na.cx * MM_TO_PT,
    y: (sizeMm.h - na.cy) * MM_TO_PT,
    size: r * MM_TO_PT,
    borderWidth: 0.5,
    borderColor: rgb(0.06, 0.09, 0.16),
  });
  const lines: Array<[[number, number], [number, number]]> = [
    [g.needleTip, g.needleLeft],
    [g.needleTip, g.needleRight],
    [g.needleLeft, g.southTip],
    [g.needleRight, g.southTip],
    [g.needleTip, g.southTip],
  ];
  for (const [a, b] of lines) {
    const pa = pt(a);
    const pb = pt(b);
    page.drawLine({ start: pa, end: pb, thickness: 0.4, color: rgb(0.06, 0.09, 0.16) });
  }
  const nText = "N";
  const nSize = 5;
  const nW = plotText.width(nText, nSize, bold);
  plotText.draw(page, nText, {
    x: (na.cx + g.labelPos[0]) * MM_TO_PT - nW / 2,
    // labelPos is the glyph centre in top-down sheet mm; PDF text y is a
    // bottom-up baseline, hence the flip and the 0.35em centre offset.
    y: (sizeMm.h - (na.cy + g.labelPos[1])) * MM_TO_PT - nSize * 0.35,
    size: nSize,
    font: bold,
    color: rgb(0.06, 0.09, 0.16),
  });
}

/** A placed Sheet List table (Wave 3) from the shared layout lines. */
export function drawSheetListTable(
  page: PDFPage,
  def: SheetListDef,
  rows: SheetListRow[],
  xMm: number,
  yMm: number,
  widthMm: number | undefined,
  sheetHMm: number,
  regular: PDFFont,
  bold: PDFFont,
  plotText: PlotTextRenderer,
): void {
  const lay = sheetListTableLayout(def, rows, xMm, yMm, widthMm);
  const ink = rgb(0.06, 0.09, 0.16);
  for (const line of lay.lines) {
    const baselineY = (sheetHMm - (line.y + line.height - 1.8)) * MM_TO_PT;
    if (line.kind === "title") {
      plotText.draw(page, line.text ?? "", {
        x: lay.x * MM_TO_PT, y: baselineY,
        size: 5 * MM_TO_PT, font: bold, color: ink,
      });
      continue;
    }
    page.drawRectangle({
      x: lay.x * MM_TO_PT,
      y: (sheetHMm - line.y - line.height) * MM_TO_PT,
      width: lay.width * MM_TO_PT,
      height: line.height * MM_TO_PT,
      borderWidth: 0.3,
      borderColor: rgb(0.8, 0.83, 0.88),
      color: line.kind === "header"
        ? rgb(0.89, 0.91, 0.94)
        : line.kind === "group" ? rgb(0.95, 0.96, 0.98) : rgb(1, 1, 1),
    });
    if (line.kind === "group") {
      plotText.draw(page, line.text ?? "", {
        x: (lay.x + 2) * MM_TO_PT, y: baselineY,
        size: 3.2 * MM_TO_PT, font: bold, color: rgb(0.2, 0.25, 0.35),
      });
      continue;
    }
    for (const cell of line.cells) {
      if (!cell.text) continue;
      plotText.draw(page, fitSheetListText(cell.text, cell.width), {
        x: (cell.x + 2) * MM_TO_PT, y: baselineY,
        size: 3.1 * MM_TO_PT,
        font: line.kind === "header" || cell.field === "number"
          ? bold : regular,
        color: ink,
      });
    }
  }
}

/** Sheet-level notes (text placed outside viewports), placed Sheet
 *  List tables and sheet-bound revision clouds — same sources as the
 *  SVG composer. Shared with the batch plotter so an issued set
 *  carries all three too. */
export function drawSheetAnnotations(
  page: PDFPage, sheet: SheetDef, regular: PDFFont,
  plotText: PlotTextRenderer, bold?: PDFFont,
): void {
  const sheetHMm = sizeMmH(sheet);
  // Sheet-bound clouds (Batch 5 Wave 4): sheet mm, y down, flipped
  // to PDF bottom-up here. Hidden revisions draw nowhere.
  const seqById = new Map(listAllRevisions().map((r) => [
    r.id, { sequence: r.sequence, label: revisionShortLabel(r) },
  ]));
  const red = rgb(0.94, 0.27, 0.27);
  for (const cloud of sheetCloudDrawList(listCloudsForSheet(sheet.id), seqById)) {
    const pt = ([x, y]: [number, number]) => ({
      x: x * MM_TO_PT, y: (sheetHMm - y) * MM_TO_PT,
    });
    for (let i = 0; i + 1 < cloud.polyline.length; i++) {
      page.drawLine({
        start: pt(cloud.polyline[i]), end: pt(cloud.polyline[i + 1]),
        thickness: 0.35 * MM_TO_PT, color: red,
      });
    }
    // Delta: white fill so the sequence stays legible over linework.
    const [a, b, c] = cloud.triangle.map(pt);
    // drawSvgPath treats its path as y-down and flips it, so the
    // y-up page points are negated (see pdf.ts svgPathFromPdfPoints).
    page.drawSvgPath(
      `M ${a.x} ${-a.y} L ${b.x} ${-b.y} L ${c.x} ${-c.y} Z`,
      {
        x: 0, y: 0, color: rgb(1, 1, 1), borderColor: red,
        borderWidth: 0.35 * MM_TO_PT,
      },
    );
    const seqText = cloud.label;
    const seqSize = 3 * MM_TO_PT;
    plotText.draw(page, seqText, {
      x: cloud.center[0] * MM_TO_PT
        - plotText.width(seqText, seqSize, regular) / 2,
      y: (sheetHMm - cloud.center[1]) * MM_TO_PT - seqSize * 0.35,
      size: seqSize,
      font: regular,
      color: red,
    });
  }
  for (const ann of sheet.annotations ?? []) {
    if (ann.kind === "sheet-list") {
      // Rendered live from the definition, like the SVG composer.
      const def = ann.listId ? getSheetList(ann.listId) : undefined;
      if (!def) {
        plotText.draw(page, `Sheet List missing: ${ann.text || ann.listId || ""}`, {
          x: ann.x * MM_TO_PT,
          y: (sheetHMm - ann.y) * MM_TO_PT,
          size: 3.2 * MM_TO_PT,
          font: regular,
          color: rgb(0.73, 0.11, 0.11),
        });
        continue;
      }
      drawSheetListTable(
        page, def, buildSheetListRows(listSheets(), def),
        ann.x, ann.y, ann.width, sheetHMm, regular, bold ?? regular,
        plotText,
      );
      continue;
    }
    if (typeof ann.text !== "string" || !ann.text) continue;
    plotText.draw(page, ann.text, {
      x: ann.x * MM_TO_PT,
      y: (sheetHMm - ann.y) * MM_TO_PT,
      size: 3.2 * MM_TO_PT,
      font: regular,
      color: rgb(0.06, 0.09, 0.16),
    });
  }
}

/**
 * Revision history table from the shared model/layout (Wave 3):
 * Rev/Date/Description/Issued to/By, every visible revision for the
 * sheet, placed by titleblock layout family — the same rows and
 * geometry as the live panel and SVG composer. Overflow prints the
 * latest rows with a "+N earlier revisions" note, never a silent
 * truncation. `titleblockRect` overrides the family geometry (the
 * batch plotter's enterprise block). Shared with the batch plotter.
 */
export function drawRevisionTable(
  page: PDFPage,
  sheet: SheetDef,
  regular: PDFFont,
  bold: PDFFont,
  plotText: PlotTextRenderer,
  opts: { titleblockRect?: TitleblockRect } = {},
): void {
  const revs = getSheetRevisions(sheet.id);
  if (!revs.length) return;
  const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
  const tb = listTitleblocks().find((t) => t.id === sheet.titleblockId);
  const core = sheetRenderLayout(sheet, tb);
  const lay = revisionTableLayout({
    sheetW: sizeMm.w, sheetH: sizeMm.h,
    layout: core.revisionTable.layout, margin: core.revisionTable.margin,
    rowCount: revs.length,
    titleblockRect: opts.titleblockRect,
  });
  const rows = revisionTableRows(revs, lay.maxRows);
  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.28, 0.33, 0.4);
  const drawRow = (
    rowIndex: number,
    cells: Array<{ x: number; width: number; text: string; font: PDFFont; color: ReturnType<typeof rgb> }>,
    fill: ReturnType<typeof rgb>,
  ) => {
    const topMm = lay.y + rowIndex * lay.rowHeight;
    page.drawRectangle({
      x: lay.x * MM_TO_PT,
      y: (sizeMm.h - topMm - lay.rowHeight) * MM_TO_PT,
      width: lay.width * MM_TO_PT,
      height: lay.rowHeight * MM_TO_PT,
      borderWidth: 0.3,
      borderColor: rgb(0.8, 0.83, 0.88),
      color: fill,
    });
    const baselineY = (sizeMm.h - (topMm + lay.rowHeight - 1.6)) * MM_TO_PT;
    for (const cell of cells) {
      if (!cell.text) continue;
      plotText.draw(page, fitRevisionTableText(cell.text, cell.width), {
        x: (lay.x + cell.x + 2) * MM_TO_PT,
        y: baselineY,
        size: 2.9 * MM_TO_PT,
        font: cell.font,
        color: cell.color,
      });
    }
  };
  drawRow(0, lay.columns.map((c) => ({
    x: c.x, width: c.width, text: c.label, font: bold, color: ink,
  })), rgb(0.89, 0.91, 0.94));
  rows.forEach((row, i) => {
    drawRow(i + 1, lay.columns.map((c) => ({
      x: c.x, width: c.width, text: row[c.key],
      font: c.key === "rev" ? bold : regular,
      color: c.key === "rev" || c.key === "description" ? ink : muted,
    })), i % 2 === 0 ? rgb(1, 1, 1) : rgb(0.97, 0.98, 0.99));
  });
}

type PdfFonts = Awaited<ReturnType<typeof createPdfDocument>>;

/**
 * Draw one sheet as one page of `doc` — THE sheet page every PDF
 * pipeline shares (single, combined, separate). Returns the size the
 * page was drawn at, for print-setup fit/zoom.
 */
async function drawSheetPage(
  doc: PDFDocument, fonts: PdfFonts, plotText: PlotTextRenderer,
  sheet: SheetDef,
): Promise<{ w: number; h: number }> {
  const { regular, bold, italic, boldItalic } = fonts;
  const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
  const pageW = sizeMm.w * MM_TO_PT;
  const pageH = sizeMm.h * MM_TO_PT;
  const page = doc.addPage([pageW, pageH]);

  page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: rgb(1, 1, 1) });

  const renderLayout = sheetRenderLayout(
    sheet, listTitleblocks().find((t) => t.id === sheet.titleblockId),
  );
  const border = renderLayout.border;
  page.drawRectangle({
    x: border.x * MM_TO_PT,
    y: border.y * MM_TO_PT,
    width: border.width * MM_TO_PT,
    height: border.height * MM_TO_PT,
    borderWidth: 0.5,
    borderColor: rgb(0.06, 0.09, 0.16),
  });

  const drawnScales: Array<number | undefined> = [];
  for (const vp of sheet.viewports) {
    drawnScales.push(await drawViewportOnPage(doc, page, sheet, vp, pageH, regular, bold, plotText, { italic, boldItalic }, renderLayout));
  }
  drawSheetAnnotations(page, sheet, regular, plotText, bold);
  await drawTitleblock(page, doc, sheet, pageW, pageH, regular, bold, drawnScales, plotText);
  drawRevisionTable(page, sheet, regular, bold, plotText);
  drawNorthArrow(page, sheet, sizeMm, bold, plotText);
  return sizeMm;
}

/** Token context for one sheet's output file name. */
export function sheetFileNameContext(sheet: SheetDef, index?: number) {
  const project = getProjectInfoContext();
  const revs = getSheetRevisions(sheet.id);
  return {
    sheetNumber: sheet.number,
    sheetName: sheet.name,
    project: project.name ?? "",
    projectNumber: project.projectNumber ?? "",
    revision: revs.length ? revs[revs.length - 1].sequenceLabel : "",
    date: new Date().toISOString().slice(0, 10),
    index,
  };
}

export async function exportSheetToPdf(
  sheetId: string, settings?: PrintSettingsDef,
): Promise<Uint8Array | null> {
  const sheet = getSheet(sheetId);
  if (!sheet) return null;
  const fonts = await createPdfDocument();
  const plotText = createPlotTextRenderer(await loadPlotFont());
  const sizeMm = await drawSheetPage(fonts.doc, fonts, plotText, sheet);
  if (settings) {
    applyPrintSettingsToPdf(fonts.doc, normalizePrintSettings(settings), [sizeMm]);
  }
  return await fonts.doc.save();
}

/**
 * Combined PDF of the given sheets (Batch 8 Wave 1): one bookmark
 * per sheet (number + name), print setup applied. Returns the bytes;
 * exportAllSheetsToPdf is the downloading wrapper.
 */
export async function generateSheetsPdf(
  sheets: SheetDef[], settings?: PrintSettingsDef,
): Promise<Uint8Array> {
  if (!sheets.length) throw new Error("Nothing to publish: no sheets selected.");
  const fonts = await createPdfDocument();
  const plotText = createPlotTextRenderer(await loadPlotFont());
  const sizes: Array<{ w: number; h: number }> = [];
  for (const sheet of sheets) {
    sizes.push(await drawSheetPage(fonts.doc, fonts, plotText, sheet));
  }
  addPdfBookmarks(fonts.doc, sheets.map((sheet, i) => ({
    pageIndex: i, title: `${sheet.number} - ${sheet.name}`,
  })));
  if (settings) {
    applyPrintSettingsToPdf(fonts.doc, normalizePrintSettings(settings), sizes);
  }
  return await fonts.doc.save();
}

export async function exportAllSheetsToPdf(
  sheets: SheetDef[],
  filename = "open-bim-studio-sheets.pdf",
  settings?: PrintSettingsDef,
): Promise<void> {
  const bytes = await generateSheetsPdf(sheets, settings);
  downloadPdfBytes(bytes, filename);
}

/**
 * Publish sheets under a print setup (Batch 8 Wave 1): combined PDF
 * (bookmarked) or one PDF per sheet delivered as a single ZIP.
 * File names expand the naming pattern per sheet and are
 * de-duplicated within the delivery. Returns what was delivered so
 * the caller reports it truthfully.
 */
export async function publishSheetsPdf(
  sheets: SheetDef[], rawSettings: PrintSettingsDef,
): Promise<{ mode: "combined" | "separate"; files: string[] }> {
  const settings = normalizePrintSettings(rawSettings);
  if (!sheets.length) throw new Error("Nothing to publish: no sheets in the print range.");
  if (settings.outputMode === "separate") {
    const names = uniqueFileNames(sheets.map((sheet, i) =>
      pdfFileName(settings.fileNamePattern, sheetFileNameContext(sheet, i + 1))));
    const files = [];
    for (let i = 0; i < sheets.length; i++) {
      const bytes = await exportSheetToPdf(sheets[i].id, settings);
      if (!bytes) throw new Error(`Sheet ${sheets[i].number} could not be published.`);
      files.push({ name: names[i], data: bytes });
    }
    const zipName = `${expandFileNamePattern(
      settings.fileNamePattern,
      { ...sheetFileNameContext(sheets[0], 1), sheetNumber: "Sheets", sheetName: `${sheets.length} sheets` },
    )}.zip`;
    downloadPdfZip(files, zipName);
    return { mode: "separate", files: names };
  }
  const bytes = await generateSheetsPdf(sheets, settings);
  const name = sheets.length === 1
    ? pdfFileName(settings.fileNamePattern, sheetFileNameContext(sheets[0], 1))
    : pdfFileName(settings.fileNamePattern, {
        ...sheetFileNameContext(sheets[0], 1),
        sheetNumber: "Sheets", sheetName: `${sheets.length} sheets`,
      });
  downloadPdfBytes(bytes, name);
  return { mode: "combined", files: [name] };
}

export async function downloadSingleSheetPdf(
  sheetId: string, settings?: PrintSettingsDef,
): Promise<void> {
  const sheet = getSheet(sheetId);
  if (!sheet) return;
  const effective = normalizePrintSettings(settings ?? getPrintSettings());
  const bytes = await exportSheetToPdf(sheetId, effective);
  if (!bytes) return;
  downloadPdfBytes(
    bytes,
    pdfFileName(effective.fileNamePattern, sheetFileNameContext(sheet, 1)),
  );
}
