/**
 * Straight walls with hosted openings, built as closed boxes instead of a
 * Boolean.
 *
 * The wall-opening cut ran through three-csg-ts on an extruded wall mesh. An
 * extrusion is not a manifold solid (its faces are not welded), so the cut
 * depended on the CSG engine tolerating that: it did for a wall on the X or Z
 * axis, and it stopped doing it as soon as the wall was off axis, where every
 * attempt failed with "edge 10:28 is used 1 times (manifold boundary requires
 * exactly 2)" and the general-kernel fallback refused on non-manifold edges.
 * The wall was then shown uncut while the takeoff, the plan and the IFC export
 * all still counted the opening.
 *
 * For a straight wall whose openings sit inside it and do not overlap, the
 * result is known without any Boolean: the wall is the same box with
 * rectangles removed, so it can be emitted as the free rectangles of the
 * (along-wall, height) grid. That is exact, watertight, angle-independent and
 * cheap.
 *
 * Coordinates are wall-local: `u` runs from 0 at the start to `length` at the
 * end, `y` is absolute elevation. The caller places each piece with the wall's
 * own basis, so a rotated wall needs nothing special here.
 */

export interface WallPieceBox {
  /** Along-wall extent, metres from the wall start. */
  u0: number;
  u1: number;
  /** Absolute elevation extent. */
  y0: number;
  y1: number;
}

export interface StraightWallFrame {
  /** Distance from start to end, metres. */
  length: number;
  /** Wall height, metres. */
  height: number;
  /** Base elevation, metres. Default 0. */
  elevation?: number;
}

export interface HostedOpeningRect {
  /** Distance of the opening centre from the wall start, metres. */
  offset: number;
  /** Opening width along the wall, metres. */
  width: number;
  /** Sill height above the wall base, metres. */
  sill: number;
  /** Opening height, metres. */
  height: number;
}

const EPS = 1e-6;

/**
 * The free rectangles of a straight wall with the given openings, or `null`
 * when the wall is not a plain box with separable openings (too short, an
 * opening fully outside the wall, or two openings that overlap), in which case
 * the caller keeps the Boolean path.
 */
export function straightWallPieces(
  wall: StraightWallFrame,
  openings: HostedOpeningRect[],
): WallPieceBox[] | null {
  const L = Number(wall.length);
  const H = Number(wall.height);
  const base = Number(wall.elevation ?? 0);
  if (!(L > 0.05) || !(H > EPS)) return null;

  const y0 = base;
  const y1 = base + H;

  const rects: Array<{ a: number; b: number; c: number; d: number }> = [];
  for (const op of openings) {
    const w = Number(op.width);
    const h = Number(op.height);
    if (!(w > EPS) || !(h > EPS)) continue;
    const a = Math.max(0, Number(op.offset) - w / 2);
    const b = Math.min(L, Number(op.offset) + w / 2);
    const c = Math.max(y0, base + Number(op.sill));
    const d = Math.min(y1, base + Number(op.sill) + h);
    if (b - a <= EPS || d - c <= EPS) continue; // opening lies outside the wall
    rects.push({ a, b, c, d });
  }

  // Two openings that share area cannot be separated by axis-aligned cuts of
  // one box; the Boolean path still has to handle that case.
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const overlapU = Math.min(rects[i].b, rects[j].b) - Math.max(rects[i].a, rects[j].a);
      const overlapY = Math.min(rects[i].d, rects[j].d) - Math.max(rects[i].c, rects[j].c);
      if (overlapU > EPS && overlapY > EPS) return null;
    }
  }

  const us = [...new Set([0, L, ...rects.flatMap((r) => [r.a, r.b])])].sort((x, y) => x - y);

  const pieces: WallPieceBox[] = [];
  for (let k = 0; k + 1 < us.length; k++) {
    const a = us[k];
    const b = us[k + 1];
    if (b - a <= EPS) continue;
    // Openings that span this whole interval block a height band of it.
    const blocked = rects
      .filter((r) => r.a <= a + EPS && r.b >= b - EPS)
      .map((r) => [r.c, r.d] as [number, number])
      .sort((x, y) => x[0] - y[0]);
    let cursor = y0;
    for (const [c, d] of blocked) {
      if (c - cursor > EPS) pieces.push({ u0: a, u1: b, y0: cursor, y1: c });
      cursor = Math.max(cursor, d);
    }
    if (y1 - cursor > EPS) pieces.push({ u0: a, u1: b, y0: cursor, y1: y1 });
  }

  return pieces.length ? pieces : null;
}

/** Volume of a set of wall pieces, for tests and for the takeoff cross-check. */
export function piecesVolume(pieces: WallPieceBox[], thickness: number): number {
  return pieces.reduce((sum, p) => sum + (p.u1 - p.u0) * (p.y1 - p.y0) * thickness, 0);
}
