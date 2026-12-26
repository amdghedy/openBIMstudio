/**
 * Interactive layer for annotations in the Views panel.
 *
 * Wired from views-panel renderCurrent for plan / RCP views (Batch 0b
 * fix 5), drafting / detail views (Batch 3 Wave 1) and section /
 * elevation views (Batch 5 Wave 4): click selects a dimension / tag /
 * note / detail item / marker / cloud, drag moves what can move,
 * Delete / Backspace and the context menu delete records, and the
 * context menu edits them (tag/note/dimension types, detail
 * component rotation/scale, repeating spacing/count/component,
 * break style, delta corner) and hides any of them in this view
 * only. Every mutation is one history command and reports through
 * onCommit so cached sheet scenes can be invalidated.
 *
 * Scope, honestly: canonical annotations (annotations.ts), detail
 * items (detail-items.ts), markers (section / elevation / detail
 * callout, for per-view hiding) and revision clouds (delta corner)
 * are hit-testable. Plan Workspace annotations projected into this
 * panel (#738) draw but are not hit-testable — they belong to the
 * workspace's own records and edit in the Plan Workspace properties
 * panel (Batch 5 Wave 1); their section markers are the exception,
 * hit-tested here so they can be hidden in this view.
 * Canonical dimensions edit here via the context menu: type, text
 * override/reset, EQ (chains), lock, text position, offset.
 * Dimensions/tags whose element is gone resolve to no entities (and
 * references carry no usable cached position), so they draw nothing
 * and cannot be selected or deleted from the canvas.
 */

import { getElements, getGrids, getLevels } from "../../features/authoring";
import { history } from "../../features/history";
import { isReviewMode } from "../review/review-state";
import { isViewOnly } from "../collaboration/share-session";
import {
  getDimensions, getTags, getNotes, updateDimension, updateTag, updateNote,
  setDimensions, setTags, setNotes, getCallouts, getDetailCallouts,
} from "./annotations";
import {
  getDetailItems, setDetailItems, detailItemEntities, moveDetailItem,
  updateDetailItem, resolveViewReferenceLabel,
  type DetailItem,
} from "./detail-items";
import { listComponents } from "../detail-components/types";
import { elevationMarkerEntities, elevationMarkers } from "./elevation-marker";
import { planAnnotationSet } from "./plan-annotation-source";
import { sectionMarkerKey } from "./plan-annotation-geometry";
import {
  hiddenAnnotationIdSet, hiddenMarkerKeys,
  elevationMarkerKey, calloutMarkerKey,
} from "./annotation-visibility";
import { listSheets } from "../sheets/sheets";
import { getNorthState } from "../north/north";
import { mirrorEntities } from "./mirror-scene";
import {
  listAllRevisions, listCloudsVisibleInView, updateCloudDef,
  type DeltaCorner,
} from "../revisions/model";
import { cloudPolygonToPolyline, revisionDeltaTag } from "../revisions/cloud-renderer";
import {
  getSelection, setSelection, clearSelection, deleteAnnotation,
  type AnnotationRef,
} from "./annotation-store";
import {
  dimensionOffsetFromDrag, tagOffsetFromDrag, notePositionFromDrag,
} from "./annotation-drag-math";
import { resolveDimension } from "./dimension-engine";
import { openDimensionTypesDialog } from "./dimension-types-dialog";
import { getDimensionType } from "./dimension-types";
import { openTextTypesDialog } from "./text-types-dialog";
import { resolveNoteStyle, type TextAlign } from "./text-types";
import { promptLine } from "../../features/form-modal";
import { resolveTag } from "./tag-engine";
import { openTagTypesDialog } from "./tag-types-dialog";
import { getTagType } from "./tag-types";
import type { ViewDef } from "./types";
import { annotationSourceViewId, getView, listViews, updateView } from "./store";
import { paperToWorld, type SceneEntity } from "./scene";

const HIT_TOLERANCE_PX = 8;
const DRAG_THRESHOLD_PX = 4;

interface ResolvedEntity {
  ref: AnnotationRef;
  entities: SceneEntity[];
}

export interface AnnotationBounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

function aabbOfEntities(entities: SceneEntity[]): AnnotationBounds | null {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  let any = false;
  const consider = (x: number, z: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    any = true;
  };
  for (const e of entities) {
    if (e.kind === "line") { consider(e.x1, e.z1); consider(e.x2, e.z2); }
    else if (e.kind === "polyline") { for (const [x, z] of e.points) consider(x, z); }
    else if (e.kind === "arc") { consider(e.cx - e.r, e.cz - e.r); consider(e.cx + e.r, e.cz + e.r); }
    else if (e.kind === "circle") { consider(e.cx - e.r, e.cz - e.r); consider(e.cx + e.r, e.cz + e.r); }
    else if (e.kind === "text" || e.kind === "symbol") { consider(e.x, e.z); }
  }
  return any ? { minX, minZ, maxX, maxZ } : null;
}

/** Section stored-frame sign (see tools.ts / annotation-layer). */
function sectionSign(view: ViewDef): number {
  return view.kind === "section" && view.section?.lookDir === "left" ? -1 : 1;
}

function resolveAll(view: ViewDef): ResolvedEntity[] {
  // Dependent view: the records live on the primary, and the ref names
  // the primary so a drag/delete here edits the shared record (which is
  // what sharing means), instead of hit-testing an empty store.
  // Hiding, by contrast, writes the displayed view's lists.
  const sourceId = annotationSourceViewId(view.id);
  const elements = getElements();
  // Datum context for dimension/tag references (references.ts).
  const refCtx = { grids: getGrids(), levels: getLevels() };
  const out: ResolvedEntity[] = [];
  const hiddenIds = hiddenAnnotationIdSet(view);
  const hiddenMarkers = hiddenMarkerKeys(view);
  const sign = sectionSign(view);
  const framed = (entities: SceneEntity[]): SceneEntity[] =>
    sign < 0 ? mirrorEntities(entities) : entities;
  // Per-kind allowlist, mirroring annotation-layer: dims/tags are
  // plan-frame; notes + detail items hit-test in every frame they
  // draw in (plan, detail, drafting, section, elevation).
  const planLike = view.kind === "plan" || view.kind === "rcp";
  for (const d of planLike ? getDimensions(sourceId) : []) {
    if (hiddenIds.has(d.id)) continue;
    const r = resolveDimension(d, elements, view.scale, refCtx);
    // Invalid (lost element): no entities, no position to hit or draw.
    if (r.valid) out.push({ ref: { kind: "dimension", id: d.id, viewId: sourceId }, entities: r.entities });
  }
  for (const t of planLike ? getTags(sourceId) : []) {
    if (hiddenIds.has(t.id)) continue;
    const r = resolveTag(t, elements, view.scale, refCtx);
    // Orphaned tags draw their "?" mark (Batch 5 Wave 3) and stay
    // hit-testable so they can be deleted from here.
    if (r.entities.length) out.push({ ref: { kind: "tag", id: t.id, viewId: sourceId }, entities: r.entities });
  }
  for (const n of getNotes(sourceId)) {
    if (hiddenIds.has(n.id)) continue;
    out.push({
      ref: { kind: "note", id: n.id, viewId: sourceId },
      entities: framed([{
        kind: "text", x: n.x, z: n.z, text: n.text,
        anchor: n.anchor, sizePt: n.sizePt, rotation: n.rotation, color: n.color,
      }]),
    });
  }
  {
    const ctx = {
      trueNorthAngle: getNorthState().trueNorthAngle,
      viewReferenceLabel: (targetId: string) => resolveViewReferenceLabel(
        targetId, listSheets(), (id) => getView(id)?.name ?? null,
      ),
    };
    for (const item of getDetailItems(sourceId)) {
      if (hiddenIds.has(item.id)) continue;
      const entities = framed(detailItemEntities(item, view.scale, ctx));
      if (entities.length) {
        out.push({ ref: { kind: "detail-item", id: item.id, viewId: sourceId }, entities });
      }
    }
  }
  if (planLike) {
    // Markers (Batch 5 Wave 4): hit-testable so the context menu
    // can hide one in this view (and open its view). The ref id is
    // the marker key; viewId is the displayed view, whose hide
    // list the menu writes. Canonical + plan-workspace section
    // markers, detail callouts, derived elevation markers.
    const markerLine = (
      start: [number, number], end: [number, number],
    ): SceneEntity[] => [{
      kind: "line", x1: start[0], z1: start[1], x2: end[0], z2: end[1],
      stroke: { color: "#dc2626", widthPt: 0.35, dash: null },
    }];
    for (const c of getCallouts(sourceId)) {
      const key = sectionMarkerKey(c);
      if (hiddenMarkers.has(key)) continue;
      out.push({
        ref: { kind: "marker", id: key, viewId: view.id },
        entities: markerLine(c.start, c.end),
      });
    }
    for (const c of planAnnotationSet()?.callouts ?? []) {
      if (c.viewId && c.viewId !== sourceId) continue;
      const key = sectionMarkerKey(c);
      if (hiddenMarkers.has(key)) continue;
      out.push({
        ref: { kind: "marker", id: key, viewId: view.id },
        entities: markerLine(c.start, c.end),
      });
    }
    for (const c of getDetailCallouts(sourceId)) {
      const key = calloutMarkerKey(c.id);
      if (hiddenMarkers.has(key)) continue;
      const { x, y, w, h } = c.region;
      out.push({
        ref: { kind: "marker", id: key, viewId: view.id },
        entities: [{
          kind: "polyline",
          points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]],
          closed: true,
          stroke: { color: c.color, widthPt: 0.35, dash: null },
        }],
      });
    }
    for (const marker of elevationMarkers(listViews())) {
      const key = elevationMarkerKey(marker.viewId);
      if (hiddenMarkers.has(key)) continue;
      out.push({
        ref: { kind: "marker", id: key, viewId: view.id },
        entities: elevationMarkerEntities(marker, view.scale),
      });
    }
    // Revision clouds: outline + delta tag, for the delta-corner
    // and hide-in-view menu. The cloud record itself deletes from
    // Revision Settings, never from Delete here.
    const revisionById = new Map(listAllRevisions().map((r) => [r.id, r]));
    for (const cloud of listCloudsVisibleInView(sourceId)) {
      if (hiddenIds.has(cloud.id)) continue;
      const pts = cloudPolygonToPolyline(cloud.points, paperToWorld(2.5, view.scale));
      if (pts.length < 3) continue;
      const entities: SceneEntity[] = [{
        kind: "polyline", points: pts, closed: true,
        stroke: { color: "#ef4444", widthPt: 0.25, dash: null },
      }];
      const revision = revisionById.get(cloud.revisionId);
      const tag = revisionDeltaTag(
        cloud.points, paperToWorld(7, view.scale),
        cloud.deltaCorner ?? "ne", cloud.deltaOffset ?? null,
      );
      if (revision && tag) {
        entities.push({
          kind: "polyline", points: tag.triangle, closed: true,
          stroke: { color: "#ef4444", widthPt: 0.35, dash: null },
          fill: { color: "#ffffff", opacity: 1 },
        });
      }
      out.push({
        ref: { kind: "cloud", id: cloud.id, viewId: sourceId },
        entities,
      });
    }
  }
  return out;
}

/** World-space bounds of one annotation, for the selection overlay. */
export function annotationBounds(view: ViewDef, ref: AnnotationRef): AnnotationBounds | null {
  const hit = resolveAll(view).find((r) => r.ref.kind === ref.kind && r.ref.id === ref.id);
  return hit ? aabbOfEntities(hit.entities) : null;
}

function distToSegment(
  px: number, pz: number, x1: number, z1: number, x2: number, z2: number,
): number {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len2 = dx * dx + dz * dz;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / len2));
  return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz));
}

function pointInPolygon(px: number, pz: number, points: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, zi] = points[i];
    const [xj, zj] = points[j];
    if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Distance from a world point to one drawn entity. Hit-testing against
 * the actual geometry (not the bounding box) matters: a dimension's
 * AABB spans its extension lines, so box hit-testing hijacked element
 * selection clicks anywhere inside that rectangle.
 */
function entityDistance(e: SceneEntity, x: number, z: number, viewScale: number): number {
  switch (e.kind) {
    case "line":
      return distToSegment(x, z, e.x1, e.z1, e.x2, e.z2);
    case "polyline": {
      if (e.points.length === 0) return Infinity;
      if (e.closed && e.points.length > 2 && pointInPolygon(x, z, e.points)) return 0;
      let best = Infinity;
      const n = e.closed ? e.points.length : e.points.length - 1;
      for (let i = 0; i < n; i++) {
        const [x1, z1] = e.points[i];
        const [x2, z2] = e.points[(i + 1) % e.points.length];
        best = Math.min(best, distToSegment(x, z, x1, z1, x2, z2));
      }
      return best;
    }
    case "arc":
    case "circle":
      return Math.abs(Math.hypot(x - e.cx, z - e.cz) - e.r);
    case "text": {
      // Approximate the text run as a segment from its anchor. The SVG
      // renderer rotates in screen coords (y = -z), so the world-space
      // direction is (cos r, -sin r).
      const height = paperToWorld(e.sizePt, viewScale);
      const width = Math.max(height, e.text.length * height * 0.55);
      const rad = ((e.rotation || 0) * Math.PI) / 180;
      const ux = Math.cos(rad);
      const uz = -Math.sin(rad);
      const from = e.anchor === "middle" ? -width / 2 : e.anchor === "end" ? -width : 0;
      const to = from + width;
      return distToSegment(x, z, e.x + ux * from, e.z + uz * from, e.x + ux * to, e.z + uz * to);
    }
    case "symbol":
      return Math.hypot(x - e.x, z - e.z);
    case "hatch":
      return pointInPolygon(x, z, e.polygon) ? 0 : Infinity;
    case "image":
      // Top-left corner + w/h down: inside the rect hits.
      return x >= e.x && x <= e.x + e.w && z <= e.z && z >= e.z - e.h
        ? 0
        : Infinity;
  }
}

function hitTest(view: ViewDef, worldX: number, worldZ: number, tolerance: number): AnnotationRef | null {
  let best: { ref: AnnotationRef; dist: number } | null = null;
  for (const r of resolveAll(view)) {
    for (const e of r.entities) {
      const d = entityDistance(e, worldX, worldZ, view.scale);
      if (d <= tolerance && (!best || d < best.dist)) best = { ref: r.ref, dist: d };
    }
  }
  return best ? best.ref : null;
}

function svgPointToWorld(
  svg: SVGSVGElement, clientX: number, clientY: number,
): { x: number; z: number; worldTol: number; worldPerPx: number } | null {
  const rect = svg.getBoundingClientRect();
  const vb = svg.viewBox.baseVal;
  if (!rect.width || !rect.height || !vb.width) return null;
  const px = ((clientX - rect.left) / rect.width) * vb.width + vb.x;
  const py = ((clientY - rect.top) / rect.height) * vb.height + vb.y;
  const worldPerPx = vb.width / rect.width;
  return { x: px, z: -py, worldTol: worldPerPx * HIT_TOLERANCE_PX, worldPerPx };
}

/** Same guards tools.setTool applies to annotation creation: a view-only
 *  share link and review mode may select, never edit. */
function editingBlocked(): boolean {
  return isViewOnly() || isReviewMode();
}

// ── History-wrapped mutations ─────────────────────────────────────────
// onCommit fires after every committed change (including undo/redo of
// it) so the caller can invalidate cached sheet scenes; it never fires
// per mousemove during a drag.

function commitMutation(
  label: string,
  apply: () => void,
  revert: () => void,
  onRerender: () => void,
  onCommit?: () => void,
): void {
  apply();
  onRerender();
  onCommit?.();
  history.push({
    label,
    apply: () => { apply(); onRerender(); onCommit?.(); },
    revert: () => { revert(); onRerender(); onCommit?.(); },
  });
}

function captureForUndo(ref: AnnotationRef): unknown {
  const record =
    ref.kind === "dimension" ? getDimensions(ref.viewId).find((x) => x.id === ref.id)
    : ref.kind === "tag" ? getTags(ref.viewId).find((x) => x.id === ref.id)
    : ref.kind === "detail-item" ? getDetailItems(ref.viewId).find((x) => x.id === ref.id)
    : getNotes(ref.viewId).find((x) => x.id === ref.id);
  return record ? JSON.parse(JSON.stringify(record)) as unknown : null;
}

function restoreFromUndo(ref: AnnotationRef, snap: unknown): void {
  if (!snap || typeof snap !== "object") return;
  const id = (snap as { id?: unknown }).id;
  if (ref.kind === "dimension") {
    const arr = getDimensions(ref.viewId).slice();
    if (!arr.some((d) => d.id === id)) arr.push(snap as (typeof arr)[number]);
    setDimensions(ref.viewId, arr);
  } else if (ref.kind === "tag") {
    const arr = getTags(ref.viewId).slice();
    if (!arr.some((t) => t.id === id)) arr.push(snap as (typeof arr)[number]);
    setTags(ref.viewId, arr);
  } else if (ref.kind === "detail-item") {
    const arr = getDetailItems(ref.viewId).slice();
    if (!arr.some((n) => n.id === id)) arr.push(snap as (typeof arr)[number]);
    setDetailItems(ref.viewId, arr);
  } else {
    const arr = getNotes(ref.viewId).slice();
    if (!arr.some((n) => n.id === id)) arr.push(snap as (typeof arr)[number]);
    setNotes(ref.viewId, arr);
  }
}

/** One delete path for the Delete key and the context menu alike. */
function deleteWithHistory(
  ref: AnnotationRef, onRerender: () => void, onCommit?: () => void,
): void {
  if (ref.kind === "marker" || ref.kind === "cloud") {
    // Markers hide per view (context menu); the section/elevation
    // view itself deletes from the view list. Clouds delete from
    // Revision Settings. Delete here must not fake either.
    window.dispatchEvent(new CustomEvent("obs-toast", {
      detail: {
        message: ref.kind === "marker"
          ? "Markers are not deleted from here - right-click to hide it in this view, or delete its view from the list."
          : "Revision clouds delete from Revision Settings - right-click to move its delta tag or hide it in this view.",
        kind: "warn",
      },
    }));
    return;
  }
  if (ref.kind === "dimension") {
    const dim = getDimensions(ref.viewId).find((d) => d.id === ref.id);
    if (dim?.locked) {
      window.dispatchEvent(new CustomEvent("obs-toast", {
        detail: { message: "This dimension is locked - unlock it before deleting.", kind: "warn" },
      }));
      return;
    }
  }
  const snapshot = captureForUndo(ref);
  commitMutation(
    "Delete annotation",
    () => { deleteAnnotation(ref); },
    () => { restoreFromUndo(ref, snapshot); },
    onRerender,
    onCommit,
  );
}

// ── Context menu ──────────────────────────────────────────────────────

let ctxMenu: HTMLDivElement | null = null;
function ensureCtxMenu(): HTMLDivElement {
  if (ctxMenu) return ctxMenu;
  ctxMenu = document.createElement("div");
  ctxMenu.style.cssText =
    "position:fixed;z-index:9700;display:none;min-width:180px;" +
    "background:#1c1e28;color:#e8eaf0;border:1px solid #2a2e3a;" +
    "border-radius:6px;box-shadow:0 12px 30px rgba(0,0,0,.55);" +
    "font:12px system-ui,sans-serif;padding:4px 0";
  ctxMenu.onmousedown = (e) => e.stopPropagation();
  document.body.appendChild(ctxMenu);
  return ctxMenu;
}

function closeCtxMenu(): void {
  if (ctxMenu) ctxMenu.style.display = "none";
}

function mkCtxRow(label: string, onClick: () => void, danger = false): HTMLElement {
  const row = document.createElement("div");
  row.textContent = label;
  row.style.cssText =
    "padding:6px 14px;cursor:pointer;font-size:12px;" +
    (danger ? "color:#fca5a5;" : "");
  row.onmouseenter = () => { row.style.background = "rgba(56,189,248,.14)"; };
  row.onmouseleave = () => { row.style.background = "transparent"; };
  row.onclick = (ev) => { ev.stopPropagation(); closeCtxMenu(); onClick(); };
  return row;
}


/**
 * Detail-item editing rows (Batch 5 Wave 4): component rotation /
 * scale, repeating spacing / count / component, break style/size,
 * north-arrow size, view-reference retarget, drafting-dimension
 * offset. Every edit prompts, validates honestly (an invalid value
 * changes nothing and says so), and is one history command.
 */
function addDetailItemMenuRows(
  menu: HTMLDivElement,
  item: DetailItem,
  ref: AnnotationRef,
  onRerender: () => void,
  onCommit?: () => void,
): void {
  const edit = (
    label: string,
    patch: Partial<DetailItem>,
    revert: Partial<DetailItem>,
  ) => commitMutation(
    label,
    () => { updateDetailItem(ref.viewId, ref.id, patch); },
    () => { updateDetailItem(ref.viewId, ref.id, revert); },
    onRerender, onCommit,
  );
  const numPrompt = async (
    title: string, label: string, current: string,
    valid: (v: number) => boolean, range: string,
  ): Promise<number | null> => {
    const raw = await promptLine(title, label, current);
    if (raw == null) return null;
    const v = Number(raw.trim());
    if (!Number.isFinite(v) || !valid(v)) {
      toast(`Not changed: enter ${range}.`, "warn");
      return null;
    }
    return v;
  };
  const componentRow = (currentId: string) => {
    menu.appendChild(mkCtxRow(`Component: ${currentId}…`, () => {
      void (async () => {
        const list = listComponents();
        const raw = await promptLine(
          "Detail component",
          `Component (${list.map((c) => c.id).join(", ")})`,
          currentId,
        );
        if (raw == null) return;
        const wanted = raw.trim().toLowerCase();
        const found = list.find(
          (c) => c.id.toLowerCase() === wanted || c.name.toLowerCase() === wanted,
        );
        if (!found) {
          toast(`Not changed: no detail component "${raw.trim()}".`, "warn");
          return;
        }
        edit("Change detail component",
          { componentId: found.id } as Partial<DetailItem>,
          { componentId: currentId } as Partial<DetailItem>);
      })();
    }));
  };
  if (item.kind === "component" || item.kind === "repeating") {
    componentRow(item.componentId);
    menu.appendChild(mkCtxRow(`Rotation: ${item.rotation}°…`, () => {
      void (async () => {
        const v = await numPrompt(
          "Rotation", "Rotation in degrees (counter-clockwise)",
          String(item.rotation), () => true, "a number of degrees",
        );
        if (v === null) return;
        edit("Rotate detail component",
          { rotation: v } as Partial<DetailItem>,
          { rotation: item.rotation } as Partial<DetailItem>);
      })();
    }));
    menu.appendChild(mkCtxRow(`Scale: ${item.scale}×…`, () => {
      void (async () => {
        const v = await numPrompt(
          "Scale", "Scale multiplier on true mm size",
          String(item.scale), (x) => x > 0 && x <= 100,
          "a scale above 0 and at most 100",
        );
        if (v === null) return;
        edit("Scale detail component",
          { scale: v } as Partial<DetailItem>,
          { scale: item.scale } as Partial<DetailItem>);
      })();
    }));
  }
  if (item.kind === "repeating") {
    menu.appendChild(mkCtxRow(`Spacing: ${item.spacingMm} mm…`, () => {
      void (async () => {
        const v = await numPrompt(
          "Repeating detail", "Spacing between copies (frame mm)",
          String(item.spacingMm), (x) => x >= 1 && x <= 100000,
          "a spacing of at least 1 mm",
        );
        if (v === null) return;
        edit("Change repeating spacing",
          { spacingMm: v } as Partial<DetailItem>,
          { spacingMm: item.spacingMm } as Partial<DetailItem>);
      })();
    }));
    menu.appendChild(mkCtxRow(
      item.count ? `Count: ${item.count} (exact)…` : "Count: fill to end…",
      () => {
        void (async () => {
          const raw = await promptLine(
            "Repeating detail",
            "Exact copy count (empty = fill the run to its end)",
            item.count ? String(item.count) : "",
          );
          if (raw == null) return;
          const trimmed = raw.trim();
          if (!trimmed) {
            edit("Repeating detail fills run",
              { count: undefined } as Partial<DetailItem>,
              { count: item.count } as Partial<DetailItem>);
            return;
          }
          const v = Number(trimmed);
          if (!Number.isInteger(v) || v < 1 || v > 500) {
            toast("Not changed: enter a whole count from 1 to 500, or empty to fill.", "warn");
            return;
          }
          edit("Change repeating count",
            { count: v } as Partial<DetailItem>,
            { count: item.count } as Partial<DetailItem>);
        })();
      },
    ));
  }
  if (item.kind === "break-line") {
    const next = item.style === "zigzag" ? "s" : "zigzag";
    menu.appendChild(mkCtxRow(
      `Break style: ${item.style === "s" ? "S" : "zigzag"} (click for ${next === "s" ? "S" : "zigzag"})`,
      () => edit("Change break style",
        { style: next } as Partial<DetailItem>,
        { style: item.style } as Partial<DetailItem>),
    ));
    menu.appendChild(mkCtxRow(`Break size: ${item.sizeMm ?? 3} mm…`, () => {
      void (async () => {
        const v = await numPrompt(
          "Break line", "Break amplitude (paper mm)",
          String(item.sizeMm ?? 3), (x) => x >= 0.5 && x <= 30,
          "a size from 0.5 to 30 mm",
        );
        if (v === null) return;
        edit("Change break size",
          { sizeMm: v } as Partial<DetailItem>,
          { sizeMm: item.sizeMm } as Partial<DetailItem>);
      })();
    }));
  }
  if (item.kind === "north-arrow") {
    menu.appendChild(mkCtxRow(`Arrow size: ${item.sizeMm ?? 16} mm…`, () => {
      void (async () => {
        const v = await numPrompt(
          "North arrow", "Bubble diameter (paper mm)",
          String(item.sizeMm ?? 16), (x) => x >= 4 && x <= 80,
          "a diameter from 4 to 80 mm",
        );
        if (v === null) return;
        edit("Resize north arrow",
          { sizeMm: v } as Partial<DetailItem>,
          { sizeMm: item.sizeMm } as Partial<DetailItem>);
      })();
    }));
  }
  if (item.kind === "view-reference") {
    const target = getView(item.targetViewId);
    if (target) {
      menu.appendChild(mkCtxRow(`Open "${target.name}"`, () => {
        window.dispatchEvent(new CustomEvent("obs:open-view", {
          detail: { viewId: target.id },
        }));
      }));
    }
    menu.appendChild(mkCtxRow(
      `References: ${target?.name ?? "view deleted"}…`,
      () => {
        void (async () => {
          const views = listViews().filter((v) => v.id !== ref.viewId);
          const raw = await promptLine(
            "View reference",
            `Referenced view (${views.map((v) => v.name).join(", ")})`,
            target?.name ?? "",
          );
          if (raw == null) return;
          const wanted = raw.trim().toLowerCase();
          const found = views.find(
            (v) => v.name.toLowerCase() === wanted || v.id === raw.trim(),
          );
          if (!found) {
            toast(`Not changed: no view "${raw.trim()}".`, "warn");
            return;
          }
          edit("Retarget view reference",
            { targetViewId: found.id } as Partial<DetailItem>,
            { targetViewId: item.targetViewId } as Partial<DetailItem>);
        })();
      },
    ));
  }
  if (item.kind === "drafting-dimension") {
    menu.appendChild(mkCtxRow(`Offset: ${item.offsetMm} mm…`, () => {
      void (async () => {
        const v = await numPrompt(
          "Drafting dimension", "Dimension-line offset (paper mm, signed)",
          String(item.offsetMm), (x) => x !== 0 && Math.abs(x) <= 100,
          "a non-zero offset within 100 mm",
        );
        if (v === null) return;
        edit("Change dimension offset",
          { offsetMm: v } as Partial<DetailItem>,
          { offsetMm: item.offsetMm } as Partial<DetailItem>);
      })();
    }));
  }
}

function toast(message: string, kind: "info" | "warn" | "success" = "info"): void {
  window.dispatchEvent(new CustomEvent("obs-toast", {
    detail: { message, kind },
  }));
}

function openCtxMenu(
  ref: AnnotationRef, displayedView: ViewDef, clientX: number, clientY: number,
  onRerender: () => void, onCommit?: () => void,
): void {
  const menu = ensureCtxMenu();
  menu.innerHTML = "";
  // Per-view hiding (Batch 5 Wave 4): writes the DISPLAYED view's
  // hide lists (a dependent hides the primary's annotation here
  // only), one history command, record untouched.
  const hideInView = (label: string) => {
    const beforeMarkers = [...(getView(displayedView.id)?.hiddenMarkers ?? [])];
    const beforeIds = [...(getView(displayedView.id)?.hiddenAnnotationIds ?? [])];
    commitMutation(
      label,
      () => {
        const v = getView(displayedView.id);
        if (!v) return;
        if (ref.kind === "marker") {
          updateView(displayedView.id, {
            hiddenMarkers: [...new Set([...(v.hiddenMarkers ?? []), ref.id])],
          });
        } else {
          updateView(displayedView.id, {
            hiddenAnnotationIds: [...new Set([...(v.hiddenAnnotationIds ?? []), ref.id])],
          });
        }
        clearSelection();
      },
      () => {
        updateView(displayedView.id, {
          hiddenMarkers: beforeMarkers,
          hiddenAnnotationIds: beforeIds,
        });
      },
      onRerender, onCommit,
    );
    toast(`Hidden in "${displayedView.name}" only - Unhide All in the toolbar brings it back.`);
  };
  if (ref.kind !== "marker" && ref.kind !== "cloud") {
    menu.appendChild(mkCtxRow("Delete", () => {
      deleteWithHistory(ref, onRerender, onCommit);
      toast("Annotation deleted");
    }, true));
  }
  if (ref.kind === "marker") {
    // The view this marker opens, when its key names one.
    const linkedId = ref.id.startsWith("section-view:")
      ? ref.id.slice("section-view:".length)
      : ref.id.startsWith("elevation:")
        ? ref.id.slice("elevation:".length)
        : ref.id.startsWith("callout:")
          ? getDetailCallouts(annotationSourceViewId(displayedView.id))
            .find((c) => calloutMarkerKey(c.id) === ref.id)?.linkedViewId ?? null
          : null;
    if (linkedId && getView(linkedId)) {
      menu.appendChild(mkCtxRow(`Open "${getView(linkedId)!.name}"`, () => {
        window.dispatchEvent(new CustomEvent("obs:open-view", {
          detail: { viewId: linkedId },
        }));
      }));
    }
    menu.appendChild(mkCtxRow(
      `Hide marker in this view ("${displayedView.name}")`,
      () => hideInView("Hide marker in view"),
    ));
  }
  if (ref.kind === "cloud") {
    const cloud = listCloudsVisibleInView(ref.viewId).find((c) => c.id === ref.id);
    if (cloud) {
      const cornerName: Record<DeltaCorner, string> = {
        ne: "north-east", nw: "north-west", sw: "south-west", se: "south-east",
      };
      const order: DeltaCorner[] = ["ne", "nw", "sw", "se"];
      const current = cloud.deltaCorner ?? "ne";
      const next = order[(order.indexOf(current) + 1) % order.length];
      menu.appendChild(mkCtxRow(
        `Delta tag: ${cornerName[current]} (click for ${cornerName[next]})`,
        () => {
          commitMutation(
            "Move delta tag",
            () => { updateCloudDef(ref.id, { deltaCorner: next }); },
            () => { updateCloudDef(ref.id, { deltaCorner: current }); },
            onRerender, onCommit,
          );
        },
      ));
    }
  }
  if (ref.kind === "detail-item") {
    const item = getDetailItems(ref.viewId).find((i) => i.id === ref.id);
    if (item) addDetailItemMenuRows(menu, item, ref, onRerender, onCommit);
  }
  if (ref.kind === "tag") {
    const tag = getTags(ref.viewId).find((t) => t.id === ref.id);
    if (tag) {
      // Tag editing (Batch 5 Wave 3): type assignment through the
      // types dialog, orientation override, leader add/remove.
      // Every edit is one history command and reaches sheets
      // through the annotation layer, which projects this record.
      menu.appendChild(mkCtxRow(
        `Tag type: ${tag.typeId ? getTagType(tag.typeId).name : "legacy (no type)"}…`,
        () => {
          openTagTypesDialog({
            selectedTypeId: tag.typeId,
            usageCount: (id) => getTags(ref.viewId).filter((t) => t.typeId === id).length,
            onAssign: (typeId) => {
              const before = tag.typeId;
              commitMutation(
                "Change tag type",
                () => { updateTag(ref.viewId, ref.id, { typeId }); },
                () => { updateTag(ref.viewId, ref.id, { typeId: before }); },
                onRerender, onCommit,
              );
            },
          });
        },
      ));
      const orientation = tag.orientation
        ?? (tag.typeId ? getTagType(tag.typeId).orientation : "horizontal");
      menu.appendChild(mkCtxRow(
        `Orientation: ${orientation} (click to ${orientation === "vertical" ? "make horizontal" : "make vertical"})`,
        () => {
          const before = tag.orientation;
          const after = orientation === "vertical" ? "horizontal" : "vertical";
          commitMutation(
            "Change tag orientation",
            () => { updateTag(ref.viewId, ref.id, { orientation: after }); },
            () => { updateTag(ref.viewId, ref.id, { orientation: before }); },
            onRerender, onCommit,
          );
        },
      ));
      menu.appendChild(mkCtxRow(tag.leader ? "Remove leader" : "Add leader", () => {
        const before = tag.leader;
        commitMutation(
          before ? "Remove tag leader" : "Add tag leader",
          () => { updateTag(ref.viewId, ref.id, { leader: !before, leaderShape: "straight" }); },
          () => { updateTag(ref.viewId, ref.id, { leader: before }); },
          onRerender, onCommit,
        );
      }));
      if (!tag.typeId) {
        // Pre-type tags keep the free rotation they were placed with.
        menu.appendChild(mkCtxRow("Rotate 90", () => {
          const before = tag.rotation;
          const after = ((before + 90) % 360) as 0 | 90 | 180 | 270;
          commitMutation(
            "Rotate tag",
            () => { updateTag(ref.viewId, ref.id, { rotation: after }); },
            () => { updateTag(ref.viewId, ref.id, { rotation: before }); },
            onRerender, onCommit,
          );
        }));
      }
    }
  }
  if (ref.kind === "note") {
    const note = getNotes(ref.viewId).find((n) => n.id === ref.id);
    if (note) {
      // Text note editing (Batch 5 Wave 2): content, type,
      // alignment, wrap width, leader removal. Every edit is one
      // history command and reaches sheets through the annotation
      // layer, which projects this same record. (Leader creation is
      // two-click placement / Plan Workspace Add leader; a context
      // menu has no pick to aim at, so it does not fake one.)
      menu.appendChild(mkCtxRow("Edit text…", () => {
        void (async () => {
          const next = await promptLine("Text note", "Note text", note.text);
          if (next == null || !next.trim()) return;
          const before = note.text;
          commitMutation(
            "Edit note text",
            () => { updateNote(ref.viewId, ref.id, { text: next.trim() }); },
            () => { updateNote(ref.viewId, ref.id, { text: before }); },
            onRerender, onCommit,
          );
        })();
      }));
      menu.appendChild(mkCtxRow(`Text type: ${resolveNoteStyle(note).typeId}…`, () => {
        openTextTypesDialog({
          selectedTypeId: resolveNoteStyle(note).typeId,
          onAssign: (typeId) => {
            const before = note.typeId;
            commitMutation(
              "Change note type",
              () => { updateNote(ref.viewId, ref.id, { typeId }); },
              () => { updateNote(ref.viewId, ref.id, { typeId: before }); },
              onRerender, onCommit,
            );
          },
        });
      }));
      const aligns: Array<TextAlign | undefined> = [undefined, "left", "centre", "right"];
      menu.appendChild(mkCtxRow(
        `Alignment: ${note.align ?? "type default"} (click to cycle)`,
        () => {
          const before = note.align;
          const next = aligns[(aligns.indexOf(before) + 1) % aligns.length];
          commitMutation(
            "Change note alignment",
            () => { updateNote(ref.viewId, ref.id, { align: next }); },
            () => { updateNote(ref.viewId, ref.id, { align: before }); },
            onRerender, onCommit,
          );
        },
      ));
      menu.appendChild(mkCtxRow(
        note.widthMm ? `Wrap width: ${note.widthMm} mm…` : "Set wrap width…",
        () => {
          void (async () => {
            const next = await promptLine(
              "Wrap width",
              "Wrap width in paper mm (empty = no wrap)",
              note.widthMm ? String(note.widthMm) : "",
            );
            if (next == null) return;
            const before = note.widthMm;
            const v = Number(next.trim());
            const after = Number.isFinite(v) && v >= 5 ? Math.min(500, v) : undefined;
            commitMutation(
              "Change note wrap width",
              () => { updateNote(ref.viewId, ref.id, { widthMm: after }); },
              () => { updateNote(ref.viewId, ref.id, { widthMm: before }); },
              onRerender, onCommit,
            );
          })();
        },
      ));
      if (note.leader && note.leaderTarget) {
        menu.appendChild(mkCtxRow("Remove leader", () => {
          const beforeTarget = note.leaderTarget;
          commitMutation(
            "Remove note leader",
            () => { updateNote(ref.viewId, ref.id, { leader: false, leaderTarget: undefined }); },
            () => { updateNote(ref.viewId, ref.id, { leader: true, leaderTarget: beforeTarget }); },
            onRerender, onCommit,
          );
        }));
      }
    }
  }
  if (ref.kind === "dimension") {
    const dim = getDimensions(ref.viewId).find((d) => d.id === ref.id);
    if (dim) {
      // Dimension editing (Batch 5 Wave 1): type assignment through
      // the types dialog, text override with reset (prints marked
      // " *"), EQ for chains, lock, text position and offset reset.
      // Every edit is one history command and reaches sheets through
      // the annotation layer, which projects this same record.
      menu.appendChild(mkCtxRow(`Dimension type: ${getDimensionType(dim.styleId).name}…`, () => {
        openDimensionTypesDialog({
          selectedTypeId: dim.styleId,
          onAssign: (typeId) => {
            const before = dim.styleId;
            commitMutation(
              "Change dimension type",
              () => { updateDimension(ref.viewId, ref.id, { styleId: typeId }); },
              () => { updateDimension(ref.viewId, ref.id, { styleId: before }); },
              onRerender, onCommit,
            );
          },
        });
      }));
      menu.appendChild(mkCtxRow("Edit text override…", () => {
        void (async () => {
          const next = await promptLine(
            "Dimension text",
            "Text override - prints with a * marker (leave empty to show the measured value)",
            dim.override ?? "",
          );
          if (next == null) return;
          const before = dim.override;
          const txt = next.trim();
          commitMutation(
            "Edit dimension text",
            () => { updateDimension(ref.viewId, ref.id, { override: txt || undefined }); },
            () => { updateDimension(ref.viewId, ref.id, { override: before }); },
            onRerender, onCommit,
          );
        })();
      }));
      if (dim.override) {
        menu.appendChild(mkCtxRow("Reset text override", () => {
          const before = dim.override;
          commitMutation(
            "Reset dimension text",
            () => { updateDimension(ref.viewId, ref.id, { override: undefined }); },
            () => { updateDimension(ref.viewId, ref.id, { override: before }); },
            onRerender, onCommit,
          );
        }));
      }
      if (dim.kind === "chain") {
        menu.appendChild(mkCtxRow(dim.eq ? "EQ display: on" : "EQ display: off", () => {
          const before = dim.eq;
          commitMutation(
            "Toggle EQ",
            () => { updateDimension(ref.viewId, ref.id, { eq: !before }); },
            () => { updateDimension(ref.viewId, ref.id, { eq: before }); },
            onRerender, onCommit,
          );
          window.dispatchEvent(new CustomEvent("obs-toast", {
            detail: {
              message: !before
                ? "EQ display on - shows EQ while segments match; it does not hold them equal"
                : "EQ display off",
              kind: "info",
            },
          }));
        }));
      }
      menu.appendChild(mkCtxRow(dim.locked ? "Unlock dimension" : "Lock dimension", () => {
        const before = dim.locked;
        commitMutation(
          before ? "Unlock dimension" : "Lock dimension",
          () => { updateDimension(ref.viewId, ref.id, { locked: !before }); },
          () => { updateDimension(ref.viewId, ref.id, { locked: before }); },
          onRerender, onCommit,
        );
      }));
      if (dim.textOffsetMm) {
        menu.appendChild(mkCtxRow("Reset text position", () => {
          const before = dim.textOffsetMm;
          commitMutation(
            "Reset dimension text position",
            () => { updateDimension(ref.viewId, ref.id, { textOffsetMm: undefined }); },
            () => { updateDimension(ref.viewId, ref.id, { textOffsetMm: before }); },
            onRerender, onCommit,
          );
        }));
      }
      menu.appendChild(mkCtxRow(`Reset dimension offset (${getDimensionType(dim.styleId).offsetMm} mm)`, () => {
        const before = dim.offsetMm;
        commitMutation(
          "Reset dimension offset",
          () => { updateDimension(ref.viewId, ref.id, { offsetMm: getDimensionType(dim.styleId).offsetMm }); },
          () => { updateDimension(ref.viewId, ref.id, { offsetMm: before }); },
          onRerender, onCommit,
        );
      }));
    }
  }
  if (ref.kind !== "marker") {
    menu.appendChild(mkCtxRow(
      `Hide in this view ("${displayedView.name}")`,
      () => hideInView("Hide annotation in view"),
    ));
  }
  menu.style.left = clientX + "px";
  menu.style.top = clientY + "px";
  menu.style.display = "block";
  const close = (ev: MouseEvent) => {
    if (ctxMenu && !ctxMenu.contains(ev.target as Node)) {
      closeCtxMenu();
      document.removeEventListener("mousedown", close, true);
    }
  };
  setTimeout(() => document.addEventListener("mousedown", close, true), 0);
}

// ── Delete key ────────────────────────────────────────────────────────
// The callbacks of the most recent attach win, so a re-render (which
// replaces the SVG and re-attaches) never leaves the handler pointing
// at a stale closure, and isActive keeps the key inert while the panel
// is hidden or another tool is armed (the Plan Workspace and 3D view
// own Delete then).
//
// Delete reaches this module through the shortcut registry, not this
// listener: the registry listens in the capture phase and stops
// immediate propagation, so a bubble-phase listener here never saw
// Delete at all (Backspace, unclaimed by the registry, worked).
// default-shortcuts therefore registers delete-annotation ahead of
// delete-selection with `when: annotationDeleteClaimed` — the
// registry's own context mechanism — and the first matching `when`
// wins, so exactly one of annotation / element is deleted. The
// bubble listener below stays as a fallback for a host that never
// installs the registry; when the registry fires it stops immediate
// propagation, so the two paths cannot double-delete.

let keyHandlerInstalled = false;
let latestOnRerender: (() => void) | null = null;
let latestOnCommit: (() => void) | null = null;
let latestIsActive: (() => boolean) | null = null;

/** True while Delete / Backspace belong to the selected annotation:
 *  the Views panel is attached and active, an annotation is selected,
 *  editing is allowed, and focus is not in a form field (the registry
 *  already spares input/textarea/contenteditable; the activeElement
 *  check also spares <select>, which the registry does not). */
export function annotationDeleteClaimed(): boolean {
  if (!latestOnRerender) return false;
  if (latestIsActive && !latestIsActive()) return false;
  if (editingBlocked()) return false;
  const ae = document.activeElement as HTMLElement | null;
  if (ae && (ae.isContentEditable || /^(input|textarea|select)$/i.test(ae.tagName))) return false;
  return getSelection() !== null;
}

/** Delete the selected annotation through the one history path.
 *  Returns false (deleting nothing) when the claim does not hold. */
export function deleteSelectedAnnotation(): boolean {
  if (!annotationDeleteClaimed()) return false;
  const ref = getSelection();
  if (!ref || !latestOnRerender) return false;
  deleteWithHistory(ref, latestOnRerender, latestOnCommit ?? undefined);
  return true;
}

function installKeyHandler(): void {
  if (keyHandlerInstalled) return;
  keyHandlerInstalled = true;
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Delete" && e.key !== "Backspace") return;
    const target = e.target as HTMLElement | null;
    if (target && (target.isContentEditable || /^(input|textarea|select)$/i.test(target.tagName))) return;
    if (deleteSelectedAnnotation()) e.preventDefault();
  });
}

// ── Attach ────────────────────────────────────────────────────────────

export interface InteractionOptions {
  svg: SVGSVGElement;
  view: ViewDef;
  onRerender: () => void;
  /** Fired once per committed change (drag end, menu action, delete,
   *  and their undo/redo) — never per mousemove. */
  onCommit?: () => void;
  /** False while the panel is hidden or a creation/modify tool is
   *  armed: mousedown, context menu and the Delete key all stand down
   *  so the armed tool (or another surface) owns the input. */
  isActive?: () => boolean;
}

interface DragOffsets {
  dimOffset?: number;
  /** Alt+drag on a dimension moves its text (paper-mm offset). */
  dimTextOffset?: [number, number];
  tagOffset?: [number, number];
  notePos?: [number, number];
  /** Detail item: cumulative translation applied so far this drag. */
  itemDelta?: [number, number];
}

export function attachAnnotationInteractions(opts: InteractionOptions): void {
  const { svg, view, onRerender, onCommit, isActive } = opts;
  latestOnRerender = onRerender;
  latestOnCommit = onCommit ?? null;
  latestIsActive = isActive ?? null;
  installKeyHandler();

  const active = (): boolean => !isActive || isActive();

  // The click that follows a select/drag mouseup must not fall through
  // to the panel's tool click handler underneath the annotation. The
  // expiry covers a mouseup outside the SVG, whose click never reaches
  // this handler — without it the flag would eat the next real click.
  let suppressClickUntil = 0;

  let candidate: {
    ref: AnnotationRef; startX: number; startY: number; worldPerPx: number;
    altKey?: boolean;
  } | null = null;
  let dragging = false;
  let startOffsets: DragOffsets = {};

  const applyOffsets = (ref: AnnotationRef, offsets: DragOffsets): void => {
    if (ref.kind === "dimension" && offsets.dimTextOffset) {
      updateDimension(ref.viewId, ref.id, { textOffsetMm: offsets.dimTextOffset });
    } else if (ref.kind === "dimension" && offsets.dimOffset != null) {
      updateDimension(ref.viewId, ref.id, { offsetMm: offsets.dimOffset });
    } else if (ref.kind === "tag" && offsets.tagOffset) {
      updateTag(ref.viewId, ref.id, { offsetMm: offsets.tagOffset });
    } else if (ref.kind === "note" && offsets.notePos) {
      updateNote(ref.viewId, ref.id, { x: offsets.notePos[0], z: offsets.notePos[1] });
    } else if (ref.kind === "detail-item" && offsets.itemDelta) {
      // itemDelta is a translation from the drag-start position; the
      // caller passes the delta to apply now (see onMove / history).
      moveDetailItem(ref.viewId, ref.id, offsets.itemDelta[0], offsets.itemDelta[1]);
    }
  };

  const currentOffsets = (ref: AnnotationRef): DragOffsets => {
    if (ref.kind === "dimension") {
      const d = getDimensions(ref.viewId).find((x) => x.id === ref.id);
      if (!d) return {};
      return candidate?.altKey
        ? { dimTextOffset: d.textOffsetMm ?? [0, 0] }
        : { dimOffset: d.offsetMm };
    }
    if (ref.kind === "tag") {
      const t = getTags(ref.viewId).find((x) => x.id === ref.id);
      return t ? { tagOffset: [t.offsetMm[0], t.offsetMm[1]] } : {};
    }
    if (ref.kind === "detail-item") return { itemDelta: [0, 0] };
    const n = getNotes(ref.viewId).find((x) => x.id === ref.id);
    return n ? { notePos: [n.x, n.z] } : {};
  };

  const onMove = (ev: MouseEvent): void => {
    if (!candidate) return;
    const dx = ev.clientX - candidate.startX;
    const dy = ev.clientY - candidate.startY;
    if (!dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    dragging = true;
    // worldPerPx was cached at mousedown: the first onRerender replaces
    // this SVG, and geometry read off the detached node is all zeroes,
    // which froze the old drag after a single step.
    const ref = candidate.ref;
    if (ref.kind === "dimension" && startOffsets.dimTextOffset) {
      // Alt+drag: move the text, not the line. Paper mm, so the
      // offset reads the same at every view scale.
      const worldToPaper = 1000 / Math.max(1, view.scale);
      updateDimension(ref.viewId, ref.id, {
        textOffsetMm: [
          startOffsets.dimTextOffset[0] + dx * candidate.worldPerPx * worldToPaper,
          startOffsets.dimTextOffset[1] - dy * candidate.worldPerPx * worldToPaper,
        ],
      });
      onRerender();
    } else if (ref.kind === "dimension" && startOffsets.dimOffset != null) {
      const dim = getDimensions(ref.viewId).find((d) => d.id === ref.id);
      if (dim?.locked) {
        if (!dragging) {
          window.dispatchEvent(new CustomEvent("obs-toast", {
            detail: { message: "This dimension is locked - unlock it before moving it.", kind: "warn" },
          }));
        }
        dragging = true;
        return;
      }
      updateDimension(ref.viewId, ref.id, {
        offsetMm: dimensionOffsetFromDrag(startOffsets.dimOffset, dy, candidate.worldPerPx, view.scale),
      });
      onRerender();
    } else if (ref.kind === "tag" && startOffsets.tagOffset) {
      updateTag(ref.viewId, ref.id, {
        offsetMm: tagOffsetFromDrag(startOffsets.tagOffset, dx, dy, candidate.worldPerPx, view.scale),
      });
      onRerender();
    } else if (ref.kind === "note" && startOffsets.notePos) {
      // Section looking left: scene X is reversed, so a rightward
      // drag decreases stored x (sectionSign).
      const [x, z] = notePositionFromDrag(
        startOffsets.notePos, dx * sectionSign(view), dy, candidate.worldPerPx,
      );
      updateNote(ref.viewId, ref.id, { x, z });
      onRerender();
    } else if (ref.kind === "detail-item") {
      // Translate by the increment since the last move event: dx/dy
      // are cumulative from drag start, itemDelta tracks what has
      // already been applied (screen y grows down, world z up).
      const total: [number, number] = [
        dx * candidate.worldPerPx * sectionSign(view),
        -dy * candidate.worldPerPx,
      ];
      const applied = startOffsets.itemDelta ?? [0, 0];
      moveDetailItem(ref.viewId, ref.id, total[0] - applied[0], total[1] - applied[1]);
      startOffsets = { ...startOffsets, itemDelta: total };
      onRerender();
    }
  };

  const onUp = (ev: MouseEvent): void => {
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
    if (!candidate) return;
    const ref = candidate.ref;
    suppressClickUntil = Date.now() + 500;
    if (!dragging) {
      setSelection(ref);
      onRerender();
    } else {
      // Detail items: before/after are translations to apply, not
      // absolute offsets — redo reapplies the drag delta, undo
      // applies its inverse. (currentOffsets would read [0,0].)
      const isItem = ref.kind === "detail-item";
      const dragDelta = startOffsets.itemDelta ?? [0, 0];
      const before = isItem
        ? { itemDelta: [-dragDelta[0], -dragDelta[1]] as [number, number] }
        : { ...startOffsets };
      const after = isItem ? { itemDelta: dragDelta } : currentOffsets(ref);
      setSelection(ref);
      // The mutation already happened live during the drag; record it
      // as one command (apply re-asserts the end state on redo) and
      // force a final render of the settled position.
      onRerender();
      onCommit?.();
      history.push({
        label: "Move annotation",
        apply: () => { applyOffsets(ref, after); onRerender(); onCommit?.(); },
        revert: () => { applyOffsets(ref, before); onRerender(); onCommit?.(); },
      });
    }
    candidate = null;
    dragging = false;
    startOffsets = {};
    ev.stopPropagation();
  };

  svg.addEventListener("mousedown", (ev) => {
    if (ev.button !== 0 || !active() || editingBlocked()) return;
    const p = svgPointToWorld(svg, ev.clientX, ev.clientY);
    if (!p) return;
    const ref = hitTest(view, p.x, p.z, p.worldTol);
    if (!ref) return;
    ev.stopPropagation();
    if (ref.kind === "marker" || ref.kind === "cloud") {
      // Selectable (context menu: hide / delta corner / open), not
      // draggable — a marker's position is its view's geometry.
      setSelection(ref);
      onRerender();
      suppressClickUntil = Date.now() + 500;
      return;
    }
    candidate = { ref, startX: ev.clientX, startY: ev.clientY, worldPerPx: p.worldPerPx, altKey: ev.altKey };
    dragging = false;
    startOffsets = currentOffsets(ref);
    // Window listeners live only for the duration of this drag — the
    // old code registered a fresh pair on every attach (every render)
    // and never removed them.
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, true);

  svg.addEventListener("click", (ev) => {
    if (Date.now() < suppressClickUntil) {
      suppressClickUntil = 0;
      ev.stopPropagation();
      ev.preventDefault();
      return;
    }
    if (!active()) return;
    const p = svgPointToWorld(svg, ev.clientX, ev.clientY);
    if (!p) return;
    if (!hitTest(view, p.x, p.z, p.worldTol)) clearSelection();
  }, true);

  svg.addEventListener("contextmenu", (ev) => {
    if (!active()) return;
    const p = svgPointToWorld(svg, ev.clientX, ev.clientY);
    if (!p) return;
    const ref = hitTest(view, p.x, p.z, p.worldTol);
    if (!ref) { closeCtxMenu(); return; }
    ev.preventDefault();
    ev.stopPropagation();
    setSelection(ref);
    onRerender();
    if (!editingBlocked()) openCtxMenu(ref, view, ev.clientX, ev.clientY, onRerender, onCommit);
  }, true);
}
