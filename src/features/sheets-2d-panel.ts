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
  updateTitleblock,
} from "../modules/sheets/sheets";
import { listViews, getView } from "../modules/views/store";
import { generateSceneForView } from "../modules/views/generators/index";
import { renderSceneToSvg } from "../modules/views/renderers/svg";
import { buildAnnotationLayer } from "../modules/views/annotation-layer";
import { withAnnotationLayer } from "../modules/views/scene-annotation-merge";
import { emptyScene, type Scene2D } from "../modules/views/scene";
import { computeViewportTransform, parseScale } from "../modules/views/sheet-layout";
import {
  findFreeViewportSpot, viewportSizeForExtent, resizeViewportRect, type ResizeCorner,
} from "../modules/sheets/sheet-placement";
import {
  northArrowPlacement, northArrowSvg, scaleBarLayout,
  scaleBarSvg, titleblockRows, viewTitleText, viewportCaptionY,
} from "../modules/sheets/sheet-furniture";
import { downloadSingleSheetPdf, exportAllSheetsToPdf } from "../modules/export/sheet-pdf";
import type { ViewDef } from "../modules/views/types";
import type { SheetDef, SheetViewport } from "../modules/projects/types";
import { getElements, getGrids, getLevels } from "./authoring";
import { validateNativeModel, summarizeDiagnostics } from "../modules/native-bim/model-validation";
import { validateDocumentationSet, summarizeDocumentationDiagnostics } from "../modules/native-bim/documentation-validation";
import { uiAlert } from "../core/notify";
import { confirmDialog, promptLine, openFormModal } from "./form-modal";
import { pushSheetChange, pushTitleblockChange } from "../modules/sheets/sheet-undo";
import { exportSheetToPdf } from "../modules/export/sheet-pdf";
import type { SheetAnnotation } from "../modules/sheets/sheets";
import { getNorthState, onNorthChanged } from "../modules/north/north";
import {
  onRevisionStoreChange, listAllRevisions, addRevisionRecord,
  addRevisionCloudDef, listCloudsForSheet, updateCloudDef, removeCloudDef,
  type DeltaCorner,
} from "../modules/revisions/model";
import { sheetCloudDrawList } from "../modules/revisions/cloud-renderer";
import { onAnnotationChange } from "../modules/views/annotation-store";
import { keynoteRowsForLegend } from "../modules/views/generators/legend";
import { keynoteLegendSize } from "../modules/keynotes/legend-scene";

const SVG_NS = "http://www.w3.org/2000/svg";
const PANEL_ID = "obs-sheets-2d-panel";

let panel: HTMLDivElement | null = null;
let sheetListEl: HTMLDivElement | null = null;
let canvasHost: HTMLDivElement | null = null;
let viewPicker: HTMLSelectElement | null = null;
let fitSelect: HTMLSelectElement | null = null;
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
 * the latest visible revision, creating Revision 1 only after
 * asking — the same honesty as view cloud placement.
 */
async function beginSheetCloud(): Promise<void> {
  if (!currentSheetId) { uiAlert("No sheet selected."); return; }
  const visibleRevs = listAllRevisions().filter((r) => r.visible !== false);
  if (!visibleRevs.length) {
    const ok = await confirmDialog(
      "Revision cloud", "No revisions defined. Create Revision 1 now?",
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
      `Revision ${active.sequence} cloud placed on this sheet. `
      + "It prints in SVG/PDF; Cloud Delta moves its tag.";
  }
  render();
}

/** Edit the active sheet's titleblock fields (the same TitleblockDef the exports render). */
async function editTitleblock(): Promise<void> {
  if (!currentSheetId) { uiAlert("No sheet selected."); return; }
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  const tb = listTitleblocks().find((t) => t.id === sheet.titleblockId);
  if (!tb) { uiAlert("This sheet has no titleblock."); return; }
  // Every sheet is created with the same titleblock (titleblocks[0]) and
  // there is no per-sheet titleblock assignment UI, so editing these
  // fields changes every sheet that shares it — say so in the dialog
  // instead of implying the edit is local to this sheet.
  const sharing = listSheets().filter((s) => s.titleblockId === tb.id).length;
  const values = await openFormModal({
    title: "Edit Titleblock",
    subtitle:
      sheet.number + " - " + sheet.name +
      ` · shared titleblock — applies to all sheets using it (${sharing} sheet${sharing === 1 ? "" : "s"})`,
    fields: tb.fields.map((f) => ({
      kind: "text" as const,
      key: f.key,
      label: f.label,
      default: f.value,
    })),
    submitLabel: "Apply",
  });
  if (!values) return;
  const beforeTb = cloneTitleblock(tb);
  const afterTb = cloneTitleblock(tb);
  for (const f of afterTb.fields) {
    if (typeof values[f.key] === "string") f.value = values[f.key];
  }
  updateTitleblock(tb.id, { fields: afterTb.fields });
  pushTitleblockChange("Edit titleblock", beforeTb, afterTb);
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

export function setupSheets2dPanel(): void {
  bootSheetsStore(); // hydrate sheets + default titleblock (idempotent)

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
  const newSheetBtn = mkBtn("+ Sheet", () => {
    const s = createSheet();
    pushSheetChange("Create sheet", null, s);
    currentSheetId = s.id;
    selectedVpId = null;
    render();
  });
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

  const exportBtn = mkBtn("Export SVG", () => exportSheet());

  /**
   * A sheet with no viewport and no note exports a blank page, and a blank page
   * that looks deliberate is worse than a refusal that says what is missing.
   */
  const sheetContentState = (sheetId: string): { empty: boolean; label: string } => {
    const sh = getSheet(sheetId);
    if (!sh) return { empty: true, label: "that sheet" };
    const content = (sh.viewports?.length ?? 0) + (sh.annotations?.length ?? 0);
    return { empty: content === 0, label: `${sh.number} ${sh.name}` };
  };

  const pdfBtn = mkBtn("Export PDF", () => {
    if (!currentSheetId) { uiAlert("No sheet selected."); return; }
    const state = sheetContentState(currentSheetId);
    if (state.empty) {
      uiAlert(`${state.label} has nothing on it - add a viewport or a note before exporting, or the PDF is a blank sheet.`);
      return;
    }
    void downloadSingleSheetPdf(currentSheetId).catch((err) => {
      console.error("[sheets-2d] PDF export failed", err);
      uiAlert("PDF export failed: " + (err && err.message ? err.message : err));
    });
  });

  const pdfAllBtn = mkBtn("PDF All", () => {
    const sheets = listSheets();
    if (!sheets.length) { uiAlert("No sheets to export."); return; }
    const empty = sheets.filter((sh) => sheetContentState(sh.id).empty);
    const filled = sheets.filter((sh) => !sheetContentState(sh.id).empty);
    const names = (list: typeof sheets) => list.map((sh) => `${sh.number} ${sh.name}`).join(", ");
    // One skipped sheet is "nothing on it"; several are "nothing on them". The
    // message named a list, so it has to agree with the list's length.
    const none = (n: number) => (n === 1 ? "nothing on it" : "nothing on them");
    if (!filled.length) {
      uiAlert(`Nothing to export - ${names(empty)} ${empty.length === 1 ? "has" : "have"} ${none(empty.length)}.`);
      return;
    }
    void exportAllSheetsToPdf(filled, "open-bim-studio-sheets.pdf")
      .then(() => {
        if (empty.length) uiAlert(`Exported ${filled.length} sheet(s). Skipped ${names(empty)}: ${none(empty.length)}.`);
      })
      .catch((err) => {
        console.error("[sheets-2d] batch PDF failed", err);
        uiAlert("Batch PDF failed: " + (err && err.message ? err.message : err));
      });
  });

  // Print: renders the same PDF the export produces and hands it to the
  // browser's print preview — one code path, no re-implemented plotting.
  const printBtn = mkBtn("Print", () => {
    if (!currentSheetId) { uiAlert("No sheet selected."); return; }
    void exportSheetToPdf(currentSheetId).then((bytes) => {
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




  const closeBtn = mkBtn("Close", () => toggleSheets2dPanel());

  header.append(title, viewPicker, fitSelect, addVpBtn, newSheetBtn, delSheetBtn, delVpBtn, addNoteBtn, delNoteBtn, cloudBtn, cloudDeltaBtn, cloudDelBtn, tbBtn, qaBtn, exportBtn, pdfBtn, pdfAllBtn, printBtn, closeBtn);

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
    document.createTextNode("Click a viewport to select. Drag to move."),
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

  (ctx.features as any).sheets2dPanel = {
    open: () => { visible = true; if (panel) panel.style.display = "flex"; render(); },
    close: () => { visible = false; if (panel) panel.style.display = "none"; },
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
  // The fit control follows the selection: it only means something for a viewport.
  if (fitSelect) {
    const selSheet = sheets.find((s) => s.id === currentSheetId) ?? null;
    const selVp = selSheet?.viewports.find((v) => v.id === selectedVpId) ?? null;
    fitSelect.disabled = !selVp;
    fitSelect.value = selVp?.fitMode === "scale" ? "scale" : "content";
  }

  // View picker options
  const views = listViews();
  const prevPickerValue = viewPicker.value;
  viewPicker.innerHTML = "";
  if (!views.length) {
    const opt = document.createElement("option");
    opt.textContent = "(no views - open the Views panel first)";
    opt.value = "";
    viewPicker.appendChild(opt);
  } else {
    for (const v of views) {
      const opt = document.createElement("option");
      opt.value = v.id;
      opt.textContent = v.name + "  (" + v.kind + ")";
      viewPicker.appendChild(opt);
    }
    viewPicker.value = views.some((v) => v.id === prevPickerValue) ? prevPickerValue : views[0].id;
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
      const active = s.id === currentSheetId;
      row.style.cssText =
        "padding:8px 10px;cursor:pointer;border-bottom:1px solid #1a1d27;" +
        (active ? "background:#16233a;color:#38bdf8;" : "color:#cbd5e1;");
      row.textContent = s.number + " - " + s.name;
      row.onclick = () => { currentSheetId = s.id; selectedVpId = null; render(); };
      sheetListEl.appendChild(row);
    }
  }
  if (!currentSheetId && sheets.length) currentSheetId = sheets[0].id;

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

  const border = document.createElementNS(SVG_NS, "rect");
  border.setAttribute("x", "6");
  border.setAttribute("y", "6");
  border.setAttribute("width", String(sheetWmm - 12));
  border.setAttribute("height", String(sheetHmm - 12));
  border.setAttribute("fill", "none");
  border.setAttribute("stroke", "#111827");
  border.setAttribute("stroke-width", "0.4");
  svg.appendChild(border);

  // Titleblock
  const tbW = Math.min(180, sheetWmm * 0.28);
  const tbH = 40;
  const tbX = sheetWmm - 6 - tbW;
  const tbY = sheetHmm - 6 - tbH;
  const tb = document.createElementNS(SVG_NS, "rect");
  tb.setAttribute("x", String(tbX));
  tb.setAttribute("y", String(tbY));
  tb.setAttribute("width", String(tbW));
  tb.setAttribute("height", String(tbH));
  tb.setAttribute("fill", "#f8fafc");
  tb.setAttribute("stroke", "#111827");
  tb.setAttribute("stroke-width", "0.3");
  svg.appendChild(tb);

  // North arrow — top-right inside the border, same placement as the exports
  const trueNorthAngle = getNorthState().trueNorthAngle;
  const na = northArrowPlacement(sheetWmm, sheetHmm, 6, 8, sheet.viewports, trueNorthAngle);
  if (na.visible) {
    const naG = document.createElementNS(SVG_NS, "g");
    naG.innerHTML = northArrowSvg(na.cx, na.cy, 8, trueNorthAngle);
    svg.appendChild(naG);
  }

  const addText = (x: number, y: number, text: string, size: number, weight: number, color: string) => {
    const t = document.createElementNS(SVG_NS, "text");
    t.setAttribute("x", String(x));
    t.setAttribute("y", String(y));
    t.setAttribute("font-family", "Arial, system-ui, sans-serif");
    t.setAttribute("font-size", String(size));
    t.setAttribute("font-weight", String(weight));
    t.setAttribute("fill", color);
    t.textContent = text;
    svg.appendChild(t);
  };
  addText(tbX + 3, tbY + 8, "Sheet: " + sheet.number, 5, 700, "#111827");
  addText(tbX + 3, tbY + 15, sheet.name, 4, 400, "#111827");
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

  // Real titleblock fields — same source of truth as the SVG / PDF exports
  const tbDef = listTitleblocks().find((t) => t.id === sheet.titleblockId);
  const rows = titleblockRows(
    tbDef, sheet, new Date().toISOString().slice(0, 10),
    sheet.viewports.map((v) => v.scale),
    drawn.map((d) => d.drawnScale),
  );
  const priority = ["scale", "date", "rev", "drawn", "checked"];
  const picked = rows
    .filter((r) => r.label.trim().toLowerCase() !== "project")
    .sort((a, b) => {
      const ai = priority.indexOf(a.label.trim().toLowerCase());
      const bi = priority.indexOf(b.label.trim().toLowerCase());
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    })
    .slice(0, 3);
  picked.forEach((r, i) => {
    addText(tbX + 3, tbY + 22 + i * 6, r.label + ": " + r.value, 3.5, 400, "#475569");
  });
  addText(tbX + 3, tbY + 34, "Open BIM Studio", 3, 400, "#94a3b8");

  // Draw viewports
  for (const d of drawn) {
    if (!d.viewDef) {
      drawMissingViewport(svg, d.vp);
      continue;
    }
    drawViewport(svg, sheet, d.vp, d.viewDef, d.scene);
  }

  // Sheet-level notes (SheetDef.annotations) — same source the exports render.
  for (const ann of sheet.annotations ?? []) {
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

  // Sheet-bound revision clouds (Batch 5 Wave 4): the shared draw
  // list, so panel, SVG and PDF print the same scallops and delta.
  {
    const seqById = new Map(listAllRevisions().map((r) => [r.id, r.sequence]));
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
      seq.textContent = String(drawn.sequence);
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

  canvasHost.appendChild(svg);
  installDragHandler(svg, sheet, sheetWmm);

  if (statusEl && !sheetCloudCapture) {
    statusEl.textContent =
      sheet.viewports.length + " viewport(s) - " +
      sheet.size + " " + sheet.orientation + " - " +
      sheetWmm + "x" + sheetHmm + " mm";
  }
}

function drawMissingViewport(svg: SVGSVGElement, vp: SheetViewport): void {
  const rect = document.createElementNS(SVG_NS, "rect");
  rect.setAttribute("x", String(vp.x));
  rect.setAttribute("y", String(vp.y));
  rect.setAttribute("width", String(vp.width));
  rect.setAttribute("height", String(vp.height));
  rect.setAttribute("fill", "#fee2e2");
  rect.setAttribute("stroke", "#ef4444");
  rect.setAttribute("stroke-width", "0.4");
  rect.setAttribute("stroke-dasharray", "2 1");
  svg.appendChild(rect);

  const t = document.createElementNS(SVG_NS, "text");
  t.setAttribute("x", String(vp.x + vp.width / 2));
  t.setAttribute("y", String(vp.y + vp.height / 2));
  t.setAttribute("text-anchor", "middle");
  t.setAttribute("font-size", "4");
  t.setAttribute("fill", "#991b1b");
  t.setAttribute("font-family", "system-ui, sans-serif");
  t.textContent = "View missing: " + vp.viewId;
  svg.appendChild(t);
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

  const clipId = "clip-" + vp.id.replace(/[^a-z0-9-]/gi, "_");
  const clipPath = document.createElementNS(SVG_NS, "clipPath");
  clipPath.setAttribute("id", clipId);
  const clipRect = document.createElementNS(SVG_NS, "rect");
  clipRect.setAttribute("x", String(tf.x));
  clipRect.setAttribute("y", String(tf.y));
  clipRect.setAttribute("width", String(tf.widthMm));
  clipRect.setAttribute("height", String(tf.heightMm));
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
  const clipWrap = document.createElementNS(SVG_NS, "g");
  clipWrap.setAttribute("clip-path", "url(#" + clipId + ")");
  clipWrap.appendChild(inner);
  svg.appendChild(clipWrap);

  const borderRect = document.createElementNS(SVG_NS, "rect");
  borderRect.setAttribute("x", String(tf.x));
  borderRect.setAttribute("y", String(tf.y));
  borderRect.setAttribute("width", String(tf.widthMm));
  borderRect.setAttribute("height", String(tf.heightMm));
  borderRect.setAttribute("fill", "none");
  borderRect.setAttribute("stroke", selectedVpId === vp.id ? "#38bdf8" : "#334155");
  borderRect.setAttribute("stroke-width", selectedVpId === vp.id ? "0.8" : "0.3");
  borderRect.setAttribute("data-viewport-border", vp.id);
  svg.appendChild(borderRect);

  // Corner handles on the selected viewport: dragging one resizes it. A
  // viewport used to keep the size it was created at, with no way to change
  // it after placement.
  if (selectedVpId === vp.id) {
    const handle = Math.min(6, Math.max(3, Math.min(tf.widthMm, tf.heightMm) * 0.04));
    const corners: Array<[ResizeCorner, number, number]> = [
      ["nw", tf.x, tf.y],
      ["ne", tf.x + tf.widthMm, tf.y],
      ["sw", tf.x, tf.y + tf.heightMm],
      ["se", tf.x + tf.widthMm, tf.y + tf.heightMm],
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
  const sheetHmm = getSheetSizeMm(sheet.size, sheet.orientation).h;
  const caption = viewportCaptionY(vp.y + vp.height, sheetHmm - 7);
  const capText = document.createElementNS(SVG_NS, "text");
  capText.setAttribute("x", String(tf.x));
  capText.setAttribute("y", String(caption.titleY));
  capText.setAttribute("font-size", "3");
  capText.setAttribute("font-weight", "600");
  capText.setAttribute("fill", "#334155");
  capText.setAttribute("font-family", "system-ui, sans-serif");
  capText.textContent = viewTitleText(vp, viewDef.name, tf.scaleDenom);
  svg.appendChild(capText);
  if (vp.viewType !== "schedule") {
    const layout = scaleBarLayout(tf.scaleDenom);
    if (vp.width >= layout.barLengthMm + 2 && caption.barBaselineY < sheetHmm - 7) {
      const barG = document.createElementNS(SVG_NS, "g");
      barG.innerHTML = scaleBarSvg(tf.x + 2, caption.barBaselineY, layout);
      svg.appendChild(barG);
    }
  }
}

async function getSceneForView(viewDef: ViewDef): Promise<Scene2D> {
  const now = Date.now();
  const cached = sceneCache.get(viewDef.id);
  if (cached && now - cached.at < 15000) return cached.scene;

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
    const parent = target.parentElement as Element | null;
    const innerId = parent && parent.getAttribute ? parent.getAttribute("data-viewport-id") : null;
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
    const annEl = target.closest("[data-ann-id]");
    const annId = annEl ? annEl.getAttribute("data-ann-id") : null;
    if (!annId || !currentSheetId) return;
    void editSheetNoteText(currentSheetId, annId);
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

function onDragMove(ev: MouseEvent): void {
  if (!drag || !currentSheetId) return;
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  const dx = (ev.clientX - drag.startMouseX) * drag.sheetMmPerPx;
  const dy = (ev.clientY - drag.startMouseY) * drag.sheetMmPerPx;
  if (drag.vpId && drag.mode === "resize" && drag.corner) {
    const vp = sheet.viewports.find((v) => v.id === drag!.vpId);
    if (!vp) return;
    const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
    const next = resizeViewportRect(
      { x: drag.startVpX, y: drag.startVpY, w: drag.startW, h: drag.startH },
      drag.corner,
      dx,
      dy,
      { minW: 20, minH: 20, maxW: sizeMm.w - 40, maxH: sizeMm.h - 40 },
    );
    vp.x = next.x;
    vp.y = next.y;
    vp.width = next.w;
    vp.height = next.h;
  } else if (drag.vpId) {
    const vp = sheet.viewports.find((v) => v.id === drag!.vpId);
    if (!vp) return;
    vp.x = Math.round((drag.startVpX + dx) * 10) / 10;
    vp.y = Math.round((drag.startVpY + dy) * 10) / 10;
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

async function addSelectedViewport(): Promise<void> {
  if (!currentSheetId || !viewPicker) return;
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  const viewId = viewPicker.value;
  if (!viewId) { uiAlert("No views available. Open the Views panel first."); return; }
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

  // A view can be on a sheet once. Placing it again used to add a second
  // viewport on top of the first, which reads as "nothing happened" and
  // leaves two captions stacked on the sheet.
  const already = sheet.viewports.find((v) => v.viewId === viewId);
  if (already) {
    const where = already.detailNumber ? ` as detail ${already.detailNumber}` : "";
    uiAlert(
      `"${viewDef.name}" is already on ${sheet.number} ${sheet.name}${where}. ` +
      `A view can be placed on a sheet once - remove that viewport first, or place the view on another sheet.`,
    );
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
    sceneExtent = {
      w: Math.max(0, scene.bounds.maxX - scene.bounds.minX),
      h: Math.max(0, scene.bounds.maxZ - scene.bounds.minZ),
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
  addViewport(currentSheetId, {
    viewId,
    viewType,
    x: spot.x,
    y: spot.y,
    width: vpW,
    height: vpH,
    scale: isSchedule || isLegend ? "1:1" : "1:" + viewDef.scale,
    ...(isLegend ? { fitMode: "scale" as const } : {}),
    title: viewDef.name,
  });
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

function exportSheet(): void {
  if (!currentSheetId || !canvasHost) return;
  const sheet = getSheet(currentSheetId);
  if (!sheet) return;
  const svgEl = canvasHost.querySelector("svg");
  if (!svgEl) { uiAlert("Nothing to export."); return; }
  const xml = new XMLSerializer().serializeToString(svgEl);
  const blob = new Blob(
    ["<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" + xml],
    { type: "image/svg+xml" },
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = sheet.number.replace(/[^a-z0-9-]/gi, "_") + ".svg";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

export function toggleSheets2dPanel(): void {
  visible = !visible;
  if (!panel) return;
  panel.style.display = visible ? "flex" : "none";
  if (visible) render();
}
export function isSheets2dPanelVisible(): boolean { return visible; }
export function openSheets2dPanel(): void {
  visible = true;
  if (panel) { panel.style.display = "flex"; render(); }
}
