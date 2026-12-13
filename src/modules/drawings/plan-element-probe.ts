/**
 * Per-element geometry for the plan outline diagnostic.
 *
 * `getElementTriangles` (modules/clash/geometry.ts) falls back to "this element
 * is the whole mesh" when a fragments tile carries no per-element id ranges, so
 * every item id of a merged tile gets the tile's entire triangulation. The plan
 * generator guards against that (`modelHasItemRanges` plus a geometry-signature
 * dedupe, see plan-generator.ts); a diagnostic that does not guard reports the
 * same numbers under every id it is asked about, which reads as "all elements
 * behave identically" and is worse than no answer at all.
 *
 * So this probe never hands back whole-mesh triangles as one element's geometry.
 * When the model has no ranges it says `source: "none"` and the caller asks the
 * model's own geometry API instead. It also hashes the triangles it did use, so
 * two ids that return the same data are visible in the diagnostic output rather
 * than hidden behind identical counts.
 */
import { getElementTrianglesExact, modelHasItemRanges } from "../clash/geometry";

export type ElementProbeSource = "ranges" | "none";

export interface ElementTrianglesProbe {
  /** This element's own triangles, or null when the model cannot give them. */
  tris: Float32Array[] | null;
  /** "ranges" = per-element triangles; "none" = the model has no per-element ranges. */
  source: ElementProbeSource;
  /** Stable hash of the triangle data, or null when there are no triangles. */
  signature: string | null;
}

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 16777619;

/**
 * Signature over the triangle data on a 1 mm grid.
 *
 * Two elements that differ only by sub-millimetre noise hash the same, which is
 * what a signature is for; two elements with different geometry do not. The
 * triangle count and a second rolling hash are mixed in so a repeated answer
 * cannot hide behind a collision on one of them.
 */
export function triangleSignature(tris: ArrayLike<Float32Array> | null | undefined): string | null {
  if (!tris || !tris.length) return null;
  let h1 = FNV_OFFSET >>> 0;
  let h2 = FNV_PRIME >>> 0;
  let n = 0;
  const q = (v: number) => (Number.isFinite(v) ? Math.round(v * 1000) | 0 : 0);
  for (let i = 0; i < tris.length; i++) {
    const t = tris[i];
    if (!t || t.length < 9) continue;
    n++;
    for (let k = 0; k < 9; k++) {
      const v = q(t[k]) | 0;
      h1 = (h1 ^ (v & 0xff)) >>> 0;
      h1 = Math.imul(h1, FNV_PRIME) >>> 0;
      h1 = (h1 ^ ((v >>> 8) & 0xff)) >>> 0;
      h1 = Math.imul(h1, FNV_PRIME) >>> 0;
      h1 = (h1 ^ ((v >>> 16) & 0xff)) >>> 0;
      h1 = Math.imul(h1, FNV_PRIME) >>> 0;
      h2 = (h2 + v) >>> 0;
      h2 = Math.imul(h2, 2246822519) >>> 0;
      h2 ^= h2 >>> 13;
    }
  }
  if (!n) return null;
  return `${n.toString(16)}-${h1.toString(16)}-${(h2 >>> 0).toString(16)}`;
}

/**
 * One element's triangles, or an honest "the model cannot answer that".
 *
 * `modelHasItemRanges` is the guard: without ranges the merged tile's triangles
 * are not this element's, so returning them would be the exact lie the plan
 * generator already protects itself from.
 */
export function probeElementTriangles(modelObj: any, localId: number): ElementTrianglesProbe {
  if (!modelObj || !Number.isFinite(localId)) return { tris: null, source: "none", signature: null };
  if (!modelHasItemRanges(modelObj)) return { tris: null, source: "none", signature: null };
  let tris: Float32Array[] | null = null;
  try {
    tris = getElementTrianglesExact(modelObj, localId) as unknown as Float32Array[] | null;
  } catch {
    tris = null;
  }
  if (!tris || !tris.length) return { tris: null, source: "none", signature: null };
  return { tris, source: "ranges", signature: triangleSignature(tris) };
}
