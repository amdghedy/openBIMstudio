/**
 * Pure drag arithmetic for Views-panel annotation interactions.
 *
 * Kept free of DOM/store imports so the offset maths is unit-testable
 * (tests/annotation-interactions-wiring.test.cjs compiles this module
 * alone). The interaction layer caches `worldPerPx` at mousedown — the
 * SVG it was attached to is replaced by the first re-render, so reading
 * geometry off it mid-drag would freeze the drag after one step — and
 * feeds client-pixel deltas through these helpers.
 *
 * Units: dimension/tag offsets are paper millimetres (converted through
 * the view scale: paperMm = worldMetres * 1000 / scale); note positions
 * are world metres.
 */

/** Dimension drag clamp, paper mm either side of the measured line. */
export const DIM_OFFSET_LIMIT_MM = 2000;

export function dimensionOffsetFromDrag(
  startOffsetMm: number,
  dyPx: number,
  worldPerPx: number,
  viewScale: number,
): number {
  const next = startOffsetMm + (dyPx * worldPerPx * 1000) / viewScale;
  return Math.max(-DIM_OFFSET_LIMIT_MM, Math.min(DIM_OFFSET_LIMIT_MM, next));
}

export function tagOffsetFromDrag(
  startOffsetMm: readonly [number, number],
  dxPx: number,
  dyPx: number,
  worldPerPx: number,
  viewScale: number,
): [number, number] {
  const worldToPaper = 1000 / viewScale;
  return [
    startOffsetMm[0] + dxPx * worldPerPx * worldToPaper,
    // Screen y grows downward, world z grows upward.
    startOffsetMm[1] - dyPx * worldPerPx * worldToPaper,
  ];
}

export function notePositionFromDrag(
  start: readonly [number, number],
  dxPx: number,
  dyPx: number,
  worldPerPx: number,
): [number, number] {
  return [
    start[0] + dxPx * worldPerPx,
    start[1] - dyPx * worldPerPx,
  ];
}
