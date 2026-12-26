/**
 * AutoCAD-parity helpers for the 2D engine: groups, STATUS/TIME, OPTIONS,
 * SPELL, XREF attach, LAYOUT create — pure data + small UI helpers.
 */
import type { DxfDocument, DxfEntity, DxfLayer, DxfPoint } from "../drawings/dxf-types";
import { countByObjectType, drawingObjectCount } from "./compound-objects";
import { paperMm } from "./viewer-math";

export interface CadGroup {
  name: string;
  /** Entity object references (in-memory). */
  members: Set<DxfEntity>;
}

export interface XrefRecord {
  name: string;
  fileName: string;
  layerPrefix: string;
  entityCount: number;
  attachedAt: number;
}

export interface DrawingClock {
  openedAt: number;
  createdAt: number;
  editedAt: number;
  revision: number;
}

export function createClock(): DrawingClock {
  const now = Date.now();
  return { openedAt: now, createdAt: now, editedAt: now, revision: 1 };
}

export function touchClock(c: DrawingClock): void {
  c.editedAt = Date.now();
  c.revision += 1;
}

export function formatDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}h ${m}m ${sec}s`;
}

/** Three-decimal drawing-unit formatting, so a status line reads the same
 *  way in every report. */
const fmt = (v: number): string => v.toFixed(3);

export function statusReport(
  doc: DxfDocument | null,
  ents: DxfEntity[],
  extra?: {
    name?: string;
    hidden?: number;
    groups?: number;
    xrefs?: number;
    /** The drawing's LIMITS rectangle, when one has been set. */
    limits?: { minX: number; minY: number; maxX: number; maxY: number } | null;
    /** Model-space extents, or null when nothing is drawn. */
    extents?: { minX: number; minY: number; maxX: number; maxY: number } | null;
    /** The current layer name. */
    layer?: string;
    /** The current view centre and zoom, in drawing units and px/unit. */
    view?: { cx: number; cy: number; scale: number };
  },
): string {
  if (!doc) return "No drawing loaded.";
  // Object types, the names the Properties panel and QSELECT report: a
  // multileader is one MULTILEADER, a hatch one HATCH, not the pieces they are
  // drawn from. The entity count stays beside it so the two numbers are both
  // visible and neither looks like the other.
  const objects = drawingObjectCount(ents);
  const types = countByObjectType(ents);
  const lines = [
    `Drawing: ${extra?.name ?? "(unnamed)"}`,
    `Units: ${doc.units ?? "mm"}`,
    `Model entities: ${ents.length}`,
    `Objects: ${objects}`,
    `Layers: ${doc.layers.length}`,
    `Layouts: ${doc.layouts?.length ?? 0}`,
    `Hidden layers: ${extra?.hidden ?? 0}`,
    `Groups: ${extra?.groups ?? 0}`,
    `Xrefs: ${extra?.xrefs ?? 0}`,
    extra?.limits
      ? `Limits: ${fmt(extra.limits.minX)}, ${fmt(extra.limits.minY)} to ${fmt(extra.limits.maxX)}, ${fmt(extra.limits.maxY)}`
      : "Limits: not set",
    extra?.extents
      ? `Extents: ${fmt(extra.extents.minX)}, ${fmt(extra.extents.minY)} to ${fmt(extra.extents.maxX)}, ${fmt(extra.extents.maxY)}`
      : "Extents: nothing drawn",
    `Current layer: ${extra?.layer ?? "0"}`,
    extra?.view
      ? `Current view: centre ${fmt(extra.view.cx)}, ${fmt(extra.view.cy)} at ${extra.view.scale.toFixed(4)} px/unit`
      : "Current view: not fitted",
    "",
    "By type:",
    ...types.slice(0, 20).map(([t, n]) => `  ${t}: ${n}`),
  ];
  return lines.join("\n");
}

export function timeReport(clock: DrawingClock, name: string): string {
  const now = Date.now();
  return [
    `Drawing: ${name}`,
    `Created (session): ${new Date(clock.createdAt).toLocaleString()}`,
    `Opened: ${new Date(clock.openedAt).toLocaleString()}`,
    `Last edit: ${new Date(clock.editedAt).toLocaleString()}`,
    `Revision (session): ${clock.revision}`,
    `Elapsed this session: ${formatDuration(now - clock.openedAt)}`,
  ].join("\n");
}

/** Minimal English word list for SPELL — common CAD annotation words pass; unknowns flagged. */
const COMMON = new Set(
  `the a an and or of to in on at for with from by is are was were be been being
  mm cm m m2 m3 deg degree degrees north south east west door window wall floor
  ceiling room plan section elevation detail schedule note revision sheet drawing
  project architect engineer scale date client title checked drawn approved
  concrete steel timber glass aluminum aluminium brick plaster paint finish
  length width height depth radius diameter area volume quantity type mark
  level ground floor first second third roof basement parking lobby corridor
  `.split(/\s+/).filter(Boolean),
);

export function spellCheckTexts(ents: DxfEntity[]): Array<{ text: string; word: string; entity: DxfEntity }> {
  const out: Array<{ text: string; word: string; entity: DxfEntity }> = [];
  for (const e of ents) {
    if (e.type !== "TEXT") continue;
    const raw = String((e as any).value ?? "");
    const words = raw.match(/[A-Za-z]{3,}/g) ?? [];
    for (const w of words) {
      if (!COMMON.has(w.toLowerCase()) && w === w.toLowerCase()) {
        // flag lowercase unknowns only (avoid codes like A101)
        out.push({ text: raw, word: w, entity: e });
      }
    }
  }
  return out.slice(0, 100);
}

export function ensureGroup(
  groups: Map<string, CadGroup>,
  name: string,
  members: DxfEntity[],
): CadGroup {
  const key = name.trim() || `G${groups.size + 1}`;
  let g = groups.get(key);
  if (!g) {
    g = { name: key, members: new Set() };
    groups.set(key, g);
  }
  for (const e of members) g.members.add(e);
  return g;
}

/**
 * The group an entity belongs to, or null. AutoCAD selects a whole group when
 * any member is picked, so the pick path asks this first.
 */
export function groupContaining(
  groups: Map<string, CadGroup>,
  entity: DxfEntity | undefined,
): CadGroup | null {
  if (!entity) return null;
  for (const g of groups.values()) if (g.members.has(entity)) return g;
  return null;
}

/**
 * Indices of a group's members in the current entity array, in drawing order.
 * Stops as soon as every member has been found, so a big drawing costs one pass
 * at most.
 */
export function groupMemberIndices(group: CadGroup, entities: DxfEntity[]): number[] {
  const out: number[] = [];
  const wanted = new Set(group.members);
  for (let i = 0; i < entities.length && out.length < wanted.size; i++) {
    if (wanted.has(entities[i]!)) out.push(i);
  }
  return out;
}

export function ungroup(
  groups: Map<string, CadGroup>,
  name?: string,
  members?: DxfEntity[],
): number {
  if (name) {
    const g = groups.get(name);
    if (!g) return 0;
    groups.delete(name);
    return g.members.size;
  }
  if (members?.length) {
    let n = 0;
    for (const g of groups.values()) {
      for (const e of members) {
        if (g.members.delete(e)) n++;
      }
    }
    // drop empty groups
    for (const [k, g] of [...groups.entries()]) {
      if (!g.members.size) groups.delete(k);
    }
    return n;
  }
  return 0;
}

export function selectGroupMembers(groups: Map<string, CadGroup>, name: string): DxfEntity[] {
  const g = groups.get(name);
  return g ? [...g.members] : [];
}

/** Model-space view shown through a new layout's default viewport. */
export interface LayoutSheet {
  /** Model-space point shown at the viewport centre. */
  viewCenter?: DxfPoint;
  /** Model-space height shown through the viewport. */
  viewHeight?: number;
}

/**
 * Create a new paper layout shell, with one default viewport on an A3
 * sheet (10 mm margin) showing the caller's model view — or the origin at
 * a 100-unit height when no view is given. The viewport is what makes the
 * layout a real paper space: the viewer draws model geometry through it,
 * and the DXF writer persists it, so a layout created here shows the
 * drawing instead of an empty sheet.
 */
export function addLayout(doc: DxfDocument, name?: string, sheet?: LayoutSheet): string {
  if (!doc.layouts) doc.layouts = [];
  let n = name?.trim() || `Layout${doc.layouts.length + 1}`;
  const taken = new Set(doc.layouts.map((l) => l.name.toLowerCase()));
  if (taken.has(n.toLowerCase())) {
    let i = 2;
    while (taken.has(`${n}_${i}`.toLowerCase())) i++;
    n = `${n}_${i}`;
  }
  const { w, h } = paperMm("A3", false);
  const margin = 10;
  const viewHeight = sheet?.viewHeight && sheet.viewHeight > 0 ? sheet.viewHeight : 100;
  doc.layouts.push({
    name: n,
    entities: [],
    viewports: [{
      center: { x: w / 2, y: h / 2, z: 0 },
      width: w - 2 * margin,
      height: h - 2 * margin,
      viewCenter: sheet?.viewCenter ?? { x: 0, y: 0, z: 0 },
      viewHeight,
    }],
  });
  return n;
}

/**
 * Delete a paper layout by name (case-insensitive) or 1-based index.
 * Returns the deleted layout's name, or null when nothing matches.
 * Pure list surgery — the caller owns the current-space bookkeeping
 * (stepping off the layout being deleted, clearing cached indices).
 */
export function deleteLayout(doc: DxfDocument, target: string | number): string | null {
  const layouts = doc.layouts ?? [];
  let idx = -1;
  if (typeof target === "number" && Number.isInteger(target) && target >= 1 && target <= layouts.length) {
    idx = target - 1;
  } else if (typeof target === "string") {
    const trimmed = target.trim();
    const asNum = Number(trimmed);
    if (trimmed !== "" && Number.isInteger(asNum) && asNum >= 1 && asNum <= layouts.length) {
      idx = asNum - 1;
    } else {
      idx = layouts.findIndex((l) => l.name.toLowerCase() === trimmed.toLowerCase());
    }
  }
  if (idx < 0) return null;
  return layouts.splice(idx, 1)[0].name;
}

/**
 * One undoable edit, as the CAD viewer records it. `space` is the space
 * the edit was made in (-1 = model, >= 0 = layout index), stamped at push
 * time so UNDO / REDO apply in the owning space even after a layout
 * switch (A13) instead of corrupting whichever space happens to be
 * current.
 */
export interface HistoryAction {
  type: "add" | "delete" | "modify" | "replace" | "order";
  entities?: DxfEntity[];
  before?: DxfEntity[];
  after?: DxfEntity[];
  orderBefore?: DxfEntity[];
  orderAfter?: DxfEntity[];
  space?: number;
  /**
   * P0-06: for a "delete" action, the index each entity occupied in the
   * list before it was removed, parallel to `entities`. Undo re-inserts
   * at those indices instead of appending, so draw order (and any
   * index-based selection) survives an erase/undo round-trip. Absent
   * for acts recorded before indices were captured — undo then falls
   * back to the legacy append.
   */
  indices?: number[];
}

/**
 * Apply one UNDO step to an entity list (pure: returns the new list).
 * "modify" is object-level — the viewer mutates the entity objects in
 * place via replaceEntity — so it returns the list unchanged.
 */
export function undoEntityList(list: DxfEntity[], act: HistoryAction): DxfEntity[] {
  switch (act.type) {
    case "add": {
      const added = new Set(act.entities ?? []);
      return list.filter((e) => !added.has(e));
    }
    case "delete": {
      const removed = act.entities ?? [];
      if (act.indices && act.indices.length === removed.length) {
        // Restore each entity at the index it occupied before the
        // delete (pairs sorted by index, inserted ascending — an earlier
        // insert shifts later indices into place). Without indices the
        // legacy append below is the only option.
        const pairs = removed
          .map((e, i) => ({ e, idx: act.indices![i] }))
          .sort((a, b) => a.idx - b.idx);
        const out = [...list];
        for (const { e, idx } of pairs) out.splice(Math.min(Math.max(idx, 0), out.length), 0, e);
        return out;
      }
      return [...list, ...removed];
    }
    case "modify":
      return list;
    case "order":
      return act.orderBefore ? act.orderBefore.slice() : list;
    case "replace": {
      const after = new Set(act.after ?? []);
      return [...list.filter((e) => !after.has(e)), ...(act.before ?? [])];
    }
  }
}

/** Apply one REDO step to an entity list (pure: returns the new list). */
export function redoEntityList(list: DxfEntity[], act: HistoryAction): DxfEntity[] {
  switch (act.type) {
    case "add":
      return [...list, ...(act.entities ?? [])];
    case "delete": {
      const removed = new Set(act.entities ?? []);
      return list.filter((e) => !removed.has(e));
    }
    case "modify":
      return list;
    case "order":
      return act.orderAfter ? act.orderAfter.slice() : list;
    case "replace": {
      const before = new Set(act.before ?? []);
      return [...list.filter((e) => !before.has(e)), ...(act.after ?? [])];
    }
  }
}

export function prefixXrefLayers(
  layers: DxfLayer[],
  entities: DxfEntity[],
  xrefName: string,
): { layers: DxfLayer[]; entities: DxfEntity[] } {
  const prefix = `XREF_${xrefName}|`;
  const layerMap = new Map<string, string>();
  const newLayers: DxfLayer[] = layers.map((l) => {
    const nn = prefix + l.name;
    layerMap.set(l.name, nn);
    return { ...l, name: nn };
  });
  const newEnts = entities.map((e) => ({
    ...e,
    layer: layerMap.get(e.layer) ?? prefix + e.layer,
  }));
  return { layers: newLayers, entities: newEnts };
}

/** Build a double-line (MLINE) as two parallel LINE entities + optional center. */
export function mlinePair(
  a: { x: number; y: number },
  b: { x: number; y: number },
  width: number,
  layer: string,
  props?: Partial<DxfEntity>,
): DxfEntity[] {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (width / 2);
  const ny = (dx / len) * (width / 2);
  const base = { layer, ...(props as object) };
  return [
    { type: "LINE", ...base, start: { x: a.x + nx, y: a.y + ny }, end: { x: b.x + nx, y: b.y + ny } } as DxfEntity,
    { type: "LINE", ...base, start: { x: a.x - nx, y: a.y - ny }, end: { x: b.x - nx, y: b.y - ny } } as DxfEntity,
  ];
}

/** Find/replace in TEXT entities. Returns number of replacements. */
export function replaceText(
  ents: DxfEntity[],
  find: string,
  replace: string,
  opts?: { all?: boolean; caseSensitive?: boolean },
): { count: number; entities: DxfEntity[] } {
  if (!find) return { count: 0, entities: ents };
  const all = opts?.all !== false;
  const cs = !!opts?.caseSensitive;
  let count = 0;
  const out = ents.map((e) => {
    if (e.type !== "TEXT") return e;
    const v = String((e as any).value ?? "");
    const hay = cs ? v : v.toLowerCase();
    const needle = cs ? find : find.toLowerCase();
    if (!hay.includes(needle)) return e;
    const next = cs
      ? (all ? v.split(find).join(replace) : v.replace(find, replace))
      : v.replace(new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), all ? "gi" : "i"), replace);
    if (next === v) return e;
    count++;
    return { ...e, value: next } as DxfEntity;
  });
  return { count, entities: out };
}

/** Closed polyline area via shoelace (for REGION report). */
export function polylineArea(pts: Array<{ x: number; y: number }>): number {
  if (pts.length < 3) return 0;
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) * 0.5;
}

export function isClosedPoly(e: DxfEntity): boolean {
  if (e.type !== "LWPOLYLINE") return false;
  const p = e.points;
  if (!p || p.length < 3) return false;
  if ((e as any).closed) return true;
  const a = p[0], b = p[p.length - 1];
  return Math.hypot(a.x - b.x, a.y - b.y) < 1e-6 * (1 + Math.hypot(a.x, a.y));
}
