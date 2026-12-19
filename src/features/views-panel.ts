/**
 * Views panel — BIM-style dockable views browser.
 *
 * Lists ViewDefs on the left and renders the selected view on the right.
 * Includes interactive tools for dimensions, tags, and section lines.
 * The panel is draggable by its header and resizeable from all 8 edges.
 */

import { promptLine, confirmDialog } from "./form-modal";
import { ctx } from "../core/context";
import {
  bootViewsStore, listViews, getView, createView, deleteView, dependentsOf, annotationSourceViewId, onViewsChange, updateView, ceilingPlanView, bindViewToLevel, reconcilePlanViews,
} from "../modules/views/store";
import { isUnboundLevelView } from "../modules/views/level-binding";
import { levels as levelsStore } from "../modules/levels/levels";
import { viewTemplatesStore } from "../modules/view-templates/view-templates-store";
import {
  assignTemplateToViews,
  assignedTemplateIdForView,
  templateAppliesToViewKind,
  templatesForViewKind,
} from "../modules/view-templates/assign";
import { PLAN_VIEW_SCALE_OPTIONS } from "../modules/views/plan-view-controls";
import { openApplyTemplateToViewsDialog, openVgDialog } from "../modules/view-templates/vg-dialog";
import type { ViewDef, ViewKind } from "../modules/views/types";
import { generatePlanScene } from "../modules/views/generators/plan";
import { generateSectionScene } from "../modules/views/generators/section";
import { generateElevationScene } from "../modules/views/generators/elevation";
import { generateScheduleScene } from "../modules/views/generators/schedule";
import { generateLegendScene } from "../modules/views/generators/legend";
import { withAnnotationLayer } from "../modules/views/scene-annotation-merge";
import { renderSceneToSvg } from "../modules/views/renderers/svg";
import { emptyScene, paperToWorld, type Scene2D } from "../modules/views/scene";
import { buildAnnotationLayer } from "../modules/views/annotation-layer";
import { toolState, type ActiveTool } from "../modules/views/tools";
import { attachAnnotationInteractions, annotationBounds } from "../modules/views/annotation-interactions";
import { onAnnotationChange, getSelection, clearSelection } from "../modules/views/annotation-store";
import { onRevisionStoreChange } from "../modules/revisions/model";
import { makeDockable, type DockHandle } from "./dockable";
import { uiAlert } from "../core/notify";

let panel: HTMLDivElement | null = null;
let sidebar: HTMLDivElement | null = null;
let canvasHost: HTMLDivElement | null = null;
let dock: DockHandle | null = null;
let currentViewId: string | null = null;
let visible = false;

const toolButtonEls = new Map<ActiveTool, HTMLButtonElement>();
let templateSelectEl: HTMLSelectElement | null = null;
let scaleSelectEl: HTMLSelectElement | null = null;
let toolbarHint: HTMLSpanElement | null = null;
let statusLine: HTMLSpanElement | null = null;

// Annotation interaction callbacks (Batch 0b fix 5). Module-level and
// stable so re-attaching after every render never leaves the global
// Delete-key handler holding a stale closure; renderCurrent reads
// currentViewId fresh each run.
const rerenderAnnotations = (): void => { void renderCurrent(); };
// A committed annotation change (drag end, delete, rotate…) must drop
// the sheets panel's cached scenes — 15 s scene cache plus a no-expiry
// annotation-scale cache would otherwise keep the moved/deleted
// annotation on an open sheet. Same invalidation m3-register's
// refreshViews performs; never called per mousemove.
const commitAnnotations = (): void => {
  const sheets = ctx.features.sheets2dPanel as
    { invalidateCache?: () => void } | undefined;
  sheets?.invalidateCache?.();
};
// Interactions stand down while the panel is hidden (the Plan Workspace
// and 3D view own Delete then) or a creation/modify tool is armed (the
// armed tool owns the click).
const annotationInteractionsActive = (): boolean =>
  visible && toolState.active === "select";

/** Switch the shown view; an annotation selection belongs to its view. */
function setCurrentView(viewId: string | null): void {
  if (currentViewId === viewId) return;
  currentViewId = viewId;
  clearSelection();
  // Repair seeded plan and ceiling views whose stored level does not exist in
  // this project, the same repair the plan workspace does when it regenerates.
  // Without it the repair only happened if a floor plan was opened first, so an
  // old RCP opened straight from this list stayed bound to the literal
  // "level-0" and cut at 0 m with nothing said. Names that match no level are
  // left alone here: the notice on the drawing is what offers to bind those.
  if (viewId) {
    const v = getView(viewId);
    if (v && (v.kind === "plan" || v.kind === "rcp")) {
      try {
        reconcilePlanViews(levelChoices());
      } catch { /* view store unavailable - the notice still offers the bind */ }
    }
  }
}

function refreshToolbar(): void {
  for (const [id, el] of toolButtonEls) {
    const active = toolState.active === id;
    el.style.background = active ? "#38bdf8" : "transparent";
    el.style.color = active ? "#0b0d12" : "#cbd5e1";
    el.style.borderColor = active ? "#38bdf8" : "#2a2e3a";
  }
  if (toolbarHint) toolbarHint.textContent = toolState.getHint();
}

function setStatus(msg: string, kind: "info" | "success" | "warn" = "info"): void {
  if (!statusLine) return;
  statusLine.textContent = msg;
  statusLine.style.color =
    kind === "success" ? "#22c55e" :
    kind === "warn" ? "#f59e0b" : "#94a3b8";
}

function mkButton(label: string, onClick: () => void, primary = false): HTMLButtonElement {
  const b = document.createElement("button");
  b.textContent = label;
  b.style.cssText =
    "padding:4px 10px;border-radius:4px;cursor:pointer;font:600 11px system-ui;" +
    (primary
      ? "background:#38bdf8;color:#0b0d12;border:1px solid #38bdf8;"
      : "background:transparent;color:#cbd5e1;border:1px solid #2a2e3a;");
  b.onclick = (e) => { e.stopPropagation(); onClick(); };
  return b;
}

export function setupViewsPanel(): void {
  bootViewsStore();

  panel = document.createElement("div");
  panel.id = "obs-views-panel";
  panel.style.cssText =
    "display:none;flex-direction:column;background:#1a1d27;color:#e8eaf0;" +
    "border:1px solid #2a2e3a;border-radius:10px;" +
    "box-shadow:0 12px 36px rgba(0,0,0,.55);font:12px system-ui,sans-serif;" +
    "overflow:hidden;z-index:34";
  panel.addEventListener("mousedown", (e) => e.stopPropagation());

  const header = document.createElement("div");
  header.style.cssText =
    "display:flex;align-items:center;gap:8px;padding:8px 10px;" +
    "border-bottom:1px solid #2a2e3a;background:#12141b;flex-shrink:0;" +
    "cursor:grab;user-select:none";

  const title = document.createElement("div");
  title.textContent = "Views";
  title.style.cssText = "font-weight:700;flex:1;pointer-events:none";

  const typeSelect = document.createElement("select");
  typeSelect.style.cssText =
    "padding:4px 8px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;" +
    "color:#e8eaf0;font:11px system-ui;cursor:pointer";
  // Only kinds creatable here without extra binding are offered. Legend /
  // schedule views render (below, same generators as sheets) but are
  // created bound to a keynote legend / saved schedule elsewhere; detail /
  // drafting / 3d ViewDefs still render emptyScene() on every surface, so
  // offering them would claim success and produce a blank view. Existing
  // saved views of those kinds still list and open below.
  const kinds: ViewKind[] = ["plan", "rcp", "section", "elevation"];
  for (const k of kinds) {
    const opt = document.createElement("option");
    opt.value = k;
    opt.textContent = k === "rcp" ? "Ceiling plan (RCP)" : k.charAt(0).toUpperCase() + k.slice(1);
    typeSelect.appendChild(opt);
  }

  const newBtn = mkButton("+ New View", () => {
    const kind = typeSelect.value as ViewKind;
    // A ceiling plan is level-scoped: it belongs to the active level, the way a
    // floor plan does, and its name comes from that level. Asking for a name
    // first and then throwing it away made the prompt look broken, so this flow
    // does not ask: it creates the level's ceiling plan and says which one it
    // made. Every other kind still asks for its name.
    if (kind === "rcp") {
      const level = activeLevelForNewView();
      const v = ceilingPlanView(level);
      setCurrentView(v.id);
      render();
      setStatus(
        level
          ? `Ceiling plan for ${level.name} (${level.elevation} m): "${v.name}".`
          : `Ceiling plan "${v.name}" created; it has no level to bind to yet.`,
        "success",
      );
      return;
    }
    void promptLine("New " + kind + " view", "View name", "New " + kind).then((name) => {
      if (!name) return;
      const v = createView(kind, name);
      setCurrentView(v.id);
      render();
    });
  }, true);

  templateSelectEl = document.createElement("select");
  templateSelectEl.style.cssText =
    "padding:4px 8px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;" +
    "color:#e8eaf0;font:11px system-ui;cursor:pointer;max-width:150px";
  templateSelectEl.title = "Assign a View Template";
  
  templateSelectEl.onchange = () => {
    if (!currentViewId) return;
    const templateId = templateSelectEl!.value || null;
    // One assign helper writes both records (the store binding the
    // renderers read and ViewDef.templateId) and enforces appliesTo.
    // This dropdown keeps the view's local VG (stripped of the groups
    // the template includes); choosing None unassigns, keeping the
    // current appearance as local settings.
    const result = assignTemplateToViews(templateId, [currentViewId], { local: "keep" });
    if (!result.applied.length) {
      setStatus(result.message, "warn");
      render(); // reset the select to the assignment that actually stands
      return;
    }
    // Push the effective VG into the global visibility filter so the 3D
    // bridge reflects the template too.
    viewTemplatesStore.syncToVisibilityFilter(currentViewId);
    setStatus(result.message, "success");
    void renderCurrent();
  };

  // View scale (Batch 1): the scale is a property of the VIEW
  // (ViewDef.scale), not of the panel or the sheet viewport. Changing it
  // here writes the ViewDef — the same record the Plan Workspace adopts
  // and a scale-mode sheet viewport draws at — then drops the sheets
  // panel's cached scenes so an open sheet redraws at the new scale.
  scaleSelectEl = document.createElement("select");
  scaleSelectEl.style.cssText =
    "padding:4px 8px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;" +
    "color:#e8eaf0;font:11px system-ui;cursor:pointer;max-width:90px";
  scaleSelectEl.title = "View Scale (this view's paper scale)";
  scaleSelectEl.onchange = () => {
    if (!currentViewId || !scaleSelectEl) return;
    const scale = Number(scaleSelectEl.value);
    if (!Number.isFinite(scale) || scale <= 0) return;
    updateView(currentViewId, { scale });
    // Same sheet-cache invalidation as an annotation commit: the cached
    // scene/annotation layers were built at the old scale.
    commitAnnotations();
    void renderCurrent();
  };

  const vgBtn = mkButton("VG", () => {
    if (!currentViewId) return uiAlert("Select a view first");
    openVgDialog({ viewId: currentViewId });
  });

  const editTmplBtn = mkButton("Edit Tmpl", () => {
    const tId = templateSelectEl?.value;
    if (!tId) return uiAlert("Select a template first");
    openVgDialog({ templateId: tId });
  });

  const applyTmplBtn = mkButton("To Views…", () => {
    const tId = templateSelectEl?.value;
    if (!tId) return uiAlert("Select a template first");
    openApplyTemplateToViewsDialog(tId, {
      preselectViewId: currentViewId,
      onApplied: () => { render(); },
    });
  });
  applyTmplBtn.title = "Apply the selected template to several views at once";

  header.append(title, typeSelect, newBtn, scaleSelectEl, templateSelectEl, vgBtn, editTmplBtn, applyTmplBtn);

  const toolbar = document.createElement("div");
  toolbar.style.cssText =
    "display:flex;align-items:center;gap:4px;padding:6px 10px;flex-wrap:wrap;" +
    "border-bottom:1px solid #2a2e3a;background:#0e1017;flex-shrink:0";

  const toolDefs: Array<{ id: ActiveTool; label: string }> = [
    { id: "select", label: "Select" },
    { id: "dim-aligned", label: "Dim Aligned" },
    { id: "dim-linear", label: "Dim Linear" },
    { id: "tag-category", label: "Tag" },
    { id: "section-line", label: "Section Line" },
    // R5: plan modify verbs on the canonical plan — Copy, Mirror, Rotate,
    // Align, Trim, Extend, Split, Offset, Array (linear / radial).
    { id: "copy", label: "Copy" },
    { id: "mirror", label: "Mirror" },
    { id: "rotate", label: "Rotate" },
    { id: "align", label: "Align" },
    { id: "trim", label: "Trim" },
    { id: "extend", label: "Extend" },
    { id: "split", label: "Split" },
    { id: "offset", label: "Offset" },
    { id: "array", label: "Array" },
    { id: "array-radial", label: "Array Radial" },
  ];
  for (const t of toolDefs) {
    const b = document.createElement("button");
    b.textContent = t.label;
    b.style.cssText =
      "padding:3px 10px;background:transparent;color:#cbd5e1;border:1px solid #2a2e3a;" +
      "border-radius:4px;cursor:pointer;font:11px system-ui";
    b.onclick = () => {
      toolState.setTool(t.id);
      refreshToolbar();
      setStatus(toolState.getHint());
    };
    toolButtonEls.set(t.id, b);
    toolbar.appendChild(b);
  }
  toolbarHint = document.createElement("span");
  toolbarHint.style.cssText =
    "font:11px system-ui;color:#94a3b8;margin-inline-start:auto;white-space:nowrap;" +
    "overflow:hidden;text-overflow:ellipsis;max-width:60%";
  toolbar.appendChild(toolbarHint);

  const body = document.createElement("div");
  body.style.cssText = "flex:1;display:flex;min-height:0";

  sidebar = document.createElement("div");
  sidebar.style.cssText =
    "width:220px;flex:none;border-inline-end:1px solid #2a2e3a;overflow-y:auto;background:#0e1017";

  canvasHost = document.createElement("div");
  canvasHost.style.cssText =
    "flex:1;overflow:auto;background:#f3f4f6;position:relative";

  body.append(sidebar, canvasHost);

  const footer = document.createElement("div");
  footer.style.cssText =
    "padding:6px 10px;border-top:1px solid #2a2e3a;background:#12141b;flex-shrink:0;" +
    "display:flex;justify-content:space-between;align-items:center;gap:10px";
  statusLine = document.createElement("span");
  statusLine.style.cssText = "font:11px system-ui;color:#94a3b8;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
  statusLine.textContent = "Pick a view on the left, then click inside the drawing area.";
  const hintText = document.createElement("span");
  hintText.style.cssText = "font:10.5px system-ui;color:#6b7280;white-space:nowrap";
  hintText.textContent = "Drag the title bar to move";
  footer.append(statusLine, hintText);

  panel.append(header, toolbar, body, footer);
  ctx.rightHost.appendChild(panel);

  dock = makeDockable(panel, {
    id: "obs-views-panel",
    host: ctx.rightHost,
    header,
    minWidth: 500,
    minHeight: 380,
    defaultDock: "right",
    defaultWidth: 720,
    defaultHeight: 640,
  });

  onViewsChange(() => { if (visible) render(); });
  onAnnotationChange(() => { if (visible) void renderCurrent(); });
  onRevisionStoreChange(() => { if (visible) void renderCurrent(); });
  // VG dialog saves (template applied / local overrides changed) re-render
  // the affected view. Without this the dialog's obs:vg-changed event had
  // no listener and the plan kept showing the old graphics until the next
  // unrelated re-render.
  window.addEventListener("obs:vg-changed", (ev) => {
    if (!visible || !currentViewId) return;
    const detail = (ev as CustomEvent).detail as
      { viewId?: string; viewIds?: string[] } | undefined;
    // Multi-view applies name every affected view; re-render when the
    // shown view is among them (or when the event names no view, e.g. a
    // template edit/delete that may affect it).
    const affected = detail?.viewIds ?? (detail?.viewId ? [detail.viewId] : null);
    if (affected && affected.length && !affected.includes(currentViewId)) return;
    render();
  });

  refreshToolbar();

  (ctx.features as any).viewsPanel = {
    toggle: toggleViewsPanel,
    open: openViewsPanel,
    close: closeViewsPanel,
    isVisible: () => visible,
    // The selected view, for entry points that act on "the active view"
    // (palette template applies, the VG dialog opener).
    currentViewId: () => currentViewId,
  };
}

function render(): void {
  if (!panel || !sidebar) return;
  const views = listViews();
  sidebar.innerHTML = "";

  // Default to the first view BEFORE populating the template dropdown:
  // the dropdown is gated on currentViewId, and on first open it was
  // still null here, so the select stayed empty (no template assignable)
  // until the user clicked a view row. Default first, then populate.
  if (!currentViewId && views.length) {
    setCurrentView(views[0].id);
  }

  // Update scale dropdown for the active view: the listed Revit scales,
  // plus the view's own scale as an extra option when it is unlisted
  // (imported/legacy), so the control never misreports the stored value.
  if (scaleSelectEl) {
    const view = currentViewId ? getView(currentViewId) : null;
    scaleSelectEl.innerHTML = "";
    const listed = PLAN_VIEW_SCALE_OPTIONS.map(([v]) => Number(v));
    const options: Array<[string, string]> = [...PLAN_VIEW_SCALE_OPTIONS] as Array<[string, string]>;
    if (view && Number.isFinite(view.scale) && view.scale > 0 && !listed.includes(view.scale)) {
      options.push([String(view.scale), `1 : ${view.scale}`]);
      options.sort((a, b) => Number(a[0]) - Number(b[0]));
    }
    for (const [value, label] of options) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      if (view && Number(value) === view.scale) opt.selected = true;
      scaleSelectEl.appendChild(opt);
    }
    scaleSelectEl.disabled = !view;
  }

  // Update template dropdown for the active view: only templates that
  // apply to this view's kind are offered, plus the currently assigned
  // one (labelled) if a legacy assignment is incompatible. Selection
  // follows the assignment that actually stands (binding wins over the
  // ViewDef record, explicit unassign included).
  if (templateSelectEl && currentViewId) {
    const view = getView(currentViewId);
    templateSelectEl.innerHTML = `<option value="">-- Template --</option>`;
    if (view) {
      const assignedId = assignedTemplateIdForView(view);
      const templates = templatesForViewKind(view.kind);
      const assigned = assignedId
        ? viewTemplatesStore.getTemplate(assignedId)
        : null;
      if (assigned && !templates.some((t) => t.id === assigned.id)) {
        templates.push(assigned);
      }
      for (const t of templates) {
        const opt = document.createElement("option");
        opt.value = t.id;
        opt.textContent = templateAppliesToViewKind(t, view.kind)
          ? t.name
          : `${t.name} (does not apply to ${view.kind} views)`;
        if (assignedId === t.id) opt.selected = true;
        templateSelectEl.appendChild(opt);
      }
    }
  }
  for (const v of views) {
    const row = document.createElement("div");
    const active = v.id === currentViewId;
    row.style.cssText =
      "padding:7px 10px;cursor:pointer;border-bottom:1px solid #1a1d27;" +
      (active ? "background:#16233a;color:#38bdf8;" : "color:#cbd5e1;");
    // A dependent shares its primary's annotation/VG (own crop/scale);
    // say so in the list rather than presenting it as an independent view.
    row.textContent = v.name + "  (" + v.kind
      + (v.primaryViewId ? ", dependent of " + (getView(v.primaryViewId)?.name ?? v.primaryViewId) : "")
      + ")";
    row.onclick = () => { setCurrentView(v.id); void renderCurrent(); render(); };

    const del = document.createElement("button");
    del.textContent = "x";
    del.style.cssText =
      "float:inline-end;background:transparent;color:#fca5a5;border:none;cursor:pointer;font-size:13px;padding:0 4px";
    del.onclick = (e) => {
      e.stopPropagation();
      void confirmDialog("Delete view", 'Delete "' + v.name + '"?').then((yes) => {
        if (!yes) return;
        if (!deleteView(v.id)) {
          const deps = dependentsOf(v.id);
          uiAlert(deps.length
            ? '"' + v.name + '" has ' + deps.length + " dependent view"
              + (deps.length === 1 ? "" : "s") + " (" + deps.map((d) => d.name).join(", ")
              + ") sharing its annotation — delete those first."
            : '"' + v.name + '" could not be deleted.');
          render();
          return;
        }
        if (currentViewId === v.id) setCurrentView(null);
        render();
      });
    };
    row.appendChild(del);
    sidebar.appendChild(row);
  }
  if (currentViewId) {
    void renderCurrent();
  }
}

let renderInFlight = false;
let renderQueued = false;

/**
 * Coalescing wrapper: annotation drags re-render per mousemove and the
 * scene generation is async, so overlapping calls used to race (an
 * earlier, slower render could land after a later one). One render runs
 * at a time; calls arriving mid-render queue exactly one more, which
 * reads the then-current view/annotation state — so the settled frame
 * is always the final state, including the forced render on drag end.
 */
async function renderCurrent(): Promise<void> {
  if (renderInFlight) {
    renderQueued = true;
    return;
  }
  renderInFlight = true;
  try {
    do {
      renderQueued = false;
      await renderCurrentOnce();
    } while (renderQueued);
  } finally {
    renderInFlight = false;
  }
}

async function renderCurrentOnce(): Promise<void> {
  if (!canvasHost || !currentViewId) return;
  const view: ViewDef | null = getView(currentViewId);
  if (!view) return;

  let scene: Scene2D;
  if (view.kind === "plan" || view.kind === "rcp") scene = await generatePlanScene(view);
  else if (view.kind === "section") scene = await generateSectionScene(view);
  else if (view.kind === "elevation") scene = await generateElevationScene(view);
  // Same dispatch as sheets/PDF/batch: a legend or schedule view opened
  // here shows its table, not a blank scene.
  else if (view.kind === "schedule") scene = await generateScheduleScene(view);
  else if (view.kind === "legend") scene = await generateLegendScene(view);
  else scene = emptyScene();

  const annotation = buildAnnotationLayer(view.id, view.scale, undefined, { fallbackTemplateId: view.templateId ?? null });
  // Merge, never overwrite: the plan generator puts grid bubbles and
  // matchlines on the annotation layer; assigning the annotation layer
  // over it discarded them here while sheets kept them.
  scene = withAnnotationLayer(scene, annotation.entities, annotation.detailEntities);

  canvasHost.innerHTML = "";
  // A level-scoped view whose level id does not resolve (every ceiling plan
  // saved before level binding existed carries the literal "level-0") still
  // draws a normal-looking band at elevation 0. Say so, and offer the repair.
  const notice = unboundLevelNotice(view);
  if (notice) canvasHost.appendChild(notice);
  const svg = renderSceneToSvg(scene, {
    scale: view.scale,
    padding: 3,
    widthPx: canvasHost.clientWidth || 800,
    heightPx: canvasHost.clientHeight || 600,
    // R14: Annotation Crop clips the annotation layer only. Null/absent =
    // off — annotation is not clipped by the crop region. The boundary is
    // the view's stored annotationCrop ({x, y, w, h}, y = minZ).
    annotationCrop: view.annotationCrop
      ? {
          minX: view.annotationCrop.x,
          minZ: view.annotationCrop.y,
          maxX: view.annotationCrop.x + view.annotationCrop.w,
          maxZ: view.annotationCrop.y + view.annotationCrop.h,
        }
      : null,
  });
  svg.style.cssText =
    "width:100%;height:100%;background:#f8fafc;display:block;cursor:crosshair";
  canvasHost.appendChild(svg);
  applySelectionHighlight(svg, view.scale);
  drawAnnotationSelection(svg, view);
  // Canonical dimensions/tags/notes are selectable, draggable and
  // deletable on plan-like views. (Section/elevation annotation is not
  // covered; Plan Workspace records projected in via #738 draw but are
  // not hit-testable here.) bootAnnotationStore is deliberately not
  // called anywhere: annotations persist in the project file, and its
  // global localStorage snapshot would resurrect another project's
  // annotations into this one.
  if (view.kind === "plan" || view.kind === "rcp") {
    attachAnnotationInteractions({
      svg,
      view,
      onRerender: rerenderAnnotations,
      onCommit: commitAnnotations,
      isActive: annotationInteractionsActive,
    });
  }

  svg.addEventListener("click", async (ev) => {
    const rect = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal;
    if (!rect.width || !rect.height || !vb.width) return;
    const px = ((ev.clientX - rect.left) / rect.width) * vb.width + vb.x;
    const py = ((ev.clientY - rect.top) / rect.height) * vb.height + vb.y;
    const worldX = px;
    const worldZ = -py;
    const worldTol = (vb.width / rect.width) * 8;
    // R5: toolState.click is async (array/offset prompt mid-tool) and
    // takes the modifier keys for select-mode multi-select.
    // Dependent view: annotation placed here binds to the primary (the
    // shared record set the layer reads), not to the dependent's own id
    // where nothing would ever draw it.
    const result = await toolState.click(worldX, worldZ, annotationSourceViewId(view.id), view.scale, worldTol, view.kind, {
      ctrl: ev.ctrlKey || ev.metaKey,
      shift: ev.shiftKey,
    });
    if (result.newSectionViewId) {
      setCurrentView(result.newSectionViewId);
      toolState.setTool("select");
      render();
      return;
    }
    if (result.created || result.modelChanged || result.selectionChanged) {
      await renderCurrent();
    }
    if (result.feedback) {
      setStatus(result.feedback, result.created || result.modelChanged ? "success" : "info");
    }
    refreshToolbar();
  });

  svg.addEventListener("mousemove", (ev) => {
    const rect = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal;
    if (!rect.width || !vb.width) return;
    const px = ((ev.clientX - rect.left) / rect.width) * vb.width + vb.x;
    const py = ((ev.clientY - rect.top) / rect.height) * vb.height + vb.y;
    const z = -py;
    setStatus(
      "Cursor: X " + px.toFixed(2) + "  Z " + z.toFixed(2) + " m  -  " + toolState.getHint(),
      "info",
    );
  });
}

/**
 * R5: selection highlight on the canonical plan. The SVG renderer stamps
 * data-source (the authored element id) on every drawn entity; elements
 * in the tool selection get the Revit-blue stroke. The render rebuilds
 * the SVG from scratch, so the highlight is re-applied after every
 * render and nothing needs un-highlighting.
 */
function applySelectionHighlight(svg: SVGSVGElement, viewScale: number): void {
  if (!toolState.selectedIds.size) return;
  const width = paperToWorld(0.5, viewScale);
  for (const el of svg.querySelectorAll("[data-source]")) {
    const src = el.getAttribute("data-source");
    if (!src || !toolState.selectedIds.has(src)) continue;
    el.setAttribute("stroke", "#2563eb");
    el.setAttribute("stroke-width", String(width));
  }
}

/**
 * Dashed overlay around the selected annotation (dimension / tag /
 * note), so a click-select is visible before Delete or a drag. Drawn
 * in SVG coords (x = world x, y = -world z, as the renderer emits);
 * the render rebuilds the SVG from scratch, so nothing needs erasing.
 */
function drawAnnotationSelection(svg: SVGSVGElement, view: ViewDef): void {
  const sel = getSelection();
  if (!sel || sel.viewId !== view.id) return;
  const b = annotationBounds(view, sel);
  if (!b) return;
  const pad = paperToWorld(1.5, view.scale);
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  rect.setAttribute("x", String(b.minX - pad));
  rect.setAttribute("y", String(-(b.maxZ + pad)));
  rect.setAttribute("width", String(b.maxX - b.minX + pad * 2));
  rect.setAttribute("height", String(b.maxZ - b.minZ + pad * 2));
  rect.setAttribute("fill", "none");
  rect.setAttribute("stroke", "#2563eb");
  rect.setAttribute("stroke-width", String(paperToWorld(0.35, view.scale)));
  rect.setAttribute(
    "stroke-dasharray",
    paperToWorld(2, view.scale) + " " + paperToWorld(1.2, view.scale),
  );
  rect.setAttribute("pointer-events", "none");
  rect.setAttribute("data-annotation-selection", sel.kind + ":" + sel.id);
  svg.appendChild(rect);
}

export function toggleViewsPanel(): void {
  visible = !visible;
  if (!visible) clearSelection();
  if (dock) {
    if (visible) dock.show(); else dock.hide();
  } else if (panel) {
    panel.style.display = visible ? "flex" : "none";
  }
  if (visible) render();
}

export function openViewsPanel(): void {
  visible = true;
  if (dock) dock.show();
  else if (panel) panel.style.display = "flex";
  render();
}

/** G11: open the Views panel with one stored view selected and rendered. */
export function openViewInPanel(viewId: string): void {
  if (getView(viewId)) setCurrentView(viewId);
  openViewsPanel();
}

export function closeViewsPanel(): void {
  visible = false;
  clearSelection();
  if (dock) dock.hide();
  else if (panel) panel.style.display = "none";
}

export function isViewsPanelVisible(): boolean {
  return visible;
}

/**
 * The level a new ceiling plan should belong to: the active level, else the
 * lowest level in the project, else null (no levels yet, keep the old path).
 */
function activeLevelForNewView(): { id: string; name: string; elevation: number } | null {
  try {
    const active = levelsStore.getActive();
    if (active) return { id: active.id, name: active.name, elevation: active.elevation };
    const all = levelsStore.list();
    if (all.length) {
      const lowest = [...all].sort((a, b) => a.elevation - b.elevation)[0];
      return { id: lowest.id, name: lowest.name, elevation: lowest.elevation };
    }
  } catch { /* no levels: fall through */ }
  return null;
}

/**
 * A visible notice for a plan or ceiling plan bound to a level that does not
 * exist, with a one-click bind to a real level.
 *
 * Why it exists: a ceiling plan saved before level binding carried the literal
 * "level-0", which resolves to no level in a project whose levels have
 * generated ids. The view still draws, at elevation 0, and nothing on screen
 * says why. Silently drawing the wrong storey is the failure mode this fixes.
 */
function unboundLevelNotice(view: ViewDef): HTMLElement | null {
  const levels = levelChoices();
  if (!isUnboundLevelView(view.kind, view.plan?.levelId, levels)) return null;
  const wrap = document.createElement("div");
  wrap.dataset.testid = "unbound-level-notice";
  wrap.style.cssText =
    "position:absolute;top:8px;left:8px;right:8px;z-index:6;display:flex;gap:8px;" +
    "align-items:center;flex-wrap:wrap;padding:6px 10px;background:#3a2a12;" +
    "border:1px solid #b45309;border-radius:6px;color:#fde68a;font:11px system-ui";
  const msg = document.createElement("span");
  msg.textContent =
    `This ${view.kind === "rcp" ? "ceiling plan" : "plan"} is not bound to a level, ` +
    `so it cuts at elevation ${Number(view.plan?.levelElevation ?? 0)} m.`;
  const sel = document.createElement("select");
  sel.style.cssText =
    "padding:2px 6px;background:#0e1017;border:1px solid #b45309;border-radius:4px;" +
    "color:#fde68a;font:11px system-ui";
  for (const lv of levels) {
    const opt = document.createElement("option");
    opt.value = lv.id;
    opt.textContent = `${lv.name} (${lv.elevation} m)`;
    sel.appendChild(opt);
  }
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "Bind to level";
  btn.style.cssText =
    "padding:2px 10px;background:#b45309;border:1px solid #d97706;border-radius:4px;" +
    "color:#fff;font:600 11px system-ui;cursor:pointer";
  btn.onclick = () => {
    const lv = levels.find((l) => l.id === sel.value);
    if (!lv) return;
    bindViewToLevel(view.id, lv);
    void renderCurrent();
  };
  wrap.append(msg, sel, btn);
  return wrap;
}

/** The project's levels, lowest first, as the notice's choices. */
function levelChoices(): Array<{ id: string; name: string; elevation: number }> {
  try {
    return levelsStore
      .list()
      .map((l) => ({ id: l.id, name: l.name, elevation: l.elevation }))
      .sort((a, b) => a.elevation - b.elevation);
  } catch {
    return [];
  }
}
