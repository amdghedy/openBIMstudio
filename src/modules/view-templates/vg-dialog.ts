/**
 * Visibility/Graphics dialog – Fluent light UI (BIM visibility and graphics workflow).
 * Opens via Command Center, palette, or Ctrl+Shift+V.
 */

import {
  STANDARD_CATEGORIES,
  TEMPLATE_INCLUDE_GROUPS,
  TEMPLATE_INCLUDE_LABELS,
  defaultCategoryOverride,
  effectiveTemplateIncludes,
  resolveTemplateVg,
  type CategoryGraphicOverride,
  type VisibilityGraphicsState,
  type ViewTemplate,
  type ViewTemplateIncludeGroup,
  type ViewTemplateIncludes,
  createDefaultVg,
} from "./types";
import { filterSummary } from "./filter-edit";
import {
  createViewFilter, getViewFilter, listViewFilters,
} from "../view-filters/view-filters";
import { openFilterEditor } from "../view-filters/dialog";
import { openGraphicOverrideDialog } from "./override-fields";
import { ctx } from "../../core/context";
import { notify as coreNotify } from "../../core/notify";
import { viewTemplatesStore } from "./view-templates-store";
import {
  assignTemplateToViews,
  deleteTemplateEverywhere,
  resolveActiveViewId,
  templateAppliesToViewKind,
  templateKindForViewKind,
  templatesForViewKind,
  type AssignResult,
} from "./assign";
import { getView, listViews } from "../views/store";
import { isCadHotkeyOwnerActive } from "../../core/cad-hotkey-ownership";
import {
  allLinePatterns, subcategoriesOf, subcategoryKey,
} from "../object-styles/types";
import { objectStylesStore } from "../object-styles/store";
import { fillPatternsForContext, FILL_PATTERN_NONE } from "../fill-patterns/types";
import { fillPatternsStore } from "../fill-patterns/store";
import { listWorksets } from "../worksets/worksets";
import { promptLine, confirmDialog } from "../../features/form-modal";

type Any = Record<string, any>;

const TOKENS = {
  BgBrush: "#F3F3F3",
  SurfaceBrush: "#FFFFFF",
  AccentBrush: "#0078D4",
  AccentHover: "#106EBE",
  TextBrush: "#201F1E",
  TextMutedBrush: "#605E5C",
  BorderBrush: "#E1DFDD",
  SuccessBrush: "#107C10",
  WarningBrush: "#FFB900",
  ErrorBrush: "#D13438",
  Radius: "8px",
  Font: '"Segoe UI", system-ui, -apple-system, sans-serif',
};

let root: HTMLDivElement | null = null;
let applyRoot: HTMLDivElement | null = null;
let styleInjected = false;
let currentViewId: string | null = null;
let editingTemplateId: string | null = null;
let draftVg: VisibilityGraphicsState = createDefaultVg();
/** Include groups being edited (template-edit mode only). */
let draftIncludes: ViewTemplateIncludes | null = null;
let activeTab: "model" | "annotation" | "filters" | "linked" | "worksets" | "options" = "model";
/** Categories whose subcategory rows are expanded (Wave 2). */
const expandedCategories = new Set<string>();

function injectCss(): void {
  if (styleInjected) return;
  styleInjected = true;
  const s = document.createElement("style");
  s.id = "obs-vg-dialog-css";
  s.textContent = `
#obs-vg-dialog-overlay {
  position: fixed; inset: 0; z-index: 9200;
  background: rgba(0,0,0,.28);
  display: none; align-items: center; justify-content: center;
  font-family: ${TOKENS.Font};
}
#obs-vg-dialog-overlay.is-open { display: flex; }
#obs-vg-dialog {
  width: min(1180px, 98vw); max-height: min(780px, 92vh);
  background: ${TOKENS.SurfaceBrush}; color: ${TOKENS.TextBrush};
  border-radius: 12px; border: 1px solid ${TOKENS.BorderBrush};
  box-shadow: 0 16px 48px rgba(0,0,0,.18), 0 2px 8px rgba(0,0,0,.08);
  display: flex; flex-direction: column; overflow: hidden;
}
#obs-vg-dialog .vg-hdr {
  display: flex; align-items: center; gap: 12px;
  padding: 14px 18px; border-bottom: 1px solid ${TOKENS.BorderBrush};
  background: ${TOKENS.BgBrush};
}
#obs-vg-dialog .vg-hdr h2 {
  margin: 0; font-size: 16px; font-weight: 600; flex: 1;
  letter-spacing: -0.01em;
}
#obs-vg-dialog .vg-hdr .vg-sub {
  font-size: 12px; color: ${TOKENS.TextMutedBrush}; font-weight: 400;
}
#obs-vg-dialog .vg-close {
  width: 32px; height: 32px; border-radius: 6px; border: 1px solid ${TOKENS.BorderBrush};
  background: ${TOKENS.SurfaceBrush}; color: ${TOKENS.TextMutedBrush};
  cursor: pointer; font-size: 16px; display: flex; align-items: center; justify-content: center;
}
#obs-vg-dialog .vg-close:hover { background: #EDEBE9; color: ${TOKENS.TextBrush}; }
#obs-vg-dialog .vg-tabs {
  display: flex; gap: 0; padding: 0 18px;
  border-bottom: 1px solid ${TOKENS.BorderBrush}; background: ${TOKENS.SurfaceBrush};
}
#obs-vg-dialog .vg-tab {
  padding: 10px 16px; border: none; background: transparent;
  font: 600 13px ${TOKENS.Font}; color: ${TOKENS.TextMutedBrush};
  cursor: pointer; border-bottom: 2px solid transparent; margin-bottom: -1px;
}
#obs-vg-dialog .vg-tab:hover { color: ${TOKENS.TextBrush}; }
#obs-vg-dialog .vg-tab.active {
  color: ${TOKENS.AccentBrush}; border-bottom-color: ${TOKENS.AccentBrush};
}
#obs-vg-dialog .vg-body {
  flex: 1; overflow: auto; padding: 16px 18px; background: ${TOKENS.BgBrush};
}
#obs-vg-dialog .vg-toolbar {
  display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
  margin-bottom: 12px;
}
#obs-vg-dialog .vg-btn {
  height: 32px; padding: 0 14px; border-radius: 6px;
  border: 1px solid ${TOKENS.BorderBrush}; background: ${TOKENS.SurfaceBrush};
  font: 600 12px ${TOKENS.Font}; color: ${TOKENS.TextBrush}; cursor: pointer;
}
#obs-vg-dialog .vg-btn:hover { background: #EDEBE9; }
#obs-vg-dialog .vg-btn.primary {
  background: ${TOKENS.AccentBrush}; color: #fff; border-color: ${TOKENS.AccentBrush};
}
#obs-vg-dialog .vg-btn.primary:hover { background: ${TOKENS.AccentHover}; }
#obs-vg-dialog .vg-btn.danger { color: ${TOKENS.ErrorBrush}; }
#obs-vg-dialog select, #obs-vg-dialog input[type="text"] {
  height: 32px; padding: 0 10px; border-radius: 6px;
  border: 1px solid ${TOKENS.BorderBrush}; background: ${TOKENS.SurfaceBrush};
  font: 400 12px ${TOKENS.Font}; color: ${TOKENS.TextBrush};
}
#obs-vg-dialog table.vg-table {
  width: 100%; border-collapse: collapse; background: ${TOKENS.SurfaceBrush};
  border: 1px solid ${TOKENS.BorderBrush}; border-radius: 8px; overflow: hidden;
}
#obs-vg-dialog table.vg-table th {
  text-align: start; padding: 8px 10px; font: 600 11px ${TOKENS.Font};
  color: ${TOKENS.TextMutedBrush}; background: #FAF9F8;
  border-bottom: 1px solid ${TOKENS.BorderBrush}; text-transform: uppercase;
  letter-spacing: 0.04em;
}
#obs-vg-dialog table.vg-table td {
  padding: 6px 10px; border-bottom: 1px solid ${TOKENS.BorderBrush};
  font: 400 12px ${TOKENS.Font}; vertical-align: middle;
}
#obs-vg-dialog table.vg-table tr:last-child td { border-bottom: none; }
#obs-vg-dialog table.vg-table tr:hover td { background: #F9F9F8; }
#obs-vg-dialog .vg-check {
  width: 16px; height: 16px; accent-color: ${TOKENS.AccentBrush}; cursor: pointer;
}
#obs-vg-dialog .vg-group-hdr {
  font: 700 11px ${TOKENS.Font}; color: ${TOKENS.TextMutedBrush};
  text-transform: uppercase; letter-spacing: 0.05em;
  padding: 10px 0 6px; margin-top: 4px;
}
#obs-vg-dialog .vg-footer {
  display: flex; gap: 8px; justify-content: flex-end; align-items: center;
  padding: 12px 18px; border-top: 1px solid ${TOKENS.BorderBrush};
  background: ${TOKENS.SurfaceBrush};
}
#obs-vg-dialog .vg-card {
  background: ${TOKENS.SurfaceBrush}; border: 1px solid ${TOKENS.BorderBrush};
  border-radius: ${TOKENS.Radius}; padding: 14px; margin-bottom: 12px;
}
#obs-vg-dialog .vg-row {
  display: flex; gap: 12px; align-items: center; margin-bottom: 10px; flex-wrap: wrap;
}
#obs-vg-dialog .vg-row label { font: 600 12px ${TOKENS.Font}; min-width: 110px; }
#obs-vg-dialog .vg-hint {
  font-size: 11px; color: ${TOKENS.TextMutedBrush}; margin-top: 4px;
}
#obs-vg-dialog .vg-expand {
  width: 18px; height: 18px; padding: 0; border: 1px solid ${TOKENS.BorderBrush};
  border-radius: 4px; background: ${TOKENS.SurfaceBrush}; cursor: pointer;
  font-size: 10px; line-height: 1; vertical-align: middle;
}
#obs-vg-dialog tr.vg-subcat-row td { background: #FAF9F8; }
#obs-vg-dialog td.vg-dead { opacity: 0.45; }
#obs-vg-dialog td.vg-dead input, #obs-vg-dialog td.vg-dead select, #obs-vg-dialog td.vg-dead button {
  cursor: not-allowed;
}
#obs-vg-dialog .vg-banner {
  margin: 0 18px; padding: 8px 12px; font-size: 12px;
  background: #FFF4CE; border: 1px solid #F9E79F; border-top: none;
  color: ${TOKENS.TextBrush};
}
#obs-vg-dialog .vg-include-grid {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 6px 16px; margin-top: 8px;
}
#obs-vg-dialog .vg-include-grid label {
  display: flex; gap: 8px; align-items: center;
  font: 400 12px ${TOKENS.Font}; cursor: pointer;
}
#obs-apply-template-overlay {
  position: fixed; inset: 0; z-index: 9300;
  background: rgba(0,0,0,.28);
  display: none; align-items: center; justify-content: center;
  font-family: ${TOKENS.Font};
}
#obs-apply-template-overlay.is-open { display: flex; }
#obs-apply-template-dialog {
  width: min(560px, 96vw); max-height: min(680px, 92vh);
  background: ${TOKENS.SurfaceBrush}; color: ${TOKENS.TextBrush};
  border-radius: 12px; border: 1px solid ${TOKENS.BorderBrush};
  box-shadow: 0 16px 48px rgba(0,0,0,.18), 0 2px 8px rgba(0,0,0,.08);
  display: flex; flex-direction: column; overflow: hidden;
}
#obs-apply-template-dialog .vg-hdr {
  display: flex; align-items: center; gap: 12px;
  padding: 14px 18px; border-bottom: 1px solid ${TOKENS.BorderBrush};
  background: ${TOKENS.BgBrush};
}
#obs-apply-template-dialog .vg-hdr h2 { margin: 0; font-size: 16px; font-weight: 600; flex: 1; }
#obs-apply-template-dialog .vg-sub { font-size: 12px; color: ${TOKENS.TextMutedBrush}; }
#obs-apply-template-dialog .vg-body { flex: 1; overflow: auto; padding: 12px 18px; background: ${TOKENS.BgBrush}; }
#obs-apply-template-dialog .vg-footer {
  display: flex; gap: 8px; justify-content: flex-end; align-items: center;
  padding: 12px 18px; border-top: 1px solid ${TOKENS.BorderBrush};
  background: ${TOKENS.SurfaceBrush};
}
#obs-apply-template-dialog .vg-btn {
  height: 32px; padding: 0 14px; border-radius: 6px;
  border: 1px solid ${TOKENS.BorderBrush}; background: ${TOKENS.SurfaceBrush};
  font: 600 12px ${TOKENS.Font}; color: ${TOKENS.TextBrush}; cursor: pointer;
}
#obs-apply-template-dialog .vg-btn.primary {
  background: ${TOKENS.AccentBrush}; color: #fff; border-color: ${TOKENS.AccentBrush};
}
#obs-apply-template-dialog .vg-btn:disabled { opacity: 0.5; cursor: not-allowed; }
#obs-apply-template-dialog .vg-group-hdr {
  font: 700 11px ${TOKENS.Font}; color: ${TOKENS.TextMutedBrush};
  text-transform: uppercase; letter-spacing: 0.05em; padding: 10px 0 6px;
}
#obs-apply-template-dialog .vg-apply-row {
  display: flex; gap: 10px; align-items: center; padding: 7px 10px;
  background: ${TOKENS.SurfaceBrush}; border: 1px solid ${TOKENS.BorderBrush};
  border-radius: 6px; margin-bottom: 6px; font: 400 12px ${TOKENS.Font};
}
#obs-apply-template-dialog .vg-apply-row.is-incompatible { opacity: 0.55; }
#obs-apply-template-dialog .vg-apply-row .vg-apply-name { flex: 1; font-weight: 600; }
#obs-apply-template-dialog .vg-apply-row .vg-apply-meta { color: ${TOKENS.TextMutedBrush}; }
`;
  document.head.appendChild(s);
}

function ensureRoot(): HTMLDivElement {
  if (root) return root;
  injectCss();
  root = document.createElement("div");
  root.id = "obs-vg-dialog-overlay";
  root.innerHTML = `<div id="obs-vg-dialog" role="dialog" aria-modal="true" aria-label="Visibility Graphics"></div>`;
  root.addEventListener("click", (e) => {
    if (e.target === root) closeVgDialog();
  });
  document.body.appendChild(root);
  return root;
}

function notify(kind: "info" | "success" | "warning" | "error", message: string): void {
  // The legacy notify window-globals never had a producer, so the old
  // lookup always fell through to console.log and no toast showed.
  coreNotify(kind === "warning" ? "warn" : kind, message, { timeout: 3200 });
}

/** The template assigned to the dialog's view, if any. */
function assignedTemplate(): ViewTemplate | null {
  if (!currentViewId) return null;
  return viewTemplatesStore.getAssignedTemplate(
    currentViewId,
    getView(currentViewId)?.templateId ?? null,
  );
}

/**
 * Is a group's controls disabled in the current mode?
 *  - View mode: a group the assigned template includes is controlled by
 *    the template, so its controls are disabled here (editing them would
 *    be a silent no-op — the commit strip discards included groups).
 *  - Template-edit mode: a group that is NOT included is dormant in the
 *    template, so its controls are disabled until Include is checked.
 */
function groupDisabled(group: ViewTemplateIncludeGroup): boolean {
  if (editingTemplateId) return draftIncludes ? !draftIncludes[group] : false;
  const tmpl = assignedTemplate();
  return tmpl ? effectiveTemplateIncludes(tmpl)[group] : false;
}

function controlledHint(group: ViewTemplateIncludeGroup): string {
  if (editingTemplateId) {
    return `Not included — check Include above to edit and apply ${TEMPLATE_INCLUDE_LABELS[group]}`;
  }
  const tmpl = assignedTemplate();
  return tmpl
    ? `Controlled by template “${tmpl.name}” — edit the template, or uncheck Include there`
    : "";
}

/** Banner naming who controls what, so disabled controls explain themselves. */
function renderControlBanner(): string {
  if (editingTemplateId) return "";
  if (!currentViewId) {
    return `<div class="vg-banner">No active view. Open a view in the Views panel or Floor Plan to edit its Visibility/Graphics, or select a template above and choose Edit Selected Template / Apply to Views.</div>`;
  }
  const tmpl = assignedTemplate();
  if (!tmpl) return "";
  const inc = effectiveTemplateIncludes(tmpl);
  const controlled = TEMPLATE_INCLUDE_GROUPS.filter((g) => inc[g])
    .map((g) => TEMPLATE_INCLUDE_LABELS[g]);
  const local = TEMPLATE_INCLUDE_GROUPS.filter((g) => !inc[g])
    .map((g) => TEMPLATE_INCLUDE_LABELS[g]);
  if (!controlled.length) {
    return `<div class="vg-banner">Template “${escapeHtml(tmpl.name)}” is assigned but includes no groups — every setting below is local to this view.</div>`;
  }
  return `<div class="vg-banner">Controlled by template “${escapeHtml(tmpl.name)}”: ${controlled.join(", ")} — those controls are disabled here. ` +
    (local.length
      ? `Local to this view: ${local.join(", ")}.`
      : `No group is local to this view.`) +
    `</div>`;
}

/** Include checkboxes (template-edit mode). */
function renderIncludeCard(): string {
  if (!editingTemplateId || !draftIncludes) return "";
  const tmpl = viewTemplatesStore.getTemplate(editingTemplateId);
  const notes: Partial<Record<ViewTemplateIncludeGroup, string>> = {
    modelDisplay: " (stored, not rendered yet)",
    underlay: " (stored, not rendered yet)",
  };
  const boxes = TEMPLATE_INCLUDE_GROUPS.map((g) => `
    <label title="When checked, assigned views follow this template for ${TEMPLATE_INCLUDE_LABELS[g]} and cannot override it locally">
      <input class="vg-check" type="checkbox" data-include="${g}" ${draftIncludes![g] ? "checked" : ""}/>
      Include ${TEMPLATE_INCLUDE_LABELS[g]}${notes[g] ?? ""}
    </label>`).join("");
  return `
  <div style="padding:12px 18px 0;background:${TOKENS.SurfaceBrush}">
    <div class="vg-card" style="margin-bottom:0">
      <div style="font:600 12px ${TOKENS.Font}">Template controls (Include)</div>
      <div class="vg-hint">Checked groups always follow this template on assigned views — those views cannot override them, and editing the template here updates every assigned view. Unchecked groups stay local to each view${tmpl ? `; applies to ${escapeHtml(tmpl.appliesTo.join(", "))} views` : ""}.</div>
      <div class="vg-include-grid">${boxes}</div>
    </div>
  </div>`;
}

function getCategoryOverride(cat: string): CategoryGraphicOverride {
  return (
    draftVg.categoryOverrides[cat] ?? defaultCategoryOverride()
  );
}

function setCategoryOverride(cat: string, patch: Partial<CategoryGraphicOverride>): void {
  const cur = getCategoryOverride(cat);
  draftVg.categoryOverrides[cat] = { ...cur, ...patch };
}

/** Weight column: blank = the view default, else a BIM pen weight 1-16. */
/** Cut column: what the view does where the cut plane meets the category. */
function cutOptions(cur: "cut" | "projection" | null | undefined): string {
  const mode = cur === "projection" ? "projection" : "cut";
  return (
    `<option value="cut" ${mode === "cut" ? "selected" : ""}>Cut</option>` +
    `<option value="projection" ${mode === "projection" ? "selected" : ""}>Projection</option>`
  );
}

function weightOptions(cur: number | null | undefined): string {
  let html = `<option value="" ${cur == null ? "selected" : ""}>default</option>`;
  for (let w = 1; w <= 16; w++) {
    html += `<option value="${w}" ${cur === w ? "selected" : ""}>${w}</option>`;
  }
  return html;
}

/** Pattern column: blank = object style / band default, else a registry pattern. */
function patternOptions(cur: string | null | undefined): string {
  let html = `<option value="" ${!cur ? "selected" : ""}>default</option>`;
  for (const p of allLinePatterns(objectStylesStore.getState())) {
    html += `<option value="${escapeHtml(p.id)}" ${cur === p.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`;
  }
  return html;
}

/**
 * Fill pattern column (Wave 3): blank = material/object-style
 * default, "none" = no pattern, else a fill-pattern registry id.
 * Cut fill offers drafting patterns only (Revit's rule); surface
 * fill offers drafting and model patterns. A stored value the
 * picker no longer offers (deleted user pattern) stays listed so
 * the row never silently rewrites it.
 */
function fillPatternOptions(
  cur: string | null | undefined,
  context: "drafting" | "surface",
): string {
  let html = `<option value="" ${!cur ? "selected" : ""}>default</option>`;
  html += `<option value="${FILL_PATTERN_NONE}" ${cur === FILL_PATTERN_NONE ? "selected" : ""}>None</option>`;
  const offered = fillPatternsForContext(context, fillPatternsStore.list());
  for (const p of offered) {
    html += `<option value="${escapeHtml(p.id)}" ${cur === p.id ? "selected" : ""}>${escapeHtml(p.name)}${p.kind === "model" ? " (model)" : ""}</option>`;
  }
  if (cur && cur !== FILL_PATTERN_NONE && !offered.some((p) => p.id === cur)) {
    html += `<option value="${escapeHtml(cur)}" selected>${escapeHtml(cur)} (missing)</option>`;
  }
  return html;
}

function renderCategoryTable(groups: string[], annotation = false): string {
  // Annotation rows (Batch 4 Wave 1): visibility, halftone, transparent,
  // line colour, surface colour and weight all restyle annotation ink in
  // every 2D renderer. Only Cut stays disabled for annotation — a
  // dimension has no cut plane to meet — labelled, not silently dead.
  // A template-controlled (or, in template-edit mode, not-included) group
  // disables the whole table for the same reason.
  // Wave 2: categories with symbol sub-parts expand to subcategory
  // rows (Doors ▸ Panel / Swing / Frame). A subcategory field left at
  // default inherits the category row; visibility is AND. Pattern and
  // cut-band columns paint through the same cascade.
  const group: ViewTemplateIncludeGroup = annotation ? "annotationCategories" : "modelCategories";
  const groupOff = groupDisabled(group);
  const dead = annotation
    ? ' class="vg-dead" title="Cut does not apply to annotation categories — annotation has no cut plane"'
    : "";
  const dis = groupOff ? " disabled" : "";
  const cutDis = annotation || groupOff ? " disabled" : "";
  const visDis = groupOff ? " disabled" : "";
  const groupTitle = groupOff ? ` title="${escapeHtml(controlledHint(group))}"` : "";
  const byGroup = new Map<string, typeof STANDARD_CATEGORIES>();
  for (const c of STANDARD_CATEGORIES) {
    if (!groups.includes(c.group)) continue;
    if (!byGroup.has(c.group)) byGroup.set(c.group, []);
    byGroup.get(c.group)!.push(c);
  }
  const colourCell = (
    field: string, value: string | null | undefined, fallback: string, title: string, cellDis: string,
  ) => `<td>
          <input class="vg-color" type="color" data-field="${field}" value="${value ?? fallback}" title="${title}"${cellDis}/>
          <button class="vg-clear" type="button" data-clear="${field}" title="Use the view default"${cellDis}>x</button>
        </td>`;
  const row = (key: string, labelHtml: string, isSub: boolean): string => {
    const ov = getCategoryOverride(key);
    return `<tr data-cat="${key}"${groupTitle}${isSub ? ' class="vg-subcat-row"' : ""}>
        <td><input class="vg-check" type="checkbox" data-field="visible" ${ov.visible ? "checked" : ""}${visDis}/></td>
        <td>${labelHtml}</td>
        <td><input class="vg-check" type="checkbox" data-field="halftone" ${ov.halftone ? "checked" : ""}${dis}/></td>
        <td title="Draws at 35% opacity in 2D views (stroke and fill)"><input class="vg-check" type="checkbox" data-field="transparent" ${ov.transparent ? "checked" : ""}${dis} title="Draws at 35% opacity in 2D views (stroke and fill)"/></td>
        ${colourCell("lineColor", ov.lineColor, "#111827", "Projection line colour", dis)}
        ${colourCell("surfaceColor", ov.surfaceColor, "#e5e7eb", "Surface colour", dis)}
        <td${dead}><select class="vg-pattern" data-field="surfacePattern" title="${annotation ? "Surface fill does not apply to annotation categories" : "Surface fill pattern (overrides material surface pattern)"}"${cutDis}>${fillPatternOptions(ov.surfacePattern, "surface")}</select></td>
        <td><select class="vg-weight" data-field="lineWeight" title="Projection line weight"${dis}>${weightOptions(ov.lineWeight)}</select></td>
        <td><select class="vg-pattern" data-field="linePattern" title="Projection line pattern"${dis}>${patternOptions(ov.linePattern)}</select></td>
        ${colourCell("cutLineColor", ov.cutLineColor, "#111827", "Cut line colour (default: projection colour)", cutDis)}
        <td${dead}><select class="vg-weight" data-field="cutLineWeight" title="Cut line weight (default: projection weight)"${cutDis}>${weightOptions(ov.cutLineWeight)}</select></td>
        <td${dead}><select class="vg-pattern" data-field="cutLinePattern" title="Cut line pattern (default: projection pattern)"${cutDis}>${patternOptions(ov.cutLinePattern)}</select></td>
        <td${dead}><select class="vg-pattern" data-field="cutPattern" title="${annotation ? "Cut fill does not apply to annotation categories" : "Cut fill pattern (overrides material cut pattern; drafting patterns only)"}"${cutDis}>${fillPatternOptions(ov.cutPattern, "drafting")}</select></td>
        <td${dead}><select class="vg-cut" data-field="cut" title="${annotation ? "Cut does not apply to annotation categories — annotation has no cut plane" : "What the view does where the cut plane meets this category"}"${cutDis}>${cutOptions(ov.cut)}</select></td>
      </tr>`;
  };
  let html = "";
  for (const [group, cats] of byGroup) {
    html += `<div class="vg-group-hdr">${group}</div>`;
    html += `<div style="overflow-x:auto"><table class="vg-table"><thead><tr>
      <th style="width:28px">Vis</th>
      <th>Category</th>
      <th style="width:62px">Halftone</th>
      <th style="width:74px">Transparent</th>
      <th style="width:86px">Line colour</th>
      <th style="width:86px">Surface</th>
      <th style="width:110px">Surface fill</th>
      <th style="width:70px">Weight</th>
      <th style="width:96px">Pattern</th>
      <th style="width:86px">Cut colour</th>
      <th style="width:70px">Cut weight</th>
      <th style="width:96px">Cut pattern</th>
      <th style="width:110px">Cut fill</th>
      <th style="width:96px">Cut</th>
    </tr></thead><tbody>`;
    for (const c of cats) {
      const subs = subcategoriesOf(c.id);
      const expanded = expandedCategories.has(c.id);
      const expander = subs.length
        ? `<button class="vg-expand" type="button" data-expand="${c.id}" title="${expanded ? "Hide" : "Show"} subcategories (${subs.map((x) => x.label).join(", ")})">${expanded ? "▾" : "▸"}</button> `
        : "";
      html += row(c.id, `${expander}${c.label}`, false);
      if (expanded) {
        for (const sub of subs) {
          html += row(
            subcategoryKey(c.id, sub.id),
            `<span style="padding-inline-start:22px;color:${TOKENS.TextMutedBrush}">${sub.label}</span>`,
            true,
          );
        }
      }
    }
    html += `</tbody></table></div>`;
  }
  return html;
}

function renderFiltersTab(): string {
  const off = groupDisabled("filters");
  const dis = off ? " disabled" : "";
  const applied = draftVg.appliedFilters || [];
  const rows = applied.map((entry, i) => {
    const filter = getViewFilter(entry.filterId);
    const name = filter ? filter.name : `${entry.filterId} (missing)`;
    const summary = filter
      ? filterSummary(filter)
      : "This filter was deleted; the application matches nothing.";
    const hasOverride = entry.override
      && Object.keys(entry.override).length > 0;
    return `<tr data-applied-idx="${i}">
      <td><input class="vg-check" type="checkbox" data-afield="enabled" ${entry.enabled ? "checked" : ""}${dis} title="Enable this filter in this view"/></td>
      <td><b>${escapeHtml(name)}</b><div class="vg-hint">${escapeHtml(summary)}</div></td>
      <td><input class="vg-check" type="checkbox" data-afield="visible" ${entry.visible ? "checked" : ""}${dis} title="Visibility: unchecked hides matching elements"/></td>
      <td style="white-space:nowrap">
        <button class="vg-btn" data-fact="up" data-idx="${i}" style="height:26px;padding:0 7px" title="Higher priority (applied later, wins per field)"${dis || i === applied.length - 1 ? " disabled" : ""}>↓</button>
        <button class="vg-btn" data-fact="down" data-idx="${i}" style="height:26px;padding:0 7px" title="Lower priority"${dis || i === 0 ? " disabled" : ""}>↑</button>
      </td>
      <td style="white-space:nowrap">
        <button class="vg-btn" data-fact="edit" data-idx="${i}" style="height:26px;padding:0 8px" ${filter ? "" : "disabled"} title="Edit the filter definition (project-wide)">Edit…</button>
        <button class="vg-btn" data-fact="override" data-idx="${i}" style="height:26px;padding:0 8px"${dis} title="Graphic override for this view only, merged over the filter's own">Override${hasOverride ? " ●" : ""}…</button>
        <button class="vg-btn" data-fact="remove" data-idx="${i}" style="height:26px;padding:0 8px"${dis} title="Remove from this view (the filter itself stays in the project)">✕</button>
      </td>
    </tr>`;
  }).join("");
  const unapplied = listViewFilters()
    .filter((f) => !applied.some((a) => a.filterId === f.id));
  const addOpts = unapplied.map((f) =>
    `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)}</option>`).join("");
  return `
    <div class="vg-toolbar">
      <button class="vg-btn primary" data-act="new-filter"${dis}>+ New Filter</button>
      <select id="vg-add-filter-select" ${dis || !unapplied.length ? "disabled" : ""}>
        ${addOpts || `<option value="">No unapplied filters</option>`}
      </select>
      <button class="vg-btn" data-act="add-existing-filter" ${dis || !unapplied.length ? "disabled" : ""}>Add to View</button>
      <button class="vg-btn" data-act="emphasize-doors"${dis} title="Apply a filter that draws doors heavier and highlighted instead of dimming the rest of the view">Emphasize Doors</button>
    </div>
    <div class="vg-hint" style="margin-bottom:8px">${off ? escapeHtml(controlledHint("filters")) + ". " : ""}
      Named filters are reusable across views and templates. They run after category
      visibility, in list order: a later filter wins per graphic field, and any filter
      hiding a match hides it. Edit… changes the definition everywhere; Override…
      changes this view only. Element overrides (select an element, Override Graphics)
      sit above filters.</div>
    <table class="vg-table">
      <thead><tr>
        <th style="width:28px">On</th><th>Filter</th><th style="width:44px">Vis</th>
        <th style="width:76px">Priority</th><th style="width:230px"></th>
      </tr></thead>
      <tbody>${rows || `<tr><td colspan="5" style="color:${TOKENS.TextMutedBrush};padding:16px">No filters applied to this view.</td></tr>`}</tbody>
    </table>`;
}

/** Linked models known to the app: IFC fragment models + CAD links. */
function linkedModelRows(): Array<{ key: string; label: string; kind: string }> {
  const rows: Array<{ key: string; label: string; kind: string }> = [];
  try {
    for (const [modelId, model] of ctx.fragments?.list ?? []) {
      const m = model as { name?: string; modelName?: string };
      rows.push({
        key: String(modelId),
        label: m.name ?? m.modelName ?? String(modelId),
        kind: "IFC link",
      });
    }
  } catch { /* fragments not booted */ }
  try {
    const cad = (ctx.features as Any).cadLinks as
      { list?: () => Array<{ id: string; name: string }> } | undefined;
    for (const link of cad?.list?.() ?? []) {
      rows.push({ key: `cad:${link.id}`, label: link.name, kind: "CAD link" });
    }
  } catch { /* cad links not booted */ }
  return rows;
}

function renderLinkedTab(): string {
  // Linked overrides are view-local (like element overrides): a
  // template never carries them, so template-edit mode disables the
  // tab with the reason instead of storing values nothing reads.
  const off = !!editingTemplateId;
  const dis = off ? " disabled" : "";
  const links = linkedModelRows();
  const rows = links.map((link) => {
    const ov = draftVg.linkedOverrides?.[link.key] ?? {};
    const hasOverride = Object.keys(ov).length > 0;
    return `<tr data-link-key="${escapeHtml(link.key)}">
      <td><input class="vg-check" type="checkbox" data-lfield="visible" ${ov.visible === false ? "" : "checked"}${dis} title="Show this link in this view"/></td>
      <td><b>${escapeHtml(link.label)}</b><div class="vg-hint">${escapeHtml(link.kind)} · ${escapeHtml(link.key)}</div></td>
      <td><input class="vg-check" type="checkbox" data-lfield="halftone" ${ov.halftone ? "checked" : ""}${dis}/></td>
      <td><input class="vg-check" type="checkbox" data-lfield="transparent" ${ov.transparent ? "checked" : ""}${dis}/></td>
      <td><button class="vg-btn" data-lact="override" data-key="${escapeHtml(link.key)}" data-label="${escapeHtml(link.label)}" style="height:26px;padding:0 8px"${dis} title="Full graphic override for this link in this view (lines, fill, transparency)">Override${hasOverride ? " ●" : ""}…</button></td>
    </tr>`;
  }).join("");
  return `
    <div class="vg-hint" style="margin-bottom:8px">${off
      ? "Linked-model overrides are per view, not per template — open a view's VG to set them. "
      : ""}
      Per-link visibility and graphics for this view, above category overrides and
      below filters and element overrides. IFC links draw in plans with category VG
      applied; section/elevation do not draw linked fragments yet, so link overrides
      have nothing to restyle there. CAD links draw in the Plan Workspace only
      (not on sheets or in PDF), and their override applies there.</div>
    <table class="vg-table">
      <thead><tr>
        <th style="width:28px">Vis</th><th>Linked model</th>
        <th style="width:62px">Halftone</th><th style="width:74px">Transparent</th>
        <th style="width:120px"></th>
      </tr></thead>
      <tbody>${rows || `<tr><td colspan="5" style="color:${TOKENS.TextMutedBrush};padding:16px">No linked models. Link an IFC model or a CAD drawing and it appears here.</td></tr>`}</tbody>
    </table>`;
}

/**
 * Worksets tab (Batch 8 Wave 3, audit 75): per-view workset
 * visibility. View-local like linked overrides — a template never
 * carries it, so template-edit mode disables the tab with the reason.
 * Unchecked hides the workset's elements in this view only (plan,
 * section, elevation, workspace, sheets, PDF); elements in no
 * workset are never hidden here.
 */
function renderWorksetsTab(): string {
  const off = !!editingTemplateId;
  const dis = off ? " disabled" : "";
  const worksets = listWorksets();
  const rows = worksets.map((ws) => {
    const entry = draftVg.worksetVisibility?.[ws.id];
    const visible = entry !== undefined ? entry : ws.defaultVisible;
    return `<tr data-workset-id="${escapeHtml(ws.id)}">
      <td><input class="vg-check" type="checkbox" data-wfield="visible" ${visible ? "checked" : ""}${dis} title="Show this workset in this view"/></td>
      <td><b>${escapeHtml(ws.name)}</b><div class="vg-hint">${ws.elementIds.size} element(s)${ws.owner ? ` · owner ${escapeHtml(ws.owner)}` : ""}${entry === undefined ? " · following workset default" : " · set for this view"}</div></td>
      <td>${ws.defaultVisible ? "Visible" : "Hidden"}</td>
    </tr>`;
  }).join("");
  return `
    <div class="vg-hint" style="margin-bottom:8px">${off
      ? "Workset visibility is per view, not per template — open a view's VG to set it. "
      : ""}
      Per-workset visibility for this view. Hiding a workset hides its
      elements here only; other views, sheets and the model are
      untouched. Elements assigned to no workset always draw (subject
      to category VG). Assign elements with Collaborate ▸ Worksets.</div>
    <table class="vg-table">
      <thead><tr>
        <th style="width:28px">Vis</th><th>Workset</th>
        <th style="width:110px">Workset default</th>
      </tr></thead>
      <tbody>${rows || `<tr><td colspan="3" style="color:${TOKENS.TextMutedBrush};padding:16px">No worksets yet. Initialise them from Collaborate ▸ Worksets ▸ Init, then assign elements there.</td></tr>`}</tbody>
    </table>`;
}

function renderOptionsTab(): string {
  const detailOff = groupDisabled("detailLevel");
  const modelOff = groupDisabled("modelCategories");
  const annoOff = groupDisabled("annotationCategories");
  return `
    <div class="vg-card">
      <div class="vg-row">
        <label>Detail Level</label>
        <select data-opt="detailLevel" ${detailOff ? `disabled title="${escapeHtml(controlledHint("detailLevel"))}"` : `title="Stroke weight in 2D views: Coarse lighter, Fine heavier"`}>
          <option value="coarse" ${draftVg.detailLevel === "coarse" ? "selected" : ""}>Coarse</option>
          <option value="medium" ${draftVg.detailLevel === "medium" ? "selected" : ""}>Medium</option>
          <option value="fine" ${draftVg.detailLevel === "fine" ? "selected" : ""}>Fine</option>
        </select>
        <span class="vg-hint">${detailOff ? escapeHtml(controlledHint("detailLevel")) + ". " : ""}Applied by the plan / section / elevation generators and the annotation layer as a stroke-weight factor (Coarse 0.8, Fine 1.15).</span>
      </div>
      <div class="vg-row" title="Model display is not applied by any renderer yet — the stored value is kept, but changing it would do nothing">
        <label>Model Display</label>
        <select data-opt="modelDisplay" disabled title="Model display is not applied by any renderer yet">
          <option value="wireframe" ${draftVg.modelDisplay === "wireframe" ? "selected" : ""}>Wireframe</option>
          <option value="hiddenLine" ${draftVg.modelDisplay === "hiddenLine" ? "selected" : ""}>Hidden Line</option>
          <option value="shaded" ${draftVg.modelDisplay === "shaded" ? "selected" : ""}>Shaded</option>
          <option value="realistic" ${draftVg.modelDisplay === "realistic" ? "selected" : ""}>Realistic</option>
        </select>
        <span class="vg-hint">Not applied by any renderer yet, so this is disabled rather than silently doing nothing.</span>
      </div>
      <div class="vg-row">
        <label>Show Model</label>
        <input class="vg-check" type="checkbox" data-opt="showModel" ${draftVg.showModel ? "checked" : ""}${modelOff ? ` disabled title="${escapeHtml(controlledHint("modelCategories"))}"` : ""}/>
        ${modelOff ? `<span class="vg-hint">${escapeHtml(controlledHint("modelCategories"))}.</span>` : ""}
      </div>
      <div class="vg-row">
        <label>Show Annotations</label>
        <input class="vg-check" type="checkbox" data-opt="showAnnotations" ${draftVg.showAnnotations ? "checked" : ""}${annoOff ? ` disabled title="${escapeHtml(controlledHint("annotationCategories"))}"` : ""}/>
        <span class="vg-hint">${annoOff ? escapeHtml(controlledHint("annotationCategories")) + ". " : ""}Master switch: off gates all annotation categories, whatever the Annotation tab says.</span>
      </div>
    </div>`;
}

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderBody(): void {
  const dialog = document.getElementById("obs-vg-dialog");
  if (!dialog) return;

  // Template dropdown: in view mode only templates that apply to this
  // view's kind are offered (plus the currently assigned one, labelled,
  // if a legacy assignment is incompatible — hiding it would misreport
  // the view's state). Template-edit mode lists every template.
  const view = currentViewId ? getView(currentViewId) : null;
  const assigned = assignedTemplate();
  let templates = viewTemplatesStore.listTemplates();
  if (!editingTemplateId && view) {
    templates = templatesForViewKind(view.kind);
    if (assigned && !templates.some((t) => t.id === assigned.id)) {
      templates = [...templates, assigned];
    }
  }
  const selectedId = editingTemplateId ?? assigned?.id ?? "";
  const tmplOptions = templates
    .map((t) => {
      const incompatible = view && !templateAppliesToViewKind(t, view.kind);
      const label = incompatible
        ? `${t.name} (does not apply to ${view.kind} views)`
        : t.name;
      return `<option value="${t.id}" ${selectedId === t.id ? "selected" : ""}>${escapeHtml(label)}</option>`;
    })
    .join("");

  let tabContent = "";
  if (activeTab === "model") {
    tabContent = renderCategoryTable(["Architecture", "Structure", "MEP", "Spatial", "Model"]);
  } else if (activeTab === "annotation") {
    tabContent =
      `<div class="vg-hint" style="margin-bottom:8px">Visibility is per category. ` +
      `Show Annotations (Options tab) is the master switch: off hides every annotation category, ` +
      `whatever these rows say. Halftone, transparent, colour, weight and pattern restyle the annotation ink; ` +
      `only the Cut columns do not apply to annotation, so they are disabled. ` +
      `Expand a category (▸) for its subcategories — a subcategory field left at default inherits the category row.</div>` +
      renderCategoryTable(["Annotation"], true);
  } else if (activeTab === "filters") {
    tabContent = renderFiltersTab();
  } else if (activeTab === "linked") {
    tabContent = renderLinkedTab();
  } else if (activeTab === "worksets") {
    tabContent = renderWorksetsTab();
  } else {
    tabContent = renderOptionsTab();
  }

  const editing = editingTemplateId
    ? viewTemplatesStore.getTemplate(editingTemplateId)
    : null;
  const title = editingTemplateId
    ? `Edit Template`
    : currentViewId
      ? `Visibility/Graphics — View`
      : `Visibility/Graphics`;
  const subtitle = editing
    ? `“${escapeHtml(editing.name)}” — changes save to the template and update every assigned view`
    : view
      ? `View: ${escapeHtml(view.name)} (${escapeHtml(view.kind)})`
      : "No active view";

  dialog.innerHTML = `
    <div class="vg-hdr">
      <div style="flex:1">
        <h2>${title}</h2>
        <div class="vg-sub">${subtitle}</div>
      </div>
      <button class="vg-close" data-act="close" title="Close">✕</button>
    </div>
    <div class="vg-toolbar" style="padding:10px 18px 0;background:${TOKENS.SurfaceBrush};border-bottom:1px solid ${TOKENS.BorderBrush}">
      <label style="font:600 12px ${TOKENS.Font}">Template</label>
      <select id="vg-template-select" style="min-width:180px">
        <option value="">— None —</option>
        ${tmplOptions}
      </select>
      <button class="vg-btn" data-act="apply-template" title="Assign the selected template to this view, clearing its local VG (None removes the template, keeping the current appearance as local settings)">Apply to View</button>
      <button class="vg-btn" data-act="apply-to-views" title="Assign the selected template to several views at once; local settings in groups the template does not include are kept">Apply to Views…</button>
      <button class="vg-btn" data-act="save-as-template">Save as Template…</button>
      <button class="vg-btn" data-act="edit-template">Edit Selected Template</button>
      <button class="vg-btn" data-act="duplicate-template">Duplicate</button>
      <button class="vg-btn danger" data-act="delete-template">Delete Template</button>
    </div>
    ${renderControlBanner()}
    ${renderIncludeCard()}
    <div class="vg-tabs">
      <button class="vg-tab ${activeTab === "model" ? "active" : ""}" data-tab="model">Model Categories</button>
      <button class="vg-tab ${activeTab === "annotation" ? "active" : ""}" data-tab="annotation">Annotation</button>
      <button class="vg-tab ${activeTab === "filters" ? "active" : ""}" data-tab="filters">Filters</button>
      <button class="vg-tab ${activeTab === "linked" ? "active" : ""}" data-tab="linked">Linked Models</button>
      <button class="vg-tab ${activeTab === "worksets" ? "active" : ""}" data-tab="worksets">Worksets</button>
      <button class="vg-tab ${activeTab === "options" ? "active" : ""}" data-tab="options">Options</button>
    </div>
    <div class="vg-body">${tabContent}</div>
    <div class="vg-footer">
      <button class="vg-btn" data-act="reset">Reset to Defaults</button>
      <div style="flex:1"></div>
      <button class="vg-btn" data-act="close">Cancel</button>
      <button class="vg-btn primary" data-act="apply">Apply</button>
      <button class="vg-btn primary" data-act="ok">OK</button>
    </div>`;

  wireEvents(dialog);
}

function wireEvents(dialog: HTMLElement): void {
  dialog.querySelectorAll("input[data-include]").forEach((el) => {
    el.addEventListener("change", () => {
      const group = (el as HTMLInputElement).dataset.include as ViewTemplateIncludeGroup;
      if (draftIncludes) draftIncludes[group] = (el as HTMLInputElement).checked;
      // Re-render so the group's controls enable/disable with the checkbox.
      renderBody();
    });
  });

  dialog.querySelectorAll("[data-tab]").forEach((el) => {
    el.addEventListener("click", () => {
      activeTab = (el as HTMLElement).dataset.tab as typeof activeTab;
      renderBody();
    });
  });

  dialog.querySelectorAll("button[data-expand]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cat = (btn as HTMLElement).dataset.expand!;
      if (expandedCategories.has(cat)) expandedCategories.delete(cat);
      else expandedCategories.add(cat);
      renderBody();
    });
  });

  dialog.querySelectorAll("tr[data-cat]").forEach((tr) => {
    const cat = (tr as HTMLElement).dataset.cat!;
    tr.querySelectorAll("input.vg-check[data-field]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const field = (inp as HTMLInputElement).dataset.field!;
        const checked = (inp as HTMLInputElement).checked;
        setCategoryOverride(cat, { [field]: checked } as any);
      });
    });
    // Graphic overrides: line colour, surface colour and line weight now paint
    // in plan, section and elevation views (they used to be stored and ignored).
    tr.querySelectorAll("input.vg-color").forEach((inp) => {
      inp.addEventListener("input", () => {
        const field = (inp as HTMLInputElement).dataset.field!;
        setCategoryOverride(cat, { [field]: (inp as HTMLInputElement).value } as any);
      });
    });
    tr.querySelectorAll("button.vg-clear").forEach((btn) => {
      btn.addEventListener("click", () => {
        const field = (btn as HTMLElement).dataset.clear!;
        setCategoryOverride(cat, { [field]: null } as any);
      });
    });
    tr.querySelectorAll("select.vg-weight").forEach((sel) => {
      sel.addEventListener("change", () => {
        const raw = (sel as HTMLSelectElement).value;
        const field = (sel as HTMLSelectElement).dataset.field || "lineWeight";
        setCategoryOverride(cat, { [field]: raw ? Number(raw) : null } as any);
      });
    });
    tr.querySelectorAll("select.vg-pattern").forEach((sel) => {
      sel.addEventListener("change", () => {
        const raw = (sel as HTMLSelectElement).value;
        const field = (sel as HTMLSelectElement).dataset.field || "linePattern";
        setCategoryOverride(cat, { [field]: raw || null } as any);
      });
    });
    tr.querySelectorAll("select.vg-cut").forEach((sel) => {
      sel.addEventListener("change", () => {
        const raw = (sel as HTMLSelectElement).value;
        setCategoryOverride(cat, { cut: raw === "projection" ? "projection" : "cut" } as any);
      });
    });
  });

  dialog.querySelectorAll("[data-opt]").forEach((el) => {
    el.addEventListener("change", () => {
      const key = (el as HTMLElement).dataset.opt!;
      if (el instanceof HTMLInputElement && el.type === "checkbox") {
        (draftVg as any)[key] = el.checked;
      } else if (el instanceof HTMLSelectElement) {
        (draftVg as any)[key] = el.value;
      }
    });
  });

  dialog.querySelectorAll("[data-act]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const act = (btn as HTMLElement).dataset.act;
      handleAction(act || "");
    });
  });

  dialog.querySelectorAll("tr[data-applied-idx] [data-afield]").forEach((el) => {
    el.addEventListener("change", () => {
      const tr = (el as HTMLElement).closest("tr[data-applied-idx]") as HTMLElement | null;
      if (!tr) return;
      const entry = draftVg.appliedFilters[Number(tr.dataset.appliedIdx)];
      if (!entry) return;
      const field = (el as HTMLElement).dataset.afield!;
      if (field === "enabled") entry.enabled = (el as HTMLInputElement).checked;
      if (field === "visible") entry.visible = (el as HTMLInputElement).checked;
    });
  });

  dialog.querySelectorAll("[data-fact]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const act = (btn as HTMLElement).dataset.fact!;
      const idx = Number((btn as HTMLElement).dataset.idx);
      const entry = draftVg.appliedFilters[idx];
      if (!entry) return;
      if (act === "remove") {
        draftVg.appliedFilters.splice(idx, 1);
        renderBody();
      } else if (act === "up" && idx < draftVg.appliedFilters.length - 1) {
        // Later in the list = higher priority.
        [draftVg.appliedFilters[idx], draftVg.appliedFilters[idx + 1]] =
          [draftVg.appliedFilters[idx + 1], draftVg.appliedFilters[idx]];
        renderBody();
      } else if (act === "down" && idx > 0) {
        [draftVg.appliedFilters[idx], draftVg.appliedFilters[idx - 1]] =
          [draftVg.appliedFilters[idx - 1], draftVg.appliedFilters[idx]];
        renderBody();
      } else if (act === "edit") {
        openFilterEditor(entry.filterId, { onSaved: () => renderBody() });
      } else if (act === "override") {
        const filter = getViewFilter(entry.filterId);
        openGraphicOverrideDialog({
          title: `Filter Override — ${filter?.name ?? entry.filterId}`,
          subtitle: "For this view only, merged over the filter's own override.",
          initial: entry.override ?? {},
          onSave: (ov) => {
            entry.override = Object.keys(ov).length ? ov : null;
            renderBody();
          },
          onReset: () => {
            entry.override = null;
            renderBody();
          },
        });
      }
    });
  });

  dialog.querySelectorAll("tr[data-link-key] [data-lfield]").forEach((el) => {
    el.addEventListener("change", () => {
      const tr = (el as HTMLElement).closest("tr[data-link-key]") as HTMLElement | null;
      if (!tr) return;
      const key = tr.dataset.linkKey!;
      const field = (el as HTMLElement).dataset.lfield!;
      const checked = (el as HTMLInputElement).checked;
      draftVg.linkedOverrides = { ...(draftVg.linkedOverrides ?? {}) };
      const ov = { ...(draftVg.linkedOverrides[key] ?? {}) };
      if (field === "visible") {
        if (checked) delete ov.visible;
        else ov.visible = false;
      } else if (field === "halftone" || field === "transparent") {
        if (checked) ov[field] = true;
        else delete ov[field];
      }
      if (Object.keys(ov).length) draftVg.linkedOverrides[key] = ov;
      else delete draftVg.linkedOverrides[key];
    });
  });

  dialog.querySelectorAll("tr[data-workset-id] [data-wfield]").forEach((el) => {
    el.addEventListener("change", () => {
      const tr = (el as HTMLElement).closest("tr[data-workset-id]") as HTMLElement | null;
      if (!tr) return;
      const id = tr.dataset.worksetId!;
      const checked = (el as HTMLInputElement).checked;
      draftVg.worksetVisibility = { ...(draftVg.worksetVisibility ?? {}) };
      // Store only a deviation from the workset default, so a later
      // default change still reaches views that never set this row.
      const ws = listWorksets().find((w) => w.id === id);
      if (ws && checked === ws.defaultVisible) delete draftVg.worksetVisibility[id];
      else draftVg.worksetVisibility[id] = checked;
      renderBody();
    });
  });

  dialog.querySelectorAll("[data-lact=override]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const key = (btn as HTMLElement).dataset.key!;
      const label = (btn as HTMLElement).dataset.label ?? key;
      openGraphicOverrideDialog({
        title: `Linked Model Override — ${label}`,
        subtitle: "For this view only, above category overrides, below filters and element overrides.",
        initial: draftVg.linkedOverrides?.[key] ?? {},
        onSave: (ov) => {
          draftVg.linkedOverrides = { ...(draftVg.linkedOverrides ?? {}) };
          if (Object.keys(ov).length) draftVg.linkedOverrides[key] = ov;
          else delete draftVg.linkedOverrides[key];
          renderBody();
        },
        onReset: () => {
          draftVg.linkedOverrides = { ...(draftVg.linkedOverrides ?? {}) };
          delete draftVg.linkedOverrides[key];
          renderBody();
        },
      });
    });
  });

  const sel = dialog.querySelector("#vg-template-select") as HTMLSelectElement | null;
  if (sel) {
    sel.addEventListener("change", () => {
      // selection only; apply is explicit
    });
  }
}

async function handleAction(act: string): Promise<void> {
  const sel = document.getElementById("vg-template-select") as HTMLSelectElement | null;
  const selectedTmpl = sel?.value || null;

  switch (act) {
    case "close":
      closeVgDialog();
      break;
    case "reset": {
      // Controlled groups cannot be reset locally: the draft keeps the
      // template's values for them instead of showing defaults that the
      // commit would silently discard.
      const tmpl = editingTemplateId ? null : assignedTemplate();
      // Element/linked overrides are view-local and reset through
      // their own commands, not by resetting category VG (Wave 4).
      const keepElement = draftVg.elementOverrides;
      const keepLinked = draftVg.linkedOverrides;
      const keepWorksets = draftVg.worksetVisibility;
      draftVg = tmpl
        ? resolveTemplateVg(tmpl, createDefaultVg())
        : createDefaultVg();
      if (!editingTemplateId) {
        draftVg.elementOverrides = keepElement ?? {};
        draftVg.linkedOverrides = keepLinked ?? {};
        draftVg.worksetVisibility = keepWorksets ?? {};
      }
      renderBody();
      notify("info", tmpl
        ? `Local groups reset to defaults; groups controlled by “${tmpl.name}” are unchanged`
        : "Reset to default Visibility/Graphics");
      break;
    }
    case "apply":
    case "ok":
      if (commitDraft()) {
        notify("success", editingTemplateId
          ? "Template updated — assigned views follow its included groups"
          : "Visibility/Graphics applied");
        if (act === "ok") closeVgDialog();
        else renderBody();
      }
      break;
    case "apply-template": {
      if (!currentViewId) {
        notify("warning", "No active view to apply a template to — open a view first, or use Apply to Views");
        return;
      }
      if (!selectedTmpl && !assignedTemplate()) {
        notify("warning", "Select a template first (this view already has no template)");
        return;
      }
      // One assign helper for every entry point. This button's intent is
      // clear-local; selecting None unassigns, keeping the current
      // appearance as local settings.
      const result = assignTemplateToViews(selectedTmpl, [currentViewId], { local: "clear" });
      draftVg = viewTemplatesStore.getEffectiveVg(
        currentViewId,
        getView(currentViewId)?.templateId ?? null,
      );
      viewTemplatesStore.syncToVisibilityFilter(currentViewId);
      renderBody();
      notify(result.applied.length ? "success" : "warning", result.message);
      break;
    }
    case "apply-to-views": {
      const templateId = editingTemplateId ?? selectedTmpl;
      if (!templateId) {
        notify("warning", "Select a template first");
        return;
      }
      openApplyTemplateToViewsDialog(templateId, {
        preselectViewId: currentViewId,
        onApplied: () => {
          if (!editingTemplateId && currentViewId) {
            draftVg = viewTemplatesStore.getEffectiveVg(
              currentViewId,
              getView(currentViewId)?.templateId ?? null,
            );
            viewTemplatesStore.syncToVisibilityFilter(currentViewId);
          }
          renderBody();
        },
      });
      break;
    }
    case "save-as-template": {
      const vgSnap = draftVg;
      const name = await promptLine("Save as template", "Template name", "New View Template");
      if (!name) return;
      const view = currentViewId ? getView(currentViewId) : null;
      const viewKind = view ? templateKindForViewKind(view.kind) : null;
      const appliesTo = Array.from(new Set([
        "plan", "section", "elevation", "3d", "ceiling",
        ...(viewKind ? [viewKind] : []),
      ])) as ViewTemplate["appliesTo"];
      const t = viewTemplatesStore.createTemplate({
        name: name.trim(),
        vg: vgSnap,
        appliesTo,
        includes: draftIncludes ?? undefined,
      });
      editingTemplateId = t.id;
      draftIncludes = effectiveTemplateIncludes(t);
      notify("success", `Template “${t.name}” created — adjust Include above to choose what it controls`);
      renderBody();
      break;
    }
    case "edit-template": {
      if (!selectedTmpl) {
        notify("warning", "Select a template first");
        return;
      }
      const tmpl = viewTemplatesStore.getTemplate(selectedTmpl);
      if (!tmpl) {
        notify("warning", "That template no longer exists");
        return;
      }
      editingTemplateId = selectedTmpl;
      draftVg = JSON.parse(JSON.stringify(tmpl.vg));
      draftIncludes = effectiveTemplateIncludes(tmpl);
      renderBody();
      break;
    }
    case "duplicate-template": {
      const sourceId = editingTemplateId ?? selectedTmpl;
      if (!sourceId) {
        notify("warning", "Select a template first");
        return;
      }
      const dup = viewTemplatesStore.duplicateTemplate(sourceId);
      if (!dup) {
        notify("warning", "That template no longer exists");
        return;
      }
      editingTemplateId = dup.id;
      draftVg = JSON.parse(JSON.stringify(dup.vg));
      draftIncludes = effectiveTemplateIncludes(dup);
      notify("success", `Template duplicated as “${dup.name}”`);
      renderBody();
      break;
    }
    case "delete-template": {
      const delId = editingTemplateId ?? selectedTmpl;
      if (!delId) {
        notify("warning", "Select a template first");
        return;
      }
      const delTmpl = viewTemplatesStore.getTemplate(delId);
      if (!(await confirmDialog(
        "Delete view template",
        `Delete “${delTmpl?.name ?? "this template"}”? Assigned views keep their current appearance as local settings.`,
      ))) return;
      deleteTemplateEverywhere(delId);
      if (editingTemplateId === delId) {
        editingTemplateId = null;
        draftIncludes = null;
      }
      draftVg = currentViewId
        ? viewTemplatesStore.getEffectiveVg(currentViewId, getView(currentViewId)?.templateId ?? null)
        : createDefaultVg();
      if (currentViewId) viewTemplatesStore.syncToVisibilityFilter(currentViewId);
      notify("info", "Template deleted");
      renderBody();
      break;
    }
    case "emphasize-doors": {
      // The case the preset exists for: lift the doors out of the
      // plan without halftoning everything around them.
      if (draftVg.appliedFilters.some(
        (a) => getViewFilter(a.filterId)?.name === "Emphasize doors",
      )) {
        notify("info", "An Emphasize doors filter is already applied to this view");
        break;
      }
      const existing = listViewFilters().find((f) => f.name === "Emphasize doors");
      const filter = existing ?? createViewFilter({
        name: "Emphasize doors",
        categories: ["Doors"],
        rules: [{ parameter: "Category", operator: "exists", value: "" }],
        override: { lineWeight: 2.5, lineColor: "#b45309" },
      });
      draftVg.appliedFilters.push({
        filterId: filter.id, enabled: true, visible: true,
      });
      renderBody();
      break;
    }
    case "new-filter": {
      openFilterEditor(null, {
        onSaved: (filter) => {
          draftVg.appliedFilters.push({
            filterId: filter.id, enabled: true, visible: true,
          });
          renderBody();
        },
      });
      break;
    }
    case "add-existing-filter": {
      const select = document.getElementById(
        "vg-add-filter-select",
      ) as HTMLSelectElement | null;
      const filterId = select?.value;
      if (!filterId) {
        notify("warning", "No filter selected to add");
        break;
      }
      if (!draftVg.appliedFilters.some((a) => a.filterId === filterId)) {
        draftVg.appliedFilters.push({ filterId, enabled: true, visible: true });
      }
      renderBody();
      break;
    }
    default:
      break;
  }
}

/**
 * Commit the draft. Returns false (and warns) when there is nothing the
 * commit could honestly write — no template being edited and no active
 * view — instead of toasting success over a silent no-op.
 *
 * Template mode writes the template (VG + includes) and nothing else:
 * assigned views follow included groups at resolve time, so the old
 * quirk of clearing the current view's local VG is gone. View mode
 * writes the local VG through the store's commit-strip, so included
 * groups in the draft can never shadow the template.
 */
function commitDraft(): boolean {
  if (editingTemplateId) {
    const updated = viewTemplatesStore.updateTemplate(editingTemplateId, {
      vg: draftVg,
      includes: draftIncludes ?? undefined,
    });
    if (!updated) {
      notify("warning", "That template no longer exists — nothing was saved");
      return false;
    }
    draftIncludes = effectiveTemplateIncludes(updated);
  } else if (currentViewId) {
    viewTemplatesStore.setViewLocalVg(
      currentViewId,
      draftVg,
      getView(currentViewId)?.templateId ?? null,
    );
    // Show what the view actually resolved to (controlled groups carry
    // the template's values, whatever the draft held for them).
    draftVg = viewTemplatesStore.getEffectiveVg(
      currentViewId,
      getView(currentViewId)?.templateId ?? null,
    );
  } else {
    notify("warning", "No active view and no template being edited — nothing was saved. Open a view, or select a template and choose Edit Selected Template.");
    return false;
  }
  if (currentViewId) viewTemplatesStore.syncToVisibilityFilter(currentViewId);
  // Broadcast so views / 3D can refresh
  try {
    window.dispatchEvent(
      new CustomEvent("obs:vg-changed", {
        detail: {
          viewId: currentViewId,
          viewIds: currentViewId ? [currentViewId] : [],
          templateId: editingTemplateId,
        },
      })
    );
  } catch { /* */ }
  return true;
}

export function openVgDialog(opts?: {
  viewId?: string | null;
  templateId?: string | null;
  tab?: "model" | "annotation" | "filters" | "linked" | "worksets" | "options";
}): void {
  ensureRoot();
  // The active view is the Views panel's selection or the Floor Plan
  // workspace's view; with neither open there is no view to edit, and the
  // dialog says so instead of writing to a placeholder "default" view.
  currentViewId = opts?.viewId ?? resolveActiveViewId();
  editingTemplateId = opts?.templateId ?? null;
  draftIncludes = null;

  if (editingTemplateId) {
    const t = viewTemplatesStore.getTemplate(editingTemplateId);
    draftVg = t ? JSON.parse(JSON.stringify(t.vg)) : createDefaultVg();
    draftIncludes = t ? effectiveTemplateIncludes(t) : null;
    if (!t) editingTemplateId = null;
  } else if (currentViewId) {
    draftVg = viewTemplatesStore.getEffectiveVg(
      currentViewId,
      getView(currentViewId)?.templateId ?? null,
    );
  } else {
    draftVg = createDefaultVg();
  }

  draftVg.appliedFilters = Array.isArray(draftVg.appliedFilters)
    ? draftVg.appliedFilters : [];
  draftVg.elementOverrides = draftVg.elementOverrides ?? {};
  draftVg.linkedOverrides = draftVg.linkedOverrides ?? {};
  draftVg.worksetVisibility = draftVg.worksetVisibility ?? {};
  activeTab = opts?.tab ?? "model";
  renderBody();
  root!.classList.add("is-open");
}

export function closeVgDialog(): void {
  if (root) root.classList.remove("is-open");
}

/**
 * Apply one template to several views at once (Revit "Apply Template
 * Properties to Views"): a checklist grouped by appliesTo compatibility,
 * each row showing the view's current template. Incompatible views are
 * listed disabled with the reason rather than silently skipped. Local
 * settings in groups the template does not include are kept.
 */
export function openApplyTemplateToViewsDialog(
  templateId: string,
  opts?: {
    preselectViewId?: string | null;
    onApplied?: (result: AssignResult) => void;
  },
): void {
  const tmpl = viewTemplatesStore.getTemplate(templateId);
  if (!tmpl) {
    notify("warning", "That view template no longer exists — nothing was changed");
    return;
  }
  injectCss();
  if (!applyRoot) {
    applyRoot = document.createElement("div");
    applyRoot.id = "obs-apply-template-overlay";
    applyRoot.addEventListener("click", (e) => {
      if (e.target === applyRoot) closeApplyTemplateToViewsDialog();
    });
    document.body.appendChild(applyRoot);
  }
  const views = listViews();
  const compatible = views.filter((v) => templateAppliesToViewKind(tmpl, v.kind));
  const incompatible = views.filter((v) => !templateAppliesToViewKind(tmpl, v.kind));
  const currentTemplateName = (viewId: string, fallback: string | null): string => {
    const id = viewTemplatesStore.getAssignedTemplateId(viewId, fallback);
    if (!id) return "no template";
    return viewTemplatesStore.getTemplate(id)?.name ?? "missing template";
  };
  const row = (v: (typeof views)[number], ok: boolean): string => `
    <label class="vg-apply-row${ok ? "" : " is-incompatible"}" ${ok ? "" : `title="“${escapeHtml(tmpl.name)}” applies to ${escapeHtml(tmpl.appliesTo.join(", "))} views, not ${escapeHtml(v.kind)} views"`}>
      <input class="vg-check" type="checkbox" data-apply-view="${escapeHtml(v.id)}"
        ${ok && opts?.preselectViewId === v.id ? "checked" : ""}${ok ? "" : " disabled"}/>
      <span class="vg-apply-name">${escapeHtml(v.name)}</span>
      <span class="vg-apply-meta">${escapeHtml(v.kind)} · currently: ${escapeHtml(currentTemplateName(v.id, v.templateId ?? null))}</span>
    </label>`;
  applyRoot.innerHTML = `
  <div id="obs-apply-template-dialog" role="dialog" aria-modal="true" aria-label="Apply template to views">
    <div class="vg-hdr">
      <div style="flex:1">
        <h2>Apply “${escapeHtml(tmpl.name)}” to views</h2>
        <div class="vg-sub">Applies to ${escapeHtml(tmpl.appliesTo.join(", "))} views. Included groups will follow the template; local settings in other groups are kept.</div>
      </div>
    </div>
    <div class="vg-body">
      ${compatible.length ? `<div class="vg-group-hdr">Compatible views</div>${compatible.map((v) => row(v, true)).join("")}` : `<div class="vg-sub">No existing view is compatible with this template.</div>`}
      ${incompatible.length ? `<div class="vg-group-hdr">Not compatible</div>${incompatible.map((v) => row(v, false)).join("")}` : ""}
    </div>
    <div class="vg-footer">
      <button class="vg-btn" data-apply-act="all" ${compatible.length ? "" : "disabled"}>Select all compatible</button>
      <button class="vg-btn" data-apply-act="none">Select none</button>
      <div style="flex:1"></div>
      <button class="vg-btn" data-apply-act="cancel">Cancel</button>
      <button class="vg-btn primary" data-apply-act="apply">Apply</button>
    </div>
  </div>`;
  const boxes = () =>
    Array.from(applyRoot!.querySelectorAll<HTMLInputElement>("input[data-apply-view]:not(:disabled)"));
  const applyBtn = applyRoot.querySelector<HTMLButtonElement>("[data-apply-act=apply]")!;
  const refreshCount = () => {
    const n = boxes().filter((b) => b.checked).length;
    applyBtn.textContent = n ? `Apply to ${n} view${n === 1 ? "" : "s"}` : "Apply";
    applyBtn.disabled = n === 0;
  };
  boxes().forEach((b) => b.addEventListener("change", refreshCount));
  refreshCount();
  applyRoot.querySelectorAll("[data-apply-act]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const act = (btn as HTMLElement).dataset.applyAct;
      if (act === "cancel") closeApplyTemplateToViewsDialog();
      else if (act === "all") { boxes().forEach((b) => { b.checked = true; }); refreshCount(); }
      else if (act === "none") { boxes().forEach((b) => { b.checked = false; }); refreshCount(); }
      else if (act === "apply") {
        const viewIds = boxes().filter((b) => b.checked).map((b) => b.dataset.applyView!);
        if (!viewIds.length) {
          notify("warning", "Select at least one view");
          return;
        }
        const result = assignTemplateToViews(templateId, viewIds, { local: "keep" });
        notify(result.applied.length ? "success" : "warning", result.message);
        if (result.applied.length) {
          closeApplyTemplateToViewsDialog();
          opts?.onApplied?.(result);
        }
      }
    });
  });
  applyRoot.classList.add("is-open");
}

export function closeApplyTemplateToViewsDialog(): void {
  if (applyRoot) applyRoot.classList.remove("is-open");
}

export function setupVgDialog(): void {
  ensureRoot();
  // Keyboard: Ctrl+Shift+V (stands down while a CAD drawing tab is active —
  // the CAD editor owns the combo for PASTECLIP / Super Copy)
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === "V" || e.key === "v")) {
      if (isCadHotkeyOwnerActive()) return;
      e.preventDefault();
      openVgDialog();
    }
  });
  (window as Any).__OBS_CTX__.features.openVgDialog = openVgDialog;
  console.log("[view-templates] VG dialog ready — Ctrl+Shift+V");
}
