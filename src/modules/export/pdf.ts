/**
 * PDF export - converts a Scene2D to a pdf-lib PDF page.
 *
 * pdf-lib does not have canvas-style stateful setters (setStrokeColor etc).
 * Stroke / fill / dash are passed as options on every drawing call.
 */

import { PDFDocument, PDFImage, PDFPage, PDFFont, StandardFonts, rgb, degrees, pushGraphicsState, popGraphicsState, rectangle, clip, endPath, concatTransformationMatrix } from "pdf-lib";
import type { PlotTextRenderer } from "./print-text";
import type { Scene2D, SceneEntity, StrokeStyle } from "../views/scene";
import { generateFillPatternGeometry } from "../fill-patterns/types";
import { fillPatternsStore } from "../fill-patterns/store";
import { clipLinesToPolygon } from "../filled-regions/polygon";

const PT_PER_INCH = 72;
const MM_PER_INCH = 25.4;
export const MM_TO_PT = PT_PER_INCH / MM_PER_INCH;   // ~= 2.8346

interface PdfPageContext {
  page: PDFPage;
  /** Pre-embedded raster images by href (Batch 7 Wave 4). */
  images?: Map<string, PDFImage>;
  font: PDFFont;
  boldFont: PDFFont;
  italicFont: PDFFont;
  boldItalicFont: PDFFont;
  worldToPt: number;
  originX: number;
  originY: number;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return { r: 0, g: 0, b: 0 };
  const n = parseInt(m[1], 16);
  return {
    r: ((n >> 16) & 255) / 255,
    g: ((n >> 8) & 255) / 255,
    b: (n & 255) / 255,
  };
}

interface StrokeOpts {
  color: ReturnType<typeof rgb>;
  thickness: number;
  dashArray?: number[];
  /** Stroke opacity 0–1; absent = opaque (pdf-lib default). */
  opacity?: number;
}

/**
 * Hatch pattern ink width. Pattern lines are not pen weights — no
 * weight table governs them — so they keep one explicit width.
 */
export const HATCH_LINE_PT = 0.18;

/**
 * Printed stroke thickness for an authored width. Batch 4 Wave 2
 * removed the old 0.18 pt floor: it silently overrode pen weights
 * 1–2 (0.10/0.13 pt) and every finer band ink, so the PDF never
 * printed the weight the view promised. The authored width prints
 * as authored; only a missing/invalid width falls back.
 */
export function pdfStrokeThickness(widthPt: number): number {
  const raw = Number(widthPt);
  return Number.isFinite(raw) && raw > 0 ? raw : 0.25;
}

function strokeOptions(stroke: StrokeStyle): StrokeOpts {
  const c = hexToRgb(stroke.color);
  const thickness = pdfStrokeThickness(stroke.widthPt);
  const opts: StrokeOpts = {
    color: rgb(c.r, c.g, c.b),
    thickness,
  };
  if (stroke.dash && stroke.dash.length) {
    opts.dashArray = stroke.dash.map((d) => d * MM_TO_PT);
  }
  if (stroke.opacity !== undefined && Number.isFinite(stroke.opacity)) {
    opts.opacity = Math.min(1, Math.max(0, stroke.opacity));
  }
  return opts;
}

function worldToPdf(ctx: PdfPageContext, worldX: number, worldY: number): [number, number] {
  return [
    ctx.originX + worldX * ctx.worldToPt,
    ctx.originY + worldY * ctx.worldToPt,
  ];
}

/**
 * Build an SVG path `d` from PDF y-up page points for `drawSvgPath`.
 *
 * pdf-lib's drawSvgPath assumes SVG coordinates (y-down) and applies
 * scale(1, -1), so a `d` point (px, py) renders at (px, -py). Our points
 * are PDF y-up page coordinates, so the y in `d` must be negated to land
 * on-page. (Without this, every SVG-path fill rendered at y = -py, below
 * the page and invisible, while drawLine outlines at the same coordinates
 * were correct. See tests/pdf-svg-fill.test.ts.)
 */
function svgPathFromPdfPoints(pts: Array<[number, number]>, closed: boolean): string {
  return (
    pts
      .map((p, i) => (i === 0 ? "M " : "L ") + p[0].toFixed(3) + " " + (-p[1]).toFixed(3))
      .join(" ") + (closed ? " Z" : "")
  );
}

export function drawScene2DToPdf(
  page: PDFPage,
  font: PDFFont,
  boldFont: PDFFont | null,
  scene: Scene2D,
  worldToPt: number,
  originX: number,
  originY: number,
  /** Viewport rectangle in PDF points; the scene is clipped to it, exactly as the
   *  SVG composer clips each viewport. Without it a plan annotation whose geometry
   *  leaves the viewport (an orphaned dimension especially) prints across the sheet. */
  clipRect?: { x: number; y: number; w: number; h: number },
  /** Draws text in any script; without it a non-Latin string cannot be plotted. */
  plotText?: PlotTextRenderer,
  /** Italic faces for text types (Batch 5 Wave 2); absent = regular. */
  italicFonts?: { italic: PDFFont; boldItalic: PDFFont } | null,
  /**
   * Viewport content rotation (Batch 6 Wave 2): clockwise degrees on the
   * sheet about the given centre (PDF points, y-up). The clip rect is
   * applied BEFORE the rotation matrix, so content rotates inside the
   * unrotated viewport frame exactly as the SVG drawers clip then rotate.
   */
  rotation?: { degClockwise: number; centerXPt: number; centerYPt: number } | null,
  /** Raster images pre-embedded with embedSceneImages (schedule
   *  image columns); an image with no embed prints its alt text. */
  images?: Map<string, PDFImage>,
): void {
  const ctx: PdfPageContext = {
    page,
    images,
    font,
    boldFont: boldFont ?? font,
    italicFont: italicFonts?.italic ?? font,
    boldItalicFont: italicFonts?.boldItalic ?? boldFont ?? font,
    worldToPt,
    originX,
    originY,
  };

  const rotateDeg = rotation && Number.isFinite(rotation.degClockwise)
    ? rotation.degClockwise : 0;
  if (clipRect || rotateDeg) {
    page.pushOperators(pushGraphicsState());
    if (clipRect) {
      page.pushOperators(
        rectangle(clipRect.x, clipRect.y, clipRect.w, clipRect.h),
        clip(),
        endPath(),
      );
    }
    if (rotateDeg) {
      // Clockwise on the sheet is counter-clockwise-negative in PDF's
      // y-up space: [cos -sin; sin cos] with the centre held fixed.
      const rad = (rotateDeg * Math.PI) / 180;
      const a = Math.cos(rad);
      const b = -Math.sin(rad);
      const c = Math.sin(rad);
      const d = Math.cos(rad);
      const cx = rotation!.centerXPt;
      const cy = rotation!.centerYPt;
      page.pushOperators(concatTransformationMatrix(
        a, b, c, d,
        cx - (a * cx + c * cy),
        cy - (b * cx + d * cy),
      ));
    }
  }

  const layers: Array<{ name: string; entities: SceneEntity[] }> = [
    { name: "below",      entities: scene.layers.below },
    { name: "grid",       entities: scene.layers.grid },
    { name: "project",    entities: scene.layers.project },
    { name: "overhead",   entities: scene.layers.overhead },
    { name: "cut",        entities: scene.layers.cut },
    { name: "symbols",    entities: scene.layers.symbols },
    { name: "detail",     entities: scene.layers.detail ?? [] },
    { name: "annotation", entities: scene.layers.annotation },
  ];

  for (const layer of layers) {
    for (const e of layer.entities) {
      drawEntity(ctx, e, plotText);
    }
  }

  if (clipRect || rotateDeg) page.pushOperators(popGraphicsState());
}

function drawEntity(ctx: PdfPageContext, e: SceneEntity, plotText?: PlotTextRenderer): void {
  switch (e.kind) {
    case "line": {
      const [x1, y1] = worldToPdf(ctx, e.x1, -e.z1);
      const [x2, y2] = worldToPdf(ctx, e.x2, -e.z2);
      const s = strokeOptions(e.stroke);
      ctx.page.drawLine({
        start: { x: x1, y: y1 },
        end: { x: x2, y: y2 },
        thickness: s.thickness,
        color: s.color,
        dashArray: s.dashArray,
        opacity: s.opacity,
      });
      break;
    }
    case "polyline": {
      const pts = e.points.map(([x, z]) => worldToPdf(ctx, x, -z));
      if (pts.length < 2) return;
      const s = strokeOptions(e.stroke);

      // Fill first (if any) - draw as a filled SVG path
      if (e.fill && pts.length >= 3) {
        const c = hexToRgb(e.fill.color);
        const d = svgPathFromPdfPoints(pts, e.closed);
        ctx.page.drawSvgPath(d, {
          x: 0,
          y: 0,
          color: rgb(c.r, c.g, c.b),
          opacity: e.fill.opacity ?? 1,
        });
      }

      // Outline strokes
      for (let i = 0; i < pts.length - 1; i++) {
        ctx.page.drawLine({
          start: { x: pts[i][0], y: pts[i][1] },
          end: { x: pts[i + 1][0], y: pts[i + 1][1] },
          thickness: s.thickness,
          color: s.color,
          dashArray: s.dashArray,
          opacity: s.opacity,
        });
      }
      if (e.closed && pts.length >= 3) {
        ctx.page.drawLine({
          start: { x: pts[pts.length - 1][0], y: pts[pts.length - 1][1] },
          end: { x: pts[0][0], y: pts[0][1] },
          thickness: s.thickness,
          color: s.color,
          dashArray: s.dashArray,
          opacity: s.opacity,
        });
      }
      break;
    }
    case "hatch": {
      // Wall poché / pattern fill (cut + surface fills). Background
      // layer first, then foreground (Wave 3): solid layers fill the
      // polygon, pattern layers draw registry lines/dots clipped to
      // it — paper-true spacing via the entity scale (view scale),
      // matching the SVG renderer. "none" is background-only.
      const poly = e.polygon;
      if (!poly || poly.length < 3) break;
      const drawLayer = (pattern: string | null | undefined, color: string) => {
        if (pattern === "none") return;
        const c = hexToRgb(color);
        if (!pattern || pattern === "poche") {
          const d = svgPathFromPdfPoints(
            poly.map(([x, z]) => worldToPdf(ctx, x, -z)),
            true,
          );
          ctx.page.drawSvgPath(d, { x: 0, y: 0, color: rgb(c.r, c.g, c.b), opacity: e.opacity ?? 1 });
          return;
        }
        const geo = generateFillPatternGeometry(
          pattern, poly, e.scale, fillPatternsStore.list(),
        );
        const clipped = clipLinesToPolygon(
          geo.lines.map((l) => ({ x1: l.x0, y1: l.y0, x2: l.x1, y2: l.y1 })),
          poly.map(([x, z]) => ({ x, y: z })),
        );
        for (const l of clipped) {
          const [x1, y1] = worldToPdf(ctx, l.x1, -l.y1);
          const [x2, y2] = worldToPdf(ctx, l.x2, -l.y2);
          ctx.page.drawLine({
            start: { x: x1, y: y1 },
            end: { x: x2, y: y2 },
            thickness: HATCH_LINE_PT,
            color: rgb(c.r, c.g, c.b),
            opacity: e.opacity,
          });
        }
        for (const dot of geo.dots) {
          const [cx, cy] = worldToPdf(ctx, dot.x, -dot.y);
          ctx.page.drawEllipse({
            x: cx, y: cy,
            xScale: Math.max(0.4, dot.radius * ctx.worldToPt),
            yScale: Math.max(0.4, dot.radius * ctx.worldToPt),
            color: rgb(c.r, c.g, c.b),
            opacity: e.opacity,
          });
        }
      };
      if (e.backgroundPattern || e.backgroundColor) {
        drawLayer(e.backgroundPattern ?? null, e.backgroundColor ?? e.color);
      }
      drawLayer(e.pattern, e.color);
      break;
    }
    case "arc": {
      const s = strokeOptions(e.stroke);
      const steps = Math.max(8, Math.floor(Math.abs(e.a1 - e.a0) / 0.15));
      const pts: Array<[number, number]> = [];
      for (let i = 0; i <= steps; i++) {
        const a = e.a0 + (e.a1 - e.a0) * (i / steps);
        const wx = e.cx + Math.cos(a) * e.r;
        const wz = e.cz + Math.sin(a) * e.r;
        pts.push(worldToPdf(ctx, wx, -wz));
      }
      for (let i = 0; i < pts.length - 1; i++) {
        ctx.page.drawLine({
          start: { x: pts[i][0], y: pts[i][1] },
          end: { x: pts[i + 1][0], y: pts[i + 1][1] },
          thickness: s.thickness,
          color: s.color,
          dashArray: s.dashArray,
          opacity: s.opacity,
        });
      }
      break;
    }
    case "circle": {
      const [cx, cy] = worldToPdf(ctx, e.cx, -e.cz);
      const rPt = e.r * ctx.worldToPt;
      const s = strokeOptions(e.stroke);
      const opts: any = {
        x: cx,
        y: cy,
        xScale: rPt,
        yScale: rPt,
        borderWidth: s.thickness,
        borderColor: s.color,
        borderOpacity: s.opacity,
      };
      if (e.fill) {
        const c = hexToRgb(e.fill.color);
        opts.color = rgb(c.r, c.g, c.b);
        opts.opacity = e.fill.opacity ?? 1;
      }
      if (s.dashArray) opts.borderDashArray = s.dashArray;
      ctx.page.drawEllipse(opts);
      break;
    }
    case "text": {
      const [tx, ty] = worldToPdf(ctx, e.x, -e.z);
      const fontSize = Math.max(4, e.sizePt * MM_TO_PT);
      const c = hexToRgb(e.color);
      const anchor = e.anchor ?? "start";
      // Text type style (Batch 5 Wave 2): bold/italic pick the real
      // Helvetica faces; wrapped/multi-line notes draw line by line
      // at the type's line spacing, each line anchored on its own
      // width so centre/right alignment holds per line. (Width
      // factor glyph scaling is canvas/SVG-only — pdf-lib has no
      // horizontal-scale operator; wrapping already accounted it.)
      const font = e.bold && e.italic ? ctx.boldItalicFont
        : e.bold ? ctx.boldFont
        : e.italic ? ctx.italicFont
        : ctx.font;
      const lines = String(e.text).replace(/\\P/g, "\n").split("\n");
      const pitch = fontSize * Math.max(e.lineSpacing ?? 1, 0.1) * (5 / 3);
      const firstBaseline = ty - fontSize / 3 + ((lines.length - 1) / 2) * pitch;
      // Text rotation (Batch 5 Wave 3): vertical tags printed
      // horizontal because rotation was dropped here. Scene rotation
      // is SVG-clockwise on paper (rotate(+90) runs south), PDF
      // rotation is counter-clockwise, hence the sign flip; the
      // anchor offset rotates about the text origin with it.
      const rotDeg = -(e.rotation ?? 0);
      const rotRad = (rotDeg * Math.PI) / 180;
      lines.forEach((line, i) => {
        if (!line) return;
        const textWidth = plotText
          ? plotText.width(line, fontSize, font)
          : font.widthOfTextAtSize(line, fontSize);
        let offX = 0;
        if (anchor === "middle") offX = -textWidth / 2;
        else if (anchor === "end") offX = -textWidth;
        const offY = (firstBaseline - i * pitch) - ty;
        const textOpts = {
          x: tx + offX * Math.cos(rotRad) - offY * Math.sin(rotRad),
          y: ty + offX * Math.sin(rotRad) + offY * Math.cos(rotRad),
          size: fontSize,
          font,
          color: rgb(c.r, c.g, c.b),
          opacity: e.opacity,
          rotate: rotDeg ? degrees(rotDeg) : undefined,
        };
        if (plotText) plotText.draw(ctx.page, line, textOpts);
        else ctx.page.drawText(line, textOpts);
      });
      break;
    }
    case "image": {
      // Same corner mapping as every other entity; the rect is the
      // min/max of the mapped corners so the picture sits in the
      // cell the SVG drew, upright in PDF space.
      const [x1, y1] = worldToPdf(ctx, e.x, -e.z);
      const [x2, y2] = worldToPdf(ctx, e.x + e.w, -(e.z - e.h));
      const img = ctx.images?.get(e.href);
      if (img) {
        ctx.page.drawImage(img, {
          x: Math.min(x1, x2),
          y: Math.min(y1, y2),
          width: Math.abs(x2 - x1),
          height: Math.abs(y2 - y1),
        });
      } else {
        // Not embeddable (remote URL, SVG/WebP/GIF data, corrupt
        // bytes): state what is missing instead of a silent blank.
        const label = e.alt ? `[image: ${e.alt}]` : "[image]";
        const size = Math.max(4, 2.2 * MM_TO_PT);
        ctx.page.drawText(label, {
          x: Math.min(x1, x2),
          y: (y1 + y2) / 2 - size / 3,
          size,
          font: ctx.font,
          color: rgb(0.35, 0.4, 0.47),
        });
      }
      break;
    }
    default:
      break;
  }
}

/**
 * Embed every PNG/JPEG data-URL image entity in a scene, keyed by
 * href, for drawScene2DToPdf. Remote URLs are never fetched at plot
 * time (no network in a print path); they print as alt text.
 */
export async function embedSceneImages(
  doc: PDFDocument,
  scene: Scene2D,
): Promise<Map<string, PDFImage>> {
  const out = new Map<string, PDFImage>();
  const layers = Object.values(scene.layers) as SceneEntity[][];
  for (const layer of layers) {
    for (const e of layer) {
      if (e.kind !== "image" || out.has(e.href)) continue;
      const m = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/.exec(e.href);
      if (!m) continue;
      try {
        const binary = atob(m[2].replace(/\s/g, ""));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        out.set(e.href, m[1] === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes));
      } catch {
        /* corrupt image data — alt text prints, never fail the plot */
      }
    }
  }
  return out;
}

export async function createPdfDocument(): Promise<{
  doc: PDFDocument;
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
}> {
  const doc = await PDFDocument.create();
  doc.setCreator("Open BIM Studio");
  doc.setProducer("Open BIM Studio PDF exporter");
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const boldItalic = await doc.embedFont(StandardFonts.HelveticaBoldOblique);
  return { doc, regular, bold, italic, boldItalic };
}

export async function savePdfBytes(doc: PDFDocument): Promise<Uint8Array> {
  return await doc.save();
}

export async function downloadPdf(doc: PDFDocument, filename: string): Promise<void> {
  const bytes = await doc.save();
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