/**
 * Schedules panel v3.
 *
 * Adds to v2:
 *   • "My schedules" picker — user-saved definitions
 *   • Save / Save As / Duplicate / Delete actions
 *   • "New schedule" dialog — one category, several (multi-category),
 *     or all elements, ticked from the catalog grouped by discipline
 *   • Fields dialog — add/remove/reorder/rename columns, including
 *     arbitrary parameter fields ("param:<name>") present on the
 *     elements in scope or typed by name, plus per-column format
 *     (decimals, unit label, prefix/suffix, sheet width, alignment,
 *     hidden)
 *   • Schedule editor dialog (Batch 7 Wave 2) — row filters,
 *     multi-key sort, grouping levels, calculated (formula) fields
 *     and conditional formatting, all written into the definition
 *   • Place on sheet (Batch 7 Wave 4) — sheet picker (existing or
 *     new sheet), viewport sized to the true table at 1:1, split
 *     into continuation parts, CSV/Excel export of the run, image
 *     column thumbnails
 *   • Template gallery (unchanged)
 *   • Snapshot diff (unchanged)
 */
import { escapeHtml } from "../core/html-escape";
import { ctx } from "../core/context";
import {
  BUILT_IN_TEMPLATES,
  cloneTemplate,
  getTemplate,
} from "../modules/schedules/schedule-templates";
import {
  clearIfcScheduleCache,
  listScheduleParameterNames,
  runSchedule,
} from "../modules/schedules/schedule-generator";
import {
  addScheduleColumn,
  isParamColumnKey,
  makeParamColumn,
  moveScheduleColumn,
  paramNameFromKey,
  removeScheduleColumn,
  renameScheduleColumn,
} from "../modules/schedules/schedule-fields";
import {
  listSavedSchedules,
  getSavedSchedule,
  saveSchedule,
  deleteSchedule,
  duplicateSchedule,
  exportSchedules,
  importSchedules,
  type StoredSchedule,
} from "../modules/schedules/schedule-store";
import {
  buildSchedule,
  listColumnTemplates,
  type ScheduleSpec,
} from "../modules/schedules/schedule-builder";
import { CATEGORY_CATALOG, listDisciplines } from "../modules/schedules/schedule-catalog";
import {
  takeSnapshot,
  listSnapshots,
  diffAgainstSnapshot,
  deleteSnapshot,
  summarizeDiff,
  type ScheduleDiff,
} from "../modules/schedules/schedule-diff";
import type {
  ScheduleDefinition,
  ScheduleRun,
  ScheduleRow,
  ScheduleColumn,
  ConditionalRule,
  GroupLevel,
  ScheduleFilter,
  SortKey,
} from "../modules/schedules/schedule-types";
import {
  CONDITION_OPERATORS,
  CONDITION_OPERATOR_LABELS,
  conditionalCellStyle,
  makeCalculatedColumn,
  parseScheduleColor,
} from "../modules/schedules/schedule-editor";
import { uiAlert } from "../core/notify";
import { register as registerService } from "../core/services";
import { listViews, createView, updateView, getView as getViewDef } from "../modules/views/store";
import {
  listSheets, createSheet, addViewport, getSheetSizeMm,
} from "../modules/sheets/sheets";
import { findFreeViewportSpot } from "../modules/sheets/sheet-placement";
import {
  layoutScheduleTable, SCHEDULE_TITLE_H_MM,
} from "../modules/schedules/schedule-sheet-layout";
import {
  countDataRows, planScheduleSplit, schedulePartTitle, sliceSchedulePart,
  type SchedulePartSpec,
} from "../modules/schedules/schedule-split";
import {
  scheduleExportFilename, scheduleRunToCsv, scheduleRunToXlsx,
} from "../modules/schedules/schedule-export";
import { isImageColumn, sanitizeImageRef } from "../modules/schedules/schedule-fields";
import { openSheets2dPanel } from "./sheets-2d-panel";
import { promptLine } from "./form-modal";
import { fmtDateTime, fmtTime } from "../core/region";
import { units } from "../core/units";
import { embeddedRowSummary, formatScheduleValue, scheduleColumnAlign, scheduleHeaderText, scheduleUnitsFromConfig } from "../modules/schedules/schedule-display";
import { nextSortForColumn, primarySortKey, resolveSortKeys } from "../modules/schedules/schedule-sort";
import {
  addKey,
  definitionKind,
  keyParameterForColumn,
  keyScheduleColumns,
  removeKey,
  renameKey,
  setKeyDrivenValue,
} from "../modules/schedules/schedule-keys";
import {
  applyAuthoredCellEdit,
  applySpatialCellEdit,
  cellEditability,
  elementMark,
} from "../modules/schedules/schedule-writeback";
import { getElements, runUndoable, rebuildAuthored } from "./authoring";
import { roomsStore } from "../modules/rooms/rooms";
import { history } from "./history";
import { ensureDefaultMaterials, findMaterial, listMaterials } from "../modules/materials/materials";
import { notifyModuleStateChanged } from "../modules/projects/module-state";

/* ═════════════════════════════════════════════════════════════════════════
   State
   ═════════════════════════════════════════════════════════════════════════ */
let currentDefinition: ScheduleDefinition = cloneTemplate(
  // Out-of-box default = the all-elements Quantity Takeoff (tpl-qto), NOT a
  // category-specific template. BUILT_IN_TEMPLATES[0] happens to be tpl-qto,
  // but name the template explicitly: the default must keep working even if
  // the template list is reordered. Previously this fell back to the Door
  // Schedule, so a fresh authoring session with one wall opened Schedules on
  // "0 rows" — the model's real quantities were one hidden dropdown away.
  getTemplate("tpl-qto") ?? BUILT_IN_TEMPLATES[0],
);
let currentRun: ScheduleRun | null = null;
let visibleColumns = new Set<string>();
let running = false;
let cancelHandle: { cancelled: boolean } | null = null;
let currentDiff: ScheduleDiff | null = null;

/**
 * Cheap staleness signal: how many authored elements are currently in the
 * scene. Regenerating on every panel open would be simplest, but a large IFC
 * model makes that visibly slow — so we remember the count at last run and
 * only regenerate when the authored model changed shape (element added or
 * removed, e.g. a door inserted into the wall re-cuts its volume).
 */
let lastRunAuthored = -1;
function authoredSignal(): number {
  try {
    let n = 0;
    ctx.world?.scene?.three?.traverse?.((o: { userData?: { elementId?: unknown } }) => {
      if (o?.userData?.elementId) n++;
    });
    return n;
  } catch {
    return -1;
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   DOM
   ═════════════════════════════════════════════════════════════════════════ */
const overlay = document.createElement("div");
overlay.className = "obs-schedules-overlay";
overlay.style.cssText =
  "position:fixed;inset:0;z-index:340;display:none;flex-direction:column;" +
  "background:var(--bg-base,#0b0d12);color:var(--text-primary,#e8eaf0);" +
  "font:13px system-ui,sans-serif;user-select:none";
overlay.addEventListener("mousedown", (e) => e.stopPropagation());

const header = document.createElement("div");
header.style.cssText =
  "display:flex;align-items:center;gap:8px;padding:8px 12px;" +
  "background:var(--bg-surface,#12141b);border-bottom:1px solid var(--border-default,#2a2e3a);" +
  "height:44px;flex:none;overflow-x:auto";

const controls = document.createElement("div");
controls.style.cssText =
  "display:flex;align-items:center;gap:10px;padding:6px 12px;" +
  "background:var(--bg-base,#0b0d12);border-bottom:1px solid var(--border-subtle,#1e2029);" +
  "height:42px;flex:none;overflow-x:auto;overflow-y:hidden";

const tableWrap = document.createElement("div");
tableWrap.style.cssText = "flex:1;overflow:auto;background:var(--bg-base,#0b0d12)";

const footer = document.createElement("div");
footer.style.cssText =
  "display:flex;align-items:center;gap:12px;padding:6px 12px;" +
  "background:var(--bg-surface,#12141b);border-top:1px solid var(--border-default,#2a2e3a);" +
  "height:32px;flex:none;font:11px system-ui";

const loading = document.createElement("div");
loading.style.cssText =
  "position:absolute;inset:0;display:none;align-items:center;justify-content:center;" +
  "flex-direction:column;gap:12px;background:rgba(11,13,18,0.85);color:#e8eaf0;z-index:10";
const loadingText = document.createElement("div");
loadingText.style.cssText = "font:14px system-ui";
loadingText.textContent = "Generating schedule…";
const loadingBar = document.createElement("div");
loadingBar.style.cssText =
  "width:300px;height:6px;background:#1e2029;border-radius:3px;overflow:hidden";
const loadingBarInner = document.createElement("div");
loadingBarInner.style.cssText =
  "height:100%;width:0%;background:#38bdf8;transition:width .15s";
loadingBar.appendChild(loadingBarInner);
const cancelBtn = document.createElement("button");
cancelBtn.textContent = "Cancel";
cancelBtn.style.cssText =
  "padding:6px 14px;background:rgba(239,68,68,0.13);color:#fca5a5;" +
  "border:1px solid #ef4444;border-radius:5px;cursor:pointer;font:12px system-ui";
cancelBtn.onclick = () => {
  if (cancelHandle) cancelHandle.cancelled = true;
};
loading.append(loadingText, loadingBar, cancelBtn);

const stage = document.createElement("div");
stage.style.cssText =
  "position:relative;flex:1;display:flex;flex-direction:column;overflow:hidden";
stage.append(tableWrap, loading);

/* ═════════════════════════════════════════════════════════════════════════
   Helpers
   ═════════════════════════════════════════════════════════════════════════ */
const btn = (label: string, onclick: () => void, primary = false) => {
  const b = document.createElement("button");
  b.textContent = label;
  b.style.cssText =
    `padding:6px 12px;border-radius:5px;cursor:pointer;font:12px system-ui;` +
    (primary
      ? "background:var(--accent,#38bdf8);color:#0b0d12;border:1px solid var(--accent,#38bdf8)"
      : "background:var(--bg-elevated,#181a23);color:var(--text-primary,#e8eaf0);border:1px solid var(--border-default,#2a2e3a)");
  b.onclick = (e) => {
    e.stopPropagation();
    onclick();
  };
  return b;
};

const divider = () => {
  const d = document.createElement("div");
  d.style.cssText = "width:1px;height:22px;background:var(--border-default,#2a2e3a);flex:none";
  return d;
};

/**
 * Persist the current definition when it is a saved schedule (a
 * sheet re-runs the stored definition, so an unpersisted edit would
 * print differently from the panel). Returns whether it persisted.
 */
function persistCurrentDefinition(): boolean {
  if (!listSavedSchedules().some((s) => s.id === currentDefinition.id)) return false;
  currentDefinition = saveSchedule(currentDefinition);
  return true;
}

/** Saved key schedules governing key-assignment cells in this panel. */
function savedKeyDefs(): ScheduleDefinition[] {
  return listSavedSchedules().filter((d) => definitionKind(d) === "key");
}

const DIALOG_INP =
  "box-sizing:border-box;padding:5px 8px;background:var(--bg-inset,#0e1017);" +
  "border:1px solid var(--border-default,#2a2e3a);border-radius:5px;" +
  "color:var(--text-primary,#e8eaf0);font:12px system-ui";

/** Modal shell shared by the Wave-3 dialogs (keys / embedded). */
function dialogShell(title: string, width = 560): {
  back: HTMLDivElement;
  card: HTMLDivElement;
} {
  const back = document.createElement("div");
  back.style.cssText =
    "position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.65);" +
    "display:flex;align-items:center;justify-content:center";
  back.onmousedown = (e) => {
    if (e.target === back) back.remove();
  };
  const card = document.createElement("div");
  card.style.cssText =
    "background:var(--bg-floating,#1c1e28);border:1px solid var(--border-default,#2a2e3a);" +
    `border-radius:10px;padding:16px;width:${width}px;max-width:94vw;max-height:88vh;overflow:auto;` +
    "color:var(--text-primary,#e8eaf0);font:12px system-ui";
  const t = document.createElement("div");
  t.textContent = title;
  t.style.cssText = "font:700 14px system-ui;margin-bottom:8px";
  card.appendChild(t);
  back.appendChild(card);
  document.body.appendChild(back);
  return { back, card };
}

function dialogNote(text: string): HTMLDivElement {
  const note = document.createElement("div");
  note.textContent = text;
  note.style.cssText =
    "color:var(--text-secondary,#a0a6b5);line-height:1.55;margin-bottom:12px";
  return note;
}

function dialogActions(
  back: HTMLDivElement,
  applyLabel: string,
  onApply: () => void,
): HTMLDivElement {
  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;gap:8px;justify-content:flex-end;margin-top:14px";
  const cancel = document.createElement("button");
  cancel.textContent = "Cancel";
  cancel.style.cssText =
    "padding:6px 14px;background:transparent;color:var(--text-secondary,#a0a6b5);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:5px;cursor:pointer;font:12px system-ui";
  cancel.onclick = () => back.remove();
  const apply = document.createElement("button");
  apply.textContent = applyLabel;
  apply.style.cssText =
    "padding:6px 14px;background:var(--accent,#38bdf8);color:#0b0d12;border:none;" +
    "border-radius:5px;cursor:pointer;font:600 12px system-ui";
  apply.onclick = onApply;
  actions.append(cancel, apply);
  return actions;
}

/* ═════════════════════════════════════════════════════════════════════════
   Header
   ═════════════════════════════════════════════════════════════════════════ */
function renderHeader(): void {
  header.innerHTML = "";

  const title = document.createElement("div");
  title.textContent = "📊 Schedules";
  title.style.cssText = "font:700 13px system-ui;white-space:nowrap";

  // My schedules dropdown (user-saved)
  const savedSel = document.createElement("select");
  savedSel.style.cssText =
    "padding:5px 9px;background:var(--bg-inset,#0e1017);border:1px solid var(--border-default,#2a2e3a);" +
    "border-radius:4px;color:var(--text-primary,#e8eaf0);font:12px system-ui;min-width:180px";
  const saved = listSavedSchedules();
  savedSel.innerHTML =
    `<option value="">— My schedules (${saved.length}) —</option>` +
    saved.map((s) => `<option value="${s.id}">${s.name}</option>`).join("");
  savedSel.value = saved.some((s) => s.id === currentDefinition.id) ? currentDefinition.id : "";
  savedSel.onchange = () => {
    const s = savedSel.value ? getSavedSchedule(savedSel.value) : null;
    if (!s) return;
    currentDefinition = s;
    visibleColumns = new Set(currentDefinition.columns.filter((c) => !c.hidden).map((c) => c.key));
    renderControls();
    void regenerate();
  };

  // Template gallery
  const tplSel = document.createElement("select");
  tplSel.style.cssText = savedSel.style.cssText;
  tplSel.innerHTML =
    `<option value="">— Templates (${BUILT_IN_TEMPLATES.length}) —</option>` +
    BUILT_IN_TEMPLATES.map((t) => `<option value="${t.id}">${t.name}</option>`).join("");
  tplSel.value = "";
  tplSel.onchange = () => {
    const tpl = getTemplate(tplSel.value);
    if (!tpl) return;
    currentDefinition = cloneTemplate(tpl);
    visibleColumns = new Set(currentDefinition.columns.filter((c) => !c.hidden).map((c) => c.key));
    renderControls();
    void regenerate();
  };

  const spacer = document.createElement("div");
  spacer.style.cssText = "flex:1";

  const runBtn = btn("⟳ Run", () => void regenerate(), true);
  const newBtn = btn("＋ New", () => openNewDialog());
  const saveBtn = btn("💾 Save", () => saveCurrent());
  const exportBtn = btn("⬇ Export", () => exportSavedSchedules());
  exportBtn.title = "Download all saved schedule definitions as JSON";
  const importBtn = btn("⬆ Import", () => importSavedSchedules());
  importBtn.title = "Import schedule definitions from a JSON file exported here";
  const snapshotBtn = btn("📷 Snapshot", takeSnapshotNow);
  const diffBtn = btn("⇄ Diff", showLatestDiff);
  const closeBtn = btn("✕", () => toggleSchedules());

  header.append(
    title, divider(),
    savedSel, tplSel,
    spacer,
    runBtn, newBtn, saveBtn, exportBtn, importBtn, snapshotBtn, diffBtn, closeBtn,
  );
}

/* ═════════════════════════════════════════════════════════════════════════
   New schedule dialog
   ═════════════════════════════════════════════════════════════════════════ */
function openNewDialog(): void {
  const back = document.createElement("div");
  back.style.cssText =
    "position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.65);" +
    "display:flex;align-items:center;justify-content:center";
  back.onmousedown = (e) => {
    if (e.target === back) back.remove();
  };

  const card = document.createElement("div");
  card.style.cssText =
    "background:var(--bg-floating,#1c1e28);border:1px solid var(--border-default,#2a2e3a);" +
    "border-radius:10px;padding:16px;width:520px;max-width:92vw;max-height:88vh;overflow:auto;" +
    "color:var(--text-primary,#e8eaf0);font:12px system-ui";

  const t = document.createElement("div");
  t.textContent = "New schedule";
  t.style.cssText = "font:700 14px system-ui;margin-bottom:12px";

  const INP =
    "width:100%;box-sizing:border-box;padding:5px 8px;background:var(--bg-inset,#0e1017);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:5px;" +
    "color:var(--text-primary,#e8eaf0);font:12px system-ui";

  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.placeholder = "e.g. Doors on Level 2";
  nameInput.style.cssText = INP;

  const nameLabel = document.createElement("label");
  nameLabel.textContent = "Name";
  nameLabel.style.cssText = "display:block;color:var(--text-secondary,#a0a6b5);margin-bottom:4px";

  // Schedule kind (Batch 7 Wave 3): standard rows, key rows driving
  // parameters, or a material takeoff aggregated per material.
  const kindLabel = document.createElement("label");
  kindLabel.textContent = "Kind";
  kindLabel.style.cssText = "display:block;color:var(--text-secondary,#a0a6b5);margin:12px 0 4px";
  const kindSel = document.createElement("select");
  kindSel.style.cssText = INP;
  kindSel.innerHTML =
    `<option value="standard">Standard schedule</option>` +
    `<option value="key">Key schedule — key rows drive parameters</option>` +
    `<option value="material">Material takeoff — one row per material</option>`;

  const keyBox = document.createElement("div");
  keyBox.style.cssText = "display:none;margin-top:8px";
  const keyParamInput = document.createElement("input");
  keyParamInput.type = "text";
  keyParamInput.placeholder = "Key parameter, e.g. DoorFinishKey";
  keyParamInput.style.cssText = INP;
  const drivenInput = document.createElement("input");
  drivenInput.type = "text";
  drivenInput.placeholder = "Driven parameters, comma-separated, e.g. Finish, FireRating";
  drivenInput.style.cssText = `${INP};margin-top:6px`;
  const keyHint = document.createElement("div");
  keyHint.textContent =
    "Elements reference a key through the key parameter (assign it from a schedule cell dropdown). " +
    "While assigned, driven parameters read from the key row. Add keys after creating, in Keys…";
  keyHint.style.cssText = "color:var(--text-tertiary,#6b7280);margin-top:6px;line-height:1.5";
  keyBox.append(keyParamInput, drivenInput, keyHint);

  const materialBox = document.createElement("div");
  materialBox.style.cssText = "display:none;margin-top:8px";
  const layersLabel = document.createElement("label");
  layersLabel.style.cssText = "display:flex;gap:8px;align-items:center;cursor:pointer";
  const layersBox = document.createElement("input");
  layersBox.type = "checkbox";
  const layersText = document.createElement("span");
  layersText.textContent = "Include wall-layer rows (walls carrying a layers string)";
  layersLabel.append(layersBox, layersText);
  const materialHint = document.createElement("div");
  materialHint.textContent =
    "Authored elements in the ticked categories, grouped by assigned material; " +
    "unassigned elements group under “(no material)”. Mass needs a library density — blank where unknown. " +
    "Imported IFC elements are not included.";
  materialHint.style.cssText = "color:var(--text-tertiary,#6b7280);margin-top:6px;line-height:1.5";
  materialBox.append(layersLabel, materialHint);

  kindSel.onchange = () => {
    keyBox.style.display = kindSel.value === "key" ? "block" : "none";
    materialBox.style.display = kindSel.value === "material" ? "block" : "none";
    updatePreview();
  };

  // Category picker: tick none for all elements, one for a category
  // schedule, several for a multi-category schedule (rows matching
  // ANY ticked category). Grouped by discipline, scrollable.
  const catHint = document.createElement("div");
  catHint.textContent =
    "Categories — tick none for all elements, one for a category schedule, " +
    "several for a multi-category schedule.";
  catHint.style.cssText = "color:var(--text-secondary,#a0a6b5);margin:12px 0 6px";

  const catList = document.createElement("div");
  catList.style.cssText =
    "max-height:300px;overflow:auto;padding:6px 8px;background:var(--bg-inset,#0e1017);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:5px";
  const catBoxes = new Map<string, HTMLInputElement>();
  for (const d of listDisciplines()) {
    const group = CATEGORY_CATALOG.filter((c) => c.discipline === d.key);
    if (!group.length) continue;
    const head = document.createElement("div");
    head.textContent = d.label;
    head.style.cssText =
      "font:700 10px system-ui;letter-spacing:.06em;text-transform:uppercase;" +
      "color:var(--text-tertiary,#6b7280);margin:8px 0 4px";
    catList.appendChild(head);
    for (const c of group) {
      const label = document.createElement("label");
      label.style.cssText =
        "display:flex;gap:8px;align-items:center;padding:3px 2px;cursor:pointer";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = c.ifc;
      box.onchange = () => updatePreview();
      catBoxes.set(c.ifc, box);
      const text = document.createElement("span");
      text.textContent = `${c.label} (${c.ifc})`;
      label.append(box, text);
      catList.appendChild(label);
    }
  }

  const colsPreview = document.createElement("div");
  colsPreview.style.cssText =
    "font-size:10.5px;color:var(--text-tertiary,#6b7280);line-height:1.5;white-space:pre-wrap;" +
    "padding:6px 8px;background:var(--bg-inset,#0e1017);border-radius:5px;" +
    "border:1px solid var(--border-subtle,#1e2029);margin-top:8px;min-height:40px";

  const ticked = (): string[] =>
    [...catBoxes.entries()].filter(([, b]) => b.checked).map(([ifc]) => ifc);

  function updatePreview(): void {
    const cats = ticked();
    if (kindSel.value === "key") {
      colsPreview.textContent =
        "Key schedule: one row per key. Columns: key, driven parameters, referencing-element count.";
      return;
    }
    if (kindSel.value === "material") {
      colsPreview.textContent =
        "Material takeoff columns: material, categories, qty, area, volume, mass" +
        (layersBox.checked ? " + wall-layer rows." : ".");
      return;
    }
    if (!cats.length) {
      colsPreview.textContent =
        "All-elements schedule (authored + imported + rooms; areas only " +
        "in an Areas schedule).\nColumns: type, level, count — add more with Fields…";
      return;
    }
    if (cats.length === 1) {
      const cat = CATEGORY_CATALOG.find((c) => c.ifc === cats[0]);
      colsPreview.textContent = cat
        ? `Default columns: ${cat.defaultColumns.join(", ")}\n` +
          `Default grouping: ${cat.defaultGrouping.join(" > ") || "none"}`
        : "";
      return;
    }
    colsPreview.textContent =
      `Multi-category schedule (${cats.length} categories): rows matching any of them.\n` +
      "Columns: category, mark, type, level, area, volume, count — grouped by category.";
  }
  updatePreview();

  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;gap:8px;justify-content:flex-end;margin-top:12px";

  const cancel = document.createElement("button");
  cancel.textContent = "Cancel";
  cancel.style.cssText =
    "padding:6px 14px;background:transparent;color:var(--text-secondary,#a0a6b5);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:5px;cursor:pointer;font:12px system-ui";
  cancel.onclick = () => back.remove();

  const create = document.createElement("button");
  create.textContent = "Create & save";
  create.style.cssText =
    "padding:6px 14px;background:var(--accent,#38bdf8);color:#0b0d12;border:none;" +
    "border-radius:5px;cursor:pointer;font:600 12px system-ui";
  create.onclick = () => {
    const cats = ticked();
    const labels = cats
      .map((c) => CATEGORY_CATALOG.find((e) => e.ifc === c)?.label ?? c)
      .join(" + ");
    const name =
      nameInput.value.trim() ||
      (cats.length ? `${labels} Schedule` : "All Elements Schedule");
    const spec: ScheduleSpec =
      cats.length > 1
        ? { name, categories: cats }
        : { name, category: cats[0] ?? null };
    if (kindSel.value === "key") {
      const keyParameter = keyParamInput.value.trim();
      const drivenFields = drivenInput.value
        .split(",").map((s) => s.trim()).filter(Boolean);
      if (!keyParameter || !drivenFields.length) {
        uiAlert("A key schedule needs a key parameter and at least one driven parameter.");
        return;
      }
      spec.kind = "key";
      spec.keySchedule = { keyParameter, drivenFields, keys: [] };
    } else if (kindSel.value === "material") {
      spec.kind = "material";
      spec.materialTakeoff = { includeLayers: layersBox.checked };
    }
    const def = buildSchedule(spec);
    const stored = saveSchedule(def);
    currentDefinition = stored;
    visibleColumns = new Set(currentDefinition.columns.filter((c) => !c.hidden).map((c) => c.key));
    back.remove();
    renderControls();
    void regenerate();
    renderHeader();
  };

  actions.append(cancel, create);
  card.append(
    t, nameLabel, nameInput, kindLabel, kindSel, keyBox, materialBox,
    catHint, catList, colsPreview, actions,
  );
  back.appendChild(card);
  document.body.appendChild(back);
  nameInput.focus();
}

/* ═════════════════════════════════════════════════════════════════════════
   Key schedule dialog (Batch 7 Wave 3) — manage the keys of the
   current key schedule. Renaming a key rewrites every element
   reference in the same undo step; removing a referenced key is
   refused with the count. Driven values are edited in the table
   itself (double-click a cell), like every other schedule value.
   ═════════════════════════════════════════════════════════════════════════ */
function referencingElements(keyParameter: string, keyName: string) {
  return getElements().filter((el) => {
    const raw = (el.properties as any)?.[keyParameter];
    return typeof raw === "string" && raw.trim().toLowerCase() === keyName.toLowerCase();
  });
}

function openKeysDialog(): void {
  const cfg = currentDefinition.keySchedule;
  if (definitionKind(currentDefinition) !== "key" || !cfg) {
    uiAlert("This is not a key schedule — create one with New → Kind: Key schedule.");
    return;
  }
  const { back, card } = dialogShell(`Keys — ${currentDefinition.name}`);
  const isSaved = listSavedSchedules().some((s) => s.id === currentDefinition.id);
  card.appendChild(dialogNote(
    (isSaved
      ? ""
      : "This key schedule is not saved yet — keys drive elements only once it is saved (Save in the header). ") +
    `Elements reference a key through their "${cfg.keyParameter}" parameter. ` +
    `While assigned, ${cfg.drivenFields.join(", ")} read from the key row, overriding the ` +
    `element's own value; clearing the assignment makes the stored value read again. ` +
    `Edit driven values by double-clicking cells in the table.`,
  ));

  const list = document.createElement("div");
  list.style.cssText =
    "max-height:320px;overflow:auto;padding:6px;background:var(--bg-inset,#0e1017);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:5px";
  card.appendChild(list);

  const applyCfg = (next: typeof cfg, after?: () => void) => {
    currentDefinition = {
      ...currentDefinition,
      keySchedule: next,
      columns: keyScheduleColumns(next),
      updatedAt: Date.now(),
    };
    visibleColumns = new Set(currentDefinition.columns.filter((c) => !c.hidden).map((c) => c.key));
    persistCurrentDefinition();
    after?.();
    renderList();
    renderControls();
    void regenerate();
  };

  function renderList(): void {
    const current = currentDefinition.keySchedule!;
    list.innerHTML = "";
    if (!current.keys.length) {
      const none = document.createElement("div");
      none.textContent = "No keys yet — add one below (e.g. Oak, Steel).";
      none.style.cssText = "color:var(--text-tertiary,#6b7280);padding:4px 2px";
      list.appendChild(none);
    }
    for (const entry of current.keys) {
      const rowEl = document.createElement("div");
      rowEl.style.cssText = "display:flex;gap:6px;align-items:center;padding:3px 2px";
      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.value = entry.name;
      nameInput.title = "Rename key (element references are rewritten with it)";
      nameInput.style.cssText = `${DIALOG_INP};flex:1;min-width:0`;
      nameInput.onchange = () => {
        const renamed = renameKey(current, entry.name, nameInput.value);
        if (!renamed.ok) {
          uiAlert(renamed.reason);
          renderList();
          return;
        }
        const refs = referencingElements(current.keyParameter, entry.name);
        // One undo step covers the reference rewrite; the definition
        // save rides along (definitions are not in element undo).
        if (refs.length) {
          runUndoable(`Rename key ${entry.name} → ${nameInput.value.trim()}`, () => {
            for (const el of refs) {
              el.properties = { ...(el.properties ?? {}), [current.keyParameter]: nameInput.value.trim() };
            }
            return refs.length;
          });
          rebuildAuthored();
        }
        applyCfg(renamed.cfg);
      };
      const count = document.createElement("span");
      const n = referencingElements(current.keyParameter, entry.name).length;
      count.textContent = `${n} element(s)`;
      count.style.cssText = "color:var(--text-tertiary,#6b7280);white-space:nowrap";
      const remove = document.createElement("button");
      remove.textContent = "Remove";
      remove.style.cssText =
        "padding:4px 9px;background:var(--bg-elevated,#181a23);color:var(--text-primary,#e8eaf0);" +
        "border:1px solid var(--border-default,#2a2e3a);border-radius:4px;cursor:pointer;font:11px system-ui";
      remove.onclick = () => {
        const removed = removeKey(current, entry.name, n);
        if (!removed.ok) {
          uiAlert(removed.reason);
          return;
        }
        applyCfg(removed.cfg);
      };
      rowEl.append(nameInput, count, remove);
      list.appendChild(rowEl);
    }
  }
  renderList();

  const addRow = document.createElement("div");
  addRow.style.cssText = "display:flex;gap:6px;margin-top:10px";
  const addInput = document.createElement("input");
  addInput.type = "text";
  addInput.placeholder = "New key name, e.g. Oak";
  addInput.style.cssText = `${DIALOG_INP};flex:1`;
  const addBtn = document.createElement("button");
  addBtn.textContent = "Add key";
  addBtn.style.cssText =
    "padding:5px 12px;background:var(--accent,#38bdf8);color:#0b0d12;border:none;" +
    "border-radius:5px;cursor:pointer;font:600 12px system-ui";
  const doAdd = () => {
    const added = addKey(currentDefinition.keySchedule!, addInput.value);
    if (!added.ok) {
      uiAlert(added.reason);
      return;
    }
    addInput.value = "";
    applyCfg(added.cfg);
  };
  addBtn.onclick = doAdd;
  addInput.onkeydown = (e) => { if (e.key === "Enter") doAdd(); };
  addRow.append(addInput, addBtn);
  card.appendChild(addRow);
  card.appendChild(dialogActions(back, "Done", () => back.remove()));
}

/* ═════════════════════════════════════════════════════════════════════════
   Embedded schedule dialog (Batch 7 Wave 3) — related elements
   indented under each parent row. Only relations the data carries:
   hosted children (door/window/opening → host wall) and elements
   whose centre lies in a room. Embedded rows never enter totals,
   grouping or filters.
   ═════════════════════════════════════════════════════════════════════════ */
function openEmbeddedDialog(): void {
  if (definitionKind(currentDefinition) !== "standard") {
    uiAlert("Embedded schedules attach to a standard schedule.");
    return;
  }
  const existing = currentDefinition.embedded;
  const { back, card } = dialogShell(`Embedded schedule — ${currentDefinition.name}`);
  card.appendChild(dialogNote(
    "Related elements listed indented under each parent row, with their own fields — " +
    "in the panel and on sheets. Embedded rows are detail only: totals, grouping and " +
    "filters describe the parent rows. Hosted needs parent walls (children are the " +
    "doors/windows/openings hosted in them); In-room needs a Room schedule (children " +
    "are elements whose centre lies inside the room).",
  ));

  const relLabel = document.createElement("label");
  relLabel.textContent = "Relation";
  relLabel.style.cssText = "display:block;color:var(--text-secondary,#a0a6b5);margin-bottom:4px";
  const relSel = document.createElement("select");
  relSel.style.cssText = `${DIALOG_INP};width:100%`;
  relSel.innerHTML =
    `<option value="">None — no embedded schedule</option>` +
    `<option value="hosted">Hosted in parent (doors/windows/openings in walls)</option>` +
    `<option value="in-room">Inside parent room</option>`;
  relSel.value = existing?.relation ?? "";

  const catLabel = document.createElement("label");
  catLabel.textContent = "Embedded category";
  catLabel.style.cssText = "display:block;color:var(--text-secondary,#a0a6b5);margin:12px 0 4px";
  const catSel = document.createElement("select");
  catSel.style.cssText = `${DIALOG_INP};width:100%`;
  catSel.innerHTML =
    `<option value="">Any related element</option>` +
    CATEGORY_CATALOG.map((c) => `<option value="${c.ifc}">${c.label} (${c.ifc})</option>`).join("");
  catSel.value = existing?.category ?? "";

  const fieldsLabel = document.createElement("label");
  fieldsLabel.textContent = "Embedded fields (column keys, comma-separated; param:<name> allowed)";
  fieldsLabel.style.cssText = "display:block;color:var(--text-secondary,#a0a6b5);margin:12px 0 4px";
  const fieldsInput = document.createElement("input");
  fieldsInput.type = "text";
  fieldsInput.value = (existing?.columns ?? [
    { key: "mark" }, { key: "type" }, { key: "width" }, { key: "height" },
  ]).map((c) => c.key).join(", ");
  fieldsInput.style.cssText = `${DIALOG_INP};width:100%`;

  card.append(relLabel, relSel, catLabel, catSel, fieldsLabel, fieldsInput);
  card.appendChild(dialogActions(back, "Apply embedded", () => {
    if (!relSel.value) {
      const next = { ...currentDefinition, updatedAt: Date.now() };
      delete next.embedded;
      currentDefinition = next;
    } else {
      const keys = fieldsInput.value.split(",").map((s) => s.trim()).filter(Boolean);
      if (!keys.length) {
        uiAlert("An embedded schedule needs at least one field.");
        return;
      }
      const templates = new Map(listColumnTemplates().map((c) => [c.key, c]));
      const columns: ScheduleColumn[] = keys.map((key) =>
        templates.get(key) ??
        (isParamColumnKey(key)
          ? makeParamColumn(paramNameFromKey(key))
          : { key, header: key, format: "text" as const, width: 120 }),
      );
      currentDefinition = {
        ...currentDefinition,
        embedded: {
          relation: relSel.value as "hosted" | "in-room",
          category: catSel.value || null,
          columns,
        },
        updatedAt: Date.now(),
      };
    }
    persistCurrentDefinition();
    back.remove();
    renderControls();
    void regenerate();
  }));
}

/* ═════════════════════════════════════════════════════════════════════════
   Fields dialog — add / remove / reorder / rename columns, including
   arbitrary parameter fields. Edits a working copy; Apply writes it
   to the current definition and, when that definition is a saved
   schedule, straight back to the store (project-persisted). A
   template-derived definition keeps the edit in the panel until
   Save, and the dialog says so — no silent "saved" claim.
   ═════════════════════════════════════════════════════════════════════════ */
function openFieldsDialog(): void {
  let working: ScheduleColumn[] = currentDefinition.columns.map((c) => ({ ...c }));

  const back = document.createElement("div");
  back.style.cssText =
    "position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.65);" +
    "display:flex;align-items:center;justify-content:center";
  back.onmousedown = (e) => {
    if (e.target === back) back.remove();
  };

  const card = document.createElement("div");
  card.style.cssText =
    "background:var(--bg-floating,#1c1e28);border:1px solid var(--border-default,#2a2e3a);" +
    "border-radius:10px;padding:16px;width:680px;max-width:94vw;max-height:88vh;overflow:auto;" +
    "color:var(--text-primary,#e8eaf0);font:12px system-ui";

  const t = document.createElement("div");
  t.textContent = `Fields — ${currentDefinition.name}`;
  t.style.cssText = "font:700 14px system-ui;margin-bottom:4px";

  const isSaved = listSavedSchedules().some((s) => s.id === currentDefinition.id);
  const sub = document.createElement("div");
  sub.textContent = isSaved
    ? "Apply saves the field list into this saved schedule."
    : "This schedule is not saved yet — Apply keeps the fields in the panel; use Save to persist them.";
  sub.style.cssText = "color:var(--text-secondary,#a0a6b5);margin-bottom:12px";

  const cols = document.createElement("div");
  cols.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:16px";

  const paneTitle = (text: string): HTMLElement => {
    const h = document.createElement("div");
    h.textContent = text;
    h.style.cssText =
      "font:700 10px system-ui;letter-spacing:.06em;text-transform:uppercase;" +
      "color:var(--text-tertiary,#6b7280);margin-bottom:6px";
    return h;
  };

  const smallBtn = (label: string, title: string, onclick: () => void): HTMLButtonElement => {
    const b = document.createElement("button");
    b.textContent = label;
    b.title = title;
    b.style.cssText =
      "padding:2px 7px;background:var(--bg-elevated,#181a23);color:var(--text-primary,#e8eaf0);" +
      "border:1px solid var(--border-default,#2a2e3a);border-radius:4px;cursor:pointer;font:11px system-ui";
    b.onclick = onclick;
    return b;
  };

  // ── Available fields ──
  const availPane = document.createElement("div");
  const availList = document.createElement("div");
  availList.style.cssText =
    "max-height:340px;overflow:auto;padding:6px;background:var(--bg-inset,#0e1017);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:5px";

  const customRow = document.createElement("div");
  customRow.style.cssText = "display:flex;gap:6px;margin-top:8px";
  const customInput = document.createElement("input");
  customInput.type = "text";
  customInput.placeholder = "Parameter name, e.g. FireRating";
  customInput.style.cssText =
    "flex:1;box-sizing:border-box;padding:5px 8px;background:var(--bg-inset,#0e1017);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:5px;" +
    "color:var(--text-primary,#e8eaf0);font:12px system-ui";
  const customAdd = smallBtn("Add parameter", "Add a param:<name> column", () => {
    const name = customInput.value.trim();
    if (!name) return;
    working = addScheduleColumn(working, makeParamColumn(name));
    customInput.value = "";
    renderBoth();
  });
  customRow.append(customInput, customAdd);
  availPane.append(paneTitle("Available fields"), availList, customRow);

  // ── Current fields ──
  const curPane = document.createElement("div");
  const curList = document.createElement("div");
  curList.style.cssText =
    "max-height:340px;overflow:auto;padding:6px;background:var(--bg-inset,#0e1017);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:5px";
  curPane.append(paneTitle("Schedule fields (in order)"), curList);
  const fmtHint = document.createElement("div");
  fmtHint.textContent =
    "Under each field: decimals, alignment, unit-label override (label only, no conversion), " +
    "prefix/suffix (e.g. currency symbol), sheet width in mm, hidden. Defaults keep current output.";
  fmtHint.style.cssText = "color:var(--text-tertiary,#6b7280);margin-top:8px;line-height:1.5";
  curPane.appendChild(fmtHint);

  cols.append(availPane, curPane);

  function renderAvailable(): void {
    availList.innerHTML = "";
    const have = new Set(working.map((c) => c.key));
    const addRow = (label: string, title: string, column: ScheduleColumn) => {
      const rowEl = document.createElement("div");
      rowEl.style.cssText =
        "display:flex;gap:6px;align-items:center;padding:3px 2px";
      const text = document.createElement("span");
      text.textContent = label;
      text.title = title;
      text.style.cssText = "flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
      const add = smallBtn("+", `Add ${label}`, () => {
        working = addScheduleColumn(working, column);
        renderBoth();
      });
      add.disabled = have.has(column.key);
      if (add.disabled) add.style.opacity = ".35";
      rowEl.append(text, add);
      availList.appendChild(rowEl);
    };

    const builtInHead = paneTitle("Built-in");
    availList.appendChild(builtInHead);
    for (const tpl of listColumnTemplates()) {
      addRow(tpl.header, tpl.help ?? tpl.key, tpl);
    }

    // Parameters actually present on the elements in scope — every
    // name here yields a value on at least one row. Already-added
    // parameter columns stay listed even if currently absent.
    const present = listScheduleParameterNames(currentDefinition);
    const addedParams = working
      .filter((c) => isParamColumnKey(c.key))
      .map((c) => paramNameFromKey(c.key));
    const paramNames = [...new Set([...present, ...addedParams])].sort((a, b) =>
      a.localeCompare(b),
    );
    const paramHead = paneTitle("Parameters on elements in scope");
    paramHead.style.marginTop = "10px";
    availList.appendChild(paramHead);
    if (!paramNames.length) {
      const none = document.createElement("div");
      none.textContent =
        "None found on the elements in scope — type a parameter name below to add one anyway (blank until an element carries it).";
      none.style.cssText = "color:var(--text-tertiary,#6b7280);padding:3px 2px;line-height:1.5";
      availList.appendChild(none);
    }
    for (const name of paramNames) {
      addRow(name, `param:${name}`, makeParamColumn(name));
    }
  }

  function renderCurrent(): void {
    curList.innerHTML = "";
    if (!working.length) {
      const none = document.createElement("div");
      none.textContent = "No fields — add at least one before applying.";
      none.style.cssText = "color:var(--text-tertiary,#6b7280);padding:3px 2px";
      curList.appendChild(none);
      return;
    }
    working.forEach((col, i) => {
      const rowEl = document.createElement("div");
      rowEl.style.cssText = "display:flex;gap:4px;align-items:center;padding:3px 2px";
      const headerInput = document.createElement("input");
      headerInput.type = "text";
      headerInput.value = col.header;
      headerInput.title = isParamColumnKey(col.key)
        ? `Parameter "${paramNameFromKey(col.key)}" — rename the header freely`
        : `Field "${col.key}" — rename the header freely`;
      headerInput.style.cssText =
        "flex:1;min-width:0;box-sizing:border-box;padding:4px 6px;background:var(--bg-elevated,#181a23);" +
        "border:1px solid var(--border-default,#2a2e3a);border-radius:4px;" +
        "color:var(--text-primary,#e8eaf0);font:12px system-ui";
      headerInput.onchange = () => {
        working = renameScheduleColumn(working, col.key, headerInput.value);
        renderCurrent();
      };
      const up = smallBtn("↑", "Move up", () => {
        working = moveScheduleColumn(working, col.key, -1);
        renderBoth();
      });
      up.disabled = i === 0;
      const down = smallBtn("↓", "Move down", () => {
        working = moveScheduleColumn(working, col.key, 1);
        renderBoth();
      });
      down.disabled = i === working.length - 1;
      const remove = smallBtn("✕", `Remove ${col.header}`, () => {
        working = removeScheduleColumn(working, col.key);
        renderBoth();
      });
      rowEl.append(headerInput, up, down, remove);
      curList.appendChild(rowEl);

      // Per-column format row (Batch 7 Wave 2). Every control writes
      // the working copy only; Apply persists. "Default" removes the
      // override so the column renders exactly as before.
      const fmtRow = document.createElement("div");
      fmtRow.style.cssText =
        "display:flex;gap:4px;align-items:center;padding:2px 2px 8px;flex-wrap:wrap";
      const fmtInp =
        "box-sizing:border-box;padding:3px 5px;background:var(--bg-elevated,#181a23);" +
        "border:1px solid var(--border-default,#2a2e3a);border-radius:4px;" +
        "color:var(--text-primary,#e8eaf0);font:11px system-ui";
      const decSel = document.createElement("select");
      decSel.title = "Decimal places (does not apply to ft-in lengths or text)";
      decSel.style.cssText = fmtInp;
      decSel.innerHTML =
        `<option value="">Decimals: default</option>` +
        [0, 1, 2, 3, 4, 5, 6].map((d) => `<option value="${d}">${d} dp</option>`).join("");
      decSel.value = col.decimals === undefined ? "" : String(col.decimals);
      decSel.onchange = () => {
        if (decSel.value === "") delete col.decimals;
        else col.decimals = Number(decSel.value);
      };
      const alignSel = document.createElement("select");
      alignSel.title = "Cell alignment in the panel and on sheets";
      alignSel.style.cssText = fmtInp;
      alignSel.innerHTML =
        `<option value="">Align: default</option>` +
        `<option value="left">Left</option><option value="center">Centre</option>` +
        `<option value="right">Right</option>`;
      alignSel.value = col.align ?? "";
      alignSel.onchange = () => {
        if (alignSel.value === "") delete col.align;
        else col.align = alignSel.value as ScheduleColumn["align"];
      };
      const miniText = (
        value: string,
        placeholder: string,
        title: string,
        width: string,
        onchange: (v: string) => void,
      ): HTMLInputElement => {
        const input = document.createElement("input");
        input.type = "text";
        input.value = value;
        input.placeholder = placeholder;
        input.title = title;
        input.style.cssText = `${fmtInp};width:${width}`;
        input.onchange = () => onchange(input.value);
        return input;
      };
      const unitInput = miniText(
        col.unitOverride ?? "", "Unit label",
        "Header unit label override — label only, the value is not converted; blank = default",
        "74px",
        (v) => { if (v === "") delete col.unitOverride; else col.unitOverride = v; },
      );
      const prefixInput = miniText(
        col.prefix ?? "", "Prefix", "Text before the value, e.g. a currency symbol", "52px",
        (v) => { if (v === "") delete col.prefix; else col.prefix = v; },
      );
      const suffixInput = miniText(
        col.suffix ?? "", "Suffix", "Text after the value, e.g. \" kg\"", "52px",
        (v) => { if (v === "") delete col.suffix; else col.suffix = v; },
      );
      const widthInput = miniText(
        col.widthMM === undefined ? "" : String(col.widthMM), "Sheet mm",
        "Exact column width on a sheet, in mm (clamped 8–160); blank = automatic",
        "66px",
        (v) => {
          const n = Number(v);
          if (v.trim() === "" || !Number.isFinite(n) || n <= 0) delete col.widthMM;
          else col.widthMM = n;
        },
      );
      const hiddenLabel = document.createElement("label");
      hiddenLabel.style.cssText = "display:flex;gap:4px;align-items:center;cursor:pointer";
      hiddenLabel.title = "Hidden fields stay in the definition (filters/sort can use them) but do not print";
      const hiddenBox = document.createElement("input");
      hiddenBox.type = "checkbox";
      hiddenBox.checked = !!col.hidden;
      hiddenBox.onchange = () => { col.hidden = hiddenBox.checked; };
      const hiddenText = document.createElement("span");
      hiddenText.textContent = "Hidden";
      hiddenLabel.append(hiddenBox, hiddenText);
      fmtRow.append(decSel, alignSel, unitInput, prefixInput, suffixInput, widthInput, hiddenLabel);
      curList.appendChild(fmtRow);
    });
  }

  function renderBoth(): void {
    renderAvailable();
    renderCurrent();
  }
  renderBoth();

  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;gap:8px;justify-content:flex-end;margin-top:12px";
  const cancel = smallBtn("Cancel", "Discard field changes", () => back.remove());
  cancel.style.padding = "6px 14px";
  const apply = document.createElement("button");
  apply.textContent = "Apply fields";
  apply.style.cssText =
    "padding:6px 14px;background:var(--accent,#38bdf8);color:#0b0d12;border:none;" +
    "border-radius:5px;cursor:pointer;font:600 12px system-ui";
  apply.onclick = () => {
    if (!working.length) {
      uiAlert("A schedule needs at least one field — add one or cancel.");
      return;
    }
    currentDefinition = { ...currentDefinition, columns: working, updatedAt: Date.now() };
    visibleColumns = new Set(working.filter((c) => !c.hidden).map((c) => c.key));
    if (isSaved) currentDefinition = saveSchedule(currentDefinition);
    back.remove();
    renderHeader();
    renderControls();
    void regenerate();
  };
  actions.append(cancel, apply);

  card.append(t, sub, cols, actions);
  back.appendChild(card);
  document.body.appendChild(back);
}

/* ═════════════════════════════════════════════════════════════════════════
   Schedule editor dialog (Batch 7 Wave 2, audit 66) — filters,
   multi-key sort, grouping, calculated fields and conditional
   formatting in one place, replacing the old promptLine group-add.
   Edits working copies; Apply validates (a broken formula is
   refused with its reason and nothing is applied), writes the
   definition, and persists straight back when the schedule is
   saved — the same contract as the Fields dialog.
   ═════════════════════════════════════════════════════════════════════════ */
type EditorSection = "filters" | "sorting" | "grouping" | "calculated" | "conditional";

function openEditorDialog(section: EditorSection = "filters"): void {
  const def = currentDefinition;
  let filters: ScheduleFilter[] = (def.filters ?? []).map((f) => ({ ...f }));
  let sortKeys: SortKey[] = resolveSortKeys(def).map((k) => ({ ...k }));
  let grouping: GroupLevel[] = (def.grouping ?? []).map((g) => ({ ...g }));
  let rules: ConditionalRule[] = (def.conditionalFormatting ?? []).map((r) => ({ ...r }));
  let columns: ScheduleColumn[] = def.columns.map((c) => ({ ...c }));

  const back = document.createElement("div");
  back.style.cssText =
    "position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.65);" +
    "display:flex;align-items:center;justify-content:center";
  back.onmousedown = (e) => {
    if (e.target === back) back.remove();
  };

  const card = document.createElement("div");
  card.style.cssText =
    "background:var(--bg-floating,#1c1e28);border:1px solid var(--border-default,#2a2e3a);" +
    "border-radius:10px;padding:16px;width:720px;max-width:94vw;max-height:88vh;overflow:auto;" +
    "color:var(--text-primary,#e8eaf0);font:12px system-ui";

  const t = document.createElement("div");
  t.textContent = `Schedule editor — ${def.name}`;
  t.style.cssText = "font:700 14px system-ui;margin-bottom:4px";

  const isSaved = listSavedSchedules().some((s) => s.id === def.id);
  const sub = document.createElement("div");
  sub.textContent = isSaved
    ? "Apply saves these settings into this saved schedule (sheets placed from it use them too)."
    : "This schedule is not saved yet — Apply keeps the settings in the panel; use Save to persist them.";
  sub.style.cssText = "color:var(--text-secondary,#a0a6b5);margin-bottom:8px";

  const errorLine = document.createElement("div");
  errorLine.style.cssText =
    "display:none;color:#fca5a5;background:rgba(239,68,68,.12);border:1px solid rgba(239,68,68,.4);" +
    "border-radius:5px;padding:6px 8px;margin-bottom:10px;line-height:1.5";
  const showError = (msg: string) => {
    errorLine.textContent = msg;
    errorLine.style.display = msg ? "block" : "none";
    if (msg) errorLine.scrollIntoView({ block: "nearest" });
  };

  const INP =
    "box-sizing:border-box;padding:4px 6px;background:var(--bg-inset,#0e1017);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:4px;" +
    "color:var(--text-primary,#e8eaf0);font:12px system-ui";
  const smallBtn = (label: string, title: string, onclick: () => void): HTMLButtonElement => {
    const b = document.createElement("button");
    b.textContent = label;
    b.title = title;
    b.style.cssText =
      "padding:2px 7px;background:var(--bg-elevated,#181a23);color:var(--text-primary,#e8eaf0);" +
      "border:1px solid var(--border-default,#2a2e3a);border-radius:4px;cursor:pointer;font:11px system-ui;flex:none";
    b.onclick = onclick;
    return b;
  };
  const heading = (id: EditorSection, text: string, hint: string): HTMLElement => {
    const wrap = document.createElement("div");
    wrap.id = `sched-editor-${id}`;
    wrap.style.cssText = "margin-top:16px";
    const h = document.createElement("div");
    h.textContent = text;
    h.style.cssText =
      "font:700 11px system-ui;letter-spacing:.06em;text-transform:uppercase;" +
      "color:var(--text-secondary,#a0a6b5)";
    const p = document.createElement("div");
    p.textContent = hint;
    p.style.cssText = "color:var(--text-tertiary,#6b7280);margin:2px 0 8px;line-height:1.5";
    wrap.append(h, p);
    return wrap;
  };
  const rowEl = (): HTMLElement => {
    const r = document.createElement("div");
    r.style.cssText = "display:flex;gap:6px;align-items:center;padding:3px 0;flex-wrap:wrap";
    return r;
  };
  const selectEl = (
    options: { value: string; label: string }[],
    value: string,
    onchange: (v: string) => void,
    title?: string,
  ): HTMLSelectElement => {
    const sel = document.createElement("select");
    sel.style.cssText = INP;
    if (title) sel.title = title;
    for (const o of options) {
      const opt = document.createElement("option");
      opt.value = o.value;
      opt.textContent = o.label;
      sel.appendChild(opt);
    }
    sel.value = value;
    sel.onchange = () => onchange(sel.value);
    return sel;
  };
  const textEl = (
    value: string,
    placeholder: string,
    onchange: (v: string) => void,
    width = "130px",
  ): HTMLInputElement => {
    const input = document.createElement("input");
    input.type = "text";
    input.value = value;
    input.placeholder = placeholder;
    input.style.cssText = `${INP};width:${width}`;
    input.onchange = () => onchange(input.value);
    return input;
  };
  const checkEl = (
    label: string,
    checked: boolean,
    onchange: (v: boolean) => void,
    title?: string,
  ): HTMLElement => {
    const wrap = document.createElement("label");
    wrap.style.cssText = "display:flex;gap:4px;align-items:center;cursor:pointer;flex:none";
    if (title) wrap.title = title;
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = checked;
    box.onchange = () => onchange(box.checked);
    const text = document.createElement("span");
    text.textContent = label;
    wrap.append(box, text);
    return wrap;
  };
  const moveBtns = <T,>(list: T[], i: number, rerender: () => void): HTMLElement[] => {
    const up = smallBtn("↑", "Move up", () => {
      if (i > 0) { [list[i - 1], list[i]] = [list[i], list[i - 1]]; rerender(); }
    });
    up.disabled = i === 0;
    const down = smallBtn("↓", "Move down", () => {
      if (i < list.length - 1) { [list[i + 1], list[i]] = [list[i], list[i + 1]]; rerender(); }
    });
    down.disabled = i === list.length - 1;
    return [up, down];
  };

  // Field options. Filters may test any available field (current
  // columns first, then built-ins and parameters in scope); sort,
  // grouping and conditional rules name schedule fields, as in
  // Revit — plus any existing key, so nothing is silently rewritten.
  const columnOptions = (extraKeys: string[] = []) => {
    const opts = columns.map((c) => ({
      value: c.key,
      label: c.key === c.header ? c.header : `${c.header} (${c.key})`,
    }));
    for (const k of extraKeys) {
      if (k && k !== "*" && !opts.some((o) => o.value === k)) {
        opts.push({ value: k, label: `${k} (not a column)` });
      }
    }
    return opts;
  };
  const filterFieldOptions = () => {
    const opts = columnOptions(filters.map((f) => f.field));
    const have = new Set(opts.map((o) => o.value));
    for (const tpl of listColumnTemplates()) {
      if (!have.has(tpl.key)) opts.push({ value: tpl.key, label: `${tpl.header} (${tpl.key})` });
    }
    for (const name of listScheduleParameterNames(def)) {
      const key = `param:${name}`;
      if (!have.has(key)) opts.push({ value: key, label: `${name} (${key})` });
    }
    return opts;
  };
  const opOptions = CONDITION_OPERATORS.map((op) => ({
    value: op,
    label: CONDITION_OPERATOR_LABELS[op],
  }));
  const valueFor = (op: string, raw: string): string | number => {
    const trimmed = raw.trim();
    // Numeric comparisons store a number; text comparisons keep the
    // exact text typed ("060" stays "060").
    if (["gt", "gte", "lt", "lte"].includes(op) && trimmed !== "" && Number.isFinite(Number(trimmed))) {
      return Number(trimmed);
    }
    return raw;
  };

  /* ── Filters ─────────────────────────────────────────────────── */
  const filtersHead = heading(
    "filters",
    "Filters",
    "Only rows passing every filter are scheduled — excluded rows count toward no total, " +
      "group or sheet. A filter may test a parameter or calculated field that is not a column.",
  );
  const filtersList = document.createElement("div");
  const renderFilters = () => {
    filtersList.innerHTML = "";
    if (!filters.length) {
      const none = document.createElement("div");
      none.textContent = "No filters — every element in scope is scheduled.";
      none.style.cssText = "color:var(--text-tertiary,#6b7280);padding:3px 0";
      filtersList.appendChild(none);
    }
    filters.forEach((f, i) => {
      const r = rowEl();
      r.append(
        selectEl(filterFieldOptions(), f.field, (v) => { f.field = v; }, "Field to test"),
        selectEl(opOptions, f.op, (v) => {
          f.op = v as ScheduleFilter["op"];
          renderFilters();
        }, "Comparison"),
      );
      if (f.op !== "empty" && f.op !== "notempty") {
        r.appendChild(
          textEl(String(f.value ?? ""), "Value", (v) => { f.value = valueFor(f.op, v); }),
        );
      }
      r.appendChild(smallBtn("✕", "Remove filter", () => {
        filters = filters.filter((_, j) => j !== i);
        renderFilters();
      }));
      filtersList.appendChild(r);
    });
    const add = smallBtn("＋ Add filter", "Add a row filter", () => {
      const first = columns[0]?.key ?? "name";
      filters = [...filters, { field: first, op: "eq", value: "" }];
      renderFilters();
    });
    add.style.marginTop = "6px";
    filtersList.appendChild(add);
  };
  renderFilters();

  /* ── Sorting ─────────────────────────────────────────────────── */
  const sortingHead = heading(
    "sorting",
    "Sorting",
    "Rows sort by these fields in order; clicking a column header in the panel sets the first key.",
  );
  const sortingList = document.createElement("div");
  const renderSorting = () => {
    sortingList.innerHTML = "";
    if (!sortKeys.length) {
      const none = document.createElement("div");
      none.textContent = "No sort — rows keep model order within their groups.";
      none.style.cssText = "color:var(--text-tertiary,#6b7280);padding:3px 0";
      sortingList.appendChild(none);
    }
    sortKeys.forEach((k, i) => {
      const r = rowEl();
      const n = document.createElement("span");
      n.textContent = `${i + 1}.`;
      n.style.cssText = "color:var(--text-tertiary,#6b7280);width:18px;flex:none";
      r.append(
        n,
        selectEl(columnOptions(sortKeys.map((x) => x.key)), k.key, (v) => { k.key = v; }, "Sort field"),
        selectEl(
          [{ value: "asc", label: "Ascending" }, { value: "desc", label: "Descending" }],
          k.dir,
          (v) => { k.dir = v as SortKey["dir"]; },
          "Direction",
        ),
        ...moveBtns(sortKeys, i, renderSorting),
        smallBtn("✕", "Remove sort key", () => {
          sortKeys = sortKeys.filter((_, j) => j !== i);
          renderSorting();
        }),
      );
      sortingList.appendChild(r);
    });
    const add = smallBtn("＋ Add sort key", "Add a sort key", () => {
      sortKeys = [...sortKeys, { key: columns[0]?.key ?? "name", dir: "asc" }];
      renderSorting();
    });
    add.style.marginTop = "6px";
    sortingList.appendChild(add);
  };
  renderSorting();

  /* ── Grouping ────────────────────────────────────────────────── */
  const groupingHead = heading(
    "grouping",
    "Grouping",
    "Group header row before each group, subtotal footer after it — each can be switched off per level.",
  );
  const groupingList = document.createElement("div");
  const renderGrouping = () => {
    groupingList.innerHTML = "";
    if (!grouping.length) {
      const none = document.createElement("div");
      none.textContent = "No grouping — a flat list of rows.";
      none.style.cssText = "color:var(--text-tertiary,#6b7280);padding:3px 0";
      groupingList.appendChild(none);
    }
    grouping.forEach((g, i) => {
      const r = rowEl();
      const n = document.createElement("span");
      n.textContent = `${i + 1}.`;
      n.style.cssText = "color:var(--text-tertiary,#6b7280);width:18px;flex:none";
      r.append(
        n,
        selectEl(columnOptions(grouping.map((x) => x.key)), g.key, (v) => { g.key = v; }, "Group by"),
        checkEl("Header", g.header !== false, (v) => { g.header = v; },
          "Show the group header row"),
        checkEl("Subtotal footer", g.subtotal !== false, (v) => { g.subtotal = v; },
          "Show a subtotal row after each group"),
        ...moveBtns(grouping, i, renderGrouping),
        smallBtn("✕", "Remove grouping level", () => {
          grouping = grouping.filter((_, j) => j !== i);
          renderGrouping();
        }),
      );
      if (g.bucket && g.bucket !== "none") {
        const note = document.createElement("span");
        note.textContent = `bucket: ${g.bucket}`;
        note.title = "Bucket function set by the template — kept as is";
        note.style.cssText = "color:var(--text-tertiary,#6b7280)";
        r.appendChild(note);
      }
      groupingList.appendChild(r);
    });
    const add = smallBtn("＋ Add grouping level", "Add a grouping level", () => {
      grouping = [...grouping, { key: columns[0]?.key ?? "level", subtotal: true }];
      renderGrouping();
    });
    add.style.marginTop = "6px";
    groupingList.appendChild(add);
  };
  renderGrouping();

  /* ── Calculated fields ───────────────────────────────────────── */
  const calcHead = heading(
    "calculated",
    "Calculated fields",
    "A formula column evaluated per row. Reference fields by header in brackets — " +
      columns.map((c) => `[${c.header}]`).join(", ") +
      " — or by key. Functions: IF, ROUND, MIN, MAX, ABS, SUM([Field]), AVG, COUNT, " +
      "CONCAT, CONTAINS, ISEMPTY and arithmetic + − * / % ^. A calculated field may " +
      "reference calculated fields above it. An invalid formula is refused, never saved broken.",
  );
  const calcList = document.createElement("div");
  const renderCalculated = () => {
    calcList.innerHTML = "";
    const formulaCols = columns.filter((c) => c.format === "formula");
    if (!formulaCols.length) {
      const none = document.createElement("div");
      none.textContent = "No calculated fields yet.";
      none.style.cssText = "color:var(--text-tertiary,#6b7280);padding:3px 0";
      calcList.appendChild(none);
    }
    for (const col of formulaCols) {
      const r = rowEl();
      const fn = document.createElement("span");
      fn.textContent = "ƒ";
      fn.style.cssText = "color:var(--accent,#38bdf8);flex:none";
      r.append(
        fn,
        textEl(col.header, "Header", (v) => { col.header = v; }, "140px"),
        textEl(col.formula ?? "", "e.g. [Area] * 0.85", (v) => { col.formula = v; }, "240px"),
        textEl(col.unit ?? "", "Unit (m², t…)", (v) => {
          if (v.trim()) col.unit = v.trim(); else delete col.unit;
        }, "90px"),
        smallBtn("✕", `Remove calculated field ${col.header}`, () => {
          columns = columns.filter((c) => c.key !== col.key);
          renderCalculated();
        }),
      );
      calcList.appendChild(r);
    }
    // Add form — validated immediately, so a broken expression is
    // refused here with its reason instead of at Apply.
    const addRow = rowEl();
    addRow.style.marginTop = "8px";
    let newHeader = "";
    let newExpr = "";
    let newUnit = "";
    addRow.append(
      textEl("", "New header", (v) => { newHeader = v; }, "140px"),
      textEl("", "Formula, e.g. [Width] * [Height]", (v) => { newExpr = v; }, "240px"),
      textEl("", "Unit", (v) => { newUnit = v; }, "90px"),
      smallBtn("＋ Add calculated field", "Validate and add the calculated field", () => {
        const made = makeCalculatedColumn({
          header: newHeader,
          expression: newExpr,
          unit: newUnit,
          takenKeys: columns.map((c) => c.key),
        });
        if (!made.ok) { showError(made.error); return; }
        showError("");
        columns = [...columns, made.column];
        renderCalculated();
      }),
    );
    calcList.appendChild(addRow);
  };
  renderCalculated();

  /* ── Conditional formatting ──────────────────────────────────── */
  const condHead = heading(
    "conditional",
    "Conditional formatting",
    "First matching rule wins. Rules colour the panel and the placed schedule on sheets " +
      "(SVG/PDF included) identically. Whole row colours every cell when the tested field matches.",
  );
  const condList = document.createElement("div");
  const colorEl = (
    label: string,
    current: string | undefined,
    onchange: (v: string | undefined) => void,
  ): HTMLElement => {
    const wrap = document.createElement("span");
    wrap.style.cssText = "display:flex;gap:4px;align-items:center;flex:none";
    const text = document.createElement("span");
    text.textContent = label;
    text.style.cssText = "color:var(--text-tertiary,#6b7280)";
    const picker = document.createElement("input");
    picker.type = "color";
    picker.value = parseScheduleColor(current)?.color ?? "#fca5a5";
    picker.title = current
      ? `${label} colour (currently ${current})`
      : `${label} colour — not set; pick to set`;
    picker.style.cssText =
      "width:34px;height:24px;padding:0;background:none;border:1px solid var(--border-default,#2a2e3a);" +
      "border-radius:4px;cursor:pointer" + (current ? "" : ";opacity:.35");
    picker.onchange = () => { picker.style.opacity = "1"; onchange(picker.value); };
    const clear = smallBtn("∅", `Clear ${label.toLowerCase()} colour`, () => {
      picker.style.opacity = ".35";
      onchange(undefined);
    });
    wrap.append(text, picker, clear);
    return wrap;
  };
  const renderConditional = () => {
    condList.innerHTML = "";
    if (!rules.length) {
      const none = document.createElement("div");
      none.textContent = "No conditional formatting rules.";
      none.style.cssText = "color:var(--text-tertiary,#6b7280);padding:3px 0";
      condList.appendChild(none);
    }
    rules.forEach((rule, i) => {
      const r = rowEl();
      const colOpts = [
        { value: "*", label: "Every cell (test own value)" },
        ...columnOptions(rules.map((x) => x.column)),
      ];
      r.append(
        selectEl(colOpts, rule.column, (v) => { rule.column = v; }, "Field to test"),
        selectEl(opOptions, rule.op, (v) => {
          rule.op = v as ConditionalRule["op"];
          renderConditional();
        }, "Comparison"),
      );
      if (rule.op !== "empty" && rule.op !== "notempty") {
        r.appendChild(
          textEl(String(rule.value ?? ""), "Value", (v) => { rule.value = valueFor(rule.op, v); }, "90px"),
        );
      }
      r.append(
        colorEl("Fill", rule.bg, (v) => { if (v) rule.bg = v; else delete rule.bg; }),
        colorEl("Text", rule.fg, (v) => { if (v) rule.fg = v; else delete rule.fg; }),
        checkEl("Whole row", !!rule.wholeRow, (v) => { rule.wholeRow = v; },
          "Colour the whole row when the tested field matches"),
        ...moveBtns(rules, i, renderConditional),
        smallBtn("✕", "Remove rule", () => {
          rules = rules.filter((_, j) => j !== i);
          renderConditional();
        }),
      );
      condList.appendChild(r);
    });
    const add = smallBtn("＋ Add rule", "Add a conditional formatting rule", () => {
      rules = [
        ...rules,
        {
          id: `rule-${Date.now()}-${rules.length + 1}`,
          column: columns[0]?.key ?? "name",
          op: "eq",
          value: "",
          bg: "#fecaca",
        },
      ];
      renderConditional();
    });
    add.style.marginTop = "6px";
    condList.appendChild(add);
  };
  renderConditional();

  /* ── Actions ─────────────────────────────────────────────────── */
  const actions = document.createElement("div");
  actions.style.cssText =
    "display:flex;gap:8px;justify-content:flex-end;margin-top:18px;" +
    "border-top:1px solid var(--border-subtle,#1e2029);padding-top:12px";
  const cancel = smallBtn("Cancel", "Discard editor changes", () => back.remove());
  cancel.style.padding = "6px 14px";
  const apply = document.createElement("button");
  apply.textContent = "Apply";
  apply.style.cssText =
    "padding:6px 14px;background:var(--accent,#38bdf8);color:#0b0d12;border:none;" +
    "border-radius:5px;cursor:pointer;font:600 12px system-ui";
  apply.onclick = () => {
    // A filter/rule with no value (or a rule with no colour) would
    // silently match everything / colour nothing — refuse it here
    // instead of saving a no-op the user thinks is working.
    for (const f of filters) {
      if (f.op !== "empty" && f.op !== "notempty" && String(f.value ?? "").trim() === "") {
        showError(`Filter on "${f.field}" needs a value (or use "is empty" / "is not empty").`);
        return;
      }
    }
    for (const rule of rules) {
      if (rule.op !== "empty" && rule.op !== "notempty" && String(rule.value ?? "").trim() === "") {
        showError(`Conditional rule on "${rule.column}" needs a value (or use "is empty" / "is not empty").`);
        return;
      }
      if (!rule.bg && !rule.fg) {
        showError(`Conditional rule on "${rule.column}" has no fill or text colour — pick one or remove the rule.`);
        return;
      }
    }
    // Validate every calculated field before touching the
    // definition: one broken formula refuses the whole apply.
    const validated: ScheduleColumn[] = [];
    for (const col of columns) {
      if (col.format !== "formula") { validated.push(col); continue; }
      const made = makeCalculatedColumn({
        header: col.header,
        expression: col.formula ?? "",
        unit: col.unit,
        existingKey: col.key,
      });
      if (!made.ok) {
        showError(`Calculated field "${col.header || col.key}": ${made.error}`);
        return;
      }
      validated.push({ ...col, ...made.column, width: col.width, hidden: col.hidden });
    }
    currentDefinition = {
      ...currentDefinition,
      columns: validated,
      filters: filters.length ? filters : undefined,
      sortKeys: sortKeys.length ? sortKeys : undefined,
      sortBy: sortKeys[0]?.key,
      grouping: grouping.length ? grouping : undefined,
      conditionalFormatting: rules.length ? rules : undefined,
      updatedAt: Date.now(),
    };
    visibleColumns = new Set(validated.filter((c) => !c.hidden).map((c) => c.key));
    if (isSaved) currentDefinition = saveSchedule(currentDefinition);
    back.remove();
    renderHeader();
    renderControls();
    void regenerate();
  };
  actions.append(cancel, apply);

  card.append(
    t, sub, errorLine,
    filtersHead, filtersList,
    sortingHead, sortingList,
    groupingHead, groupingList,
    calcHead, calcList,
    condHead, condList,
    actions,
  );
  back.appendChild(card);
  document.body.appendChild(back);
  card.querySelector(`#sched-editor-${section}`)?.scrollIntoView({ block: "start" });
}

/* ═════════════════════════════════════════════════════════════════════════
   Save current
   ═════════════════════════════════════════════════════════════════════════ */
async function saveCurrent(): Promise<void> {
  const existing = listSavedSchedules().find((s) => s.id === currentDefinition.id);
  if (existing) {
    const stored = saveSchedule(currentDefinition);
    currentDefinition = stored;
    uiAlert(`Saved "${stored.name}".`);
    renderHeader();
    return;
  }
  const name = await promptLine("Save schedule", "Save schedule as:", currentDefinition.name || "New schedule");
  if (name == null) return;
  const named = { ...currentDefinition, name: name.trim() || currentDefinition.name };
  const stored = saveSchedule(named);
  currentDefinition = stored;
  uiAlert(`Saved as "${stored.name}".`);
  renderHeader();
}

/* ═════════════════════════════════════════════════════════════════════════
   Export / import saved definitions (schedule-store exportSchedules /
   importSchedules — previously exported by the store with no caller)
   ═════════════════════════════════════════════════════════════════════════ */
function exportSavedSchedules(): void {
  const saved = listSavedSchedules();
  if (!saved.length) {
    uiAlert("No saved schedules to export. Save a schedule first.");
    return;
  }
  const blob = new Blob([exportSchedules()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "schedules.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
  uiAlert(`Exported ${saved.length} saved schedule${saved.length === 1 ? "" : "s"} to schedules.json.`);
}

function importSavedSchedules(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    void file.text().then((text) => {
      const count = importSchedules(text);
      if (count === 0) {
        uiAlert(
          "Import failed: no schedules imported. The file must be a JSON array of schedule definitions exported from here.",
        );
        return;
      }
      uiAlert(`Imported ${count} schedule${count === 1 ? "" : "s"}.`);
      renderHeader();
    }).catch(() => {
      uiAlert("Import failed: the selected file could not be read.");
    });
  };
  input.click();
}

/* ═════════════════════════════════════════════════════════════════════════
   Controls
   ═════════════════════════════════════════════════════════════════════════ */
function renderControls(): void {
  controls.innerHTML = "";

  const lbl = (text: string) => {
    const s = document.createElement("span");
    s.textContent = text;
    s.style.cssText = "font:11px system-ui;color:var(--text-tertiary,#6b7280);white-space:nowrap";
    return s;
  };

  controls.appendChild(lbl("Columns:"));

  for (const col of currentDefinition.columns) {
    if (col.hidden) continue;
    const chip = document.createElement("button");
    chip.textContent = col.header + (col.format === "formula" ? " ƒ" : "");
    const isOn = visibleColumns.has(col.key);
    chip.style.cssText =
      `padding:3px 8px;border-radius:4px;font:11px system-ui;cursor:pointer;white-space:nowrap;` +
      (isOn
        ? "background:var(--accent-dim,rgba(56,189,248,.14));color:var(--accent,#38bdf8);border:1px solid var(--accent,#38bdf8)"
        : "background:var(--bg-elevated,#181a23);color:var(--text-secondary,#a0a6b5);border:1px solid var(--border-default,#2a2e3a)");
    chip.title = col.help ?? col.header;
    chip.onclick = () => {
      if (visibleColumns.has(col.key)) visibleColumns.delete(col.key);
      else visibleColumns.add(col.key);
      renderControls();
      renderTable();
    };
    controls.appendChild(chip);
  }

  const fieldsBtn = document.createElement("button");
  fieldsBtn.textContent = "Fields…";
  fieldsBtn.title =
    "Add, remove, reorder and rename schedule fields — including parameter fields";
  fieldsBtn.style.cssText =
    "padding:3px 10px;border-radius:4px;font:11px system-ui;cursor:pointer;white-space:nowrap;" +
    "background:var(--bg-elevated,#181a23);color:var(--text-primary,#e8eaf0);" +
    "border:1px solid var(--border-default,#2a2e3a)";
  fieldsBtn.onclick = () => openFieldsDialog();
  controls.appendChild(fieldsBtn);

  controls.appendChild(divider());
  controls.appendChild(lbl("Group:"));

  const groups: GroupLevel[] = currentDefinition.grouping ?? [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const chip = document.createElement("span");
    chip.textContent = `${g.key} ✕`;
    chip.title = "Remove grouping level";
    chip.style.cssText =
      "padding:3px 8px;border-radius:4px;font:11px system-ui;cursor:pointer;" +
      "background:rgba(168,85,247,.14);color:#c084fc;border:1px solid rgba(168,85,247,.4)";
    chip.onclick = () => {
      currentDefinition.grouping = groups.filter((_, j) => j !== i);
      // Persist like a header sort: a sheet re-runs the stored
      // definition, so an unpersisted edit would print differently.
      if (listSavedSchedules().some((x) => x.id === currentDefinition.id)) {
        currentDefinition = saveSchedule(currentDefinition);
      }
      renderControls();
      void regenerate();
    };
    controls.appendChild(chip);
  }

  const addGroup = document.createElement("button");
  addGroup.textContent = "+";
  addGroup.title = "Edit grouping levels in the schedule editor";
  addGroup.style.cssText =
    "padding:3px 10px;border-radius:4px;font:11px system-ui;cursor:pointer;" +
    "background:var(--bg-elevated,#181a23);color:var(--text-secondary,#a0a6b5);" +
    "border:1px dashed var(--border-default,#2a2e3a)";
  addGroup.onclick = () => openEditorDialog("grouping");
  controls.appendChild(addGroup);

  // Schedule editor entry points (Batch 7 Wave 2). Counts make the
  // definition's state visible without opening the dialog; a filter
  // that hides rows must never be invisible state.
  controls.appendChild(divider());
  const filterCount = currentDefinition.filters?.length ?? 0;
  const editorBtn = (label: string, title: string, section: EditorSection) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.title = title;
    b.style.cssText =
      "padding:3px 10px;border-radius:4px;font:11px system-ui;cursor:pointer;white-space:nowrap;" +
      "background:var(--bg-elevated,#181a23);color:var(--text-primary,#e8eaf0);" +
      "border:1px solid var(--border-default,#2a2e3a)";
    b.onclick = () => openEditorDialog(section);
    return b;
  };
  controls.append(
    editorBtn(
      filterCount ? `Filters (${filterCount})…` : "Filters…",
      "Row filters — only rows passing every filter are scheduled",
      "filters",
    ),
    editorBtn("Sort/Group…", "Multi-key sorting and grouping levels", "sorting"),
    editorBtn("Calculated…", "Add or edit a calculated (formula) field", "calculated"),
    editorBtn(
      currentDefinition.conditionalFormatting?.length
        ? `Conditional (${currentDefinition.conditionalFormatting.length})…`
        : "Conditional…",
      "Conditional formatting rules — shown in the panel and on sheets",
      "conditional",
    ),
  );

  // Wave-3 kind controls: keys, embedded, takeoff layers. The kind
  // is visible state — a key/material schedule must never look like
  // a standard one whose rows mysteriously aggregate.
  const kind = definitionKind(currentDefinition);
  const kindBtn = (label: string, title: string, onclick: () => void) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.title = title;
    b.style.cssText =
      "padding:3px 10px;border-radius:4px;font:11px system-ui;cursor:pointer;white-space:nowrap;" +
      "background:rgba(56,189,248,.14);color:var(--accent,#38bdf8);" +
      "border:1px solid var(--accent,#38bdf8)";
    b.onclick = onclick;
    return b;
  };
  if (kind === "key") {
    controls.appendChild(divider());
    controls.appendChild(kindBtn(
      `Keys (${currentDefinition.keySchedule?.keys.length ?? 0})…`,
      "Add, rename or remove keys — driven values are edited in the table",
      () => openKeysDialog(),
    ));
  } else if (kind === "material") {
    controls.appendChild(divider());
    const layersOn = !!currentDefinition.materialTakeoff?.includeLayers;
    controls.appendChild(kindBtn(
      layersOn ? "Wall layers: on" : "Wall layers: off",
      "Toggle wall-layer takeoff rows (walls carrying a layers string); layer rows are detail and stay out of grand totals",
      () => {
        currentDefinition = {
          ...currentDefinition,
          materialTakeoff: { includeLayers: !layersOn },
          updatedAt: Date.now(),
        };
        persistCurrentDefinition();
        renderControls();
        void regenerate();
      },
    ));
  } else {
    controls.appendChild(divider());
    controls.appendChild(kindBtn(
      currentDefinition.embedded
        ? `Embedded (${currentDefinition.embedded.relation})…`
        : "Embedded…",
      "Related elements indented under each parent row (hosted in walls / inside rooms)",
      () => openEmbeddedDialog(),
    ));
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Formatting
   ═════════════════════════════════════════════════════════════════════════ */
function formatCell(col: ScheduleColumn, value: string | number | null): string {
  // Spatial columns show in the project's display units (US: ft-in / ft² / ft³); the data itself stays SI.
  return formatScheduleValue(col, value, scheduleUnitsFromConfig(units.getConfig()));
}

/**
 * Conditional cell colours via the shared evaluation in
 * schedule-editor.ts — the same function the sheet layout uses, so
 * panel and paper can never disagree about a rule.
 */
function cellStyle(row: ScheduleRow, col: ScheduleColumn): { bg: string; fg: string } {
  const style = conditionalCellStyle(
    currentDefinition.conditionalFormatting,
    row.values,
    col.key,
  );
  return { bg: style?.bg ?? "", fg: style?.fg ?? "" };
}

/* ═════════════════════════════════════════════════════════════════════════
   Cell write-back (Batch 7 Wave 3, audit 65)
   Double-click (or the ✎ button) edits a writable cell in place;
   Enter commits, Esc cancels. The write goes through the existing
   paths — authoring.runUndoable (one undo step, project dirty,
   rebuild) for elements, history + roomsStore for rooms/areas, the
   definition store for key rows — never a parallel write. Refusals
   (duplicate mark, non-numeric for a numeric parameter, removing a
   referenced key…) are shown with their reason and change nothing.
   ═════════════════════════════════════════════════════════════════════════ */
function commitCellEdit(row: ScheduleRow, col: ScheduleColumn, raw: string): void {
  const kind = definitionKind(currentDefinition);

  if (kind === "key") {
    const cfg = currentDefinition.keySchedule;
    if (!cfg || !row.keyName) return;
    if (col.key === "key") {
      const renamed = renameKey(cfg, row.keyName, raw);
      if (!renamed.ok) { uiAlert(renamed.reason); renderTable(); return; }
      const refs = referencingElements(cfg.keyParameter, row.keyName);
      if (refs.length) {
        runUndoable(`Rename key ${row.keyName} → ${raw.trim()}`, () => {
          for (const el of refs) {
            el.properties = { ...(el.properties ?? {}), [cfg.keyParameter]: raw.trim() };
          }
          return refs.length;
        });
        rebuildAuthored();
      }
      currentDefinition = {
        ...currentDefinition, keySchedule: renamed.cfg,
        columns: keyScheduleColumns(renamed.cfg), updatedAt: Date.now(),
      };
    } else if (isParamColumnKey(col.key)) {
      const field = paramNameFromKey(col.key);
      const existing = cfg.keys.find((k) => k.name === row.keyName)?.values[field];
      const text = raw.trim();
      let value: string | number | null = text === "" ? null : text;
      if (typeof existing === "number" && text) {
        const n = Number(text.replace(/,/g, ""));
        if (!Number.isFinite(n)) {
          uiAlert(`"${raw}" is not a number — "${field}" holds a numeric value on this key.`);
          renderTable();
          return;
        }
        value = n;
      }
      const set = setKeyDrivenValue(cfg, row.keyName, field, value);
      if (!set.ok) { uiAlert(set.reason); renderTable(); return; }
      currentDefinition = {
        ...currentDefinition, keySchedule: set.cfg, updatedAt: Date.now(),
      };
    } else {
      return;
    }
    persistCurrentDefinition();
    renderControls();
    void regenerate();
    return;
  }

  const link = row.link;
  if (!link?.authoredId) {
    uiAlert("This row is not linked to an editable element.");
    renderTable();
    return;
  }

  if (link.kind === "room" || link.kind === "area") {
    try { roomsStore.boot(); } catch { /* already booted */ }
    const record = link.kind === "room"
      ? roomsStore.getRoom(link.authoredId)
      : roomsStore.getArea(link.authoredId);
    if (!record) {
      uiAlert(`This ${link.kind} no longer exists — run the schedule again.`);
      void regenerate();
      return;
    }
    const before = JSON.parse(JSON.stringify(record));
    const others = (link.kind === "room" ? roomsStore.listRooms() : roomsStore.listAreas())
      .filter((r) => r.id !== record.id)
      .map((r) => r.number);
    const result = applySpatialCellEdit(record as any, link.kind, col.key, raw, {
      otherNumbers: others,
    });
    if (!result.ok) {
      // applySpatialCellEdit mutates only on success, but restore
      // defensively so a refusal can never leave a half-write.
      Object.assign(record, before);
      uiAlert(result.reason);
      renderTable();
      return;
    }
    const after = JSON.parse(JSON.stringify(record));
    const restore = (snap: any) => {
      // Replace, not merge: a cleared field (department deleted by
      // the edit) must come back on undo and go again on redo —
      // Object.assign alone would keep it forever.
      for (const k of Object.keys(record)) {
        if (!(k in snap)) delete (record as any)[k];
      }
      if (link.kind === "room") roomsStore.updateRoom(record.id, snap);
      else roomsStore.updateArea(record.id, snap);
      notifyModuleStateChanged();
      void regenerate();
    };
    // Persist through the store + mark the project dirty; one
    // history step, the same stack element edits use.
    if (link.kind === "room") roomsStore.updateRoom(record.id, after);
    else roomsStore.updateArea(record.id, after);
    notifyModuleStateChanged();
    history.push({
      label: `Schedule edit · ${result.label}`,
      apply: () => restore(after),
      revert: () => restore(before),
    });
    void regenerate();
    return;
  }

  if (link.kind !== "authored") return;
  const el = getElements().find((e) => e.id === link.authoredId);
  if (!el) {
    uiAlert("This element no longer exists — run the schedule again.");
    void regenerate();
    return;
  }
  const otherMarks = getElements()
    .filter((e) => e.id !== el.id)
    .map((e) => elementMark(e));
  let materialId: string | null = null;
  if (col.key === "material" && raw.trim()) {
    ensureDefaultMaterials();
    materialId = findMaterial(raw.trim())?.id ?? null;
  }
  // Validate on a clone first: a refusal must change nothing and
  // record no undo step.
  const probe = JSON.parse(JSON.stringify(el));
  const check = applyAuthoredCellEdit(probe, col.key, raw, { otherMarks, materialId });
  if (!check.ok) {
    uiAlert(check.reason);
    renderTable();
    return;
  }
  const result = runUndoable(`Schedule edit · ${check.label}`, () =>
    applyAuthoredCellEdit(el as any, col.key, raw, { otherMarks, materialId }),
  );
  if (!result.ok) {
    uiAlert(result.reason);
    renderTable();
    return;
  }
  rebuildAuthored();
  void regenerate();
}

/** Open the inline editor inside a cell. Enter commits, Esc cancels. */
function openCellEditor(
  td: HTMLTableCellElement,
  row: ScheduleRow,
  col: ScheduleColumn,
  editorKind: "text" | "key-select",
): void {
  const current = row.values[col.key];
  td.innerHTML = "";
  td.onclick = (e) => e.stopPropagation();
  td.ondblclick = (e) => e.stopPropagation();

  const finish = (commit: boolean, value: string) => {
    if (commit) commitCellEdit(row, col, value);
    else renderTable();
  };

  if (editorKind === "key-select") {
    const found = keyParameterForColumn(col.key, savedKeyDefs());
    const sel = document.createElement("select");
    sel.style.cssText = `${DIALOG_INP};width:100%`;
    sel.innerHTML =
      `<option value="">(no key)</option>` +
      (found?.cfg.keys ?? [])
        .map((k) => `<option value="${escapeHtml(k.name)}">${escapeHtml(k.name)}</option>`)
        .join("");
    sel.value = typeof current === "string" ? current : "";
    sel.onchange = () => finish(true, sel.value);
    sel.onkeydown = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); finish(false, ""); }
    };
    sel.onblur = () => { if (td.contains(sel)) renderTable(); };
    td.appendChild(sel);
    sel.focus();
    return;
  }

  const input = document.createElement("input");
  input.type = "text";
  input.value = current == null ? "" : String(current);
  input.style.cssText = `${DIALOG_INP};width:100%`;
  input.title = "Enter commits · Esc cancels";
  if (col.key === "material") {
    // Library materials as suggestions; a free-typed name is kept
    // as a declared material name (no invented library entry).
    ensureDefaultMaterials();
    const listId = `obs-material-list-${Math.random().toString(16).slice(2)}`;
    const datalist = document.createElement("datalist");
    datalist.id = listId;
    datalist.innerHTML = listMaterials()
      .map((m) => `<option value="${escapeHtml(m.name)}"></option>`)
      .join("");
    input.setAttribute("list", listId);
    td.appendChild(datalist);
  }
  input.onkeydown = (e) => {
    if (e.key === "Enter") finish(true, input.value);
    else if (e.key === "Escape") { e.stopPropagation(); finish(false, ""); }
  };
  input.onblur = () => { if (td.contains(input)) renderTable(); };
  td.appendChild(input);
  input.focus();
  input.select();
}

/* ═════════════════════════════════════════════════════════════════════════
   Table rendering
   ═════════════════════════════════════════════════════════════════════════ */
function renderTable(): void {
  tableWrap.innerHTML = "";

  if (currentDiff) {
    renderDiffView();
    return;
  }

  if (!currentRun) {
    const empty = document.createElement("div");
    empty.style.cssText =
      "padding:40px;text-align:center;color:var(--text-tertiary,#6b7280)";
    empty.textContent = "No schedule generated yet — press Run.";
    tableWrap.appendChild(empty);
    return;
  }

  const cols = currentDefinition.columns.filter((c) => visibleColumns.has(c.key));
  if (!cols.length) {
    const empty = document.createElement("div");
    empty.style.cssText =
      "padding:40px;text-align:center;color:var(--text-tertiary,#6b7280)";
    empty.textContent = "All columns hidden.";
    tableWrap.appendChild(empty);
    return;
  }

  // Honest empty state: filters that excluded real rows are not
  // "no elements" (Batch 7 Wave 2) — same wording as the sheet.
  if (!currentRun.rows.some((r) => !r.subtotal)) {
    const empty = document.createElement("div");
    empty.style.cssText =
      "padding:28px;text-align:center;color:var(--text-tertiary,#6b7280)";
    const filtered = currentRun.filteredOutCount ?? 0;
    const kind = definitionKind(currentDefinition);
    empty.textContent = filtered > 0
      ? `0 rows — filters exclude everything (${filtered} excluded).`
      : kind === "key"
        ? "No keys yet — add one with Keys… above."
        : kind === "material"
          ? "No authored elements in this category to take off."
          : "No elements in this category.";
    tableWrap.appendChild(empty);
  }

  const table = document.createElement("table");
  table.style.cssText =
    "width:100%;border-collapse:collapse;font:12px system-ui;background:var(--bg-base,#0b0d12)";

  const thead = document.createElement("thead");
  thead.style.cssText = "position:sticky;top:0;z-index:2";
  const headRow = document.createElement("tr");
  headRow.style.cssText = "background:var(--bg-surface,#12141b)";

  // The arrow derives from the definition's sort keys — the same keys the
  // generator sorts by — so it always describes the actual row order.
  const primarySort = primarySortKey(currentDefinition);
  for (const col of cols) {
    const th = document.createElement("th");
    th.style.cssText =
      `padding:8px 10px;text-align:${scheduleColumnAlign(col)};font-weight:600;font-size:11px;` +
      "color:var(--text-secondary,#a0a6b5);text-transform:uppercase;letter-spacing:0.5px;" +
      "border-bottom:1px solid var(--border-default,#2a2e3a);cursor:pointer;white-space:nowrap;" +
      `width:${col.width ?? 120}px`;
    const arrow =
      primarySort?.key === col.key ? (primarySort.dir === "asc" ? " ▲" : " ▼") : "";
    const fn = col.format === "formula" ? " ƒ" : "";
    th.textContent = scheduleHeaderText(col, scheduleUnitsFromConfig(units.getConfig())) + fn + arrow;
    th.title = col.help ?? `Sort by ${col.header}`;
    th.onclick = () => {
      // Sorting is part of the definition (Revit Sorting/Grouping): write
      // it there and regenerate, like the grouping chips. Reordering the
      // rendered rows here would shred interleaved group/subtotal rows.
      const next = nextSortForColumn(currentDefinition, col.key);
      currentDefinition.sortKeys = [next];
      currentDefinition.sortBy = col.key;
      // A saved schedule placed on a sheet re-runs its stored definition,
      // so persist the new order or the sheet would print a different one.
      if (listSavedSchedules().some((s) => s.id === currentDefinition.id)) {
        saveSchedule(currentDefinition);
      }
      void regenerate();
    };
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  let dataRows = 0;
  const keyParameters = savedKeyDefs()
    .map((d) => d.keySchedule?.keyParameter ?? "")
    .filter(Boolean);
  for (const r of currentRun.rows) {
    const isSubtotal = !!r.subtotal;
    if (r.embedded) {
      // Embedded sub-row: its own fields as one indented summary
      // line under the parent (same text the sheet prints). The
      // child element is still selectable by clicking the row.
      const tr = document.createElement("tr");
      tr.style.cssText =
        "border-bottom:1px solid var(--border-subtle,#1e2029);cursor:pointer;" +
        "color:var(--text-secondary,#a0a6b5);background:rgba(56,189,248,.03)";
      tr.title = "Embedded element — click to select it in the model";
      tr.onclick = () => void selectLinked(r);
      const td = document.createElement("td");
      td.colSpan = cols.length;
      td.style.cssText = "padding:5px 10px 5px 34px;font-size:11.5px";
      td.textContent = `↳ ${embeddedRowSummary(
        currentDefinition.embedded?.columns ?? [],
        r.values,
        scheduleUnitsFromConfig(units.getConfig()),
      )}`;
      tr.appendChild(td);
      tbody.appendChild(tr);
      continue;
    }
    const tr = document.createElement("tr");
    tr.style.cssText =
      "border-bottom:1px solid var(--border-subtle,#1e2029);cursor:pointer";
    if (isSubtotal) {
      tr.style.background = "rgba(56,189,248,.06)";
      tr.style.fontWeight = "600";
    }
    tr.onmouseenter = () => {
      if (!isSubtotal) tr.style.background = "var(--bg-hover,#232633)";
    };
    tr.onmouseleave = () => {
      tr.style.background = isSubtotal ? "rgba(56,189,248,.06)" : "";
    };
    tr.onclick = () => void selectLinked(r);

    for (let i = 0; i < cols.length; i++) {
      const col = cols[i];
      const td = document.createElement("td");
      const isNum = col.format !== "text" && col.format !== "date" && col.format !== "image";
      const padLeft = i === 0 ? 10 + (r.depth ?? 0) * 16 : 10;
      td.style.cssText =
        `padding:6px 10px 6px ${padLeft}px;font-size:12px;` +
        `text-align:${scheduleColumnAlign(col)};` +
        (isNum ? "font-family:var(--font-mono,monospace);" : "");

      let value: any;
      if (isSubtotal && r.subtotalValues && col.key in r.subtotalValues) {
        value = r.subtotalValues[col.key];
      } else if (isSubtotal && col.key in r.values) {
        value = r.values[col.key];
      } else {
        value = r.values[col.key] ?? null;
      }

      if (isImageColumn(col) && !isSubtotal) {
        // Image column (Wave 4): thumbnail, with an honest stated
        // placeholder — never a broken-image icon in silence.
        const ref = sanitizeImageRef(value);
        if (ref) {
          const img = document.createElement("img");
          img.src = ref;
          img.alt = `${col.header} image`;
          img.style.cssText =
            "height:36px;max-width:90px;object-fit:contain;display:block";
          img.onerror = () => {
            img.replaceWith(
              Object.assign(document.createElement("span"), {
                textContent: "(image could not load)",
              }),
            );
          };
          td.appendChild(img);
        } else {
          td.textContent = value ? "(not an image reference)" : "(no image)";
          td.style.color = "var(--text-tertiary,#6b7280)";
        }
      } else {
        td.textContent = formatCell(col, value);
      }

      if (!isSubtotal) {
        const style = cellStyle(r, col);
        if (style.bg) td.style.background = style.bg;
        if (style.fg) td.style.color = style.fg;
      } else if (i === 0) {
        td.style.color = "var(--accent,#38bdf8)";
      }

      // Write-back (Wave 3): writable cells open an inline editor
      // on double-click or via the ✎ button; read-only cells state
      // why in their tooltip instead of silently ignoring the user.
      const editability = cellEditability(currentDefinition, r, col, { keyParameters });
      if (editability.editable) {
        td.title = editability.editor === "key-select"
          ? "Key assignment — double-click to choose a key"
          : "Double-click to edit (Enter commits, Esc cancels)";
        td.style.cursor = "text";
        td.ondblclick = (e) => {
          e.stopPropagation();
          openCellEditor(td, r, col, editability.editor ?? "text");
        };
        const editBtn = document.createElement("button");
        editBtn.textContent = "✎";
        editBtn.title = td.title;
        editBtn.style.cssText =
          "margin-inline-start:6px;padding:0 4px;background:transparent;border:none;" +
          "color:var(--text-tertiary,#6b7280);cursor:pointer;font-size:11px";
        editBtn.onclick = (e) => {
          e.stopPropagation();
          openCellEditor(td, r, col, editability.editor ?? "text");
        };
        td.appendChild(editBtn);
      } else if (editability.reason) {
        td.title = `Read-only — ${editability.reason}`;
      }

      tr.appendChild(td);
    }
    tbody.appendChild(tr);
    if (!isSubtotal) dataRows++;
  }
  table.appendChild(tbody);

  if (currentDefinition.showTotals !== false && currentRun.totals) {
    const tfoot = document.createElement("tfoot");
    tfoot.style.cssText =
      "position:sticky;bottom:0;background:var(--bg-surface,#12141b);" +
      "border-top:2px solid var(--border-strong,#3d4250)";
    const tr = document.createElement("tr");
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i];
      const td = document.createElement("td");
      td.style.cssText = "padding:8px 10px;font-weight:700;font-size:12px;";
      if (i === 0) {
        td.textContent = `Grand total (${dataRows} rows)`;
        td.style.color = "var(--text-primary,#e8eaf0)";
      } else if (col.format !== "text" && col.format !== "date" && col.format !== "image") {
        const t = currentRun.totals[col.key];
        td.textContent = t != null ? formatCell(col, t) : "";
        td.style.textAlign = scheduleColumnAlign(col);
        td.style.fontFamily = "var(--font-mono,monospace)";
        td.style.color = "var(--accent,#38bdf8)";
      }
      tr.appendChild(td);
    }
    tfoot.appendChild(tr);
    table.appendChild(tfoot);
  }

  tableWrap.appendChild(table);
}

/* ═════════════════════════════════════════════════════════════════════════
   Diff view
   ═════════════════════════════════════════════════════════════════════════ */
function renderDiffView(): void {
  if (!currentDiff) return;
  const diff = currentDiff;

  const banner = document.createElement("div");
  banner.style.cssText =
    "padding:10px 14px;background:var(--bg-surface,#12141b);" +
    "border-bottom:1px solid var(--border-default,#2a2e3a);" +
    "display:flex;align-items:center;gap:12px;font-size:12px";
  banner.innerHTML =
    `<b>Diff against "${escapeHtml(diff.snapshotLabel)}"</b> ` +
    `<span style="opacity:.6">(${fmtDateTime(diff.snapshotAt)})</span>` +
    `<span style="margin-inline-start:auto;opacity:.7">${summarizeDiff(diff)}</span>`;

  const back = document.createElement("button");
  back.textContent = "← Back to table";
  back.style.cssText =
    "padding:4px 10px;background:var(--bg-elevated,#181a23);color:var(--text-primary,#e8eaf0);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:4px;cursor:pointer;font-size:11px";
  back.onclick = () => {
    currentDiff = null;
    renderTable();
  };
  banner.appendChild(back);

  const container = document.createElement("div");
  container.style.cssText = "padding:14px";

  const section = (title: string, color: string, entries: any[], renderer: (e: any) => HTMLElement) => {
    const s = document.createElement("div");
    s.style.cssText = "margin-bottom:16px";
    const h = document.createElement("div");
    h.textContent = `${title} (${entries.length})`;
    h.style.cssText =
      `font-weight:700;font-size:12px;color:${color};margin-bottom:6px;` +
      "padding-bottom:4px;border-bottom:1px solid var(--border-subtle,#1e2029)";
    s.appendChild(h);
    if (!entries.length) {
      const empty = document.createElement("div");
      empty.textContent = "None.";
      empty.style.cssText = "font-size:11px;opacity:.6";
      s.appendChild(empty);
      return s;
    }
    for (const e of entries.slice(0, 100)) s.appendChild(renderer(e));
    return s;
  };

  container.appendChild(
    section("Added", "#22c55e", diff.added, (e) => {
      const row = document.createElement("div");
      row.style.cssText =
        "padding:6px 8px;background:rgba(34,197,94,.08);border-inline-start:3px solid #22c55e;" +
        "border-radius:4px;margin:3px 0;font-size:11px";
      row.textContent = `${e.rowId} — ${describeValues(e.values)}`;
      return row;
    }),
  );

  container.appendChild(
    section("Removed", "#ef4444", diff.removed, (e) => {
      const row = document.createElement("div");
      row.style.cssText =
        "padding:6px 8px;background:rgba(239,68,68,.08);border-inline-start:3px solid #ef4444;" +
        "border-radius:4px;margin:3px 0;font-size:11px";
      row.textContent = `${e.rowId} — ${describeValues(e.values)}`;
      return row;
    }),
  );

  container.appendChild(
    section("Changed", "#f59e0b", diff.changed, (e) => {
      const row = document.createElement("div");
      row.style.cssText =
        "padding:6px 8px;background:rgba(245,158,11,.08);border-inline-start:3px solid #f59e0b;" +
        "border-radius:4px;margin:3px 0;font-size:11px";
      const lines = (e.changedColumns ?? []).slice(0, 8).map(
        (c: any) =>
          `<div style="opacity:.85;font-family:var(--font-mono,monospace)">` +
          `${c.key}: <s style="opacity:.6">${String(c.before ?? "—")}</s> → <b>${String(c.after ?? "—")}</b></div>`,
      );
      row.innerHTML = `<div style="font-weight:600">${escapeHtml(e.rowId)}</div>` + lines.join("");
      return row;
    }),
  );

  tableWrap.appendChild(banner);
  tableWrap.appendChild(container);
}

function describeValues(values: Record<string, any>): string {
  const keys = Object.keys(values).slice(0, 3);
  return keys.map((k) => `${k}=${values[k]}`).join(" · ") || "(no values)";
}

/* ═════════════════════════════════════════════════════════════════════════
   Regenerate
   ═════════════════════════════════════════════════════════════════════════ */
async function regenerate(): Promise<void> {
  if (running) return;
  running = true;
  loading.style.display = "flex";
  loadingBarInner.style.width = "0%";
  cancelHandle = { cancelled: false };

  try {
    clearIfcScheduleCache();
    const run = await runSchedule(currentDefinition, {
      signal: cancelHandle,
      onProgress: (p) => {
        loadingText.textContent = p.phase;
        loadingBarInner.style.width = `${Math.min(95, (p.current / Math.max(1, p.total)) * 100)}%`;
      },
    });
    if (cancelHandle.cancelled) return;
    currentRun = run;
    lastRunAuthored = authoredSignal();
    currentDiff = null;
    renderTable();
    renderFooter();
  } catch (err) {
    console.error("[schedule] failed", err);
    uiAlert("Schedule generation failed — see console.");
  } finally {
    running = false;
    loading.style.display = "none";
    cancelHandle = null;
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Snapshot / diff
   ═════════════════════════════════════════════════════════════════════════ */
async function takeSnapshotNow(): Promise<void> {
  if (!currentRun) {
    uiAlert("Run the schedule first.");
    return;
  }
  const run = currentRun;
  const label = await promptLine("Take snapshot", "Snapshot label:", `Run ${fmtDateTime()}`);
  if (label == null) return;
  takeSnapshot(run, label);
  uiAlert(`Snapshot saved with ${run.rows.length} rows.`);
}

function showLatestDiff(): void {
  if (!currentRun) {
    uiAlert("Run the schedule first.");
    return;
  }
  const snaps = listSnapshots(currentDefinition.id);
  if (!snaps.length) {
    uiAlert("No snapshots for this schedule yet. Take one first.");
    return;
  }
  currentDiff = diffAgainstSnapshot(currentRun, snaps[0]);
  renderTable();
}

/* ═════════════════════════════════════════════════════════════════════════
   Row link
   ═════════════════════════════════════════════════════════════════════════ */
async function selectLinked(row: ScheduleRow) {
  if (row.subtotal || !row.link) return;
  try {
    const sel = (ctx.features as any).selection;
    if (row.link.kind === "ifc" && row.link.modelId != null && row.link.localId != null) {
      if (sel?.replace) {
        sel.replace({ [row.link.modelId]: new Set([row.link.localId]) });
        await sel.applyToHighlighter?.();
      }
      try {
        const cam = await import("./camera-tools");
        await cam.fitToMap?.({ [row.link.modelId]: new Set([row.link.localId]) } as any);
      } catch {
        /* */
      }
    } else if (row.link.kind === "authored" && row.link.authoredId) {
      const authoring = (ctx.features as any).authoring;
      if (authoring?.selectAllAuthored) {
        authoring.selectAllAuthored([row.link.authoredId]);
      }
    }
  } catch (err) {
    console.warn("[schedule] select failed", err);
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Footer
   ═════════════════════════════════════════════════════════════════════════ */
function renderFooter(): void {
  footer.innerHTML = "";
  const info = document.createElement("span");
  info.style.cssText = "opacity:.75";
  if (currentRun) {
    const dataRows = currentRun.rows.filter((r) => !r.subtotal && !r.embedded).length;
    const embeddedRows = currentRun.rows.filter((r) => r.embedded).length;
    info.textContent =
      `${dataRows} rows · ` +
      (embeddedRows ? `${embeddedRows} embedded · ` : "") +
      (currentRun.filteredOutCount
        ? `${currentRun.filteredOutCount} filtered out · `
        : "") +
      `${currentRun.rows.filter((r) => r.source === "authored" && !r.embedded).length} authored · ` +
      `${currentRun.rows.filter((r) => r.source === "ifc").length} IFC · ` +
      `${currentRun.rows.filter((r) => r.subtotal).length} group rows · ` +
      `generated ${fmtTime(currentRun.generatedAt)}`;
  } else {
    info.textContent = "No schedule yet";
  }
  const savedCount = listSavedSchedules().length;

  const footBtn = (label: string, title: string, onclick: () => void) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.title = title;
    b.style.cssText =
      "padding:3px 10px;background:var(--bg-elevated,#181a23);" +
      "color:var(--text-primary,#e8eaf0);border:1px solid var(--border-default,#2a2e3a);" +
      "border-radius:4px;cursor:pointer;font-size:11px;white-space:nowrap";
    b.onclick = onclick;
    return b;
  };
  const placeBtn = footBtn(
    "Place on sheet…",
    "Place this schedule on a sheet you choose (or a new sheet), sized to the table at 1:1 paper scale",
    () => void openPlaceDialog(),
  );
  placeBtn.style.marginInlineStart = "auto";
  const splitBtn = footBtn(
    "Split…",
    "Split this schedule across viewports/sheets by row range, with continuation titles",
    () => void openSplitDialog(),
  );
  const csvBtn = footBtn(
    "Export CSV",
    "Download the current run as CSV — visible columns, formatted as shown, group/subtotal rows marked",
    () => void exportRun("csv"),
  );
  const xlsxBtn = footBtn(
    "Export Excel",
    "Download the current run as .xlsx — visible columns, numeric cells as numbers (SI, unit in header), group/subtotal rows marked",
    () => void exportRun("xlsx"),
  );

  const hint = document.createElement("span");
  hint.style.cssText = "opacity:.55";
  hint.textContent =
    `${savedCount} saved · double-click a cell to edit · ƒ = formula · Esc to close`;
  footer.append(info, placeBtn, splitBtn, csvBtn, xlsxBtn, hint);
}

/* ═════════════════════════════════════════════════════════════════════════
   Placement, splitting, run export (Batch 7 Wave 4, audit 67/69)

   Place on sheet used to drop a fixed 300x200 viewport at 20,20 on
   the FIRST sheet. Now: a sheet picker (existing sheet or a new
   sheet with a name), the viewport sized from the actual table
   layout at true 1:1 (fitMode "scale", view scale 1 — content-fit
   would rescale the table text), positioned at the first free spot.
   Schedules may repeat across sheets (Batch 6 guard exempts them).
   A placed schedule re-runs its stored definition on every sheet
   render, so definition/model edits update it live.
   ═════════════════════════════════════════════════════════════════════════ */

/** Fresh run for placement/export sizing; null when generation failed. */
async function ensureFreshRun(): Promise<ScheduleRun | null> {
  await regenerate();
  return currentRun;
}

function requireSaved(): boolean {
  if (!listSavedSchedules().some((x) => x.id === currentDefinition.id)) {
    uiAlert("Save the schedule first, then place it on a sheet.");
    return false;
  }
  // The sheet re-runs the STORED definition: persist panel edits so
  // paper and panel can never disagree.
  persistCurrentDefinition();
  return true;
}

/** The schedule view for this definition (whole, or one split part). */
function ensureScheduleView(part?: SchedulePartSpec) {
  const id = currentDefinition.id;
  const name = currentDefinition.name || "Schedule";
  const existing = listViews().find(
    (v) =>
      v.kind === "schedule" &&
      v.schedule?.scheduleId === id &&
      (part
        ? v.schedule?.part?.index === part.index &&
          v.schedule?.part?.count === part.count &&
          v.schedule?.part?.rowsPerPart === part.rowsPerPart
        : !v.schedule?.part),
  );
  if (existing) return existing;
  const created = createView(
    "schedule",
    part ? schedulePartTitle(name, part) : name,
  );
  updateView(created.id, {
    schedule: { scheduleId: id, ...(part ? { part } : {}) },
    scale: 1,
  });
  return getViewDef(created.id) ?? created;
}

/** True paper size (mm) of the table for a run (or one split part). */
function tableSizeMM(run: ScheduleRun, part?: SchedulePartSpec): { w: number; h: number } {
  const unitsCfg = scheduleUnitsFromConfig(units.getConfig());
  const isLast = !part || part.index >= part.count;
  const defn = isLast
    ? currentDefinition
    : { ...currentDefinition, showTotals: false };
  const rows = part ? sliceSchedulePart(currentDefinition, run.rows, part) : run.rows;
  const layout = layoutScheduleTable(defn, { ...run, rows }, unitsCfg, {
    title: part ? schedulePartTitle(currentDefinition.name, part) : undefined,
  });
  return {
    w: Math.ceil(layout.tableW) + 8,
    h: Math.ceil(layout.tableH + SCHEDULE_TITLE_H_MM) + 8,
  };
}

/**
 * Drop one schedule viewport on a sheet at the first free spot.
 * Returns a human outcome; never claims a clean placement when the
 * sheet had no room (cascade fallback is stated).
 */
function placeScheduleViewport(
  sheetId: string,
  viewId: string,
  title: string,
  size: { w: number; h: number },
): { ok: boolean; message: string } {
  const sheet = listSheets().find((x) => x.id === sheetId);
  if (!sheet) return { ok: false, message: `Sheet no longer exists — "${title}" was not placed.` };
  const sizeMm = getSheetSizeMm(sheet.size, sheet.orientation);
  const w = Math.min(Math.max(60, size.w), Math.max(60, sizeMm.w - 40));
  const h = Math.min(Math.max(40, size.h), Math.max(40, sizeMm.h - 60));
  const spot = findFreeViewportSpot(
    sheet.viewports.map((v) => ({ x: v.x, y: v.y, w: v.width, h: v.height })),
    { w, h },
    { width: sizeMm.w, height: sizeMm.h },
  );
  const placed = addViewport(sheet.id, {
    viewId,
    viewType: "schedule",
    x: spot.x,
    y: spot.y,
    width: w,
    height: h,
    scale: "1:1",
    fitMode: "scale",
    title,
  });
  if (!placed) {
    return { ok: false, message: `Could not place "${title}" — sheet ${sheet.number} no longer exists.` };
  }
  const overflow =
    size.w > w || size.h > h
      ? ` The table (${size.w}×${size.h} mm) is larger than the sheet allows, so the viewport was clamped — split the schedule or use a larger sheet.`
      : "";
  return {
    ok: true,
    message: spot.placed
      ? `Placed "${title}" on sheet ${sheet.number} at ${w}×${h} mm (1:1).${overflow}`
      : `Placed "${title}" on sheet ${sheet.number} at ${w}×${h} mm (1:1), overlapping another viewport — no free area was large enough. Drag it into place.${overflow}`,
  };
}

/** Sheet picker rows shared by Place and Split dialogs. */
function sheetPickerRows(card: HTMLElement): {
  read: () => { sheetId: string | null; newSheetName: string | null };
} {
  const sheets = listSheets();
  const label = document.createElement("div");
  label.textContent = "Sheet";
  label.style.cssText = "font:600 11px system-ui;margin:8px 0 4px";
  card.appendChild(label);
  const sel = document.createElement("select");
  sel.style.cssText = `${DIALOG_INP};width:100%`;
  sel.setAttribute("aria-label", "Sheet to place on");
  sel.innerHTML =
    sheets
      .map(
        (sh) =>
          `<option value="${escapeHtml(sh.id)}">${escapeHtml(sh.number)} — ${escapeHtml(sh.name)} (${sh.viewports.length} viewport${sh.viewports.length === 1 ? "" : "s"})</option>`,
      )
      .join("") + `<option value="__new__">＋ New sheet…</option>`;
  if (!sheets.length) sel.value = "__new__";
  card.appendChild(sel);
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.placeholder = "New sheet name";
  nameInput.value = `Schedules — ${currentDefinition.name || "Schedule"}`;
  nameInput.style.cssText = `${DIALOG_INP};width:100%;margin-top:6px;display:none`;
  nameInput.setAttribute("aria-label", "New sheet name");
  card.appendChild(nameInput);
  const sync = () => {
    nameInput.style.display = sel.value === "__new__" ? "block" : "none";
  };
  sel.onchange = sync;
  sync();
  return {
    read: () =>
      sel.value === "__new__"
        ? { sheetId: null, newSheetName: nameInput.value.trim() || `Schedules — ${currentDefinition.name || "Schedule"}` }
        : { sheetId: sel.value, newSheetName: null },
  };
}

async function openPlaceDialog(): Promise<void> {
  if (!requireSaved()) return;
  const run = await ensureFreshRun();
  if (!run) return;
  const size = tableSizeMM(run);
  const { back, card } = dialogShell(`Place on sheet — ${currentDefinition.name || "Schedule"}`);
  card.appendChild(dialogNote(
    `The viewport is sized to the table (${size.w}×${size.h} mm at 1:1) and placed at the ` +
    `first free spot. The placed schedule re-runs live when the definition or model changes. ` +
    `Schedules may be placed on more than one sheet.`,
  ));
  const picker = sheetPickerRows(card);
  card.appendChild(dialogActions(back, "Place", () => {
    const choice = picker.read();
    const sheet = choice.sheetId
      ? listSheets().find((x) => x.id === choice.sheetId)
      : createSheet({ name: choice.newSheetName ?? undefined });
    if (!sheet) {
      uiAlert("That sheet no longer exists — pick another.");
      return;
    }
    const view = ensureScheduleView();
    const outcome = placeScheduleViewport(
      sheet.id, view.id, currentDefinition.name || "Schedule", size,
    );
    back.remove();
    uiAlert(outcome.message);
    if (outcome.ok) openSheets2dPanel();
  }));
}

async function openSplitDialog(): Promise<void> {
  if (!requireSaved()) return;
  const run = await ensureFreshRun();
  if (!run) return;
  const dataRows = countDataRows(run.rows);
  const { back, card } = dialogShell(`Split schedule — ${currentDefinition.name || "Schedule"}`);
  card.appendChild(dialogNote(
    `${dataRows} data rows. Each part becomes its own schedule view titled ` +
    `"${currentDefinition.name || "Schedule"} (1 of N)", "(2 of N)"… with headers repeated; ` +
    `a part starting mid-group repeats its group header marked "(continued)"; ` +
    `grand totals print on the last part only. Parts slice the current run at render ` +
    `time, so editing the definition or model reflows them — re-split if the row count ` +
    `changes a lot. Continuation parts go on following new sheets, or all on the chosen sheet.`,
  ));

  const modeLabel = document.createElement("div");
  modeLabel.textContent = "Split by";
  modeLabel.style.cssText = "font:600 11px system-ui;margin:8px 0 4px";
  card.appendChild(modeLabel);
  const modeSel = document.createElement("select");
  modeSel.style.cssText = `${DIALOG_INP};width:100%`;
  modeSel.setAttribute("aria-label", "Split by");
  modeSel.innerHTML =
    `<option value="rows">Rows per part</option><option value="parts">Number of parts</option>`;
  card.appendChild(modeSel);
  const amount = document.createElement("input");
  amount.type = "number";
  amount.min = "1";
  amount.value = String(Math.max(1, Math.ceil(dataRows / 2)));
  amount.style.cssText = `${DIALOG_INP};width:100%;margin-top:6px`;
  amount.setAttribute("aria-label", "Split amount");
  card.appendChild(amount);
  modeSel.onchange = () => {
    amount.value = modeSel.value === "parts" ? "2" : String(Math.max(1, Math.ceil(dataRows / 2)));
  };

  const whereLabel = document.createElement("div");
  whereLabel.textContent = "Continuation parts";
  whereLabel.style.cssText = "font:600 11px system-ui;margin:10px 0 4px";
  card.appendChild(whereLabel);
  const whereSel = document.createElement("select");
  whereSel.style.cssText = `${DIALOG_INP};width:100%`;
  whereSel.setAttribute("aria-label", "Continuation parts placement");
  whereSel.innerHTML =
    `<option value="following">Following new sheets (one part per sheet)</option>` +
    `<option value="same">Same sheet as part 1</option>`;
  card.appendChild(whereSel);

  const picker = sheetPickerRows(card);
  card.appendChild(dialogActions(back, "Split & place", () => {
    const n = Number(amount.value);
    const plan = planScheduleSplit(
      dataRows,
      modeSel.value === "parts" ? { parts: n } : { rowsPerPart: n },
    );
    if (!plan.ok) {
      uiAlert(plan.reason);
      return;
    }
    const choice = picker.read();
    let sheet = choice.sheetId
      ? listSheets().find((x) => x.id === choice.sheetId)
      : createSheet({ name: choice.newSheetName ?? undefined });
    if (!sheet) {
      uiAlert("That sheet no longer exists — pick another.");
      return;
    }
    const messages: string[] = [];
    for (const part of plan.parts) {
      if (part.index > 1 && whereSel.value === "following") {
        sheet = createSheet({
          name: `${currentDefinition.name || "Schedule"} (${part.index} of ${part.count})`,
        });
      }
      const view = ensureScheduleView(part);
      const outcome = placeScheduleViewport(
        sheet.id,
        view.id,
        schedulePartTitle(currentDefinition.name || "Schedule", part),
        tableSizeMM(run, part),
      );
      messages.push(outcome.message);
      if (!outcome.ok) break;
    }
    back.remove();
    uiAlert(messages.join(" "));
    openSheets2dPanel();
  }));
}

/** CSV / Excel download of the current run (not the definition). */
async function exportRun(kind: "csv" | "xlsx"): Promise<void> {
  const run = await ensureFreshRun();
  if (!run) return;
  const unitsCfg = scheduleUnitsFromConfig(units.getConfig());
  const filename = scheduleExportFilename(currentDefinition.name || "schedule", kind);
  const blob =
    kind === "csv"
      ? new Blob([scheduleRunToCsv(currentDefinition, run, unitsCfg)], {
          type: "text/csv;charset=utf-8",
        })
      : new Blob(
          [scheduleRunToXlsx(currentDefinition, run, unitsCfg) as unknown as BlobPart],
          {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          },
        );
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
  uiAlert(
    `Exported ${countDataRows(run.rows)} data rows to ${filename} ` +
    `(visible columns; group/subtotal rows marked in the Row column).`,
  );
}

/* ═════════════════════════════════════════════════════════════════════════
   Public
   ═════════════════════════════════════════════════════════════════════════ */
export function toggleSchedules() {
  const visible = overlay.style.display === "flex";
  overlay.style.display = visible ? "none" : "flex";
  if (!visible) {
    visibleColumns = new Set(
      currentDefinition.columns.filter((c) => !c.hidden).map((c) => c.key),
    );
    renderHeader();
    renderControls();
    renderFooter();
    // Fresh data every open: first open, a changed authored model (new wall,
    // inserted door/window, deletion), or a definition swap must not show the
    // previous run. The authored count is the cheap staleness trigger.
    if (!currentRun || lastRunAuthored !== authoredSignal()) void regenerate();
    else renderTable();
  }
}

export function isSchedulesVisible(): boolean {
  return overlay.style.display === "flex";
}

export function setupSchedulesPanel() {
  document.body.appendChild(overlay);
  overlay.append(header, controls, stage, footer);

  // Display-unit change (e.g. metric → imperial) while the panel is open: re-draw with the new units.
  // Data is SI and untouched, so this is a pure re-render, not a re-run.
  try { units.onChange(() => { if (isSchedulesVisible() && currentRun) renderTable(); }); } catch { /* units service unavailable */ }

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isSchedulesVisible()) {
      if (currentDiff) {
        currentDiff = null;
        renderTable();
        return;
      }
      toggleSchedules();
    }
  });

  ctx.features.schedules = {
    toggle: toggleSchedules,
    isVisible: isSchedulesVisible,
    regenerate: () => void regenerate(),
    setDefinition: (def: ScheduleDefinition) => {
      currentDefinition = def;
      visibleColumns = new Set(
        currentDefinition.columns.filter((c) => !c.hidden).map((c) => c.key),
      );
      renderHeader();
      renderControls();
      void regenerate();
    },
    getDefinition: () => currentDefinition,
    takeSnapshot: (label?: string) => currentRun ? takeSnapshot(currentRun, label) : null,
    listSnapshots: () => listSnapshots(currentDefinition.id),
    diffLatest: () => {
      if (!currentRun) return null;
      const snaps = listSnapshots(currentDefinition.id);
      if (!snaps.length) return null;
      currentDiff = diffAgainstSnapshot(currentRun, snaps[0]);
      renderTable();
      return currentDiff;
    },
    clearSnapshots: (id?: string) => {
      if (id) deleteSnapshot(id);
      else for (const s of listSnapshots(currentDefinition.id)) deleteSnapshot(s.id);
    },
    save: () => saveCurrent(),
    listSaved: () => listSavedSchedules(),
    load: (id: string) => {
      const s = getSavedSchedule(id);
      if (!s) return false;
      currentDefinition = s;
      visibleColumns = new Set(
        currentDefinition.columns.filter((c) => !c.hidden).map((c) => c.key),
      );
      renderControls();
      void regenerate();
      renderHeader();
      return true;
    },
    deleteSaved: (id: string) => deleteSchedule(id),
    duplicateSaved: (id: string) => duplicateSchedule(id),
    buildAndSave: (spec: ScheduleSpec) => {
      const def = buildSchedule(spec);
      const stored = saveSchedule(def);
      currentDefinition = stored;
      visibleColumns = new Set(
        currentDefinition.columns.filter((c) => !c.hidden).map((c) => c.key),
      );
      renderControls();
      void regenerate();
      renderHeader();
      return stored;
    },
  };

  // The panel's feature handle historically lived on ctx.features.schedules,
  // but the command palette, the schedule templates and the workspace boot
  // all resolve the panel under the service key "schedulesPanel". Nothing
  // ever registered that service, so every "Toggle Schedules" / "Schedule:
  // …" palette command and the workspace tile silently no-opped. Register
  // the PanelService facade and alias the feature handle under the key the
  // rest of the app looks up.
  try {
    registerService("schedulesPanel", {
      toggle: toggleSchedules,
      isVisible: isSchedulesVisible,
    });
  } catch { /* re-registration during HMR overwrites — safe to ignore */ }
  (ctx.features as Record<string, unknown>).schedulesPanel = ctx.features.schedules;
}