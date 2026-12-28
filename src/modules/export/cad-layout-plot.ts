// AutoCAD 2D parity A20 — sheet-systems bridge: CAD layouts as vector PDF.
//
// A CAD `DxfLayout` (paper sheet + viewports onto the model) is plotted as
// vector PDF output through the same pdf-lib pipeline the BIM batch
// plotter uses, so a layout publishes as real lines and text — not a
// raster. The geometry is collected first as pure data
// (`collectCadLayoutGeometry`, in sheet millimetres) and only then drawn
// onto a pdf-lib page, so the transform and clipping are unit-testable
// without a PDF in the loop.
//
// Coordinate note: DXF paper space is bottom-up in millimetres, and
// pdf-lib pages are bottom-up in points, so a sheet point (x, y) mm maps
// to (x, y) * MM_TO_PT pt with no flip. (The BIM sheet path is top-down
// and flips; the CAD path must not.)
//
// What is drawn, in order:
//   1. each viewport's model content, transformed model -> sheet
//      (the viewport transform rotates the model by -twist around the
//      view centre, then scales and translates — 2D-26; the raster
//      plot applies the same rotation through the canvas) and clipped
//      to the viewport rect at the segment level (Liang-Barsky), then the
//      viewport border;
//   2. the layout's own paper-space entities (its titleblock etc.), on
//      top, clipped to the page rect.
//
// Deliberately NOT drawn:
//   * DIMENSION entities themselves — they carry no geometry; the
//     dimension's lines/text live as sibling entities (meta.dimId) in
//     the same list and are drawn as ordinary LINE/TEXT. (The canvas
//     renders dimensions the same way: drawEntity has no DIMENSION case.)
//   * invisible entities (HIDEOBJECTS / ISOLATEOBJECTS state).
//   * SPLINE / HATCH / other entity kinds the reader does not produce
//     as resolved geometry — skipped, never faked.
//
// Colours follow the DWG exporter convention (true colour > ACI > layer
// colour > black), except ACI 7 resolves against a black foreground:
// on white paper ACI 7 is black, not white (the exporter's white
// foreground is for dark SVG backgrounds).
import { rgb, degrees, PDFOperator, type PDFPage, type PDFFont } from "pdf-lib";
import { createPlotTextRenderer, loadPlotFont, type PlotTextRenderer } from "./print-text";
import { createPdfDocument, MM_TO_PT } from "./pdf";
import {
  resolveLayoutSetup,
  setupPaperMm,
  clipViewportRect,
  createViewport,
} from "../cad-viewer/cad-viewport-a8";
import { entityBBox, modelToSheet, unionBBox } from "../cad-viewer/viewer-math";
import { resolveInsert } from "../drawings/block-refs";
import { tessellatePolyline } from "../drawings/dxf-geometry";
import { aciToRgb } from "../drawings/aci";
import { plotStyleByName, plotStyleForAci, resolvePlotStyle, type PlotStyleTable } from "../drawings/plot-styles";
import type {
  DxfBlockDef,
  DxfDocument,
  DxfEntity,
  DxfLayout,
  DxfPageSetup,
  DxfPoint,
  DxfViewport,
} from "../drawings/dxf-types";

export interface CadLayoutPlotInput {
  /** The layout (sheet) to plot. */
  layout: DxfLayout;
  /** Model-space entities, as the viewports see them. */
  model: DxfEntity[];
  /** Block definitions, for INSERT resolution. */
  blocks?: Record<string, DxfBlockDef>;
  /** Named page setups, for the layout's paper size. */
  setups?: Record<string, DxfPageSetup>;
  /** Layers, for ByLayer colour resolution. */
  layers?: DxfDocument["layers"];
  /**
   * The plot dialog's "Plot object lineweights" box (default on): when false
   * every stroke plots at the hairline width instead of the object's weight.
   */
  objectLineweights?: boolean;
  /**
   * The active plot style table — Studio Line's built-in CTB, or a CTB/STB the
   * user loaded in the plot dialog. When set, every entity's colour and weight
   * resolve through it, exactly as the canvas does in colour mode "style".
   * Without it the vector PDF drew the as-drawn colours while the print bitmap
   * from the same dialog came out in single ink: two different pages from one
   * plot. The caller passes the viewer's live table.
   */
  plotStyle?: { table: PlotStyleTable; fileName?: string } | null;
  /**
   * The drawing's units as the reader reports them ("mm", "ft", "in"...).
   * Paper space in an imperial drawing is laid out in INCHES even when the
   * model is in feet, so a layout's viewport rects and paper entities are
   * inches while the paper size is millimetres — reading one as the other made
   * his A3 layout 17.8 x 9.0 mm on a 420 x 297 page.
   */
  units?: string;
}

export interface CadPlotSegment {
  /** Sheet millimetres, bottom-up. */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** 0-1 sRGB. */
  color: { r: number; g: number; b: number };
  /** Stroke width in points. */
  width: number;
}

export interface CadPlotText {
  /** Baseline anchor, sheet millimetres, bottom-up. */
  x: number;
  y: number;
  /** Text height in points. */
  size: number;
  value: string;
  /** Counter-clockwise degrees. */
  rotation: number;
  align: "left" | "center" | "right";
  valign: "top" | "middle" | "bottom" | "baseline";
  color: { r: number; g: number; b: number };
  bold: boolean;
}

export interface CadLayoutPlotGeometry {
  /** Page width/height in points. */
  pageW: number;
  pageH: number;
  segments: CadPlotSegment[];
  texts: CadPlotText[];
}

type Pt = { x: number; y: number };
type Rect = { minX: number; minY: number; maxX: number; maxY: number };

/** Printable paper size in millimetres for the layout's resolved setup. */
export function cadLayoutPageMm(input: CadLayoutPlotInput): { w: number; h: number } {
  return setupPaperMm(resolveLayoutSetup(input.layout, input.setups ?? {}));
}

/** Human label for a layout's paper, e.g. "A3 landscape" — sheets-panel rows. */
export function cadLayoutPaperLabel(
  layout: DxfLayout,
  setups?: Record<string, DxfPageSetup>,
): string {
  const setup = resolveLayoutSetup(layout, setups ?? {});
  return `${setup.paper} ${setup.orient}`;
}

function rgb01(v: number): { r: number; g: number; b: number } {
  return { r: ((v >> 16) & 0xff) / 255, g: ((v >> 8) & 0xff) / 255, b: (v & 0xff) / 255 };
}

/** True colour > ACI > layer colour > black (ACI 7 = black on white paper). */
function plotColor(
  e: DxfEntity,
  layers?: DxfDocument["layers"],
  style?: { table: PlotStyleTable; fileName?: string } | null,
): { r: number; g: number; b: number } {
  const base = asDrawnColor(e, layers);
  if (!style) return base;
  const r = resolvePlotStyle(style.table, styleEntryFor(e, layers, style.table));
  const ch = r.color ?? [Math.round(base.r * 255), Math.round(base.g * 255), Math.round(base.b * 255)];
  if (r.grayscale) {
    const g = Math.round(0.299 * ch[0] + 0.587 * ch[1] + 0.114 * ch[2]);
    return { r: g / 255, g: g / 255, b: g / 255 };
  }
  return { r: ch[0] / 255, g: ch[1] / 255, b: ch[2] / 255 };
}

/** The plot-style entry an entity maps to: CTB by ACI (entity, then layer, then 7). */
function styleEntryFor(
  e: DxfEntity,
  layers: DxfDocument["layers"] | undefined,
  table: PlotStyleTable,
) {
  if (table.kind === "ctb") {
    const layer = layers?.find((l) => l.name === e.layer);
    const aci =
      typeof e.color === "number" && e.color > 0 && e.color < 256
        ? e.color
        : layer && typeof layer.color === "number" && layer.color > 0 && layer.color < 256
          ? layer.color
          : 7;
    return plotStyleForAci(table, aci);
  }
  return plotStyleByName(table, "Normal");
}

function asDrawnColor(e: DxfEntity, layers?: DxfDocument["layers"]): { r: number; g: number; b: number } {
  if (typeof e.rgb === "number") return rgb01(e.rgb);
  if (typeof e.color === "number" && e.color > 0) return rgb01(aciToRgb(e.color, 0x000000));
  const layer = layers?.find((l) => l.name === e.layer);
  if (layer) {
    if (typeof layer.rgb === "number") return rgb01(layer.rgb);
    if (typeof layer.color === "number" && layer.color > 0) return rgb01(aciToRgb(layer.color, 0x000000));
  }
  return { r: 0, g: 0, b: 0 };
}

function plotWidth(
  e: DxfEntity,
  objectLineweights = true,
  style?: { table: PlotStyleTable; fileName?: string } | null,
  layers?: DxfDocument["layers"],
): number {
  if (style) {
    const r = resolvePlotStyle(style.table, styleEntryFor(e, layers, style.table));
    if (r.lineweightMm && r.lineweightMm > 0) return Math.min(3, Math.max(0.05, r.lineweightMm * MM_TO_PT));
  }
  if (objectLineweights && typeof e.lineweight === "number" && e.lineweight > 0) {
    return Math.min(3, Math.max(0.25, e.lineweight * MM_TO_PT));
  }
  return 0.7;
}

/** Liang-Barsky segment clip against a rect; null when fully outside. */
export function clipSegment(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: Rect,
): [Pt, Pt] | null {
  const dx = x2 - x1, dy = y2 - y1;
  let t0 = 0, t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - r.minX, r.maxX - x1, y1 - r.minY, r.maxY - y1];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-12) {
      if (q[i] < 0) return null;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return null;
        if (t < t1) t1 = t;
      }
    }
  }
  // A segment that only touches the rect at a single point (t0 == t1)
  // has no visible length — it draws nothing, so report it as outside
  // rather than polluting the segment list with a zero-length line.
  if (t0 >= t1) return null;
  return [
    { x: x1 + t0 * dx, y: y1 + t0 * dy },
    { x: x1 + t1 * dx, y: y1 + t1 * dy },
  ];
}

/** Tessellate a circular arc to segments (<=5 deg steps); a full circle is 72. */
function arcSegments(
  center: DxfPoint,
  radius: number,
  startDeg: number,
  endDeg: number,
): Array<[Pt, Pt]> {
  let span = ((endDeg - startDeg) % 360 + 360) % 360;
  if (span === 0) span = 360;
  const steps = Math.max(1, Math.ceil(span / 5));
  const pts: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((startDeg + (span * i) / steps) * Math.PI) / 180;
    pts.push({ x: center.x + radius * Math.cos(a), y: center.y + radius * Math.sin(a) });
  }
  const out: Array<[Pt, Pt]> = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push([pts[i], pts[i + 1]]);
  return out;
}

/** Raw (unclipped, untransformed) segments of one entity, in its own space. */
function entityRawSegments(e: DxfEntity): Array<[Pt, Pt]> {
  switch (e.type) {
    case "LINE":
      return [[e.start, e.end]];
    case "LWPOLYLINE": {
      const pts = tessellatePolyline(e.points, e.bulges, !!e.closed);
      const out: Array<[Pt, Pt]> = [];
      for (let i = 0; i + 1 < pts.length; i++) out.push([pts[i], pts[i + 1]]);
      if (e.closed && pts.length > 2) out.push([pts[pts.length - 1], pts[0]]);
      return out;
    }
    case "CIRCLE":
      return arcSegments(e.center, e.radius, 0, 360);
    case "ARC":
      return arcSegments(e.center, e.radius, e.startAngle, e.endAngle);
    default:
      return [];
  }
}

interface Collector {
  segs: CadPlotSegment[];
  texts: CadPlotText[];
  layers?: DxfDocument["layers"];
  blocks?: Record<string, DxfBlockDef>;
  objectLineweights?: boolean;
  plotStyle?: { table: PlotStyleTable; fileName?: string } | null;
}

/**
 * Collect one entity's geometry into sheet millimetres.
 * `toSheet` maps the entity's own space to sheet space (identity for
 * paper entities, the viewport transform for model entities); `clip`
 * is the rect the segments are clipped against (the viewport rect, or
 * the page rect for paper entities). `rotDeg` is the rotation the
 * viewport applies on the sheet (-twist; 0 for paper entities): model
 * TEXT keeps its size under the rotation and its rotation gains it.
 */
function collectEntity(
  c: Collector,
  e: DxfEntity,
  toSheet: (p: Pt) => Pt,
  clip: Rect,
  rotDeg: number,
  depth: number,
): void {
  if (e.invisible) return;
  if (e.type === "DIMENSION") return; // geometry siblings draw; the entity itself is empty
  if (e.type === "INSERT") {
    if (depth > 8) return;
    for (const child of resolveInsert(c.blocks, e)) collectEntity(c, child, toSheet, clip, rotDeg, depth + 1);
    return;
  }
  if (e.type === "TEXT") {
    const p = toSheet(e.position);
    // The anchor must be inside (or just outside) the clip rect; the
    // text itself may overhang the edge, as in AutoCAD.
    if (p.x < clip.minX - 50 || p.x > clip.maxX + 50 || p.y < clip.minY - 50 || p.y > clip.maxY + 50) return;
    // True scale of the transform: the length of the transformed unit
    // vector, not its x-component (a twist would shrink that to 0 at
    // 90°). A rotation preserves length, so this is the viewport scale.
    const ux = toSheet({ x: 1, y: 0 }), u0 = toSheet({ x: 0, y: 0 });
    const scaleX = Math.hypot(ux.x - u0.x, ux.y - u0.y);
    const size = Math.max(0.5, Math.abs(e.height * scaleX) * MM_TO_PT);
    c.texts.push({
      x: p.x,
      y: p.y,
      size,
      value: e.value,
      rotation: (e.rotation ?? 0) + rotDeg,
      align: e.align ?? "left",
      valign: e.valign ?? "baseline",
      color: plotColor(e, c.layers, c.plotStyle),
      bold: !!e.bold,
    });
    return;
  }
  if (e.type === "POINT") {
    const p = toSheet(e.position);
    const d = 0.75;
    const color = plotColor(e, c.layers, c.plotStyle);
    const width = plotWidth(e, c.objectLineweights, c.plotStyle, c.layers);
    for (const [a, b] of [
      [{ x: p.x - d, y: p.y }, { x: p.x + d, y: p.y }],
      [{ x: p.x, y: p.y - d }, { x: p.x, y: p.y + d }],
    ] as Array<[Pt, Pt]>) {
      const s = clipSegment(a.x, a.y, b.x, b.y, clip);
      if (s) c.segs.push({ x1: s[0].x, y1: s[0].y, x2: s[1].x, y2: s[1].y, color, width });
    }
    return;
  }
  if (e.type === "RAY" || e.type === "XLINE") {
    // Construction lines are infinite; the visible piece is the part
    // inside the clip rect. Build it in sheet space: the start and the
    // direction both go through the viewport transform (a twisted
    // viewport rotates the direction), extend by the sheet diagonal,
    // then clip. (Previously the model-space points were clipped
    // against the sheet rect, so a RAY vanished whenever the scale was
    // not 1 or the view was offset.)
    const L = Math.hypot(clip.maxX - clip.minX, clip.maxY - clip.minY) + 1;
    const ux = e.direction.x, uy = e.direction.y;
    const len = Math.hypot(ux, uy) || 1;
    const p0 = toSheet(e.start);
    const p1 = toSheet({ x: e.start.x + ux / len, y: e.start.y + uy / len });
    const dx = p1.x - p0.x, dy = p1.y - p0.y;
    const dl = Math.hypot(dx, dy) || 1;
    const sx = dx / dl, sy = dy / dl;
    const a = e.type === "RAY" ? p0 : { x: p0.x - sx * L, y: p0.y - sy * L };
    const b = { x: p0.x + sx * L, y: p0.y + sy * L };
    const s = clipSegment(a.x, a.y, b.x, b.y, clip);
    if (s) {
      c.segs.push({
        x1: s[0].x, y1: s[0].y, x2: s[1].x, y2: s[1].y,
        color: plotColor(e, c.layers, c.plotStyle), width: plotWidth(e, c.objectLineweights, c.plotStyle, c.layers),
      });
    }
    return;
  }
  const color = plotColor(e, c.layers, c.plotStyle);
  const width = plotWidth(e, c.objectLineweights, c.plotStyle, c.layers);
  for (const [a, b] of entityRawSegments(e)) {
    const pa = toSheet(a), pb = toSheet(b);
    const s = clipSegment(pa.x, pa.y, pb.x, pb.y, clip);
    if (s) c.segs.push({ x1: s[0].x, y1: s[0].y, x2: s[1].x, y2: s[1].y, color, width });
  }
}

/**
 * Pure geometry collection for one layout: page size (points), vector
 * segments and texts (sheet millimetres). No PDF is touched, so the
 * transform and clipping are directly assertable in a node test.
 */
/**
 * Millimetres per paper-space unit for a layout.
 *
 * Paper space is not always in millimetres: an imperial drawing lays its
 * viewports and titleblock out in inches (his A3 layout has a 8.99-unit-tall
 * viewport and a 16.5 x 11.7-unit page, which is A3 in inches). The collector
 * used to read those numbers as millimetres, so his layout came out 17.8 x 9.0
 * on a 420 x 297 page — about 25 times too small. The paper size is known in
 * millimetres, so the ratio between it and the layout's own extents names the
 * unit: snap it to mm, cm, inches, feet or metres, and default to 1 (already
 * millimetres) when nothing fits.
 */
function paperUnitScale(input: CadLayoutPlotInput, pageWmm: number, pageHmm: number): number {
  // Viewports carry finite rects; paper entities may not (a text with no
  // height gives a non-finite box), so they are only a fallback.
  let ext: ReturnType<typeof entityBBox> | null = null;
  for (const vp of input.layout.viewports ?? []) {
    const r = viewportRectOf(vp);
    if (![r.minX, r.minY, r.maxX, r.maxY].every(Number.isFinite)) continue;
    ext = unionBBox(ext, { minX: r.minX, minY: r.minY, maxX: r.maxX, maxY: r.maxY });
  }
  if (!ext) {
    for (const e of input.layout.entities ?? []) {
      const b = entityBBox(e);
      if (!b || ![b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite)) continue;
      ext = unionBBox(ext, b);
    }
  }
  if (!ext) return 1;
  const wUnits = ext.maxX - ext.minX;
  const hUnits = ext.maxY - ext.minY;
  if (!(wUnits > 0) || !(hUnits > 0)) return 1;
  const ratio = Math.max(pageWmm / wUnits, pageHmm / hUnits);
  if (!Number.isFinite(ratio) || ratio <= 0) return 1;
  const candidates = [1, 10, 25.4, 304.8, 1000];
  let best = 1;
  let bestErr = Infinity;
  for (const cand of candidates) {
    const err = Math.abs(Math.log(ratio / cand));
    if (err < bestErr) { bestErr = err; best = cand; }
  }
  // Only trust a non-1 unit when the fit is close; otherwise the layout is
  // already in millimetres and a stray extent must not rescale the page.
  return bestErr < 0.15 ? best : 1;
}

/** The viewport's paper rect (clipViewportRect without the import cycle). */
function viewportRectOf(vp: { center: Pt; width: number; height: number }): Rect {
  return {
    minX: vp.center.x - vp.width / 2,
    minY: vp.center.y - vp.height / 2,
    maxX: vp.center.x + vp.width / 2,
    maxY: vp.center.y + vp.height / 2,
  };
}

export function collectCadLayoutGeometry(input: CadLayoutPlotInput): CadLayoutPlotGeometry {
  const { w, h } = cadLayoutPageMm(input);
  const pageW = w * MM_TO_PT;
  const pageH = h * MM_TO_PT;
  const pageRect: Rect = { minX: 0, minY: 0, maxX: w, maxY: h };
  const u = /^(in|inch|inches|ft|foot|feet|mil|yd|yard)/i.test(String(input.units ?? ""))
    ? 25.4
    : paperUnitScale(input, w, h);
  const toMm = (p: Pt): Pt => ({ x: p.x * u, y: p.y * u });
  const rectMm = (r: Rect): Rect => ({ minX: r.minX * u, minY: r.minY * u, maxX: r.maxX * u, maxY: r.maxY * u });
  const c: Collector = { segs: [], texts: [], layers: input.layers, blocks: input.blocks, objectLineweights: input.objectLineweights !== false, plotStyle: input.plotStyle ?? null };
  const identity = (p: Pt): Pt => p;

  // 1. Viewport content: model -> sheet, clipped to each viewport.
  // 2D-26: the transform is the shared viewport transform
  // (modelToSheet) — it rotates the model by -twist around the view
  // centre, so a twisted viewport plots rotated, as the canvas shows
  // it. The clip stays the axis-aligned viewport rect: the window
  // does not rotate, only the content inside it.
  // A viewport with no stored model centre used to be skipped, which left the
  // layout drawing only its paper-space furniture (frame, titleblock) — his
  // A3 layout came out 17.8 x 9.0 mm on a 420 x 297 mm page. Centre the model
  // extents on it instead, the way createViewport() does.
  let modelCentre: Pt | null = null;
  const centreOfModel = (): Pt => {
    if (modelCentre) return modelCentre;
    let b: ReturnType<typeof entityBBox> | null = null;
    for (const e of input.model) b = unionBBox(b, entityBBox(e));
    modelCentre = b ? { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 } : { x: 0, y: 0 };
    return modelCentre;
  };
  for (const vpRaw of input.layout.viewports ?? []) {
    const vp = vpRaw.viewCenter ? vpRaw : { ...vpRaw, viewCenter: centreOfModel() };
    const rect = rectMm(clipViewportRect(vp));
    const toSheet = (p: Pt): Pt => toMm(modelToSheet(vp, p));
    const rotDeg = -(vp.twist ?? 0);
  for (const e of input.model) collectEntity(c, e, toSheet, rect, rotDeg, 0);
    // Viewport border, as the canvas draws it — except on a synthetic
    // Model viewport (2D-25), which is a pipeline artifact, not a sheet
    // viewport: a Model plot carries no border.
    if (!vp.hideBorder) {
      const border = { r: 0, g: 0, b: 0 };
      const bw = 0.35;
      const corners: Pt[] = [
        { x: rect.minX, y: rect.minY },
        { x: rect.maxX, y: rect.minY },
        { x: rect.maxX, y: rect.maxY },
        { x: rect.minX, y: rect.maxY },
      ];
      for (let i = 0; i < 4; i++) {
        const a = corners[i], b = corners[(i + 1) % 4];
        c.segs.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, color: border, width: bw });
      }
    }
  }

  // 2. Paper-space entities (the sheet's own titleblock etc.), on top.
  for (const e of input.layout.entities ?? []) collectEntity(c, e, toMm, pageRect, 0, 0);

  return { pageW, pageH, segments: c.segs, texts: c.texts };
}

/**
 * Draw collected layout geometry onto an existing pdf-lib page sized to
 * the layout's paper. Text alignment is applied in the text's rotated
 * frame before the point is converted to PDF points.
 */
export function drawCadLayoutOnPage(
  page: PDFPage,
  geom: CadLayoutPlotGeometry,
  regular: PDFFont,
  bold: PDFFont,
  /** Draws text in any script; without it a non-Latin label cannot be plotted. */
  plotText?: PlotTextRenderer,
): void {
  pushSegmentBatches(page, geom.segments, 0, geom.segments.length, true);
  drawCadLayoutText(page, geom, regular, bold, plotText);
}

/**
 * Segments per content-stream flush. A dense sheet collects hundreds of
 * thousands of segments; writing them one drawLine() call at a time costs
 * pdf-lib a graphics-state push, a colour conversion and six operators per
 * line. One path per colour and width cuts that to two numbers per line and
 * lets the page be written in bounded pieces.
 */
const SEGMENT_CHUNK = 40000;

export type PlotProgress = {
  phase: "draw" | "save";
  done: number;
  total: number;
};

function styleKey(s: { color: { r: number; g: number; b: number }; width: number }): string {
  return `${s.color.r.toFixed(4)},${s.color.g.toFixed(4)},${s.color.b.toFixed(4)},${s.width.toFixed(3)}`;
}

/**
 * One operator carrying a whole path.
 *
 * pdf-lib exposes no raw content-stream write, and building an operator per
 * `m`/`l` pair would allocate three objects per segment. PDFOperator
 * serializes its name verbatim, so the path text is a valid operator for the
 * writer - the same bytes drawLine() would have produced, without its
 * per-line graphics state, colour conversion and validation.
 */
function rawOperator(text: string): PDFOperator {
  return PDFOperator.of(text as unknown as Parameters<typeof PDFOperator.of>[0], []);
}

function segmentPathText(
  group: { color: { r: number; g: number; b: number }; width: number; parts: string[] },
): string {
  const c = group.color;
  // Butt caps, miter joins: each collected segment is a subpath, exactly what
  // a per-line stroke drew, so dashes and arrowheads keep their ends.
  return (
    `${c.r.toFixed(4)} ${c.g.toFixed(4)} ${c.b.toFixed(4)} RG\n` +
    `${group.width.toFixed(3)} w\n0 J 0 j\n` +
    group.parts.join("\n") +
    "\nS\n"
  );
}

/**
 * Write segments [from, to) as one stroke per colour and width. `chunk` is
 * how many segments go into a single operator: the caller uses SEGMENT_CHUNK
 * and flushes between chunks so the string never holds the whole sheet.
 */
function pushSegmentBatches(
  page: PDFPage,
  segments: CadLayoutPlotGeometry["segments"],
  from: number,
  to: number,
  finalChunk: boolean,
): void {
  const groups = new Map<string, { color: { r: number; g: number; b: number }; width: number; parts: string[] }>();
  // 3 decimals of a point is 0.00035 mm: far below anything a plot resolves,
  // and it keeps the stream compact on a 600k-segment sheet.
  const pt = (v: number): string => (v * MM_TO_PT).toFixed(3);
  for (let i = from; i < to; i++) {
    const s = segments[i];
    const key = styleKey(s);
    let g = groups.get(key);
    if (!g) {
      g = { color: s.color, width: s.width, parts: [] };
      groups.set(key, g);
    }
    g.parts.push(`${pt(s.x1)} ${pt(s.y1)} m ${pt(s.x2)} ${pt(s.y2)} l`);
  }
  for (const g of groups.values()) {
    if (!g.parts.length) continue;
    page.pushOperators(rawOperator(segmentPathText(g)));
  }
  void finalChunk;
}

function drawCadLayoutText(
  page: PDFPage,
  geom: CadLayoutPlotGeometry,
  regular: PDFFont,
  bold: PDFFont,
  plotText?: PlotTextRenderer,
): void {
  for (const t of geom.texts) {
    const font = t.bold ? bold : regular;
    // One MTEXT paragraph is one printed line: the block's lines stack down
    // from the insertion point at 1.2 x the type size, which is what a
    // drawing workspace shows for the same paragraph break.
    const lines = plotTextLines(t.value);
    const lineH = t.size * 1.2;
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const w = plotText ? plotText.width(line, t.size, font) : font.widthOfTextAtSize(line, t.size);
      // Anchor shift in the text's local frame (x along the text, y up
      // from the baseline). Cap height ~0.7 * size; descender ~0.25 * size.
      let dx = 0;
      if (t.align === "center") dx = -w / 2;
      else if (t.align === "right") dx = -w;
      let dy = 0;
      if (t.valign === "bottom") dy = t.size * 0.25;
      else if (t.valign === "middle") dy = t.size * 0.35;
      else if (t.valign === "top") dy = t.size * 0.7;
      dy -= li * lineH;
      const a = (t.rotation * Math.PI) / 180;
      const x = t.x * MM_TO_PT + dx * Math.cos(a) - dy * Math.sin(a);
      const y = t.y * MM_TO_PT + dx * Math.sin(a) + dy * Math.cos(a);
      const textOpts = {
        x,
        y,
        size: t.size,
        font,
        rotate: degrees(t.rotation),
        color: rgb(t.color.r, t.color.g, t.color.b),
      };
      if (plotText) plotText.draw(page, line, textOpts);
      else page.drawText(line, textOpts);
    }
  }
}

/**
 * Split a drawing's text value into the lines it prints as, and make every
 * line encodable by the PDF's WinAnsi font.
 *
 * A MULTILEADER or MTEXT callout carries its paragraph breaks as real newlines
 * or as the `\P` code, and pdf-lib's standard font throws on any control
 * character ("WinAnsi cannot encode \n") — one multiline callout used to kill
 * the whole plot, with the command log still claiming a download. So: split on
 * `\P`, CR, LF and CRLF; turn any remaining control character into a space;
 * and replace anything outside WinAnsi (above U+00FF, plus the 0x7F–0x9F range)
 * with "?", so a glyph the font cannot draw still prints a character.
 */
export function plotTextLines(value: string): string[] {
  const raw = String(value ?? "");
  const parts = raw.split(/\\P|\r\n|\r|\n/);
  const clean = parts.map((p) => {
    let out = "";
    for (const ch of p) {
      const cp = ch.codePointAt(0) ?? 0;
      if (cp < 0x20) out += " ";
      else if (cp === 0x7f || (cp >= 0x80 && cp <= 0x9f)) out += "?";
      else if (cp > 0xff) out += "?";
      else out += ch;
    }
    return out;
  });
  while (clean.length > 1 && clean[clean.length - 1].trim() === "") clean.pop();
  return clean.map((l) => (l.length ? l : " "));
}

/**
 * The same page, written in chunks so a dense sheet reports progress and the
 * tab keeps painting while it draws. `onProgress` gets a line per chunk; the
 * caller turns that into a message instead of a plot that looks hung.
 */
export async function drawCadLayoutOnPageInChunks(
  page: PDFPage,
  geom: CadLayoutPlotGeometry,
  regular: PDFFont,
  bold: PDFFont,
  plotText?: PlotTextRenderer,
  onProgress?: (p: PlotProgress) => void,
): Promise<void> {
  const total = geom.segments.length;
  for (let from = 0; from < total; from += SEGMENT_CHUNK) {
    const to = Math.min(total, from + SEGMENT_CHUNK);
    pushSegmentBatches(page, geom.segments, from, to, to === total);
    onProgress?.({ phase: "draw", done: to, total });
    // Hand the frame back so the plot line repaints between chunks.
    await new Promise<void>((r) => setTimeout(r, 0));
  }
  drawCadLayoutText(page, geom, regular, bold, plotText);
}

/**
 * 2D-25: a synthetic layout that plots Model space through the same
 * layout pipeline — one full-page viewport over the chosen Model area
 * (`area`, in model units), at the dialog's plot scale ("fit" or sheet
 * per model unit), on the dialog's paper/orientation (`setup`). No
 * paper-space entities, and no viewport border: the viewport is a
 * pipeline artifact, not a sheet viewport. The caller passes `setup`
 * through as a named setup (under setup.name) so the paper/orientation
 * resolve through the usual layout-setup path.
 */
export function modelVectorLayout(
  area: Rect,
  scale: number | "fit",
  setup: DxfPageSetup,
): DxfLayout {
  const { w, h } = setupPaperMm(setup);
  const vp = createViewport({ minX: 0, minY: 0, maxX: w, maxY: h }, area, { scale });
  return {
    name: "Model",
    entities: [],
    viewports: [{ ...vp, hideBorder: true }],
    pageSetup: setup.name,
    paper: setup.paper,
    plotScale: setup.scale,
    plotArea: setup.area,
  };
}

/** One layout as its own vector PDF file (the single-layout PLOT path). */
export async function downloadCadLayoutPdf(
  input: CadLayoutPlotInput,
  filename: string,
  onProgress?: (p: PlotProgress) => void,
): Promise<void> {
  const geom = collectCadLayoutGeometry(input);
  const { doc, regular, bold } = await createPdfDocument();
  const page = doc.addPage([geom.pageW, geom.pageH]);
  page.drawRectangle({ x: 0, y: 0, width: geom.pageW, height: geom.pageH, color: rgb(1, 1, 1) });
  await drawCadLayoutOnPageInChunks(page, geom, regular, bold, createPlotTextRenderer(await loadPlotFont()), onProgress);
  onProgress?.({ phase: "save", done: 0, total: geom.segments.length });
  const bytes = await doc.save();
  const blob = new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
