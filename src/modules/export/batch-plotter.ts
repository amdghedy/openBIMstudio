/**
 * Enterprise Multi-Sheet Vector PDF Batch Plotter & Titleblock Revision Stamping
 *
 * Compiles drawing sets into professional multi-page vector PDF transmittals:
 * 1. Automatic Cover Sheet & Drawing Register / Sheet Index
 * 2. Enterprise Watermark & Status Stamping (e.g. "FOR CONSTRUCTION", "ISSUED FOR REVIEW", "TENDER")
 * 3. Dynamic Titleblock Metadata (Project info, Sheet X of Y, Revisions table, Approvals)
 * 4. PDF bookmarks (one outline entry per sheet) in combined output,
 *    or separate PDF per sheet in one ZIP; print-setup colour
 *    conversion, fit/zoom and file-name tokens (Batch 8 Wave 1)
 */

import { PDFDocument, PDFPage, PDFFont, rgb, degrees } from "pdf-lib";
import type {
  PrintSettingsDef, SheetDef, SheetViewport,
} from "../projects/types";
import {
  defaultSheetList, getSheet, getSheetSizeMm, getTitleblock,
  getViewportType, listSheets,
} from "../sheets/sheets";
import { buildSheetListRows } from "../sheets/sheet-list";
import { resolveViewportStyle } from "../sheets/viewport-types";
import {
  SCALE_BAR_HEIGHT_MM, SCALE_BAR_LABEL_GAP_MM, scaleBarLayout, titleblockRows,
  viewTitleText,
} from "../sheets/sheet-furniture";
import {
  SHEET_BAR_INSET_MM, SHEET_BORDER_MARGIN_MM, emptyViewportText,
  missingViewportText, sheetCaptionLayout, sheetRenderLayout,
} from "../sheets/sheet-render-core";
import { computeViewportTransform } from "../views/sheet-layout";
import { getProjectInfoContext } from "../projects/project-info-context";
import { normalizePaperId } from "../../core/paper-sizes";
import { getView } from "../views/store";
import { generateSceneForView } from "../views/generators/index";
import { getSheetRevisions } from "../revisions/model";
import { buildAnnotationLayer } from "../views/annotation-layer";
import { withAnnotationLayer } from "../views/scene-annotation-merge";
import { emptyScene, type Scene2D } from "../views/scene";
import { createPdfDocument, drawScene2DToPdf, embedSceneImages, MM_TO_PT } from "./pdf";
import { createPlotTextRenderer, loadPlotFont, type PlotTextRenderer } from "./print-text";
import {
  collectCadLayoutGeometry,
  drawCadLayoutOnPage,
  cadLayoutPaperLabel,
  type CadLayoutPlotInput,
} from "./cad-layout-plot";
import {
  drawMissingViewport, drawNorthArrow, drawPlaceholderWatermark,
  drawRevisionTable, drawSheetAnnotations, drawTitleblockLogo,
  sheetFileNameContext,
} from "./sheet-pdf";
import {
  expandFileNamePattern, normalizePrintSettings, pdfFileName,
  uniqueFileNames,
} from "../sheets/print-setup";
import {
  addPdfBookmarks, applyPrintSettingsToPdf, downloadPdfBytes, downloadPdfZip,
  type PdfBookmark,
} from "./pdf-output";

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
  /**
   * Print setup (Batch 8 Wave 1): output mode (combined bookmarked
   * PDF vs separate PDF per sheet in one ZIP), colour conversion,
   * fit-to-paper / zoom and the file-name token pattern. Absent =
   * historic behaviour (combined, colour, true size).
   */
  printSettings?: PrintSettingsDef;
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
  const scene = await generateSceneForView(v);
  const ann = buildAnnotationLayer(v.id, v.scale, undefined, { fallbackTemplateId: v.templateId ?? null });
  return withAnnotationLayer(scene, ann.entities, ann.detailEntities);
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
  italicFonts?: { italic: PDFFont; boldItalic: PDFFont } | null
): Promise<number | undefined> {
  const view = getView(vp.viewId);
  if (!view) {
    drawMissingViewport(page, vp, pageH, regular, plotText, missingViewportText(vp.viewId));
    return undefined;
  }

  const style = resolveViewportStyle(vp, getViewportType(vp.viewportTypeId));
  // The SAME transform the live panel, SVG composer and sheet PDF use
  // (Batch 6 Wave 4): content-fit viewports draw at their fitted scale
  // with annotations built at that scale. The batch plotter used to
  // draw every viewport at its declared scale centred on the scene, so
  // the issued set could crop/scale differently from the sheet the
  // user approved on screen.
  const base = await generateSceneForView(view);
  const tf = computeViewportTransform(vp, sheet, view, base);
  const scaleDenom = tf.scaleDenom;
  const ann = buildAnnotationLayer(view.id, scaleDenom, undefined, { fallbackTemplateId: view.templateId ?? null });
  const scene: Scene2D = withAnnotationLayer(base, ann.entities, ann.detailEntities);
  const empty = (() => {
    const l = scene.layers;
    return l.cut.length + l.project.length + l.overhead.length + l.below.length +
      l.grid.length + (l.detail?.length ?? 0) + l.annotation.length +
      l.symbols.length === 0;
  })();
  const worldToPt = (tf.widthMm * MM_TO_PT) / Math.max(tf.viewBox.w, 1e-9);
  const sceneCx = tf.viewBox.x + tf.viewBox.w / 2;
  const sceneCz = -(tf.viewBox.y + tf.viewBox.h / 2);
  const vpCxMm = vp.x + vp.width / 2;
  const vpCyTopDown = vp.y + vp.height / 2;
  const sizeMmH = getSheetSizeMm(sheet.size, sheet.orientation).h;
  const vpCyBottomUpPt = (sizeMmH - vpCyTopDown) * MM_TO_PT;
  const originX = vpCxMm * MM_TO_PT - sceneCx * worldToPt;
  const originY = vpCyBottomUpPt - (-sceneCz) * worldToPt;

  // Same viewport clip as the single-sheet export: a batch plot is the copy
  // that gets issued, so nothing may print outside the frame.
  if (empty) {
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

  // Caption + graphic scale bar below the viewport, horizontal however
  // the content is rotated, clamped to the shared drawing bottom so
  // they cannot print over the titleblock area.
  const renderLayout = sheetRenderLayout(sheet, getTitleblock(sheet.titleblockId));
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
  if (layout && vp.width >= layout.barLengthMm + SHEET_BAR_INSET_MM
      && caption.barBaselineY < renderLayout.drawingBottom) {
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
      plotText.draw(page, l.text, {
        x: barX + l.offsetMm * MM_TO_PT - (l.offsetMm > 0 ? wPx / 2 : 0),
        y: barBottomY + segH + SCALE_BAR_LABEL_GAP_MM * MM_TO_PT,
        size,
        font: regular,
        color: rgb(0.06, 0.09, 0.16),
      });
    }
  }
  return scaleDenom;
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

async function drawEnterpriseTitleblock(
  page: PDFPage,
  doc: PDFDocument,
  sheet: SheetDef,
  pageIndex: number,
  totalSheets: number,
  pageW: number,
  pageH: number,
  regular: PDFFont,
  bold: PDFFont,
  options: BatchPlotOptions,
  plotText: PlotTextRenderer,
  drawnScales: Array<number | undefined> = []
): Promise<void> {
  // The enterprise block keeps its own transmittal geometry (distinct
  // from the sheet's titleblock type — disclosed in feature maturity),
  // but its VALUES are the sheet's bound titleblock rows, so Project
  // Info / sheet parameters / drawn scale cannot disagree with the
  // single-sheet PDF.
  const tbW = 200 * MM_TO_PT;
  const tbH = 46 * MM_TO_PT;
  const margin = SHEET_BORDER_MARGIN_MM * MM_TO_PT;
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
  const project = getProjectInfoContext();
  const projName = options.projectName || project.name || "";
  const clientName = options.clientName || project.client || "";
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
  const statusText = sheet.placeholder
    ? "PLACEHOLDER"
    : sheet.parameters?.status || options.watermarkText || "—";
  plotText.draw(page, `Status: ${statusText}`, {
    x: tbX + pad,
    y: tbY + tbH - 25 * MM_TO_PT,
    size: 5,
    font: bold,
    color: rgb(0.2, 0.3, 0.4),
  });

  const tbDef = getTitleblock(sheet.titleblockId);
  const rows = titleblockRows(
    tbDef, sheet, new Date().toISOString().slice(0, 10),
    sheet.viewports.map((v) => v.scale), drawnScales,
    {
      project: {
        ...project,
        name: projName || project.name,
        client: clientName || project.client,
      },
      revisionLabel: sheetRevisionLabel(sheet.id) === "—"
        ? undefined : sheetRevisionLabel(sheet.id),
    },
  );
  // Batch-panel overrides fill only where the bound row is blank, the
  // same fallback rule the titleblock itself uses.
  const overrideFor = (label: string): string => {
    const key = label.trim().toLowerCase();
    if (key === "drawn" || key === "drawn by") return options.drawnBy || "";
    if (key === "checked" || key === "checked by") return options.checkedBy || "";
    if (key === "approved" || key === "approved by") return options.approvedBy || "";
    return "";
  };
  const shown = rows.slice(0, 8);
  shown.forEach((row, i) => {
    const col = Math.floor(i / 4);
    const line = i % 4;
    const value = row.value && row.value !== "—" ? row.value : overrideFor(row.label) || row.value;
    plotText.draw(page, `${row.label}: ${value}`, {
      x: tbX + pad + col * 74 * MM_TO_PT,
      y: tbY + tbH - (31 + line * 3.4) * MM_TO_PT,
      size: 4.2,
      font: regular,
      color: rgb(0.3, 0.35, 0.4),
    });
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

  // Titleblock logo from the sheet's assigned type, when it has one.
  const tb = getTitleblock(sheet.titleblockId);
  if (tb?.logoDataUrl || tb?.logoName) {
    const sheetHMm = pageH / MM_TO_PT;
    await drawTitleblockLogo(
      page, doc, tb,
      { x: tbX / MM_TO_PT + 104, y: sheetHMm - SHEET_BORDER_MARGIN_MM - 44, width: 42, height: 13 },
      sheetHMm, regular, plotText,
    );
  }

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

  // Rows from the Default Sheet List definition (Wave 3): the cover
  // index honours its filter/sort instead of a second fixed register.
  const dateStr = new Date().toISOString().slice(0, 10);
  let curY = tableY - 8 * MM_TO_PT;
  const listRows = buildSheetListRows(sheets, defaultSheetList());
  const sheetById = new Map(sheets.map((s) => [s.id, s]));

  for (const row of listRows) {
    const s = sheetById.get(row.sheetId);
    currX = tableX;
    const cols = [
      row.values.number,
      row.placeholder ? `${row.values.name} (Placeholder)` : row.values.name,
      row.values.scale || "As Noted",
      row.values.revision,
      s?.parameters?.date
        || (row.values.revisionDate !== "-" ? row.values.revisionDate : dateStr),
    ];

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

type BatchFonts = Awaited<ReturnType<typeof createPdfDocument>>;

interface ResolvedBatch {
  sheets: SheetDef[];
  cadLayouts: CadLayoutPlotInput[];
  coverSheets: SheetDef[];
}

function resolveBatch(options: BatchPlotOptions): ResolvedBatch {
  let sheets: SheetDef[] = [];
  if (options.sheetIds !== undefined) {
    // An explicit selection is honoured exactly — including an empty one
    // (CAD-layouts-only plots). Only an omitted sheetIds means "all".
    for (const id of options.sheetIds) {
      const s = getSheet(id);
      if (s) sheets.push(s);
    }
  } else {
    // "Plot everything" excludes placeholders, exactly like Publish
    // PDF All: a placeholder reserves a number, it is not issued.
    // Explicitly selected placeholders (sheetIds) still plot, marked
    // with the shared PLACEHOLDER watermark and named on the cover.
    sheets = listSheets().filter((sh) => !sh.placeholder);
  }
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
  return { sheets, cadLayouts, coverSheets: [...sheets, ...cadCoverEntries] };
}

async function drawBatchSheetPage(
  fonts: BatchFonts, plotText: PlotTextRenderer, options: BatchPlotOptions,
  sheet: SheetDef, pageIndex: number, totalSheets: number,
): Promise<{ w: number; h: number }> {
  const { doc, regular, bold, italic, boldItalic } = fonts;
  const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
  const pageW = sizeMm.w * MM_TO_PT;
  const pageH = sizeMm.h * MM_TO_PT;
  const page = doc.addPage([pageW, pageH]);
  page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: rgb(1, 1, 1) });
  // Outer sheet border — the shared render-core border.
  const renderLayout = sheetRenderLayout(sheet, getTitleblock(sheet.titleblockId));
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
    drawnScales.push(await drawViewportOnPage(doc, page, sheet, vp, pageH, regular, bold, plotText, { italic, boldItalic }));
  }
  // Sheet-level notes: the single-sheet PDF and SVG draw them; the
  // issued batch set must too.
  drawSheetAnnotations(page, sheet, regular, plotText, bold);
  drawNorthArrow(page, sheet, sizeMm, bold, plotText);
  await drawEnterpriseTitleblock(
    page, doc, sheet, pageIndex, totalSheets, pageW, pageH,
    regular, bold, options, plotText, drawnScales,
  );
  // Explicitly selected placeholder: same watermark as every surface.
  drawPlaceholderWatermark(page, renderLayout, bold, plotText);
  // Revision table above the enterprise block, shared rows/layout.
  drawRevisionTable(page, sheet, regular, bold, plotText, {
    titleblockRect: {
      x: sizeMm.w - SHEET_BORDER_MARGIN_MM - 200,
      y: sizeMm.h - SHEET_BORDER_MARGIN_MM - 46,
      width: 200, height: 46,
    },
  });
  if (options.watermarkText) {
    drawWatermark(
      page, options.watermarkText, pageW, pageH, bold, plotText,
      options.watermarkColor || "red", options.watermarkOpacity ?? 0.12,
    );
  }
  return sizeMm;
}

function drawBatchCadPage(
  fonts: BatchFonts, plotText: PlotTextRenderer, options: BatchPlotOptions,
  input: CadLayoutPlotInput,
): { w: number; h: number } {
  // One vector page per CAD layout at its own paper size. No
  // enterprise titleblock/border: the layout's paper-space entities
  // ARE its titleblock. The watermark still applies.
  const { doc, regular, bold } = fonts;
  const geom = collectCadLayoutGeometry(input);
  const page = doc.addPage([geom.pageW, geom.pageH]);
  page.drawRectangle({ x: 0, y: 0, width: geom.pageW, height: geom.pageH, color: rgb(1, 1, 1) });
  drawCadLayoutOnPage(page, geom, regular, bold, plotText);
  if (options.watermarkText) {
    drawWatermark(
      page, options.watermarkText, geom.pageW, geom.pageH, bold, plotText,
      options.watermarkColor || "red", options.watermarkOpacity ?? 0.12,
    );
  }
  return { w: geom.pageW / MM_TO_PT, h: geom.pageH / MM_TO_PT };
}

const COVER_MM = { w: 420, h: 297 };

/**
 * Generates the combined Enterprise Batch Plot Vector PDF: cover
 * (optional), one page per sheet/CAD layout, a bookmark per page,
 * print setup applied.
 */
export async function generateBatchPlotPdf(options: BatchPlotOptions = {}): Promise<Uint8Array> {
  const fonts = await createPdfDocument();
  const plotText = createPlotTextRenderer(await loadPlotFont());
  const { sheets, cadLayouts, coverSheets } = resolveBatch(options);
  const sizes: Array<{ w: number; h: number }> = [];
  const bookmarks: PdfBookmark[] = [];

  if (options.includeCoverSheet !== false && coverSheets.length > 0) {
    drawCoverSheetAndIndex(fonts.doc, coverSheets, fonts.regular, fonts.bold, options, plotText);
    sizes.push(COVER_MM);
    bookmarks.push({ pageIndex: 0, title: "Cover - Drawing Register" });
  }
  const totalSheets = sheets.length + cadLayouts.length;
  let pageIndex = 1;
  for (const sheet of sheets) {
    bookmarks.push({
      pageIndex: sizes.length, title: `${sheet.number} - ${sheet.name}`,
    });
    sizes.push(await drawBatchSheetPage(
      fonts, plotText, options, sheet, pageIndex, totalSheets,
    ));
    pageIndex++;
  }
  for (const input of cadLayouts) {
    bookmarks.push({
      pageIndex: sizes.length, title: `${input.layout.name} - CAD layout`,
    });
    sizes.push(drawBatchCadPage(fonts, plotText, options, input));
    pageIndex++;
  }
  addPdfBookmarks(fonts.doc, bookmarks);
  if (options.printSettings) {
    applyPrintSettingsToPdf(
      fonts.doc, normalizePrintSettings(options.printSettings), sizes,
    );
  }
  return await fonts.doc.save();
}

/**
 * Separate PDF per sheet (Batch 8 Wave 1): the cover (when included)
 * as its own file, then one file per sheet/CAD layout, names from
 * the print-setup token pattern, de-duplicated. "Sheet X of Y" in
 * each titleblock still counts the whole set.
 */
export async function generateBatchPlotSeparate(
  options: BatchPlotOptions = {},
): Promise<Array<{ name: string; data: Uint8Array }>> {
  const settings = normalizePrintSettings(options.printSettings);
  const { sheets, cadLayouts, coverSheets } = resolveBatch(options);
  const totalSheets = sheets.length + cadLayouts.length;
  const project = getProjectInfoContext();
  const baseCtx = {
    project: options.projectName || project.name || "",
    projectNumber: options.projectNumber || project.projectNumber || "",
    date: new Date().toISOString().slice(0, 10),
  };
  const jobs: Array<{
    name: string;
    render: (fonts: BatchFonts, plotText: PlotTextRenderer) =>
      Promise<{ w: number; h: number }>;
  }> = [];
  if (options.includeCoverSheet !== false && coverSheets.length > 0) {
    jobs.push({
      name: pdfFileName(settings.fileNamePattern, {
        ...baseCtx, sheetNumber: "Cover", sheetName: "Drawing Register",
        revision: "",
      }),
      render: async (fonts, plotText) => {
        drawCoverSheetAndIndex(fonts.doc, coverSheets, fonts.regular, fonts.bold, options, plotText);
        return COVER_MM;
      },
    });
  }
  sheets.forEach((sheet, i) => {
    jobs.push({
      name: pdfFileName(settings.fileNamePattern, {
        ...sheetFileNameContext(sheet, i + 1),
        project: baseCtx.project || sheetFileNameContext(sheet).project,
        projectNumber: baseCtx.projectNumber,
      }),
      render: (fonts, plotText) => drawBatchSheetPage(
        fonts, plotText, options, sheet, i + 1, totalSheets,
      ),
    });
  });
  cadLayouts.forEach((input, i) => {
    jobs.push({
      name: pdfFileName(settings.fileNamePattern, {
        ...baseCtx, sheetNumber: input.layout.name,
        sheetName: "CAD layout", revision: "",
        index: sheets.length + i + 1,
      }),
      render: async (fonts, plotText) =>
        drawBatchCadPage(fonts, plotText, options, input),
    });
  });
  const names = uniqueFileNames(jobs.map((j) => j.name));
  const files: Array<{ name: string; data: Uint8Array }> = [];
  for (let i = 0; i < jobs.length; i++) {
    const fonts = await createPdfDocument();
    const plotText = createPlotTextRenderer(await loadPlotFont());
    const sizeMm = await jobs[i].render(fonts, plotText);
    applyPrintSettingsToPdf(fonts.doc, settings, [sizeMm]);
    files.push({ name: names[i], data: await fonts.doc.save() });
  }
  return files;
}

/**
 * Download the batch plot: combined bookmarked PDF, or separate
 * PDFs in one ZIP when the print setup says so. Returns what was
 * delivered so the panel reports it truthfully.
 */
export async function downloadBatchPlotPdf(
  options: BatchPlotOptions = {},
): Promise<{ mode: "combined" | "separate"; files: string[] }> {
  const settings = options.printSettings
    ? normalizePrintSettings(options.printSettings) : null;
  if (settings?.outputMode === "separate") {
    const files = await generateBatchPlotSeparate(options);
    const zipName = `${expandFileNamePattern(settings.fileNamePattern, {
      sheetNumber: "Drawing Set",
      sheetName: `${files.length} files`,
      project: options.projectName || getProjectInfoContext().name || "",
      date: new Date().toISOString().slice(0, 10),
    })}.zip`;
    downloadPdfZip(files, zipName);
    return { mode: "separate", files: files.map((f) => f.name) };
  }
  const bytes = await generateBatchPlotPdf(options);
  if (!bytes || bytes.length === 0) {
    throw new Error("Batch plot produced no PDF.");
  }
  const filename = options.outputFilename
    || (settings
      ? pdfFileName(settings.fileNamePattern, {
          sheetNumber: "Drawing Set",
          sheetName: new Date().toISOString().slice(0, 10),
          project: options.projectName || getProjectInfoContext().name || "",
          date: new Date().toISOString().slice(0, 10),
        })
      : `BIM_Drawing_Set_${new Date().toISOString().slice(0, 10)}.pdf`);
  downloadPdfBytes(bytes, filename);
  return { mode: "combined", files: [filename] };
}
