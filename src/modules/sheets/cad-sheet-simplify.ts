/**
 * Make a CAD layout's linework affordable on a sheet, without changing what it
 * means on paper.
 *
 * A dense A3 layout of his collects 648,884 segments for one page, which no
 * sheet (or browser tab) can hold. Three passes, in this order, all measured in
 * PLOTTED millimetres at the sheet's own scale — never in screen pixels, so the
 * result does not depend on the zoom the user happened to be at:
 *
 *  1. Merge collinear runs. A polyline that was split into many collinear
 *     pieces draws as one line, so consecutive segments that share an endpoint,
 *     carry the same colour and weight, and continue in the same direction
 *     become one segment. Dashes never merge: a gap means they do not share an
 *     endpoint, so every dash and both its ends survive.
 *  2. Drop only what is genuinely below the threshold: a run shorter than
 *     0.1 mm on paper is not a mark, it is noise. Symbols, arrowheads and
 *     hatch marks are above it and stay.
 *  3. Cap. If the drawing is still larger than a sheet can carry, say so with
 *     the number instead of silently dropping geometry — a silent cap on a
 *     drawing is worse than a slow sheet.
 */
import type { CadPlotSegment } from "../export/cad-layout-plot";

export interface SimplifyCadOptions {
  /** Shortest run kept, in plotted millimetres. Default 0.1 mm. */
  minLengthMm?: number;
  /** Most segments a sheet viewport may carry. Default 120,000. */
  maxSegments?: number;
}

export interface SimplifyCadResult {
  segs: CadPlotSegment[];
  /** Segment count before any pass. */
  before: number;
  /** Segment count after merging and the short-run drop. */
  after: number;
  mergedRuns: number;
  droppedShort: number;
  /** True when the result is still over the cap and was NOT truncated. */
  overCap: boolean;
}

const COLLINEAR_EPS = 1e-4;

function samePoint(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
}

function sameStyle(a: CadPlotSegment, b: CadPlotSegment): boolean {
  return Math.abs(a.width - b.width) < 1e-9
    && Math.abs(a.color.r - b.color.r) < 1e-6
    && Math.abs(a.color.g - b.color.g) < 1e-6
    && Math.abs(a.color.b - b.color.b) < 1e-6;
}

export function simplifyCadSegments(
  segs: CadPlotSegment[],
  opts: SimplifyCadOptions = {},
): SimplifyCadResult {
  const minLength = opts.minLengthMm ?? 0.1;
  const maxSegments = opts.maxSegments ?? 120000;
  const before = segs.length;

  // 1. Merge consecutive collinear runs (the order the collector emits).
  const merged: CadPlotSegment[] = [];
  let mergedRuns = 0;
  for (const s of segs) {
    const last = merged[merged.length - 1];
    if (last && sameStyle(last, s) && samePoint({ x: last.x2, y: last.y2 }, { x: s.x1, y: s.y1 })) {
      const ax = last.x2 - last.x1, ay = last.y2 - last.y1;
      const bx = s.x2 - s.x1, by = s.y2 - s.y1;
      const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
      if (la > 0 && lb > 0) {
        const cross = Math.abs((ax * by - ay * bx) / (la * lb));
        const dot = (ax * bx + ay * by) / (la * lb);
        if (cross < COLLINEAR_EPS && dot > 0) {
          merged[merged.length - 1] = { ...last, x2: s.x2, y2: s.y2 };
          mergedRuns++;
          continue;
        }
      }
    }
    merged.push(s);
  }

  // 2. Drop runs below the plotted threshold.
  const kept: CadPlotSegment[] = [];
  let droppedShort = 0;
  for (const s of merged) {
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    if (len < minLength) { droppedShort++; continue; }
    kept.push(s);
  }

  return {
    segs: kept,
    before,
    after: kept.length,
    mergedRuns,
    droppedShort,
    overCap: kept.length > maxSegments,
  };
}
