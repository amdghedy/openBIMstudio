/**
 * Per-element world-box cache for authored elements.
 *
 * The expensive part of `authoring.getElementWorldBox(el)` is not the Box3
 * math — it is that it builds a throwaway mesh (`createMesh`), measures it
 * and disposes it, every single call. Rubber-band box selection calls it
 * once per element per gesture, so a project with thousands of authored
 * elements rebuilt thousands of meshes on every selection rectangle.
 *
 * This cache keeps the last computed Box3 per element object, keyed by a
 * serialized signature of the element's own data:
 *
 *   • Any edit — parametric, transform, in-place mutation, undo/redo —
 *     changes the signature, so the next query recomputes. Stale boxes are
 *     impossible by construction: nothing has to remember to invalidate.
 *   • Elements that cannot be serialized bypass the cache entirely and are
 *     always computed fresh (correct first, fast second).
 *   • Lookups are keyed on the element object (WeakMap), so removed
 *     elements' entries are garbage-collected with them — no pruning pass,
 *     no leak.
 *
 * DOM-free by design so the Node benchmark suite can exercise it directly
 * (bench-node.mjs "authored-boxes").
 */
import * as THREE from "three";

export interface AuthoredBoxCacheStats {
  /** Total get() calls. */
  queries: number;
  /** Calls served from the cache (signature unchanged). */
  hits: number;
  /** Calls that (re)built the box (first sight or changed signature). */
  computes: number;
  /** Calls that skipped the cache because the element would not serialize. */
  bypasses: number;
}

/** JSON.stringify that never throws; null means "do not cache this element". */
function signatureOf(el: object): string | null {
  try {
    return JSON.stringify(el) ?? null;
  } catch {
    return null;
  }
}

interface Entry {
  sig: string;
  box: THREE.Box3 | null;
}

export class AuthoredWorldBoxCache<T extends object> {
  private entries = new WeakMap<T, Entry>();
  private readonly _stats: AuthoredBoxCacheStats = {
    queries: 0,
    hits: 0,
    computes: 0,
    bypasses: 0,
  };

  get stats(): Readonly<AuthoredBoxCacheStats> {
    return this._stats;
  }

  resetStats(): void {
    this._stats.queries = 0;
    this._stats.hits = 0;
    this._stats.computes = 0;
    this._stats.bypasses = 0;
  }

  /**
   * World-space AABB of `el`, recomputed only when the element's data
   * changed since the last call. The returned box is shared — callers must
   * treat it as read-only (all current callers only read or union it).
   */
  get(el: T, compute: (el: T) => THREE.Box3 | null): THREE.Box3 | null {
    this._stats.queries++;
    const sig = signatureOf(el);
    if (sig === null) {
      this._stats.bypasses++;
      return compute(el);
    }
    const hit = this.entries.get(el);
    if (hit && hit.sig === sig) {
      this._stats.hits++;
      return hit.box;
    }
    const box = compute(el);
    this.entries.set(el, { sig, box });
    this._stats.computes++;
    return box;
  }

  /** Drop every cached entry (rarely needed — signatures do the work). */
  clear(): void {
    this.entries = new WeakMap();
  }
}
