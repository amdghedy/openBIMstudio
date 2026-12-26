/**
 * Compound objects — annotations the readers explode into ordinary geometry.
 *
 * A MULTILEADER has no entity type of its own in this document model, so both
 * readers flatten one into the pieces native CAD draws: the leader line(s) as
 * open LWPOLYLINEs, the arrowhead as a filled triangle, and the note as TEXT.
 * The pieces are tagged with `meta.mleaderId` (shared by every piece of one
 * callout) and `meta.role` ("leader" / "arrow" / "text"), so the drawing still
 * knows the pieces are one object:
 *
 * - picking any piece picks the whole callout (setSel expands the set);
 * - QSELECT / FILTER / SELECTSIMILAR see the object type MULTILEADER, the name
 *   native CAD uses, instead of the LWPOLYLINE and TEXT the pieces really are;
 * - the Properties panel and the status bar count the callout as one object,
 *   not three, and name it MULTILEADER.
 *
 * The tag is in-memory only: nothing here is written back to DXF or DWG, so a
 * save still carries the flattened geometry exactly as it does today.
 */
import type { DxfEntity } from "../drawings/dxf-types";

/** Object type shown for every piece of a multileader (AutoCAD's own name). */
export const COMPOUND_MULTILEADER = "MULTILEADER";

/** The compound id an entity belongs to, or null when it stands alone. */
export function compoundId(e: DxfEntity | null | undefined): string | null {
  const id = e?.meta?.mleaderId;
  return typeof id === "string" && id ? id : null;
}

/** The object type a user sees and QSELECT matches: MULTILEADER for its pieces. */
export function objectTypeOf(e: DxfEntity): string {
  return compoundId(e) ? COMPOUND_MULTILEADER : e.type;
}

/**
 * Every index belonging to the same compound object as the given indices.
 * Indices outside the entity list are dropped; a lone entity comes back as
 * itself, so this is safe to apply to any selection.
 */
export function expand(entities: DxfEntity[], ids: Iterable<number>): number[] {
  const out = new Set<number>();
  const scanned = new Set<string>();
  for (const i of ids) {
    if (!entities[i]) continue;
    out.add(i);
    const id = compoundId(entities[i]);
    if (!id || scanned.has(id)) continue;
    scanned.add(id);
    for (let k = 0; k < entities.length; k++) {
      if (compoundId(entities[k]) === id) out.add(k);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** One selectable object: a compound callout, or a single entity. */
export interface CompoundUnit {
  /** MULTILEADER for a callout, otherwise the entity's own type. */
  type: string;
  /** The entity indices that make up the object. */
  indices: number[];
}

/**
 * Group a selection into the objects a user counts: one unit per callout, one
 * per ordinary entity. Order follows the selection's index order.
 */
export function units(entities: DxfEntity[], ids: Iterable<number>): CompoundUnit[] {
  const order: CompoundUnit[] = [];
  const byKey = new Map<string, CompoundUnit>();
  for (const i of [...ids].sort((a, b) => a - b)) {
    const e = entities[i];
    if (!e) continue;
    const id = compoundId(e);
    const key = id ? `m:${id}` : `e:${i}`;
    let unit = byKey.get(key);
    if (!unit) {
      unit = { type: id ? COMPOUND_MULTILEADER : e.type, indices: [] };
      byKey.set(key, unit);
      order.push(unit);
    }
    unit.indices.push(i);
  }
  return order;
}

/** How many objects a selection holds, counting each callout once. */
export function objectCount(entities: DxfEntity[], ids: Iterable<number>): number {
  return units(entities, ids).length;
}

/** Object-type counts for a whole drawing, with each callout counted once. */
export function countByObjectType(entities: DxfEntity[]): Array<[string, number]> {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  for (const e of entities) {
    const id = compoundId(e);
    if (id) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    const type = id ? COMPOUND_MULTILEADER : e.type;
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}
