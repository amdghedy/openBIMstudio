/**
 * Sheet viewport placement — where a newly placed view lands on a sheet.
 *
 * Until this module existed the Sheets panel put every new viewport at
 * `20 mm + 15 mm × (number of viewports already on the sheet)` while a
 * viewport is up to 400 × 280 mm. The second view therefore covered the
 * first almost exactly and a three-view sheet was one unreadable pile
 * (measured on the served build: three viewports at 20/20, 35/35 and
 * 50/50 mm on an A1 sheet).
 *
 * This finds the first spot that actually fits, in reading order: the
 * top-left printable corner first, then the space to the right of an
 * existing viewport, then the space below it. When nothing fits it says
 * so instead of stacking silently — the caller places the viewport at a
 * cascade position and tells the user to drag it.
 *
 * Pure by design: no runtime imports, so
 * `tests/sheet-viewport-placement.test.cjs` compiles and exercises it
 * standalone, the way the other pure sheet/views modules are tested.
 */

export interface PlacementRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacementArea {
  /** Sheet width in mm, orientation already resolved. */
  width: number;
  /** Sheet height in mm. */
  height: number;
  /** Printable margin kept from every sheet edge, mm. Default 20. */
  margin?: number;
  /** Clear space kept between viewports, mm. Default 10. */
  gap?: number;
}

export interface PlacementSpot {
  x: number;
  y: number;
  /**
   * true  = the rect fits at x/y with the margin and gap honoured.
   * false = nothing fitted; x/y are a clamped cascade fallback the caller
   *         must report to the user rather than present as a clean place.
   */
  placed: boolean;
}

const EPS = 1e-6;
const CASCADE_MM = 15;

function overlaps(a: PlacementRect, b: PlacementRect, gap: number): boolean {
  return !(
    a.x + a.w + gap <= b.x + EPS ||
    b.x + b.w + gap <= a.x + EPS ||
    a.y + a.h + gap <= b.y + EPS ||
    b.y + b.h + gap <= a.y + EPS
  );
}

function insideSheet(rect: PlacementRect, area: PlacementArea, margin: number): boolean {
  return (
    rect.x >= margin - EPS &&
    rect.y >= margin - EPS &&
    rect.x + rect.w <= area.width - margin + EPS &&
    rect.y + rect.h <= area.height - margin + EPS
  );
}

/**
 * The first free spot for `size` on a sheet that already holds `existing`,
 * or a cascade fallback with placed:false when the sheet has no room.
 */
export function findFreeViewportSpot(
  existing: readonly PlacementRect[],
  size: { w: number; h: number },
  area: PlacementArea,
): PlacementSpot {
  const margin = area.margin ?? 20;
  const gap = area.gap ?? 10;

  // A viewport wider or taller than the printable area can never fit; the
  // caller gets the corner and placed:false so it can say why.
  const printableW = area.width - margin * 2;
  const printableH = area.height - margin * 2;
  if (size.w > printableW + EPS || size.h > printableH + EPS) {
    return { x: margin, y: margin, placed: false };
  }

  // Candidate anchors, in reading order: the corner, then beside and below
  // every rect already on the sheet. Clamping keeps a candidate inside the
  // printable area; duplicates are dropped before testing.
  const raw: Array<{ x: number; y: number }> = [{ x: margin, y: margin }];
  for (const e of existing) {
    raw.push({ x: e.x + e.w + gap, y: e.y });
    raw.push({ x: e.x, y: e.y + e.h + gap });
    raw.push({ x: margin, y: e.y + e.h + gap });
  }

  const seen = new Set<string>();
  const candidates: Array<{ x: number; y: number }> = [];
  for (const c of raw) {
    const x = Math.max(margin, Math.min(c.x, area.width - margin - size.w));
    const y = Math.max(margin, Math.min(c.y, area.height - margin - size.h));
    const key = `${x.toFixed(3)}:${y.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push({ x, y });
  }
  candidates.sort((a, b) => (Math.abs(a.y - b.y) > EPS ? a.y - b.y : a.x - b.x));

  for (const c of candidates) {
    const rect: PlacementRect = { x: c.x, y: c.y, w: size.w, h: size.h };
    if (!insideSheet(rect, area, margin)) continue;
    if (existing.some((e) => overlaps(rect, e, gap))) continue;
    return { x: c.x, y: c.y, placed: true };
  }

  // Full sheet: keep the old cascade, clamped, and let the caller warn.
  const cascade = margin + CASCADE_MM * existing.length;
  return {
    x: Math.max(margin, Math.min(cascade, area.width - margin - size.w)),
    y: Math.max(margin, Math.min(cascade, area.height - margin - size.h)),
    placed: false,
  };
}

/**
 * The paper size a view should occupy at its own scale.
 *
 * The panel used to size every viewport at a fixed 400 × 280 mm, which is
 * larger than an A1 sheet's printable area can hold twice, so no packing
 * could ever fit a second view. A plan of an 8 × 6 m room at 1:100 is
 * 80 × 60 mm of paper in Revit; this returns that size plus padding and a
 * caption strip, clamped to the sheet.
 *
 * `extent` is the view's drawing extent in metres (scene bounds).
 */
export function viewportSizeForExtent(
  extent: { w: number; h: number } | null,
  scaleDenom: number,
  area: PlacementArea,
  opts?: { pad?: number; caption?: number; min?: { w: number; h: number } },
): { w: number; h: number } {
  const margin = area.margin ?? 20;
  const pad = opts?.pad ?? 8;
  const caption = opts?.caption ?? 6;
  const minW = opts?.min?.w ?? 60;
  const minH = opts?.min?.h ?? 45;
  const maxW = Math.max(minW, area.width - margin * 2);
  const maxH = Math.max(minH, area.height - margin * 2);
  const scale = Number.isFinite(scaleDenom) && scaleDenom > 0 ? scaleDenom : 100;

  let w = ((extent?.w ?? 0) * 1000) / scale + pad * 2;
  let h = ((extent?.h ?? 0) * 1000) / scale + pad * 2 + caption;
  w = Math.min(Math.max(w, minW), maxW);
  h = Math.min(Math.max(h, minH), maxH);
  return { w: Math.round(w * 10) / 10, h: Math.round(h * 10) / 10 };
}

/** True when `size` at x/y would overlap something already on the sheet. */
export function viewportWouldOverlap(
  existing: readonly PlacementRect[],
  rect: PlacementRect,
  gap = 0,
): boolean {
  return existing.some((e) => overlaps(rect, e, gap));
}

/** Which corner of a viewport the user is dragging. */
export type ResizeCorner = "nw" | "ne" | "sw" | "se";

export interface ResizeLimits {
  /** Smallest allowed viewport, mm. Default 20 x 20. */
  minW?: number;
  minH?: number;
  /** Largest allowed viewport, mm. Default: no maximum. */
  maxW?: number;
  maxH?: number;
}

/**
 * Resize a viewport by dragging one corner: the opposite corner stays put,
 * the dragged corner follows the pointer, and the box never goes below the
 * minimum (or above a maximum when one is given). `dxMm`/`dyMm` are the
 * pointer movement in sheet millimetres, already converted from pixels.
 *
 * Pure so the panel's drag handler stays a thin shell and
 * tests/sheet-viewport-resize.test.cjs can pin the arithmetic.
 */
export function resizeViewportRect(
  start: PlacementRect,
  corner: ResizeCorner,
  dxMm: number,
  dyMm: number,
  limits: ResizeLimits = {},
): PlacementRect {
  const minW = limits.minW ?? 20;
  const minH = limits.minH ?? 20;
  const right = start.x + start.w;
  const bottom = start.y + start.h;

  let x = start.x;
  let y = start.y;
  let w = start.w;
  let h = start.h;

  if (corner === "se" || corner === "ne") w = start.w + dxMm;
  else w = start.w - dxMm;
  if (corner === "se" || corner === "sw") h = start.h + dyMm;
  else h = start.h - dyMm;

  if (w < minW) w = minW;
  if (h < minH) h = minH;
  if (limits.maxW != null && w > limits.maxW) w = limits.maxW;
  if (limits.maxH != null && h > limits.maxH) h = limits.maxH;

  // The opposite corner is the anchor: move x/y when the dragged corner is
  // on the left or the top, so the anchored edge does not creep.
  if (corner === "nw" || corner === "sw") x = right - w;
  if (corner === "nw" || corner === "ne") y = bottom - h;

  const r = (v: number) => Math.round(v * 10) / 10;
  return { x: r(x), y: r(y), w: r(w), h: r(h) };
}
