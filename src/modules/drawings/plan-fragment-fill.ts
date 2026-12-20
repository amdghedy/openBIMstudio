/**
 * Cut-plane poché for imported models — the fill an IFC wall needs to read as a
 * solid in a floor plan.
 *
 * The plan generator reads authored elements as parametric footprints, so it can
 * fill them directly (plan-poche.ts). An imported model is only triangles, and
 * the fragments path used to emit every triangle edge inside the cut band: a
 * wireframe of the element's own triangulation with a white interior. This
 * module turns those triangles into what a cut wall shows in Revit — the
 * cross-section loop at the cut plane, filled with the poché — plus the
 * footprint of any triangle that sits wholly inside the band.
 *
 * Pure module: no DOM, no ctx, no three.js — compiled and unit-tested directly
 * by tests/plan-fragment-fill.test.cjs.
 *
 * Triangles are world-space `[x,y,z, x,y,z, x,y,z]`, the shape
 * `src/modules/clash/geometry.ts` `getElementTriangles` returns.
 *
 * Loops are chained per element by the caller, never across elements, so two
 * touching walls stay two filled shapes instead of merging into one blob.
 */

export interface FragmentCutOptions {
  /** Cut plane elevation, world Y in metres. */
  cutY: number;
  /** Lowest elevation the plan can see. */
  bandLow: number;
  /** Highest elevation the plan can see. */
  bandHigh: number;
}

export interface FragmentCutResult {
  /** Closed polygons in world XZ, ready for PlanFill.points. */
  fills: Array<Array<[number, number]>>;
  /** Loop boundary as [x1,z1,x2,z2] — the outline the fill sits under. */
  outline: Array<[number, number, number, number]>;
  /** Triangles that crossed the cut plane. */
  crossed: number;
  /** Triangles wholly inside the band that contributed a footprint. */
  inside: number;
  /** Chains that did not close — the caller falls back to the raw edges. */
  openChains: number;
  /** Cut segments shorter than the plan minimum, kept for the walk and never drawn. */
  slivers: number;
}

const ROUND = 1000; // 1 mm endpoint dedup, same as the generator
const MIN_LEN = 0.005; // 5 mm — drop slivers
const MIN_AREA = 1e-4; // 1 cm² — a degenerate loop is not a cut solid

/**
 * IFC categories that describe a volume or a void, never construction.
 *
 * A space's cross-section at the cut plane is the whole room, so treating it as
 * a cut solid filled the plan plate on every real building: on duplex-a the six
 * largest poche polygons matched its six IfcSpace boxes, and duplex-mep has 42
 * spaces with no walls, slabs or coverings at all and still filled. The walls
 * only fixture could never show it.
 */
const NON_CONSTRUCTION_CATEGORIES = new Set([
  "IFCSPACE", "IFCSPATIALZONE", "IFCSPATIALELEMENT", "IFCOPENINGELEMENT",
]);

export function isNonConstructionCategory(category: string): boolean {
  return NON_CONSTRUCTION_CATEGORIES.has(String(category ?? "").trim().toUpperCase());
}

const key = (x: number, z: number) => `${Math.round(x * ROUND)},${Math.round(z * ROUND)}`;

function ringArea(pts: Array<[number, number]>): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

/**
 * Drop vertices that sit on the straight line between their neighbours. A face
 * diagonal meeting the cut line leaves one behind, and a poché polygon has no
 * use for it: the fill and its outline are the same shape either way, with
 * fewer points and no visible vertex.
 */
function simplifyRing(pts: Array<[number, number]>): Array<[number, number]> {
  if (pts.length < 4) return pts;
  const out: Array<[number, number]> = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[(i - 1 + pts.length) % pts.length];
    const b = pts[i];
    const c = pts[(i + 1) % pts.length];
    const abx = b[0] - a[0], abz = b[1] - a[1];
    const bcx = c[0] - b[0], bcz = c[1] - b[1];
    const lab = Math.hypot(abx, abz), lbc = Math.hypot(bcx, bcz);
    if (lab < 1e-9 || lbc < 1e-9) continue;
    const sin = Math.abs(abx * bcz - abz * bcx) / (lab * lbc);
    const dot = (abx * bcx + abz * bcz) / (lab * lbc);
    // Collinear and continuing the same way: not a corner.
    if (sin < 1e-3 && dot > 0) continue;
    out.push(b);
  }
  return out.length >= 3 ? out : pts;
}

const SIG_QUANT = 1000; // 1 mm, the same grid the loop chaining uses
const SIG_STRIDE_ABOVE = 200000; // triangles; above this the hash strides

/**
 * Identity of a triangle set — used by the plan to recognise the case where a
 * merged mesh carries no per-element index ranges and `getElementTriangles`
 * therefore returns the whole mesh for *every* item id. Without this the plan
 * chains and fills the same geometry once per item, which multiplies both the
 * work and the emitted poche by the item count.
 *
 * A triangle count alone would be wrong: two different elements can hold the
 * same number of triangles. So the signature is a 64-bit FNV-1a hash over the
 * quantised vertex data (1 mm grid), with the count and the stride mixed in and
 * the last triangle always hashed so a strided set cannot collide on its tail.
 * The vertex data is hashed rather than the index range because the caller has
 * no range to hash: the whole point of the guard is the case where ranges are
 * missing. Very large sets hash every k-th triangle, which keeps the cost the
 * same order as the chaining pass that follows it.
 */
export interface ProjectedEdge {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

/**
 * Project triangles onto the plan (XZ) and keep only the edges that bound the
 * projected surface.
 *
 * An edge used by two triangles is interior to a face: it is how the face was
 * tessellated, not a line in the building. Stroking every edge drew a diagonal
 * across every bay of every wall and a second outline beside every member, which
 * reads as a mesh preview rather than a drawing. An edge used an odd number of
 * times is a boundary, and only boundaries are drawn.
 *
 * Coordinates are quantised to the millimetre, the same resolution the plan
 * dedupes at, so two triangles that meet along a shared edge key to one edge.
 */
export function projectedBoundaryEdges(
  tris: ArrayLike<ArrayLike<number>> | null | undefined,
  accept?: (tri: ArrayLike<number>) => boolean,
): { boundary: ProjectedEdge[]; interior: number; degenerate: number; duplicate: number } {
  const q = (v: number) => Math.round(v * 1000);
  // Counted in 3D, drawn in 2D. Two triangles share an edge only when they
  // share both its ends in space; counting the projection instead would treat a
  // wall face's bottom edge and its diagonal as the same line (both collapse to
  // the same segment on the plan) and drop the outline the drawing needs.
  const counts = new Map<string, { edge: ProjectedEdge; count: number }>();
  const list = tris ?? [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t || t.length < 9) continue;
    if (accept && !accept(t)) continue;
    for (let e = 0; e < 3; e++) {
      const j = (e + 1) % 3;
      const ka = `${q(t[e * 3])},${q(t[e * 3 + 1])},${q(t[e * 3 + 2])}`;
      const kb = `${q(t[j * 3])},${q(t[j * 3 + 1])},${q(t[j * 3 + 2])}`;
      if (ka === kb) continue;
      const key = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const rec = counts.get(key);
      if (rec) rec.count++;
      else {
        counts.set(key, {
          edge: { x1: t[e * 3], z1: t[e * 3 + 2], x2: t[j * 3], z2: t[j * 3 + 2] },
          count: 1,
        });
      }
    }
  }
  const boundary: ProjectedEdge[] = [];
  let interior = 0;
  let degenerate = 0;
  let duplicate = 0;
  const drawn = new Set<string>();
  for (const rec of counts.values()) {
    if (rec.count % 2 === 0) {
      interior++;
      continue;
    }
    const e = rec.edge;
    // A vertical edge is a boundary of its own face, but it projects onto a
    // single point: it cannot draw anything, and on a real model it was more
    // than half the drawn elements (224 of 373 on duplex-a). Counted, dropped.
    if (Math.hypot(e.x2 - e.x1, e.z2 - e.z1) < MIN_LEN) {
      degenerate++;
      continue;
    }
    // The top and bottom edge of one tall face project onto the same line, and
    // so do the two faces of a wall: the drawing needs one line, not two.
    const k1 = `${q(e.x1)},${q(e.z1)},${q(e.x2)},${q(e.z2)}`;
    const k2 = `${q(e.x2)},${q(e.z2)},${q(e.x1)},${q(e.z1)}`;
    const k = k1 < k2 ? k1 : k2;
    if (drawn.has(k)) {
      duplicate++;
      continue;
    }
    drawn.add(k);
    boundary.push(e);
  }
  return { boundary, interior, degenerate, duplicate };
}

/**
 * Drop cut segments that fall inside a poché fill.
 *
 * Two bands meeting at a junction each draw their own cross-section outline, and
 * the part of one band's outline that runs through the other band's fill is not
 * a line in the drawing: it is what made the junction read as a small
 * checkerboard. An edge whose midpoint is strictly inside a fill is covered by
 * that fill, so it goes; an edge on the fill's own boundary is kept, which
 * leaves the union outline.
 */
export function dropSegmentsInsideFills<T extends { x1: number; z1: number; x2: number; z2: number; kind?: string }>(
  segments: T[],
  fills: Array<{ points: Array<[number, number]> }>,
  kind = "cut",
): { kept: T[]; dropped: number } {
  if (!fills.length) return { kept: segments, dropped: 0 };
  // A point exactly on a polygon edge counts as inside for the ray test, so an
  // edge that lies on the fill's own boundary is recognised first and kept.
  const onBoundary = (x: number, z: number, pts: Array<[number, number]>): boolean => {
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const ax = pts[j][0], az = pts[j][1], bx = pts[i][0], bz = pts[i][1];
      const dx = bx - ax, dz = bz - az;
      const len2 = dx * dx + dz * dz;
      if (len2 < 1e-12) continue;
      let t = ((x - ax) * dx + (z - az) * dz) / len2;
      t = Math.max(0, Math.min(1, t));
      const px = ax + t * dx, pz = az + t * dz;
      if (Math.hypot(x - px, z - pz) < 1e-6) return true;
    }
    return false;
  };
  const inside = (x: number, z: number): boolean => {
    for (const f of fills) {
      const pts = f.points;
      if (!pts || pts.length < 3) continue;
      if (onBoundary(x, z, pts)) return false;
      let hit = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i][0], zi = pts[i][1];
        const xj = pts[j][0], zj = pts[j][1];
        if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
      }
      if (hit) return true;
    }
    return false;
  };
  const kept: T[] = [];
  let dropped = 0;
  for (const s of segments) {
    if (s.kind === kind && inside((s.x1 + s.x2) / 2, (s.z1 + s.z2) / 2)) {
      dropped++;
      continue;
    }
    kept.push(s);
  }
  return { kept, dropped };
}

/**
 * Join touching outline segments into runs and stroke each run once.
 *
 * Two elements that meet draw their own outlines, and where one element's edge
 * ends at the next element's edge the two strokes meet at a point rather than
 * continuing: at plotting scale that is a hairline break in a line that should
 * be one line. Segments whose ends coincide (within `tol`) and that continue in
 * the same direction become one segment, so the run is stroked once.
 *
 * A turn is not merged - a corner stays two segments sharing their exact end,
 * which is what a plan shows - and segments of another layer are left alone.
 */
export function joinOutlineSegments<T extends { x1: number; z1: number; x2: number; z2: number; kind?: string }>(
  segments: T[],
  kind = "cut",
  tol = 0.002,
  // Wave 4: segments join only within the same key (the plan
  // generator passes the VG stamp), so a merged stroke never
  // inherits another element's halftone/colour/opacity.
  keyOf?: (seg: T) => string,
): { segments: T[]; joined: number } {
  const mine: T[] = [];
  const others: T[] = [];
  for (const s of segments) (s.kind === kind ? mine : others).push(s);
  if (mine.length < 2) return { segments, joined: 0 };

  const key = (x: number, z: number) => `${Math.round(x / tol)},${Math.round(z / tol)}`;
  // Directed runs: each segment consumed at most once.
  const used = new Array(mine.length).fill(false);
  const at = new Map<string, number[]>();
  for (let i = 0; i < mine.length; i++) {
    for (const k of [key(mine[i].x1, mine[i].z1), key(mine[i].x2, mine[i].z2)]) {
      const arr = at.get(k);
      if (arr) arr.push(i);
      else at.set(k, [i]);
    }
  }
  const len = (s: T) => Math.hypot(s.x2 - s.x1, s.z2 - s.z1);
  const collinear = (a: T, b: T, ax: number, az: number): boolean => {
    const a1 = Math.atan2(a.z2 - a.z1, a.x2 - a.x1);
    // b's direction, pointing away from the shared point
    const bx = Math.abs(b.x1 - ax) < tol && Math.abs(b.z1 - az) < tol ? b.x2 : b.x1;
    const bz = Math.abs(b.x1 - ax) < tol && Math.abs(b.z1 - az) < tol ? b.z2 : b.z1;
    const a2 = Math.atan2(bz - az, bx - ax);
    let d = Math.abs(a1 - a2) % (Math.PI * 2);
    if (d > Math.PI) d = Math.PI * 2 - d;
    return d < 0.01 || Math.abs(d - Math.PI) < 0.01;
  };

  const out: T[] = [];
  let joined = 0;
  for (let i = 0; i < mine.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    let cur = { ...mine[i] };
    // Extend forward from the current end, then backward from the start.
    for (let guard = 0; guard < 512; guard++) {
      const k = key(cur.x2, cur.z2);
      const cands = (at.get(k) ?? []).filter((j) => !used[j]
        && collinear(cur, mine[j], cur.x2, cur.z2)
        && (!keyOf || keyOf(mine[j]) === keyOf(cur as T)));
      if (!cands.length) break;
      const j = cands.sort((a2, b2) => len(mine[b2]) - len(mine[a2]))[0];
      const seg = mine[j];
      const fromStart = Math.abs(seg.x1 - cur.x2) < tol && Math.abs(seg.z1 - cur.z2) < tol;
      cur = { ...cur, x2: fromStart ? seg.x2 : seg.x1, z2: fromStart ? seg.z2 : seg.z1 };
      used[j] = true;
      joined++;
    }
    for (let guard = 0; guard < 512; guard++) {
      const k = key(cur.x1, cur.z1);
      const cands = (at.get(k) ?? []).filter((j) => !used[j]
        && collinear(cur, mine[j], cur.x1, cur.z1)
        && (!keyOf || keyOf(mine[j]) === keyOf(cur as T)));
      if (!cands.length) break;
      const j = cands[0];
      const seg = mine[j];
      const fromStart = Math.abs(seg.x1 - cur.x1) < tol && Math.abs(seg.z1 - cur.z1) < tol;
      cur = { ...cur, x1: fromStart ? seg.x2 : seg.x1, z1: fromStart ? seg.z2 : seg.z1 };
      used[j] = true;
      joined++;
    }
    out.push(cur as T);
  }
  return { segments: [...others, ...out], joined };
}

export function triSetSignature(tris: ArrayLike<ArrayLike<number>> | null | undefined): string {
  const n = tris ? tris.length : 0;
  if (!n) return "0:1:0";
  const stride = n > SIG_STRIDE_ABOVE ? Math.ceil(n / SIG_STRIDE_ABOVE) : 1;
  let h = 0x811c9dc5 >>> 0;
  const mix = (v: number) => {
    const q = Math.round((Number.isFinite(v) ? v : 0) * SIG_QUANT) | 0;
    for (let s = 0; s < 32; s += 8) {
      h ^= (q >>> s) & 0xff;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  };
  for (let i = 0; i < n; i += stride) {
    const t = tris![i];
    if (!t) continue;
    for (let k = 0; k < 9; k++) mix(t[k] as number);
  }
  const last = tris![n - 1];
  if (last) for (let k = 0; k < 9; k++) mix(last[k] as number);
  return `${n}:${stride}:${h.toString(16)}`;
}

export function fragmentCutFills(
  tris: ArrayLike<ArrayLike<number>> | null | undefined,
  opts: FragmentCutOptions,
): FragmentCutResult {
  const res: FragmentCutResult = { fills: [], outline: [], crossed: 0, inside: 0, openChains: 0, slivers: 0 };
  if (!tris || !tris.length) return res;
  const { cutY, bandLow, bandHigh } = opts;

  const segs: number[][] = [];

  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    if (!t || t.length < 9) continue;
    const y0 = t[1], y1 = t[4], y2 = t[7];
    const minY = Math.min(y0, y1, y2);
    const maxY = Math.max(y0, y1, y2);
    if (maxY < bandLow || minY > bandHigh) continue;

    if (minY < cutY && maxY > cutY) {
      res.crossed++;
      // Where this triangle meets the horizontal cut plane: the two edges whose
      // endpoints straddle it each give one point.
      const px: number[] = [];
      const pz: number[] = [];
      for (let e = 0; e < 3; e++) {
        const a = e * 3;
        const b = ((e + 1) % 3) * 3;
        const ya = t[a + 1];
        const yb = t[b + 1];
        if (ya === yb) continue; // edge lies in the plane: the other edges carry it
        if ((ya < cutY && yb < cutY) || (ya > cutY && yb > cutY)) continue;
        const f = (cutY - ya) / (yb - ya);
        if (f < 0 || f > 1) continue;
        px.push(t[a] + (t[b] - t[a]) * f);
        pz.push(t[a + 2] + (t[b + 2] - t[a + 2]) * f);
      }
      if (px.length >= 2) {
        const x1 = px[0], z1 = pz[0], x2 = px[1], z2 = pz[1];
        // A sliver still has to take part in the walk. Dropping it here broke
        // the loop it belonged to, and the element then fell back to the sparse
        // projected outline: 64 of 104 elements on duplex-a never closed a
        // chain. It is counted, and the outline emission skips it so it is
        // never drawn.
        if (Math.hypot(x2 - x1, z2 - z1) < MIN_LEN) res.slivers++;
        segs.push([x1, z1, x2, z2]);
      }
      continue;
    }

    // Wholly inside the band (a floor slab, a ceiling, a low wall, a sill): the
    // cut plane does not pass through it, so it is a projected body in this
    // plan, not a cut solid. It used to fill from its own footprint here, and
    // on a real building that is the whole floor plate: every slab, covering
    // and piece of furniture inside the band filled the plan solid, which is
    // exactly what the fixture could never show, because it is walls only. The
    // caller draws these elements from their projected boundary edges instead.
    if (minY >= bandLow && maxY <= bandHigh) res.inside++;
  }

  // Nothing meets the cut plane: this element is a projected body, not a cut
  // solid, so it contributes no poché. The caller keeps its outline.
  if (!segs.length) return res;

  // Endpoint → segment indices, so a chain walk is a lookup rather than a scan.
  const buckets = new Map<string, number[]>();
  const addBucket = (k: string, i: number) => {
    const list = buckets.get(k);
    if (list) list.push(i);
    else buckets.set(k, [i]);
  };
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    addBucket(key(s[0], s[1]), i);
    addBucket(key(s[2], s[3]), i);
  }

  const used = new Uint8Array(segs.length);
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const s = segs[i];
    const startKey = key(s[0], s[1]);
    let curKey = key(s[2], s[3]);
    const pts: Array<[number, number]> = [[s[0], s[1]], [s[2], s[3]]];
    let closed = false;
    // Bounded by the segment count: a chain never visits a segment twice.
    for (let guard = segs.length + 2; guard > 0; guard--) {
      if (curKey === startKey) {
        closed = true;
        break;
      }
      // Where a triangulation puts several segments on one vertex (the point
      // where a face diagonal meets the cut line, or two faces of a corner),
      // follow the straightest continuation. Picking the first unused segment
      // would close a sub-ring and split one wall into two fills.
      const cands = buckets.get(curKey) ?? [];
      const prev = pts[pts.length - 1];
      const inX = prev[0] - pts[pts.length - 2][0];
      const inZ = prev[1] - pts[pts.length - 2][1];
      const inLen = Math.hypot(inX, inZ) || 1;
      let next = -1;
      let bestDot = -Infinity;
      for (let c = 0; c < cands.length; c++) {
        const j = cands[c];
        if (used[j]) continue;
        const s3 = segs[j];
        const otherX = key(s3[0], s3[1]) === curKey ? s3[2] : s3[0];
        const otherZ = key(s3[0], s3[1]) === curKey ? s3[3] : s3[1];
        const outX = otherX - prev[0];
        const outZ = otherZ - prev[1];
        const outLen = Math.hypot(outX, outZ) || 1;
        const dot = (inX * outX + inZ * outZ) / (inLen * outLen);
        if (dot > bestDot) {
          bestDot = dot;
          next = j;
        }
      }
      if (next < 0) break;
      used[next] = 1;
      const s2 = segs[next];
      if (key(s2[0], s2[1]) === curKey) {
        pts.push([s2[2], s2[3]]);
        curKey = key(s2[2], s2[3]);
      } else {
        pts.push([s2[0], s2[1]]);
        curKey = key(s2[0], s2[1]);
      }
    }
    if (!closed) {
      // Dirty triangulation: the caller keeps the raw edges for this element
      // rather than filling a shape that is not there.
      res.openChains++;
      continue;
    }
    if (pts.length < 3 || ringArea(pts) < MIN_AREA) continue;
    // The walk closes by pushing the vertex it started from; a polygon does not
    // repeat its first point, and a duplicate makes the simplifier drop corners.
    if (pts.length > 3 && key(pts[0][0], pts[0][1]) === key(pts[pts.length - 1][0], pts[pts.length - 1][1])) {
      pts.pop();
    }
    const ring = simplifyRing(pts);
    if (ring.length < 3 || ringArea(ring) < MIN_AREA) continue;
    res.fills.push(ring);
    for (let p = 0; p < ring.length; p++) {
      const a = ring[p];
      const b = ring[(p + 1) % ring.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < MIN_LEN) continue;
      res.outline.push([a[0], a[1], b[0], b[1]]);
    }
  }

  return res;
}
