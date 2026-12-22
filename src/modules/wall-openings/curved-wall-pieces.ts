/**
 * A curved wall's openings, cut by construction.
 *
 * A curved wall is an annular sector extruded vertically: an inner radius, an outer
 * radius and an angular sweep, all about one centre. An opening on it is bounded by
 * two radial planes (the planes through the centre at the angles its arc-length
 * span maps to) and two horizontal planes. Every one of those cuts is exact, so the
 * wall is the free prisms of that grid - no Boolean, no tolerance, nothing that
 * depends on how the band happens to be tessellated.
 *
 * This replaces the CSG path for a curved wall, which on the served build left a
 * solid fragment standing in the middle of two overlapping doors (ray through the
 * thickness crossed 6 times at the overlap, 0 elsewhere) and took 681 ms for one
 * wall.
 *
 * Angles are plan angles in radians; arc length is measured on the centreline
 * radius, which is how hosted openings are placed.
 */

const EPS = 1e-6;

export interface CurvedWallFrame {
  /** Plan centre of the arc. */
  cx: number;
  cz: number;
  /** Centreline radius, metres. */
  radius: number;
  /** Start angle, radians. */
  a0: number;
  /** Signed sweep, radians (negative for the opposite hand). */
  sweep: number;
  /**
   * Radius the arc-length offsets are measured on: the wall's centreline. A layer
   * sits at its own radius, but an opening's offset is always measured on the
   * centreline, so this stays the centreline's. Defaults to `radius`.
   */
  arcRadius?: number;
  /** Wall thickness, metres, centred on the centreline. */
  thickness: number;
  /** Wall height, metres. */
  height: number;
  /** Base elevation, metres. Default 0. */
  elevation?: number;
}

export interface CurvedOpening {
  /** Distance of the opening centre from the wall start, measured along the arc. */
  offset: number;
  width: number;
  sill: number;
  height: number;
}

export interface CurvedPiece {
  /** Plan ring: outer arc start-to-end, then inner arc end-to-start. */
  ring: Array<[number, number]>;
  y0: number;
  y1: number;
}

/** The angle a distance-along-the-arc maps to. */
export function angleAtArcLength(frame: CurvedWallFrame, s: number): number {
  const sign = frame.sweep < 0 ? -1 : 1;
  const r = Number(frame.arcRadius ?? frame.radius);
  return frame.a0 + sign * (s / (r > EPS ? r : frame.radius));
}

/** Exact volume of one annular-sector prism. */
export function sectorPrismVolume(
  radius: number,
  thickness: number,
  dTheta: number,
  height: number,
): number {
  const rA = radius - thickness / 2;
  const rB = radius + thickness / 2;
  return (Math.abs(dTheta) / 2) * (rB * rB - rA * rA) * height;
}

/**
 * The free prisms of a curved wall with the given openings, or `null` when the
 * frame is degenerate (no sweep, no thickness, no height). Overlapping openings
 * are unioned, so their shared area is removed once.
 */
export function curvedWallPieces(
  frame: CurvedWallFrame,
  openings: CurvedOpening[],
): CurvedPiece[] | null {
  const { cx, cz, radius, thickness, height } = frame;
  const base = Number(frame.elevation ?? 0);
  const sweep = Number(frame.sweep);
  if (!(radius > EPS) || !(thickness > EPS) || !(height > EPS) || Math.abs(sweep) < EPS) return null;
  const sign = sweep < 0 ? -1 : 1;
  const arcLen = Math.abs(sweep) * radius;
  const aStart = frame.a0;
  const aEnd = frame.a0 + sweep;
  const rA = radius - thickness / 2;
  const rB = radius + thickness / 2;

  // Each opening as an arc-length span and a height band, clipped to the wall.
  const rects = openings.map((op) => {
    const w = Number(op.width);
    const h = Number(op.height);
    const s0 = Math.max(0, Number(op.offset) - w / 2);
    const s1 = Math.min(arcLen, Number(op.offset) + w / 2);
    const y0 = Math.max(base, base + Number(op.sill));
    const y1 = Math.min(base + height, base + Number(op.sill) + h);
    return { s0, s1, y0, y1 };
  }).filter((r) => r.s1 - r.s0 > EPS && r.y1 - r.y0 > EPS);

  // Breakpoints in arc length: the wall ends and every opening edge. Each opening
  // therefore covers a slab completely or not at all.
  const ss = [...new Set([0, arcLen, ...rects.flatMap((r) => [r.s0, r.s1])])].sort((x, y) => x - y);

  const pieces: CurvedPiece[] = [];
  for (let k = 0; k + 1 < ss.length; k++) {
    const s0 = ss[k], s1 = ss[k + 1];
    if (s1 - s0 <= EPS) continue;
    const bands = rects
      .filter((r) => r.s0 <= s0 + EPS && r.s1 >= s1 - EPS)
      .map((r) => [r.y0, r.y1] as [number, number])
      .sort((x, y) => x[0] - y[0]);
    const blocked: Array<[number, number]> = [];
    for (const [y0, y1] of bands) {
      const last = blocked[blocked.length - 1];
      if (last && y0 <= last[1] + EPS) last[1] = Math.max(last[1], y1);
      else blocked.push([y0, y1]);
    }
    const free: Array<[number, number]> = [];
    let cursor = base;
    for (const [y0, y1] of blocked) {
      if (y0 - cursor > EPS) free.push([cursor, y0]);
      cursor = Math.max(cursor, y1);
    }
    if (base + height - cursor > EPS) free.push([cursor, base + height]);
    if (!free.length) continue;

    const th0 = angleAtArcLength(frame, s0);
    const th1 = angleAtArcLength(frame, s1);
    const segs = Math.max(1, Math.ceil(Math.abs(th1 - th0) * 12));
    for (const [y0, y1] of free) {
      const ring: Array<[number, number]> = [];
      for (let i = 0; i <= segs; i++) {
        const a = th0 + ((th1 - th0) * i) / segs;
        ring.push([cx + Math.cos(a) * rB, cz + Math.sin(a) * rB]);
      }
      for (let i = segs; i >= 0; i--) {
        const a = th0 + ((th1 - th0) * i) / segs;
        ring.push([cx + Math.cos(a) * rA, cz + Math.sin(a) * rA]);
      }
      pieces.push({ ring, y0, y1 });
    }
  }
  return pieces.length ? pieces : null;
}

/** Total volume of a set of curved pieces, from the sector formula (exact). */
export function curvedPiecesVolume(frame: CurvedWallFrame, pieces: CurvedPiece[]): number {
  const { radius, thickness } = frame;
  const rA = radius - thickness / 2;
  const rB = radius + thickness / 2;
  const sign = frame.sweep < 0 ? -1 : 1;
  let total = 0;
  for (const pc of pieces) {
    // Recover the slab's angular width from its ring: the first point is at th0.
    const a0 = Math.atan2(pc.ring[0][1] - frame.cz, pc.ring[0][0] - frame.cx);
    const half = Math.floor(pc.ring.length / 2) - 1;
    const a1 = Math.atan2(pc.ring[half][1] - frame.cz, pc.ring[half][0] - frame.cx);
    const dTheta = Math.abs(((a1 - a0) * sign + Math.PI * 2) % (Math.PI * 2));
    total += (dTheta / 2) * (rB * rB - rA * rA) * (pc.y1 - pc.y0);
  }
  return total;
}

/** True when a point in the wall's own frame (angle, radius, height) is inside a piece. */
export function pieceContains(frame: CurvedWallFrame, piece: CurvedPiece, angle: number, radius: number, y: number): boolean {
  if (y < piece.y0 - EPS || y > piece.y1 + EPS) return false;
  const rA = frame.radius - frame.thickness / 2;
  const rB = frame.radius + frame.thickness / 2;
  if (radius < rA - EPS || radius > rB + EPS) return false;
  const sign = frame.sweep < 0 ? -1 : 1;
  const rel = ((angle - frame.a0) * sign + Math.PI * 2) % (Math.PI * 2);
  const relEnd = Math.abs(frame.sweep);
  if (rel > relEnd + EPS) return false;
  // Inside the slab when the angle lies between its two ends.
  const first = piece.ring[0];
  const half = Math.floor(piece.ring.length / 2) - 1;
  const last = piece.ring[half];
  const aFirst = Math.atan2(first[1] - frame.cz, first[0] - frame.cx);
  const aLast = Math.atan2(last[1] - frame.cz, last[0] - frame.cx);
  const lo = ((aFirst - frame.a0) * sign + Math.PI * 2) % (Math.PI * 2);
  const hi = ((aLast - frame.a0) * sign + Math.PI * 2) % (Math.PI * 2);
  return rel >= Math.min(lo, hi) - EPS && rel <= Math.max(lo, hi) + EPS;
}
