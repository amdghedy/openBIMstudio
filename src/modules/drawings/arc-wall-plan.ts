/**
 * Plan geometry for curved walls.
 *
 * A curved wall is stored exactly like a straight one — a chord from
 * `params.start` to `params.end` — plus a signed `params.arcHeight`. The
 * convention is documented in modules/plan/plan-fillet.ts and matched by the
 * 3D mesh in features/authoring.ts: the rendered centreline arc has its apex on
 * the stored chord and its endpoints shifted |arcHeight| toward -sign * local
 * y, where local +y is the right-hand normal (dirZ, -dirX) of the directed
 * chord. So the visible arc bulges toward +sign * local y from its endpoint
 * chord, with sagitta h = |arcHeight|.
 *
 * Pure functions, no DOM, no stores — node-testable, and the plan generator
 * uses them to emit a real arc instead of the chord.
 */

export interface ArcWallArc {
  /** Circle centre in plan coordinates. */
  cx: number;
  cz: number;
  /** Centreline radius, always positive. */
  r: number;
  /** Start and end angle in radians, measured from +x toward +z. */
  a0: number;
  a1: number;
  /** Signed sweep: positive when the angles increase from a0 to a1. */
  sweep: number;
  /** Sign of the stored arcHeight: which way the wall bulges from its chord. */
  sign: 1 | -1;
  /** Sagitta (|arcHeight|) and the stored chord length. */
  sagitta: number;
  chord: number;
}

/** Below this the wall is treated as straight (same threshold as the 3D mesh). */
export const ARC_EPSILON = 0.05;

/**
 * Centreline arc of a wall stored as chord + signed arcHeight, or null when the
 * wall is straight (|arcHeight| <= ARC_EPSILON) or degenerate.
 */
export function arcWallCentreline(
  sx: number,
  sz: number,
  ex: number,
  ez: number,
  arcHeight: number,
): ArcWallArc | null {
  const dx = ex - sx;
  const dz = ez - sz;
  const L = Math.hypot(dx, dz);
  if (!(L > 1e-6)) return null;
  if (!Number.isFinite(arcHeight) || Math.abs(arcHeight) <= ARC_EPSILON) return null;

  const sign: 1 | -1 = arcHeight > 0 ? 1 : -1;
  const h = Math.abs(arcHeight);
  // Chord and sagitta -> radius. A sagitta at or past half the chord is not a
  // shallow arc but a half circle or more; R stays finite and positive.
  const R = (h * h + (L / 2) * (L / 2)) / (2 * h);
  if (!(R > 1e-6) || !Number.isFinite(R)) return null;

  // Right-hand normal of the directed chord.
  const nx = dz / L;
  const nz = -dx / L;
  // Chord midpoint, then the centre on the opposite side of the bulge.
  const mx = (sx + ex) / 2;
  const mz = (sz + ez) / 2;
  const cx = mx - sign * R * nx;
  const cz = mz - sign * R * nz;

  const ang = (x: number, z: number) => Math.atan2(z - cz, x - cx);
  // The rendered endpoints sit |arcHeight| back from the stored chord.
  const s0 = { x: sx - sign * h * nx, z: sz - sign * h * nz };
  const s1 = { x: ex - sign * h * nx, z: ez - sign * h * nz };
  const apex = { x: mx, z: mz };

  const a0 = ang(s0.x, s0.z);
  const a1 = ang(s1.x, s1.z);
  const aApex = ang(apex.x, apex.z);

  // Sweep from a0 to a1 the way that passes through the apex.
  const norm = (a: number) => {
    let v = a;
    while (v <= -Math.PI) v += Math.PI * 2;
    while (v > Math.PI) v -= Math.PI * 2;
    return v;
  };
  const ccwTo = norm(a1 - a0);
  const ccwApex = norm(aApex - a0);
  const sweep = ccwApex >= 0 && ccwApex <= ccwTo ? ccwTo : ccwTo - Math.PI * 2;

  return { cx, cz, r: R, a0, a1, sweep, sign, sagitta: h, chord: L };
}

/** Point on a circle of radius `radius` at angle `a`. */
export function arcPointAt(arc: { cx: number; cz: number }, radius: number, a: number): { x: number; z: number } {
  return { x: arc.cx + Math.cos(a) * radius, z: arc.cz + Math.sin(a) * radius };
}

/**
 * The two wall faces as sampled polylines: index 0 is the +t/2 side (right of
 * the directed chord), index 1 the -t/2 side. Sampling follows the arc, so a
 * caller that has to break the face at an opening can interpolate along it.
 */
export function arcWallFaces(
  arc: ArcWallArc,
  thickness: number,
  segments = 24,
): { right: { x: number; z: number }[]; left: { x: number; z: number }[] } {
  const half = Math.max(0.001, thickness) / 2;
  const n = Math.max(2, Math.ceil(segments));
  const right: { x: number; z: number }[] = [];
  const left: { x: number; z: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const a = arc.a0 + (arc.sweep * i) / n;
    // The bulge direction is +sign * normal, and the circle centre sits on the
    // opposite side, so "outward" (away from the centre) is the bulge side.
    right.push(arcPointAt(arc, arc.r + arc.sign * half, a));
    left.push(arcPointAt(arc, arc.r - arc.sign * half, a));
  }
  return { right, left };
}

/** Closed outline of the curved wall footprint, for the plan poché fill. */
export function arcWallOutline(arc: ArcWallArc, thickness: number, segments = 24): [number, number][] {
  const { right, left } = arcWallFaces(arc, thickness, segments);
  return [
    ...right.map((p) => [p.x, p.z] as [number, number]),
    ...left.slice().reverse().map((p) => [p.x, p.z] as [number, number]),
  ];
}

/** Angles of the two face arcs, ready for a plan arc entity. */
export function arcWallFaceArcs(arc: ArcWallArc, thickness: number): { r: number; a0: number; a1: number }[] {
  const half = Math.max(0.001, thickness) / 2;
  return [
    { r: arc.r + arc.sign * half, a0: arc.a0, a1: arc.a1 },
    { r: arc.r - arc.sign * half, a0: arc.a0, a1: arc.a1 },
  ];
}
