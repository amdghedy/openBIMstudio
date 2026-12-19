/**
 * Enterprise Multi-Sheet Vector PDF Batch Plotter & Titleblock Revision Stamping
 *
 * Compiles drawing sets into professional multi-page vector PDF transmittals:
 * 1. Automatic Cover Sheet & Drawing Register / Sheet Index
 * 2. Enterprise Watermark & Status Stamping (e.g. "FOR CONSTRUCTION", "ISSUED FOR REVIEW", "TENDER")
 * 3. Dynamic Titleblock Metadata (Project info, Sheet X of Y, Revisions table, Approvals)
 * 4. PDF Navigation & Document Outline (Interactive Bookmarks)
 */

import { PDFDocument, PDFPage, PDFFont, rgb, degrees } from "pdf-lib";
import type { SheetDef, SheetViewport } from "../projects/types";
import { getSheet, getSheetSizeMm, listSheets } from "../sheets/sheets";
import { normalizePaperId } from "../../core/paper-sizes";
import { getView } from "../views/store";
import { generatePlanScene } from "../views/generators/plan";
import { generateSectionScene } from "../views/generators/section";
import { generateElevationScene } from "../views/generators/elevation";
import { generateScheduleScene } from "../views/generators/schedule";
import { generateLegendScene } from "../views/generators/legend";
import { getSheetRevisions } from "../revisions/model";
import { buildAnnotationLayer } from "../views/annotation-layer";
import { withAnnotationLayer } from "../views/scene-annotation-merge";
import { emptyScene, type Scene2D } from "../views/scene";
import { createPdfDocument, drawScene2DToPdf, MM_TO_PT } from "./pdf";
import { createPlotTextRenderer, loadPlotFont, type PlotTextRenderer } from "./print-text";
import {
  collectCadLayoutGeometry,
  drawCadLayoutOnPage,
  cadLayoutPaperLabel,
  type CadLayoutPlotInput,
} from "./cad-layout-plot";
import { drawNorthArrow, drawSheetAnnotations } from "./sheet-pdf";

export type WatermarkStatus =
  | "FOR CONSTRUCTION"
  | "ISSUED FOR REVIEW"
  | "PRELIMINARY - NOT FOR CONSTRUCTION"
  | "TENDER / BIDDING"
  | "AS-BUILT"
  | "CONFIDENTIAL";

export interface BatchPlotOptions {
  sheetIds?: string[];
  watermarkText?: WatermarkStatus | string;
  watermarkColor?: "red" | "gray" | "blue";
  watermarkOpacity?: number; // 0.05 to 0.40
  includeCoverSheet?: boolean;
  projectNumber?: string;
  projectName?: string;
  clientName?: string;
  discipline?: string;
  drawnBy?: string;
  checkedBy?: string;
  approvedBy?: string;
  outputFilename?: string;
  /**
   * A20: CAD layouts of the current drawing to publish as vector pages
   * (each layout's own paper size, viewports and paper entities, drawn
   * by the CAD layout plotter). Listed in the cover index alongside the
   * BIM sheets. A CAD page carries no enterprise titleblock — the
   * layout's own paper-space entities ARE its titleblock.
   */
  cadLayouts?: CadLayoutPlotInput[];
  /** A20: when true, publish only the CAD layouts (no BIM sheets). */
  cadLayoutsOnly?: boolean;
}

export interface SheetIndexEntry {
  sheetNumber: string;
  sheetName: string;
  scale: string;
  revision: string;
  date: string;
}

export async function sceneForView(viewId: string): Promise<Scene2D> {
  const v = getView(viewId);
  if (!v) return emptyScene();
  let scene: Scene2D;
  if (v.kind === "plan" || v.kind === "rcp") scene = await generatePlanScene(v);
  else if (v.kind === "section") scene = await generateSectionScene(v);
  else if (v.kind === "elevation") scene = await generateElevationScene(v);
  // Schedule viewports plot their table (same dispatch as sheet-pdf /
  // sheet-composer); without this branch they plotted blank.
  else if (v.kind === "schedule") scene = await generateScheduleScene(v);
  else if (v.kind === "legend") scene = await generateLegendScene(v);
  else scene = emptyScene();
  const ann = buildAnnotationLayer(v.id, v.scale, undefined, { fallbackTemplateId: v.templateId ?? null });
  return withAnnotationLayer(scene, ann.entities, ann.detailEntities);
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

async function drawViewportOnPage(
  page: PDFPage,
  sheet: SheetDef,
  vp: SheetViewport,
  pageH: number,
  regular: PDFFont,
  bold: PDFFont,
  plotText: PlotTextRenderer
): Promise<void> {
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
    return;
  }

  const scaleDenom = parseScale(vp.scale, view.scale);
  const worldW = (vp.width * scaleDenom) / 1000;
  const worldToPt = (vp.width * MM_TO_PT) / worldW;

  const scene = await sceneForView(vp.viewId);
  const sceneCx = (scene.bounds.minX + scene.bounds.maxX) / 2;
  const sceneCz = (scene.bounds.minZ + scene.bounds.maxZ) / 2;

  const vpCxMm = vp.x + vp.width / 2;
  const vpCyTopDown = vp.y + vp.height / 2;
  const sizeMmH = getSheetSizeMm(sheet.size, sheet.orientation).h;
  const vpCyBottomUpPt = (sizeMmH - vpCyTopDown) * MM_TO_PT;

  const originX = vpCxMm * MM_TO_PT - sceneCx * worldToPt;
  const originY = vpCyBottomUpPt - -sceneCz * worldToPt;

  // Same viewport clip as the single-sheet export: a batch plot is the copy
  // that gets issued, so nothing may print outside the frame.
  drawScene2DToPdf(page, regular, bold, scene, worldToPt, originX, originY, {
    x: vp.x * MM_TO_PT,
    y: pageH - (vp.y + vp.height) * MM_TO_PT,
    w: vp.width * MM_TO_PT,
    h: vp.height * MM_TO_PT,
  }, plotText);

  // Viewport border
  page.drawRectangle({
    x: vp.x * MM_TO_PT,
    y: pageH - (vp.y + vp.height) * MM_TO_PT,
    width: vp.width * MM_TO_PT,
    height: vp.height * MM_TO_PT,
    borderWidth: 0.3,
    borderColor: rgb(0.2, 0.25, 0.3),
  });

  // Viewport title label
  plotText.draw(page, (vp.title || view.name) + " - " + (vp.scale || "1:" + view.scale), {
    x: vp.x * MM_TO_PT,
    y: pageH - vp.y * MM_TO_PT + 3,
    size: 6,
    font: bold,
    color: rgb(0.2, 0.25, 0.3),
  });
}

function drawWatermark(
  page: PDFPage,
  text: string,
  pageW: number,
  pageH: number,
  font: PDFFont,
  plotText: PlotTextRenderer,
  colorScheme = "red",
  opacity = 0.15
): void {
  let r = 0.85, g = 0.2, b = 0.2;
  if (colorScheme === "gray") {
    r = 0.5; g = 0.5; b = 0.5;
  } else if (colorScheme === "blue") {
    r = 0.1; g = 0.3; b = 0.8;
  }

  const fontSize = Math.min(pageW, pageH) * 0.08;
  const textWidth = plotText.width(text, fontSize, font);

  // Center diagonal
  const angle = 32;
  const rad = (angle * Math.PI) / 180;
  const cx = pageW / 2;
  const cy = pageH / 2;

  // Offset to center the rotated text
  const x = cx - (textWidth / 2) * Math.cos(rad);
  const y = cy - (textWidth / 2) * Math.sin(rad);

  plotText.draw(page, text, {
    x,
    y,
    size: fontSize,
    font,
    color: rgb(r, g, b),
    opacity: Math.max(0.05, Math.min(0.8, opacity)),
    rotate: degrees(angle),
  });
}

/** Latest recorded revision label for a sheet, or "—" when none is recorded (never invented). */
function sheetRevisionLabel(sheetId: string): string {
  if (sheetId.startsWith("cad:")) return "—";
  const revs = getSheetRevisions(sheetId);
  return revs.length ? revs[revs.length - 1].sequenceLabel : "—";
}

function drawEnterpriseTitleblock(
  page: PDFPage,
  sheet: SheetDef,
  pageIndex: number,
  totalSheets: number,
  pageW: number,
  pageH: number,
  regular: PDFFont,
  bold: PDFFont,
  options: BatchPlotOptions,
  plotText: PlotTextRenderer
): void {
  void pageH;
  const tbW = 200 * MM_TO_PT;
  const tbH = 46 * MM_TO_PT;
  const margin = 6 * MM_TO_PT;
  const tbX = pageW - margin - tbW;
  const tbY = margin;

  // Main container
  page.drawRectangle({
    x: tbX,
    y: tbY,
    width: tbW,
    height: tbH,
    borderWidth: 0.5,
    borderColor: rgb(0.06, 0.09, 0.16),
    color: rgb(0.98, 0.99, 1.0),
  });

  const pad = 3 * MM_TO_PT;

  // Project Header
  // No invented identity: unset project/client print blank, exactly as
  // the panel seeded them from Project Info.
  const projName = options.projectName || "";
  const clientName = options.clientName || "";
  plotText.draw(page, clientName.toUpperCase(), {
    x: tbX + pad,
    y: tbY + tbH - 7 * MM_TO_PT,
    size: 4.5,
    font: regular,
    color: rgb(0.4, 0.45, 0.5),
  });
  plotText.draw(page, projName, {
    x: tbX + pad,
    y: tbY + tbH - 12 * MM_TO_PT,
    size: 6.5,
    font: bold,
    color: rgb(0.06, 0.09, 0.16),
  });

  // Sheet Title & Number
  plotText.draw(page, sheet.name.toUpperCase(), {
    x: tbX + pad,
    y: tbY + tbH - 19 * MM_TO_PT,
    size: 7,
    font: bold,
    color: rgb(0.08, 0.18, 0.36),
  });

  // Status & Issue info
  const dateStr = new Date().toISOString().slice(0, 10);
  plotText.draw(page, `Status: ${options.watermarkText || "—"}`, {
    x: tbX + pad,
    y: tbY + tbH - 25 * MM_TO_PT,
    size: 5,
    font: bold,
    color: rgb(0.2, 0.3, 0.4),
  });

  plotText.draw(page, `Date: ${dateStr}   |   Scale: as noted   |   Drawn: ${options.drawnBy || "—"}`, {
    x: tbX + pad,
    y: tbY + tbH - 31 * MM_TO_PT,
    size: 4.5,
    font: regular,
    color: rgb(0.3, 0.35, 0.4),
  });

  // Revision & Sheet Number Box (Right column)
  const numBoxW = 48 * MM_TO_PT;
  const numBoxX = tbX + tbW - numBoxW;
  page.drawRectangle({
    x: numBoxX,
    y: tbY,
    width: numBoxW,
    height: tbH,
    borderWidth: 0.3,
    borderColor: rgb(0.2, 0.25, 0.35),
    color: rgb(0.95, 0.96, 0.98),
  });

  plotText.draw(page, "SHEET NO.", {
    x: numBoxX + 2 * MM_TO_PT,
    y: tbY + tbH - 6 * MM_TO_PT,
    size: 4,
    font: regular,
    color: rgb(0.4, 0.45, 0.5),
  });

  plotText.draw(page, sheet.number, {
    x: numBoxX + 2 * MM_TO_PT,
    y: tbY + tbH - 14 * MM_TO_PT,
    size: 8.5,
    font: bold,
    color: rgb(0.06, 0.1, 0.2),
  });

  plotText.draw(page, `Sheet ${pageIndex} of ${totalSheets}`, {
    x: numBoxX + 2 * MM_TO_PT,
    y: tbY + tbH - 22 * MM_TO_PT,
    size: 5,
    font: regular,
    color: rgb(0.3, 0.35, 0.4),
  });

  plotText.draw(page, `REV: ${sheetRevisionLabel(sheet.id)}`, {
    x: numBoxX + 2 * MM_TO_PT,
    y: tbY + tbH - 30 * MM_TO_PT,
    size: 5.5,
    font: bold,
    color: rgb(0.1, 0.5, 0.2),
  });

  // Footer Tag
  plotText.draw(page, "OPENBIMSTUDIO CAD/BIM PLATFORM", {
    x: tbX + pad,
    y: tbY + 2 * MM_TO_PT,
    size: 3.5,
    font: regular,
    color: rgb(0.6, 0.65, 0.7),
  });
}

function drawCoverSheetAndIndex(
  doc: PDFDocument,
  sheets: SheetDef[],
  regular: PDFFont,
  bold: PDFFont,
  options: BatchPlotOptions,
  plotText: PlotTextRenderer
): void {
  // ISO A3 Landscape standard cover: 420mm x 297mm
  const pageW = 420 * MM_TO_PT;
  const pageH = 297 * MM_TO_PT;
  const page = doc.addPage([pageW, pageH]);

  // White background
  page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: rgb(1, 1, 1) });

  // Border
  const m = 8 * MM_TO_PT;
  page.drawRectangle({
    x: m,
    y: m,
    width: pageW - m * 2,
    height: pageH - m * 2,
    borderWidth: 1.0,
    borderColor: rgb(0.06, 0.1, 0.2),
  });

  // Header Title
  plotText.draw(page, (options.clientName || "").toUpperCase(), {
    x: m + 15 * MM_TO_PT,
    y: pageH - m - 20 * MM_TO_PT,
    size: 10,
    font: regular,
    color: rgb(0.4, 0.45, 0.5),
  });

  plotText.draw(page, (options.projectName || "DRAWING TRANSMITTAL").toUpperCase(), {
    x: m + 15 * MM_TO_PT,
    y: pageH - m - 32 * MM_TO_PT,
    size: 16,
    font: bold,
    color: rgb(0.06, 0.1, 0.2),
  });

  plotText.draw(page, `DRAWING REGISTER & SHEET INDEX${options.discipline ? `  |  PACKAGE: ${options.discipline}` : ""}`, {
    x: m + 15 * MM_TO_PT,
    y: pageH - m - 42 * MM_TO_PT,
    size: 8,
    font: bold,
    color: rgb(0.15, 0.35, 0.65),
  });

  // Index Table
  const tableX = m + 15 * MM_TO_PT;
  const tableY = pageH - m - 60 * MM_TO_PT;
  const rowH = 7 * MM_TO_PT;
  const colW = [30 * MM_TO_PT, 120 * MM_TO_PT, 40 * MM_TO_PT, 30 * MM_TO_PT, 40 * MM_TO_PT];

  // Table Header
  const headers = ["SHEET NO.", "SHEET TITLE", "SCALE", "REVISION", "ISSUE DATE"];
  let currX = tableX;
  for (let i = 0; i < headers.length; i++) {
    plotText.draw(page, headers[i], {
      x: currX,
      y: tableY,
      size: 6.5,
      font: bold,
      color: rgb(0.1, 0.15, 0.25),
    });
    currX += colW[i];
  }

  // Divider line
  page.drawLine({
    start: { x: tableX, y: tableY - 2 * MM_TO_PT },
    end: { x: tableX + colW.reduce((a, b) => a + b, 0), y: tableY - 2 * MM_TO_PT },
    thickness: 0.6,
    color: rgb(0.2, 0.25, 0.35),
  });

  // Rows
  const dateStr = new Date().toISOString().slice(0, 10);
  let curY = tableY - 8 * MM_TO_PT;

  for (const s of sheets) {
    currX = tableX;
    const cols = [s.number, s.name, "As Noted", sheetRevisionLabel(s.id), dateStr];

    for (let c = 0; c < cols.length; c++) {
      plotText.draw(page, cols[c], {
        x: currX,
        y: curY,
        size: 6,
        font: c === 0 ? bold : regular,
        color: rgb(0.1, 0.15, 0.2),
      });
      currX += colW[c];
    }

    // Row underline
    page.drawLine({
      start: { x: tableX, y: curY - 2 * MM_TO_PT },
      end: { x: tableX + colW.reduce((a, b) => a + b, 0), y: curY - 2 * MM_TO_PT },
      thickness: 0.2,
      color: rgb(0.85, 0.88, 0.92),
    });

    curY -= rowH;
  }
}

/**
 * Generates an Enterprise Batch Plot Vector PDF
 */
export async function generateBatchPlotPdf(options: BatchPlotOptions = {}): Promise<Uint8Array> {
  const { doc, regular, bold } = await createPdfDocument();
  const plotText = createPlotTextRenderer(await loadPlotFont());

  // Resolve target sheets
  let sheets: SheetDef[] = [];
  if (options.sheetIds !== undefined) {
    // An explicit selection is honoured exactly — including an empty one
    // (CAD-layouts-only plots). Only an omitted sheetIds means "all".
    for (const id of options.sheetIds) {
      const s = getSheet(id);
      if (s) sheets.push(s);
    }
  } else {
    sheets = listSheets();
  }
  // A20: CAD layouts of the current drawing publish as vector pages.
  const cadLayouts = options.cadLayouts ?? [];
  if (options.cadLayoutsOnly) sheets = [];
  if (sheets.length === 0 && cadLayouts.length === 0) {
    // An empty plot must fail honestly, not download a blank/cover-only
    // PDF that the panel then reports as "generation complete".
    throw new Error(
      "Nothing to plot: no sheets selected (or none exist in this project) and no CAD layouts selected.",
    );
  }
  // The cover index lists the BIM sheets and the CAD layouts together;
  // a CAD layout is a synthetic entry (the cover only reads number +
  // name). Its size is the layout's paper when it is a BIM sheet size,
  // else A3 — the cover never displays it.
  const cadCoverEntries: SheetDef[] = cadLayouts.map((input) => {
    const label = cadLayoutPaperLabel(input.layout, input.setups);
    const paper = label.split(" ")[0];
    const size = normalizePaperId(paper, "A3");
    return {
      id: `cad:${input.layout.name}`,
      number: input.layout.name,
      name: `${input.layout.name} · CAD layout (${label})`,
      size,
      orientation: label.endsWith("landscape") ? "landscape" : "portrait",
      viewports: [],
      createdAt: 0,
      updatedAt: 0,
    };
  });
  const coverSheets = [...sheets, ...cadCoverEntries];

  // Cover sheet & Table of contents
  if (options.includeCoverSheet !== false && coverSheets.length > 0) {
    drawCoverSheetAndIndex(doc, coverSheets, regular, bold, options, plotText);
  }

  const totalSheets = sheets.length + cadLayouts.length;

  // Render each sheet
  let pageIndex = 1;
  for (const sheet of sheets) {
    const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
    const pageW = sizeMm.w * MM_TO_PT;
    const pageH = sizeMm.h * MM_TO_PT;
    const page = doc.addPage([pageW, pageH]);

    // White page background
    page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: rgb(1, 1, 1) });

    // Outer sheet border
    const margin = 6;
    page.drawRectangle({
      x: margin * MM_TO_PT,
      y: margin * MM_TO_PT,
      width: (sizeMm.w - margin * 2) * MM_TO_PT,
      height: (sizeMm.h - margin * 2) * MM_TO_PT,
      borderWidth: 0.5,
      borderColor: rgb(0.06, 0.09, 0.16),
    });

    // Viewports
    for (const vp of sheet.viewports) {
      await drawViewportOnPage(page, sheet, vp, pageH, regular, bold, plotText);
    }

    // Sheet-level notes (general notes outside viewports): the single-sheet
    // PDF and the sheet SVG draw them; the issued batch set must too.
    drawSheetAnnotations(page, sheet, regular, plotText);

    // Same truthful north arrow as the single-sheet PDF.
    drawNorthArrow(page, sheet, sizeMm, bold, plotText);

    // Titleblock with revisions and page count
    drawEnterpriseTitleblock(
      page,
      sheet,
      pageIndex,
      totalSheets,
      pageW,
      pageH,
      regular,
      bold,
      options,
      plotText
    );

    // Diagonal watermark stamp if specified
    if (options.watermarkText) {
      drawWatermark(
        page,
        options.watermarkText,
        pageW,
        pageH,
        bold,
        plotText,
        options.watermarkColor || "red",
        options.watermarkOpacity ?? 0.12
      );
    }

    pageIndex++;
  }

  // A20: one vector page per CAD layout, at the layout's own paper size.
  // No enterprise titleblock and no plotter border: the layout's own
  // paper-space entities ARE its titleblock and frame — drawing the
  // plotter's would collide with them. The watermark still applies: it
  // is a transmittal stamp, not sheet content.
  for (const input of cadLayouts) {
    const geom = collectCadLayoutGeometry(input);
    const page = doc.addPage([geom.pageW, geom.pageH]);
    page.drawRectangle({ x: 0, y: 0, width: geom.pageW, height: geom.pageH, color: rgb(1, 1, 1) });
    drawCadLayoutOnPage(page, geom, regular, bold, plotText);
    if (options.watermarkText) {
      drawWatermark(
        page,
        options.watermarkText,
        geom.pageW,
        geom.pageH,
        bold,
        plotText,
        options.watermarkColor || "red",
        options.watermarkOpacity ?? 0.12
      );
    }
    pageIndex++;
  }

  return await doc.save();
}

/**
 * Triggers batch PDF download in the browser
 */
export async function downloadBatchPlotPdf(options: BatchPlotOptions = {}): Promise<void> {
  const bytes = await generateBatchPlotPdf(options);
  if (!bytes || bytes.length === 0) return;

  const filename = options.outputFilename || `BIM_Drawing_Set_${new Date().toISOString().slice(0, 10)}.pdf`;
  const blob = new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}
