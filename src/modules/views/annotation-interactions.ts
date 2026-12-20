/**
 * Interactive layer for annotations in the Views panel.
 *
 * Wired from views-panel renderCurrent for plan / RCP views (Batch 0b
 * fix 5) and drafting / detail views (Batch 3 Wave 1: notes + detail
 * items): click selects a dimension / tag / note / detail item, drag
 * moves it,
 * Delete / Backspace and the context menu delete it, and the context
 * menu rotates tags, toggles leaders and resets dimension offsets.
 * Every mutation is one history command and reports through onCommit
 * so cached sheet scenes can be invalidated.
 *
 * Scope, honestly: only canonical annotations (annotations.ts) and
 * detail items (detail-items.ts) are hit-testable. Section and detail
 * callouts are not covered and stay write-once from here; Plan
 * Workspace annotations projected into this panel (#738) draw but are
 * not hit-testable — they belong to the workspace's own records.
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
  setDimensions, setTags, setNotes,
} from "./annotations";
import {
  getDetailItems, setDetailItems, detailItemEntities, moveDetailItem,
} from "./detail-items";
import {
  getSelection, setSelection, clearSelection, deleteAnnotation,
  type AnnotationRef,
} from "./annotation-store";
import {
  dimensionOffsetFromDrag, tagOffsetFromDrag, notePositionFromDrag,
} from "./annotation-drag-math";
import { resolveDimension } from "./dimension-engine";
import { resolveTag } from "./tag-engine";
import type { ViewDef } from "./types";
import { annotationSourceViewId } from "./store";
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

function resolveAll(view: ViewDef): ResolvedEntity[] {
  // Dependent view: the records live on the primary, and the ref names
  // the primary so a drag/delete here edits the shared record (which is
  // what sharing means), instead of hit-testing an empty store.
  const sourceId = annotationSourceViewId(view.id);
  const elements = getElements();
  // Datum context for dimension/tag references (references.ts).
  const refCtx = { grids: getGrids(), levels: getLevels() };
  const out: ResolvedEntity[] = [];
  // Per-kind allowlist, mirroring annotation-layer: drafting/detail
  // views hit-test notes + detail items only (dims/tags bound there
  // are plan-frame records that do not draw in that frame).
  const planLike = view.kind === "plan" || view.kind === "rcp";
  const detailLike = view.kind === "detail" || view.kind === "drafting";
  for (const d of planLike ? getDimensions(sourceId) : []) {
    const r = resolveDimension(d, elements, view.scale, refCtx);
    // Invalid (lost element): no entities, no position to hit or draw.
    if (r.valid) out.push({ ref: { kind: "dimension", id: d.id, viewId: sourceId }, entities: r.entities });
  }
  for (const t of planLike ? getTags(sourceId) : []) {
    const r = resolveTag(t, elements, view.scale, refCtx);
    if (r.valid) out.push({ ref: { kind: "tag", id: t.id, viewId: sourceId }, entities: r.entities });
  }
  for (const n of getNotes(sourceId)) {
    out.push({
      ref: { kind: "note", id: n.id, viewId: sourceId },
      entities: [{
        kind: "text", x: n.x, z: n.z, text: n.text,
        anchor: n.anchor, sizePt: n.sizePt, rotation: n.rotation, color: n.color,
      }],
    });
  }
  if (detailLike) {
    for (const item of getDetailItems(sourceId)) {
      const entities = detailItemEntities(item);
      if (entities.length) {
        out.push({ ref: { kind: "detail-item", id: item.id, viewId: sourceId }, entities });
      }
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

function openCtxMenu(
  ref: AnnotationRef, clientX: number, clientY: number,
  onRerender: () => void, onCommit?: () => void,
): void {
  const menu = ensureCtxMenu();
  menu.innerHTML = "";
  menu.appendChild(mkCtxRow("Delete", () => {
    deleteWithHistory(ref, onRerender, onCommit);
    window.dispatchEvent(new CustomEvent("obs-toast", {
      detail: { message: "Annotation deleted", kind: "info" },
    }));
  }, true));
  if (ref.kind === "tag") {
    menu.appendChild(mkCtxRow("Rotate 90", () => {
      const tag = getTags(ref.viewId).find((t) => t.id === ref.id);
      if (!tag) return;
      const before = tag.rotation;
      const after = ((before + 90) % 360) as 0 | 90 | 180 | 270;
      commitMutation(
        "Rotate tag",
        () => { updateTag(ref.viewId, ref.id, { rotation: after }); },
        () => { updateTag(ref.viewId, ref.id, { rotation: before }); },
        onRerender, onCommit,
      );
    }));
    menu.appendChild(mkCtxRow("Toggle leader", () => {
      const tag = getTags(ref.viewId).find((t) => t.id === ref.id);
      if (!tag) return;
      const before = tag.leader;
      commitMutation(
        "Toggle tag leader",
        () => { updateTag(ref.viewId, ref.id, { leader: !before }); },
        () => { updateTag(ref.viewId, ref.id, { leader: before }); },
        onRerender, onCommit,
      );
    }));
  }
  if (ref.kind === "dimension") {
    menu.appendChild(mkCtxRow("Reset offset (400 mm)", () => {
      const dim = getDimensions(ref.viewId).find((d) => d.id === ref.id);
      if (!dim) return;
      const before = dim.offsetMm;
      commitMutation(
        "Reset dimension offset",
        () => { updateDimension(ref.viewId, ref.id, { offsetMm: 400 }); },
        () => { updateDimension(ref.viewId, ref.id, { offsetMm: before }); },
        onRerender, onCommit,
      );
    }));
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
  } | null = null;
  let dragging = false;
  let startOffsets: DragOffsets = {};

  const applyOffsets = (ref: AnnotationRef, offsets: DragOffsets): void => {
    if (ref.kind === "dimension" && offsets.dimOffset != null) {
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
      return d ? { dimOffset: d.offsetMm } : {};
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
    if (ref.kind === "dimension" && startOffsets.dimOffset != null) {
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
      const [x, z] = notePositionFromDrag(startOffsets.notePos, dx, dy, candidate.worldPerPx);
      updateNote(ref.viewId, ref.id, { x, z });
      onRerender();
    } else if (ref.kind === "detail-item") {
      // Translate by the increment since the last move event: dx/dy
      // are cumulative from drag start, itemDelta tracks what has
      // already been applied (screen y grows down, world z up).
      const total: [number, number] = [dx * candidate.worldPerPx, -dy * candidate.worldPerPx];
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
    candidate = { ref, startX: ev.clientX, startY: ev.clientY, worldPerPx: p.worldPerPx };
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
    if (!editingBlocked()) openCtxMenu(ref, ev.clientX, ev.clientY, onRerender, onCommit);
  }, true);
}
