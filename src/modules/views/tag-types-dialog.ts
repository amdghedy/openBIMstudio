/**
 * Tag Types dialog (Batch 5 Wave 3).
 *
 * Manage the project's named tag types: create, duplicate, rename,
 * edit (category, label parameter, prefix/suffix, paper text size,
 * bubble shape, leader default, orientation, colour) and delete.
 * Every edit writes the project registry immediately — tags naming
 * the type restyle/relabel on every surface, tags naming another
 * type do not — and persists in the project document. There is no
 * Apply step.
 */

import {
  listTagTypes, getTagType, createTagType, duplicateTagType,
  renameTagType, updateTagType, deleteTagType,
  TAG_LABEL_PARAMS, TAG_TYPE_CATEGORIES,
  type TagType, type TagShape, type TagOrientation, type TagLabelParam,
} from "./tag-types";
import { promptLine, confirmDialog } from "../../features/form-modal";
import { notify } from "../../core/notify";

export interface TagTypesDialogOptions {
  /** Type to select on open (the selected tag's type). */
  selectedTypeId?: string;
  /** Assign the chosen type to the caller's selected tag. */
  onAssign?: (typeId: string) => void;
  /** How many placed tags name a type (delete warning). */
  usageCount?: (typeId: string) => number;
}

let root: HTMLDivElement | null = null;
let opts: TagTypesDialogOptions = {};
let selectedId: string | null = null;

function esc(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function ensureRoot(): HTMLDivElement {
  if (root) return root;
  root = document.createElement("div");
  root.id = "obs-tag-types";
  root.style.cssText =
    "position:fixed;inset:0;z-index:9400;background:rgba(0,0,0,.32);" +
    "display:none;align-items:center;justify-content:center;font:13px system-ui,sans-serif";
  root.addEventListener("mousedown", (e) => {
    if (e.target === root) closeTagTypesDialog();
  });
  document.body.appendChild(root);
  return root;
}

export function closeTagTypesDialog(): void {
  if (root) root.style.display = "none";
}

export function openTagTypesDialog(
  options: TagTypesDialogOptions = {},
): void {
  opts = options;
  const types = listTagTypes();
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

function previewHtml(type: TagType): string {
  const label = `${type.prefix}${type.labelParam === "mark" ? "D-101" : type.labelParam}${type.suffix}`;
  const size = Math.max(11, type.textSizeMm * 4);
  const shapeCss = type.shape === "box"
    ? "border:1.5px solid currentColor;border-radius:2px;padding:2px 8px"
    : type.shape === "circle"
      ? "border:1.5px solid currentColor;border-radius:50%;padding:10px 8px"
      : type.shape === "hexagon"
        ? "border:1.5px solid currentColor;padding:2px 14px;clip-path:polygon(12% 0,88% 0,100% 50%,88% 100%,12% 100%,0 50%)"
        : "padding:2px 4px";
  const vertical = type.orientation === "vertical"
    ? "writing-mode:vertical-rl" : "";
  return `<p style="color:${esc(type.color)};background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;padding:10px;text-align:center">
    <span style="display:inline-block;${shapeCss};${vertical};font:600 ${size}px system-ui">${esc(label)}</span>
    <span style="display:block;color:#6b7280;font-size:11px;margin-top:6px">Preview — label parameter shown as a sample value</span>
  </p>`;
}

function render(): void {
  if (!root) return;
  const types = listTagTypes();
  if (!selectedId || !types.some((t) => t.id === selectedId)) {
    selectedId = types[0]?.id ?? null;
  }
  const type: TagType | null = selectedId ? getTagType(selectedId) : null;
  const usage = type && opts.usageCount ? opts.usageCount(type.id) : null;

  root.innerHTML = `
  <div role="dialog" aria-label="Tag types" style="width:min(720px,96vw);max-height:92vh;overflow:auto;background:#fff;color:#111827;border-radius:10px;box-shadow:0 18px 50px rgba(0,0,0,.3);display:flex;flex-direction:column">
    <div style="display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid #e5e7eb">
      <strong style="flex:1;font-size:15px">Tag Types</strong>
      <button data-act="close" style="${btnCss}">Close</button>
    </div>
    <div style="display:grid;grid-template-columns:220px 1fr;gap:0;min-height:0">
      <div style="border-inline-end:1px solid #e5e7eb;padding:10px">
        <div role="listbox" aria-label="Tag types" style="display:flex;flex-direction:column;gap:2px">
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
        ${usage !== null ? `<p style="color:#6b7280;font-size:12px;line-height:1.5">${usage} placed tag(s) use this type. Editing it relabels only those.</p>` : ""}
      </div>
      <div style="padding:12px 16px">
        ${type ? `
        ${fieldRow("Name", `<input data-field="name" value="${esc(type.name)}" style="${inputCss}">`)}
        ${fieldRow("Category", `
          <select data-field="category" style="${inputCss}">
            ${TAG_TYPE_CATEGORIES.map((c) =>
              `<option value="${c.id}"${c.id === type.category ? " selected" : ""}>${esc(c.label)}</option>`).join("")}
          </select>`, "The category this type tags. Placement picks the type for the element's category unless another type is chosen.")}
        ${fieldRow("Label parameter", `
          <select data-field="labelParam" style="${inputCss}">
            ${TAG_LABEL_PARAMS.map((p) =>
              `<option value="${p.id}"${p.id === type.labelParam ? " selected" : ""}>${esc(p.label)}</option>`).join("")}
          </select>`, "Read live from the element — renaming or retyping the element updates every tag of this type.")}
        ${type.labelParam === "parameter" ? fieldRow("Parameter name",
          `<input data-field="labelField" value="${esc(type.labelField ?? "")}" placeholder="e.g. fireRating" style="${inputCss}">`,
          "An element parameter/property name, read live.") : ""}
        ${fieldRow("Prefix", `<input data-field="prefix" value="${esc(type.prefix)}" style="${inputCss}">`)}
        ${fieldRow("Suffix", `<input data-field="suffix" value="${esc(type.suffix)}" style="${inputCss}">`)}
        ${fieldRow("Text size (mm on paper)", `<input data-field="textSizeMm" type="number" min="1" max="12" step="0.1" value="${type.textSizeMm}" style="${inputCss}">`)}
        ${fieldRow("Bubble shape", `
          <select data-field="shape" style="${inputCss}">
            ${(["none", "box", "circle", "hexagon"] as TagShape[]).map((s) =>
              `<option value="${s}"${s === type.shape ? " selected" : ""}>${s === "none" ? "None (plain text)" : s[0].toUpperCase() + s.slice(1)}</option>`).join("")}
          </select>`)}
        ${fieldRow("Leader by default", `<input data-field="leader" type="checkbox" ${type.leader ? "checked" : ""}>`,
          "New tags of this type place with a leader. A placed tag can add/remove its own.")}
        ${fieldRow("Orientation", `
          <select data-field="orientation" style="${inputCss}">
            ${(["horizontal", "vertical"] as TagOrientation[]).map((o) =>
              `<option value="${o}"${o === type.orientation ? " selected" : ""}>${o[0].toUpperCase() + o.slice(1)}</option>`).join("")}
          </select>`, "A placed tag can override its type's orientation.")}
        ${fieldRow("Colour", `<input data-field="color" type="color" value="${esc(type.color)}" style="width:64px;height:30px;padding:2px;border:1px solid #d1d5db;border-radius:4px;background:#fff">`,
          "Printed colour — sheets and PDFs use it, unless the view's Tags graphics override it.")}
        ${previewHtml(type)}
        ${opts.onAssign ? `<button data-act="assign" style="${btnCss};background:#2563eb;color:#fff;border-color:#2563eb">Assign to selected tag</button>` : ""}
        ` : "<p>No tag types.</p>"}
      </div>
    </div>
  </div>`;

  root.querySelectorAll<HTMLButtonElement>("[data-type]").forEach((b) => {
    b.onclick = () => { selectedId = b.dataset.type ?? null; render(); };
  });
  const act = (name: string) =>
    root!.querySelector<HTMLButtonElement>(`[data-act="${name}"]`);
  act("close")!.onclick = () => closeTagTypesDialog();
  act("new")!.onclick = async () => {
    const name = await promptLine("New tag type", "Type name", "New tag type");
    if (name == null) return;
    const created = createTagType({
      name: name.trim() || "New tag type",
      category: type?.category ?? "generic",
      labelParam: type?.labelParam ?? "mark",
    });
    selectedId = created.id;
    render();
  };
  act("duplicate")!.onclick = () => {
    if (!selectedId) return;
    const copy = duplicateTagType(selectedId);
    if (copy) { selectedId = copy.id; render(); }
  };
  act("delete")!.onclick = async () => {
    if (!selectedId || !type) return;
    const n = opts.usageCount ? opts.usageCount(type.id) : 0;
    const ok = await confirmDialog(
      "Delete tag type",
      n > 0
        ? `${n} placed tag(s) use "${type.name}". They will draw in the generic tag type instead. Delete the type?`
        : `Delete tag type "${type.name}"?`,
    );
    if (!ok) return;
    const err = deleteTagType(type.id);
    if (err) { notify("warn", err); return; }
    selectedId = listTagTypes()[0]?.id ?? null;
    render();
  };
  const assign = act("assign");
  if (assign) assign.onclick = () => {
    if (selectedId && opts.onAssign) {
      opts.onAssign(selectedId);
      closeTagTypesDialog();
    }
  };

  root.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-field]").forEach((input) => {
    input.onchange = () => {
      if (!selectedId) return;
      const field = input.dataset.field!;
      if (field === "name") {
        const err = renameTagType(selectedId, input.value);
        if (err) notify("warn", err);
      } else if (field === "leader") {
        updateTagType(selectedId, { leader: (input as HTMLInputElement).checked });
      } else if (field === "textSizeMm") {
        const v = Number(input.value);
        if (!Number.isFinite(v)) { render(); return; }
        updateTagType(selectedId, { textSizeMm: v });
      } else if (field === "category") {
        updateTagType(selectedId, { category: input.value });
      } else if (field === "labelParam") {
        updateTagType(selectedId, { labelParam: input.value as TagLabelParam });
      } else if (field === "shape") {
        updateTagType(selectedId, { shape: input.value as TagShape });
      } else if (field === "orientation") {
        updateTagType(selectedId, { orientation: input.value as TagOrientation });
      } else {
        updateTagType(selectedId, { [field]: input.value } as Partial<TagType>);
      }
      render();
    };
  });
}
