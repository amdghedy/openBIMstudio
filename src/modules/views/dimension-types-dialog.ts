/**
 * Dimension Types dialog (Batch 5 Wave 1).
 *
 * Manage the project's named dimension types: create, duplicate,
 * rename, edit (units format, precision, text size, tick, workspace
 * colour, default offset, line weight) and delete. Every edit writes
 * the project registry immediately — dimensions naming the type
 * restyle on every surface, dimensions naming another type do not —
 * and persists in the project document. There is no Apply step.
 *
 * Honest labels: colour is workspace ink only (sheets print the
 * drawing's annotation ink); offset is the placement default for new
 * dimensions of the type, not a retroactive move of placed ones.
 */

import {
  listDimensionTypes, getDimensionType, createDimensionType,
  duplicateDimensionType, renameDimensionType, updateDimensionType,
  deleteDimensionType, formatDimensionTypeValue,
  type DimensionType, type DimensionUnit, type DimensionTick,
} from "./dimension-types";
import { promptLine, confirmDialog } from "../../features/form-modal";
import { notify } from "../../core/notify";

export interface DimensionTypesDialogOptions {
  /** Type to select on open (the selected dimension's type). */
  selectedTypeId?: string;
  /** Assign the chosen type to the caller's selected dimension. */
  onAssign?: (typeId: string) => void;
  /** How many placed dimensions name a type (delete warning). */
  usageCount?: (typeId: string) => number;
  /** Project unit for the preview of project-following types. */
  projectUnit?: DimensionUnit | null;
}

let root: HTMLDivElement | null = null;
let opts: DimensionTypesDialogOptions = {};
let selectedId: string | null = null;

function esc(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function ensureRoot(): HTMLDivElement {
  if (root) return root;
  root = document.createElement("div");
  root.id = "obs-dimension-types";
  root.style.cssText =
    "position:fixed;inset:0;z-index:9400;background:rgba(0,0,0,.32);" +
    "display:none;align-items:center;justify-content:center;font:13px system-ui,sans-serif";
  root.addEventListener("mousedown", (e) => {
    if (e.target === root) closeDimensionTypesDialog();
  });
  document.body.appendChild(root);
  return root;
}

export function closeDimensionTypesDialog(): void {
  if (root) root.style.display = "none";
}

export function openDimensionTypesDialog(
  options: DimensionTypesDialogOptions = {},
): void {
  opts = options;
  const types = listDimensionTypes();
  selectedId = options.selectedTypeId && types.some((t) => t.id === options.selectedTypeId)
    ? options.selectedTypeId
    : types[0]?.id ?? null;
  const el = ensureRoot();
  el.style.display = "flex";
  render();
}

function fieldRow(label: string, control: string, hint = ""): string {
  return `<label style="display:grid;grid-template-columns:150px 1fr;gap:8px;align-items:center;padding:4px 0">
    <span style="color:#374151">${esc(label)}</span>
    <span>${control}${hint ? `<span style="display:block;color:#6b7280;font-size:11px;margin-top:2px">${esc(hint)}</span>` : ""}</span>
  </label>`;
}

const inputCss = "width:100%;box-sizing:border-box;padding:5px 7px;border:1px solid #d1d5db;border-radius:4px;font:13px system-ui;background:#fff;color:#111827";
const btnCss = "padding:6px 12px;border-radius:5px;border:1px solid #d1d5db;background:#fff;color:#111827;cursor:pointer;font:12px system-ui";

function render(): void {
  if (!root) return;
  const types = listDimensionTypes();
  if (!selectedId || !types.some((t) => t.id === selectedId)) {
    selectedId = types[0]?.id ?? null;
  }
  const type: DimensionType | null = selectedId ? getDimensionType(selectedId) : null;
  const usage = type && opts.usageCount ? opts.usageCount(type.id) : null;
  const preview = type ? formatDimensionTypeValue(3.6, type, opts.projectUnit) : "";

  root.innerHTML = `
  <div role="dialog" aria-label="Dimension types" style="width:min(680px,96vw);max-height:92vh;overflow:auto;background:#fff;color:#111827;border-radius:10px;box-shadow:0 18px 50px rgba(0,0,0,.3);display:flex;flex-direction:column">
    <div style="display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid #e5e7eb">
      <strong style="flex:1;font-size:15px">Dimension Types</strong>
      <button data-act="close" style="${btnCss}">Close</button>
    </div>
    <div style="display:grid;grid-template-columns:220px 1fr;gap:0;min-height:0">
      <div style="border-inline-end:1px solid #e5e7eb;padding:10px">
        <div role="listbox" aria-label="Dimension types" style="display:flex;flex-direction:column;gap:2px">
          ${types.map((t) => `
            <button data-type="${esc(t.id)}" role="option" aria-selected="${t.id === selectedId}"
              style="text-align:start;padding:7px 9px;border-radius:5px;border:1px solid ${t.id === selectedId ? "#2563eb" : "transparent"};background:${t.id === selectedId ? "#eff6ff" : "#fff"};cursor:pointer;font:13px system-ui;color:#111827">
              ${esc(t.name)}${t.seed ? ' <span style="color:#9ca3af;font-size:11px">(preset)</span>' : ""}
            </button>`).join("")}
        </div>
        <div style="display:flex;gap:6px;margin-top:12px;flex-wrap:wrap">
          <button data-act="new" style="${btnCss}">New</button>
          <button data-act="duplicate" style="${btnCss}">Duplicate</button>
          <button data-act="delete" style="${btnCss};color:#b91c1c">Delete</button>
        </div>
        ${usage !== null ? `<p style="color:#6b7280;font-size:12px;line-height:1.5">${usage} placed dimension(s) use this type. Editing it restyles only those.</p>` : ""}
      </div>
      <div style="padding:12px 16px">
        ${type ? `
        ${fieldRow("Name", `<input data-field="name" value="${esc(type.name)}" style="${inputCss}">`)}
        ${fieldRow("Units format", `
          <select data-field="unit" style="${inputCss}">
            ${(["mm", "cm", "m", "ft", "in", "ft-in"] as DimensionUnit[]).map((u) =>
              `<option value="${u}"${u === type.unit && !type.unitFollowsProject ? " selected" : ""}>${u}</option>`).join("")}
            <option value="project"${type.unitFollowsProject ? " selected" : ""}>Project units</option>
          </select>`, "Project units follows the project length unit (ft-in Imperial, mm metric).")}
        ${fieldRow("Precision (decimals)", `<input data-field="precision" type="number" min="0" max="6" step="1" value="${type.precision}" style="${inputCss}">`)}
        ${fieldRow("Text size (mm on paper)", `<input data-field="textSizePt" type="number" min="1" max="12" step="0.1" value="${type.textSizePt}" style="${inputCss}">`)}
        ${fieldRow("Tick / arrow style", `
          <select data-field="tick" style="${inputCss}">
            ${(["diagonal", "dot", "arrow"] as DimensionTick[]).map((t) =>
              `<option value="${t}"${t === type.tick ? " selected" : ""}>${t === "diagonal" ? "Diagonal tick" : t === "dot" ? "Dot" : "Arrow"}</option>`).join("")}
          </select>`)}
        ${fieldRow("Colour (workspace)", `<input data-field="color" type="color" value="${esc(type.color)}" style="width:64px;height:30px;padding:2px;border:1px solid #d1d5db;border-radius:4px;background:#fff">`,
          "Workspace ink only — sheets and PDFs print dimensions in the drawing's annotation ink.")}
        ${fieldRow("Default offset (mm)", `<input data-field="offsetMm" type="number" min="0" max="200" step="1" value="${type.offsetMm}" style="${inputCss}">`,
          "Placement default for new dimensions of this type; placed dimensions keep their offset.")}
        ${fieldRow("Line weight (pt)", `<input data-field="lineWeightPt" type="number" min="0.05" max="2" step="0.01" value="${type.lineWeightPt}" style="${inputCss}">`)}
        <p style="color:#374151;background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;padding:8px 10px">
          Preview: 3.6 m reads <strong>${esc(preview)}</strong> in this type.
        </p>
        ${opts.onAssign ? `<button data-act="assign" style="${btnCss};background:#2563eb;color:#fff;border-color:#2563eb">Assign to selected dimension</button>` : ""}
        ` : "<p>No dimension types.</p>"}
      </div>
    </div>
  </div>`;

  root.querySelectorAll<HTMLButtonElement>("[data-type]").forEach((b) => {
    b.onclick = () => { selectedId = b.dataset.type ?? null; render(); };
  });
  const act = (name: string) =>
    root!.querySelector<HTMLButtonElement>(`[data-act="${name}"]`);
  act("close")!.onclick = () => closeDimensionTypesDialog();
  act("new")!.onclick = async () => {
    const name = await promptLine("New dimension type", "Type name", "New dimension type");
    if (name == null) return;
    const created = createDimensionType({ name: name.trim() || "New dimension type" });
    selectedId = created.id;
    render();
  };
  act("duplicate")!.onclick = () => {
    if (!selectedId) return;
    const copy = duplicateDimensionType(selectedId);
    if (copy) { selectedId = copy.id; render(); }
  };
  act("delete")!.onclick = async () => {
    if (!selectedId || !type) return;
    const n = opts.usageCount ? opts.usageCount(type.id) : 0;
    const ok = await confirmDialog(
      "Delete dimension type",
      n > 0
        ? `${n} placed dimension(s) use "${type.name}". They will draw in the default type instead. Delete the type?`
        : `Delete dimension type "${type.name}"?`,
    );
    if (!ok) return;
    const err = deleteDimensionType(type.id);
    if (err) { notify("warn", err); return; }
    selectedId = listDimensionTypes()[0]?.id ?? null;
    render();
  };
  const assign = act("assign");
  if (assign) assign.onclick = () => {
    if (selectedId && opts.onAssign) {
      opts.onAssign(selectedId);
      closeDimensionTypesDialog();
    }
  };

  root.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-field]").forEach((input) => {
    input.onchange = () => {
      if (!selectedId) return;
      const field = input.dataset.field!;
      if (field === "name") {
        const err = renameDimensionType(selectedId, input.value);
        if (err) notify("warn", err);
      } else if (field === "unit") {
        if (input.value === "project") {
          updateDimensionType(selectedId, { unitFollowsProject: true });
        } else {
          updateDimensionType(selectedId, { unit: input.value as DimensionUnit });
        }
      } else if (field === "tick" || field === "color") {
        updateDimensionType(selectedId, { [field]: input.value } as Partial<DimensionType>);
      } else {
        const v = Number(input.value);
        if (!Number.isFinite(v)) { render(); return; }
        updateDimensionType(selectedId, { [field]: v } as Partial<DimensionType>);
      }
      render();
    };
  });
}
