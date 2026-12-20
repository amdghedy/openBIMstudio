/**
 * Sheet PDF composition - draws a titleblocked sheet with viewports.
 *
 * All strokes / fills are passed as options on each pdf-lib call.
 */

import { rgb, PDFPage, PDFFont } from "pdf-lib";
import type { SheetDef, SheetViewport } from "../projects/types";
import { getSheet, getSheetSizeMm, listTitleblocks } from "../sheets/sheets";
import {
  SCALE_BAR_HEIGHT_MM, SCALE_BAR_LABEL_GAP_MM, northArrowGeometry, northArrowPlacement,
  scaleBarLayout, sheetIdentityText, titleblockRows, viewTitleText, viewportCaptionY,
} from "../sheets/sheet-furniture";
import { getView } from "../views/store";
import { generateSceneForView } from "../views/generators/index";
import { buildAnnotationLayer } from "../views/annotation-layer";
import { withAnnotationLayer } from "../views/scene-annotation-merge";
import { emptyScene, type Scene2D } from "../views/scene";
import { createPdfDocument, drawScene2DToPdf, MM_TO_PT, downloadPdf } from "./pdf";
import { computeViewportTransform } from "../views/sheet-layout";
import {
  getSheetRevisions, listAllRevisions, listCloudsForSheet,
} from "../revisions/model";
import { sheetCloudDrawList } from "../revisions/cloud-renderer";
import { createPlotTextRenderer, loadPlotFont, type PlotTextRenderer } from "./print-text";
import { getNorthState } from "../north/north";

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

async function drawViewportOnPage(
  page: PDFPage,
  sheet: SheetDef,
  vp: SheetViewport,
  pageH: number,
  regular: PDFFont,
  bold: PDFFont,
  plotText: PlotTextRenderer,
  italicFonts?: { italic: PDFFont; boldItalic: PDFFont } | null,
): Promise<number | undefined> {
  const view = getView(vp.viewId);
  if (!view) {
    page.drawRectangle({
      x: vp.x * MM_TO_PT,
      y: pageH - (vp.y + vp.height) * MM_TO_PT,
      width: vp.width * MM_TO_PT,
      height: vp.height * MM_TO_PT,
      borderWidth: 0.5,
      borderColor: rgb(0.8, 0.2, 0.2),
      borderDashArray: [3, 2],
    });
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
  const worldToPt = (tf.widthMm * MM_TO_PT) / Math.max(tf.viewBox.w, 1e-9);

  const sceneCx = tf.viewBox.x + tf.viewBox.w / 2;
  const sceneCz = -(tf.viewBox.y + tf.viewBox.h / 2);

  const vpCxMm = vp.x + vp.width / 2;
  const vpCyTopDown = vp.y + vp.height / 2;
  const vpCyBottomUpPt = (sizeMmH(sheet) - vpCyTopDown) * MM_TO_PT;

  const originX = vpCxMm * MM_TO_PT - sceneCx * worldToPt;
  const originY = vpCyBottomUpPt - (-sceneCz) * worldToPt;

  // Clip the viewport content to its frame, the way the SVG composer does: an
  // annotation that leaves the viewport must not print across the sheet.
  drawScene2DToPdf(page, regular, bold, scene, worldToPt, originX, originY, {
    x: vp.x * MM_TO_PT,
    y: pageH - (vp.y + vp.height) * MM_TO_PT,
    w: vp.width * MM_TO_PT,
    h: vp.height * MM_TO_PT,
  }, plotText, italicFonts);

  // Viewport border
  page.drawRectangle({
    x: vp.x * MM_TO_PT,
    y: pageH - (vp.y + vp.height) * MM_TO_PT,
    width: vp.width * MM_TO_PT,
    height: vp.height * MM_TO_PT,
    borderWidth: 0.3,
    borderColor: rgb(0.2, 0.25, 0.3),
  });

  // Revit-style caption below the viewport: name · scale, with a graphic scale bar
  const sheetHMm = sizeMmH(sheet);
  const drawingBottomMm = sheetHMm - 6; // page margin
  const caption = viewportCaptionY(vp.y + vp.height, drawingBottomMm);
  const captionTitle = viewTitleText(vp, view.name, scaleDenom);
  plotText.draw(page, captionTitle, {
    x: vp.x * MM_TO_PT,
    y: pageH - caption.titleY * MM_TO_PT,
    size: 6,
    font: bold,
    color: rgb(0.2, 0.25, 0.3),
  });

  const layout = vp.viewType === "schedule" ? null : scaleBarLayout(scaleDenom);
  if (layout && vp.width >= layout.barLengthMm + 2 && caption.barBaselineY < drawingBottomMm) {
    const barX = (vp.x + 2) * MM_TO_PT;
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

function drawTitleblock(
  page: PDFPage,
  sheet: SheetDef,
  pageW: number,
  pageH: number,
  regular: PDFFont,
  bold: PDFFont,
  drawnScales: Array<number | undefined> = [],
  plotText: PlotTextRenderer,
): void {
  void pageH;
  const tbW = 180 * MM_TO_PT;
  const tbH = 40 * MM_TO_PT;
  const margin = 6 * MM_TO_PT;
  const tbX = pageW - margin - tbW;
  const tbY = margin;

  page.drawRectangle({
    x: tbX,
    y: tbY,
    width: tbW,
    height: tbH,
    borderWidth: 0.4,
    borderColor: rgb(0.06, 0.09, 0.16),
    color: rgb(0.97, 0.98, 0.99),
  });

  // The sheet's own editable titleblock is the source of truth — no more
  // hardcoded "Scale: as noted". Live overrides: sheet scales, today's date.
  const tb = listTitleblocks().find((t) => t.id === sheet.titleblockId);
  const today = new Date().toISOString().slice(0, 10);
  const rows = titleblockRows(tb, sheet, today, sheet.viewports.map((v) => v.scale), drawnScales);

  const pad = 3 * MM_TO_PT;
  const projectRow = rows.find((r) => r.label.trim().toLowerCase() === "project");
  if (projectRow && projectRow.value && projectRow.value !== "—") {
    plotText.draw(page, projectRow.value, {
      x: tbX + pad,
      y: tbY + tbH - 8 * MM_TO_PT,
      size: 7.5,
      font: bold,
      color: rgb(0.06, 0.09, 0.16),
    });
  }
  plotText.draw(page, sheetIdentityText(sheet), {
    x: tbX + pad,
    y: tbY + tbH - 15 * MM_TO_PT,
    size: 9,
    font: bold,
    color: rgb(0.06, 0.09, 0.16),
  });
  plotText.draw(page, "Open BIM Studio · Production Sheet", {
    x: tbX + pad,
    y: tbY + 5 * MM_TO_PT,
    size: 4.5,
    font: regular,
    color: rgb(0.55, 0.6, 0.66),
  });

  // Field rows in two columns to the right (Project is drawn on the left)
  const fields = rows.filter((r) => r.label.trim().toLowerCase() !== "project");
  const colW = 58 * MM_TO_PT;
  const colX0 = tbX + 62 * MM_TO_PT;
  const perCol = Math.ceil(fields.length / 2);
  const labelW = 14 * MM_TO_PT;
  fields.forEach((r, i) => {
    const col = Math.floor(i / perCol);
    const row = i % perCol;
    const x = colX0 + col * colW;
    const y = tbY + tbH - 8 * MM_TO_PT - row * 5.5 * MM_TO_PT;
    plotText.draw(page, r.label + ":", {
      x,
      y,
      size: 4.5,
      font: bold,
      color: rgb(0.3, 0.35, 0.42),
    });
    plotText.draw(page, r.value, {
      x: x + labelW,
      y,
      size: 4.5,
      font: regular,
      color: rgb(0.06, 0.09, 0.16),
    });
  });
}

/** North arrow at the sheet's top-right (inside the border, skipped on viewport collision). */
export function drawNorthArrow(page: PDFPage, sheet: SheetDef, sizeMm: { w: number; h: number }, bold: PDFFont, plotText: PlotTextRenderer): void {
  const r = 8;
  const margin = 6;
  const trueNorthAngle = getNorthState().trueNorthAngle;
  const na = northArrowPlacement(sizeMm.w, sizeMm.h, margin, r, sheet.viewports, trueNorthAngle);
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

/** Sheet-level notes (text placed outside viewports) and sheet-bound
 *  revision clouds — same sources as the SVG composer. Shared with
 *  the batch plotter so an issued set carries both too. */
export function drawSheetAnnotations(page: PDFPage, sheet: SheetDef, regular: PDFFont, plotText: PlotTextRenderer): void {
  const sheetHMm = sizeMmH(sheet);
  // Sheet-bound clouds (Batch 5 Wave 4): sheet mm, y down, flipped
  // to PDF bottom-up here. Hidden revisions draw nowhere.
  const seqById = new Map(listAllRevisions().map((r) => [r.id, r.sequence]));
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
    const seqText = String(cloud.sequence);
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
 * Revision history table, drawn directly above the titleblock (same
 * placement as the SVG titleblock injection). Only revisions that apply
 * to this sheet (or project-wide ones) appear; hidden revisions are
 * excluded by getSheetRevisions. No table is drawn when the sheet has no
 * revisions, so existing sheets render exactly as before.
 */
function drawRevisionTable(
  page: PDFPage,
  sheet: SheetDef,
  pageW: number,
  regular: PDFFont,
  bold: PDFFont,
  plotText: PlotTextRenderer,
): void {
  const revs = getSheetRevisions(sheet.id).slice(-6);
  if (!revs.length) return;
  const tbW = 180 * MM_TO_PT;
  const margin = 6 * MM_TO_PT;
  const tbX = pageW - margin - tbW;
  const tbY = margin;
  const tbH = 40 * MM_TO_PT;
  const rowH = 5 * MM_TO_PT;
  const tableH = rowH * (revs.length + 1);
  // Bottom-up PDF coords: table sits 2 mm above the titleblock.
  const tableY = tbY + tbH + 2 * MM_TO_PT;
  const colRev = tbX + 2 * MM_TO_PT;
  const colDate = tbX + 20 * MM_TO_PT;
  const colDesc = tbX + 46 * MM_TO_PT;
  const colBy = tbX + tbW - 16 * MM_TO_PT;

  // Header row.
  page.drawRectangle({
    x: tbX, y: tableY + tableH - rowH, width: tbW, height: rowH,
    borderWidth: 0.4, borderColor: rgb(0.06, 0.09, 0.16), color: rgb(0.89, 0.91, 0.94),
  });
  const headerY = tableY + tableH - rowH + 1.6 * MM_TO_PT;
  for (const [text, x] of [["REV", colRev], ["DATE", colDate], ["DESCRIPTION", colDesc], ["BY", colBy]] as [string, number][]) {
    plotText.draw(page, text, { x, y: headerY, size: 4.5, font: bold, color: rgb(0.06, 0.09, 0.16) });
  }
  revs.forEach((rev, i) => {
    const y = tableY + (revs.length - 1 - i) * rowH;
    page.drawRectangle({
      x: tbX, y, width: tbW, height: rowH,
      borderWidth: 0.3, borderColor: rgb(0.8, 0.83, 0.88),
      color: i % 2 === 0 ? rgb(1, 1, 1) : rgb(0.97, 0.98, 0.99),
    });
    const textY = y + 1.6 * MM_TO_PT;
    const desc = rev.description.length > 60 ? rev.description.slice(0, 58) + ".." : rev.description;
    plotText.draw(page, rev.sequenceLabel, { x: colRev, y: textY, size: 4.5, font: bold, color: rgb(0.06, 0.09, 0.16) });
    plotText.draw(page, rev.date, { x: colDate, y: textY, size: 4.5, font: regular, color: rgb(0.28, 0.33, 0.4) });
    plotText.draw(page, desc, { x: colDesc, y: textY, size: 4.5, font: regular, color: rgb(0.06, 0.09, 0.16) });
    plotText.draw(page, rev.issuedBy || "AU", { x: colBy, y: textY, size: 4.5, font: regular, color: rgb(0.28, 0.33, 0.4) });
  });
}

export async function exportSheetToPdf(sheetId: string): Promise<Uint8Array | null> {
  const sheet = getSheet(sheetId);
  if (!sheet) return null;
  const { doc, regular, bold, italic, boldItalic } = await createPdfDocument();
  const plotText = createPlotTextRenderer(await loadPlotFont());

  const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
  const pageW = sizeMm.w * MM_TO_PT;
  const pageH = sizeMm.h * MM_TO_PT;
  const page = doc.addPage([pageW, pageH]);

  page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: rgb(1, 1, 1) });

  const margin = 6;
  page.drawRectangle({
    x: margin * MM_TO_PT,
    y: margin * MM_TO_PT,
    width: (sizeMm.w - margin * 2) * MM_TO_PT,
    height: (sizeMm.h - margin * 2) * MM_TO_PT,
    borderWidth: 0.5,
    borderColor: rgb(0.06, 0.09, 0.16),
  });

  const drawnScales: Array<number | undefined> = [];
  for (const vp of sheet.viewports) {
    drawnScales.push(await drawViewportOnPage(page, sheet, vp, pageH, regular, bold, plotText, { italic, boldItalic }));
  }
  drawSheetAnnotations(page, sheet, regular, plotText);
  drawTitleblock(page, sheet, pageW, pageH, regular, bold, drawnScales, plotText);
  drawRevisionTable(page, sheet, pageW, regular, bold, plotText);
  drawNorthArrow(page, sheet, sizeMm, bold, plotText);

  return await doc.save();
}

export async function exportAllSheetsToPdf(
  sheets: SheetDef[],
  filename = "open-bim-studio-sheets.pdf",
): Promise<void> {
  const { doc, regular, bold, italic, boldItalic } = await createPdfDocument();
  const plotText = createPlotTextRenderer(await loadPlotFont());

  for (const sheet of sheets) {
    const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
    const pageW = sizeMm.w * MM_TO_PT;
    const pageH = sizeMm.h * MM_TO_PT;
    const page = doc.addPage([pageW, pageH]);

    page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: rgb(1, 1, 1) });

    const margin = 6;
    page.drawRectangle({
      x: margin * MM_TO_PT,
      y: margin * MM_TO_PT,
      width: (sizeMm.w - margin * 2) * MM_TO_PT,
      height: (sizeMm.h - margin * 2) * MM_TO_PT,
      borderWidth: 0.5,
      borderColor: rgb(0.06, 0.09, 0.16),
    });

    const drawnScales: Array<number | undefined> = [];
    for (const vp of sheet.viewports) {
      drawnScales.push(await drawViewportOnPage(page, sheet, vp, pageH, regular, bold, plotText, { italic, boldItalic }));
    }
    drawSheetAnnotations(page, sheet, regular, plotText);
    drawTitleblock(page, sheet, pageW, pageH, regular, bold, drawnScales, plotText);
    drawRevisionTable(page, sheet, pageW, regular, bold, plotText);
    drawNorthArrow(page, sheet, sizeMm, bold, plotText);
  }

  await downloadPdf(doc, filename);
}

export async function downloadSingleSheetPdf(sheetId: string): Promise<void> {
  const sheet = getSheet(sheetId);
  if (!sheet) return;
  const bytes = await exportSheetToPdf(sheetId);
  if (!bytes) return;
  const blob = new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = sheet.number.replace(/[^a-z0-9-]/gi, "_") + ".pdf";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}