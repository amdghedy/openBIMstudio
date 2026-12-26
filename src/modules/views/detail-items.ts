/**
 * Detail items — view-bound 2D annotation/detail records.
 *
 * Batch 3 Wave 1: a drafting view has no model behind it — what the
 * user draws IS the view — and a detail view is a cropped plan the
 * user details over. Both need records that belong to exactly one
 * view, in that view's own 2D frame (world metres, x/z like every
 * SceneEntity):
 *
 *  - "line": a polyline segment chain (the Detail Line tool chains
 *    these, one record per segment, so Delete removes one segment);
 *  - "component": a catalogue detail component (mm line-art from
 *    modules/detail-components) placed at a point, rotated and scaled.
 *    The component art is authored in millimetres at true size, so a
 *    210 mm brick draws 0.21 m wide at scale 1 — the view's paper scale
 *    then decides how large it prints, exactly like model geometry.
 *
 * Batch 5 Wave 4 adds the remaining detail/annotation kinds on the
 * same record store (one persistence path, one selection/drag path,
 * every surface through the annotation layer):
 *
 *  - "repeating": a catalogue component repeated along a line at a
 *    spacing, either filling to the end point or an exact count;
 *  - "break-line": a zigzag or S break across a run, paper-sized;
 *  - "north-arrow": a placeable north arrow whose needle resolves
 *    true north at render (modules/north), paper-sized;
 *  - "view-reference": a bubble referencing another view; its label
 *    (view name + sheet/detail cross-reference) derives at render,
 *    never stored, so renames and sheet moves renumber it for free
 *    and a deleted target reads "view deleted", dashed;
 *  - "drafting-dimension": a free-point dimension for drafting /
 *    detail / section / elevation frames, where canonical
 *    element-referenced dimensions cannot go. It measures the
 *    distance in the view frame (true size in that frame), never
 *    the paper distance — the label says what the frame measures.
 *
 * VG: every kind gates on the DetailItems annotation category
 * except "view-reference", which has its own ViewReferences
 * category (view-templates/types.ts) like Revit's view references.
 *
 * Persistence: SerializedAnnotations.detailItems (annotation-store.ts),
 * so items travel in the project document with the rest of the
 * annotation. Every mutator marks the project dirty; the bulk setter
 * is the restore path and deliberately does not.
 */

import { getComponent } from "../detail-components/types";
import { markAnnotationsChanged } from "./annotation-store";
import type { SceneEntity } from "./scene";
import { paperToWorld } from "./scene";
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
    }
  | {
      id: string;
      viewId: string;
      kind: "repeating";
      componentId: string;
      /** Run start / end (view frame, metres). The end sets the
       *  direction; with no count, copies fill from start to end. */
      start: [number, number];
      end: [number, number];
      /** Centre-to-centre spacing along the run, frame mm. */
      spacingMm: number;
      /** Exact copy count. Absent = fill the run to the end point. */
      count?: number;
      /** Extra rotation on top of the run direction, degrees. */
      rotation: number;
      /** Multiplier on the component's true mm size. */
      scale: number;
      createdAt: number;
    }
  | {
      id: string;
      viewId: string;
      kind: "break-line";
      start: [number, number];
      end: [number, number];
      style: "zigzag" | "s";
      /** Break amplitude, paper mm (the jog reads the same size on
       *  paper at any view scale, like other annotation). */
      sizeMm?: number;
      createdAt: number;
    }
  | {
      id: string;
      viewId: string;
      kind: "north-arrow";
      at: [number, number];
      /** Bubble diameter, paper mm. */
      sizeMm?: number;
      createdAt: number;
    }
  | {
      id: string;
      viewId: string;
      kind: "view-reference";
      at: [number, number];
      /** The view this reference points at. The label derives from
       *  it at render; nothing about the label is stored. */
      targetViewId: string;
      createdAt: number;
    }
  | {
      id: string;
      viewId: string;
      kind: "drafting-dimension";
      start: [number, number];
      end: [number, number];
      /** Dimension-line offset from the measured points, paper mm,
       *  signed to the left of start→end. */
      offsetMm: number;
      createdAt: number;
    };

export type DetailItemKind = DetailItem["kind"];

/** VG annotation category a kind gates / restyles under. */
export function detailItemCategory(item: DetailItem): string {
  return item.kind === "view-reference" ? "ViewReferences" : "DetailItems";
}

export const DEFAULT_DETAIL_LINE_STYLE: DetailLineStyle = {
  color: "#111827",
  widthPt: 0.25,
  dash: null,
};

/**
 * Render-time context the pure geometry cannot know: the project's
 * true-north angle and the view-reference label lookup. Surfaces
 * pass both; a caller that passes neither still gets honest ink
 * (north = project north, reference labelled by target id) rather
 * than nothing.
 */
export interface ViewReferenceLabel {
  name: string;
  /** "N / SHEETNO" when placed, "not on sheet" when not. */
  crossRef: string;
  deleted: boolean;
}

export interface DetailItemRenderContext {
  /** Degrees clockwise from project north to true north. */
  trueNorthAngle?: number;
  viewReferenceLabel?: (targetViewId: string) => ViewReferenceLabel | null;
}

/**
 * The label a view reference carries, derived at render from sheet
 * placement (the detail-callout rule, generalised): placed =
 * "N / SHEETNO", unplaced = "not on sheet", target deleted =
 * "view deleted". Pure over its inputs so every surface derives
 * the same label.
 */
export function resolveViewReferenceLabel(
  targetViewId: string,
  sheets: ReadonlyArray<{
    number: string;
    viewports?: ReadonlyArray<{ viewId: string; detailNumber?: number }>;
  }>,
  viewName: (viewId: string) => string | null,
): ViewReferenceLabel {
  const name = viewName(targetViewId);
  if (name === null) return { name: "view deleted", crossRef: "", deleted: true };
  for (const sheet of sheets) {
    const vp = (sheet.viewports ?? []).find((v) => v.viewId === targetViewId);
    if (vp) {
      const n = typeof vp.detailNumber === "number" && vp.detailNumber > 0
        ? vp.detailNumber
        : 1;
      return { name, crossRef: `${n} / ${sheet.number}`, deleted: false };
    }
  }
  return { name, crossRef: "not on sheet", deleted: false };
}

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

/** Translate one item by (dx, dz) — the Views-panel / plan drag. */
export function moveDetailItem(viewId: string, id: string, dx: number, dz: number): boolean {
  const item = getDetailItems(viewId).find((x) => x.id === id);
  if (!item) return false;
  if (item.kind === "line") {
    return updateDetailItem(viewId, id, {
      points: item.points.map(([x, z]) => [x + dx, z + dz] as [number, number]),
    } as Partial<DetailItem>);
  }
  if (item.kind === "component" || item.kind === "north-arrow"
    || item.kind === "view-reference") {
    return updateDetailItem(viewId, id, {
      at: [item.at[0] + dx, item.at[1] + dz],
    } as Partial<DetailItem>);
  }
  return updateDetailItem(viewId, id, {
    start: [item.start[0] + dx, item.start[1] + dz],
    end: [item.end[0] + dx, item.end[1] + dz],
  } as Partial<DetailItem>);
}

const INK = "#111827";
const WARN_INK = "#b45309";

/** One catalogue component's line art at a point, rotated/scaled. */
function componentEntitiesAt(
  componentId: string,
  at: [number, number],
  rotationDeg: number,
  scale: number,
  sourceId: string,
): SceneEntity[] {
  const comp = getComponent(componentId);
  if (!comp) {
    return [{
      kind: "text",
      x: at[0],
      z: at[1],
      text: `Missing detail component (${componentId})`,
      anchor: "middle",
      sizePt: 3,
      rotation: 0,
      color: WARN_INK,
      source: sourceId,
    }];
  }
  const rad = ((rotationDeg || 0) * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const k = (Math.max(0.001, scale || 1)) / 1000; // mm -> m
  const pt = (xMm: number, yMm: number): [number, number] => [
    at[0] + (xMm * cos - yMm * sin) * k,
    at[1] + (xMm * sin + yMm * cos) * k,
  ];
  const out: SceneEntity[] = [];
  for (const fill of comp.fills ?? []) {
    out.push({
      kind: "polyline",
      points: fill.points.map(([x, y]) => pt(x, y)),
      closed: true,
      stroke: { color: fill.color, widthPt: 0, dash: null },
      fill: { color: fill.color, opacity: 0.55 },
      source: sourceId,
    });
  }
  for (const [x1, y1, x2, y2] of comp.lines) {
    const [ax, az] = pt(x1, y1);
    const [bx, bz] = pt(x2, y2);
    out.push({
      kind: "line", x1: ax, z1: az, x2: bx, z2: bz,
      stroke: { color: INK, widthPt: 0.25, dash: null },
      source: sourceId,
    });
  }
  return out;
}

/** Copies a repeating detail draws: exact count, else fill to end. */
export function repeatingDetailCount(
  item: Extract<DetailItem, { kind: "repeating" }>,
): number {
  const spacingM = Math.max(1, item.spacingMm || 0) / 1000;
  if (typeof item.count === "number" && Number.isFinite(item.count)) {
    return Math.max(1, Math.min(500, Math.floor(item.count)));
  }
  const len = Math.hypot(item.end[0] - item.start[0], item.end[1] - item.start[1]);
  return Math.max(1, Math.min(500, Math.floor(len / spacingM) + 1));
}

function repeatingEntities(
  item: Extract<DetailItem, { kind: "repeating" }>,
): SceneEntity[] {
  const dx = item.end[0] - item.start[0];
  const dz = item.end[1] - item.start[1];
  const len = Math.hypot(dx, dz);
  if (len < 1e-9) {
    return componentEntitiesAt(
      item.componentId, item.start, item.rotation || 0, item.scale, item.id,
    );
  }
  const ux = dx / len, uz = dz / len;
  const spacingM = Math.max(1, item.spacingMm || 0) / 1000;
  const lineAngle = (Math.atan2(dz, dx) * 180) / Math.PI;
  const out: SceneEntity[] = [];
  const n = repeatingDetailCount(item);
  for (let i = 0; i < n; i++) {
    const at: [number, number] = [
      item.start[0] + ux * spacingM * i,
      item.start[1] + uz * spacingM * i,
    ];
    out.push(...componentEntitiesAt(
      item.componentId, at, lineAngle + (item.rotation || 0), item.scale, item.id,
    ));
  }
  return out;
}

function breakLineEntities(
  item: Extract<DetailItem, { kind: "break-line" }>,
  viewScale: number,
): SceneEntity[] {
  const dx = item.end[0] - item.start[0];
  const dz = item.end[1] - item.start[1];
  const len = Math.hypot(dx, dz);
  if (len < 1e-9) return [];
  const ux = dx / len, uz = dz / len;
  const nx = -uz, nz = ux;
  const amp = paperToWorld(Math.max(0.5, item.sizeMm ?? 3), viewScale);
  // The jog occupies the middle of the run: 14 mm on paper, or half
  // the run when the run itself is short.
  const jog = Math.min(len * 0.6, paperToWorld(14, viewScale));
  const cx = (item.start[0] + item.end[0]) / 2;
  const cz = (item.start[1] + item.end[1]) / 2;
  const at = (along: number, off: number): [number, number] => [
    cx + ux * along + nx * off,
    cz + uz * along + nz * off,
  ];
  const points: Array<[number, number]> = [item.start];
  if (item.style === "s") {
    const steps = 20;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      points.push(at(-jog / 2 + jog * t, amp * Math.sin(2 * Math.PI * t)));
    }
  } else {
    points.push(
      at(-jog / 2, 0),
      at(-jog / 6, amp),
      at(jog / 6, -amp),
      at(jog / 2, 0),
    );
  }
  points.push(item.end);
  return [{
    kind: "polyline",
    points,
    closed: false,
    stroke: { color: INK, widthPt: 0.35, dash: null },
    source: item.id,
    subcategory: "BreakLine",
  }];
}

function northArrowEntities(
  item: Extract<DetailItem, { kind: "north-arrow" }>,
  viewScale: number,
  trueNorthAngle: number,
): SceneEntity[] {
  const r = paperToWorld(Math.max(4, item.sizeMm ?? 16) / 2, viewScale);
  const [ax, az] = item.at;
  // True north lies `trueNorthAngle` clockwise from project north
  // (+z in the plan frame): direction (sin a, cos a). Resolved at
  // render, so changing True North rotates every placed arrow.
  const a = ((trueNorthAngle || 0) * Math.PI) / 180;
  const dx = Math.sin(a), dz = Math.cos(a);
  const px = dz, pz = -dx; // right-hand perpendicular
  const tip: [number, number] = [ax + dx * r * 0.92, az + dz * r * 0.92];
  const tail: [number, number] = [ax - dx * r * 0.92, az - dz * r * 0.92];
  const baseL: [number, number] = [
    ax - dx * r * 0.25 + px * r * 0.34,
    az - dz * r * 0.25 + pz * r * 0.34,
  ];
  const baseR: [number, number] = [
    ax - dx * r * 0.25 - px * r * 0.34,
    az - dz * r * 0.25 - pz * r * 0.34,
  ];
  const stroke = { color: INK, widthPt: 0.35, dash: null };
  return [
    {
      kind: "circle", cx: ax, cz: az, r,
      stroke, fill: { color: "#ffffff", opacity: 1 },
      source: item.id, subcategory: "NorthArrow",
    },
    {
      // Filled half of the needle (the conventional split arrow).
      kind: "polyline",
      points: [tip, baseL, [ax, az]],
      closed: true,
      stroke: { color: INK, widthPt: 0.2, dash: null },
      fill: { color: INK, opacity: 1 },
      source: item.id, subcategory: "NorthArrow",
    },
    {
      kind: "polyline",
      points: [tip, baseR, tail, baseL],
      closed: true,
      stroke,
      source: item.id, subcategory: "NorthArrow",
    },
    {
      kind: "text",
      x: ax + dx * (r + paperToWorld(2.2, viewScale)),
      z: az + dz * (r + paperToWorld(2.2, viewScale)),
      text: "N",
      anchor: "middle",
      sizePt: 3.5,
      rotation: 0,
      color: INK,
      bold: true,
      source: item.id, subcategory: "NorthArrow",
    },
  ];
}

function viewReferenceEntities(
  item: Extract<DetailItem, { kind: "view-reference" }>,
  viewScale: number,
  ctx: DetailItemRenderContext,
): SceneEntity[] {
  const label = ctx.viewReferenceLabel?.(item.targetViewId)
    ?? { name: item.targetViewId, crossRef: "", deleted: false };
  const color = label.deleted ? WARN_INK : "#1d4ed8";
  const r = paperToWorld(5, viewScale);
  const [ax, az] = item.at;
  const out: SceneEntity[] = [
    {
      kind: "circle", cx: ax, cz: az, r,
      stroke: { color, widthPt: 0.35, dash: label.deleted ? [2, 1] : null },
      fill: { color: "#ffffff", opacity: 1 },
      source: item.id, subcategory: "Head",
    },
    {
      // The reference flag: a short stem above the bubble, the
      // conventional "see that view" mark.
      kind: "line",
      x1: ax, z1: az + r, x2: ax, z2: az + r + paperToWorld(3, viewScale),
      stroke: { color, widthPt: 0.35, dash: null },
      source: item.id, subcategory: "Head",
    },
    {
      kind: "text",
      x: ax, z: az - paperToWorld(0.9, viewScale),
      text: label.crossRef || "—",
      anchor: "middle", sizePt: 2.6, rotation: 0, color,
      source: item.id, subcategory: "Head",
    },
    {
      kind: "text",
      x: ax, z: az - r - paperToWorld(3.4, viewScale),
      text: label.name,
      anchor: "middle", sizePt: 2.8, rotation: 0, color,
      source: item.id, subcategory: "Label",
    },
  ];
  return out;
}

/** Drafting-dimension label: frame distance, mm under 2 m. */
export function draftingDimensionText(lengthM: number): string {
  if (!Number.isFinite(lengthM) || lengthM < 0) return "?";
  if (lengthM < 2) return `${Math.round(lengthM * 1000)} mm`;
  return `${lengthM.toFixed(3)} m`;
}

function draftingDimensionEntities(
  item: Extract<DetailItem, { kind: "drafting-dimension" }>,
  viewScale: number,
): SceneEntity[] {
  const dx = item.end[0] - item.start[0];
  const dz = item.end[1] - item.start[1];
  const len = Math.hypot(dx, dz);
  if (len < 1e-9) return [];
  const ux = dx / len, uz = dz / len;
  const nx = -uz, nz = ux;
  const off = paperToWorld(item.offsetMm || 8, viewScale);
  const overshoot = paperToWorld(1.5, viewScale);
  const gap = paperToWorld(1, viewScale);
  const a: [number, number] = [item.start[0] + nx * off, item.start[1] + nz * off];
  const b: [number, number] = [item.end[0] + nx * off, item.end[1] + nz * off];
  const stroke = { color: INK, widthPt: 0.25, dash: null };
  const ext = (p: [number, number], q: [number, number]): SceneEntity => ({
    kind: "line",
    x1: p[0] + nx * Math.sign(off || 1) * gap,
    z1: p[1] + nz * Math.sign(off || 1) * gap,
    x2: q[0] + nx * Math.sign(off || 1) * overshoot,
    z2: q[1] + nz * Math.sign(off || 1) * overshoot,
    stroke: { color: "#6b7280", widthPt: 0.18, dash: null },
    source: item.id, subcategory: "Line",
  });
  const tick = paperToWorld(1.6, viewScale);
  const tickAt = (p: [number, number]): SceneEntity => ({
    kind: "line",
    x1: p[0] - (ux + nx) * tick * 0.5, z1: p[1] - (uz + nz) * tick * 0.5,
    x2: p[0] + (ux + nx) * tick * 0.5, z2: p[1] + (uz + nz) * tick * 0.5,
    stroke: { color: INK, widthPt: 0.35, dash: null },
    source: item.id, subcategory: "Line",
  });
  // Text reads along the dimension, flipped to stay upright.
  let rotation = (Math.atan2(dz, dx) * 180) / Math.PI;
  if (rotation > 90) rotation -= 180;
  if (rotation <= -90) rotation += 180;
  const mid: [number, number] = [
    (a[0] + b[0]) / 2 + nx * Math.sign(off || 1) * paperToWorld(1.2, viewScale),
    (a[1] + b[1]) / 2 + nz * Math.sign(off || 1) * paperToWorld(1.2, viewScale),
  ];
  return [
    ext(item.start, a),
    ext(item.end, b),
    {
      kind: "line", x1: a[0], z1: a[1], x2: b[0], z2: b[1],
      stroke, source: item.id, subcategory: "Line",
    },
    tickAt(a),
    tickAt(b),
    {
      kind: "text",
      x: mid[0], z: mid[1],
      text: draftingDimensionText(len),
      anchor: "middle", sizePt: 2.8, rotation, color: INK,
      source: item.id, subcategory: "Text",
    },
  ];
}

/**
 * One item as scene entities. A component whose catalogue entry is
 * gone draws an honest labelled marker at its placement point rather
 * than vanishing — the record exists and the sheet must not pretend
 * it does not.
 */
export function detailItemEntities(
  item: DetailItem,
  viewScale?: number | null,
  ctx: DetailItemRenderContext = {},
): SceneEntity[] {
  const scale = viewScale && viewScale > 0 ? viewScale : 50;
  switch (item.kind) {
    case "line": {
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
    case "component":
      return componentEntitiesAt(
        item.componentId, item.at, item.rotation, item.scale, item.id,
      );
    case "repeating":
      return repeatingEntities(item);
    case "break-line":
      return breakLineEntities(item, scale);
    case "north-arrow":
      return northArrowEntities(item, scale, ctx.trueNorthAngle ?? 0);
    case "view-reference":
      return viewReferenceEntities(item, scale, ctx);
    case "drafting-dimension":
      return draftingDimensionEntities(item, scale);
  }
}

/** Every item bound to a view as scene entities, in creation order. */
export function detailItemSceneEntities(
  viewId: string,
  viewScale?: number | null,
  ctx: DetailItemRenderContext = {},
  filter?: (item: DetailItem) => boolean,
): SceneEntity[] {
  const out: SceneEntity[] = [];
  for (const item of getDetailItems(viewId)) {
    if (filter && !filter(item)) continue;
    out.push(...detailItemEntities(item, viewScale, ctx));
  }
  return out;
}

/** World-space bounds of one item's drawn entities, or null when it draws nothing. */
export function detailItemBounds(
  item: DetailItem,
  viewScale?: number | null,
  ctx: DetailItemRenderContext = {},
): { minX: number; minZ: number; maxX: number; maxZ: number } | null {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  let any = false;
  const consider = (x: number, z: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    any = true;
  };
  for (const e of detailItemEntities(item, viewScale, ctx)) {
    if (e.kind === "line") { consider(e.x1, e.z1); consider(e.x2, e.z2); }
    else if (e.kind === "polyline") { for (const [x, z] of e.points) consider(x, z); }
    else if (e.kind === "text" || e.kind === "symbol") consider(e.x, e.z);
    else if (e.kind === "circle" || e.kind === "arc") {
      consider(e.cx - e.r, e.cz - e.r); consider(e.cx + e.r, e.cz + e.r);
    }
  }
  return any ? { minX, minZ, maxX, maxZ } : null;
}
