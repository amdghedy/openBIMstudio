/**
 * Slab measurement: the plan area of a slab and its volume.
 *
 * A slab is an authored element whose params carry a closed plan polygon
 * (`params.polygon`, metres, x/z) and a `thickness` (metres). Area is the
 * polygon's own area; volume is that area times the thickness.
 *
 * The area is the OUTER BOUNDARY of the polygon. Openings modelled as separate
 * elements (an `opening` on the slab) are not subtracted here, so a reply that
 * quotes these numbers has to say so rather than let the reader assume a net
 * area.
 *
 * Pure: no DOM, no store, no units formatting. The caller formats.
 */

/** A plan point, as authored elements store them: [x, z] in metres. */
export type PlanPoint = [number, number] | { x: number; z: number } | number[];

export interface SlabLike {
  id?: string;
  name?: string;
  type?: string;
  params?: { polygon?: PlanPoint[]; thickness?: number };
}

function xy(p: PlanPoint): { x: number; z: number } | null {
  if (Array.isArray(p)) {
    const x = Number(p[0]);
    const z = Number(p[1]);
    return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
  }
  if (p && typeof p === "object") {
    const any = p as { x?: unknown; z?: unknown; y?: unknown };
    const x = Number(any.x);
    const z = Number(any.z ?? any.y);
    return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
  }
  return null;
}

/**
 * The area of a closed plan polygon in square metres, by the shoelace formula.
 * Points are taken in order; the result is always positive. Fewer than three
 * usable points is 0, not an error, so a caller can say "cannot be measured"
 * instead of inventing a number.
 */
export function polygonAreaM2(points: readonly PlanPoint[] | undefined): number {
  if (!points || points.length < 3) return 0;
  const pts = points.map(xy).filter((p): p is { x: number; z: number } => !!p);
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return Math.abs(sum) / 2;
}

/** Footprint area of a slab in square metres. */
export function slabAreaM2(slab: SlabLike | null | undefined): number {
  return polygonAreaM2(slab?.params?.polygon);
}

/** Total volume of a slab in cubic metres: footprint area times thickness. */
export function slabVolumeM3(slab: SlabLike | null | undefined): number {
  const area = slabAreaM2(slab);
  const t = Number(slab?.params?.thickness ?? 0);
  if (!Number.isFinite(t) || t <= 0) return 0;
  return area * t;
}

export interface SlabMatch {
  slab: SlabLike;
  /** How the slab was matched, so the reply can name it: id, exact name, or part of the name. */
  how: "id" | "exact-name" | "partial-name" | "only-slab";
}

/**
 * Find the slab a request means. By id first, then by exact name (case
 * insensitive), then by a name the request contains, and finally - only when
 * the project holds exactly one slab - that slab. No match returns null with
 * the names that are available, so the reply can list them.
 */
export function findSlab(elements: readonly SlabLike[], want: { id?: string; name?: string }): { match: SlabMatch | null; slabs: SlabLike[] } {
  const slabs = (elements ?? []).filter((e) => e && (e.type === "slab" || (!e.type && e.params?.polygon)));
  const id = String(want.id ?? "").trim();
  if (id) {
    const byId = slabs.find((s) => String(s.id ?? "") === id);
    return { match: byId ? { slab: byId, how: "id" } : null, slabs };
  }
  const name = String(want.name ?? "").trim().toLowerCase();
  if (name) {
    const exact = slabs.find((s) => String(s.name ?? "").trim().toLowerCase() === name);
    if (exact) return { match: { slab: exact, how: "exact-name" }, slabs };
    const partial = slabs.filter((s) => String(s.name ?? "").toLowerCase().includes(name));
    if (partial.length === 1) return { match: { slab: partial[0], how: "partial-name" }, slabs };
    // Two or more share the name: refuse rather than pick one silently.
    return { match: null, slabs };
  }
  if (slabs.length === 1) return { match: { slab: slabs[0], how: "only-slab" }, slabs };
  return { match: null, slabs };
}
