/**
 * Text Types dialog (Batch 5 Wave 2).
 *
 * Manage the project's named text types: create, duplicate, rename,
 * edit (paper size, bold/italic, colour, alignment, line spacing,
 * width factor, leader arrow) and delete. Every edit writes the
 * project registry immediately — notes naming the type restyle on
 * every surface, notes naming another type do not — and persists in
 * the project document. There is no Apply step.
 *
 * Honest labels: colour prints (unlike dimension workspace ink, a
 * text type's colour is the note's printed colour); width factor
 * scales glyphs on canvas/SVG and drives wrapping everywhere, but
 * the PDF exporter prints natural glyph width (pdf-lib limitation,
 * stated in the dialog).
 */

import {
  listTextTypes, getTextType, createTextType,
  duplicateTextType, renameTextType, updateTextType,
  deleteTextType, type TextType, type TextAlign, type LeaderArrow,
} from "./text-types";
import { promptLine, confirmDialog } from "../../features/form-modal";
import { notify } from "../../core/notify";

export interface TextTypesDialogOptions {
  /** Type to select on open (the selected note's type). */
  selectedTypeId?: string;
  /** Assign the chosen type to the caller's selected note. */
  onAssign?: (typeId: string) => void;
  /** How many placed notes name a type (delete warning). */
  usageCount?: (typeId: string) => number;
}

let root: HTMLDivElement | null = null;
let opts: TextTypesDialogOptions = {};
let selectedId: string | null = null;

function esc(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function ensureRoot(): HTMLDivElement {
  if (root) return root;
  root = document.createElement("div");
  root.id = "obs-text-types";
  root.style.cssText =
    "position:fixed;inset:0;z-index:9400;background:rgba(0,0,0,.32);" +
    "display:none;align-items:center;justify-content:center;font:13px system-ui,sans-serif";
  root.addEventListener("mousedown", (e) => {
    if (e.target === root) closeTextTypesDialog();
  });
  document.body.appendChild(root);
  return root;
}

export function closeTextTypesDialog(): void {
  if (root) root.style.display = "none";
}

export function openTextTypesDialog(
  options: TextTypesDialogOptions = {},
): void {
  opts = options;
  const types = listTextTypes();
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
  const types = listTextTypes();
  if (!selectedId || !types.some((t) => t.id === selectedId)) {
    selectedId = types[0]?.id ?? null;
  }
  const type: TextType | null = selectedId ? getTextType(selectedId) : null;
  const usage = type && opts.usageCount ? opts.usageCount(type.id) : null;

  root.innerHTML = `
  <div role="dialog" aria-label="Text types" style="width:min(680px,96vw);max-height:92vh;overflow:auto;background:#fff;color:#111827;border-radius:10px;box-shadow:0 18px 50px rgba(0,0,0,.3);display:flex;flex-direction:column">
    <div style="display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid #e5e7eb">
      <strong style="flex:1;font-size:15px">Text Types</strong>
      <button data-act="close" style="${btnCss}">Close</button>
    </div>
    <div style="display:grid;grid-template-columns:220px 1fr;gap:0;min-height:0">
      <div style="border-inline-end:1px solid #e5e7eb;padding:10px">
        <div role="listbox" aria-label="Text types" style="display:flex;flex-direction:column;gap:2px">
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
        ${usage !== null ? `<p style="color:#6b7280;font-size:12px;line-height:1.5">${usage} placed note(s) use this type. Editing it restyles only those.</p>` : ""}
      </div>
      <div style="padding:12px 16px">
        ${type ? `
        ${fieldRow("Name", `<input data-field="name" value="${esc(type.name)}" style="${inputCss}">`)}
        ${fieldRow("Text size (mm on paper)", `<input data-field="sizeMm" type="number" min="1" max="25" step="0.1" value="${type.sizeMm}" style="${inputCss}">`)}
        ${fieldRow("Bold", `<input data-field="bold" type="checkbox" ${type.bold ? "checked" : ""}>`)}
        ${fieldRow("Italic", `<input data-field="italic" type="checkbox" ${type.italic ? "checked" : ""}>`)}
        ${fieldRow("Colour", `<input data-field="color" type="color" value="${esc(type.color)}" style="width:64px;height:30px;padding:2px;border:1px solid #d1d5db;border-radius:4px;background:#fff">`,
          "Printed colour — sheets and PDFs use it.")}
        ${fieldRow("Alignment", `
          <select data-field="align" style="${inputCss}">
            ${(["left", "centre", "right"] as TextAlign[]).map((a) =>
              `<option value="${a}"${a === type.align ? " selected" : ""}>${a === "centre" ? "Centre" : a[0].toUpperCase() + a.slice(1)}</option>`).join("")}
          </select>`, "A note can override its type's alignment.")}
        ${fieldRow("Line spacing", `<input data-field="lineSpacing" type="number" min="0.5" max="3" step="0.1" value="${type.lineSpacing}" style="${inputCss}">`)}
        ${fieldRow("Width factor", `<input data-field="widthFactor" type="number" min="0.3" max="2" step="0.05" value="${type.widthFactor}" style="${inputCss}">`,
          "Horizontal glyph scale on canvas/SVG; wrapping measures with it everywhere. PDF prints natural glyph width.")}
        ${fieldRow("Leader arrow", `
          <select data-field="leaderArrow" style="${inputCss}">
            ${(["arrow", "dot", "none"] as LeaderArrow[]).map((a) =>
              `<option value="${a}"${a === type.leaderArrow ? " selected" : ""}>${a === "arrow" ? "Arrow" : a === "dot" ? "Dot" : "None"}</option>`).join("")}
          </select>`, "Arrowhead a leader of this type ends in; a note can override it.")}
        <p style="color:${esc(type.color)};background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;padding:8px 10px;text-align:${type.align === "centre" ? "center" : type.align};font:${type.italic ? "italic " : ""}${type.bold ? "700 " : ""}${Math.max(11, type.sizeMm * 4)}px system-ui;line-height:${(type.lineSpacing * 1.4).toFixed(2)}">
          Preview — ${esc(type.name)}<br>second line
        </p>
        ${opts.onAssign ? `<button data-act="assign" style="${btnCss};background:#2563eb;color:#fff;border-color:#2563eb">Assign to selected note</button>` : ""}
        ` : "<p>No text types.</p>"}
      </div>
    </div>
  </div>`;

  root.querySelectorAll<HTMLButtonElement>("[data-type]").forEach((b) => {
    b.onclick = () => { selectedId = b.dataset.type ?? null; render(); };
  });
  const act = (name: string) =>
    root!.querySelector<HTMLButtonElement>(`[data-act="${name}"]`);
  act("close")!.onclick = () => closeTextTypesDialog();
  act("new")!.onclick = async () => {
    const name = await promptLine("New text type", "Type name", "New text type");
    if (name == null) return;
    const created = createTextType({ name: name.trim() || "New text type" });
    selectedId = created.id;
    render();
  };
  act("duplicate")!.onclick = () => {
    if (!selectedId) return;
    const copy = duplicateTextType(selectedId);
    if (copy) { selectedId = copy.id; render(); }
  };
  act("delete")!.onclick = async () => {
    if (!selectedId || !type) return;
    const n = opts.usageCount ? opts.usageCount(type.id) : 0;
    const ok = await confirmDialog(
      "Delete text type",
      n > 0
        ? `${n} placed note(s) use "${type.name}". They will draw in the default type instead. Delete the type?`
        : `Delete text type "${type.name}"?`,
    );
    if (!ok) return;
    const err = deleteTextType(type.id);
    if (err) { notify("warn", err); return; }
    selectedId = listTextTypes()[0]?.id ?? null;
    render();
  };
  const assign = act("assign");
  if (assign) assign.onclick = () => {
    if (selectedId && opts.onAssign) {
      opts.onAssign(selectedId);
      closeTextTypesDialog();
    }
  };

  root.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-field]").forEach((input) => {
    input.onchange = () => {
      if (!selectedId) return;
      const field = input.dataset.field!;
      if (field === "name") {
        const err = renameTextType(selectedId, input.value);
        if (err) notify("warn", err);
      } else if (field === "bold" || field === "italic") {
        updateTextType(selectedId, { [field]: (input as HTMLInputElement).checked } as Partial<TextType>);
      } else if (field === "align" || field === "leaderArrow" || field === "color") {
        updateTextType(selectedId, { [field]: input.value } as Partial<TextType>);
      } else {
        const v = Number(input.value);
        if (!Number.isFinite(v)) { render(); return; }
        updateTextType(selectedId, { [field]: v } as Partial<TextType>);
      }
      render();
    };
  });
}
