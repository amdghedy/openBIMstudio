/**
 * TRACE geometry: a filled band of a given width through the picked points.
 *
 * AutoCAD's TRACE draws a solid band with square ends, and its width is set
 * before the points are picked. This module is the geometry only: given a
 * polyline path and a width, it returns the closed polygon that outlines the
 * band, so the caller can emit one filled entity and DXF/DWG carries it like
 * any other closed polyline with a solid hatch.
 *
 * The offset is a miter offset: each vertex is pushed along the average of its
 * two segment normals, scaled so both edges stay exactly half a width from
 * their segment. A near-180-degree turn would push a miter out to infinity, so
 * the miter length is capped at four widths (the same clamp most CAD kernels
 * use); past that the corner is beveled by the cap rather than spiking.
 */

export type Pt = { x: number; y: number };

const MITER_LIMIT = 4;

/** Per-vertex unit normals (left side of the path). */
export function vertexNormals(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = i > 0 ? pts[i - 1] : null;
    const next = i < n - 1 ? pts[i + 1] : null;
    const normals: Pt[] = [];
    if (prev) normals.push(segNormal(prev, pts[i]));
    if (next) normals.push(segNormal(pts[i], next));
    if (!normals.length) {
      out.push({ x: 0, y: 1 });
      continue;
    }
    let nx = 0;
    let ny = 0;
    for (const q of normals) {
      nx += q.x;
      ny += q.y;
    }
    const len = Math.hypot(nx, ny);
    if (len < 1e-9) {
      // A doubling-back path: fall back to the incoming segment's normal so
      // the band does not collapse to a point.
      out.push(normals[0]);
      continue;
    }
    out.push({ x: nx / len, y: ny / len });
  }
  return out;
}

function segNormal(a: Pt, b: Pt): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-12) return { x: 0, y: 1 };
  return { x: -dy / len, y: dx / len };
}

/**
 * Miter length at a vertex, measured along the (positive) vertex normal.
 * Both edges of the band use the same length, so the two offsets stay
 * symmetric through a corner - computing it separately from a negated normal
 * would read the turn as its supplement and drop the miter on one side.
 */
function miterScale(pts: Pt[], i: number, normal: Pt, half: number): number {
  const n = pts.length;
  if (i <= 0 || i >= n - 1) return half;
  const a = segNormal(pts[i - 1], pts[i]);
  const cosHalf = a.x * normal.x + a.y * normal.y; // cos of half the turn
  if (cosHalf <= 1e-6) return half;
  return Math.min(half / cosHalf, half * MITER_LIMIT);
}

/**
 * The closed outline of a TRACE band: one edge forward, the other back.
 * Returns [] when the path is shorter than two distinct points or the width
 * is not positive.
 */
export function traceBand(pts: Pt[], width: number): Pt[] {
  const path = dedupe(pts);
  if (path.length < 2 || !(width > 0)) return [];
  const half = width / 2;
  const normals = vertexNormals(path);
  const left: Pt[] = [];
  const right: Pt[] = [];
  for (let i = 0; i < path.length; i++) {
    const n = normals[i];
    const scale = miterScale(path, i, n, half);
    left.push({ x: path[i].x + n.x * scale, y: path[i].y + n.y * scale });
    right.push({ x: path[i].x - n.x * scale, y: path[i].y - n.y * scale });
  }
  return [...left, ...right.reverse()];
}

/** Area of a closed polygon (positive for a counter-clockwise ring). */
export function polygonArea(pts: Pt[]): number {
  if (pts.length < 3) return 0;
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function dedupe(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1e-9) out.push({ x: p.x, y: p.y });
  }
  return out;
}
