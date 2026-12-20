/**
 * Detail items — view-bound 2D linework for drafting and detail views
 * (Batch 3 Wave 1).
 *
 * A drafting view has no model behind it: what the user draws IS the
 * view. A detail view is a cropped plan the user then details over.
 * Both therefore need records that belong to exactly one view, in that
 * view's own 2D frame (world metres, x/z like every SceneEntity):
 *
 *  - "line": a polyline segment chain (the Detail Line tool chains
 *    these, one record per segment, so Delete removes one segment);
 *  - "component": a catalogue detail component (mm line-art from
 *    modules/detail-components) placed at a point, rotated and scaled.
 *    The component art is authored in millimetres at true size, so a
 *    210 mm brick draws 0.21 m wide at scale 1 — the view's paper scale
 *    then decides how large it prints, exactly like model geometry.
 *
 * Persistence: SerializedAnnotations.detailItems (annotation-store.ts),
 * so items travel in the project document with the rest of the
 * annotation. Every mutator marks the project dirty; the bulk setter
 * is the restore path and deliberately does not.
 */

import { getComponent } from "../detail-components/types";
import { markAnnotationsChanged } from "./annotation-store";
import type { SceneEntity } from "./scene";
import { findLineStyle, lineWeightPt, patternDash } from "../object-styles/types";
import { objectStylesStore } from "../object-styles/store";

export interface DetailLineStyle {
  color: string;
  /** Paper stroke width (mm, the scene stroke unit). */
  widthPt: number;
  dash: number[] | null;
}

export type DetailItem =
  | {
      id: string;
      viewId: string;
      kind: "line";
      points: Array<[number, number]>;
      style: DetailLineStyle;
      /** BIM line style id (object-styles registry, Wave 2). When set
       *  and still known, it wins over the baked style at render, so
       *  editing the line style restyles every line drawn with it. */
      lineStyleId?: string;
      createdAt: number;
    }
  | {
      id: string;
      viewId: string;
      kind: "component";
      componentId: string;
      /** Placement point (view frame, metres). */
      at: [number, number];
      /** Degrees, counter-clockwise in the view frame. */
      rotation: number;
      /** Multiplier on the component's true mm size. */
      scale: number;
      createdAt: number;
    };

export const DEFAULT_DETAIL_LINE_STYLE: DetailLineStyle = {
  color: "#111827",
  widthPt: 0.25,
  dash: null,
};

const itemsByView = new Map<string, DetailItem[]>();
let seq = 0;

export function newDetailItemId(): string {
  seq += 1;
  return `detail-item-${Date.now().toString(36)}-${seq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export function getDetailItems(viewId: string): DetailItem[] {
  return itemsByView.get(viewId) ?? [];
}

/** Every record, whatever view it names — the persistence sweep. */
export function allDetailItems(): DetailItem[] {
  const out: DetailItem[] = [];
  for (const arr of itemsByView.values()) out.push(...arr);
  return out;
}

export function setDetailItems(viewId: string, arr: DetailItem[]): void {
  if (arr.length) itemsByView.set(viewId, arr.slice());
  else itemsByView.delete(viewId);
}

export function clearAllDetailItems(): void {
  itemsByView.clear();
}

export function addDetailItem(item: DetailItem): DetailItem {
  const arr = itemsByView.get(item.viewId) ?? [];
  arr.push(item);
  itemsByView.set(item.viewId, arr);
  markAnnotationsChanged();
  return item;
}

export function removeDetailItem(viewId: string, id: string): boolean {
  const arr = itemsByView.get(viewId);
  if (!arr) return false;
  const next = arr.filter((i) => i.id !== id);
  if (next.length === arr.length) return false;
  setDetailItems(viewId, next);
  markAnnotationsChanged();
  return true;
}

export function updateDetailItem(
  viewId: string,
  id: string,
  patch: Partial<DetailItem>,
): boolean {
  const arr = itemsByView.get(viewId);
  if (!arr) return false;
  const i = arr.findIndex((x) => x.id === id);
  if (i < 0) return false;
  arr[i] = { ...arr[i], ...patch } as DetailItem;
  markAnnotationsChanged();
  return true;
}

/** Translate one item by (dx, dz) — the Views-panel drag. */
export function moveDetailItem(viewId: string, id: string, dx: number, dz: number): boolean {
  const item = getDetailItems(viewId).find((x) => x.id === id);
  if (!item) return false;
  if (item.kind === "line") {
    return updateDetailItem(viewId, id, {
      points: item.points.map(([x, z]) => [x + dx, z + dz] as [number, number]),
    } as Partial<DetailItem>);
  }
  return updateDetailItem(viewId, id, {
    at: [item.at[0] + dx, item.at[1] + dz],
  } as Partial<DetailItem>);
}

/**
 * One item as scene entities. A component whose catalogue entry is
 * gone draws an honest labelled marker at its placement point rather
 * than vanishing — the record exists and the sheet must not pretend
 * it does not.
 */
export function detailItemEntities(item: DetailItem, viewScale?: number | null): SceneEntity[] {
  if (item.kind === "line") {
    if (item.points.length < 2) return [];
    // A named line style resolves live (weight by view scale, colour,
    // pattern); an unknown id falls back to the baked style rather
    // than vanishing or inventing ink.
    const named = item.lineStyleId
      ? findLineStyle(objectStylesStore.getState(), item.lineStyleId)
      : null;
    const stroke = named
      ? {
        color: named.color,
        widthPt: lineWeightPt(
          objectStylesStore.getState().lineWeightTable, named.weight, viewScale,
        ) ?? item.style.widthPt,
        dash: patternDash(objectStylesStore.getState(), named.patternId) ?? null,
      }
      : { ...item.style };
    return [{
      kind: "polyline",
      points: item.points.map(([x, z]) => [x, z] as [number, number]),
      closed: false,
      stroke,
      source: item.id,
    }];
  }
  const comp = getComponent(item.componentId);
  if (!comp) {
    return [{
      kind: "text",
      x: item.at[0],
      z: item.at[1],
      text: `Missing detail component (${item.componentId})`,
      anchor: "middle",
      sizePt: 3,
      rotation: 0,
      color: "#b45309",
    }];
  }
  const rad = ((item.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const k = (Math.max(0.001, item.scale || 1)) / 1000; // mm -> m
  const pt = (xMm: number, yMm: number): [number, number] => [
    item.at[0] + (xMm * cos - yMm * sin) * k,
    item.at[1] + (xMm * sin + yMm * cos) * k,
  ];
  const out: SceneEntity[] = [];
  for (const fill of comp.fills ?? []) {
    out.push({
      kind: "polyline",
      points: fill.points.map(([x, y]) => pt(x, y)),
      closed: true,
      stroke: { color: fill.color, widthPt: 0, dash: null },
      fill: { color: fill.color, opacity: 0.55 },
      source: item.id,
    });
  }
  for (const [x1, y1, x2, y2] of comp.lines) {
    const [ax, az] = pt(x1, y1);
    const [bx, bz] = pt(x2, y2);
    out.push({
      kind: "line", x1: ax, z1: az, x2: bx, z2: bz,
      stroke: { color: "#111827", widthPt: 0.25, dash: null },
      source: item.id,
    });
  }
  return out;
}

/** Every item bound to a view as scene entities, in creation order. */
export function detailItemSceneEntities(viewId: string, viewScale?: number | null): SceneEntity[] {
  const out: SceneEntity[] = [];
  for (const item of getDetailItems(viewId)) out.push(...detailItemEntities(item, viewScale));
  return out;
}

/** World-space bounds of one item's drawn entities, or null when it draws nothing. */
export function detailItemBounds(
  item: DetailItem,
): { minX: number; minZ: number; maxX: number; maxZ: number } | null {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  let any = false;
  const consider = (x: number, z: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    any = true;
  };
  for (const e of detailItemEntities(item)) {
    if (e.kind === "line") { consider(e.x1, e.z1); consider(e.x2, e.z2); }
    else if (e.kind === "polyline") { for (const [x, z] of e.points) consider(x, z); }
    else if (e.kind === "text" || e.kind === "symbol") consider(e.x, e.z);
    else if (e.kind === "circle" || e.kind === "arc") {
      consider(e.cx - e.r, e.cz - e.r); consider(e.cx + e.r, e.cz + e.r);
    }
  }
  return any ? { minX, minZ, maxX, maxZ } : null;
}
