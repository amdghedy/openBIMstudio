/**
 * type-specs.ts
 *
 * A creator family built from a catalogue sheet has one type per size, and each
 * size carries its own product spec: its own width/depth/height and its own
 * sheet source lines. `creatorSpec` on the family holds one spec, which is
 * enough for a one-size family and not enough for a sheet with eight columns.
 *
 * These two functions are the whole round trip: what to store next to the
 * family, and how to read it back in the family's own type order. They are
 * pure, so the round trip is testable without the library store.
 */
import type { ProductSpec } from "./build";

/** One "this value came from the sheet" line, as the panel shows it. */
export interface TypeProvRow { param: string; valueM: number; source: string }

/** Per-type data stored on a multi-size creator family, keyed by type id. */
export interface StoredTypeSpecs {
  specs: Record<string, Record<string, unknown>>;
  prov?: Record<string, TypeProvRow[]>;
}

export interface RestoredTypeSpecs {
  /** The specs in the family's own type order. */
  ordered: ProductSpec[];
  /** One label per spec: the family's type names, in the same order. */
  labels: string[];
  byType: Map<string, ProductSpec>;
  provByType: Map<string, TypeProvRow[]>;
}

/**
 * What to store with a family, or null when there is nothing extra to store:
 * one type (the single `creatorSpec` already covers it) or a map that does not
 * cover every type. A half map is worse than none, because reopening it would
 * silently give some types another type's size.
 */
export function storeTypeSpecs(
  types: Array<{ id: string }>,
  specs: Map<string, ProductSpec>,
  prov?: Map<string, TypeProvRow[]>,
): StoredTypeSpecs | null {
  if (types.length < 2) return null;
  const out: StoredTypeSpecs = { specs: {} };
  for (const ty of types) {
    const sp = specs.get(ty.id);
    if (!sp) return null;
    out.specs[ty.id] = JSON.parse(JSON.stringify(sp)) as Record<string, unknown>;
  }
  if (prov && types.every((ty) => prov.has(ty.id))) {
    const p: Record<string, TypeProvRow[]> = {};
    for (const ty of types) p[ty.id] = (prov.get(ty.id) ?? []).map((r) => ({ ...r }));
    out.prov = p;
  }
  return out;
}

/**
 * The stored specs in the family's type order, with the family's own type names
 * as labels. Null when the family has fewer than two types or the stored map
 * does not cover every type; the caller then keeps the single-size result.
 */
export function restoreTypeSpecs(
  stored: StoredTypeSpecs | null | undefined,
  types: Array<{ id: string; name: string }>,
): RestoredTypeSpecs | null {
  if (!stored || !stored.specs || types.length < 2) return null;
  if (!types.every((ty) => stored.specs[ty.id])) return null;
  const ordered = types.map((ty) => JSON.parse(JSON.stringify(stored.specs[ty.id])) as ProductSpec);
  return {
    ordered,
    labels: types.map((ty) => ty.name),
    byType: new Map(types.map((ty, i) => [ty.id, ordered[i]] as const)),
    provByType: new Map(types.map((ty) => [ty.id, (stored.prov?.[ty.id] ?? []).map((r) => ({ ...r }))] as const)),
  };
}
