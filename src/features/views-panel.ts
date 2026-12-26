/**
 * Views panel — BIM-style dockable views browser.
 *
 * Lists ViewDefs on the left and renders the selected view on the right.
 * Includes interactive tools for dimensions, tags, and section lines.
 * The panel is draggable by its header and resizeable from all 8 edges.
 */

import { promptLine, confirmDialog, openFormModal } from "./form-modal";
import { ctx } from "../core/context";
import {
  bootViewsStore, listViews, getView, createView, createLegendView, createColorSchemeLegendView, deleteView, dependentsOf, detailViewsOf, annotationSourceViewId, onViewsChange, updateView, ceilingPlanView, bindViewToLevel, reconcilePlanViews, uniqueViewName,
} from "../modules/views/store";
import { listComponents } from "../modules/detail-components/types";
import { allLineStyles } from "../modules/object-styles/types";
import { objectStylesStore } from "../modules/object-styles/store";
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
import { generateSceneForView } from "../modules/views/generators/index";
import { listSchemeOptions } from "../modules/area-plans/types";
import { withAnnotationLayer } from "../modules/views/scene-annotation-merge";
import { renderSceneToSvg } from "../modules/views/renderers/svg";
import { paperToWorld, type Scene2D } from "../modules/views/scene";
import { buildAnnotationLayer } from "../modules/views/annotation-layer";
import { toolState, tagAllCanonical, type ActiveTool } from "../modules/views/tools";
import {
  listTagTypes, onTagTypesChange, TAG_TYPE_CATEGORIES,
} from "../modules/views/tag-types";
import { openTagTypesDialog } from "../modules/views/tag-types-dialog";
import {
  listTextTypes, onTextTypesChange, DEFAULT_CANONICAL_TEXT_TYPE_ID,
} from "../modules/views/text-types";
import { openTextTypesDialog } from "../modules/views/text-types-dialog";
import { attachAnnotationInteractions, annotationBounds } from "../modules/views/annotation-interactions";
import { onAnnotationChange, getSelection, clearSelection } from "../modules/views/annotation-store";
import { onRevisionStoreChange } from "../modules/revisions/model";
import { makeDockable, type DockHandle } from "./dockable";
import { uiAlert } from "../core/notify";
import { units } from "../core/units";
import {
  ELEVATION_DIRECTIONS, elevationMarkerAt, elevationMarkers,
  resolvedElevationOrigin, type ElevationDirection,
} from "../modules/views/elevation-marker";
import { getCallouts, rekeyCanonicalAnnotationViewId } from "../modules/views/annotations";
import { rekeySheetViewportViewId } from "../modules/sheets/sheets";
import {
  hiddenCount, unhideAllInView,
} from "../modules/views/annotation-visibility";
import { planAnnotationSet } from "../modules/views/plan-annotation-source";
import { distanceToSegment } from "../modules/views/plan-annotation-geometry";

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
let componentSelectEl: HTMLSelectElement | null = null;
let viewRefSelectEl: HTMLSelectElement | null = null;
let unhideBtnEl: HTMLButtonElement | null = null;
let lineStyleSelectEl: HTMLSelectElement | null = null;
let statusLine: HTMLSpanElement | null = null;
/** Kind-specific properties strip under the header (Batch 3 Wave 2). */
let propsStripEl: HTMLDivElement | null = null;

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
        for (const m of reconcilePlanViews(levelChoices()).merged) {
          rekeyCanonicalAnnotationViewId(m.from, m.to);
          rekeySheetViewportViewId(m.from, m.to);
        }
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
  // Kinds creatable here without extra binding. Drafting and legend
  // joined in Batch 3 Wave 1 (both have generators and authoring);
  // "3d" joined in Batch 1b — created from the current camera, its
  // ViewDef carries that camera in the project document. Detail is
  // deliberately absent — a detail is created by drawing a callout
  // on its parent plan (toolbar below), never bare. Schedule views
  // are created bound to a saved schedule elsewhere. Existing saved
  // views of every kind still list and open below.
  const kinds: ViewKind[] = ["plan", "rcp", "section", "elevation", "3d", "drafting", "legend"];
  for (const k of kinds) {
    const opt = document.createElement("option");
    opt.value = k;
    opt.textContent = k === "rcp" ? "Ceiling plan (RCP)"
      : k === "3d" ? "3D view (from current camera)"
      : k.charAt(0).toUpperCase() + k.slice(1);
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
    if (kind === "3d") {
      // Created from the current camera (Batch 1b). With a project
      // open the view is a kind-"3d" ViewDef in the document; the
      // saved-views module owns capture, so it is loaded on demand
      // (it pulls the project lifecycle with it).
      void (async () => {
        const name = await promptLine(
          "New 3D view", "View name", uniqueViewName("3D View"),
        );
        if (!name) return;
        const saved = await import("./saved-views");
        const inProject = saved.savedViewsInProject();
        const created = saved.saveCurrentView(name);
        if (!created) {
          setStatus(`3D view "${name}" could not be created.`, "warn");
          return;
        }
        if (inProject) {
          setCurrentView(created.id);
          render();
          setStatus(
            `3D view "${created.name}" created from the current camera and saved in the project — Open in 3D restores it; on a sheet it prints as an empty placeholder (no 2D rendering yet).`,
            "success",
          );
        } else {
          setStatus(
            `No project open — "${created.name}" was saved to this browser's Saved Views list only. Open a project to store 3D views in the document.`,
            "warn",
          );
        }
      })();
      return;
    }
    if (kind === "legend") {
      // Hand-created legend: name, then scope. Every creation is a
      // NEW view (createLegendView uniquifies), never the deduped
      // Annotate-button legend.
      void (async () => {
        const kindAnswer = await promptLine(
          "New legend view",
          "Legend of: keynotes or color scheme",
          "keynotes",
        );
        if (kindAnswer === null) return;
        const colorScheme = kindAnswer.trim().toLowerCase().startsWith("c");
        const name = await promptLine(
          "New legend view", "View name",
          uniqueViewName(colorScheme ? "Color Fill Legend" : "Keynote Legend"),
        );
        if (!name) return;
        const scopeAnswer = await promptLine(
          "Legend scope",
          colorScheme
            ? "Scope: sheet (scheme of the plan on the sheet it sits on) or project (one scheme, all rooms/areas)"
            : "Scope: sheet (keynotes on the sheet it sits on) or project (all keynotes)",
          "sheet",
        );
        if (scopeAnswer === null) return;
        const scope = scopeAnswer.trim().toLowerCase().startsWith("p") ? "project" : "sheet";
        let v;
        if (colorScheme && scope === "project") {
          const schemes = listSchemeOptions();
          const schemeAnswer = await promptLine(
            "Colour scheme",
            `Scheme: ${schemes.map((x) => x.id).join(", ")}`,
            schemes[0].id,
          );
          if (schemeAnswer === null) return;
          const schemeId = schemes.find((x) => x.id === schemeAnswer.trim())?.id ?? schemes[0].id;
          v = createColorSchemeLegendView(name, scope, schemeId);
        } else if (colorScheme) {
          v = createColorSchemeLegendView(name, scope);
        } else {
          v = createLegendView(name, scope);
        }
        setCurrentView(v.id);
        render();
        setStatus(
          `Legend "${v.name}" created (${scope} scope) — place it on a sheet from the Sheets panel (+ Viewport).`,
          "success",
        );
      })();
      return;
    }
    void promptLine("New " + kind + " view", "View name", "New " + kind).then((name) => {
      if (!name) return;
      const v = createView(kind, uniqueViewName(name));
      setCurrentView(v.id);
      render();
      if (kind === "drafting") {
        setStatus(
          `Drafting view "${v.name}" created at 1:20 — draw with Detail Line, Text, Detail Component, Repeating, Break Line, Draft Dim or Filled Region.`,
          "success",
        );
      }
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

  // Override Graphics in View ▸ By Element (Wave 4): the selected
  // elements' per-view override, above filters and categories.
  const overrideBtn = mkButton("Override…", () => {
    if (!currentViewId) return uiAlert("Select a view first");
    const ids = [...toolState.selectedIds];
    if (!ids.length) {
      return uiAlert("Select an element in the drawing first (Select tool), then Override…");
    }
    void import("../modules/view-templates/element-override-dialog")
      .then((m) => m.openElementOverrideDialog({
        viewId: currentViewId!,
        elementIds: ids,
        onSaved: () => { void renderCurrent(); },
      }));
  });
  overrideBtn.title = "Override graphics of the selected element(s) in this view only";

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

  header.append(title, typeSelect, newBtn, scaleSelectEl, templateSelectEl, vgBtn, overrideBtn, editTmplBtn, applyTmplBtn);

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
    { id: "elevation-marker", label: "Elevation" },
    // Batch 3 Wave 1: detail callout (plan/rcp) + drafting/detail
    // authoring. The tools themselves refuse honestly in the wrong
    // view kind, so the buttons can stay visible.
    { id: "detail-callout", label: "Callout" },
    { id: "detail-line", label: "Detail Line" },
    { id: "detail-text", label: "Text" },
    { id: "detail-component", label: "Detail Comp" },
    // Batch 5 Wave 4: repeating detail / break line / north arrow /
    // view reference / drafting dimension. The tools refuse
    // honestly in frames they cannot author.
    { id: "repeating-detail", label: "Repeating" },
    { id: "break-line", label: "Break Line" },
    { id: "north-arrow", label: "North Arrow" },
    { id: "view-reference", label: "View Ref" },
    { id: "drafting-dimension", label: "Draft Dim" },
    { id: "filled-region", label: "Filled Region" },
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
      if (t.id === "detail-text") {
        // Prompt first, then click to place (the tool also prompts
        // as a fallback if armed some other way).
        void promptLine("Text note", "Note text", "").then((text) => {
          if (!text || !text.trim()) {
            setStatus("Text note cancelled — nothing was armed.", "warn");
            return;
          }
          toolState.setPendingNoteText(text.trim());
          toolState.setTool(t.id);
          refreshToolbar();
          setStatus(toolState.getHint());
        });
        return;
      }
      if (t.id === "detail-component") {
        toolState.setPendingComponent(componentSelectEl?.value || null);
      }
      if (t.id === "repeating-detail") {
        // Component from the catalogue picker; spacing + count
        // prompt before arming (empty count = fill the run).
        toolState.setPendingComponent(componentSelectEl?.value || null);
        void (async () => {
          const spacingRaw = await promptLine(
            "Repeating detail", "Spacing between copies (frame mm)",
            String(toolState.pendingRepeatingSpacingMm),
          );
          if (spacingRaw == null) {
            setStatus("Repeating detail cancelled — nothing was armed.", "warn");
            return;
          }
          const spacing = Number(spacingRaw.trim());
          if (!Number.isFinite(spacing) || spacing < 1) {
            setStatus("Repeating detail not armed: spacing must be at least 1 mm.", "warn");
            return;
          }
          const countRaw = await promptLine(
            "Repeating detail",
            "Exact copy count (empty = fill the run to its end)",
            toolState.pendingRepeatingCount
              ? String(toolState.pendingRepeatingCount) : "",
          );
          if (countRaw == null) {
            setStatus("Repeating detail cancelled — nothing was armed.", "warn");
            return;
          }
          const countText = countRaw.trim();
          const count = countText ? Number(countText) : null;
          if (count !== null && (!Number.isInteger(count) || count < 1 || count > 500)) {
            setStatus("Repeating detail not armed: count must be a whole number from 1 to 500, or empty to fill.", "warn");
            return;
          }
          toolState.setPendingRepeating(spacing, count);
          toolState.setTool(t.id);
          refreshToolbar();
          setStatus(toolState.getHint());
        })();
        return;
      }
      if (t.id === "view-reference") {
        toolState.setPendingViewReference(viewRefSelectEl?.value || null);
      }
      if (t.id === "detail-line") {
        toolState.setPendingLineStyle(lineStyleSelectEl?.value || null);
      }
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
  // Catalogue picker for the Detail Comp tool: the built-in detail
  // components, placed at true mm size in the drafting/detail view.
  componentSelectEl = document.createElement("select");
  componentSelectEl.style.cssText =
    "padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;" +
    "color:#e8eaf0;font:11px system-ui;cursor:pointer;max-width:170px";
  componentSelectEl.title = "Detail component to place (Detail Comp tool)";
  for (const comp of listComponents()) {
    const opt = document.createElement("option");
    opt.value = comp.id;
    opt.textContent = comp.name;
    componentSelectEl.appendChild(opt);
  }
  componentSelectEl.onchange = () => {
    toolState.setPendingComponent(componentSelectEl!.value || null);
    if (toolState.active === "detail-component") setStatus(toolState.getHint());
  };
  toolbar.appendChild(componentSelectEl);
  // Line-style picker for the Detail Line tool (Batch 4 Wave 2): the
  // BIM line styles from Manage ▸ Object Styles. Rebuilt on open so
  // user styles added in the dialog appear without a reload.
  lineStyleSelectEl = document.createElement("select");
  lineStyleSelectEl.style.cssText =
    "padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;" +
    "color:#e8eaf0;font:11px system-ui;cursor:pointer;max-width:150px";
  lineStyleSelectEl.title = "Line style for the Detail Line tool (Manage ▸ Object Styles)";
  const rebuildLineStyles = () => {
    if (!lineStyleSelectEl) return;
    const cur = lineStyleSelectEl.value;
    lineStyleSelectEl.innerHTML = "";
    const plain = document.createElement("option");
    plain.value = "";
    plain.textContent = "Line style: default";
    lineStyleSelectEl.appendChild(plain);
    for (const ls of allLineStyles(objectStylesStore.getState())) {
      const opt = document.createElement("option");
      opt.value = ls.id;
      opt.textContent = ls.name;
      lineStyleSelectEl.appendChild(opt);
    }
    lineStyleSelectEl.value = cur;
  };
  rebuildLineStyles();
  lineStyleSelectEl.onfocus = rebuildLineStyles;
  lineStyleSelectEl.onchange = () => {
    toolState.setPendingLineStyle(lineStyleSelectEl!.value || null);
    if (toolState.active === "detail-line") setStatus(toolState.getHint());
  };
  toolbar.appendChild(lineStyleSelectEl);
  // Text type picker + leader toggle for the Text tool (Batch 5
  // Wave 2): the type stamps new notes; Leader makes placement
  // two-click (target first, then text).
  const textTypeSelectEl = document.createElement("select");
  textTypeSelectEl.style.cssText =
    "padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;" +
    "color:#e8eaf0;font:11px system-ui;cursor:pointer;max-width:150px";
  textTypeSelectEl.title = "Text type for new notes (placed notes keep their type)";
  const rebuildTextTypes = () => {
    const cur = textTypeSelectEl.value || DEFAULT_CANONICAL_TEXT_TYPE_ID;
    textTypeSelectEl.innerHTML = "";
    for (const t of listTextTypes()) {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = t.name;
      textTypeSelectEl.appendChild(opt);
    }
    textTypeSelectEl.value = listTextTypes().some((t) => t.id === cur)
      ? cur : DEFAULT_CANONICAL_TEXT_TYPE_ID;
    toolState.setPendingNoteType(textTypeSelectEl.value);
  };
  rebuildTextTypes();
  onTextTypesChange(rebuildTextTypes);
  textTypeSelectEl.onchange = () => {
    toolState.setPendingNoteType(textTypeSelectEl.value);
    if (toolState.active === "detail-text") setStatus(toolState.getHint());
  };
  toolbar.appendChild(textTypeSelectEl);
  const textTypesBtnEl = document.createElement("button");
  textTypesBtnEl.textContent = "Text Types…";
  textTypesBtnEl.title = "Create, duplicate, rename and edit text types";
  textTypesBtnEl.style.cssText =
    "padding:3px 10px;background:transparent;color:#cbd5e1;border:1px solid #2a2e3a;" +
    "border-radius:4px;cursor:pointer;font:11px system-ui";
  textTypesBtnEl.onclick = () => openTextTypesDialog({
    selectedTypeId: textTypeSelectEl.value,
  });
  toolbar.appendChild(textTypesBtnEl);
  const leaderLabelEl = document.createElement("label");
  leaderLabelEl.style.cssText =
    "display:flex;align-items:center;gap:4px;font:11px system-ui;color:#94a3b8;cursor:pointer;white-space:nowrap";
  leaderLabelEl.title = "Text leader - click the point to annotate first, then where the text goes";
  const leaderCheckEl = document.createElement("input");
  leaderCheckEl.type = "checkbox";
  leaderCheckEl.style.cssText = "margin:0;cursor:pointer;accent-color:#38bdf8";
  leaderCheckEl.onchange = () => {
    toolState.setPendingNoteLeader(leaderCheckEl.checked);
    if (toolState.active === "detail-text") setStatus(toolState.getHint());
  };
  leaderLabelEl.append(leaderCheckEl, document.createTextNode("Leader"));
  toolbar.appendChild(leaderLabelEl);
  // Tag type picker + leader toggle + Tag All (Batch 5 Wave 3): the
  // type stamps new tags (By category = each element's category
  // type); Leader overrides the type's leader default; Tag All tags
  // every untagged element of a chosen category in this view.
  const tagTypeSelectEl = document.createElement("select");
  tagTypeSelectEl.style.cssText = textTypeSelectEl.style.cssText;
  tagTypeSelectEl.title = "Tag type for new tags (placed tags keep their type)";
  const rebuildTagTypes = () => {
    const cur = tagTypeSelectEl.value || "auto";
    tagTypeSelectEl.innerHTML = "";
    const auto = document.createElement("option");
    auto.value = "auto";
    auto.textContent = "Tag type: By category";
    tagTypeSelectEl.appendChild(auto);
    for (const t of listTagTypes()) {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = t.name;
      tagTypeSelectEl.appendChild(opt);
    }
    tagTypeSelectEl.value = cur === "auto" || listTagTypes().some((t) => t.id === cur)
      ? cur : "auto";
    toolState.setPendingTagType(tagTypeSelectEl.value);
  };
  rebuildTagTypes();
  onTagTypesChange(rebuildTagTypes);
  tagTypeSelectEl.onchange = () => {
    toolState.setPendingTagType(tagTypeSelectEl.value);
    if (toolState.active === "tag-category") setStatus(toolState.getHint());
  };
  toolbar.appendChild(tagTypeSelectEl);
  const tagTypesBtnEl = document.createElement("button");
  tagTypesBtnEl.textContent = "Tag Types…";
  tagTypesBtnEl.title = "Create, duplicate, rename and edit tag types";
  tagTypesBtnEl.style.cssText = textTypesBtnEl.style.cssText;
  tagTypesBtnEl.onclick = () => openTagTypesDialog({
    selectedTypeId: tagTypeSelectEl.value === "auto" ? undefined : tagTypeSelectEl.value,
  });
  toolbar.appendChild(tagTypesBtnEl);
  const tagLeaderLabelEl = document.createElement("label");
  tagLeaderLabelEl.style.cssText = leaderLabelEl.style.cssText;
  tagLeaderLabelEl.title = "Tag leader - off places tags without a leader (the type's default applies when first armed)";
  const tagLeaderCheckEl = document.createElement("input");
  tagLeaderCheckEl.type = "checkbox";
  tagLeaderCheckEl.checked = true;
  tagLeaderCheckEl.style.cssText = leaderCheckEl.style.cssText;
  let tagLeaderTouched = false;
  tagLeaderCheckEl.onchange = () => {
    tagLeaderTouched = true;
    toolState.setPendingTagLeader(tagLeaderCheckEl.checked);
    if (toolState.active === "tag-category") setStatus(toolState.getHint());
  };
  tagLeaderLabelEl.append(tagLeaderCheckEl, document.createTextNode("Tag leader"));
  toolbar.appendChild(tagLeaderLabelEl);
  const tagAllBtnEl = document.createElement("button");
  tagAllBtnEl.textContent = "Tag All…";
  tagAllBtnEl.title = "Tag every untagged element of a category in this view";
  tagAllBtnEl.style.cssText = textTypesBtnEl.style.cssText;
  tagAllBtnEl.onclick = async () => {
    const view = currentViewId ? getView(currentViewId) : null;
    if (!view) { setStatus("Pick a plan view first, then Tag All.", "warn"); return; }
    if (view.kind !== "plan" && view.kind !== "rcp") {
      setStatus("Tag All works in plan views only — nothing was tagged.", "warn");
      return;
    }
    const res = await openFormModal({
      title: "Tag All",
      submitLabel: "Tag",
      fields: [{
        kind: "select", key: "category", label: "Category", default: "all",
        options: [
          ["all", "All categories"],
          ...TAG_TYPE_CATEGORIES
            .filter((c) => !["generic", "material", "multi", "room", "area"].includes(c.id))
            .map((c) => [c.id, c.label] as [string, string]),
        ],
      }],
    });
    if (!res) return;
    const sourceId = annotationSourceViewId(view.id);
    const result = tagAllCanonical({
      viewId: sourceId,
      viewScale: view.scale,
      category: String(res.category),
      typeId: tagTypeSelectEl.value,
      leader: tagLeaderTouched ? tagLeaderCheckEl.checked : undefined,
      levelId: view.plan?.levelId ?? null,
    });
    void renderCurrent();
    setStatus(
      result.placed
        ? `Tag All: ${result.placed} tag(s) placed in ${view.name}`
          + (result.skipped ? `, ${result.skipped} already tagged` : "")
          + " — Ctrl+Z undoes the batch"
        : `Tag All: nothing new to tag in ${view.name}`
          + (result.considered ? ` (${result.considered} already tagged)` : " (no elements of that category in view)"),
      result.placed ? "success" : "info",
    );
  };
  toolbar.appendChild(tagAllBtnEl);
  // View-reference target picker (Batch 5 Wave 4): every other
  // view; rebuilt when the panel renders so new views appear.
  viewRefSelectEl = document.createElement("select");
  viewRefSelectEl.style.cssText = textTypeSelectEl.style.cssText;
  viewRefSelectEl.title = "View the View Ref tool points at";
  viewRefSelectEl.onchange = () => {
    toolState.setPendingViewReference(viewRefSelectEl!.value || null);
    if (toolState.active === "view-reference") setStatus(toolState.getHint());
  };
  toolbar.appendChild(viewRefSelectEl);
  const breakStyleBtnEl = document.createElement("button");
  breakStyleBtnEl.textContent = "Break: zigzag";
  breakStyleBtnEl.title = "Break-line style for the Break Line tool (click to switch zigzag / S)";
  breakStyleBtnEl.style.cssText = textTypesBtnEl.style.cssText;
  breakStyleBtnEl.onclick = () => {
    const next = toolState.pendingBreakStyle === "zigzag" ? "s" : "zigzag";
    toolState.setPendingBreakStyle(next);
    breakStyleBtnEl.textContent = next === "s" ? "Break: S" : "Break: zigzag";
    if (toolState.active === "break-line") setStatus(toolState.getHint());
  };
  toolbar.appendChild(breakStyleBtnEl);
  // Unhide All (Batch 5 Wave 4): brings back every marker and
  // annotation hidden in the shown view; the label carries the
  // count so a view with hidden ink says so.
  unhideBtnEl = document.createElement("button");
  unhideBtnEl.textContent = "Unhide All";
  unhideBtnEl.title = "Show every marker and annotation hidden in this view";
  unhideBtnEl.style.cssText = textTypesBtnEl.style.cssText;
  unhideBtnEl.onclick = () => {
    const view = currentViewId ? getView(currentViewId) : null;
    if (!view) { setStatus("Pick a view first.", "warn"); return; }
    const n = unhideAllInView(view.id);
    commitAnnotations();
    render();
    setStatus(
      n
        ? `Unhid ${n} item(s) in "${view.name}".`
        : `Nothing is hidden in "${view.name}".`,
      n ? "success" : "info",
    );
  };
  toolbar.appendChild(unhideBtnEl);
  toolbar.appendChild(toolbarHint);

  // Properties strip (Batch 3 Wave 2): section flip / extents /
  // far clip and elevation direction / origin / far clip, rebuilt
  // by render() for the selected view. Hidden for other kinds.
  propsStripEl = document.createElement("div");
  propsStripEl.style.cssText =
    "display:none;align-items:center;gap:10px;padding:6px 10px;flex-wrap:wrap;" +
    "border-bottom:1px solid #2a2e3a;background:#12141b;flex-shrink:0;font:11px system-ui";
  propsStripEl.dataset.testid = "view-properties-strip";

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

  panel.append(header, toolbar, propsStripEl, body, footer);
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

  // Context-menu "Open view" (marker / view reference, Batch 5
  // Wave 4) lands here without an import cycle.
  window.addEventListener("obs:open-view", (ev) => {
    const viewId = (ev as CustomEvent).detail?.viewId as string | undefined;
    if (viewId && getView(viewId)) openViewInPanel(viewId);
  });

  refreshToolbar();

  (ctx.features as any).viewsPanel = {
    toggle: toggleViewsPanel,
    open: openViewsPanel,
    // Open with one view selected — the Plan Workspace's marker
    // double-click lands here (Batch 3 Wave 2).
    openView: openViewInPanel,
    close: closeViewsPanel,
    isVisible: () => visible,
    // The selected view, for entry points that act on "the active view"
    // (palette template applies, the VG dialog opener).
    currentViewId: () => currentViewId,
  };
}

/**
 * Section / elevation properties strip (Batch 3 Wave 2).
 *
 * These configs were stored on the ViewDef and editable nowhere:
 * a section's look direction, top/bottom extents and far clip, an
 * elevation's direction, origin and far clip. The strip edits the
 * SELECTED view only (a dependent view carries its own copied
 * config, so editing it never moves its primary), writes through
 * updateView, drops the sheets cache like a scale change, and
 * re-renders. Invalid values refuse, revert the input, and say why
 * in the status line — never a silent clamp.
 *
 * Numeric inputs are unit-aware (core/units, the Plan Workspace
 * lenNum pattern): shown and typed in the project length unit,
 * stored in metres.
 */
function renderPropsStrip(): void {
  if (!propsStripEl) return;
  const view = currentViewId ? getView(currentViewId) : null;
  propsStripEl.innerHTML = "";
  if (!view
    || (view.kind !== "section" || !view.section)
    && (view.kind !== "elevation" || !view.elevation)
    && view.kind !== "3d") {
    propsStripEl.style.display = "none";
    return;
  }
  propsStripEl.style.display = "flex";

  const label = (text: string): HTMLSpanElement => {
    const s = document.createElement("span");
    s.textContent = text;
    s.style.cssText = "color:#94a3b8;font-weight:600";
    return s;
  };
  const field = (text: string, control: HTMLElement): HTMLLabelElement => {
    const l = document.createElement("label");
    l.style.cssText = "display:flex;align-items:center;gap:4px;color:#cbd5e1";
    l.append(label(text), control);
    return l;
  };
  // Unit-aware length input: display value in project units, metres
  // to the callback. onCommit returns false to refuse (the caller
  // has already said why); the input then reverts to the stored
  // value, so what is on screen is always what is in the view.
  const lenInput = (
    valueM: number,
    title: string,
    onCommit: (metres: number) => boolean,
  ): HTMLInputElement => {
    const input = document.createElement("input");
    input.type = "number";
    input.step = "any";
    const shown = (): string =>
      String(Math.round(units.lengthToDisplay(valueM) * 10000) / 10000);
    input.value = shown();
    input.title = `${title} (${units.lengthUnitSuffix()})`;
    input.style.cssText =
      "width:74px;padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;" +
      "border-radius:4px;color:#e8eaf0;font:11px system-ui";
    input.onchange = () => {
      const raw = Number(input.value);
      const metres = Number.isFinite(raw) ? units.lengthFromDisplay(raw) : NaN;
      if (!Number.isFinite(metres) || !onCommit(metres)) {
        input.value = shown();
        return;
      }
      commitAnnotations();
      render();
    };
    return input;
  };
  const refuse = (message: string): false => {
    setStatus(message, "warn");
    return false;
  };

  if (view.kind === "3d") {
    // Camera view strip (Batch 1b): what camera is saved, and the
    // two real actions — restore it in the 3D viewport, or replace
    // it with the current camera. No 2D properties are faked.
    const cam = view.camera;
    const summary = cam
      ? `${cam.projection === "orthographic" ? "Orthographic" : "Perspective"} camera at (${cam.pos.map((n) => n.toFixed(1)).join(", ")})`
      : "No saved camera yet";
    const openBtn = mkButton("Open in 3D (restore camera)", () => {
      void import("./saved-views").then((saved) => {
        if (saved.openCameraView(view.id)) {
          setStatus(`Restored the saved camera of "${view.name}" in the 3D viewport.`, "success");
        } else {
          setStatus(`"${view.name}" has no saved camera to restore — use Update camera first.`, "warn");
        }
      });
    });
    const updateBtn = mkButton("Update camera", () => {
      void import("./saved-views").then((saved) => {
        if (saved.updateCameraView(view.id)) {
          render();
          setStatus(`Updated the saved camera of "${view.name}" from the current 3D view.`, "success");
        } else {
          setStatus(`"${view.name}" could not be updated.`, "warn");
        }
      });
    });
    updateBtn.title = "Replace this view's saved camera with the current 3D camera";
    propsStripEl.append(label("3D View"), label(summary), openBtn, updateBtn);
    return;
  }

  if (view.kind === "section" && view.section) {
    const cfg = view.section;
    const side = cfg.lookDir === "left" ? "left" : "right";
    const flipBtn = mkButton(`Flip (looking ${side})`, () => {
      const next = side === "right" ? "left" : "right";
      updateView(view.id, { section: { ...cfg, lookDir: next } });
      commitAnnotations();
      render();
      setStatus(
        `Section flipped — now looking to the ${next} of the cut; the marker arrow follows.`,
        "success",
      );
    });
    flipBtn.title = "Flip the section to look at the other side of the cut";
    propsStripEl.append(
      label("Section"),
      flipBtn,
      field("Top (elev.)", lenInput(cfg.top, "Top extent, absolute elevation", (m) => {
        if (!(m > cfg.bottom)) {
          return refuse(`Top must be above Bottom (${cfg.bottom} m) — nothing changed.`);
        }
        updateView(view.id, { section: { ...cfg, top: m } });
        return true;
      })),
      field("Bottom (elev.)", lenInput(cfg.bottom, "Bottom extent, absolute elevation", (m) => {
        if (!(cfg.top > m)) {
          return refuse(`Bottom must be below Top (${cfg.top} m) — nothing changed.`);
        }
        updateView(view.id, { section: { ...cfg, bottom: m } });
        return true;
      })),
      field("Far clip", lenInput(cfg.farClip, "Far clip depth beyond the cut", (m) => {
        if (!(m > 0)) return refuse("Far clip must be greater than zero — nothing changed.");
        updateView(view.id, { section: { ...cfg, farClip: m } });
        return true;
      })),
    );
    return;
  }

  if (view.kind === "elevation" && view.elevation) {
    const cfg = view.elevation;
    // Show the origin the view actually renders from (legacy shim
    // applied), so the numbers match the marker on the plan.
    const origin = resolvedElevationOrigin(cfg);
    const dirSelect = document.createElement("select");
    dirSelect.style.cssText =
      "padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;" +
      "color:#e8eaf0;font:11px system-ui;cursor:pointer";
    dirSelect.title = "Direction the elevation looks";
    for (const d of ELEVATION_DIRECTIONS) {
      const opt = document.createElement("option");
      opt.value = d;
      opt.textContent = d.charAt(0).toUpperCase() + d.slice(1);
      if (d === cfg.direction) opt.selected = true;
      dirSelect.appendChild(opt);
    }
    dirSelect.onchange = () => {
      const direction = dirSelect.value as ElevationDirection;
      // Changing direction keeps the origin (the user can edit it
      // next); the marker arrow follows the new direction at once.
      updateView(view.id, { elevation: { ...cfg, direction, origin } });
      commitAnnotations();
      render();
      setStatus(
        `Elevation now looks ${direction} from the same origin — edit Origin X/Z to move the marker.`,
        "success",
      );
    };
    propsStripEl.append(
      label("Elevation"),
      field("Looks", dirSelect),
      field("Origin X", lenInput(origin[0], "Marker / viewer origin X", (m) => {
        updateView(view.id, {
          elevation: { ...cfg, origin: [m, origin[1], origin[2]] },
        });
        return true;
      })),
      field("Origin Z", lenInput(origin[2], "Marker / viewer origin Z", (m) => {
        updateView(view.id, {
          elevation: { ...cfg, origin: [origin[0], origin[1], m] },
        });
        return true;
      })),
      field("Far clip", lenInput(cfg.farClip, "Far clip depth from the origin", (m) => {
        if (!(m > 0)) return refuse("Far clip must be greater than zero — nothing changed.");
        updateView(view.id, { elevation: { ...cfg, origin, farClip: m } });
        return true;
      })),
    );
  }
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
  renderPropsStrip();
  if (viewRefSelectEl) {
    const cur = viewRefSelectEl.value;
    viewRefSelectEl.innerHTML = "";
    for (const v of views) {
      if (v.id === currentViewId) continue;
      const opt = document.createElement("option");
      opt.value = v.id;
      opt.textContent = `Ref: ${v.name}`;
      viewRefSelectEl.appendChild(opt);
    }
    if ([...viewRefSelectEl.options].some((o) => o.value === cur)) {
      viewRefSelectEl.value = cur;
    }
    toolState.setPendingViewReference(viewRefSelectEl.value || null);
  }
  if (unhideBtnEl) {
    const n = hiddenCount(currentViewId ? getView(currentViewId) : null);
    unhideBtnEl.textContent = n ? `Unhide All (${n})` : "Unhide All";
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
          const details = detailViewsOf(v.id);
          uiAlert(deps.length
            ? '"' + v.name + '" has ' + deps.length + " dependent view"
              + (deps.length === 1 ? "" : "s") + " (" + deps.map((d) => d.name).join(", ")
              + ") sharing its annotation — delete those first."
            : details.length
              ? '"' + v.name + '" is the parent of ' + details.length + " detail view"
                + (details.length === 1 ? "" : "s") + " (" + details.map((d) => d.name).join(", ")
                + ") cropping it — delete those first."
              : '"' + v.name + '" could not be deleted.');
          render();
          return;
        }
        if (currentViewId === v.id) setCurrentView(null);
        // A deleted detail changes its callout's cross-reference on
        // every sheet; drop cached sheet scenes.
        commitAnnotations();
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

  if (view.kind === "3d") {
    // Honest placeholder (Batch 1b): a camera view has no 2D
    // drawing. Say what it is and where it opens, instead of an
    // empty SVG that reads as a broken plan. The same view on a
    // sheet prints as the empty-viewport placeholder.
    canvasHost.innerHTML = "";
    const box = document.createElement("div");
    box.dataset.testid = "camera-view-placeholder";
    box.style.cssText =
      "height:100%;display:flex;flex-direction:column;gap:8px;align-items:center;" +
      "justify-content:center;text-align:center;padding:24px;background:#f8fafc;" +
      "color:#334155;font:12px/1.6 system-ui";
    const title = document.createElement("div");
    title.style.cssText = "font-weight:700;font-size:14px";
    title.textContent = view.name;
    const body = document.createElement("div");
    body.textContent = view.camera
      ? "3D camera view — there is no 2D drawing for this view. "
        + "Use “Open in 3D (restore camera)” above to go to its saved camera, "
        + "or “Update camera” to re-save the current one. "
        + "Placed on a sheet, it prints as an empty placeholder."
      : "3D view with no saved camera yet — use “Update camera” above to save the current 3D camera into it.";
    box.append(title, body);
    canvasHost.appendChild(box);
    return;
  }

  // One shared dispatch (generators/index.ts) for every surface:
  // plan/rcp/section/elevation/schedule/legend/detail/drafting.
  let scene: Scene2D = await generateSceneForView(view);

  const annotation = buildAnnotationLayer(view.id, view.scale, undefined, { fallbackTemplateId: view.templateId ?? null });
  // Merge, never overwrite: the plan generator puts grid bubbles and
  // matchlines on the annotation layer; assigning the annotation layer
  // over it discarded them here while sheets kept them.
  scene = withAnnotationLayer(scene, annotation.entities, annotation.detailEntities);
  // Elevation markers stand where their view stands — a default
  // origin is 15 m out, outside the model bounds the SVG fits to,
  // so the marker would draw clipped and could never be
  // double-clicked. Grow this panel's fit to include them (sheets
  // keep their fit scale; a marker outside a sheet viewport's fit
  // is the same out-of-frame case as any far annotation).
  if ((view.kind === "plan" || view.kind === "rcp")
    && (annotation.stats.elevations ?? 0) > 0) {
    const padM = paperToWorld(10, view.scale);
    for (const m of elevationMarkers(listViews())) {
      const mx = view.kind === "rcp" ? -m.x : m.x;
      scene.bounds.minX = Math.min(scene.bounds.minX, mx - padM);
      scene.bounds.maxX = Math.max(scene.bounds.maxX, mx + padM);
      scene.bounds.minZ = Math.min(scene.bounds.minZ, m.z - padM);
      scene.bounds.maxZ = Math.max(scene.bounds.maxZ, m.z + padM);
    }
  }

  canvasHost.innerHTML = "";
  // A level-scoped view whose level id does not resolve (every ceiling plan
  // saved before level binding existed carries the literal "level-0") still
  // draws a normal-looking band at elevation 0. Say so, and offer the repair.
  // Section/elevation/detail/drafting annotation can sit outside
  // the model bounds (a note above the cut, a north arrow in a
  // corner); grow this panel's fit to include it or it draws
  // clipped and can never be clicked. Plans keep their fit.
  if (view.kind !== "plan" && view.kind !== "rcp") {
    for (const e of [...annotation.entities, ...annotation.detailEntities]) {
      const pts: Array<[number, number]> =
        e.kind === "line" ? [[e.x1, e.z1], [e.x2, e.z2]]
        : e.kind === "polyline" ? e.points
        : e.kind === "circle" || e.kind === "arc"
          ? [[e.cx - e.r, e.cz - e.r], [e.cx + e.r, e.cz + e.r]]
          : e.kind === "text" || e.kind === "symbol" ? [[e.x, e.z]]
          : [];
      for (const [x, z] of pts) {
        scene.bounds.minX = Math.min(scene.bounds.minX, x);
        scene.bounds.maxX = Math.max(scene.bounds.maxX, x);
        scene.bounds.minZ = Math.min(scene.bounds.minZ, z);
        scene.bounds.maxZ = Math.max(scene.bounds.maxZ, z);
      }
    }
  }
  const notice = unboundLevelNotice(view);
  if (notice) canvasHost.appendChild(notice);
  // Padding proportional to the scene: a fixed 3 m frame around a
  // 0.5 m drafting view (or a 130 mm legend table) shrank the drawing
  // to a speck in the middle of the panel and made authoring clicks
  // land nowhere near the geometry. Plans keep their 3 m.
  const sceneSpan = Math.max(
    scene.bounds.maxX - scene.bounds.minX,
    scene.bounds.maxZ - scene.bounds.minZ,
  );
  const svg = renderSceneToSvg(scene, {
    scale: view.scale,
    padding: Math.max(0.05, Math.min(3, sceneSpan * 0.1)),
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
  // deletable on plan-like views; notes + detail items likewise on
  // drafting/detail views (Batch 3 Wave 1) and section/elevation
  // views (Batch 5 Wave 4, with markers/clouds on plans). Plan
  // Workspace records projected in via #738 draw but are not
  // hit-testable here, except their section markers (hide-in-view).
  // bootAnnotationStore is deliberately not called anywhere:
  // annotations persist in the project file, and its global
  // localStorage snapshot would resurrect another project's
  // annotations into this one.
  if (view.kind === "plan" || view.kind === "rcp"
    || view.kind === "detail" || view.kind === "drafting"
    || view.kind === "section" || view.kind === "elevation") {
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
    // where nothing would ever draw it. Drafting/detail authoring
    // binds to the view itself — its frame is its own, and a detail
    // callout's parent is the plan on screen.
    const bindViewId = view.kind === "detail" || view.kind === "drafting"
      || view.kind === "section" || view.kind === "elevation"
      ? view.id
      : annotationSourceViewId(view.id);
    const result = await toolState.click(worldX, worldZ, bindViewId, view.scale, worldTol, view.kind, {
      ctrl: ev.ctrlKey || ev.metaKey,
      shift: ev.shiftKey,
    });
    if (result.newSectionViewId) {
      setCurrentView(result.newSectionViewId);
      toolState.setTool("select");
      render();
      return;
    }
    if (result.newElevationViewId) {
      // Open-on-create, mirroring the section flow.
      setCurrentView(result.newElevationViewId);
      toolState.setTool("select");
      render();
      if (result.feedback) setStatus(result.feedback, "success");
      return;
    }
    if (result.newDetailViewId) {
      // Open-on-create, mirroring the section flow; the status line
      // in the new view says where the callout lives.
      setCurrentView(result.newDetailViewId);
      toolState.setTool("select");
      render();
      if (result.feedback) setStatus(result.feedback, "success");
      return;
    }
    if (result.created || result.modelChanged) commitAnnotations();
    if (result.created || result.modelChanged || result.selectionChanged) {
      await renderCurrent();
    }
    if (result.feedback) {
      setStatus(result.feedback, result.created || result.modelChanged ? "success" : "info");
    }
    refreshToolbar();
  });

  // Double-click a marker on a plan / RCP to open its view
  // (Batch 3 Wave 2): elevation markers (derived from ViewDefs)
  // first, then section markers (canonical callouts + the plan
  // workspace's own records, both carrying linkedViewId). A marker
  // whose view was deleted opens nothing and says so.
  svg.addEventListener("dblclick", (ev) => {
    if (view.kind !== "plan" && view.kind !== "rcp") return;
    const rect = svg.getBoundingClientRect();
    const vb = svg.viewBox.baseVal;
    if (!rect.width || !rect.height || !vb.width) return;
    const worldX = ((ev.clientX - rect.left) / rect.width) * vb.width + vb.x;
    const worldZ = -(((ev.clientY - rect.top) / rect.height) * vb.height + vb.y);
    const marker = elevationMarkerAt(
      elevationMarkers(listViews()), worldX, worldZ, view.scale,
    );
    if (marker) {
      ev.preventDefault();
      setCurrentView(marker.viewId);
      render();
      setStatus(`Opened "${marker.name}" — double-click its marker on a plan to come back here.`, "success");
      return;
    }
    const tol = paperToWorld(4, view.scale);
    const sourceId = annotationSourceViewId(view.id);
    const candidates: Array<{
      start: [number, number]; end: [number, number]; linkedViewId?: string;
    }> = [
      ...getCallouts(sourceId),
      ...(planAnnotationSet()?.callouts ?? [])
        .filter((c) => !c.viewId || c.viewId === sourceId),
    ];
    for (const c of candidates) {
      if (distanceToSegment(worldX, worldZ, c.start, c.end) > tol) continue;
      ev.preventDefault();
      if (c.linkedViewId && getView(c.linkedViewId)) {
        setCurrentView(c.linkedViewId);
        render();
        setStatus(`Opened "${getView(c.linkedViewId)!.name}".`, "success");
      } else {
        setStatus(
          "This section marker is not linked to a section view (saved before markers carried the link).",
          "warn",
        );
      }
      return;
    }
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
  if (!sel || (sel.viewId !== view.id
    && sel.viewId !== annotationSourceViewId(view.id))) return;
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
