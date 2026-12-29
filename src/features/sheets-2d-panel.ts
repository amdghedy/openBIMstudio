/**
 * Sheets 2D panel — renders sheets with live viewport content.
 *
 * Composes:
 *   - the sheets store (list/create/delete sheets, add/remove viewports)
 *   - the views store (list ViewDefs)
 *   - the view generators (plan / section / elevation)
 *   - the SVG renderer + annotation layer
 *
 * Viewports are drag-moveable and clip their content to the viewport rect.
 */

import { ctx } from "../core/context";
import { register as registerService } from "../core/services";
import {
  listSheets, getSheet, createSheet, deleteSheet, updateSheet,
  addViewport, removeViewport, updateViewport, onSheetsChange, getSheetSizeMm,
  ensureDefaultTitleblock, listTitleblocks,
  bootSheetsStore, cloneSheet, cloneTitleblock,
  addSheetAnnotation, updateSheetAnnotation, removeSheetAnnotation,
  updateTitleblock, createTitleblock, duplicateTitleblock, deleteTitleblock,
  assignTitleblock, createPlaceholderSheet, updateSheetChecked,
  updateSheetParameters, validateSheetNumber, ensureTitleblockLibrary,
  listViewportTypes, getViewportType, createViewportType, duplicateViewportType,
  updateViewportType, deleteViewportType, assignViewportType,
  updateViewportChecked, validateDetailNumber, findViewPlacement,
  duplicatePlacementMessage, duplicateViewPlacements,
  listSheetLists, getSheetList,
  createDefaultSheetSet, insertSheet, setSheetPaper, getPrintSettings,
} from "../modules/sheets/sheets";
import { PAPER_SIZES } from "../core/paper-sizes";
import { exportSheetSvg } from "../modules/sheets/sheet-composer";
import { getCurrentCadDoc } from "../modules/cad-viewer/cad-current-doc";
import { cadLayoutPaperLabel, cadLayoutPageMm, collectCadLayoutGeometry } from "../modules/export/cad-layout-plot";
import { setCadSheetSnapshot } from "../modules/sheets/cad-sheet-view";
import { simplifyCadSegments } from "../modules/sheets/cad-sheet-simplify";
import { history } from "./history";
import { placeSheetListOnSheet } from "../modules/sheets/sheet-index";
import {
  buildSheetListRows, sheetListTableSvg,
} from "../modules/sheets/sheet-list";
import { revisionTableSvgForSheet } from "../modules/revisions/titleblock";
import {
  resolveViewportStyle, trueNorthViewportRotation, viewportViewCanRepeat,
} from "../modules/sheets/viewport-types";
import { listViews, getView, updateView, createView } from "../modules/views/store";
import { getActiveViewIdForDialogs } from "../modules/view-templates/active-view";
import { listSavedSchedules } from "../modules/schedules/schedule-store";
import { generateSceneForView } from "../modules/views/generators/index";
import { renderSceneToSvg } from "../modules/views/renderers/svg";
import { buildAnnotationLayer } from "../modules/views/annotation-layer";
import { withAnnotationLayer } from "../modules/views/scene-annotation-merge";
import { emptyScene, type Scene2D } from "../modules/views/scene";
import { computeViewportTransform, parseScale } from "../modules/views/sheet-layout";
import {
  findFreeViewportSpot, viewportSizeForExtent, resizeViewportRect, type ResizeCorner,
  snapViewportRect, snapResizeRect, alignViewportRect, distributeViewportRects,
  type SnapGuide,
} from "../modules/sheets/sheet-placement";
import {
  northArrowSvg, scaleBarLayout, sheetIdentityText,
  scaleBarSvg, stackedRowSlots, titleblockRows, viewTitleText,
} from "../modules/sheets/sheet-furniture";
import {
  MISSING_VIEWPORT_STYLE, SHEET_BAR_INSET_MM, emptyViewportText,
  missingViewportText, sheetCaptionLayout, sheetRenderLayout,
  titleblockFieldPitch,
} from "../modules/sheets/sheet-render-core";
import { downloadSingleSheetPdf, publishSheetsPdf } from "../modules/export/sheet-pdf";
import { openPrintSetupPanel } from "./print-setup-panel";
import { openTransferStandardsPanel } from "./transfer-standards-panel";
import { openSheetCadExportPanel } from "./sheet-cad-export-panel";
import type { ViewDef } from "../modules/views/types";
import type { SheetDef, SheetViewport } from "../modules/projects/types";
import { getElements, getGrids, getLevels, onAuthoringChange } from "./authoring";
import { MODULE_STATE_CHANGED_EVENT } from "../modules/projects/module-state";
import { validateNativeModel, summarizeDiagnostics } from "../modules/native-bim/model-validation";
import { validateDocumentationSet, summarizeDocumentationDiagnostics } from "../modules/native-bim/documentation-validation";
import { uiAlert } from "../core/notify";
import { confirmDialog, promptLine, openFormModal } from "./form-modal";
import { pushSheetChange, pushTitleblockChange } from "../modules/sheets/sheet-undo";
import { exportSheetToPdf } from "../modules/export/sheet-pdf";
import type { SheetAnnotation } from "../modules/sheets/sheets";
import { getNorthState, onNorthChanged } from "../modules/north/north";
import {
  onRevisionStoreChange, listAllRevisions, getSheetRevisions, addRevisionRecord,
  addRevisionCloudDef, listCloudsForSheet, updateCloudDef, removeCloudDef,
  nextRevisionLabel, revisionShortLabel,
  type DeltaCorner,
} from "../modules/revisions/model";
import { sheetCloudDrawList } from "../modules/revisions/cloud-renderer";
import { onAnnotationChange } from "../modules/views/annotation-store";
import { keynoteRowsForLegend } from "../modules/views/generators/legend";
import { keynoteLegendSize } from "../modules/keynotes/legend-scene";
import {
  getProjectInfoContext, onProjectInfoContextChange,
} from "../modules/projects/project-info-context";

const SVG_NS = "http://www.w3.org/2000/svg";
const PANEL_ID = "obs-sheets-2d-panel";

let panel: HTMLDivElement | null = null;
let sheetListEl: HTMLDivElement | null = null;
let canvasHost: HTMLDivElement | null = null;
let viewPicker: HTMLSelectElement | null = null;
let tbSelect: HTMLSelectElement | null = null;
let layoutSelect: HTMLSelectElement | null = null;
let logoInput: HTMLInputElement | null = null;
let fitSelect: HTMLSelectElement | null = null;
let vpTypeSelect: HTMLSelectElement | null = null;
let sheetListSelect: HTMLSelectElement | null = null;
let rotationSelect: HTMLSelectElement | null = null;
let guideGridSelect: HTMLSelectElement | null = null;
let paperSizeSelect: HTMLSelectElement | null = null;
let paperOrientSelect: HTMLSelectElement | null = null;
/** CAD layouts section under the sheet list (from the retired second
 *  Sheets panel — Batch 6 Wave 4). Visible by default, header toggles. */
let cadSectionVisible = true;
/** Buttons that only mean something with a viewport selected. */
let vpButtons: HTMLButtonElement[] = [];
/** Alignment guide lines for the drag in flight (drawn live, never printed). */
let activeGuides: SnapGuide[] = [];
const GUIDE_GRID_KEY = "obs.sheetGuideGridMm";
let guideGridMm = (() => {
  try {
    const v = Number(localStorage.getItem(GUIDE_GRID_KEY));
    return [10, 25, 50].includes(v) ? v : 0;
  } catch { return 0; }
})();
let statusEl: HTMLSpanElement | null = null;
let currentSheetId: string | null = null;
let selectedVpId: string | null = null;
let selectedAnnId: string | null = null;
/** Sheet-bound revision cloud capture (Batch 5 Wave 4): points in
 *  sheet millimetres, y down, while the user clicks the outline. */
let sheetCloudCapture: { sheetId: string; points: Array<[number, number]> } | null = null;
let selectedSheetCloudId: string | null = null;
let visible = false;

const sceneCache = new Map<string, { scene: Scene2D; at: number }>();

interface DragState {
  vpId: string;
  /** "move" drags the viewport; "resize" drags one of its corner handles. */
  mode: "move" | "resize";
  /** Which corner a resize drag grabbed. */
  corner?: ResizeCorner;
  startMouseX: number;
  startMouseY: number;
  startVpX: number;
  startVpY: number;
  startW: number;
  startH: number;
  sheetMmPerPx: number;
  /** Deep sheet snapshot taken at drag start — the undo revert target. */
  beforeSheet: SheetDef;
}

/**
 * Sheet-level note placement: asks for the text, then drops the note at a
 * free spot near the sheet's top-left drawing area (drag refines the place).
 */
async function addSheetNote(): Promise<void> {
  if (!currentSheetId) { uiAlert("No sheet selected."); return; }
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  const text = await promptLine("Add note", "Note text", "");
  if (text == null || !text.trim()) return;
  const before = cloneSheet(sheet);
  const n = (sheet.annotations ?? []).length;
  const x = 12 + (n % 4) * 4;
  const y = 14 + n * 6;
  addSheetAnnotation(sheet.id, { text: text.trim(), x, y });
  const after = getSheet(sheet.id);
  pushSheetChange("Add note", before, after ? cloneSheet(after) : null);
  selectedAnnId = null;
  render();
}

/**
 * Sheet-bound revision cloud (Batch 5 Wave 4): cloud the sheet
 * itself (titleblock change, sheet note) rather than a view. Uses
 * the latest visible revision, creating the first revision only after
 * asking — the same honesty as view cloud placement.
 */
async function beginSheetCloud(): Promise<void> {
  if (!currentSheetId) { uiAlert("No sheet selected."); return; }
  const visibleRevs = listAllRevisions().filter((r) => r.visible !== false);
  if (!visibleRevs.length) {
    const ok = await confirmDialog(
      "Revision cloud", `No revisions defined. Create ${nextRevisionLabel()} now?`,
    );
    if (!ok) return;
    addRevisionRecord({ description: "Initial revision" });
  }
  sheetCloudCapture = { sheetId: currentSheetId, points: [] };
  selectedSheetCloudId = null;
  if (statusEl) {
    statusEl.textContent =
      "Revision cloud on sheet: click 3+ points around the change, "
      + "click the first point or press Enter to close. Esc cancels.";
  }
  render();
}

function finishSheetCloud(): void {
  const cap = sheetCloudCapture;
  sheetCloudCapture = null;
  if (!cap || cap.points.length < 3) {
    if (statusEl) {
      statusEl.textContent = "Revision cloud cancelled: a cloud needs at least 3 points.";
    }
    render();
    return;
  }
  const visibleRevs = listAllRevisions().filter((r) => r.visible !== false);
  const active = visibleRevs[visibleRevs.length - 1];
  if (!active) { render(); return; }
  const cloud = addRevisionCloudDef({
    revisionId: active.id,
    points: cap.points,
    viewId: null,
    sheetId: cap.sheetId,
  });
  selectedSheetCloudId = cloud.id;
  if (statusEl) {
    statusEl.textContent =
      `${active.sequenceLabel} cloud placed on this sheet. `
      + "It prints in SVG/PDF; Cloud Delta moves its tag.";
  }
  render();
}

const TITLEBLOCK_SOURCE_OPTIONS: Array<[string, string]> = [
  ["", "Stored value (legacy binding by field)"],
  ["project.name", "Project Info · Project name"],
  ["project.number", "Project Info · Project number"],
  ["project.client", "Project Info · Client"],
  ["project.phase", "Project Info · Phase"],
  ["project.owner", "Project Info · Owner"],
  ["sheet.number", "Sheet · Number"],
  ["sheet.name", "Sheet · Name"],
  ["sheet.parameter.drawnBy", "Sheet parameter · Drawn by"],
  ["sheet.parameter.checkedBy", "Sheet parameter · Checked by"],
  ["sheet.parameter.approvedBy", "Sheet parameter · Approved by"],
  ["sheet.parameter.date", "Sheet parameter · Date"],
  ["sheet.parameter.discipline", "Sheet parameter · Discipline"],
  ["sheet.parameter.status", "Sheet parameter · Status"],
  ["revision.current", "Revision · Current"],
  ["scale", "Viewport scale (live)"],
];

/** Edit the active sheet's titleblock type: fields, bindings, family, layout. */
async function editTitleblock(): Promise<void> {
  if (!currentSheetId) { uiAlert("No sheet selected."); return; }
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  const tb = listTitleblocks().find((t) => t.id === sheet.titleblockId);
  if (!tb) {
    // No titleblock record: offer the standard one instead of a dead
    // end (the retired second panel's tb-attach offer).
    const ok = await confirmDialog(
      "Title block",
      "This sheet has no title block record, so it prints the built-in "
      + "default fields. Attach the standard title block?",
    );
    if (!ok) return;
    const standard = listTitleblocks()[0] ?? ensureDefaultTitleblock();
    const before = cloneSheet(sheet);
    const result = assignTitleblock(sheet.id, standard.id);
    if (!result.ok) { uiAlert(result.error ?? "Attach refused."); return; }
    const after = getSheet(sheet.id);
    pushSheetChange("Attach title block", before, after ? cloneSheet(after) : null);
    if (statusEl) {
      statusEl.textContent = `Standard title block attached to ${sheet.number} — Edit Titleblock to change its fields.`;
    }
    render();
    return;
  }
  const sharing = listSheets().filter((s) => s.titleblockId === tb.id).length;
  const fields: Array<Record<string, unknown>> = [
    { kind: "text", key: "__tb_name", label: "Titleblock type name", default: tb.name },
    { kind: "text", key: "__tb_family", label: "Family", default: tb.family ?? "Standard" },
    {
      kind: "select", key: "__tb_layout", label: "Layout",
      default: tb.layout ?? "bottom-band",
      options: [
        ["bottom-band", "Bottom band"], ["right-strip", "Right strip"], ["compact", "Compact"],
        ["studio-strip", "Studio strip (vertical name)"],
      ],
    },
  ];
  for (const f of tb.fields) {
    // Label, fallback value and binding per field — the label editing
    // the retired second panel offered, kept in the canonical dialog.
    // Derived rows say so instead of looking editable-but-ignored.
    const labelKey = (f.label || "").trim().toLowerCase();
    const derivedHint = f.source === "scale" || labelKey === "scale"
      ? "Scale value printed from the placed viewports; the stored value is only the fallback when no viewport is placed."
      : labelKey === "date" || f.source === "sheet.parameter.date"
        ? "Leave blank to print today's date (or the sheet Date parameter)."
        : labelKey === "sheet no." || labelKey === "sheet no" || labelKey === "sheet name"
          ? "Printed as the sheet number/name line unless bound below."
          : "Fallback value when the binding below is empty.";
    fields.push({
      kind: "text", key: `__label_${f.key}`, label: `${f.label} — field label`,
      default: f.label,
    });
    fields.push({
      kind: "text", key: f.key, label: f.label, default: f.value,
      hint: derivedHint,
    });
    fields.push({
      kind: "select", key: `__source_${f.key}`, label: `${f.label} — bound to`,
      default: f.source ?? "", options: TITLEBLOCK_SOURCE_OPTIONS,
    });
  }
  const values = await openFormModal({
    title: "Edit Titleblock",
    subtitle:
      sheet.number + " - " + sheet.name +
      ` · "${tb.name}" applies to all sheets using it (${sharing} sheet${sharing === 1 ? "" : "s"})` +
      " · bound fields print Project Info / sheet parameters",
    fields: fields as never,
    submitLabel: "Apply",
  });
  if (!values) return;
  const beforeTb = cloneTitleblock(tb);
  const afterTb = cloneTitleblock(tb);
  if (typeof values.__tb_name === "string" && values.__tb_name.trim()) {
    afterTb.name = values.__tb_name.trim();
  }
  if (typeof values.__tb_family === "string") afterTb.family = values.__tb_family.trim() || undefined;
  if (values.__tb_layout === "bottom-band" || values.__tb_layout === "right-strip"
      || values.__tb_layout === "compact" || values.__tb_layout === "studio-strip") {
    afterTb.layout = values.__tb_layout;
  }
  for (const f of afterTb.fields) {
    const label = values[`__label_${f.key}`];
    if (typeof label === "string" && label.trim()) f.label = label.trim();
    if (typeof values[f.key] === "string") f.value = values[f.key];
    const source = values[`__source_${f.key}`];
    f.source = typeof source === "string" && source ? source : undefined;
  }
  updateTitleblock(tb.id, {
    name: afterTb.name, family: afterTb.family, layout: afterTb.layout, fields: afterTb.fields,
  });
  pushTitleblockChange("Edit titleblock", beforeTb, afterTb);
  render();
}

/** Sheet properties: number/name/placeholder + per-sheet parameters. */
async function editSheetProperties(): Promise<void> {
  if (!currentSheetId) { uiAlert("No sheet selected."); return; }
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  const params = sheet.parameters ?? {};
  const known = ["discipline", "drawnBy", "checkedBy", "approvedBy", "date", "status"];
  const customKeys = Object.keys(params).filter((k) => !known.includes(k));
  const fields: Array<Record<string, unknown>> = [
    {
      kind: "text", key: "number", label: "Sheet number", default: sheet.number,
      validate: (v: unknown) => {
        const r = validateSheetNumber(String(v ?? ""), sheet.id);
        return r.ok ? null : (r.error ?? "Invalid sheet number.");
      },
    },
    { kind: "text", key: "name", label: "Sheet name", default: sheet.name },
    {
      kind: "checkbox", key: "placeholder",
      label: "Placeholder sheet (reserves the number; uncheck to convert to a real sheet)",
      default: !!sheet.placeholder,
    },
    { kind: "text", key: "discipline", label: "Discipline", default: params.discipline ?? "" },
    { kind: "text", key: "drawnBy", label: "Drawn by", default: params.drawnBy ?? "" },
    { kind: "text", key: "checkedBy", label: "Checked by", default: params.checkedBy ?? "" },
    { kind: "text", key: "approvedBy", label: "Approved by", default: params.approvedBy ?? "" },
    { kind: "text", key: "date", label: "Date (YYYY-MM-DD)", default: params.date ?? "" },
    { kind: "text", key: "status", label: "Status", default: params.status ?? "" },
  ];
  for (const k of customKeys) {
    fields.push({ kind: "text", key: `custom_${k}`, label: `Parameter · ${k}`, default: params[k] });
  }
  fields.push(
    { kind: "text", key: "__custom_key", label: "New custom parameter name", default: "" },
    { kind: "text", key: "__custom_value", label: "New custom parameter value", default: "" },
  );
  const values = await openFormModal({
    title: "Sheet Properties",
    subtitle: `${sheet.number} - ${sheet.name}${sheet.placeholder ? " (Placeholder)" : ""}`,
    fields: fields as never,
    submitLabel: "Apply",
  });
  if (!values) return;
  const before = cloneSheet(sheet);
  const checked = updateSheetChecked(sheet.id, {
    number: String(values.number ?? sheet.number),
    name: String(values.name ?? sheet.name).trim() || sheet.name,
    placeholder: values.placeholder ? true : undefined,
  });
  if (!checked.ok) { uiAlert(checked.error ?? "Sheet update refused."); return; }
  const nextParams: Record<string, string> = {};
  for (const k of known) nextParams[k] = String(values[k] ?? "");
  for (const k of customKeys) nextParams[k] = String(values[`custom_${k}`] ?? "");
  const customKey = String(values.__custom_key ?? "").trim();
  if (customKey) nextParams[customKey] = String(values.__custom_value ?? "");
  updateSheetParameters(sheet.id, nextParams);
  const after = getSheet(sheet.id);
  pushSheetChange("Sheet properties", before, after ? cloneSheet(after) : null);
  render();
}

/** New titleblock type cloned from the active sheet's type, assigned to it. */
async function newTitleblockType(duplicate: boolean): Promise<void> {
  if (!currentSheetId) { uiAlert("No sheet selected."); return; }
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  const current = listTitleblocks().find((t) => t.id === sheet.titleblockId);
  const name = await promptLine(
    duplicate ? "Duplicate titleblock" : "New titleblock",
    "Titleblock type name",
    current ? `${current.name} (copy)` : "New Titleblock",
  );
  if (name == null || !name.trim()) return;
  const tb = duplicate && current
    ? duplicateTitleblock(current.id, name.trim())
    : createTitleblock({ name: name.trim(), cloneFromId: current?.id });
  if (!tb) { uiAlert("Could not create the titleblock."); return; }
  const before = cloneSheet(sheet);
  assignTitleblock(sheet.id, tb.id);
  const after = getSheet(sheet.id);
  pushSheetChange("Assign titleblock", before, after ? cloneSheet(after) : null);
  if (statusEl) statusEl.textContent = `Titleblock "${tb.name}" created and assigned to ${sheet.number}.`;
  render();
}

async function deleteTitleblockType(): Promise<void> {
  if (!currentSheetId) { uiAlert("No sheet selected."); return; }
  const sheet = getSheet(currentSheetId);
  const tb = sheet ? listTitleblocks().find((t) => t.id === sheet.titleblockId) : undefined;
  if (!tb) { uiAlert("This sheet has no titleblock."); return; }
  const ok = await confirmDialog("Delete titleblock", `Delete titleblock type "${tb.name}"?`);
  if (!ok) return;
  const result = deleteTitleblock(tb.id);
  if (!result.ok) uiAlert(result.error ?? "Delete refused.");
  render();
}

// ── Viewport types / properties / activation (Batch 6 Wave 2) ─────────────

function selectedViewport(): { sheet: SheetDef; vp: SheetViewport } | null {
  if (!currentSheetId || !selectedVpId) return null;
  const sheet = getSheet(currentSheetId);
  const vp = sheet?.viewports.find((v) => v.id === selectedVpId);
  return sheet && vp ? { sheet, vp } : null;
}

/**
 * Activate a viewport's view (double-click or Activate View): opens the
 * exact view in the Views panel, which renders it selected. The plan
 * workspace has no open-this-view API, so plan/RCP viewports activate
 * there too rather than opening whatever level the workspace last showed.
 */
function activateViewport(vp: SheetViewport): void {
  const viewDef = getView(vp.viewId);
  if (!viewDef) { uiAlert(`View missing: ${vp.viewId}`); return; }
  const viewsPanel = (ctx.features as any).viewsPanel;
  if (typeof viewsPanel?.openView === "function") {
    viewsPanel.openView(viewDef.id);
  } else {
    void import("./views-panel").then((m) => m.openViewInPanel(viewDef.id));
  }
  if (statusEl) {
    statusEl.textContent =
      `Activated "${viewDef.name}" (${viewDef.kind}) in the Views panel.`;
  }
}

const TITLE_STYLE_OPTIONS: Array<[string, string]> = [
  ["standard", "Standard (detail/drafting numbered, name · scale)"],
  ["none", "None (no caption)"],
  ["name", "Name only"],
  ["number-name", "Number · Name"],
  ["name-scale", "Name · Scale"],
];
const BORDER_STYLE_OPTIONS: Array<[string, string]> = [
  ["solid", "Solid"], ["none", "None"], ["dashed", "Dashed"],
];

/** Edit the selected viewport's type (applies to every viewport on it). */
async function editViewportType(): Promise<void> {
  const sel = selectedViewport();
  if (!sel) { uiAlert("Click a viewport first."); return; }
  const type = getViewportType(sel.vp.viewportTypeId);
  if (!type) { uiAlert("This viewport has no viewport type."); return; }
  const users = listSheets()
    .reduce((n, s) => n + s.viewports.filter((v) => v.viewportTypeId === type.id).length, 0);
  const values = await openFormModal({
    title: "Edit Viewport Type",
    subtitle: `"${type.name}" applies to ${users} viewport(s); per-viewport overrides are kept`,
    fields: [
      { kind: "text", key: "name", label: "Type name", default: type.name },
      {
        kind: "select", key: "titleStyle", label: "Title style",
        default: type.titleStyle, options: TITLE_STYLE_OPTIONS,
      },
      { kind: "checkbox", key: "showScaleBar", label: "Show graphic scale bar", default: type.showScaleBar },
      {
        kind: "select", key: "borderStyle", label: "Border",
        default: type.borderStyle, options: BORDER_STYLE_OPTIONS,
      },
      {
        kind: "select", key: "fitMode", label: "Fit when assigned",
        default: type.fitMode ?? "",
        options: [["", "Leave viewport fit unchanged"], ["content", "Fit content"], ["scale", "Hold paper scale"]],
      },
    ] as never,
    submitLabel: "Apply",
  });
  if (!values) return;
  const result = updateViewportType(type.id, {
    name: String(values.name ?? type.name),
    titleStyle: values.titleStyle as never,
    showScaleBar: !!values.showScaleBar,
    borderStyle: values.borderStyle as never,
    fitMode: values.fitMode === "content" || values.fitMode === "scale"
      ? values.fitMode : undefined,
  });
  if (!result.ok) uiAlert(result.error ?? "Type update refused.");
  render();
}

async function newViewportType(duplicate: boolean): Promise<void> {
  const sel = selectedViewport();
  if (!sel) { uiAlert("Click a viewport first."); return; }
  const current = getViewportType(sel.vp.viewportTypeId);
  const name = await promptLine(
    duplicate ? "Duplicate viewport type" : "New viewport type",
    "Viewport type name",
    current ? `${current.name} (copy)` : "New Viewport Type",
  );
  if (name == null || !name.trim()) return;
  const type = duplicate && current
    ? duplicateViewportType(current.id, name.trim())
    : createViewportType({ name: name.trim(), cloneFromId: current?.id });
  if (!type) { uiAlert("Could not create the viewport type."); return; }
  const before = cloneSheet(sel.sheet);
  const result = assignViewportType(sel.sheet.id, sel.vp.id, type.id);
  if (!result.ok) { uiAlert(result.error ?? "Assign refused."); render(); return; }
  const after = getSheet(sel.sheet.id);
  pushSheetChange("Assign viewport type", before, after ? cloneSheet(after) : null);
  if (statusEl) statusEl.textContent = `Viewport type "${type.name}" created and assigned.`;
  render();
}

async function deleteViewportTypeUi(): Promise<void> {
  const sel = selectedViewport();
  const type = sel ? getViewportType(sel.vp.viewportTypeId) : undefined;
  if (!type) { uiAlert("Click a viewport first."); return; }
  const ok = await confirmDialog("Delete viewport type", `Delete viewport type "${type.name}"?`);
  if (!ok) return;
  const result = deleteViewportType(type.id);
  if (!result.ok) uiAlert(result.error ?? "Delete refused.");
  render();
}

const COMMON_SCALES = [1, 2, 5, 10, 20, 25, 50, 75, 100, 125, 150, 200, 250, 500, 1000];

/**
 * Viewport properties: title, detail number (unique on the sheet),
 * caption/bar/border overrides, rotation and scale. Scale honesty: the
 * drawing holds the VIEW's paper scale in "paper scale" fit, so editing
 * scale there updates the view; in content fit the scale is the declared
 * label and the caption keeps stating the fitted scale it drew.
 */
async function editViewportProperties(): Promise<void> {
  const sel = selectedViewport();
  if (!sel) { uiAlert("Click a viewport first."); return; }
  const { sheet, vp } = sel;
  const viewDef = getView(vp.viewId);
  const type = getViewportType(vp.viewportTypeId);
  const declared = parseScale(vp.scale, viewDef?.scale ?? 100);
  const scaleOptions: Array<[string, string]> = COMMON_SCALES
    .map((n) => [String(n), `1:${n}`] as [string, string]);
  if (!COMMON_SCALES.includes(declared)) {
    scaleOptions.push([String(declared), `1:${declared} (current)`]);
  }
  const values = await openFormModal({
    title: "Viewport Properties",
    subtitle: `${sheet.number} ${sheet.name} · type "${type?.name ?? "Standard"}"`
      + (viewDef ? ` · view "${viewDef.name}"` : ""),
    fields: [
      { kind: "text", key: "title", label: "Title on sheet", default: vp.title ?? viewDef?.name ?? "" },
      {
        kind: "number", key: "detailNumber", label: "Detail number (unique on this sheet)",
        default: vp.detailNumber ?? 1, min: 1, step: 1,
        validate: (v: unknown) => {
          const r = validateDetailNumber(sheet.id, Number(v), vp.id);
          return r.ok ? null : (r.error ?? "Invalid detail number.");
        },
      },
      {
        kind: "select", key: "titleStyle", label: "Title style override",
        default: vp.titleStyle ?? "",
        options: [["", `From type (${type?.titleStyle ?? "standard"})`], ...TITLE_STYLE_OPTIONS],
      },
      {
        kind: "select", key: "showScaleBar", label: "Scale bar override",
        default: vp.showScaleBar === undefined ? "" : vp.showScaleBar ? "show" : "hide",
        options: [
          ["", `From type (${type?.showScaleBar === false ? "hidden" : "shown"})`],
          ["show", "Show"], ["hide", "Hide"],
        ],
      },
      {
        kind: "select", key: "borderStyle", label: "Border override",
        default: vp.borderStyle ?? "",
        options: [["", `From type (${type?.borderStyle ?? "solid"})`], ...BORDER_STYLE_OPTIONS],
      },
      {
        kind: "number", key: "rotation", label: "Rotation (degrees clockwise on sheet)",
        default: vp.rotation ?? 0, step: 1,
        hint: "Caption and scale bar stay horizontal. Use the rotation menu's Align True North for a plan.",
      },
      {
        kind: "select", key: "scale", label: "Scale",
        default: String(declared), options: scaleOptions,
        hint: vp.fitMode === "scale"
          ? "Paper-scale fit: this updates the view's paper scale."
          : "Content fit: declared scale only — the caption states the fitted scale actually drawn.",
      },
      {
        kind: "number", key: "customScale", label: "Custom scale denominator (overrides Scale)",
        default: "", min: 1, step: 1,
      },
    ] as never,
    submitLabel: "Apply",
  });
  if (!values) return;
  const custom = Number(values.customScale);
  const denom = Number.isFinite(custom) && custom > 0 ? custom : Number(values.scale);
  const patch: Partial<SheetViewport> = {
    title: String(values.title ?? "").trim() || undefined,
    detailNumber: Number(values.detailNumber),
    titleStyle: (values.titleStyle || undefined) as SheetViewport["titleStyle"],
    showScaleBar: values.showScaleBar === "show" ? true
      : values.showScaleBar === "hide" ? false : undefined,
    borderStyle: (values.borderStyle || undefined) as SheetViewport["borderStyle"],
    rotation: Number(values.rotation) || 0,
  };
  if (Number.isFinite(denom) && denom > 0) patch.scale = `1:${denom}`;
  const before = cloneSheet(sheet);
  const result = updateViewportChecked(sheet.id, vp.id, patch);
  if (!result.ok) { uiAlert(result.error ?? "Viewport update refused."); render(); return; }
  if (vp.fitMode === "scale" && viewDef && Number.isFinite(denom) && denom > 0
      && viewDef.scale !== denom) {
    updateView(viewDef.id, { scale: denom });
    if (statusEl) {
      statusEl.textContent = `View "${viewDef.name}" paper scale set to 1:${denom}.`;
    }
  }
  const after = getSheet(sheet.id);
  pushSheetChange("Viewport properties", before, after ? cloneSheet(after) : null);
  render();
}

/** Rotation menu: quarter turns, or align a plan/RCP to true north. */
function setSelectedRotation(value: string): void {
  const sel = selectedViewport();
  if (!sel) return;
  const { sheet, vp } = sel;
  let rotation: number;
  if (value === "true-north") {
    const viewDef = getView(vp.viewId);
    if (!viewDef || (viewDef.kind !== "plan" && viewDef.kind !== "rcp")) {
      uiAlert("Align True North applies to plan / ceiling-plan viewports.");
      render();
      return;
    }
    rotation = trueNorthViewportRotation(getNorthState().trueNorthAngle);
  } else {
    rotation = Number(value);
    if (!Number.isFinite(rotation)) return;
  }
  const before = cloneSheet(sheet);
  const result = updateViewportChecked(sheet.id, vp.id, { rotation });
  if (!result.ok) { uiAlert(result.error ?? "Rotation refused."); render(); return; }
  const after = getSheet(sheet.id);
  pushSheetChange("Rotate viewport", before, after ? cloneSheet(after) : null);
  if (statusEl) {
    statusEl.textContent = value === "true-north"
      ? `Viewport rotated ${rotation}° — true north is up on the sheet `
        + "(the sheet north arrow still shows project orientation)."
      : `Viewport rotated ${rotation}° clockwise; caption stays horizontal.`;
  }
  render();
}

function alignSelected(mode: "left" | "top"): void {
  const sel = selectedViewport();
  if (!sel) { uiAlert("Click a viewport first."); return; }
  const { sheet, vp } = sel;
  const others = sheet.viewports
    .filter((v) => v.id !== vp.id)
    .map((v) => ({ x: v.x, y: v.y, w: v.width, h: v.height }));
  const next = alignViewportRect(
    { x: vp.x, y: vp.y, w: vp.width, h: vp.height }, others, mode, 20,
  );
  const before = cloneSheet(sheet);
  updateViewport(sheet.id, vp.id, { x: next.x, y: next.y });
  const after = getSheet(sheet.id);
  pushSheetChange(mode === "left" ? "Align viewport left" : "Align viewport top",
    before, after ? cloneSheet(after) : null);
  if (statusEl) {
    statusEl.textContent = others.length
      ? `Aligned ${mode} with the nearest viewport.`
      : `Aligned ${mode} with the sheet margin.`;
  }
  render();
}

function distributeViewports(axis: "horizontal" | "vertical"): void {
  if (!currentSheetId) return;
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  if (sheet.viewports.length < 3) {
    uiAlert("Distribute needs at least three viewports on the sheet.");
    return;
  }
  const rects = sheet.viewports.map((v) => ({ x: v.x, y: v.y, w: v.width, h: v.height }));
  const next = distributeViewportRects(rects, axis);
  const before = cloneSheet(sheet);
  sheet.viewports.forEach((v, i) => {
    updateViewport(sheet.id, v.id, { x: next[i].x, y: next[i].y });
  });
  const after = getSheet(sheet.id);
  pushSheetChange(axis === "horizontal" ? "Distribute viewports horizontally"
    : "Distribute viewports vertically", before, after ? cloneSheet(after) : null);
  if (statusEl) statusEl.textContent = `Distributed ${sheet.viewports.length} viewports ${axis}ly with equal gaps.`;
  render();
}

/** Logo upload for the active sheet's titleblock type (PNG/JPEG, ≤ 2 MB). */
function uploadTitleblockLogo(file: File): void {
  if (!currentSheetId) { uiAlert("No sheet selected."); return; }
  const sheet = getSheet(currentSheetId);
  const tb = sheet ? listTitleblocks().find((t) => t.id === sheet.titleblockId) : undefined;
  if (!tb) { uiAlert("This sheet has no titleblock."); return; }
  if (file.type !== "image/png" && file.type !== "image/jpeg") {
    uiAlert("Logo must be a PNG or JPEG image (SVG/WebP cannot embed in the PDF).");
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    uiAlert("Logo is larger than 2 MB — use a smaller image so the project file stays lean.");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const beforeTb = cloneTitleblock(tb);
    const afterTb = cloneTitleblock(tb);
    afterTb.logoDataUrl = String(reader.result ?? "");
    afterTb.logoName = file.name;
    updateTitleblock(tb.id, { logoDataUrl: afterTb.logoDataUrl, logoName: afterTb.logoName });
    pushTitleblockChange("Titleblock logo", beforeTb, afterTb);
    render();
  };
  reader.readAsDataURL(file);
}

function removeTitleblockLogo(): void {
  if (!currentSheetId) { uiAlert("No sheet selected."); return; }
  const sheet = getSheet(currentSheetId);
  const tb = sheet ? listTitleblocks().find((t) => t.id === sheet.titleblockId) : undefined;
  if (!tb?.logoDataUrl && !tb?.logoName) { uiAlert("This titleblock has no logo."); return; }
  const beforeTb = cloneTitleblock(tb);
  const afterTb = cloneTitleblock(tb);
  afterTb.logoDataUrl = undefined;
  afterTb.logoName = undefined;
  updateTitleblock(tb.id, { logoDataUrl: undefined, logoName: undefined });
  pushTitleblockChange("Remove titleblock logo", beforeTb, afterTb);
  render();
}

let drag: DragState | null = null;

let qaPanel: HTMLDivElement | null = null;
let pendingRender = false;
function scheduleRender(): void {
  if (pendingRender) return;
  pendingRender = true;
  requestAnimationFrame(() => {
    pendingRender = false;
    render();
  });
}

/**
 * Place/update the selected saved Sheet List table on the current
 * sheet (header button and the sheets.sheet-list palette command).
 */
export function placeSheetListFromHeader(): void {
  if (!currentSheetId) { uiAlert("No sheet selected."); return; }
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  const before = cloneSheet(sheet);
  const result = placeSheetListOnSheet(
    sheet.id, sheetListSelect?.value || undefined,
  );
  if (!result) {
    uiAlert("That sheet list no longer exists — pick another.");
    render();
    return;
  }
  const after = getSheet(sheet.id);
  pushSheetChange(
    result.updated ? "Update sheet list" : "Place sheet list",
    before, after ? cloneSheet(after) : null,
  );
  if (statusEl) {
    statusEl.textContent =
      `${result.listName} ${result.updated ? "updated" : "placed"} on `
      + `${result.sheetNumber} — ${result.count} sheet(s), live in SVG/PDF. `
      + "Drag the table to move it; edit fields in the Drawing Register.";
  }
  render();
}

/** Open the canonical panel with the CAD layouts section showing. */
export function openCadLayoutsSection(): void {
  cadSectionVisible = true;
  openSheets2dPanel();
}

/** Open the canonical panel and focus the titleblock-type picker. */
export function focusTitleblockTypes(): void {
  openSheets2dPanel();
  tbSelect?.focus();
}

export function setupSheets2dPanel(): void {
  bootSheetsStore(); // hydrate sheets + titleblock library (idempotent)
  ensureTitleblockLibrary();

  // The command palette ("Sheets" panel command) and drafting-bridge resolve
  // the panel under the service key "sheetsPanel" — a key nothing registered,
  // so "Toggle Sheets" only toasted "Sheets panel is not loaded" (same break
  // class the schedules panel had). Register the facade under the key the
  // rest of the app looks up, and alias the feature handle.
  try {
    registerService("sheetsPanel", {
      toggle: () => toggleSheets2dPanel(),
      isVisible: () => visible,
    });
  } catch { /* re-registration during HMR overwrites — safe to ignore */ }

  panel = document.createElement("div");
  panel.id = PANEL_ID;
  panel.style.cssText = [
    "position:fixed",
    "left:400px",
    "top:90px",
    "right:14px",
    "bottom:40px",
    // Above the plan workspace overlay (z=200) — at the old z=36 the panel
    // opened INVISIBLE behind the Floor Plan, so sheets could only be seen
    // from the CAD/3D workspaces. Same tier as the Schedules overlay (340).
    "z-index:340",
    "display:none",
    "flex-direction:column",
    "background:#1a1d27",
    "color:#e8eaf0",
    "border:1px solid #2a2e3a",
    "border-radius:10px",
    "box-shadow:0 12px 36px rgba(0,0,0,.55)",
    "font:12px system-ui,sans-serif",
    "overflow:hidden",
  ].join(";");
  panel.addEventListener("mousedown", (e) => e.stopPropagation());

  const header = document.createElement("div");
  header.style.cssText =
    "display:flex;align-items:center;gap:6px;padding:8px 10px;" +
    "border-bottom:1px solid #2a2e3a;background:#12141b;flex-shrink:0;flex-wrap:wrap";

  const title = document.createElement("div");
  title.textContent = "Sheets";
  title.style.cssText = "font-weight:700;margin-inline-end:8px";

  viewPicker = document.createElement("select");
  viewPicker.style.cssText =
    "padding:4px 8px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;" +
    "color:#e8eaf0;font:11px system-ui;max-width:220px";

  // How the selected viewport is scaled. "content" (the default) fits the
  // drawing to the viewport box; "scale" holds the view's paper scale, which
  // is what a printed sheet at a declared scale needs. Only meaningful with a
  // viewport selected, so it is disabled until then.
  fitSelect = document.createElement("select");
  fitSelect.title = "How the selected viewport is scaled: fit its content to the box, or hold the view's paper scale";
  fitSelect.innerHTML = '<option value="content">Fit: content</option><option value="scale">Fit: paper scale</option>';
  fitSelect.style.cssText =
    "padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;" +
    "color:#e8eaf0;font:11px system-ui";
  fitSelect.disabled = true;
  fitSelect.onchange = () => {
    if (!currentSheetId || !selectedVpId || !fitSelect) return;
    const sheet = getSheet(currentSheetId);
    const vp = sheet?.viewports.find((v) => v.id === selectedVpId);
    if (!sheet || !vp) return;
    const next = fitSelect.value === "scale" ? "scale" : "content";
    if ((vp.fitMode === "scale" ? "scale" : "content") === next) return;
    const before = cloneSheet(sheet);
    updateViewport(currentSheetId, selectedVpId, { fitMode: next });
    const after = getSheet(currentSheetId);
    pushSheetChange("Viewport fit", before, after ? cloneSheet(after) : null);
    render();
  };

  const addVpBtn = mkBtn("+ Viewport", () => addSelectedViewport());
  addVpBtn.dataset.act = "add-vp";
  const newSheetBtn = mkBtn("+ Sheet", () => {
    const s = createSheet();
    pushSheetChange("Create sheet", null, s);
    currentSheetId = s.id;
    selectedVpId = null;
    render();
  });
  const newPlaceholderBtn = mkBtn("+ Placeholder", () => {
    const s = createPlaceholderSheet({ name: "Placeholder" });
    pushSheetChange("Create placeholder sheet", null, s);
    currentSheetId = s.id;
    selectedVpId = null;
    render();
  });
  const sheetPropsBtn = mkBtn("Sheet Properties", () => { void editSheetProperties(); });
  newSheetBtn.dataset.act = "new";

  // Paper size/orientation for the active sheet, Default Set and the
  // CAD layouts section — the production controls the retired second
  // Sheets panel owned (Batch 6 Wave 4: one canonical panel).
  paperSizeSelect = document.createElement("select");
  paperSizeSelect.title = "Paper size for the active sheet";
  paperSizeSelect.setAttribute("aria-label", "Sheet paper size");
  paperSizeSelect.style.cssText =
    "padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;" +
    "color:#e8eaf0;font:11px system-ui;max-width:190px";
  for (const fam of ["iso", "ansi", "arch"] as const) {
    const group = document.createElement("optgroup");
    group.label = fam === "iso" ? "ISO (A series)" : fam === "ansi" ? "US — ANSI" : "US — Architectural";
    for (const paper of PAPER_SIZES.filter((pp) => pp.family === fam)) {
      const opt = document.createElement("option");
      opt.value = paper.id;
      opt.textContent = paper.label;
      group.appendChild(opt);
    }
    paperSizeSelect.appendChild(group);
  }
  paperOrientSelect = document.createElement("select");
  paperOrientSelect.title = "Paper orientation for the active sheet";
  paperOrientSelect.setAttribute("aria-label", "Sheet orientation");
  paperOrientSelect.style.cssText = paperSizeSelect.style.cssText;
  paperOrientSelect.innerHTML =
    '<option value="landscape">Landscape</option><option value="portrait">Portrait</option>';
  const paperChanged = () => {
    if (!currentSheetId || !paperSizeSelect || !paperOrientSelect) return;
    const sheet = getSheet(currentSheetId);
    if (!sheet) return;
    if (sheet.size === paperSizeSelect.value
        && sheet.orientation === paperOrientSelect.value) return;
    const before = cloneSheet(sheet);
    setSheetPaper(
      sheet.id,
      paperSizeSelect.value as SheetDef["size"],
      paperOrientSelect.value as SheetDef["orientation"],
    );
    const after = getSheet(sheet.id);
    if (after) pushSheetChange("Change sheet paper", before, cloneSheet(after));
    render();
  };
  paperSizeSelect.onchange = paperChanged;
  paperOrientSelect.onchange = paperChanged;

  const defaultSetBtn = mkBtn("Default Set", () => {
    const beforeIds = new Set(listSheets().map((sh) => sh.id));
    createDefaultSheetSet();
    const created = listSheets().filter((sh) => !beforeIds.has(sh.id));
    if (!created.length) {
      uiAlert("Default set not created: it only seeds an empty sheet list, and this project already has sheets.");
      return;
    }
    // One undo step for the whole default set.
    const snapshots = created.map((sh) => cloneSheet(sh));
    history.push({
      label: "Create default sheet set",
      apply: () => { for (const sh of snapshots) insertSheet(cloneSheet(sh)); },
      revert: () => { for (const sh of snapshots) deleteSheet(sh.id); },
    });
    currentSheetId = created[0].id;
    selectedVpId = null;
    if (statusEl) statusEl.textContent = `Default set created: ${created.length} sheets.`;
    render();
  });
  const cadLayoutsBtn = mkBtn("CAD Layouts", () => {
    cadSectionVisible = !cadSectionVisible;
    render();
  });
  cadLayoutsBtn.title = "Show/hide the current CAD drawing's layouts under the sheet list";
  const delSheetBtn = mkBtn("Delete Sheet", () => {
    if (!currentSheetId) return;
    const sheetId = currentSheetId;
    const s = getSheet(sheetId);
    if (!s) return;
    void confirmDialog("Delete sheet", "Delete sheet \"" + s.number + " - " + s.name + "\"?").then((ok) => {
      if (!ok) return;
      const before = cloneSheet(s);
      deleteSheet(sheetId);
      pushSheetChange("Delete sheet", before, null);
      if (currentSheetId === sheetId) currentSheetId = null;
      selectedVpId = null;
      render();
    });
  });
  const delVpBtn = mkBtn("Delete Viewport", () => {
    if (!currentSheetId || !selectedVpId) return;
    const before = getSheet(currentSheetId);
    if (!before) return;
    const snapshotBefore = cloneSheet(before);
    removeViewport(currentSheetId, selectedVpId);
    const after = getSheet(currentSheetId);
    pushSheetChange("Delete viewport", snapshotBefore, after ? cloneSheet(after) : null);
    selectedVpId = null;
    render();
  });
  const qaBtn = mkBtn("Model QA", () => toggleModelQa());

  const exportBtn = mkBtn("Export SVG", () => { void exportSheet(); });
  exportBtn.dataset.act = "export";

  /**
   * A sheet with no viewport and no note exports a blank page, and a blank page
   * that looks deliberate is worse than a refusal that says what is missing.
   */
  const sheetContentState = (
    sheetId: string,
  ): { empty: boolean; label: string; placeholder: boolean } => {
    const sh = getSheet(sheetId);
    if (!sh) return { empty: true, label: "that sheet", placeholder: false };
    const content = (sh.viewports?.length ?? 0) + (sh.annotations?.length ?? 0);
    return {
      empty: content === 0,
      label: `${sh.number} ${sh.name}`,
      placeholder: !!sh.placeholder,
    };
  };
  /** Placeholders export only when the user confirms the marked sheet. */
  const confirmPlaceholderExport = async (label: string): Promise<boolean> =>
    confirmDialog(
      "Placeholder sheet",
      `${label} is a placeholder. Export it anyway, marked PLACEHOLDER?`,
    );

  const pdfBtn = mkBtn("Publish PDF", () => {
    if (!currentSheetId) { uiAlert("No sheet selected."); return; }
    const sheetId = currentSheetId;
    const state = sheetContentState(sheetId);
    if (state.empty && !state.placeholder) {
      uiAlert(`${state.label} has nothing on it - add a viewport or a note before exporting, or the PDF is a blank sheet.`);
      return;
    }
    void (async () => {
      if (state.placeholder && !(await confirmPlaceholderExport(state.label))) return;
      await downloadSingleSheetPdf(sheetId);
    })().catch((err) => {
      console.error("[sheets-2d] PDF export failed", err);
      uiAlert("PDF export failed: " + (err && err.message ? err.message : err));
    });
  });

  const pdfAllBtn = mkBtn("Publish All", () => {
    const sheets = listSheets();
    if (!sheets.length) { uiAlert("No sheets to export."); return; }
    const placeholders = sheets.filter((sh) => sh.placeholder);
    const empty = sheets.filter((sh) => !sh.placeholder && sheetContentState(sh.id).empty);
    const filled = sheets.filter((sh) => !sh.placeholder && !sheetContentState(sh.id).empty);
    const names = (list: typeof sheets) => list.map((sh) => `${sh.number} ${sh.name}`).join(", ");
    // One skipped sheet is "nothing on it"; several are "nothing on them". The
    // message named a list, so it has to agree with the list's length.
    const none = (n: number) => (n === 1 ? "nothing on it" : "nothing on them");
    if (!filled.length) {
      uiAlert(`Nothing to export - ${names(empty)} ${empty.length === 1 ? "has" : "have"} ${none(empty.length)}.`);
      return;
    }
    // Publish All honours the saved print setup (output mode, colour,
    // fit/zoom, naming pattern) with the range forced to all sheets —
    // set it in Print Setup. Separate mode delivers one ZIP.
    void publishSheetsPdf(filled, { ...getPrintSettings(), range: "all" })
      .then((result) => {
        const skipped = [
          ...(empty.length ? [`Skipped ${names(empty)}: ${none(empty.length)}.`] : []),
          ...(placeholders.length
            ? [`Skipped placeholder(s) ${names(placeholders)} — convert them to real sheets to issue them.`]
            : []),
        ];
        if (skipped.length || result.mode === "separate") {
          uiAlert(
            `Exported ${filled.length} sheet(s)`
            + (result.mode === "separate"
              ? ` as ${result.files.length} separate PDF(s) in one ZIP.`
              : ".")
            + (skipped.length ? ` ${skipped.join(" ")}` : ""),
          );
        }
      })
      .catch((err) => {
        console.error("[sheets-2d] batch PDF failed", err);
        uiAlert("Batch PDF failed: " + (err && err.message ? err.message : err));
      });
  });

  pdfBtn.dataset.act = "publish-pdf";
  pdfAllBtn.dataset.act = "publish-all";
  pdfBtn.title = "Publish the active sheet as PDF using the saved print setup (placeholders only after confirmation, marked)";
  pdfAllBtn.title = "Publish all real sheets using the saved print setup — combined bookmarked PDF or separate PDFs in a ZIP (placeholders and empty sheets skipped and named)";

  // Print Setup (Batch 8 Wave 1): saved print sets, range, fit/zoom,
  // colour modes, combined/separate output, naming tokens.
  const printSetupBtn = mkBtn("Print Setup", () => {
    openPrintSetupPanel(currentSheetId);
  });
  printSetupBtn.dataset.act = "print-setup";
  printSetupBtn.title = "Print setup: saved print sets, print range, fit/zoom, colour modes, combined or separate PDFs, file-name pattern";

  // Export CAD (Batch 8 Wave 2): BIM sheets as paper-space DXF/DWG
  // layouts with the project layer mapping.
  const exportCadBtn = mkBtn("Export CAD", () => {
    openSheetCadExportPanel(currentSheetId);
  });
  exportCadBtn.dataset.act = "export-cad";
  exportCadBtn.title = "Export sheets to DXF/DWG: titleblock, viewports, annotation and revision table as paper-space layouts, layers from the project CAD layer mapping";

  // Transfer Standards (Batch 8 Wave 4): selective standards transfer,
  // standards-file export and documentation templates — one dialog.
  const standardsBtn = mkBtn("Standards", () => {
    openTransferStandardsPanel("transfer");
  });
  standardsBtn.dataset.act = "transfer-standards";
  standardsBtn.title = "Transfer Project Standards: copy object styles, types, view templates, filters, materials, titleblocks, print sets and more from a standards file or another saved project; export standards; save documentation templates";

  // Print: renders the same PDF the export produces and hands it to the
  // browser's print preview — one code path, no re-implemented plotting.
  const printBtn = mkBtn("Print", () => {
    if (!currentSheetId) { uiAlert("No sheet selected."); return; }
    const sheetId = currentSheetId;
    const state = sheetContentState(sheetId);
    void (async () => {
      if (state.placeholder && !(await confirmPlaceholderExport(state.label))) return null;
      return exportSheetToPdf(sheetId, getPrintSettings());
    })().then((bytes) => {
      if (!bytes) { uiAlert("Nothing to print."); return; }
      const blob = new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }).catch((err) => {
      console.error("[sheets-2d] print failed", err);
      uiAlert("Print failed: " + (err && err.message ? err.message : err));
    });
  });

  // Sheet-level note (SheetDef.annotations): text placed on the sheet itself,
  // outside any viewport. Drag to move, double-click to edit, Del removes.
  const addNoteBtn = mkBtn("+ Note", () => { void addSheetNote(); });
  const delNoteBtn = mkBtn("Delete Note", () => {
    if (!currentSheetId || !selectedAnnId) { uiAlert("Click a note first."); return; }
    const sheet = getSheet(currentSheetId);
    const ann = sheet?.annotations?.find((a) => a.id === selectedAnnId);
    if (!sheet || !ann) { selectedAnnId = null; render(); return; }
    const before = cloneSheet(sheet);
    removeSheetAnnotation(sheet.id, ann.id);
    const after = getSheet(sheet.id);
    pushSheetChange("Delete note", before, after ? cloneSheet(after) : null);
    selectedAnnId = null;
    render();
  });

  // Placed Sheet List table (Batch 6 Wave 3): choose a saved list,
  // place/update its live table on the current sheet. Rows render
  // from the current sheets on every surface, never baked text.
  sheetListSelect = document.createElement("select");
  sheetListSelect.title = "Saved sheet list to place on this sheet";
  sheetListSelect.style.cssText =
    "padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;"
    + "color:#e8eaf0;font:11px system-ui;max-width:190px";
  const sheetListBtn = mkBtn("Sheet List", () => placeSheetListFromHeader());

  // Sheet-bound revision cloud (Batch 5 Wave 4) + its delta tag.
  const cloudBtn = mkBtn("+ Cloud", () => { void beginSheetCloud(); });
  const cloudDeltaBtn = mkBtn("Cloud Delta", () => {
    const cloud = currentSheetId
      ? listCloudsForSheet(currentSheetId)
        .find((c) => c.id === selectedSheetCloudId)
      : null;
    if (!cloud) { uiAlert("Click a sheet revision cloud first."); return; }
    const order: DeltaCorner[] = ["ne", "nw", "sw", "se"];
    const current = cloud.deltaCorner ?? "ne";
    const next = order[(order.indexOf(current) + 1) % order.length];
    updateCloudDef(cloud.id, { deltaCorner: next });
    if (statusEl) {
      statusEl.textContent = `Delta tag moved to the ${next.toUpperCase()} corner.`;
    }
    render();
  });
  const cloudDelBtn = mkBtn("Delete Cloud", () => {
    const cloud = currentSheetId
      ? listCloudsForSheet(currentSheetId)
        .find((c) => c.id === selectedSheetCloudId)
      : null;
    if (!cloud) { uiAlert("Click a sheet revision cloud first."); return; }
    removeCloudDef(cloud.id);
    selectedSheetCloudId = null;
    if (statusEl) statusEl.textContent = "Sheet revision cloud deleted.";
    render();
  });

  // Editable titleblock fields — the same TitleblockDef the exports render.
  const tbBtn = mkBtn("Edit Titleblock", () => { void editTitleblock(); });
  // Titleblock type assignment for the active sheet (Batch 6 Wave 1).
  tbSelect = document.createElement("select");
  tbSelect.title = "Titleblock type for the active sheet";
  tbSelect.style.cssText =
    "padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;" +
    "color:#e8eaf0;font:11px system-ui;max-width:190px";
  tbSelect.onchange = () => {
    if (!currentSheetId || !tbSelect?.value) return;
    const sheet = getSheet(currentSheetId);
    if (!sheet || sheet.titleblockId === tbSelect.value) return;
    const before = cloneSheet(sheet);
    const result = assignTitleblock(sheet.id, tbSelect.value);
    if (!result.ok) { uiAlert(result.error ?? "Assign refused."); render(); return; }
    const after = getSheet(sheet.id);
    pushSheetChange("Assign titleblock", before, after ? cloneSheet(after) : null);
    render();
  };
  layoutSelect = document.createElement("select");
  layoutSelect.title = "Titleblock layout";
  layoutSelect.innerHTML =
    '<option value="bottom-band">TB: Bottom band</option>' +
    '<option value="right-strip">TB: Right strip</option>' +
    '<option value="compact">TB: Compact</option>' +
    '<option value="studio-strip">TB: Studio strip</option>';
  layoutSelect.style.cssText = tbSelect.style.cssText;
  layoutSelect.onchange = () => {
    if (!currentSheetId || !layoutSelect) return;
    const sheet = getSheet(currentSheetId);
    const tb = sheet ? listTitleblocks().find((t) => t.id === sheet.titleblockId) : undefined;
    if (!tb) { uiAlert("This sheet has no titleblock."); return; }
    const layout = layoutSelect.value as "bottom-band" | "right-strip" | "compact" | "studio-strip";
    if ((tb.layout ?? "bottom-band") === layout) return;
    const beforeTb = cloneTitleblock(tb);
    const afterTb = cloneTitleblock(tb);
    afterTb.layout = layout;
    updateTitleblock(tb.id, { layout });
    pushTitleblockChange("Titleblock layout", beforeTb, afterTb);
    render();
  };
  const newTbBtn = mkBtn("New TB", () => { void newTitleblockType(false); });
  const dupTbBtn = mkBtn("Duplicate TB", () => { void newTitleblockType(true); });
  const delTbBtn = mkBtn("Delete TB", () => { void deleteTitleblockType(); });
  logoInput = document.createElement("input");
  logoInput.type = "file";
  logoInput.accept = "image/png,image/jpeg";
  logoInput.style.display = "none";
  logoInput.onchange = () => {
    const file = logoInput?.files?.[0];
    if (file) uploadTitleblockLogo(file);
    if (logoInput) logoInput.value = "";
  };
  const logoBtn = mkBtn("Logo…", () => logoInput?.click());
  const logoRemoveBtn = mkBtn("Remove Logo", () => removeTitleblockLogo());

  // Viewport type + properties + rotation + alignment (Batch 6 Wave 2).
  const selStyle =
    "padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;" +
    "color:#e8eaf0;font:11px system-ui;max-width:190px";
  vpTypeSelect = document.createElement("select");
  vpTypeSelect.title = "Viewport type for the selected viewport";
  vpTypeSelect.style.cssText = selStyle;
  vpTypeSelect.onchange = () => {
    const sel = selectedViewport();
    if (!sel || !vpTypeSelect?.value) return;
    if (sel.vp.viewportTypeId === vpTypeSelect.value) return;
    const before = cloneSheet(sel.sheet);
    const result = assignViewportType(sel.sheet.id, sel.vp.id, vpTypeSelect.value);
    if (!result.ok) { uiAlert(result.error ?? "Assign refused."); render(); return; }
    const after = getSheet(sel.sheet.id);
    pushSheetChange("Assign viewport type", before, after ? cloneSheet(after) : null);
    render();
  };
  const editVpTypeBtn = mkBtn("Edit VP Type", () => { void editViewportType(); });
  const newVpTypeBtn = mkBtn("New VP Type", () => { void newViewportType(false); });
  const dupVpTypeBtn = mkBtn("Duplicate VP Type", () => { void newViewportType(true); });
  const delVpTypeBtn = mkBtn("Delete VP Type", () => { void deleteViewportTypeUi(); });
  const vpPropsBtn = mkBtn("Viewport Properties", () => { void editViewportProperties(); });
  const activateBtn = mkBtn("Activate View", () => {
    const sel = selectedViewport();
    if (!sel) { uiAlert("Click a viewport first."); return; }
    activateViewport(sel.vp);
  });
  rotationSelect = document.createElement("select");
  rotationSelect.title = "Rotate the selected viewport's content on the sheet";
  rotationSelect.style.cssText = selStyle;
  rotationSelect.onchange = () => {
    if (rotationSelect) setSelectedRotation(rotationSelect.value);
  };
  guideGridSelect = document.createElement("select");
  guideGridSelect.title = "Non-printing guide grid (live panel only); drags snap to it";
  guideGridSelect.style.cssText = selStyle;
  guideGridSelect.innerHTML =
    '<option value="0">Guide Grid: Off</option>' +
    '<option value="10">Guide Grid: 10 mm</option>' +
    '<option value="25">Guide Grid: 25 mm</option>' +
    '<option value="50">Guide Grid: 50 mm</option>';
  guideGridSelect.value = String(guideGridMm);
  guideGridSelect.onchange = () => {
    guideGridMm = Number(guideGridSelect?.value) || 0;
    try { localStorage.setItem(GUIDE_GRID_KEY, String(guideGridMm)); } catch { /* session only */ }
    render();
  };
  const alignLeftBtn = mkBtn("Align Left", () => alignSelected("left"));
  const alignTopBtn = mkBtn("Align Top", () => alignSelected("top"));
  const distHBtn = mkBtn("Distribute H", () => distributeViewports("horizontal"));
  const distVBtn = mkBtn("Distribute V", () => distributeViewports("vertical"));
  vpButtons = [
    editVpTypeBtn, newVpTypeBtn, dupVpTypeBtn, delVpTypeBtn, vpPropsBtn,
    activateBtn, alignLeftBtn, alignTopBtn,
  ];

  const closeBtn = mkBtn("Close", () => toggleSheets2dPanel());
  closeBtn.dataset.act = "close";

  header.append(title, viewPicker, fitSelect, addVpBtn, newSheetBtn, newPlaceholderBtn, defaultSetBtn, paperSizeSelect, paperOrientSelect, cadLayoutsBtn, sheetPropsBtn, delSheetBtn, delVpBtn, vpTypeSelect, editVpTypeBtn, newVpTypeBtn, dupVpTypeBtn, delVpTypeBtn, vpPropsBtn, activateBtn, rotationSelect, guideGridSelect, alignLeftBtn, alignTopBtn, distHBtn, distVBtn, addNoteBtn, delNoteBtn, sheetListSelect, sheetListBtn, cloudBtn, cloudDeltaBtn, cloudDelBtn, tbSelect, layoutSelect, tbBtn, newTbBtn, dupTbBtn, delTbBtn, logoBtn, logoRemoveBtn, qaBtn, exportBtn, pdfBtn, pdfAllBtn, printSetupBtn, exportCadBtn, standardsBtn, printBtn, closeBtn);
  if (logoInput) header.appendChild(logoInput);

  const body = document.createElement("div");
  body.style.cssText = "flex:1;display:flex;min-height:0";

  sheetListEl = document.createElement("div");
  sheetListEl.style.cssText =
    "width:220px;flex:none;border-inline-end:1px solid #2a2e3a;overflow-y:auto;background:#0e1017";

  canvasHost = document.createElement("div");
  canvasHost.style.cssText =
    "flex:1;overflow:auto;background:#e9ecf1;position:relative;padding:20px;box-sizing:border-box";

  body.append(sheetListEl, canvasHost);

  const footer = document.createElement("div");
  footer.style.cssText =
    "padding:6px 12px;border-top:1px solid #2a2e3a;background:#12141b;" +
    "display:flex;justify-content:space-between;font:11px system-ui;color:#94a3b8;flex-shrink:0";
  statusEl = document.createElement("span");
  statusEl.style.cssText = "font:11px system-ui;color:#94a3b8";
  footer.append(
    document.createTextNode(
      "Click a viewport to select, drag to move (snaps; Alt = free), double-click to activate its view.",
    ),
    statusEl,
  );

  panel.append(header, body, footer);
  ctx.rightHost.appendChild(panel);

  window.addEventListener("keydown", (ev) => {
    if (!visible || !sheetCloudCapture) return;
    if (ev.key === "Enter") { ev.preventDefault(); finishSheetCloud(); }
    if (ev.key === "Escape") {
      ev.preventDefault();
      sheetCloudCapture = null;
      if (statusEl) statusEl.textContent = "Revision cloud cancelled.";
      render();
    }
  });
  onSheetsChange(() => { if (visible) scheduleRender(); });
  onProjectInfoContextChange(() => { if (visible) scheduleRender(); });
  onNorthChanged(() => { if (visible) scheduleRender(); });
  // Revision clouds live in the annotation layer, which the scene cache
  // would otherwise serve stale for up to 15 s after a cloud is placed.
  onRevisionStoreChange(() => { invalidateSceneCaches(); if (visible) scheduleRender(); });
  // Canonical annotation changes (delete in the Views panel, project
  // load) live in the annotation layer, which both caches would
  // otherwise serve stale — the scene cache for 15 s, the
  // annotation-scale cache forever. Drags/rotations mutate silently
  // and reach here through the Views panel's onCommit invalidation.
  onAnnotationChange(() => { invalidateSceneCaches(); if (visible) scheduleRender(); });
  // A VG save changes what a view draws (annotation categories included)
  // without changing any sheet or view record: the 15 s scene cache and
  // the no-expiry annotation cache would both serve the old graphics.
  window.addEventListener("obs:vg-changed", () => {
    invalidateSceneCaches();
    if (visible) scheduleRender();
  });
  // A placed schedule re-runs its definition at render time, but
  // nothing re-rendered this panel when the model or a schedule
  // definition changed while it sat open under another panel — the
  // sheet showed stale rows until an unrelated sheet edit (Batch 7
  // Wave 4 live proof). Model edits and module-state saves (schedule
  // definitions persist through module state) now repaint it.
  onAuthoringChange(() => {
    invalidateSceneCaches();
    if (visible) scheduleRender();
  });
  window.addEventListener(MODULE_STATE_CHANGED_EVENT, () => {
    if (visible) scheduleRender();
  });

  (ctx.features as any).sheets2dPanel = {
    open: () => openSheets2dPanel(),
    close: () => closeSheets2dPanel(),
    toggle: () => toggleSheets2dPanel(),
    isVisible: () => visible,
    /** The sheet on screen, for commands that place something on it. */
    currentSheetId: () => currentSheetId,
    invalidateCache: () => {
      invalidateSceneCaches();
      // Clearing the cache alone does not repaint anything: the panel only
      // re-renders on sheet changes (onSheetsChange), and a plan-option
      // toggle changes no sheet — it bumps the views (refreshViews). So a
      // toggle invalidated the cache but the sheet on screen stayed stale
      // until the next unrelated re-render. Re-render the visible panel
      // here so the toggle shows on the sheet immediately.
      if (visible) scheduleRender();
    },
  };
  // Alias under the key drafting-bridge (and older callers) look up. The
  // facade has no addToCurrentSheet, so drafting-bridge will report the
  // truthful "does not support drafting attachment yet" instead of lying
  // about a missing panel.
  (ctx.features as any).sheetsPanel = (ctx.features as any).sheets2dPanel;

  // A toggle that landed before setup finished (facade callers) is
  // honoured now that the DOM exists.
  if (visible) { panel.style.display = "flex"; render(); }
}

function getDocumentationDiagnostics() {
  const sheets = listSheets();
  const views = listViews();
  const sheetSizesMm: Record<string, { w: number; h: number }> = {};
  for (const sheet of sheets) sheetSizesMm[sheet.id] = getSheetSizeMm(sheet.size, sheet.orientation);
  return validateDocumentationSet({
    sheets: sheets.map(sheet => ({
      id: sheet.id, number: sheet.number, name: sheet.name, size: sheet.size,
      orientation: sheet.orientation, viewports: sheet.viewports,
    })),
    views: views.map(view => ({ id: view.id, name: view.name, scale: view.scale })),
    sheetSizesMm,
  });
}

function toggleModelQa(): void {
  if (qaPanel) {
    qaPanel.remove();
    qaPanel = null;
    return;
  }
  if (!panel) return;
  qaPanel = document.createElement("div");
  qaPanel.style.cssText = [
    "position:absolute", "inset:42px 0 0 0", "z-index:5",
    "display:flex", "flex-direction:column", "min-height:0",
    "background:#11151f", "color:#e8eaf0", "border-top:1px solid #343b4a",
    "box-shadow:0 8px 30px rgba(0,0,0,.35)", "font:12px system-ui,sans-serif"
  ].join(";");
  const head = document.createElement("div");
  head.style.cssText = "display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-bottom:1px solid #2a2e3a";
  const heading = document.createElement("strong");
  heading.textContent = "Native Model QA";
  const close = mkBtn("Close QA", () => { qaPanel?.remove(); qaPanel = null; });
  head.append(heading, close);
  const content = document.createElement("div");
  content.style.cssText = "overflow:auto;padding:12px 14px;flex:1";
  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:10px";
  const refresh = mkBtn("Run validation", () => renderModelQa(content));
  const exportReport = mkBtn("Export report JSON", () => {
    const snapshot = { elements: getElements(), levels: getLevels(), grids: getGrids() };
    const diagnostics = validateNativeModel(snapshot);
    const documentation = getDocumentationDiagnostics();
    const report = { generatedAt: new Date().toISOString(), elementCount: snapshot.elements.length, levelCount: snapshot.levels.length, gridCount: snapshot.grids.length, modelSummary: summarizeDiagnostics(diagnostics), modelDiagnostics: diagnostics, documentationSummary: summarizeDocumentationDiagnostics(documentation), documentationDiagnostics: documentation };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "openbimstudio-model-qa.json";
    a.click();
    URL.revokeObjectURL(url);
  });
  actions.append(refresh, exportReport);
  content.append(actions);
  qaPanel.append(head, content);
  panel.appendChild(qaPanel);
  renderModelQa(content);
}

function renderModelQa(content: HTMLDivElement): void {
  // Keep action buttons in place while refreshing only the results section.
  const old = content.querySelector("[data-qa-results]");
  old?.remove();
  const snapshot = { elements: getElements(), levels: getLevels(), grids: getGrids() };
  const modelDiagnostics = validateNativeModel(snapshot);
  const documentationDiagnostics = getDocumentationDiagnostics();
  const diagnostics = [...modelDiagnostics.map(d => ({ ...d, scope: "Model" })), ...documentationDiagnostics.map(d => ({ code: d.code, severity: d.severity, message: d.message, elementId: d.viewportId ?? d.sheetId, relatedId: d.relatedId, path: d.sheetId ? "sheet:" + d.sheetId : undefined, scope: "Documentation" }))];
  const modelSummary = summarizeDiagnostics(modelDiagnostics);
  const docSummary = summarizeDocumentationDiagnostics(documentationDiagnostics);
  const summary = { errors: modelSummary.errors + docSummary.errors, warnings: modelSummary.warnings + docSummary.warnings };
  const results = document.createElement("div");
  results.dataset.qaResults = "true";
  const metrics = document.createElement("div");
  metrics.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 14px";
  const metric = (label: string, value: number, color: string) => {
    const item = document.createElement("div");
    item.style.cssText = "padding:8px 12px;border:1px solid #303848;border-radius:6px;min-width:86px";
    const strong = document.createElement("strong");
    strong.textContent = String(value);
    strong.style.cssText = "display:block;font-size:18px;color:" + color;
    const caption = document.createElement("span");
    caption.textContent = label;
    caption.style.cssText = "color:#9aa7bb";
    item.append(strong, caption);
    metrics.appendChild(item);
  };
  metric("Elements", snapshot.elements.length, "#e8eaf0");
  metric("Levels", snapshot.levels.length, "#e8eaf0");
  metric("Grids", snapshot.grids.length, "#e8eaf0");
  metric("Errors", summary.errors, summary.errors ? "#fb7185" : "#34d399");
  metric("Warnings", summary.warnings, summary.warnings ? "#fbbf24" : "#34d399");
  metric("Sheets", listSheets().length, "#e8eaf0");
  metric("Views", listViews().length, "#e8eaf0");
  results.appendChild(metrics);
  const status = document.createElement("p");
  status.style.cssText = "margin:0 0 12px;color:" + (summary.errors ? "#fb7185" : "#34d399");
  status.textContent = summary.errors ? "Validation found blocking errors. Review the diagnostics below." : "No blocking errors detected by the current validation rules.";
  results.appendChild(status);
  if (!diagnostics.length) {
    const clean = document.createElement("p");
    clean.textContent = "No warnings or errors were reported. This is a rule-based check, not an engineering approval or IFC certification.";
    clean.style.cssText = "color:#9aa7bb";
    results.appendChild(clean);
  } else {
    const table = document.createElement("table");
    table.style.cssText = "width:100%;border-collapse:collapse;text-align:start";
    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    for (const label of ["Scope", "Severity", "Code", "Element / Viewport", "Message"]) {
      const th = document.createElement("th");
      th.textContent = label;
      th.style.cssText = "padding:8px;border-bottom:1px solid #394254;color:#9aa7bb";
      headerRow.appendChild(th);
    }
    thead.appendChild(headerRow);
    table.appendChild(thead);
    const tbody = document.createElement("tbody");
    for (const d of diagnostics) {
      const tr = document.createElement("tr");
      const values = [d.scope, d.severity.toUpperCase(), d.code, d.elementId ?? "—", d.message + (d.path ? " (" + d.path + ")" : "")];
      values.forEach((value, i) => {
        const td = document.createElement("td");
        td.textContent = value;
        td.style.cssText = "padding:8px;border-bottom:1px solid #252c39;vertical-align:top;overflow-wrap:anywhere";
        if (i === 0) td.style.color = d.severity === "error" ? "#fb7185" : d.severity === "warning" ? "#fbbf24" : "#93c5fd";
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    results.appendChild(table);
  }
  content.appendChild(results);
}

function mkBtn(label: string, onclick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.textContent = label;
  b.style.cssText =
    "padding:4px 9px;background:transparent;color:#cbd5e1;border:1px solid #2a2e3a;" +
    "border-radius:4px;cursor:pointer;font:11px system-ui";
  b.onmouseenter = () => { b.style.background = "#1e2330"; };
  b.onmouseleave = () => { b.style.background = "transparent"; };
  b.onclick = (e) => { e.stopPropagation(); onclick(); };
  return b;
}

function render(): void {
  if (!panel || !sheetListEl || !canvasHost || !viewPicker) return;
  const sheets = listSheets();
  // Resolve the active sheet before syncing header controls, so paper/
  // titleblock pickers are live on first open and after a delete.
  if (!sheets.some((sh) => sh.id === currentSheetId)) {
    currentSheetId = sheets[0]?.id ?? null;
    selectedVpId = null;
  }
  // The fit control follows the selection: it only means something for a viewport.
  {
    const selSheet = sheets.find((s) => s.id === currentSheetId) ?? null;
    const selVp = selSheet?.viewports.find((v) => v.id === selectedVpId) ?? null;
    if (fitSelect) {
      fitSelect.disabled = !selVp;
      fitSelect.value = selVp?.fitMode === "scale" ? "scale" : "content";
    }
    // Viewport type / rotation / action buttons follow the selection too.
    if (vpTypeSelect) {
      vpTypeSelect.innerHTML = "";
      for (const type of listViewportTypes()) {
        const opt = document.createElement("option");
        opt.value = type.id;
        opt.textContent = `VP Type: ${type.name}`;
        vpTypeSelect.appendChild(opt);
      }
      if (selVp?.viewportTypeId) vpTypeSelect.value = selVp.viewportTypeId;
      vpTypeSelect.disabled = !selVp;
    }
    if (rotationSelect) {
      const rot = selVp?.rotation ?? 0;
      const presets = [0, 90, 180, 270];
      rotationSelect.innerHTML =
        presets.map((n) => `<option value="${n}">Rotate: ${n}°</option>`).join("")
        + (presets.includes(rot) ? "" : `<option value="${rot}">Rotate: ${rot}°</option>`)
        + '<option value="true-north">Align True North</option>';
      rotationSelect.value = String(rot);
      rotationSelect.disabled = !selVp;
    }
    for (const b of vpButtons) b.disabled = !selVp;
  }

  // Titleblock type + layout controls follow the active sheet.
  if (tbSelect) {
    const activeSheet = sheets.find((sh) => sh.id === currentSheetId) ?? null;
    tbSelect.innerHTML = "";
    for (const tb of listTitleblocks()) {
      const opt = document.createElement("option");
      opt.value = tb.id;
      opt.textContent = tb.family ? `${tb.family} · ${tb.name}` : tb.name;
      tbSelect.appendChild(opt);
    }
    if (activeSheet?.titleblockId) tbSelect.value = activeSheet.titleblockId;
    tbSelect.disabled = !activeSheet;
    if (layoutSelect) {
      const tb = activeSheet
        ? listTitleblocks().find((t) => t.id === activeSheet.titleblockId)
        : undefined;
      layoutSelect.value = tb?.layout ?? "bottom-band";
      layoutSelect.disabled = !tb;
    }
  }

  // Paper controls follow the active sheet (Wave 4 consolidation).
  {
    const activeSheet = sheets.find((sh) => sh.id === currentSheetId) ?? null;
    if (paperSizeSelect) {
      if (activeSheet) paperSizeSelect.value = activeSheet.size;
      paperSizeSelect.disabled = !activeSheet;
    }
    if (paperOrientSelect) {
      if (activeSheet) paperOrientSelect.value = activeSheet.orientation;
      paperOrientSelect.disabled = !activeSheet;
    }
  }

  // Sheet list choices follow the saved definitions (Wave 3).
  if (sheetListSelect) {
    const prevList = sheetListSelect.value;
    sheetListSelect.innerHTML = "";
    for (const def of listSheetLists()) {
      const opt = document.createElement("option");
      opt.value = def.id;
      opt.textContent = `List: ${def.name}`;
      sheetListSelect.appendChild(opt);
    }
    if ([...sheetListSelect.options].some((o) => o.value === prevList)) {
      sheetListSelect.value = prevList;
    }
    sheetListSelect.disabled = !currentSheetId;
  }

  // View picker options. Saved schedules are offered too (Batch 7
  // Wave 4): a schedule that has never been placed has no view yet,
  // so without this entry it could not be placed from here at all.
  // Picking one creates its schedule view on placement.
  const views = listViews();
  const scheduleOptions = listSavedSchedules()
    .filter(
      (sch) =>
        !views.some(
          (v) => v.kind === "schedule" && v.schedule?.scheduleId === sch.id && !v.schedule?.part,
        ),
    )
    .map((sch) => ({ value: `schedule-def:${sch.id}`, label: `${sch.name}  (schedule)` }));
  const prevPickerValue = viewPicker.value;
  viewPicker.innerHTML = "";
  if (!views.length && !scheduleOptions.length) {
    const opt = document.createElement("option");
    opt.textContent = "(no views - open the Views panel first)";
    opt.value = "";
    viewPicker.appendChild(opt);
  } else {
    for (const v of views) {
      const opt = document.createElement("option");
      opt.value = v.id;
      opt.textContent = v.name + "  (" + v.kind
        + (v.kind === "3d" ? " — camera view, prints as empty placeholder" : "")
        + ")";
      viewPicker.appendChild(opt);
    }
    for (const so of scheduleOptions) {
      const opt = document.createElement("option");
      opt.value = so.value;
      opt.textContent = so.label;
      viewPicker.appendChild(opt);
    }
    const allValues = [...views.map((v) => v.id), ...scheduleOptions.map((o) => o.value)];
    // Default to the view the user is looking at, not to whichever view happens
    // to sort first. A level can end up with more than one plan view carrying
    // the same name (a seeded "Level 0 Plan" beside the level's own), and the
    // picker used to pick the first of them: the placed viewport then drew a
    // view the plan canvas was not on, so the sheet kept the walls and the grid
    // bubbles (model data) and silently lost everything bound to the view the
    // canvas had drawn on — matchlines, tags, regions. The canvas publishes its
    // view id for exactly this kind of "which view is this?" question, the same
    // handshake the Visibility/Graphics dialog uses.
    const activeView = getActiveViewIdForDialogs();
    const fallback = activeView && allValues.includes(activeView) ? activeView : allValues[0];
    viewPicker.value = allValues.includes(prevPickerValue) ? prevPickerValue : fallback;
  }

  // Sheet list
  sheetListEl.innerHTML = "";
  if (!sheets.length) {
    const hint = document.createElement("div");
    hint.textContent = "No sheets. Click + Sheet.";
    hint.style.cssText = "padding:14px;color:#6b7280;font-size:11px;text-align:center";
    sheetListEl.appendChild(hint);
  } else {
    for (const s of sheets) {
      const row = document.createElement("div");
      row.className = "obs-sheets__row" + (s.id === currentSheetId ? " is-active" : "");
      const active = s.id === currentSheetId;
      row.style.cssText =
        "padding:8px 10px;cursor:pointer;border-bottom:1px solid #1a1d27;" +
        (active ? "background:#16233a;color:#38bdf8;" : "color:#cbd5e1;");
      row.textContent = s.number + " - " + s.name + (s.placeholder ? "  [Placeholder]" : "");
      row.onclick = () => { currentSheetId = s.id; selectedVpId = null; render(); };
      sheetListEl.appendChild(row);
    }
  }
  if (!currentSheetId && sheets.length) currentSheetId = sheets[0].id;

  // CAD layouts of the current drawing (Batch 6 Wave 4, from the
  // retired second Sheets panel): read-only rows under the sheet
  // list; clicking one opens the Drawing Editor on that layout
  // (openCadLayout re-mounts the registry doc when its tab is gone).
  // Nothing here edits, renames or deletes a CAD layout, and no data
  // moves between the two sheet stores.
  if (cadSectionVisible && sheetListEl) {
    const listEl = sheetListEl;
    const cadDoc = getCurrentCadDoc();
    const cadLayouts = cadDoc?.doc.layouts ?? [];
    const head = document.createElement("div");
    head.textContent =
      "CAD layouts" + (cadDoc ? ` · ${cadDoc.name || "untitled drawing"}` : "")
      + " — read-only";
    head.style.cssText =
      "padding:10px 10px 4px;font-size:10px;color:#94a3b8;"
      + "text-transform:uppercase;letter-spacing:.04em";
    listEl.appendChild(head);
    if (!cadDoc || cadLayouts.length === 0) {
      const empty = document.createElement("div");
      empty.textContent = !cadDoc
        ? "No CAD drawing open — open a drawing in the Drawing Editor."
        : "The current drawing has no layouts yet.";
      empty.style.cssText = "padding:4px 10px 10px;color:#6b7280;font-size:11px";
      listEl.appendChild(empty);
    } else {
      cadLayouts.forEach((layout, i) => {
        const row = document.createElement("div");
        row.className = "obs-sheets__row obs-sheets__row--cad";
        row.title = "Open this layout in the Drawing Editor";
        row.style.cssText =
          "padding:8px 10px;cursor:pointer;border-bottom:1px solid #1a1d27;color:#fde68a";
        const meta = `${cadLayoutPaperLabel(layout, cadDoc.doc.pageSetups)} · ${layout.viewports?.length ?? 0} vp · CAD`;
        row.textContent = `${layout.name}  (${meta})`;
        const place = document.createElement("button");
        place.textContent = "Place on sheet";
        place.title = "Put this layout on the current sheet as a 1:1 drawing";
        place.style.cssText =
          "margin-inline-start:8px;padding:1px 6px;font-size:10px;border-radius:4px;"
          + "border:1px solid #334155;background:#0f172a;color:#e2e8f0;cursor:pointer";
        place.onclick = (ev) => {
          ev.stopPropagation();
          void placeCadLayoutOnSheet(i);
        };
        row.appendChild(place);
        row.onclick = () => {
          // Resolve against the live document at click time (layouts
          // may have been added/renamed/deleted since render).
          const live = getCurrentCadDoc();
          const byName = live?.doc.layouts?.findIndex((l) => l.name === layout.name) ?? -1;
          const target = byName >= 0 ? byName : i;
          if (!live || target < 0 || target >= (live.doc.layouts?.length ?? 0)) {
            uiAlert("That layout no longer exists — reopen the Sheets panel.");
            render();
            return;
          }
          void import("./cad-viewer").then((m) => {
            const r = m.openCadLayout(target);
            if (r.ok) setSheets2dPanelVisible(false);
            else uiAlert(r.error ?? "Could not open that layout.");
          });
        };
        listEl.appendChild(row);
      });
    }
  }

  canvasHost.innerHTML = "";
  if (!currentSheetId) {
    const hint = document.createElement("div");
    hint.textContent = "Create or select a sheet.";
    hint.style.cssText = "padding:40px;text-align:center;color:#6b7280;font:13px system-ui";
    canvasHost.appendChild(hint);
    return;
  }
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;

  void drawSheet(sheet);
}

async function drawSheet(sheet: SheetDef): Promise<void> {
  if (!canvasHost) return;
  const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
  const sheetWmm = sizeMm.w;
  const sheetHmm = sizeMm.h;
  const hostW = canvasHost.clientWidth || 800;
  const targetWidth = Math.min(hostW - 40, sheetWmm * 0.9);
  const targetHeight = (sheetHmm / sheetWmm) * targetWidth;

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("xmlns", SVG_NS);
  svg.setAttribute("viewBox", "0 0 " + sheetWmm + " " + sheetHmm);
  svg.setAttribute("width", String(targetWidth));
  svg.setAttribute("height", String(targetHeight));
  svg.style.cssText =
    "display:block;background:#ffffff;border:1px solid #cbd5e1;" +
    "box-shadow:0 4px 14px rgba(0,0,0,.12)";

  const bg = document.createElementNS(SVG_NS, "rect");
  bg.setAttribute("x", "0");
  bg.setAttribute("y", "0");
  bg.setAttribute("width", String(sheetWmm));
  bg.setAttribute("height", String(sheetHmm));
  bg.setAttribute("fill", "#ffffff");
  svg.appendChild(bg);

  // Shared sheet geometry (Batch 6 Wave 4 render core): border,
  // titleblock, north arrow, watermark and caption clamp are the same
  // numbers the SVG composer and PDF draw from.
  const tbDefEarly = listTitleblocks().find((t) => t.id === sheet.titleblockId);
  const trueNorthAngle = getNorthState().trueNorthAngle;
  const renderLayout = sheetRenderLayout(sheet, tbDefEarly, { trueNorthAngle });
  const border = document.createElementNS(SVG_NS, "rect");
  border.setAttribute("x", String(renderLayout.border.x));
  border.setAttribute("y", String(renderLayout.border.y));
  border.setAttribute("width", String(renderLayout.border.width));
  border.setAttribute("height", String(renderLayout.border.height));
  border.setAttribute("fill", "none");
  border.setAttribute("stroke", "#111827");
  border.setAttribute("stroke-width", "0.4");
  svg.appendChild(border);

  // Guide grid (Batch 6 Wave 2): non-printing alignment aid, live panel
  // only — data-guide-grid is stripped from the panel's SVG export and
  // the composer/PDF never draw it. Drags snap to it when enabled.
  if (guideGridMm > 0) {
    const grid = document.createElementNS(SVG_NS, "g");
    grid.setAttribute("data-guide-grid", String(guideGridMm));
    grid.setAttribute("pointer-events", "none");
    for (let x = guideGridMm; x < sheetWmm; x += guideGridMm) {
      const line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("x1", String(x)); line.setAttribute("x2", String(x));
      line.setAttribute("y1", String(renderLayout.margin)); line.setAttribute("y2", String(sheetHmm - renderLayout.margin));
      line.setAttribute("stroke", "#93c5fd"); line.setAttribute("stroke-width", "0.15");
      line.setAttribute("opacity", "0.55");
      grid.appendChild(line);
    }
    for (let y = guideGridMm; y < sheetHmm; y += guideGridMm) {
      const line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("x1", String(renderLayout.margin)); line.setAttribute("x2", String(sheetWmm - renderLayout.margin));
      line.setAttribute("y1", String(y)); line.setAttribute("y2", String(y));
      line.setAttribute("stroke", "#93c5fd"); line.setAttribute("stroke-width", "0.15");
      line.setAttribute("opacity", "0.55");
      grid.appendChild(line);
    }
    svg.appendChild(grid);
  }

  const geo = renderLayout.titleblock;
  const tb = document.createElementNS(SVG_NS, "rect");
  tb.setAttribute("x", String(geo.rect.x));
  tb.setAttribute("y", String(geo.rect.y));
  tb.setAttribute("width", String(geo.rect.width));
  tb.setAttribute("height", String(geo.rect.height));
  tb.setAttribute("fill", "#f8fafc");
  tb.setAttribute("stroke", "#111827");
  tb.setAttribute("stroke-width", "0.3");
  svg.appendChild(tb);
  if (tbDefEarly?.logoDataUrl) {
    const img = document.createElementNS(SVG_NS, "image");
    img.setAttribute("href", tbDefEarly.logoDataUrl);
    img.setAttribute("x", String(geo.logo.x));
    img.setAttribute("y", String(geo.logo.y));
    img.setAttribute("width", String(geo.logo.width));
    img.setAttribute("height", String(geo.logo.height));
    img.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.appendChild(img);
  }
  if (renderLayout.placeholder) {
    const mark = renderLayout.placeholder;
    const wm = document.createElementNS(SVG_NS, "text");
    wm.setAttribute("x", String(mark.cx));
    wm.setAttribute("y", String(mark.cy));
    wm.setAttribute("text-anchor", "middle");
    wm.setAttribute("font-size", String(mark.fontSizeMm));
    wm.setAttribute("font-weight", "700");
    wm.setAttribute("fill", "#94a3b8");
    wm.setAttribute("opacity", String(mark.opacity));
    wm.setAttribute("font-family", "Arial, system-ui, sans-serif");
    wm.setAttribute("transform", `rotate(${mark.angleDeg} ${mark.cx} ${mark.cy})`);
    wm.textContent = mark.text;
    svg.appendChild(wm);
  }

  // North arrow — shared placement (right-strip clamp included).
  const na = renderLayout.northArrow;
  if (na.visible) {
    const naG = document.createElementNS(SVG_NS, "g");
    naG.innerHTML = northArrowSvg(na.cx, na.cy, na.r, trueNorthAngle);
    svg.appendChild(naG);
  }

  const addText = (x: number, y: number, text: string, size: number, weight: number, color: string, rotateDeg?: number) => {
    const t = document.createElementNS(SVG_NS, "text");
    t.setAttribute("x", String(x));
    t.setAttribute("y", String(y));
    t.setAttribute("font-family", "Arial, system-ui, sans-serif");
    t.setAttribute("font-size", String(size));
    t.setAttribute("font-weight", String(weight));
    t.setAttribute("fill", color);
    if (rotateDeg) t.setAttribute("transform", `rotate(${rotateDeg} ${x} ${y})`);
    t.textContent = text;
    svg.appendChild(t);
  };
  if (geo.identityRotated) {
    addText(geo.identity.x, geo.identity.y, sheetIdentityText(sheet), 5, 700, "#111827", -90);
    addText(geo.identity.x - 6, geo.identity.y, "Open BIM Studio", 3, 400, "#94a3b8", -90);
  } else {
    addText(geo.identity.x, geo.identity.y, sheetIdentityText(sheet), 5, 700, "#111827");
    addText(geo.identity.x, geo.identity.y + 6, "Open BIM Studio", 3, 400, "#94a3b8");
  }
  if (!tbDefEarly?.logoDataUrl && tbDefEarly?.logoName) {
    addText(geo.logo.x, geo.logo.y + 6, tbDefEarly.logoName, 3.5, 400, "#475569");
  }
  // Resolve every viewport's scene and the scale it will be drawn at BEFORE the
  // titleblock fields are written: the Scale row has to print the same number as
  // each viewport's caption and scale bar, and a content-fit viewport is drawn at
  // a different scale from the one it declares.
  const drawn: Array<{ vp: SheetViewport; viewDef: ViewDef | null; scene: Scene2D; drawnScale?: number }> = [];
  for (const vp of sheet.viewports) {
    const viewDef = getView(vp.viewId);
    if (!viewDef) {
      drawn.push({ vp, viewDef: null, scene: emptyScene() });
      continue;
    }
    let scene: Scene2D;
    try {
      scene = await getSceneForView(viewDef);
    } catch (err) {
      console.warn("[sheets-2d] scene failed for", viewDef.id, err);
      scene = emptyScene();
    }
    drawn.push({ vp, viewDef, scene, drawnScale: computeViewportTransform(vp, sheet, viewDef, scene).scaleDenom });
  }

  // Real titleblock fields — same source of truth as the SVG / PDF
  // exports, bound to Project Info and this sheet's parameters. ALL
  // rows print (the old panel silently showed only three).
  const revs = getSheetRevisions(sheet.id);
  const rows = titleblockRows(
    tbDefEarly, sheet, new Date().toISOString().slice(0, 10),
    sheet.viewports.map((v) => v.scale),
    drawn.map((d) => d.drawnScale),
    {
      project: getProjectInfoContext(),
      revisionLabel: revs.length ? revs[revs.length - 1].sequenceLabel : undefined,
    },
  );
  const { perCol, pitch } = titleblockFieldPitch(geo, rows.length);
  const slots = geo.fieldStacked ? stackedRowSlots(geo, rows) : [];
  rows.forEach((r, i) => {
    const col = Math.floor(i / perCol);
    const row = i % perCol;
    const fx = geo.fields.x + col * geo.fields.columnWidth;
    const fy = geo.fields.y + row * pitch;
    if (geo.fieldStacked) {
      // Narrow strip: label above value, a long value wrapping to a second line
      // at its own size, last line ellipsised.
      const slot = slots[i];
      addText(fx, slot.labelY, r.label, 2.5, 600, "#64748b");
      slot.lines.forEach((ln, k) => addText(fx, slot.labelY + 3 + k * 3.4, ln, 3.1, 400, "#0f172a"));
      return;
    }
    addText(fx, fy, r.label + ": " + r.value, 3.5, 400, "#334155");
  });

  // Draw viewports
  for (const d of drawn) {
    if (!d.viewDef) {
      drawMissingViewport(svg, sheet, d.vp);
      continue;
    }
    drawViewport(svg, sheet, d.vp, d.viewDef, d.scene);
  }

  // Sheet-level notes (SheetDef.annotations) — same source the exports
  // render — and placed Sheet List tables (Wave 3), rendered live
  // from their definition exactly as the composer/PDF draw them.
  for (const ann of sheet.annotations ?? []) {
    if (ann.kind === "sheet-list") {
      const def = ann.listId ? getSheetList(ann.listId) : undefined;
      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("data-ann-id", ann.id);
      g.style.cursor = "move";
      if (!def) {
        const t = document.createElementNS(SVG_NS, "text");
        t.setAttribute("x", String(ann.x));
        t.setAttribute("y", String(ann.y));
        t.setAttribute("font-size", "3.2");
        t.setAttribute("font-family", "system-ui, sans-serif");
        t.setAttribute("fill", "#b91c1c");
        t.textContent = `Sheet List missing: ${ann.text || ann.listId || ""}`;
        g.appendChild(t);
      } else {
        g.innerHTML = sheetListTableSvg(
          def, buildSheetListRows(listSheets(), def), ann.x, ann.y, ann.width,
        );
        if (selectedAnnId === ann.id) {
          g.setAttribute("opacity", "0.85");
        }
      }
      svg.appendChild(g);
      continue;
    }
    const t = document.createElementNS(SVG_NS, "text");
    t.setAttribute("x", String(ann.x));
    t.setAttribute("y", String(ann.y));
    t.setAttribute("font-size", "3.2");
    t.setAttribute("font-family", "system-ui, sans-serif");
    t.setAttribute("fill", selectedAnnId === ann.id ? "#0284c7" : "#111827");
    t.setAttribute("font-weight", selectedAnnId === ann.id ? "700" : "400");
    t.setAttribute("data-ann-id", ann.id);
    t.style.cursor = "move";
    t.textContent = ann.text;
    svg.appendChild(t);
  }

  // Revision table (Wave 3): the shared rows/layout the SVG composer
  // and PDF print, placed by this sheet's titleblock layout family.
  if (revs.length) {
    const g = document.createElementNS(SVG_NS, "g");
    g.innerHTML = revisionTableSvgForSheet(
      revs, sheetWmm, sheetHmm,
      renderLayout.revisionTable.layout, renderLayout.revisionTable.margin,
    );
    svg.appendChild(g);
  }

  // Sheet-bound revision clouds (Batch 5 Wave 4): the shared draw
  // list, so panel, SVG and PDF print the same scallops and delta.
  {
    const seqById = new Map(listAllRevisions().map((r) => [r.id, { sequence: r.sequence, label: revisionShortLabel(r) }]));
    for (const drawn of sheetCloudDrawList(listCloudsForSheet(sheet.id), seqById)) {
      const selected = selectedSheetCloudId === drawn.id;
      const pl = document.createElementNS(SVG_NS, "polyline");
      pl.setAttribute("points", drawn.polyline.map(([x, y]) => `${x},${y}`).join(" "));
      pl.setAttribute("fill", "none");
      pl.setAttribute("stroke", selected ? "#f59e0b" : "#ef4444");
      pl.setAttribute("stroke-width", selected ? "0.6" : "0.35");
      pl.setAttribute("data-sheet-cloud", drawn.id);
      pl.style.cursor = "pointer";
      svg.appendChild(pl);
      const tri = document.createElementNS(SVG_NS, "polygon");
      tri.setAttribute("points", drawn.triangle.map(([x, y]) => `${x},${y}`).join(" "));
      tri.setAttribute("fill", "#ffffff");
      tri.setAttribute("stroke", selected ? "#f59e0b" : "#ef4444");
      tri.setAttribute("stroke-width", "0.35");
      tri.setAttribute("data-sheet-cloud", drawn.id);
      tri.style.cursor = "pointer";
      svg.appendChild(tri);
      const seq = document.createElementNS(SVG_NS, "text");
      seq.setAttribute("x", String(drawn.center[0]));
      seq.setAttribute("y", String(drawn.center[1] + 1.1));
      seq.setAttribute("text-anchor", "middle");
      seq.setAttribute("font-size", "3");
      seq.setAttribute("font-weight", "700");
      seq.setAttribute("fill", "#ef4444");
      seq.setAttribute("font-family", "system-ui, sans-serif");
      seq.setAttribute("data-sheet-cloud", drawn.id);
      seq.textContent = drawn.label;
      svg.appendChild(seq);
    }
    // Capture preview: clicked points + closing hint ring.
    if (sheetCloudCapture && sheetCloudCapture.sheetId === sheet.id
      && sheetCloudCapture.points.length) {
      const pts = sheetCloudCapture.points;
      const pl = document.createElementNS(SVG_NS, "polyline");
      pl.setAttribute("points", pts.map(([x, y]) => `${x},${y}`).join(" "));
      pl.setAttribute("fill", "none");
      pl.setAttribute("stroke", "#ef4444");
      pl.setAttribute("stroke-width", "0.35");
      pl.setAttribute("stroke-dasharray", "2 1");
      pl.setAttribute("pointer-events", "none");
      svg.appendChild(pl);
      for (const [x, y] of pts) {
        const dot = document.createElementNS(SVG_NS, "circle");
        dot.setAttribute("cx", String(x)); dot.setAttribute("cy", String(y));
        dot.setAttribute("r", "1");
        dot.setAttribute("fill", "#ef4444");
        dot.setAttribute("pointer-events", "none");
        svg.appendChild(dot);
      }
    }
  }

  // Live alignment guides for the drag in flight (never printed).
  for (const guide of activeGuides) {
    const line = document.createElementNS(SVG_NS, "line");
    line.setAttribute("data-guide", guide.kind);
    line.setAttribute("pointer-events", "none");
    if (guide.axis === "x") {
      line.setAttribute("x1", String(guide.at)); line.setAttribute("x2", String(guide.at));
      line.setAttribute("y1", "0"); line.setAttribute("y2", String(sheetHmm));
    } else {
      line.setAttribute("x1", "0"); line.setAttribute("x2", String(sheetWmm));
      line.setAttribute("y1", String(guide.at)); line.setAttribute("y2", String(guide.at));
    }
    line.setAttribute("stroke", "#d946ef");
    line.setAttribute("stroke-width", "0.35");
    line.setAttribute("stroke-dasharray", "4 2");
    svg.appendChild(line);
  }

  canvasHost.appendChild(svg);
  installDragHandler(svg, sheet, sheetWmm);

  if (statusEl && !sheetCloudCapture) {
    // Legacy duplicates (placed before the one-sheet guard) are named,
    // not silently kept: the user decides which copy to remove.
    const dupes = duplicateViewPlacements();
    statusEl.textContent =
      (sheet.placeholder ? "Placeholder sheet - " : "") +
      sheet.viewports.length + " viewport(s) - " +
      sheet.size + " " + sheet.orientation + " - " +
      sheetWmm + "x" + sheetHmm + " mm" +
      (dupes.length
        ? ` - WARNING: ${dupes.length} view(s) sit on more than one sheet (`
          + dupes.map((d) => d.placements.map((p) => p.sheetNumber).join("/")).join(", ")
          + "); remove the extra viewport(s)."
        : "");
  }
}

function drawMissingViewport(svg: SVGSVGElement, sheet: SheetDef, vp: SheetViewport): void {
  const rect = document.createElementNS(SVG_NS, "rect");
  rect.setAttribute("x", String(vp.x));
  rect.setAttribute("y", String(vp.y));
  rect.setAttribute("width", String(vp.width));
  rect.setAttribute("height", String(vp.height));
  rect.setAttribute("fill", MISSING_VIEWPORT_STYLE.fill);
  rect.setAttribute("stroke", MISSING_VIEWPORT_STYLE.stroke);
  rect.setAttribute("stroke-width", "0.4");
  rect.setAttribute("stroke-dasharray", "2 1");
  svg.appendChild(rect);

  const t = document.createElementNS(SVG_NS, "text");
  t.setAttribute("x", String(vp.x + vp.width / 2));
  t.setAttribute("y", String(vp.y + vp.height / 2));
  t.setAttribute("text-anchor", "middle");
  t.setAttribute("font-size", String(MISSING_VIEWPORT_STYLE.fontSizeMm));
  t.setAttribute("fill", MISSING_VIEWPORT_STYLE.textFill);
  t.setAttribute("font-family", "system-ui, sans-serif");
  t.textContent = missingViewportText(vp.viewId);
  svg.appendChild(t);

  // Caption like the composer prints for a missing view.
  const style = resolveViewportStyle(vp, getViewportType(vp.viewportTypeId));
  const captionTitle = viewTitleText(vp, vp.viewType || "View", undefined, style.titleStyle);
  if (captionTitle) {
    const layout = sheetRenderLayout(
      sheet, listTitleblocks().find((tb) => tb.id === sheet.titleblockId),
    );
    const cap = document.createElementNS(SVG_NS, "text");
    cap.setAttribute("x", String(vp.x));
    cap.setAttribute("y", String(sheetCaptionLayout(vp, layout).titleY));
    cap.setAttribute("font-size", "3");
    cap.setAttribute("font-weight", "600");
    cap.setAttribute("fill", "#334155");
    cap.setAttribute("font-family", "system-ui, sans-serif");
    cap.textContent = captionTitle;
    svg.appendChild(cap);
  }
}

function drawViewport(
  svg: SVGSVGElement,
  sheet: SheetDef,
  vp: SheetViewport,
  viewDef: ViewDef,
  scene: Scene2D,
): void {
  // The incoming scene is the generator's BASE scene (no annotations). Build
  // the annotation layer at the viewport's EFFECTIVE scale — the same value
  // the SVG composer and the PDF composer use — so a 2.5 mm dimension text
  // measures 2.5 mm on paper in all three output paths.
  const tf = computeViewportTransform(vp, sheet, viewDef, scene);
  const scaled = getSceneAtScale(viewDef, scene, tf.scaleDenom);

  const style = resolveViewportStyle(vp, getViewportType(vp.viewportTypeId));
  const clipId = "clip-" + vp.id.replace(/[^a-z0-9-]/gi, "_");
  const clipPath = document.createElementNS(SVG_NS, "clipPath");
  clipPath.setAttribute("id", clipId);
  const clipRect = document.createElementNS(SVG_NS, "rect");
  // Clip to the viewport RECT; rotated content turns inside it.
  clipRect.setAttribute("x", String(vp.x));
  clipRect.setAttribute("y", String(vp.y));
  clipRect.setAttribute("width", String(vp.width));
  clipRect.setAttribute("height", String(vp.height));
  clipPath.appendChild(clipRect);
  svg.appendChild(clipPath);

  const inner = document.createElementNS(SVG_NS, "svg");
  inner.setAttribute("x", String(tf.x));
  inner.setAttribute("y", String(tf.y));
  inner.setAttribute("width", String(tf.widthMm));
  inner.setAttribute("height", String(tf.heightMm));
  inner.setAttribute(
    "viewBox",
    tf.viewBox.x + " " + tf.viewBox.y + " " + tf.viewBox.w + " " + tf.viewBox.h,
  );
  inner.setAttribute("preserveAspectRatio", "xMidYMid slice");
  inner.setAttribute("data-viewport-id", vp.id);

  const sceneSvg = renderSceneToSvg(scaled, {
    scale: tf.scaleDenom,
    padding: 0,
    widthPx: tf.widthMm,
    heightPx: tf.heightMm,
  });
  const g = document.createElementNS(SVG_NS, "g");
  while (sceneSvg.firstChild) {
    g.appendChild(sceneSvg.firstChild);
  }
  inner.appendChild(g);
  // Clip on a <g> wrapper, NOT on the nested <svg> itself: a clip-path on a
  // nested <svg> is evaluated in that svg's viewBox user space, where the
  // sheet-mm clip rect (x/y 20, w/h 400/280) never overlaps the
  // world-coordinate content — so every viewport rendered blank (probed
  // live: elements present in the DOM, zero painted pixels, hit-test fell
  // through to the white background rect). The <g> lives in the sheet's
  // user space, so the same rect clips exactly the viewport — the shape
  // the sheet composer (sheet-composer.ts) already uses.
  const entityCount = (() => {
    const l = scaled.layers;
    return l.cut.length + l.project.length + l.overhead.length + l.below.length +
      l.grid.length + (l.detail?.length ?? 0) + l.annotation.length +
      l.symbols.length;
  })();
  const clipWrap = document.createElementNS(SVG_NS, "g");
  clipWrap.setAttribute("clip-path", "url(#" + clipId + ")");
  clipWrap.setAttribute("data-viewport-id", vp.id);
  if (tf.rotation) {
    const rotWrap = document.createElementNS(SVG_NS, "g");
    rotWrap.setAttribute(
      "transform", `rotate(${tf.rotation} ${tf.centerX} ${tf.centerY})`,
    );
    rotWrap.appendChild(inner);
    clipWrap.appendChild(rotWrap);
  } else {
    clipWrap.appendChild(inner);
  }
  svg.appendChild(clipWrap);
  if (entityCount === 0) {
    // Same empty-view box the composer/PDF/batch print.
    const box = document.createElementNS(SVG_NS, "rect");
    box.setAttribute("x", String(vp.x));
    box.setAttribute("y", String(vp.y));
    box.setAttribute("width", String(vp.width));
    box.setAttribute("height", String(vp.height));
    box.setAttribute("fill", MISSING_VIEWPORT_STYLE.fill);
    box.setAttribute("stroke", MISSING_VIEWPORT_STYLE.stroke);
    box.setAttribute("stroke-width", "0.4");
    box.setAttribute("stroke-dasharray", "2 1");
    svg.appendChild(box);
    const msg = document.createElementNS(SVG_NS, "text");
    msg.setAttribute("x", String(vp.x + vp.width / 2));
    msg.setAttribute("y", String(vp.y + vp.height / 2));
    msg.setAttribute("text-anchor", "middle");
    msg.setAttribute("font-size", String(MISSING_VIEWPORT_STYLE.fontSizeMm));
    msg.setAttribute("fill", MISSING_VIEWPORT_STYLE.textFill);
    msg.setAttribute("font-family", "system-ui, sans-serif");
    msg.textContent = emptyViewportText(vp.title || viewDef.name, viewDef.kind);
    svg.appendChild(msg);
  }

  const borderRect = document.createElementNS(SVG_NS, "rect");
  borderRect.setAttribute("x", String(vp.x));
  borderRect.setAttribute("y", String(vp.y));
  borderRect.setAttribute("width", String(vp.width));
  borderRect.setAttribute("height", String(vp.height));
  // Transparent fill so a borderless viewport is still clickable/draggable;
  // the frame itself follows the type/override style (selection always shows).
  borderRect.setAttribute("fill", "#000000");
  borderRect.setAttribute("fill-opacity", "0");
  const selected = selectedVpId === vp.id;
  borderRect.setAttribute(
    "stroke",
    selected ? "#38bdf8" : style.borderStyle === "none" ? "none" : "#334155",
  );
  borderRect.setAttribute("stroke-width", selected ? "0.8" : "0.3");
  if (!selected && style.borderStyle === "dashed") {
    borderRect.setAttribute("stroke-dasharray", "3 2");
  }
  borderRect.setAttribute("data-viewport-border", vp.id);
  svg.appendChild(borderRect);

  // Corner handles on the selected viewport: dragging one resizes it. A
  // viewport used to keep the size it was created at, with no way to change
  // it after placement.
  if (selectedVpId === vp.id) {
    const handle = Math.min(6, Math.max(3, Math.min(vp.width, vp.height) * 0.04));
    const corners: Array<[ResizeCorner, number, number]> = [
      ["nw", vp.x, vp.y],
      ["ne", vp.x + vp.width, vp.y],
      ["sw", vp.x, vp.y + vp.height],
      ["se", vp.x + vp.width, vp.y + vp.height],
    ];
    for (const [corner, hx, hy] of corners) {
      const hRect = document.createElementNS(SVG_NS, "rect");
      hRect.setAttribute("x", String(hx - handle / 2));
      hRect.setAttribute("y", String(hy - handle / 2));
      hRect.setAttribute("width", String(handle));
      hRect.setAttribute("height", String(handle));
      hRect.setAttribute("fill", "#38bdf8");
      hRect.setAttribute("stroke", "#0f172a");
      hRect.setAttribute("stroke-width", "0.2");
      hRect.setAttribute("data-viewport-resize", corner);
      hRect.setAttribute("data-resize-vp", vp.id);
      hRect.setAttribute("style", "cursor:" + (corner === "nw" || corner === "se" ? "nwse-resize" : "nesw-resize"));
      svg.appendChild(hRect);
    }
  }

  // Revit-style caption below the viewport (name · scale) + graphic scale bar —
  // mirrors the SVG / PDF composers so the screen tells the same truth.
  // Both stay horizontal however the content is rotated; a "none" title
  // style draws no caption.
  const renderLayout = sheetRenderLayout(
    sheet, listTitleblocks().find((tb) => tb.id === sheet.titleblockId),
  );
  const caption = sheetCaptionLayout(vp, renderLayout);
  const captionTitle = viewTitleText(vp, viewDef.name, tf.scaleDenom, style.titleStyle);
  if (captionTitle) {
    const capText = document.createElementNS(SVG_NS, "text");
    capText.setAttribute("x", String(vp.x));
    capText.setAttribute("y", String(caption.titleY));
    capText.setAttribute("font-size", "3");
    capText.setAttribute("font-weight", "600");
    capText.setAttribute("fill", "#334155");
    capText.setAttribute("font-family", "system-ui, sans-serif");
    capText.textContent = captionTitle;
    svg.appendChild(capText);
  }
  if (vp.viewType !== "schedule" && style.showScaleBar) {
    const layout = scaleBarLayout(tf.scaleDenom);
    if (vp.width >= layout.barLengthMm + SHEET_BAR_INSET_MM
        && caption.barBaselineY < renderLayout.drawingBottom) {
      const barG = document.createElementNS(SVG_NS, "g");
      barG.innerHTML = scaleBarSvg(vp.x + SHEET_BAR_INSET_MM, caption.barBaselineY, layout);
      svg.appendChild(barG);
    }
  }
}

async function getSceneForView(viewDef: ViewDef): Promise<Scene2D> {
  const now = Date.now();
  // A placed schedule re-runs its stored definition on every render
  // (Batch 7 Wave 4): the 15 s scene cache would show stale rows
  // after a definition/model edit, which is exactly what a schedule
  // on a sheet must never do.
  if (viewDef.kind !== "schedule") {
    const cached = sceneCache.get(viewDef.id);
    if (cached && now - cached.at < 15000) return cached.scene;
  }

  // Shared dispatch; the 15 s scene cache stays this panel's own.
  const scene: Scene2D = await generateSceneForView(viewDef);
  sceneCache.set(viewDef.id, { scene, at: now });
  return scene;
}

/**
 * Annotation layer rebuilt at an explicit paper scale, cached per
 * (view, scale). Viewports whose effective scale differs from the view's
 * declared scale (content-fit, or a viewport pinned to another scale) must
 * build their dimensions at the scale they actually show — otherwise a
 * 2.5 mm dimension text on screen does not match the SVG / PDF export.
 */
const annotationScaleCache = new Map<string, Scene2D>();

function getSceneAtScale(viewDef: ViewDef, base: Scene2D, scaleDenom: number): Scene2D {
  const key = viewDef.id + ":" + scaleDenom;
  const hit = annotationScaleCache.get(key);
  if (hit) return hit;
  const ann = buildAnnotationLayer(viewDef.id, scaleDenom, undefined, { fallbackTemplateId: viewDef.templateId ?? null });
  const scene: Scene2D = withAnnotationLayer(base, ann.entities, ann.detailEntities);
  annotationScaleCache.set(key, scene);
  return scene;
}

function invalidateSceneCaches(): void {
  sceneCache.clear();
  annotationScaleCache.clear();
}

function installDragHandler(svg: SVGSVGElement, sheet: SheetDef, sheetWmm: number): void {
  svg.addEventListener("mousedown", (ev) => {
    const target = ev.target as Element;
    // Sheet cloud capture owns clicks while armed (Batch 5 Wave 4):
    // viewport drag must not fight the outline being clicked.
    if (sheetCloudCapture && sheetCloudCapture.sheetId === sheet.id) {
      const rect = svg.getBoundingClientRect();
      const sheetHmm = getSheetSizeMm(sheet.size, sheet.orientation).h;
      const x = (ev.clientX - rect.left) / rect.width * sheetWmm;
      const y = (ev.clientY - rect.top) / rect.height * sheetHmm;
      const pts = sheetCloudCapture.points;
      if (pts.length >= 3
        && Math.hypot(x - pts[0][0], y - pts[0][1]) <= 4) {
        finishSheetCloud();
      } else {
        pts.push([x, y]);
        if (statusEl) {
          statusEl.textContent = pts.length >= 3
            ? `${pts.length} points - click the first point or press Enter to close the cloud. Esc cancels.`
            : `${pts.length} point(s) - a cloud needs at least 3. Esc cancels.`;
        }
        render();
      }
      ev.preventDefault();
      return;
    }
    const cloudId = target.getAttribute
      ? target.getAttribute("data-sheet-cloud") : null;
    if (cloudId) {
      selectedSheetCloudId = cloudId;
      selectedVpId = null;
      selectedAnnId = null;
      if (statusEl) {
        statusEl.textContent =
          "Sheet revision cloud selected - Cloud Delta moves its tag, Delete Cloud removes it.";
      }
      render();
      ev.preventDefault();
      return;
    }
    // A corner handle resizes the viewport it belongs to, without needing a
    // select click first: grabbing a handle is unambiguous.
    const resizeCorner = target.getAttribute ? target.getAttribute("data-viewport-resize") : null;
    const resizeVp = resizeCorner && target.getAttribute
      ? target.getAttribute("data-resize-vp")
      : null;
    if (resizeCorner && resizeVp) {
      const vpR = sheet.viewports.find((v) => v.id === resizeVp);
      if (vpR) {
        selectedVpId = vpR.id;
        selectedAnnId = null;
        const rectR = svg.getBoundingClientRect();
        drag = {
          vpId: vpR.id,
          mode: "resize",
          corner: resizeCorner as ResizeCorner,
          startMouseX: ev.clientX,
          startMouseY: ev.clientY,
          startVpX: vpR.x,
          startVpY: vpR.y,
          startW: vpR.width,
          startH: vpR.height,
          sheetMmPerPx: sheetWmm / rectR.width,
          beforeSheet: cloneSheet(sheet),
        };
        ev.preventDefault();
        return;
      }
    }

    const directId = target.getAttribute ? target.getAttribute("data-viewport-border") : null;
    // Any scene element inside the viewport counts (the clip wrapper
    // carries the id), so borderless/rotated viewports stay grabbable.
    const innerEl = target.closest ? target.closest("[data-viewport-id]") : null;
    const innerId = innerEl ? innerEl.getAttribute("data-viewport-id") : null;
    const vpId = directId || innerId;
    const annEl = target.closest("[data-ann-id]");
    const annId = annEl ? annEl.getAttribute("data-ann-id") : null;

    if (!vpId && !annId) {
      if (selectedVpId || selectedAnnId) { selectedVpId = null; selectedAnnId = null; render(); }
      return;
    }

    const rect = svg.getBoundingClientRect();
    const sheetMmPerPx = sheetWmm / rect.width;

    if (annId) {
      const ann = (sheet.annotations ?? []).find((a) => a.id === annId);
      if (!ann) return;
      if (selectedAnnId !== annId) {
        selectedAnnId = annId;
        selectedVpId = null;
        render();
        return;
      }
      drag = {
        vpId: "",
        mode: "move",
        startMouseX: ev.clientX,
        startMouseY: ev.clientY,
        startVpX: ann.x,
        startVpY: ann.y,
        startW: 0,
        startH: 0,
        sheetMmPerPx,
        beforeSheet: cloneSheet(sheet),
      };
      ev.preventDefault();
      return;
    }

    const vp = sheet.viewports.find((v) => v.id === vpId);
    if (!vp || !vpId) return;

    if (selectedVpId !== vpId) {
      selectedVpId = vpId;
      selectedAnnId = null;
      render();
      return;
    }

    drag = {
      vpId: vpId,
      mode: "move",
      startMouseX: ev.clientX,
      startMouseY: ev.clientY,
      startVpX: vp.x,
      startVpY: vp.y,
      startW: vp.width,
      startH: vp.height,
      sheetMmPerPx,
      beforeSheet: cloneSheet(sheet),
    };
    ev.preventDefault();
  });

  svg.addEventListener("dblclick", (ev) => {
    const target = ev.target as Element;
    // Notes keep their double-click edit; a viewport double-click
    // activates its view (Batch 6 Wave 2, Revit behaviour).
    const annEl = target.closest("[data-ann-id]");
    const annId = annEl ? annEl.getAttribute("data-ann-id") : null;
    if (annId && currentSheetId) {
      const ann = (sheet.annotations ?? []).find((a) => a.id === annId);
      if (ann?.kind === "sheet-list") {
        // A placed table is edited through its definition, not text.
        if (statusEl) {
          statusEl.textContent =
            "Sheet List table — edit its fields/filter in the Drawing Register; "
            + "drag to move, Delete Note removes it.";
        }
        selectedAnnId = annId;
        render();
        return;
      }
      void editSheetNoteText(currentSheetId, annId);
      return;
    }
    const borderId = target.getAttribute
      ? target.getAttribute("data-viewport-border") : null;
    const innerEl = target.closest ? target.closest("[data-viewport-id]") : null;
    const vpId = borderId || (innerEl ? innerEl.getAttribute("data-viewport-id") : null);
    const vp = vpId ? sheet.viewports.find((v) => v.id === vpId) : undefined;
    if (vp) {
      selectedVpId = vp.id;
      selectedAnnId = null;
      activateViewport(vp);
      render();
    }
  });

  window.addEventListener("mousemove", onDragMove);
  window.addEventListener("mouseup", onDragEnd);
}

/** Double-click on a note: replace its text (undoable). */
async function editSheetNoteText(sheetId: string, annId: string): Promise<void> {
  const sheet = getSheet(sheetId);
  const ann = sheet?.annotations?.find((a) => a.id === annId);
  if (!sheet || !ann) return;
  const text = await promptLine("Edit note", "Note text", ann.text);
  if (text == null || !text.trim() || text.trim() === ann.text) return;
  const before = cloneSheet(sheet);
  updateSheetAnnotation(sheetId, annId, { text: text.trim() });
  const after = getSheet(sheetId);
  pushSheetChange("Edit note", before, after ? cloneSheet(after) : null);
  render();
}

/** Snap targets for a viewport drag: sheet border + titleblock edges. */
function snapTargets(sheet: SheetDef): {
  targetsX: Array<{ at: number; kind: string }>;
  targetsY: Array<{ at: number; kind: string }>;
} {
  const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
  const tb = listTitleblocks().find((t) => t.id === sheet.titleblockId);
  const renderLayout = sheetRenderLayout(sheet, tb);
  const geo = renderLayout.titleblock;
  const margin = renderLayout.margin;
  return {
    targetsX: [
      { at: margin, kind: "margin" }, { at: sizeMm.w - margin, kind: "margin" },
      { at: 20, kind: "margin" }, { at: geo.drawingRight, kind: "titleblock" },
      { at: geo.rect.x, kind: "titleblock" },
      { at: geo.rect.x + geo.rect.width, kind: "titleblock" },
    ],
    targetsY: [
      { at: margin, kind: "margin" }, { at: sizeMm.h - margin, kind: "margin" },
      { at: 20, kind: "margin" }, { at: geo.drawingBottom, kind: "titleblock" },
      { at: geo.rect.y, kind: "titleblock" },
      { at: geo.rect.y + geo.rect.height, kind: "titleblock" },
    ],
  };
}

function onDragMove(ev: MouseEvent): void {
  if (!drag || !currentSheetId) return;
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  const dx = (ev.clientX - drag.startMouseX) * drag.sheetMmPerPx;
  const dy = (ev.clientY - drag.startMouseY) * drag.sheetMmPerPx;
  // Snapping (Batch 6 Wave 2): edges/centres to other viewports, sheet
  // margins/border/titleblock and the guide grid; Alt disables it.
  const snapOpts = ev.altKey ? null : {
    ...snapTargets(sheet),
    gridMm: guideGridMm || undefined,
  };
  const others = sheet.viewports
    .filter((v) => v.id !== drag!.vpId)
    .map((v) => ({ x: v.x, y: v.y, w: v.width, h: v.height }));
  if (drag.vpId && drag.mode === "resize" && drag.corner) {
    const vp = sheet.viewports.find((v) => v.id === drag!.vpId);
    if (!vp) return;
    const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
    let next = resizeViewportRect(
      { x: drag.startVpX, y: drag.startVpY, w: drag.startW, h: drag.startH },
      drag.corner,
      dx,
      dy,
      { minW: 20, minH: 20, maxW: sizeMm.w - 40, maxH: sizeMm.h - 40 },
    );
    if (snapOpts) {
      const snapped = snapResizeRect(next, drag.corner, others, snapOpts);
      next = snapped.rect;
      activeGuides = snapped.guides;
    } else activeGuides = [];
    vp.x = next.x;
    vp.y = next.y;
    vp.width = next.w;
    vp.height = next.h;
  } else if (drag.vpId) {
    const vp = sheet.viewports.find((v) => v.id === drag!.vpId);
    if (!vp) return;
    const raw = {
      x: Math.round((drag.startVpX + dx) * 10) / 10,
      y: Math.round((drag.startVpY + dy) * 10) / 10,
      w: vp.width, h: vp.height,
    };
    if (snapOpts) {
      const snapped = snapViewportRect(raw, others, snapOpts);
      vp.x = snapped.rect.x;
      vp.y = snapped.rect.y;
      activeGuides = snapped.guides;
    } else {
      vp.x = raw.x;
      vp.y = raw.y;
      activeGuides = [];
    }
  } else {
    const ann = (sheet.annotations ?? []).find((a) => a.id === selectedAnnId);
    if (!ann) return;
    ann.x = Math.round((drag.startVpX + dx) * 10) / 10;
    ann.y = Math.round((drag.startVpY + dy) * 10) / 10;
  }
  scheduleRender();
}

function onDragEnd(): void {
  if (!drag) return;
  const state = drag;
  drag = null;
  const hadGuides = activeGuides.length > 0;
  activeGuides = [];
  if (hadGuides) scheduleRender(); // guide lines leave with the drag
  if (!currentSheetId) return;
  const after = getSheet(currentSheetId);
  if (!after) return;
  const afterSnap = cloneSheet(after);
  const beforeSnap = state.beforeSheet;
  // Push undo only when something actually moved.
  const moved =
    JSON.stringify(beforeSnap.viewports) !== JSON.stringify(afterSnap.viewports) ||
    JSON.stringify(beforeSnap.annotations ?? []) !== JSON.stringify(afterSnap.annotations ?? []);
  if (!moved) return;
  updateSheet(currentSheetId, {}); // stamp updatedAt so the save state turns dirty
  pushSheetChange(
    state.vpId ? (state.mode === "resize" ? "Resize viewport" : "Move viewport") : "Move note",
    beforeSnap,
    afterSnap,
  );
}

/**
 * Put a CAD layout on the current sheet.
 *
 * A sheet's viewports point at BIM views, so a DWG could never appear on one:
 * placing it gave an empty page. This takes the layout the user has open in the
 * Drawing Editor, collects its geometry exactly as the vector plot does (its own
 * viewports, clipped to the page, in sheet millimetres), stores that as a
 * drafting-view snapshot and places the viewport at 1:1 — so the sheet draws
 * the drawing, and keeps drawing it after a reload with the editor closed.
 */
async function placeCadLayoutOnSheet(layoutIndex: number): Promise<void> {
  if (!currentSheetId) { uiAlert("Create or select a sheet first."); return; }
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  const live = getCurrentCadDoc();
  const layout = live?.doc.layouts?.[layoutIndex];
  if (!live || !layout) { uiAlert("No CAD drawing is open — open one in the Drawing Editor first."); return; }

  const input = {
    layout,
    model: live.getModel(),
    blocks: live.doc.blocks,
    setups: live.doc.pageSetups,
    layers: live.doc.layers,
    units: live.doc.units,
  };
  let geom: { segments: Array<{ x1: number; y1: number; x2: number; y2: number }> } & Record<string, unknown>;
  let page: { w: number; h: number };
  try {
    geom = collectCadLayoutGeometry(input as never) as never;
    page = cadLayoutPageMm(input as never);
  } catch (err) {
    uiAlert(`Could not read that layout: ${String((err as Error)?.message ?? err)}`);
    return;
  }

  const raw = geom as unknown as { segments: Parameters<typeof simplifyCadSegments>[0]; texts: unknown[] };

  const simplified = simplifyCadSegments(raw.segments);
  if (simplified.overCap) {
    uiAlert(
      `${live.name || "This drawing"} — ${layout.name} still holds ${simplified.after} line segments `
      + `at ${Math.round(page.w)} x ${Math.round(page.h)} mm after simplification, more than a sheet can carry yet. `
      + `Nothing was placed. Plot it to PDF instead (Output -> Plot... -> Vector PDF); a cheaper sheet path is the next change.`,
    );
    return;
  }
  // The drawing's own paper is not what has to fit: the content on it can run past
  // its edge (CRVAN22's A3 layout holds 451.4 x 228.4 mm of drawing on 420 x 297 mm
  // of paper), and sizing the viewport by the paper cut that overhang off without a
  // word. Measure what is actually drawn, move it to the origin, and place the
  // viewport at the content's own size so the fit below fits the drawing.
  const segs = simplified.segs as unknown as Array<{ x1: number; y1: number; x2: number; y2: number }>;
  const texts = (geom as unknown as { texts: Array<Record<string, number>> }).texts ?? [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const g of segs) { grow(g.x1, g.y1); grow(g.x2, g.y2); }
  for (const t of texts) { grow(Number(t.x), Number(t.y)); }
  const measured = Number.isFinite(minX);
  const contentW = measured ? Math.max(1, maxX - minX) : page.w;
  const contentH = measured ? Math.max(1, maxY - minY) : page.h;
  const shiftX = measured ? minX : 0;
  const shiftY = measured ? minY : 0;
  const shiftedSegs = measured
    ? segs.map((g) => ({ ...g, x1: g.x1 - shiftX, y1: g.y1 - shiftY, x2: g.x2 - shiftX, y2: g.y2 - shiftY }))
    : segs;
  const shiftedTexts = measured
    ? texts.map((t) => ({ ...t, x: Number(t.x) - shiftX, y: Number(t.y) - shiftY }))
    : texts;
  const view = createView("drafting", `${live.name || "Drawing"} — ${layout.name}`);
  // 1:1 paper space: the snapshot is in sheet millimetres, the scene in metres.
  updateView(view.id, { scale: 1 });
  setCadSheetSnapshot(view.id, {
    name: live.name || "Drawing",
    layoutName: layout.name,
    wMm: contentW,
    hMm: contentH,
    segs: shiftedSegs as unknown as Parameters<typeof setCadSheetSnapshot>[1]["segs"],
    texts: shiftedTexts as unknown as Parameters<typeof setCadSheetSnapshot>[1]["texts"],
  });

  const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
  // The frame is the sheet less a 20 mm margin, and the drawing is placed into it
  // at its own paper size. When the drawing's paper is larger than the frame -
  // CRVAN22's A3 layout is 451.4 x 228.4 mm of content against a 400 mm frame -
  // declaring the viewport at 1:1 cut 25.7 mm off each side without a word. Place
  // it at the scale that fits the frame instead, and say the scale.
  const availW = sizeMm.w - 20;
  const availH = sizeMm.h - 20;
  const fitScale = Math.min(1, availW / contentW, availH / contentH);
  // The viewport is the page area, not the drawing: a box sized to the content
  // shrinks with it, and the fit below then divides by a box that has already
  // given way, so the drawing lands smaller than the frame can hold (CRVAN22's
  // A3 layout came out at 59% inside a frame that fits it at 81%). Keep the box
  // fixed at the frame and let computeViewportTransform do the fitting.
  const vpW = availW;
  const vpH = availH;
  const spot = findFreeViewportSpot(
    sheet.viewports.map((v) => ({ x: v.x, y: v.y, w: v.width, h: v.height })),
    { w: vpW, h: vpH },
    { width: sizeMm.w, height: sizeMm.h },
  );
  const before = cloneSheet(sheet);
  const placed = addViewport(currentSheetId, {
    viewId: view.id,
    viewType: "drafting",
    x: spot.x,
    y: spot.y,
    width: vpW,
    height: vpH,
    scale: fitScale < 1 ? `${Math.round(fitScale * 100)}%` : "1:1",
    fitMode: fitScale < 1 ? "content" : "scale",
    title: layout.name,
  });
  if (!placed) { uiAlert("That drawing is already on this sheet."); return; }
  selectedVpId = placed.id;
  invalidateSceneCaches();
  const after = getSheet(currentSheetId);
  pushSheetChange("Place CAD drawing", before, after ? cloneSheet(after) : null);
  if (fitScale < 1) {
    // The number has to be the one the sheet will draw at, not the one this
    // function would like: the viewport is fitted by computeViewportTransform
    // (8% padding, rounded to a readable denominator), so read the scale back
    // from that transform rather than from the frame arithmetic above. A label
    // that disagrees with the drawing is worse than no label.
    let drawn = "";
    try {
      const placedView = getView(placed.viewId ?? view.id);
      const placedSheet = getSheet(currentSheetId);
      if (placedView && placedSheet) {
        const scene = await getSceneForView(placedView);
        const denom = computeViewportTransform(placed, placedSheet, placedView, scene).scaleDenom;
        if (Number.isFinite(denom) && denom > 0) {
          drawn = denom < 1.05 ? "1:1" : `1:${Math.round(denom * 10) / 10} (${Math.round(100 / denom)}%)`;
        }
      }
    } catch { /* fall through to the size-only message */ }
    try {
      window.dispatchEvent(new CustomEvent("obs-toast", {
        detail: {
          kind: "info",
          message: `Placed ${layout.name}${drawn ? ` at ${drawn}` : ""}: its ${Math.round(contentW)} x ${Math.round(contentH)} mm of drawing is larger than the ${Math.round(availW)} x ${Math.round(availH)} mm frame, so it is fitted rather than cut.`,
          timeout: 6000,
        },
      }));
    } catch { /* toast is best-effort */ }
  }
  const cut = simplified.before - simplified.after;
  if (cut > 0) {
    try {
      window.dispatchEvent(new CustomEvent("obs-toast", {
        detail: {
          kind: "info",
          message:
            `Placed ${layout.name}: ${simplified.before} line segments simplified to `
            + `${simplified.after} (${simplified.mergedRuns} collinear runs merged, `
            + `${simplified.droppedShort} shorter than 0.1 mm on paper dropped).`,
          timeout: 6000,
        },
      }));
    } catch { /* toast is best-effort */ }
  }
  render();
}

async function addSelectedViewport(): Promise<void> {
  if (!currentSheetId || !viewPicker) return;
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  let viewId = viewPicker.value;
  if (!viewId) { uiAlert("No views available. Open the Views panel first."); return; }
  // A saved schedule with no view yet: create its schedule view now
  // (1:1 paper table), then place it like any schedule view.
  if (viewId.startsWith("schedule-def:")) {
    const scheduleId = viewId.slice("schedule-def:".length);
    const sch = listSavedSchedules().find((x) => x.id === scheduleId);
    if (!sch) { uiAlert("That saved schedule no longer exists."); return; }
    const created = createView("schedule", sch.name);
    updateView(created.id, { schedule: { scheduleId }, scale: 1 });
    viewId = created.id;
  }
  const viewDef = getView(viewId);
  if (!viewDef) return;

  const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
  const isSchedule = viewDef.kind === "schedule";
  const isLegend = viewDef.kind === "legend";
  // Every stored kind maps to its own viewport type (Batch 3 Wave 1:
  // detail/drafting no longer fall through to "3d").
  const viewType: SheetViewport["viewType"] =
    (viewDef.kind === "plan" || viewDef.kind === "rcp") ? "plan"
    : viewDef.kind === "section" ? "section"
    : viewDef.kind === "elevation" ? "elevation"
    : isSchedule ? "schedule"
    : isLegend ? "legend"
    : viewDef.kind === "detail" ? "detail"
    : viewDef.kind === "drafting" ? "drafting"
    : "3d";

  // A legend is a paper-space table: place it at 1:1 (fitMode scale,
  // so content-fitting cannot shrink its text) sized from the table
  // it will draw, mirroring the schedule special-case below. Rows are
  // resolved against this sheet once placed; the size estimate uses
  // the rows visible now and the viewport stays resizeable.
  const legendSize = isLegend
    ? keynoteLegendSize(keynoteRowsForLegend(viewDef).length)
    : null;

  // A model view sits on exactly one sheet (Batch 6 Wave 2, enforced by
  // the store); legends and schedules may repeat. Name the sheet/detail
  // that already holds it instead of stacking a second copy.
  if (!viewportViewCanRepeat(viewType) && findViewPlacement(viewId)) {
    uiAlert(duplicatePlacementMessage(viewDef.name, viewId));
    return;
  }

  // The viewport takes the paper size the view actually needs at its own
  // scale: a legend keeps its table size, a schedule its true table size,
  // and a plan/section/elevation its drawing extent. The old fixed
  // 400 x 280 mm was larger than two A1 viewports could be, so a second
  // view could never fit beside the first.
  const area = { width: sizeMm.w, height: sizeMm.h };
  let sceneExtent: { w: number; h: number } | null = null;
  try {
    const scene = await getSceneForView(viewDef);
    // Non-finite scene bounds (seeded Section A-A: bounds X is NaN)
    // size like an empty view; a NaN extent would store an invisible,
    // unselectable viewport.
    const extentW = scene.bounds.maxX - scene.bounds.minX;
    const extentH = scene.bounds.maxZ - scene.bounds.minZ;
    sceneExtent = {
      w: Number.isFinite(extentW) ? Math.max(0, extentW) : 0,
      h: Number.isFinite(extentH) ? Math.max(0, extentH) : 0,
    };
  } catch { sceneExtent = null; }
  const scheduleSize = isSchedule && sceneExtent
    ? {
        w: Math.min(Math.max(60, Math.ceil(sceneExtent.w * 1000) + 8), sizeMm.w - 40),
        h: Math.min(Math.max(40, Math.ceil(sceneExtent.h * 1000) + 8), sizeMm.h - 60),
      }
    : null;
  const extentSize = viewportSizeForExtent(sceneExtent, parseScale(viewDef.scale), area);
  const vpW = legendSize
    ? Math.min(legendSize.widthMm + 8, sizeMm.w - 40)
    : isSchedule && scheduleSize ? scheduleSize.w : extentSize.w;
  const vpH = legendSize
    ? Math.min(legendSize.heightMm + 8, sizeMm.h - 60)
    : isSchedule && scheduleSize ? scheduleSize.h : extentSize.h;
  // First free spot instead of a 15 mm cascade: the old cascade put a
  // 400 x 280 mm viewport almost exactly on the one before it.
  const spot = findFreeViewportSpot(
    sheet.viewports.map((v) => ({ x: v.x, y: v.y, w: v.width, h: v.height })),
    { w: vpW, h: vpH },
    { width: sizeMm.w, height: sizeMm.h },
  );
  if (!spot.placed) {
    uiAlert(
      `No free area on ${sheet.number} ${sheet.name} is large enough for "${viewDef.name}" ` +
      `at ${Math.round(vpW)} x ${Math.round(vpH)} mm, so it was placed on top of another viewport. ` +
      `Drag it into place, or remove a viewport first.`,
    );
  }

  const before = cloneSheet(sheet);
  const placedVp = addViewport(currentSheetId, {
    viewId,
    viewType,
    x: spot.x,
    y: spot.y,
    width: vpW,
    height: vpH,
    scale: isSchedule || isLegend ? "1:1" : "1:" + viewDef.scale,
    // Paper-space tables print at true size: content-fit would
    // rescale schedule/legend text to fill the viewport.
    ...(isLegend || isSchedule ? { fitMode: "scale" as const } : {}),
    title: viewDef.name,
  });
  if (!placedVp) {
    uiAlert(duplicatePlacementMessage(viewDef.name, viewId));
    render();
    return;
  }
  selectedVpId = placedVp.id;
  if (isSchedule) {
    // Fit the viewport to the table's true paper size (scene units are mm/1000).
    void getSceneForView(viewDef).then((scene) => {
      const sh = getSheet(currentSheetId!);
      if (!sh) return;
      const vp2 = sh.viewports[sh.viewports.length - 1];
      if (!vp2 || vp2.viewId !== viewDef.id) return;
      const wMm = Math.ceil((scene.bounds.maxX - scene.bounds.minX) * 1000) + 8;
      const hMm = Math.ceil((scene.bounds.maxZ - scene.bounds.minZ) * 1000) + 8;
      vp2.width = Math.min(Math.max(60, wMm), sizeMm.w - 40);
      vp2.height = Math.min(Math.max(40, hMm), sizeMm.h - 60);
      updateSheet(currentSheetId!, {});
      const after = getSheet(currentSheetId!);
      pushSheetChange("Add viewport", before, after ? cloneSheet(after) : null);
      render();
    }).catch(() => { /* placeholder scene already renders */ });
  } else {
    const after = getSheet(currentSheetId);
    pushSheetChange("Add viewport", before, after ? cloneSheet(after) : null);
  }
  render();
}

async function exportSheet(): Promise<void> {
  if (!currentSheetId) { uiAlert("No sheet selected."); return; }
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  if (sheet.placeholder) {
    const ok = await confirmDialog(
      "Placeholder sheet",
      `${sheet.number} ${sheet.name} is a placeholder. Export it anyway, marked PLACEHOLDER?`,
    );
    if (!ok) return;
  }
  // Compose through sheet-composer (Batch 6 Wave 4), never by
  // serializing the live DOM: guides, selection handles, guide grid
  // and cloud-capture previews are screen furniture and must not
  // reach the issued SVG — and the composer is the same geometry the
  // PDF prints.
  await exportSheetSvg(sheet.id);
}

export function setSheets2dPanelVisible(on: boolean): void {
  visible = on;
  if (!panel) return;
  panel.style.display = visible ? "flex" : "none";
  if (visible) render();
}
export function toggleSheets2dPanel(): void {
  setSheets2dPanelVisible(!visible);
}
export function isSheets2dPanelVisible(): boolean { return visible; }
export function openSheets2dPanel(): void {
  setSheets2dPanelVisible(true);
}
export function closeSheets2dPanel(): void {
  setSheets2dPanelVisible(false);
}
