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
 *
 * A HATCH (and a WIPEOUT mask) is modelled the same way: the boundary is an
 * LWPOLYLINE carrying a `hatch` payload. The drawing keeps drawing it from the
 * payload, but the object a user sees, selects and filters on is a HATCH, the
 * name native CAD gives it, not the polyline it is stored as.
 */
import type { DxfEntity } from "../drawings/dxf-types";

/** Object type shown for every piece of a multileader (AutoCAD's own name). */
export const COMPOUND_MULTILEADER = "MULTILEADER";

/** Object type shown for a hatch boundary (AutoCAD's own name). */
export const COMPOUND_HATCH = "HATCH";

/** Object type shown for a wipeout mask (AutoCAD's own name). */
export const COMPOUND_WIPEOUT = "WIPEOUT";

/** The compound id an entity belongs to, or null when it stands alone. */
export function compoundId(e: DxfEntity | null | undefined): string | null {
  const id = e?.meta?.mleaderId;
  return typeof id === "string" && id ? id : null;
}

/**
 * The object type a user sees and QSELECT matches: MULTILEADER for a callout's
 * pieces, HATCH for a hatch boundary, WIPEOUT for a mask, otherwise the
 * entity's own type. The renderer, the DXF/DWG writers and the geometry
 * transforms keep reading `e.type` and the `hatch` payload, so naming the
 * object here changes what is reported, never what is drawn or saved.
 */
export function objectTypeOf(e: DxfEntity): string {
  if (compoundId(e)) return COMPOUND_MULTILEADER;
  if (e.type === "LWPOLYLINE" && e.hatch) return e.hatch.wipeout ? COMPOUND_WIPEOUT : COMPOUND_HATCH;
  return e.type;
}

/**
 * One line naming a pickable object for the overlapping-object menu ("Choose
 * object 1-9"): the object type a user sees, its layer, and a text note's own
 * words. A hatch reads HATCH here, not the LWPOLYLINE it is stored as, so the
 * menu agrees with the status bar and the Properties panel once it is picked.
 */
export function candidateLabel(e: DxfEntity): string {
  const detail = e.type === "TEXT" ? " · " + String(e.value ?? "").slice(0, 28) : "";
  return objectTypeOf(e) + " · Layer " + e.layer + detail;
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
      unit = { type: objectTypeOf(e), indices: [] };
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

/** One row of the quantity takeoff: an object type on a layer, counted and measured. */
export interface TakeoffRow {
  type: string;
  layer: string;
  count: number;
  totalLength: number;
}

/**
 * Quantity-takeoff rows for a set of entities, grouped by the object type a
 * user sees and the layer: a callout is one MULTILEADER row, a hatch one HATCH
 * row, exactly as native DATAEXTRACTION groups them, not the LWPOLYLINE and
 * TEXT pieces they are stored as. Length is summed over every piece of the
 * object, so a callout's leaders still count toward its layer's total.
 * `lengthOf` returns null for an entity with no length (a hatch boundary, a
 * point); rows are sorted by type then layer, which is what the CSV carries.
 */
export function takeoffRows(
  entities: DxfEntity[],
  lengthOf: (e: DxfEntity) => number | null,
): TakeoffRow[] {
  const rows = new Map<string, TakeoffRow>();
  const counted = new Set<string>();
  for (const e of entities) {
    const type = objectTypeOf(e);
    const key = type + "|" + e.layer;
    let row = rows.get(key);
    if (!row) {
      row = { type, layer: e.layer, count: 0, totalLength: 0 };
      rows.set(key, row);
    }
    const id = compoundId(e);
    if (!id) row.count++;
    else if (!counted.has(id)) {
      counted.add(id);
      row.count++;
    }
    const len = lengthOf(e);
    if (len != null) row.totalLength += len;
  }
  return [...rows.values()].sort((a, b) => a.type.localeCompare(b.type) || a.layer.localeCompare(b.layer));
}

/**
 * How many objects and how many entities a selection holds. A callout is one
 * object however many pieces it is drawn from, so a report that counts entities
 * says "3 objects" for one callout (LIST did). Keep both numbers: the object
 * count is what the user sees, the entity count is what the file holds.
 */
export function selectionObjectCount(
  entities: DxfEntity[],
  ids: Iterable<number>,
): { objects: number; entities: number } {
  const list = [...ids];
  return { objects: objectCount(entities, list), entities: list.filter((i) => entities[i]).length };
}

/** How many objects the whole drawing holds, counting each callout once. */
export function drawingObjectCount(entities: DxfEntity[]): number {
  let n = 0;
  const seen = new Set<string>();
  for (const e of entities) {
    const id = compoundId(e);
    if (id) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    n++;
  }
  return n;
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
    const type = objectTypeOf(e);
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}
